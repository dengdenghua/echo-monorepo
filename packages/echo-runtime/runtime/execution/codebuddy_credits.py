"""Read the personal portal's own balance response in a first-party browser session."""

from __future__ import annotations

import asyncio
import math
import sys
import threading
import time
from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from runtime.execution.codebuddy_rewards import HOST, portal_rewards
from runtime.execution.suckers.browser_launch import launch_persistent_chromium
from runtime.execution.workbuddy_checkin import claim_daily, daily_status, station_day
from runtime.execution.workbuddy_desktop_credits import WorkBuddyDesktopCredits
from runtime.platform.process.paths import app_paths
from runtime.platform.ui._browser_helper_profile import secure_profile_dir
from runtime.safety.auth.scope import TenantScope, tenant_scoped_path

PORTAL = "https://www.codebuddy.cn/profile/plans-usage"
WORKBUDDY_PORTAL = f"https://{HOST}/profile/plans-usage"
SUMMARY_PATH = "/billing/meter/get-user-resource-summary"


def _balance(payload: Any) -> float | None:
    if not isinstance(payload, dict) or payload.get("code", 0) != 0:
        return None
    data = payload.get("data")
    packages = data.get("Packages") if isinstance(data, dict) else None
    if not isinstance(packages, list) or not packages:
        return None
    remaining = Decimal(0)
    try:
        for package in packages:
            value = package.get("CycleRemainCapacity") if isinstance(package, dict) else None
            if type(value) not in (int, float, str):
                return None
            capacity = Decimal(str(value))
            if not capacity.is_finite():
                return None
            remaining += max(Decimal(0), capacity)
        number = float(remaining)
    except (ArithmeticError, ValueError):
        return None
    return number if math.isfinite(number) and number >= 0 else None


def _read_balance(page: Any, url: str, interactive: bool, stop: threading.Event) -> dict:
    from playwright.sync_api import Error

    host = urlsplit(url).netloc
    result = None

    def observed(response: Any) -> None:
        nonlocal result
        target = urlsplit(response.url)
        if (
            target.scheme != "https"
            or target.netloc != host
            or target.path not in (SUMMARY_PATH, f"/v2{SUMMARY_PATH}")
            or response.request.method != "POST"
        ):
            return
        if response.ok:
            try:
                amount = _balance(response.json())
            except (Error, ValueError):
                amount = None
            if amount is not None:
                result = {"status": "ready", "balance": amount, "observed_at": int(time.time())}
            elif not interactive:
                result = {"status": "unavailable", "balance": None}
        elif not interactive:
            result = {
                "status": "sign_in" if response.status in (401, 403) else "unavailable",
                "balance": None,
            }

    context = page.context
    context.on("response", observed)
    try:
        page.goto(url, wait_until="commit", timeout=25_000)
        deadline = time.monotonic() + (240 if interactive else 25)
        while (
            result is None
            and not stop.is_set()
            and not page.is_closed()
            and time.monotonic() < deadline
        ):
            if not interactive and "/login" in urlsplit(page.url).path:
                break
            page.wait_for_timeout(250)
        return result or {
            "status": "sign_in" if page.is_closed() or "/login" in page.url else "unavailable",
            "balance": None,
        }
    finally:
        context.remove_listener("response", observed)


def _read_portal(
    folder: Path, interactive: bool, stop: threading.Event, claim_id: str | None
) -> dict:
    from playwright.sync_api import Error, sync_playwright

    profile = folder / "profile"
    profile.mkdir(parents=True, exist_ok=True)
    secure_profile_dir(profile)
    with sync_playwright() as playwright:
        kwargs = {"channel": "msedge"} if sys.platform == "win32" else {}
        context = launch_persistent_chromium(
            playwright.chromium, user_data_dir=str(profile), headless=not interactive, **kwargs
        )
        try:
            page = context.pages[0] if context.pages else context.new_page()
            if claim_id and not claim_id.startswith("daily:"):
                offers, outcome = portal_rewards(page, claim_id)
                try:
                    result = _read_balance(page, WORKBUDDY_PORTAL, False, stop)
                    if result["status"] == "ready" and offers is None:
                        offers, _ = portal_rewards(page, None)
                    if result["status"] == "ready":
                        result["daily"] = daily_status(context.request, f"https://{HOST}")
                except Error:
                    result = {"status": "unavailable", "balance": None}
                return {**result, "rewards": offers, "claim_result": outcome}
            url = WORKBUDDY_PORTAL
            result = _read_balance(page, url, interactive, stop)
            if (
                not interactive
                and result["status"] == "sign_in"
                and (folder / "connected").is_file()
            ):
                # Keep displaying previously linked CodeBuddy-only accounts.
                url = PORTAL
                result = _read_balance(page, url, False, stop)
                if result["status"] == "ready":
                    result["rewards_login_required"] = True
            if result["status"] == "ready":
                origin = f"https://{urlsplit(url).netloc}"
                if claim_id:
                    daily, outcome = claim_daily(
                        context.request, origin, claim_id.removeprefix("daily:")
                    )
                    try:
                        result = _read_balance(page, url, False, stop)
                    except Error:
                        result = {"status": "unavailable", "balance": None}
                    result.update(daily=daily, claim_result=outcome)
                else:
                    result["daily"] = daily_status(context.request, origin)
                if url == WORKBUDDY_PORTAL and result["status"] == "ready":
                    result["rewards"], _ = portal_rewards(page, None)
            elif claim_id:
                result["claim_result"] = "unconfirmed"
            return result
        finally:
            context.close()


