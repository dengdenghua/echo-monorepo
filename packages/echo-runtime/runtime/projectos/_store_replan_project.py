"""Cross-milestone atomic replan helper extracted from `store.py`."""

from __future__ import annotations

import json
import time
from typing import Any
from uuid import uuid4

from runtime.projectos._store_event_write import insert_sealed_event
from runtime.projectos._store_helpers import (
    _available_milestone_id,
    _milestone_from_doc,
    _normalize_milestone,
    _normalize_project,
    _require_id,
)
from runtime.projectos._store_project_deletion import assert_project_not_deleting
from runtime.projectos.model import Milestone, Project
from runtime.safety.auth.scope import TenantScope

_PRESERVED_MILESTONE_STATUSES = frozenset({"done", "active", "in_progress"})


def replan_project_milestones_atomic(
    store: Any,
    project_id: str,
    revised_milestones: list[Milestone],
    *,
    reason: str = "",
    scope: TenantScope | None = None,
    claim_active_exc_cls: type[Exception],
) -> tuple[Project, list[Milestone]]:
    """Preserve finished/active milestones and replace downstream pending milestones."""
    safe_project_id = _require_id(project_id, label="project_id")
    if not revised_milestones:
        raise ValueError("revised_milestones must be non-empty")

    with store._lock, store._conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        assert_project_not_deleting(conn, safe_project_id)
        project = store._project_doc_for_scope(conn, safe_project_id, scope)
        if project is None:
            raise PermissionError("project belongs to another tenant or does not exist")

        existing_rows = conn.execute(
            "SELECT id, doc FROM milestones WHERE project_id=?",
            (safe_project_id,),
        ).fetchall()
        preserved: list[Milestone] = []
        replaced: list[Milestone] = []
        for _mid, raw_doc in existing_rows:
            ms = _milestone_from_doc(str(raw_doc))
            if ms is None:
                continue
            if ms.status in _PRESERVED_MILESTONE_STATUSES:
                preserved.append(ms)
            else:
                replaced.append(ms)

        preserved_by_id = {m.id: m for m in preserved}
        ordered_preserved = [
            preserved_by_id[mid] for mid in project.milestone_ids if mid in preserved_by_id
        ]
        seen_preserved = {m.id for m in ordered_preserved}
        for ms in preserved:
            if ms.id not in seen_preserved:
                ordered_preserved.append(ms)

        replaced_ids = [m.id for m in replaced]
        if replaced_ids:
            placeholders = ",".join("?" for _ in replaced_ids)
            active_ms_claims = conn.execute(
                f"SELECT milestone_id FROM milestone_claims WHERE milestone_id IN ({placeholders})",
                replaced_ids,
            ).fetchall()
            if active_ms_claims:
                raise claim_active_exc_cls(
                    project,
                    milestone_ids=tuple(str(r[0]) for r in active_ms_claims),
                )
            active_task_claims = conn.execute(
                "SELECT tc.task_id FROM task_claims tc "
                "JOIN tasks t ON tc.task_id = t.id "
                f"WHERE t.milestone_id IN ({placeholders})",
                replaced_ids,
            ).fetchall()
            if active_task_claims:
                raise claim_active_exc_cls(
                    project,
                    task_ids=tuple(str(r[0]) for r in active_task_claims),
                )
            conn.execute(
                f"DELETE FROM tasks WHERE milestone_id IN ({placeholders})",
                replaced_ids,
            )
            conn.execute(
                f"DELETE FROM milestones WHERE id IN ({placeholders})",
                replaced_ids,
            )

        preserved_ids = {m.id for m in ordered_preserved}
        taken_ids = (
            {str(r[0]) for r in conn.execute("SELECT id FROM milestones").fetchall()}
            | preserved_ids
            | set(replaced_ids)
        )
        epoch = uuid4().hex[:6]
        id_map: dict[str, str] = {}
        for idx, candidate in enumerate(revised_milestones, start=1):
            raw_id = str(candidate.id or f"MS-R{epoch}-{idx}").strip()
            new_id = _available_milestone_id(safe_project_id, raw_id, used_ids=taken_ids)
            taken_ids.add(new_id)
            id_map[raw_id] = new_id

        anchor_spec: dict[str, Any] = {}
        for source in (*replaced, *ordered_preserved):
            if source.spec.get("requires_owner_acceptance"):
                anchor_spec = {
                    "requires_owner_acceptance": True,
                    "phase_agents": list(source.spec.get("phase_agents") or []),
                    "ai_budget_usd": source.spec.get("ai_budget_usd"),
                }
                break

        normalized_new: list[Milestone] = []
        for idx, candidate in enumerate(revised_milestones, start=1):
            raw_id = str(candidate.id or f"MS-R{epoch}-{idx}").strip()
            new_id = id_map[raw_id]
            remapped_deps: list[str] = []
            for dep in candidate.dependencies:
                mapped = id_map.get(dep, dep)
                if mapped in preserved_ids or (mapped in id_map.values() and mapped != new_id):
                    remapped_deps.append(mapped)
            merged_spec = (
                {**anchor_spec, **dict(candidate.spec)} if anchor_spec else dict(candidate.spec)
            )
            updated = Milestone(
                id=new_id,
                name=candidate.name,
                goal=candidate.goal,
                spec=merged_spec,
                success_criteria=list(candidate.success_criteria),
                priority=candidate.priority,
                planned_start=candidate.planned_start,
                due_at=candidate.due_at,
                status="pending",
                dependencies=remapped_deps,
                task_ids=[],
            )
            normalized = _normalize_milestone(updated)
            conn.execute(
                "INSERT INTO milestones(id, project_id, doc) VALUES (?, ?, ?)",
                (
                    normalized.id,
                    safe_project_id,
                    json.dumps(normalized.to_dict(), ensure_ascii=False),
                ),
            )
            normalized_new.append(normalized)

        project.milestone_ids = [m.id for m in ordered_preserved] + [m.id for m in normalized_new]
        saved_project = _normalize_project(project)
        conn.execute(
            "UPDATE projects SET doc=? WHERE id=?",
            (json.dumps(saved_project.to_dict(), ensure_ascii=False), saved_project.id),
        )
        now = time.time()
        insert_sealed_event(
            conn,
            {
                "id": f"E-{uuid4().hex[:10]}",
                "project_id": safe_project_id,
                "kind": "project.replanned",
                "payload": {
                    "reason": reason[:512],
                    "replaced_milestone_ids": replaced_ids,
                    "new_milestone_ids": [m.id for m in normalized_new],
                    "replan_at": now,
                },
                "created_at": now,
            },
        )
    return saved_project, [*ordered_preserved, *normalized_new]
