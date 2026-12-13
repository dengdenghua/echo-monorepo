"""Read the WorkBuddy balance displayed on this device, bound to one Echo identity.

A desktop shell owner can bind in the UI. For a local web preview, the OS owner
can bind the visible WorkBuddy account with this module's --tenant and --actor.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from pathlib import Path
from sys import float_info

from runtime.execution.workbuddy_checkin import station_day
from runtime.platform.io.transactional import JsonMutation, mutate_json_file
from runtime.platform.process.paths import app_paths
from runtime.safety.auth.scope import TenantScope, tenant_scoped_path


def _receipt_path(scope: TenantScope) -> Path:
    return tenant_scoped_path(app_paths().data_dir / "workbuddy-desktop", scope) / "balance.json"


def _read(path: Path) -> dict | None:
    try:
        record = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return record if isinstance(record, dict) and record.get("account_name") else None


def _write(path: Path, record: dict, *, previous: dict | None = None) -> dict | None:
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)

    def validate(data: object) -> None:
        if not isinstance(data, dict):
            raise ValueError("Invalid desktop balance record")

    def update(data: dict) -> JsonMutation:
        if data != (previous or {}):
            # A different reader or a new binding won while the window was being read.
            return JsonMutation(_snapshot(data), changed=False)
        data.clear()
        data.update(record)
        return JsonMutation(_snapshot(data))

    return mutate_json_file(
        path, default_factory=dict, validate=validate, mutate=update, mode=0o600
    )


def _snapshot(record: dict | None) -> dict | None:
    if not record:
        return None
    amount = record.get("balance")
    seen = record.get("observed_at")
    name = record.get("account_name")
    if not isinstance(name, str) or not name.strip() or len(name) > 180:
        return None
    if type(amount) not in (int, float) or not 0 <= amount <= float_info.max:
        return None
    if type(seen) is not int or not 0 < seen <= time.time() + 60:
        return None
    result = {
        "status": "ready",
        "source": "workbuddy_desktop",
        "desktop_account": record["account_name"],
        "balance": amount,
        "observed_at": seen,
    }
    daily = record.get("daily")
    if (
        isinstance(daily, dict)
        and daily.get("date") == station_day()
        and daily.get("state") in ("available", "claimed")
        and type(daily.get("amount")) is int
        and daily["amount"] > 0
    ):
        result["daily"] = {key: daily[key] for key in ("state", "amount", "date")}
    return result


def _observe(
    path: Path,
    *,
    open_menu: bool,
    allow_bind: bool,
    replace: bool = False,
    require_fresh: bool = False,
) -> dict | None:
    from runtime.execution.workbuddy_desktop_balance import read_desktop_balance

    record = _read(path)
    if not record and not allow_bind:
        return None
    observed = read_desktop_balance(open_menu=open_menu)
    if not observed:
        if require_fresh:
            return None
        cached = _snapshot(record)
        if cached and open_menu:
            cached["desktop_refresh_unavailable"] = True
        return cached
    if record and observed["account_name"] != record["account_name"] and not replace:
        # A different person opened WorkBuddy. Never copy their balance to this actor.
        if record.get("balance") is not None:
            _write(path, {"account_name": record["account_name"]}, previous=record)
        return None
    current = {**observed, "observed_at": int(time.time())}
    if not current.get("daily") and record and record["account_name"] == current["account_name"]:
        current["daily"] = record.get("daily")
    result = _snapshot(current)
    if result:
        return _write(path, current, previous=record)
    return result


class WorkBuddyDesktopCredits:
    def __init__(self) -> None:
        self._checked: dict[Path, float] = {}
        self._last_refresh: dict[Path, tuple[float, bool]] = {}
        self._lock = asyncio.Lock()

    @staticmethod
    def cached(scope: TenantScope) -> dict | None:
        if sys.platform != "win32":
            return None
        return _snapshot(_read(_receipt_path(scope)))

    async def read(self, scope: TenantScope, *, refresh: bool, shell_owner: bool) -> dict | None:
        if sys.platform != "win32":
            return None
        path = _receipt_path(scope)
        if not shell_owner and not path.is_file():
            return None
        async with self._lock:
            last = self._checked.get(path)
            if not refresh and last is not None and time.monotonic() - last < 55:
                return _snapshot(_read(path))
            recent = self._last_refresh.get(path)
            if refresh and recent and time.monotonic() - recent[0] < 2:
                cached = _snapshot(_read(path))
                if cached and recent[1]:
                    cached["desktop_refresh_unavailable"] = True
                return cached
            try:
                result = await asyncio.to_thread(
                    _observe,
                    path,
                    open_menu=refresh,
                    allow_bind=shell_owner,
                    replace=shell_owner and refresh,
                )
            except (OSError, RuntimeError, ValueError):
                result = _snapshot(_read(path))
                if result and refresh:
                    result["desktop_refresh_unavailable"] = True
            self._checked[path] = time.monotonic()
            if refresh:
                self._last_refresh[path] = (
                    self._checked[path],
                    bool(result and result.get("desktop_refresh_unavailable")),
                )
            return result


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Bind the visible WorkBuddy balance to a local Echo account"
    )
    parser.add_argument("--tenant", required=True)
    parser.add_argument("--actor", required=True)
    args = parser.parse_args()
    path = _receipt_path(TenantScope(args.tenant, args.actor))
    if sys.platform != "win32":
        parser.exit(1, "WorkBuddy desktop balance currently requires Windows.\n")
    result = _observe(path, open_menu=True, allow_bind=True, replace=True, require_fresh=True)
    if not result:
        parser.exit(1, "Open the signed-in WorkBuddy profile menu on this desktop and retry.\n")
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
