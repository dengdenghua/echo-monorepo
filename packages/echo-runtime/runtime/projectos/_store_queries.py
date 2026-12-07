"""Read-only event, artifact, and decision query projections for ProjectStore."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any

from runtime.projectos._store_helpers import (
    _MAX_NAME_LENGTH,
    _json_dict,
    _optional_id,
    _require_id,
    _require_kind,
    _text,
)
from runtime.safety.auth.scope import TenantScope


class ProjectStoreQueryMixin:
    """Query helpers mixed into ``ProjectStore``."""

    def events_for_project(
        self: Any,
        project_id: str,
        *,
        limit: int = 100,
        scope: TenantScope | None = None,
    ) -> list[dict]:
        project = _require_id(project_id, label="project_id")
        bounded_limit = max(1, min(int(limit or 100), 500))
        with self._lock, self._conn() as conn:
            if (
                self._effective_scope(scope) is not None
                and self._project_doc_for_scope(conn, project, scope) is None
            ):
                return []
            rows = conn.execute(
                "SELECT id, project_id, kind, payload, created_at, seq, seal_prev, seal "
                "FROM project_events WHERE project_id=? "
                "ORDER BY created_at DESC, seq DESC, id DESC LIMIT ?",
                (project, bounded_limit),
            ).fetchall()
        events = []
        for row in rows:
            try:
                events.append(
                    {
                        "id": _require_id(row[0], label="event_id"),
                        "project_id": _require_id(row[1], label="project_id"),
                        "kind": _require_kind(row[2]),
                        "payload": _json_dict(json.loads(row[3]), label="event payload"),
                        "created_at": float(row[4]),
                        "seq": int(row[5] or 0),
                        "seal_prev": str(row[6] or ""),
                        "seal": str(row[7] or ""),
                    }
                )
            except (TypeError, ValueError, json.JSONDecodeError):
                continue
        events.reverse()
        return events

    def verify_event_chain(
        self: Any,
        project_id: str,
        *,
        scope: TenantScope | None = None,
    ) -> dict[str, Any]:
        """Recompute the tamper-evident seal over one project's event history.

        The chain covers rows written after the seal feature; legacy rows with
        no seal are reported as an ``unsealed_prefix`` rather than silently
        passing, so an auditor always knows exactly how far the guarantee goes.
        """
        from runtime.platform.integrity.chain import verify_chain

        project = _require_id(project_id, label="project_id")
        with self._lock, self._conn() as conn:
            rows = conn.execute(
                "SELECT seq, id, payload, created_at, seal_prev, seal "
                "FROM project_events WHERE project_id=? ORDER BY seq ASC",
                (project,),
            ).fetchall()
        sealed = [
            {
                "seq": int(r[0]),
                "record_id": r[1],
                "payload": str(r[2]),
                "ts": float(r[3]),
                "prev_seal": str(r[4]),
                "seal": str(r[5]),
            }
            for r in rows
            if r[0] and r[5]  # only sealed rows participate in the chain
        ]
        result = verify_chain(sealed, scope=project)
        result["total_rows"] = len(rows)
        result["sealed_rows"] = len(sealed)
        result["unsealed_prefix"] = len(rows) - len(sealed)
        return result

    def artifacts_for_project(
        self: Any,
        project_id: str,
        *,
        scope: TenantScope | None = None,
    ) -> list[dict[str, Any]]:
        """Build the durable artifact read model from published events.

        Artifact events are the source of truth, so this projection survives
        process restarts without introducing a second writable artifact store.
        Newest events win when an artifact id is published more than once.
        """

        project = _require_id(project_id, label="project_id")
        with self._lock, self._conn() as conn:
            if (
                self._effective_scope(scope) is not None
                and self._project_doc_for_scope(conn, project, scope) is None
            ):
                return []
            rows = conn.execute(
                "SELECT id, payload FROM project_events "
                "WHERE project_id=? AND kind='project.artifact_published' "
                "ORDER BY created_at DESC, id DESC",
                (project,),
            ).fetchall()

        artifacts: list[dict[str, Any]] = []
        seen_ids: set[str] = set()
        for event_id, raw_payload in rows:
            try:
                payload = _json_dict(json.loads(raw_payload), label="event payload")
                raw_artifact = payload.get("artifact")
                if not isinstance(raw_artifact, dict):
                    continue
                artifact_id = _optional_id(raw_artifact.get("id"), label="artifact id")
                if artifact_id is None:
                    # Older hand-authored events did not always include an
                    # artifact id.  The immutable event id is a stable fallback.
                    artifact_id = _require_id(event_id, label="event_id")
                if artifact_id in seen_ids:
                    continue
                name = _text(
                    raw_artifact.get("name")
                    or raw_artifact.get("title")
                    or raw_artifact.get("path")
                    or raw_artifact.get("url")
                    or artifact_id,
                    label="artifact name",
                    max_length=_MAX_NAME_LENGTH,
                    default=artifact_id,
                )
                artifact: dict[str, Any] = {"id": artifact_id, "name": name}
                for key, max_length in (
                    ("kind", 128),
                    ("path", 4096),
                    ("url", 4096),
                    ("summary", 4096),
                    ("task_id", 240),
                    ("milestone_id", 240),
                ):
                    value = raw_artifact.get(key)
                    if value in (None, "") or isinstance(value, (dict, list)):
                        continue
                    normalized = _text(
                        value,
                        label=f"artifact {key}",
                        max_length=max_length,
                    )
                    if normalized:
                        artifact[key] = normalized
            except (TypeError, ValueError, json.JSONDecodeError):
                continue
            seen_ids.add(artifact_id)
            artifacts.append(artifact)
        return artifacts

    def decisions_for_project(
        self: Any,
        project_id: str,
        *,
        scope: TenantScope | None = None,
    ) -> list[dict[str, Any]]:
        """Build the durable project-decision read model from audit events.

        Existing message actions store ``decision`` as a string. Structured
        payloads are also accepted for forward compatibility. Newest events
        win when multiple events identify the same logical decision.
        """

        project = _require_id(project_id, label="project_id")
        with self._lock, self._conn() as conn:
            if (
                self._effective_scope(scope) is not None
                and self._project_doc_for_scope(conn, project, scope) is None
            ):
                return []
            rows = conn.execute(
                "SELECT id, payload, created_at FROM project_events "
                "WHERE project_id=? AND kind='project.decision_recorded' "
                "ORDER BY created_at DESC, id DESC",
                (project,),
            ).fetchall()

        decisions: list[dict[str, Any]] = []
        seen_ids: set[str] = set()
        for event_id, raw_payload, raw_created_at in rows:
            try:
                safe_event_id = _require_id(event_id, label="event_id")
                payload = _json_dict(json.loads(raw_payload), label="event payload")
                raw_decision = payload.get("decision")
                detail = raw_decision if isinstance(raw_decision, dict) else {}
                try:
                    decision_id = _optional_id(
                        detail.get("id") or payload.get("decision_id"),
                        label="decision id",
                    )
                except ValueError:
                    decision_id = None
                decision_id = decision_id or safe_event_id
                if decision_id in seen_ids:
                    continue

                decision_text = _text(
                    detail.get("decision")
                    or detail.get("text")
                    or detail.get("value")
                    or (raw_decision if not isinstance(raw_decision, dict) else ""),
                    label="decision",
                )
                if not decision_text:
                    continue
                title = _text(
                    detail.get("title") or payload.get("title") or decision_text.splitlines()[0],
                    label="decision title",
                )[:_MAX_NAME_LENGTH]
                summary = _text(
                    detail.get("summary")
                    or payload.get("summary")
                    or payload.get("rationale")
                    or decision_text,
                    label="decision summary",
                )[:4096]
                actor = _text(
                    detail.get("actor") or payload.get("actor"),
                    label="decision actor",
                    max_length=256,
                )
                created_at = datetime.fromtimestamp(float(raw_created_at), UTC).isoformat()
                decision: dict[str, Any] = {
                    "id": decision_id,
                    "title": title,
                    "summary": summary,
                    "decision": decision_text,
                    "actor": actor,
                    "created_at": created_at,
                }
                raw_source = detail.get("source_message") or payload.get("source_message")
                source = raw_source if isinstance(raw_source, dict) else {}
                source_message_id = _text(
                    source.get("source_message_id"),
                    label="source_message_id",
                    max_length=240,
                )
                if source_message_id:
                    decision["source_message_id"] = source_message_id
                try:
                    milestone_id = _optional_id(
                        detail.get("milestone_id") or payload.get("milestone_id"),
                        label="milestone_id",
                    )
                except ValueError:
                    milestone_id = None
                if milestone_id:
                    decision["milestone_id"] = milestone_id
            except (OSError, OverflowError, TypeError, ValueError, json.JSONDecodeError):
                continue
            seen_ids.add(decision_id)
            decisions.append(decision)
        return decisions

    def get_event(
        self: Any,
        event_id: str,
        *,
        scope: TenantScope | None = None,
    ) -> dict | None:
        """Fetch one audit event by id for idempotent external actions."""

        safe_event_id = _require_id(event_id, label="event_id")
        with self._lock, self._conn() as conn:
            row = conn.execute(
                "SELECT id, project_id, kind, payload, created_at FROM project_events WHERE id=?",
                (safe_event_id,),
            ).fetchone()
            if not row or (
                self._effective_scope(scope) is not None
                and self._project_doc_for_scope(conn, str(row[1]), scope) is None
            ):
                return None
        try:
            return {
                "id": _require_id(row[0], label="event_id"),
                "project_id": _require_id(row[1], label="project_id"),
                "kind": _require_kind(row[2]),
                "payload": _json_dict(json.loads(row[3]), label="event payload"),
                "created_at": float(row[4]),
            }
        except (TypeError, ValueError, json.JSONDecodeError):
            return None
