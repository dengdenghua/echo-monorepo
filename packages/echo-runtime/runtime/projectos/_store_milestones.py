"""Milestone task attachment and replanning helpers for ProjectStore."""

from __future__ import annotations

import json
import sys
import time
from typing import Any
from uuid import uuid4

from runtime.projectos._store_helpers import (
    _milestone_from_doc,
    _normalize_milestone,
    _normalize_task,
    _require_id,
    _task_from_doc,
)
from runtime.projectos._store_project_deletion import assert_project_not_deleting
from runtime.projectos._store_thread_bindings import (
    ProjectClaimActiveError as _ProjectClaimActiveError,
)
from runtime.projectos._store_thread_bindings import _assert_binding_matches
from runtime.projectos.model import Milestone, Task
from runtime.safety.auth.scope import TenantScope

_TERMINAL_PROJECT_STATUSES = frozenset({"blocked", "done", "failed"})
_TERMINAL_MILESTONE_STATUSES = frozenset({"blocked", "done", "failed"})


def _resolve_milestone_parser():
    store_mod = sys.modules.get("runtime.projectos.store")
    return getattr(store_mod, "_milestone_from_doc", _milestone_from_doc)


def add_task_to_milestone_impl(
    store: Any,
    project_id: str,
    task: Task,
    *,
    expected_thread_id: str | None = None,
    expected_binding_generation: int | None = None,
    scope: TenantScope | None = None,
) -> tuple[Task, bool]:
    """Atomically create a task and attach it to its milestone."""
    safe_project_id = _require_id(project_id, label="project_id")
    task = _normalize_task(task)
    expected_thread = (
        _require_id(expected_thread_id, label="thread_id")
        if expected_thread_id is not None
        else None
    )
    if (expected_thread is None) != (expected_binding_generation is None):
        raise ValueError("expected thread and binding generation must be provided together")
    if expected_binding_generation is not None and expected_binding_generation < 0:
        raise ValueError("expected binding generation must be non-negative")
    with store._lock, store._conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        assert_project_not_deleting(conn, safe_project_id)
        if expected_thread is not None and expected_binding_generation is not None:
            _assert_binding_matches(
                conn,
                thread_id=expected_thread,
                project_id=safe_project_id,
                generation=expected_binding_generation,
            )
        project = store._project_doc_for_scope(conn, safe_project_id, scope)
        if project is None:
            raise PermissionError("project belongs to another tenant or does not exist")
        if project.status in _TERMINAL_PROJECT_STATUSES:
            raise ValueError("cannot add a task to a terminal project")
        milestone_row = conn.execute(
            "SELECT doc, project_id FROM milestones WHERE id=?",
            (task.milestone_id,),
        ).fetchone()
        if not milestone_row or str(milestone_row[1]) != safe_project_id:
            raise ValueError("milestone does not belong to project")
        milestone = _resolve_milestone_parser()(str(milestone_row[0]))
        if milestone is None:
            raise ValueError(f"corrupt existing milestone row: {task.milestone_id}")
        if milestone.status in _TERMINAL_MILESTONE_STATUSES:
            raise ValueError("cannot add a task to a terminal milestone")

        existing_row = conn.execute(
            "SELECT doc, milestone_id FROM tasks WHERE id=?",
            (task.id,),
        ).fetchone()
        created = existing_row is None
        if existing_row:
            if str(existing_row[1]) != task.milestone_id:
                raise ValueError("task is already attached to another milestone")
            existing = _task_from_doc(str(existing_row[0]))
            if existing is None:
                raise ValueError(f"corrupt existing task row: {task.id}")
            task = existing
        else:
            conn.execute(
                "INSERT INTO tasks(id, milestone_id, doc) VALUES (?, ?, ?)",
                (task.id, task.milestone_id, json.dumps(task.to_dict(), ensure_ascii=False)),
            )

        if task.id not in milestone.task_ids:
            milestone.task_ids.append(task.id)
            milestone = _normalize_milestone(milestone)
            conn.execute(
                "UPDATE milestones SET doc=? WHERE id=?",
                (json.dumps(milestone.to_dict(), ensure_ascii=False), milestone.id),
            )
    return task, created


