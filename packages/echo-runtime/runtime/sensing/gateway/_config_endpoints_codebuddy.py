"""Local CodeBuddy account helpers; the official CLI owns credentials."""

from __future__ import annotations

import asyncio
import json
import re
from datetime import date
from typing import TYPE_CHECKING, Any
from urllib.parse import urlsplit

from fastapi import HTTPException, Request

from runtime.adapters.integrations.local_auth.owner import request_from_loopback_chain
from runtime.execution.codebuddy_account import (
    ALLOWED_AUTH_METHOD_IDS,
    ALLOWED_AUTH_METHODS,
    DEFAULT_AUTH_METHOD_ID,
    CodeBuddyAccountConflict,
    CodeBuddyAccountService,
    launch_login,
    login_launch_supported,
    terminal_login_launch_supported,
)
from runtime.execution.codebuddy_backend import (
    control_capabilities,
    inspect_readiness,
    model_catalog,
)
from runtime.execution.codebuddy_credits import CodeBuddyCreditsBusy
from runtime.execution.codebuddy_events import CodeBuddyError
from runtime.execution.codebuddy_rewards import TASK_CODE
from runtime.execution.engine_observations import engine_observations
from runtime.safety.auth.origin_policy import (
    FIRST_PARTY_ORIGINS,
    is_loopback_hostname,
    normalize_origin,
)
from runtime.safety.auth.scope import TenantScope, scope_from_request

if TYPE_CHECKING:
    from ._config_endpoints import _ConfigCtx

_LOGIN_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")


def _local_credit_request(request: Request) -> bool:
    if not request_from_loopback_chain(request):
        return False
    headers = request.headers
    host = headers.get("host", "")
    target = normalize_origin(f"{request.scope['scheme']}://{host}")
    target_host = urlsplit(target).hostname or ""
    if not is_loopback_hostname(target_host) and not (
        request.client and request.client.host == "testclient" and target_host == "testserver"
    ):
        return False
    origins = headers.getlist("origin")
    sites = headers.getlist("sec-fetch-site")
    if len(origins) > 1 or len(sites) > 1:
        return False
    if origins and origins[0] in FIRST_PARTY_ORIGINS:
        return True
    site = sites[0] if sites else None
    if site not in {None, "same-origin", "none"}:
        return False
    if not origins:
        referer = headers.get("referer")
        if not referer:
            return True
        try:
            ref = urlsplit(referer)
        except ValueError:
            return False
        origin = normalize_origin(f"{ref.scheme}://{ref.netloc}")
    else:
        origin = normalize_origin(origins[0])
    parsed = urlsplit(origin)
    # The Vite proxy rewrites Host. Fetch Metadata preserves the browser's
    # same-origin determination relative to the original localhost frontend.
    return (
        parsed.scheme in {"http", "https"}
        and is_loopback_hostname(parsed.hostname or "")
        and (origin == target or site == "same-origin")
    )


def _unavailable_account_snapshot() -> dict[str, Any]:
    return {
        "login_flow": "acp",
        "authenticated": None,
        "account": None,
        "auth_methods": [dict(item) for item in ALLOWED_AUTH_METHODS],
        "login_pending": False,
        "login_id": None,
        "login_method": None,
        "auth_url": None,
        "login_error": None,
    }


async def _parse_login_request(request: Request) -> tuple[str, str]:
    raw_body = await request.body()
    if not raw_body.strip():
        return "acp", DEFAULT_AUTH_METHOD_ID
    try:
        payload = json.loads(raw_body)
    except (ValueError, UnicodeDecodeError):
        raise HTTPException(400, "CodeBuddy login request is invalid") from None
    if not isinstance(payload, dict):
        raise HTTPException(400, "CodeBuddy login request is invalid")
    flow = payload.get("flow", "acp")
    if flow not in {"acp", "official_cli"}:
        raise HTTPException(400, "CodeBuddy login flow is invalid")
    method_id = payload.get("method_id", DEFAULT_AUTH_METHOD_ID)
    if not isinstance(method_id, str) or method_id not in ALLOWED_AUTH_METHOD_IDS:
        raise HTTPException(400, "CodeBuddy login method is invalid")
    return flow, method_id


