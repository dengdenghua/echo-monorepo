"""Assistant Duties ('Job Description'), Global Pause Kill Switch, and Briefings.

Stores user-scoped assistant responsibilities, the OpenAI dots-style global
pause kill switch, and proactive briefing / draft-for-approval feed items.
"""

from __future__ import annotations

import contextlib
import re
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal
from uuid import uuid4

from runtime.platform.assistant_patrol import (
    PATROL_ID,
    is_patrol_item,
    patrol_counts,
    validate_patrol_template,
)
from runtime.platform.io import atomic_write_json, path_transaction, read_json_file
from runtime.platform.process.paths import app_paths
from runtime.safety.auth.scope import TenantScope, tenant_scoped_path

DUTIES_SCHEMA = "echo.assistant_duties.v1"
VALID_APPROVAL_POLICIES = frozenset({"auto_readonly", "draft_for_approval", "ask_before_action"})
VALID_BRIEFING_KINDS = frozenset({"briefing", "email_draft", "watch_alert", "suggestion"})
_SAFE_ID = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
_MAX_DUTIES = 50
_MAX_BRIEFINGS = 100  # Regular feed, plus at most one replaceable patrol snapshot.
_MAX_JOB_DESC_CHARS = 2000


def _now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _default_state() -> dict[str, Any]:
    return {
        "schema": DUTIES_SCHEMA,
        "global_paused": False,
        "paused_at": None,
        "job_description": "",
        "duties": [],
        "briefing_items": [],
        "updated_at": _now_iso(),
    }


def _validate_state(payload: Any) -> None:
    if not isinstance(payload, dict) or payload.get("schema") != DUTIES_SCHEMA:
        raise RuntimeError("assistant duties state is invalid")
    if not isinstance(payload.get("duties"), list) or not isinstance(
        payload.get("briefing_items"), list
    ):
        raise RuntimeError("assistant duties state lists are invalid")


def _active_scope(explicit: TenantScope | None) -> TenantScope | None:
    if explicit is not None:
        return explicit
    with contextlib.suppress(Exception):
        from runtime.platform.capabilities.tenant_context import (
            current_capability_scope,
        )

        return current_capability_scope()
    return None


