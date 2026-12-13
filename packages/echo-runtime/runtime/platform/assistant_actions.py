"""Closed-loop assistant actions: idempotent email draft send & Duty <-> Cron sync."""

from __future__ import annotations

import contextlib
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from runtime.execution.cron_store import _mutate_cron_jobs, bind_cron_job_scope, cron_job_identity
from runtime.platform.assistant_duties import AssistantDutyStore
from runtime.platform.assistant_patrol import PATROL_ID, validate_patrol_template
from runtime.platform.mailbox import MailboxService, MailError
from runtime.platform.process.paths import app_paths
from runtime.safety.auth.scope import TenantScope


def _now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _mailbox_owner(scope: TenantScope | None) -> str:
    if scope is None:
        return json.dumps(["local", "local"])
    return json.dumps([scope.tenant_id, scope.actor_id])


def approve_and_execute_briefing(
    item_id: str,
    status: Literal["approved", "dismissed"],
    *,
    duty_store: AssistantDutyStore,
    scope: TenantScope | None = None,
    send_now: bool = True,
    draft_override: dict[str, Any] | None = None,
    mailbox_factory: Any = None,
) -> dict[str, Any]:
    """Resolve a briefing item and, for approved email drafts, send via MailboxService."""
    existing = duty_store.get_briefing_item(item_id)
    if existing is None:
        raise KeyError(f"briefing item not found: {item_id}")

    prev_exec = existing.get("execution_result") or {}
    if status == "approved" and existing.get("kind") == "email_draft" and prev_exec.get("sent"):
        previous = duty_store.resolve_briefing_item(item_id, "approved") or existing
        return {"item": previous, "already_sent": True}

    resolved = duty_store.resolve_briefing_item(item_id, status)
    if resolved is None:
        raise KeyError(f"briefing item not found: {item_id}")

    if status != "approved" or resolved.get("kind") != "email_draft" or not send_now:
        return {"item": resolved, "already_sent": False}

    payload = dict(resolved.get("action_payload") or {})
    if isinstance(draft_override, dict):
        for field in ("account_id", "to", "subject", "body", "reply_message_id"):
            if field in draft_override and draft_override[field] is not None:
                payload[field] = str(draft_override[field])

    account_id = str(payload.get("account_id") or "").strip()
    if not account_id:
        exec_res = {"sent": False, "skipped": "no_mailbox_account", "checked_at": _now_iso()}
        updated = duty_store.record_briefing_execution(item_id, exec_res) or resolved
        return {"item": updated, "already_sent": False}

    owner = _mailbox_owner(scope)
    try:
        svc = mailbox_factory(owner) if mailbox_factory is not None else MailboxService(owner)
        send_result = svc.send(
            {
                "account_id": account_id,
                "to": str(payload.get("to") or ""),
                "subject": str(payload.get("subject") or ""),
                "body": str(payload.get("body") or ""),
                "reply_message_id": str(payload.get("reply_message_id") or ""),
            },
            request_id=f"briefing-{resolved['id']}",
        )
        exec_res = {"sent": True, "result": send_result, "sent_at": _now_iso()}
    except (MailError, Exception) as exc:  # noqa: BLE001 — record failure clearly on briefing card
        exec_res = {"sent": False, "error": str(exc)[:300], "attempted_at": _now_iso()}

    updated = duty_store.record_briefing_execution(item_id, exec_res) or resolved
    return {"item": updated, "already_sent": False}


def sync_duty_to_cron(
    duty: dict[str, Any] | None = None,
    *,
    duty_id: str | None = None,
    scope: TenantScope | None = None,
    jobs_path: Path | str | None = None,
    remove: bool = False,
) -> dict[str, Any]:
    """Upsert or remove a scheduled cron job matching an AssistantDuty entry."""
    target_id = str((duty or {}).get("id") or duty_id or "").strip().lower()
    if not target_id:
        raise ValueError("duty id is required for cron sync")
    job_name = f"assistant_duty:{target_id}"
    identity_row: dict[str, Any] = {"name": job_name}
    bind_cron_job_scope(identity_row, scope)
    key = cron_job_identity(identity_row)
    target_path = Path(jobs_path) if jobs_path is not None else app_paths().cron_jobs_path
    should_remove = bool(
        remove or duty is None or not duty.get("enabled", True) or duty.get("paused", False)
    )

    def _mutate(jobs: list[dict[str, Any]]) -> str:
        if any(cron_job_identity(j) == key and j.get("source") != "assistant_duty" for j in jobs):
            raise ValueError("schedule name already in use")
        jobs[:] = [j for j in jobs if cron_job_identity(j) != key]
        if should_remove:
            return "removed"
        assert duty is not None
        job_row: dict[str, Any] = {
            **identity_row,
            "command": f"echo_duty:{target_id}",
            "cron_expression": str(duty.get("schedule") or "0 9 * * *"),
            "source": "assistant_duty",
            "duty_id": target_id,
            "approval_policy": str(duty.get("approval_policy") or "draft_for_approval"),
        }
        if target_id == PATROL_ID:
            validate_patrol_template(duty)
            job_row["patrol_since"] = duty["updated_at"]
            job_row["last_run"] = duty.get("last_scheduled_for")
        else:
            job_row["prompt"] = (
                f"[助理长期职责: {duty.get('title', target_id)}] "
                f"{duty.get('instruction', '')}\n"
                f"执行与审批边界: {duty.get('approval_policy', 'draft_for_approval')}"
            )
        jobs.append(job_row)
        return "synced"

    action = _mutate_cron_jobs(target_path, _mutate)
    return {"job_name": job_name, "action": action, "path": str(target_path)}


def run_duty_now(
    duty_id: str,
    *,
    duty_store: AssistantDutyStore,
    scope: TenantScope | None = None,
    push_store: Any = None,
    public_base_url: str = "",
) -> dict[str, Any]:
    """Immediately execute a standing duty into a briefing/draft item and notify."""
    duty = duty_store.get_duty(duty_id)
    if duty is None:
        raise KeyError(f"duty not found: {duty_id}")
    if duty["id"] == PATROL_ID:
        return duty_store.run_local_patrol()

    briefing = duty_store.add_briefing_item(
        kind="briefing",
        title=f"职责试跑简报：{duty['title']}",
        summary=f"已按预设职责触发：{str(duty.get('instruction') or '')[:180]}",
        source_duty_id=duty["id"],
        action_payload={
            "duty_id": duty["id"],
            "approval_policy": duty.get("approval_policy", "draft_for_approval"),
        },
    )
    updated_duty = duty_store.mark_duty_run(duty["id"], summary=briefing["summary"]) or duty

    with contextlib.suppress(Exception):
        from runtime.platform.assistant_push import dispatch_assistant_push

        dispatch_assistant_push(
            "briefing",
            briefing["title"],
            briefing["summary"],
            item_id=briefing["id"],
            scope=scope,
            public_base_url=public_base_url,
            store=push_store,
        )
    return {"duty": updated_duty, "briefing": briefing}


__all__ = [
    "approve_and_execute_briefing",
    "run_duty_now",
    "sync_duty_to_cron",
]
