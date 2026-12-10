"""Persistent store for scheduled and on-demand Agent Automations and Inbox runs."""

from __future__ import annotations

import threading
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from runtime.adapters.scheduler.cron import CronExpression, CronParseError
from runtime.platform.io import atomic_write_json, read_json_with_backup
from runtime.platform.process.paths import app_paths
from runtime.safety.auth.scope import TenantScope

ALLOWED_ENGINES = frozenset(
    {"auto", "echo", "codex", "opencode", "codebuddy", "antigravity", "dsh", "acp"}
)
ALLOWED_SANDBOX_MODES = frozenset({"workspaceWrite", "readOnly"})
ALLOWED_SCHEDULE_KINDS = frozenset({"interval", "daily", "weekly", "cron"})
ALLOWED_INBOX_STATES = frozenset({"unread", "read", "archived"})
MAX_RUNS = 200

_FIXED_TZ_FALLBACKS = {
    "Asia/Shanghai": timezone(timedelta(hours=8), "Asia/Shanghai"),
    "PRC": timezone(timedelta(hours=8), "Asia/Shanghai"),
    "UTC": UTC,
}
_PRIVATE_FIELDS = frozenset({"tenant_id", "owner_actor_id"})


def _now_utc() -> datetime:
    return datetime.now(UTC)


def _now_iso() -> str:
    return _now_utc().isoformat()


def _parse_iso(value: Any) -> datetime | None:
    if not value:
        return None
    text = str(value).strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def resolve_timezone(value: str | None) -> timezone | ZoneInfo:
    """Resolve an IANA timezone name with safe local fallback when tzdata is absent."""
    tz_name = str(value or "Asia/Shanghai").strip() or "Asia/Shanghai"
    try:
        return ZoneInfo(tz_name)
    except ZoneInfoNotFoundError:
        return _FIXED_TZ_FALLBACKS.get(tz_name, UTC)


def compute_next_run_iso(
    cron_expression: str,
    tz_name: str,
    now_utc: datetime | None = None,
) -> str:
    """Validate a 5-field cron expression and return its next fire time as UTC ISO."""
    expr = CronExpression.parse(cron_expression)
    tz = resolve_timezone(tz_name)
    base_utc = (now_utc or _now_utc()).astimezone(UTC)
    local_next = expr.next_after(base_utc.astimezone(tz).replace(tzinfo=None))
    return local_next.replace(tzinfo=tz).astimezone(UTC).isoformat()


def _public_record(record: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in record.items() if k not in _PRIVATE_FIELDS}


def _visible(record: dict[str, Any], scope: TenantScope | None) -> bool:
    tenant = str(record.get("tenant_id") or "").strip()
    owner = str(record.get("owner_actor_id") or "").strip()
    if scope is None:
        return not tenant and not owner
    if scope.allow_cross_tenant:
        return True
    return tenant == scope.tenant_id and owner == scope.actor_id


def _bind_scope(record: dict[str, Any], scope: TenantScope | None) -> None:
    if scope is None:
        return
    record["tenant_id"] = scope.tenant_id
    record["owner_actor_id"] = scope.actor_id