class AssistantDutyStore:
    """Thread-safe JSON store for duties, global pause state, and briefings."""

    def __init__(
        self,
        scope: TenantScope | None = None,
        *,
        path: str | Path | None = None,
    ) -> None:
        self._scope = scope
        self._base_path = Path(path) if path is not None else None

    def _effective_path(self) -> Path:
        base = self._base_path or (app_paths().data_dir / "assistant" / "duties.json")
        if self._base_path is not None and self._scope is None:
            return base
        return tenant_scoped_path(base, _active_scope(self._scope))

    def transaction(self) -> contextlib.AbstractContextManager[Path]:
        """Keep each actor's read/check/write atomic across workers without a global mutex."""
        return path_transaction(self._effective_path())

    def _read(self) -> dict[str, Any]:
        data = read_json_file(
            self._effective_path(),
            default_factory=_default_state,
            validate=_validate_state,
        )
        return dict(data)

    def _write(self, state: dict[str, Any]) -> dict[str, Any]:
        target = self._effective_path()
        state["schema"] = DUTIES_SCHEMA
        state["updated_at"] = _now_iso()
        atomic_write_json(target, state)
        return state

    def get_state(self) -> dict[str, Any]:
        state = self._read()
        return {
            "schema": DUTIES_SCHEMA,
            "global_paused": bool(state.get("global_paused", False)),
            "paused_at": state.get("paused_at"),
            "job_description": str(state.get("job_description") or ""),
            "duties": list(state.get("duties") or []),
            "briefing_items": list(state.get("briefing_items") or []),
            "updated_at": str(state.get("updated_at") or ""),
        }

    @contextlib.contextmanager
    def schedule_edit(self) -> Iterator[None]:
        """Serialize actor edits with scheduler dispatch, undoing a failed sync."""
        with self.transaction() as target:
            original = self._read()
            try:
                yield
            except Exception:
                # Distinct writes can share one Windows clock tick.
                if target.exists() and self._read() != original:
                    self._write(original)
                raise

    def is_globally_paused(self) -> bool:
        target = self._effective_path()
        if not target.exists():
            return False
        return bool(self._read().get("global_paused", False))

    def set_global_paused(self, paused: bool) -> dict[str, Any]:
        with self.transaction():
            state = self._read()
            state["global_paused"] = bool(paused)
            state["paused_at"] = _now_iso() if paused else None
            return self._write(state)

    def update_job_description(self, text: str) -> dict[str, Any]:
        cleaned = (text or "").strip()[:_MAX_JOB_DESC_CHARS]
        with self.transaction():
            state = self._read()
            state["job_description"] = cleaned
            return self._write(state)

    def upsert_duty(
        self,
        *,
        title: str,
        instruction: str,
        schedule: str = "0 9 * * *",
        approval_policy: str = "draft_for_approval",
        enabled: bool = True,
        paused: bool = False,
        duty_id: str | None = None,
    ) -> dict[str, Any]:
        clean_title = (title or "").strip()[:120]
        clean_instr = (instruction or "").strip()[:2000]
        if not clean_title:
            raise ValueError("duty title must not be empty")
        if not clean_instr:
            raise ValueError("duty instruction must not be empty")
        clean_policy = (approval_policy or "draft_for_approval").strip()
        if clean_policy not in VALID_APPROVAL_POLICIES:
            raise ValueError("unsupported approval_policy")
        clean_sched = (schedule or "0 9 * * *").strip()[:64] or "0 9 * * *"

        if duty_id is not None:
            resolved_id = duty_id.strip().lower()
            if not _SAFE_ID.fullmatch(resolved_id):
                raise ValueError("invalid duty id")
        else:
            resolved_id = f"duty_{uuid4().hex[:10]}"

        now = _now_iso()
        with self.transaction():
            state = self._read()
            duties = list(state.get("duties") or [])
            existing_idx = next(
                (idx for idx, d in enumerate(duties) if d.get("id") == resolved_id),
                None,
            )
            prev = duties[existing_idx] if existing_idx is not None else {}
            if existing_idx is None and len(duties) >= _MAX_DUTIES:
                raise ValueError("assistant duties limit reached")
            record = {
                "id": resolved_id,
                "title": clean_title,
                "instruction": clean_instr,
                "schedule": clean_sched,
                "approval_policy": clean_policy,
                "enabled": bool(enabled),
                "paused": bool(paused),
                "last_run_at": prev.get("last_run_at"),
                "last_status": prev.get("last_status"),
                "last_summary": prev.get("last_summary"),
                "created_at": prev.get("created_at") or now,
                "updated_at": now,
            }
            validate_patrol_template(record)
            if resolved_id == PATROL_ID:
                record["last_scheduled_for"] = prev.get("last_scheduled_for")
            if existing_idx is not None:
                duties[existing_idx] = record
            else:
                duties.insert(0, record)
            state["duties"] = duties
            self._write(state)
            return record

    def patch_duty(self, duty_id: str, **fields: Any) -> dict[str, Any] | None:
        clean_id = (duty_id or "").strip().lower()
        with self.transaction():
            state = self._read()
            duties = list(state.get("duties") or [])
            for idx, item in enumerate(duties):
                if item.get("id") != clean_id:
                    continue
                updated = dict(item)
                if "title" in fields and fields["title"] is not None:
                    title = str(fields["title"]).strip()[:120]
                    if not title:
                        raise ValueError("duty title must not be empty")
                    updated["title"] = title
                if "instruction" in fields and fields["instruction"] is not None:
                    instr = str(fields["instruction"]).strip()[:2000]
                    if not instr:
                        raise ValueError("duty instruction must not be empty")
                    updated["instruction"] = instr
                if "schedule" in fields and fields["schedule"] is not None:
                    updated["schedule"] = (
                        str(fields["schedule"]).strip()[:64] or updated["schedule"]
                    )
                if "approval_policy" in fields and fields["approval_policy"] is not None:
                    pol = str(fields["approval_policy"]).strip()
                    if pol not in VALID_APPROVAL_POLICIES:
                        raise ValueError("unsupported approval_policy")
                    updated["approval_policy"] = pol
                for bool_key in ("enabled", "paused"):
                    if bool_key in fields and fields[bool_key] is not None:
                        updated[bool_key] = bool(fields[bool_key])
                updated["updated_at"] = _now_iso()
                validate_patrol_template(updated)
                duties[idx] = updated
                state["duties"] = duties
                self._write(state)
                return updated
        return None

    def get_duty(self, duty_id: str) -> dict[str, Any] | None:
        clean_id = (duty_id or "").strip().lower()
        for item in self._read().get("duties") or []:
            if item.get("id") == clean_id:
                return dict(item)
        return None

    def mark_duty_run(self, duty_id: str, *, summary: str = "") -> dict[str, Any] | None:
        clean_id = (duty_id or "").strip().lower()
        with self.transaction():
            state = self._read()
            duties = list(state.get("duties") or [])
            for idx, item in enumerate(duties):
                if item.get("id") != clean_id:
                    continue
                updated = dict(item)
                updated["last_run_at"] = _now_iso()
                updated["last_run_summary"] = (summary or "").strip()[:500]
                updated["updated_at"] = _now_iso()
                duties[idx] = updated
                state["duties"] = duties
                self._write(state)
                return updated
        return None

    def delete_duty(self, duty_id: str) -> bool:
        clean_id = (duty_id or "").strip().lower()
        with self.transaction():
            state = self._read()
            duties = list(state.get("duties") or [])
            filtered = [d for d in duties if d.get("id") != clean_id]
            if len(filtered) == len(duties):
                return False
            state["duties"] = filtered
            if clean_id == PATROL_ID:
                state["briefing_items"] = [
                    item for item in state["briefing_items"] if not is_patrol_item(item)
                ]
            self._write(state)
            return True

    def run_local_patrol(
        self,
        *,
        now: datetime | None = None,
        scheduled_for: datetime | None = None,
        catch_up: bool = False,
        revision: str | None = None,
    ) -> dict[str, Any]:
        """Commit a single snapshot and its calendar checkpoint in one transaction.

        A worker can crash after this commit but before cron settles. Replaying
        that slot must not mark a previously dismissed briefing unread.
        """
        current = (now or datetime.now(UTC)).astimezone(UTC)
        timestamp = current.isoformat().replace("+00:00", "Z")
        slot = (
            scheduled_for.astimezone(UTC).isoformat().replace("+00:00", "Z")
            if scheduled_for
            else None
        )
        with self.transaction():
            state = self._read()
            duty = next((d for d in state["duties"] if d["id"] == PATROL_ID), None)
            if duty is None:
                raise KeyError("local patrol not configured")
            validate_patrol_template(duty)
            if state.get("global_paused") or not duty.get("enabled") or duty.get("paused"):
                raise ValueError("local patrol is paused or disabled")
            if slot:
                if revision != duty["updated_at"]:
                    raise ValueError("local patrol schedule changed")
                if slot <= (duty.get("last_scheduled_for") or ""):
                    return {"duty": duty, "briefing": None}
            items = [item for item in state["briefing_items"] if not is_patrol_item(item)]
            scope = _active_scope(self._scope)
            if scope and scope.allow_cross_tenant:
                scope = TenantScope(scope.tenant_id, scope.actor_id)
            counts = patrol_counts(scope, items, current)
            summary = f"待处理 {counts['pending']} 项，跟进中的目标 {counts['goals']} 项。"
            item = {
                "id": f"brf_{uuid4().hex[:10]}",
                "kind": "briefing",
                "title": duty["title"],
                "summary": summary,
                "source_duty_id": PATROL_ID,
                "status": "unread",
                "created_at": timestamp,
                "resolved_at": None,
                "action_payload": {
                    "source": "duty_patrol",
                    "counts": counts,
                    "scheduled_for": slot,
                    "catch_up": catch_up,
                },
            }
            # This single replaceable snapshot must never displace an approval.
            state["briefing_items"] = [item, *items]
            duty.update(last_run_at=timestamp, last_summary=summary, last_status="ok")
            if slot:
                duty["last_scheduled_for"] = slot
            self._write(state)
            return {"duty": duty, "briefing": item}

    def add_briefing_item(
        self,
        *,
        kind: str,
        title: str,
        summary: str,
        source_duty_id: str | None = None,
        action_payload: dict[str, Any] | None = None,
        item_id: str | None = None,
        created_at: datetime | None = None,
    ) -> dict[str, Any]:
        clean_kind = (kind or "briefing").strip()
        if clean_kind not in VALID_BRIEFING_KINDS:
            raise ValueError("unsupported briefing kind")
        clean_title = (title or "").strip()[:200]
        clean_summary = (summary or "").strip()[:2000]
        if not clean_title:
            raise ValueError("briefing title must not be empty")
        resolved_id = (item_id or f"brf_{uuid4().hex[:10]}").strip().lower()
        now = (
            _now_iso()
            if created_at is None
            else created_at.astimezone(UTC).isoformat().replace("+00:00", "Z")
        )
        record = {
            "id": resolved_id,
            "kind": clean_kind,
            "title": clean_title,
            "summary": clean_summary,
            "source_duty_id": source_duty_id,
            "action_payload": dict(action_payload) if isinstance(action_payload, dict) else None,
            "status": "unread",
            "created_at": now,
            "resolved_at": None,
        }
        with self.transaction():
            state = self._read()
            items = [
                it for it in list(state.get("briefing_items") or []) if it.get("id") != resolved_id
            ]
            items.insert(0, record)
            if len(items) > _MAX_BRIEFINGS:
                # Keep the separately bounded patrol in its original position.
                patrol = next((it for it in items if is_patrol_item(it)), None)
                if patrol is not None:
                    position = items.index(patrol)
                    items = [it for it in items if not is_patrol_item(it)][:_MAX_BRIEFINGS]
                    items.insert(position, patrol)
                else:
                    items = items[:_MAX_BRIEFINGS]
            state["briefing_items"] = items
            self._write(state)
        return record

    def get_briefing_item(self, item_id: str) -> dict[str, Any] | None:
        clean_id = (item_id or "").strip().lower()
        for item in self._read().get("briefing_items") or []:
            if item.get("id") == clean_id:
                return dict(item)
        return None

    def record_briefing_execution(
        self,
        item_id: str,
        result: dict[str, Any],
    ) -> dict[str, Any] | None:
        clean_id = (item_id or "").strip().lower()
        with self.transaction():
            state = self._read()
            items = list(state.get("briefing_items") or [])
            for idx, item in enumerate(items):
                if item.get("id") != clean_id:
                    continue
                updated = dict(item)
                updated["execution_result"] = dict(result)
                items[idx] = updated
                state["briefing_items"] = items
                self._write(state)
                return updated
        return None

    def resolve_briefing_item(
        self,
        item_id: str,
        status: Literal["approved", "dismissed"],
    ) -> dict[str, Any] | None:
        if status not in {"approved", "dismissed"}:
            raise ValueError("invalid briefing resolution status")
        clean_id = (item_id or "").strip().lower()
        with self.transaction():
            state = self._read()
            items = list(state.get("briefing_items") or [])
            for idx, item in enumerate(items):
                if item.get("id") != clean_id:
                    continue
                updated = dict(item)
                updated["status"] = status
                updated["resolved_at"] = _now_iso()
                items[idx] = updated
                state["briefing_items"] = items
                self._write(state)
                return updated
        return None