@dataclass
class _Session:
    status: str = "sign_in"
    balance: float | None = None
    observed_at: int | None = None
    rewards: list[dict] | None = None
    daily: dict | None = None
    claim_result: str | None = None
    rewards_login_required: bool = False
    pending_claim: str | None = None
    checked: float = 0
    task: asyncio.Task | None = None


class CodeBuddyCreditsBusy(Exception):
    """A different browser operation already owns this account's profile."""


class CodeBuddyCredits:
    def __init__(self) -> None:
        self._sessions: dict[Path, _Session] = {}
        self._stop = threading.Event()
        self._desktop = WorkBuddyDesktopCredits()

    async def read(
        self, scope: TenantScope, *, refresh: bool = False, shell_owner: bool = False
    ) -> dict:
        folder = tenant_scoped_path(app_paths().data_dir / "codebuddy-portal", scope)
        session = self._sessions.get(folder)
        if (session and session.task) or (folder / "connected").is_file():
            official = self.status(scope, refresh=refresh)
            if official["status"] == "loading" and official["balance"] is None:
                cached = self._desktop.cached(scope)
                if cached is not None:
                    # Keep polling the portal while showing the labelled desktop observation.
                    return {**cached, "status": "loading"}
            if official["balance"] is not None or official["status"] not in {
                "unavailable",
                "sign_in",
            }:
                return official
        desktop = await self._desktop.read(scope, refresh=refresh, shell_owner=shell_owner)
        if desktop is not None:
            return desktop
        official = self.status(scope, refresh=refresh)
        if shell_owner and sys.platform == "win32":
            official["desktop_available"] = True
        return official

    def status(
        self,
        scope: TenantScope | None,
        *,
        connect: bool = False,
        refresh: bool = False,
        claim_id: str | None = None,
    ) -> dict:
        folder = tenant_scoped_path(app_paths().data_dir / "codebuddy-portal", scope)
        session = self._sessions.setdefault(folder, _Session())
        linked = folder / "connected"
        if claim_id and session.task is not None and claim_id != session.pending_claim:
            raise CodeBuddyCreditsBusy
        if session.task is None:
            is_daily = bool(
                session.daily
                and session.daily["state"] == "available"
                and session.daily["date"] == station_day()
                and claim_id == f"daily:{session.daily['date']}"
            )
            if (
                claim_id is not None
                and not is_daily
                and not any(r["id"] == claim_id for r in session.rewards or [])
            ):
                session.claim_result = "no_longer_available"
            elif (
                claim_id
                or connect
                or (not session.checked and (folder / "profile").is_dir())
                or (
                    linked.is_file()
                    and (
                        refresh
                        or not session.checked
                        or time.monotonic() - session.checked > 60
                        or (session.daily and session.daily["date"] != station_day())
                    )
                )
            ):
                session.status = "claiming" if claim_id else "connecting" if connect else "loading"
                if connect:
                    session.balance = None
                    session.observed_at = None
                session.rewards = None
                session.daily = None
                session.claim_result = None
                session.pending_claim = claim_id
                session.rewards_login_required = False
                session.task = asyncio.create_task(self._update(session, folder, connect, claim_id))
        return {
            "status": session.status,
            "balance": session.balance,
            **({"observed_at": session.observed_at} if session.observed_at is not None else {}),
            "rewards": session.rewards,
            "daily": session.daily
            if session.daily and session.daily["date"] == station_day()
            else None,
            "claim_result": session.claim_result,
            "rewards_login_required": session.rewards_login_required,
        }

    async def _update(
        self, session: _Session, folder: Path, interactive: bool, claim_id: str | None
    ) -> None:
        try:
            result = await asyncio.to_thread(
                _read_portal, folder, interactive, self._stop, claim_id
            )
            status = result["status"]
            linked = folder / "connected"
            if status == "ready":
                linked.touch()
                session.balance = result["balance"]
                session.observed_at = result.get("observed_at") or int(time.time())
            elif status == "sign_in":
                session.balance = None
                session.observed_at = None
                linked.unlink(missing_ok=True)
            # A transient failure leaves the last verified reading in this account's
            # session. Reconnecting or losing authentication clears it explicitly.
            session.status = status
            session.rewards = result.get("rewards")
            session.daily = result.get("daily")
            session.claim_result = result.get("claim_result")
            session.rewards_login_required = result.get("rewards_login_required", False)
        except Exception:
            # Closed login windows and optional browser installation failures
            # must not surface page contents or credentials in HTTP responses.
            session.status = "unavailable"
            if claim_id:
                session.claim_result = "unconfirmed"
        finally:
            session.checked = time.monotonic()
            session.pending_claim = None
            session.task = None

    async def close(self) -> None:
        self._stop.set()
        await asyncio.gather(*(s.task for s in self._sessions.values() if s.task))