def replan_milestone_tasks_impl(
    store: Any,
    project_id: str,
    milestone_id: str,
    revised_tasks: list[Task],
    *,
    reason: str = "",
    scope: TenantScope | None = None,
) -> tuple[Milestone, list[Task]]:
    """Atomically preserve ``done`` tasks and replace unfinished tasks on ``milestone_id``."""
    safe_project_id = _require_id(project_id, label="project_id")
    safe_ms_id = _require_id(milestone_id, label="milestone_id")
    if not revised_tasks:
        raise ValueError("revised_tasks must be non-empty")

    with store._lock, store._conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        assert_project_not_deleting(conn, safe_project_id)
        if store._project_doc_for_scope(conn, safe_project_id, scope) is None:
            raise PermissionError("project belongs to another tenant or does not exist")
        ms_row = conn.execute(
            "SELECT doc, project_id FROM milestones WHERE id=?",
            (safe_ms_id,),
        ).fetchone()
        if not ms_row or str(ms_row[1]) != safe_project_id:
            raise ValueError("milestone does not belong to project")
        milestone = _resolve_milestone_parser()(str(ms_row[0]))
        if milestone is None:
            raise ValueError(f"corrupt existing milestone row: {safe_ms_id}")

        existing_rows = conn.execute(
            "SELECT id, doc FROM tasks WHERE milestone_id=?",
            (safe_ms_id,),
        ).fetchall()
        done_tasks: list[Task] = []
        replaced_tasks: list[Task] = []
        for _tid, raw_doc in existing_rows:
            parsed = _task_from_doc(str(raw_doc))
            if parsed is None:
                continue
            if parsed.status == "done":
                done_tasks.append(parsed)
            else:
                replaced_tasks.append(parsed)

        replaced_ids = [t.id for t in replaced_tasks]
        if replaced_ids:
            placeholders = ",".join("?" for _ in replaced_ids)
            active_claims = conn.execute(
                f"SELECT task_id FROM task_claims WHERE task_id IN ({placeholders})",
                replaced_ids,
            ).fetchall()
            if active_claims:
                project = store._project_doc_for_scope(conn, safe_project_id, scope)
                if project is None:
                    raise RuntimeError("claimed task project is unavailable")
                raise _ProjectClaimActiveError(
                    project,
                    task_ids=tuple(str(row[0]) for row in active_claims),
                )
            conn.execute(
                f"DELETE FROM tasks WHERE id IN ({placeholders})",
                replaced_ids,
            )

        done_ids = {t.id for t in done_tasks}
        global_existing_ids = {
            str(r[0]) for r in conn.execute("SELECT id FROM tasks").fetchall()
        }
        taken_ids = done_ids | global_existing_ids | set(replaced_ids)
        epoch = uuid4().hex[:6]
        id_map: dict[str, str] = {}
        for idx, candidate in enumerate(revised_tasks, start=1):
            orig_id = str(candidate.id or f"R{idx}").strip()
            new_id = orig_id
            if not new_id or new_id in taken_ids:
                new_id = f"{safe_ms_id}-R{epoch}-T{idx}"
            taken_ids.add(new_id)
            id_map[orig_id] = new_id

        normalized_revised: list[Task] = []
        for idx, candidate in enumerate(revised_tasks, start=1):
            orig_id = str(candidate.id or f"R{idx}").strip()
            new_id = id_map[orig_id]
            remapped_deps: list[str] = []
            for dep in candidate.depends_on:
                mapped = id_map.get(dep, dep)
                if mapped in done_ids or (mapped in id_map.values() and mapped != new_id):
                    remapped_deps.append(mapped)
            updated = Task(
                id=new_id,
                milestone_id=safe_ms_id,
                type=candidate.type,
                goal=candidate.goal,
                assigned_role=candidate.assigned_role,
                assigned_agent=candidate.assigned_agent,
                team_mode=candidate.team_mode,
                priority=candidate.priority,
                estimate=candidate.estimate,
                due_at=candidate.due_at,
                acceptance_criteria=list(candidate.acceptance_criteria),
                replan_if=list(candidate.replan_if),
                workspace_mode=candidate.workspace_mode,
                status="pending",
                depends_on=remapped_deps,
                input=dict(candidate.input),
            )
            normalized = _normalize_task(updated)
            conn.execute(
                "INSERT INTO tasks(id, milestone_id, doc) VALUES (?, ?, ?)",
                (
                    normalized.id,
                    normalized.milestone_id,
                    json.dumps(normalized.to_dict(), ensure_ascii=False),
                ),
            )
            normalized_revised.append(normalized)

        superseded = list(milestone.spec.get("superseded_tasks") or [])
        if replaced_tasks:
            superseded.append(
                {
                    "reason": reason[:512],
                    "replaced_at": time.time(),
                    "task_ids": replaced_ids,
                }
            )
            milestone.spec["superseded_tasks"] = superseded[-20:]
        milestone.task_ids = [t.id for t in done_tasks] + [t.id for t in normalized_revised]
        milestone = _normalize_milestone(milestone)
        conn.execute(
            "UPDATE milestones SET doc=? WHERE id=?",
            (json.dumps(milestone.to_dict(), ensure_ascii=False), milestone.id),
        )
    return milestone, normalized_revised