def is_assistant_globally_paused(scope: TenantScope | None = None) -> bool:
    """Return whether background assistant automation is globally paused."""
    try:
        return AssistantDutyStore(scope=scope).is_globally_paused()
    except Exception:  # noqa: BLE001 — fail open so missing state never breaks cron
        return False


def render_job_description_prompt(
    scope: TenantScope | None = None,
    *,
    max_chars: int = 600,
) -> str:
    """Render standing assistant duties for volatile turn injection, or '' if empty."""
    try:
        state = AssistantDutyStore(scope=scope).get_state()
    except Exception:  # noqa: BLE001 — optional enrichment only
        return ""
    if state.get("global_paused"):
        return ""
    job_desc = str(state.get("job_description") or "").strip()
    active_duties = [
        d for d in (state.get("duties") or []) if d.get("enabled") and not d.get("paused")
    ]
    if not job_desc and not active_duties:
        return ""
    lines = ["<assistant-job-description>"]
    if job_desc:
        lines.append(job_desc)
    if active_duties:
        lines.append("已启用的长期职责:")
        for d in active_duties[:4]:
            lines.append(f"- {d['title']} ({d.get('approval_policy', 'draft_for_approval')})")
    lines.append("</assistant-job-description>")
    rendered = "\n".join(lines)
    if len(rendered) > max_chars:
        rendered = rendered[: max_chars - 24].rstrip() + "\n</assistant-job-description>"
    return rendered


__all__ = [
    "AssistantDutyStore",
    "DUTIES_SCHEMA",
    "VALID_APPROVAL_POLICIES",
    "VALID_BRIEFING_KINDS",
    "is_assistant_globally_paused",
    "render_job_description_prompt",
]
