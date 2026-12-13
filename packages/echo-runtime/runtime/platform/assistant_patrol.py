"""Read-only follow-up for the explicit local patrol duty.

No user instruction is interpreted here. The only durable output is a count
snapshot, never task arguments, goal text or a request for approval.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from runtime.adapters.scheduler.cron import CronExpression
from runtime.safety.auth.scope import TenantScope

PATROL_ID = "echo_local_patrol"
PATROL_INSTRUCTION = "echo:local-patrol:v1"


def validate_patrol_template(duty: dict[str, Any]) -> None:
    if duty.get("id") != PATROL_ID and duty.get("instruction") != PATROL_INSTRUCTION:
        return
    if (
        duty.get("id") != PATROL_ID
        or duty.get("instruction") != PATROL_INSTRUCTION
        or duty.get("approval_policy") != "auto_readonly"
    ):
        raise ValueError("local patrol requires its reserved id, instruction and auto_readonly")
    CronExpression.parse(duty["schedule"])


def is_patrol_job(job: dict[str, Any]) -> bool:
    return job.get("source") == "assistant_duty" and job.get("duty_id") == PATROL_ID


def is_patrol_item(item: dict[str, Any]) -> bool:
    payload = item.get("action_payload")
    return (
        item.get("kind") == "briefing"
        and item.get("source_duty_id") == PATROL_ID
        and isinstance(payload, dict)
        and payload.get("source") == "duty_patrol"
    )


def patrol_card_fields(item: dict[str, Any]) -> dict[str, Any]:
    """Allow-list the public fields. Never return arbitrary action payloads."""
    if not is_patrol_item(item):
        return {}
    payload = item["action_payload"]
    counts = payload.get("counts")
    if not isinstance(counts, dict) or not all(
        type(counts.get(key)) is int and counts[key] >= 0 for key in ("pending", "goals")
    ):
        return {}
    return {
        "patrol": {
            "counts": {key: counts[key] for key in ("pending", "goals")},
            "scheduled_for": payload.get("scheduled_for"),
            "catch_up": bool(payload.get("catch_up")),
        }
    }


def _minute(value: str) -> datetime:
    return datetime.fromisoformat(value).astimezone(UTC).replace(second=0, microsecond=0)


def latest_patrol_slot(job: dict[str, Any], now: datetime) -> tuple[datetime, bool] | None:
    """Find the newest due local wall-clock minute and coalesce any backlog.

    Include the activation minute, even if the process went down before
    its first tick. Search calendar days instead of walking every minute
    since the last run. Return the durable key in UTC.
    """
    if not job.get("patrol_since"):
        return None
    start = _minute(job["patrol_since"])
    if job.get("last_run"):
        start = max(start, _minute(job["last_run"]) + timedelta(minutes=1))
    end = now.astimezone(UTC).replace(second=0, microsecond=0)
    if start > end:
        return None
    cron = CronExpression.parse(job["cron_expression"])
    current = end.astimezone().replace(tzinfo=None)
    first = start.astimezone().date()
    hours = sorted(cron.hours, reverse=True)
    minutes = sorted(cron.minutes, reverse=True)
    latest = None
    for offset in range(min((current.date() - first).days + 1, 4 * 366)):
        day = current - timedelta(days=offset)
        if not cron.matches(day.replace(hour=hours[0], minute=minutes[0])):
            continue
        for hour in hours:
            if not offset and hour > current.hour:
                continue
            for minute in minutes:
                wall_time = day.replace(hour=hour, minute=minute)
                if wall_time > current:
                    continue
                slot = wall_time.astimezone(UTC)
                if slot < start:
                    return (latest, False) if latest else None
                # A local clock change can leave a nonexistent wall time.
                if slot > end or slot.astimezone().replace(tzinfo=None) != wall_time:
                    continue
                if slot < end:
                    return latest or slot, True
                latest = slot
    return (latest, False) if latest else None


def patrol_counts(
    scope: TenantScope | None, items: list[dict[str, Any]], now: datetime
) -> dict[str, int]:
    from runtime.platform.assistant_pulse import _pulse_memory
    from runtime.platform.process._task_approval_identity import (
        approval_block_reason,
        approval_hold_deadline,
    )
    from runtime.platform.process._task_supervisor_store import TaskSupervisorStore
    from runtime.platform.process.paths import app_paths

    pending = sum(
        item.get("status") == "unread" and item.get("kind") in {"watch_alert", "email_draft"}
        for item in items
    )
    owner = scope.actor_id if scope else None
    tenant = scope.tenant_id if scope else None
    runs = TaskSupervisorStore(app_paths().task_runs_path).list_snapshot(
        status="waiting_approval", owner_id=owner, include_unowned=scope is None
    )
    for run in runs:
        if run.owner_id != owner or run.metadata.get("tenant_id") != tenant:
            continue
        lease = run.lease
        if (
            not lease
            or lease.expired
            or (lease.expires_at > 0 and lease.expires_at <= now.timestamp())
        ):
            continue
        if approval_block_reason(run):
            continue
        deadline = approval_hold_deadline(run)
        if deadline is None or deadline > now:
            pending += 1
    goals, _ = _pulse_memory(scope, now)
    return {"pending": pending, "goals": len(goals)}