class AutomationsStore:
    """Thread-safe JSON store for Agent Automations and their execution Inbox."""

    def __init__(self, path: Path | None = None) -> None:
        self._path = (
            Path(path) if path is not None else app_paths().data_dir / "automations" / "store.json"
        )
        self._lock = threading.RLock()

    def _read(self) -> dict[str, list[dict[str, Any]]]:
        raw = read_json_with_backup(self._path, default={"automations": [], "runs": []})
        if not isinstance(raw, dict):
            return {"automations": [], "runs": []}
        return {
            "automations": [
                dict(item) for item in raw.get("automations") or [] if isinstance(item, dict)
            ],
            "runs": [dict(item) for item in raw.get("runs") or [] if isinstance(item, dict)],
        }

    def _write(self, data: dict[str, list[dict[str, Any]]]) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        atomic_write_json(self._path, data)

    def list_automations(self, scope: TenantScope | None) -> list[dict[str, Any]]:
        with self._lock:
            items = self._read()["automations"]
            return [_public_record(item) for item in items if _visible(item, scope)]

    def get_automation(
        self,
        automation_id: str,
        scope: TenantScope | None,
        *,
        internal: bool = False,
    ) -> dict[str, Any] | None:
        with self._lock:
            for item in self._read()["automations"]:
                if item.get("id") != automation_id:
                    continue
                if not internal and not _visible(item, scope):
                    return None
                return dict(item) if internal else _public_record(item)
        return None

    def create_automation(
        self,
        payload: dict[str, Any],
        scope: TenantScope | None,
        *,
        now_utc: datetime | None = None,
    ) -> dict[str, Any]:
        tz_name = str(payload.get("timezone") or "Asia/Shanghai").strip() or "Asia/Shanghai"
        cron_expression = str(payload.get("cron_expression") or "0 9 * * *").strip()
        next_run = compute_next_run_iso(cron_expression, tz_name, now_utc=now_utc)
        now = _now_iso()
        record: dict[str, Any] = {
            "id": f"auto_{uuid4().hex[:12]}",
            "name": str(payload.get("name") or "").strip(),
            "prompt": str(payload.get("prompt") or "").strip(),
            "cwd": str(payload.get("cwd") or "").strip(),
            "use_worktree": bool(payload.get("use_worktree", False)),
            "execution_engine": str(payload.get("execution_engine") or "auto").strip() or "auto",
            "model": str(payload.get("model") or "").strip(),
            "sandbox_mode": str(payload.get("sandbox_mode") or "workspaceWrite").strip(),
            "schedule_kind": str(payload.get("schedule_kind") or "daily").strip(),
            "cron_expression": cron_expression,
            "timezone": tz_name,
            "enabled": bool(payload.get("enabled", True)),
            "next_run_at": next_run if bool(payload.get("enabled", True)) else None,
            "last_run_at": None,
            "last_status": None,
            "created_at": now,
            "updated_at": now,
        }
        _bind_scope(record, scope)
        with self._lock:
            data = self._read()
            data["automations"].insert(0, record)
            self._write(data)
        return _public_record(record)

    def update_automation(
        self,
        automation_id: str,
        patch: dict[str, Any],
        scope: TenantScope | None,
        *,
        now_utc: datetime | None = None,
    ) -> dict[str, Any] | None:
        with self._lock:
            data = self._read()
            for item in data["automations"]:
                if item.get("id") != automation_id or not _visible(item, scope):
                    continue
                schedule_changed = any(
                    key in patch for key in ("cron_expression", "timezone", "enabled")
                )
                for key, value in patch.items():
                    if value is not None:
                        item[key] = value.strip() if isinstance(value, str) else value
                if not item.get("enabled", True):
                    item["next_run_at"] = None
                elif schedule_changed or not item.get("next_run_at"):
                    item["next_run_at"] = compute_next_run_iso(
                        str(item.get("cron_expression") or "0 9 * * *"),
                        str(item.get("timezone") or "Asia/Shanghai"),
                        now_utc=now_utc,
                    )
                item["updated_at"] = _now_iso()
                self._write(data)
                return _public_record(item)
        return None

    def delete_automation(self, automation_id: str, scope: TenantScope | None) -> bool:
        with self._lock:
            data = self._read()
            kept = [
                item
                for item in data["automations"]
                if not (item.get("id") == automation_id and _visible(item, scope))
            ]
            if len(kept) == len(data["automations"]):
                return False
            data["automations"] = kept
            self._write(data)
            return True

    def has_running_run(self, automation_id: str) -> bool:
        with self._lock:
            return any(
                run.get("automation_id") == automation_id and run.get("status") == "running"
                for run in self._read()["runs"]
            )

    def create_run(self, run: dict[str, Any]) -> dict[str, Any]:
        entry = dict(run)
        with self._lock:
            data = self._read()
            data["runs"].insert(0, entry)
            if len(data["runs"]) > MAX_RUNS:
                data["runs"] = data["runs"][:MAX_RUNS]
            for item in data["automations"]:
                if item.get("id") == entry.get("automation_id"):
                    item["last_run_at"] = entry.get("started_at")
                    item["last_status"] = entry.get("status")
                    item["updated_at"] = _now_iso()
                    break
            self._write(data)
        return _public_record(entry)

    def update_run(
        self,
        run_id: str,
        patch: dict[str, Any],
        scope: TenantScope | None = None,
        *,
        internal: bool = True,
    ) -> dict[str, Any] | None:
        with self._lock:
            data = self._read()
            for run in data["runs"]:
                if run.get("id") != run_id:
                    continue
                if not internal and not _visible(run, scope):
                    return None
                run.update(patch)
                if "status" in patch:
                    for item in data["automations"]:
                        if item.get("id") == run.get("automation_id"):
                            item["last_status"] = patch["status"]
                            item["updated_at"] = _now_iso()
                            break
                self._write(data)
                return _public_record(run)
        return None

    def list_runs(
        self,
        scope: TenantScope | None,
        *,
        automation_id: str | None = None,
        inbox_state: str | None = None,
        limit: int = 50,
    ) -> list[dict[str, Any]]:
        capped = max(1, min(limit, MAX_RUNS))
        with self._lock:
            rows = []
            for run in self._read()["runs"]:
                if not _visible(run, scope):
                    continue
                if automation_id and run.get("automation_id") != automation_id:
                    continue
                if inbox_state and run.get("inbox_state") != inbox_state:
                    continue
                rows.append(_public_record(run))
                if len(rows) >= capped:
                    break
            return rows

    def get_run(self, run_id: str, scope: TenantScope | None) -> dict[str, Any] | None:
        with self._lock:
            for run in self._read()["runs"]:
                if run.get("id") == run_id and _visible(run, scope):
                    return _public_record(run)
        return None

    def delete_run(self, run_id: str, scope: TenantScope | None) -> bool:
        with self._lock:
            data = self._read()
            kept = [
                run
                for run in data["runs"]
                if not (run.get("id") == run_id and _visible(run, scope))
            ]
            if len(kept) == len(data["runs"]):
                return False
            data["runs"] = kept
            self._write(data)
            return True

    def due_automations(self, now_utc: datetime | None = None) -> list[dict[str, Any]]:
        now = (now_utc or _now_utc()).astimezone(UTC)
        with self._lock:
            data = self._read()
            running_ids = {
                str(run.get("automation_id") or "")
                for run in data["runs"]
                if run.get("status") == "running"
            }
            due: list[dict[str, Any]] = []
            for item in data["automations"]:
                if not item.get("enabled", True) or item.get("id") in running_ids:
                    continue
                next_dt = _parse_iso(item.get("next_run_at"))
                if next_dt is not None and next_dt <= now:
                    due.append(dict(item))
            return due

    def mark_scheduled_dispatched(
        self, automation_id: str, now_utc: datetime | None = None
    ) -> None:
        base = (now_utc or _now_utc()).astimezone(UTC)
        with self._lock:
            data = self._read()
            for item in data["automations"]:
                if item.get("id") != automation_id:
                    continue
                try:
                    item["next_run_at"] = compute_next_run_iso(
                        str(item.get("cron_expression") or "0 9 * * *"),
                        str(item.get("timezone") or "Asia/Shanghai"),
                        now_utc=base,
                    )
                except CronParseError:
                    item["next_run_at"] = None
                    item["enabled"] = False
                item["updated_at"] = _now_iso()
                self._write(data)
                return

    def summary_counts(self, scope: TenantScope | None) -> dict[str, int]:
        with self._lock:
            data = self._read()
            autos = [a for a in data["automations"] if _visible(a, scope)]
            runs = [r for r in data["runs"] if _visible(r, scope)]
            return {
                "total": len(autos),
                "enabled": sum(1 for a in autos if a.get("enabled", True)),
                "unread_runs": sum(1 for r in runs if r.get("inbox_state") == "unread"),
                "running_runs": sum(1 for r in runs if r.get("status") == "running"),
            }
