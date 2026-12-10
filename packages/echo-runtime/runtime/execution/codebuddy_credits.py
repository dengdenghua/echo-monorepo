"""Read the personal portal's own balance response in a first-party browser session."""

from __future__ import annotations

import asyncio
import math
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from runtime.execution.codebuddy_rewards import HOST, portal_rewards
from runtime.execution.suckers.browser_launch import launch_persistent_chromium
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
    value = data.get("TotalCredits") if isinstance(data, dict) else None
    if type(value) not in (int, float, str):
        return None
    try:
        number = float(value)
    except (OverflowError, ValueError):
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
            or target.path != SUMMARY_PATH
            or response.request.method != "POST"
        ):
            return
        if response.ok:
            try:
                amount = _balance(response.json())
            except (Error, ValueError):
                amount = None
            if amount is not None:
                result = {"status": "ready", "balance": amount}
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
            if claim_id:
                offers, outcome = portal_rewards(page, claim_id)
                try:
                    result = _read_balance(page, WORKBUDDY_PORTAL, False, stop)
                    if result["status"] == "ready" and offers is None:
                        offers, _ = portal_rewards(page, None)
                except Error:
                    result = {"status": "unavailable", "balance": None}
                return {**result, "rewards": offers, "claim_result": outcome}
            result = _read_balance(page, WORKBUDDY_PORTAL, interactive, stop)
            if result["status"] == "ready":
                result["rewards"], _ = portal_rewards(page, None)
            elif (
                not interactive
                and result["status"] == "sign_in"
                and (folder / "connected").is_file()
            ):
                # Keep displaying previously linked CodeBuddy-only accounts.
                result = _read_balance(page, PORTAL, False, stop)
                if result["status"] == "ready":
                    result["rewards_login_required"] = True
            return result
        finally:
            context.close()


@dataclass
class _Session:
    status: str = "sign_in"
    balance: float | None = None
    rewards: list[dict] | None = None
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
            if claim_id is not None and not any(r["id"] == claim_id for r in session.rewards or []):
                session.claim_result = "no_longer_available"
            elif (
                claim_id
                or connect
                or (
                    linked.is_file()
                    and (refresh or not session.checked or time.monotonic() - session.checked > 60)
                )
            ):
                session.status = "claiming" if claim_id else "connecting" if connect else "loading"
                session.balance = None
                session.rewards = None
                session.claim_result = None
                session.pending_claim = claim_id
                session.rewards_login_required = False
                session.task = asyncio.create_task(self._update(session, folder, connect, claim_id))
        return {
            "status": session.status,
            "balance": session.balance,
            "rewards": session.rewards,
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
            elif status == "sign_in":
                linked.unlink(missing_ok=True)
            session.status, session.balance = status, result["balance"]
            session.rewards = result.get("rewards")
            session.claim_result = result.get("claim_result")
            session.rewards_login_required = result.get("rewards_login_required", False)
        except Exception:
            # Closed login windows and optional browser installation failures
            # must not surface page contents or credentials in HTTP responses.
            session.status, session.balance = "unavailable", None
            if claim_id:
                session.claim_result = "unconfirmed"
        finally:
            session.checked = time.monotonic()
            session.pending_claim = None
            session.task = None

    async def close(self) -> None:
        self._stop.set()
        await asyncio.gather(*(s.task for s in self._sessions.values() if s.task))
