"""Delivery decision reads and validation on the caller's SQLite transaction."""

from __future__ import annotations

import json
import sqlite3
from typing import Any

from runtime.projectos._store_helpers import _milestone_from_doc, _task_from_doc
from runtime.projectos.acceptance import (
    DELIVERY_ACCEPTED,
    DeliveryChangedError,
    delivery_fingerprint,
    has_delivery_content,
)
from runtime.projectos.model import Project


def find_acceptance(
    conn: sqlite3.Connection, project_id: str, milestone_id: str, fingerprint: str
) -> dict[str, Any] | None:
    # idx_project_event_decisions restricts this scan to one project's approvals.
    # Older releases used random event IDs and must remain readable after upgrade.
    for row in conn.execute(
        "SELECT id, payload, created_at, seq, seal_prev, seal FROM project_events "
        "WHERE kind=? AND project_id=? ORDER BY seq DESC",
        (DELIVERY_ACCEPTED, project_id),
    ):
        try:
            payload = json.loads(row[1])
        except (TypeError, ValueError):
            continue
        if (
            isinstance(payload, dict)
            and payload.get("milestone_id") == milestone_id
            and payload.get("fingerprint") == fingerprint
        ):
            return {
                "id": row[0],
                "project_id": project_id,
                "kind": DELIVERY_ACCEPTED,
                "payload": payload,
                "created_at": row[2],
                "seq": row[3],
                "seal_prev": row[4],
                "seal": row[5],
            }
    return None


def check_acceptance(
    conn: sqlite3.Connection, project: Project, event: dict[str, Any]
) -> dict[str, Any] | None:
    """Validate every durable task, including additions since the review prompt."""
    ms_id = event["payload"].get("milestone_id")
    fingerprint = event["payload"].get("fingerprint")
    if (
        project.id != event["project_id"]
        or project.status in {"done", "failed"}
        or ms_id not in project.milestone_ids
    ):
        raise DeliveryChangedError("project no longer admits this delivery")
    row = conn.execute(
        "SELECT doc FROM milestones WHERE project_id=? AND id=?", (project.id, ms_id)
    ).fetchone()
    milestone = _milestone_from_doc(row[0]) if row else None
    if milestone is None or milestone.id != ms_id:
        raise DeliveryChangedError("milestone changed or unavailable")
    tasks = []
    for task_id, doc in conn.execute("SELECT id, doc FROM tasks WHERE milestone_id=?", (ms_id,)):
        task = _task_from_doc(doc)
        if (
            task is None
            or task.id != task_id
            or task.milestone_id != ms_id
            or task.status != "done"
            or not has_delivery_content(task.output)
        ):
            raise DeliveryChangedError("delivery task changed or unavailable")
        tasks.append(task)
    if (
        not tasks
        or set(milestone.task_ids).difference(t.id for t in tasks)
        or fingerprint != delivery_fingerprint(milestone, tasks)
    ):
        raise DeliveryChangedError("delivery changed during review")
    previous = find_acceptance(conn, project.id, ms_id, fingerprint)
    if not previous and milestone.status in {"done", "failed"}:
        raise DeliveryChangedError("milestone is closed")
    return previous