def _register_codebuddy(router: Any, ctx: _ConfigCtx) -> None:
    accounts = getattr(ctx, "codebuddy_accounts", None) or CodeBuddyAccountService()

    def portal_scope(request: Request) -> TenantScope | None:
        if not getattr(request.app.state, "echo_allow_local_workspace_access", False):
            return None
        if not _local_credit_request(request):
            raise HTTPException(403, "CodeBuddy portal connection requires the local desktop")
        scope = scope_from_request(request)
        if scope is None:
            raise HTTPException(401, "Sign in to Echo to connect a CodeBuddy account")
        return scope

    def portal_status(
        request: Request, *, connect: bool = False, claim_id: str | None = None
    ) -> dict:
        scope = portal_scope(request)
        if scope is None:
            return {"status": "unsupported", "balance": None}
        return ctx.codebuddy_credits.status(scope, connect=connect, claim_id=claim_id)

    @router.get("/api/config/codebuddy/credits", tags=["config"])
    async def codebuddy_credits(request: Request, refresh: bool = False) -> dict:
        scope = portal_scope(request)
        if scope is None:
            return {"status": "unsupported", "balance": None}
        shell_owner = getattr(request.app.state, "echo_desktop_owner_scope", None) == scope
        return await ctx.codebuddy_credits.read(scope, refresh=refresh, shell_owner=shell_owner)

    @router.post("/api/config/codebuddy/credits/connect", tags=["config"])
    async def connect_codebuddy_credits(request: Request) -> dict:
        return portal_status(request, connect=True)

    @router.post("/api/config/codebuddy/credits/rewards/{reward_id}/claim", tags=["config"])
    async def claim_codebuddy_reward(request: Request, reward_id: str) -> dict:
        if not TASK_CODE.fullmatch(reward_id):
            raise HTTPException(400, "Invalid credit reward")
        try:
            return portal_status(request, claim_id=reward_id)
        except CodeBuddyCreditsBusy as exc:
            raise HTTPException(409, "Another credit operation is in progress") from exc

    @router.post("/api/config/codebuddy/credits/daily-checkin/{day}", tags=["config"])
    async def claim_workbuddy_daily(request: Request, day: date) -> dict:
        try:
            return portal_status(request, claim_id=f"daily:{day.isoformat()}")
        except CodeBuddyCreditsBusy as exc:
            raise HTTPException(409, "Another credit operation is in progress") from exc

    @router.get("/api/config/codebuddy/status", tags=["config"])
    async def codebuddy_status(
        request: Request,
        include_account: bool = False,
        refresh: bool = False,
    ) -> dict[str, Any]:
        scope = scope_from_request(request)
        ready = await asyncio.to_thread(inspect_readiness, scope)
        if ready["available"]:
            account_state = (
                await accounts.read_account(force_refresh=refresh)
                if include_account
                else accounts.snapshot()
            )
        else:
            account_state = _unavailable_account_snapshot()
        return {
            **ready,
            **engine_observations(scope, "codebuddy"),
            **account_state,
            "login_launch_supported": ready["available"] and login_launch_supported(),
            "terminal_fallback_supported": (
                ready["available"] and terminal_login_launch_supported()
            ),
        }

    @router.get("/api/config/codebuddy/models", tags=["config"])
    async def codebuddy_models(request: Request) -> dict[str, Any]:
        scope_from_request(request)
        from runtime.execution.codebuddy_model_capabilities import model_capabilities

        models = await asyncio.to_thread(model_catalog)
        return {
            "models": models,
            "controls": await asyncio.to_thread(control_capabilities),
            "model_capabilities": await asyncio.to_thread(model_capabilities, models),
        }

    @router.post("/api/config/codebuddy/login", tags=["config"])
    async def codebuddy_login(request: Request) -> dict[str, object]:
        ctx.require_admin(request)  # The official CLI account is machine-wide.
        flow, method_id = await _parse_login_request(request)
        try:
            if flow == "official_cli":
                return await asyncio.to_thread(launch_login)
            return await accounts.start_login(method_id=method_id)
        except CodeBuddyAccountConflict as exc:
            raise HTTPException(409, str(exc)) from None
        except CodeBuddyError as exc:
            raise HTTPException(409, str(exc)) from None

    @router.post("/api/config/codebuddy/login/{login_id}/cancel", tags=["config"])
    async def codebuddy_cancel_login(
        login_id: str,
        request: Request,
    ) -> dict[str, object]:
        ctx.require_admin(request)
        if not _LOGIN_ID_RE.match(login_id):
            raise HTTPException(400, "CodeBuddy login_id is invalid")
        return await accounts.cancel_login(login_id)
