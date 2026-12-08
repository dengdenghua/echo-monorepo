"""Local CodeBuddy account helpers; the official CLI owns credentials."""

from __future__ import annotations

import asyncio
import json
import re
from typing import TYPE_CHECKING, Any

from fastapi import HTTPException, Request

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
from runtime.execution.codebuddy_events import CodeBuddyError
from runtime.execution.engine_observations import engine_observations
from runtime.safety.auth.scope import scope_from_request

if TYPE_CHECKING:
    from ._config_endpoints import _ConfigCtx

_LOGIN_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")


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
