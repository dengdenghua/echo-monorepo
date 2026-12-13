"""Local Google Antigravity CLI (`agy`) account & model helpers."""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Any

from fastapi import HTTPException, Query, Request

from runtime.execution.antigravity_account import launch_login, login_launch_supported
from runtime.execution.antigravity_backend import (
    clear_login_status_cache,
    inspect_readiness,
    model_capabilities,
    model_catalog,
)
from runtime.execution.antigravity_events import AntigravityError
from runtime.execution.antigravity_quota import fetch_quota
from runtime.execution.engine_observations import engine_observations
from runtime.safety.auth.scope import scope_from_request

if TYPE_CHECKING:
    from ._config_endpoints import _ConfigCtx


def _register_antigravity(router: Any, ctx: _ConfigCtx) -> None:
    @router.get("/api/config/antigravity/status", tags=["config"])
    async def antigravity_status(
        request: Request,
        force: bool = Query(default=False),
    ) -> dict[str, Any]:
        scope = scope_from_request(request)
        if force:
            clear_login_status_cache()
        ready = await asyncio.to_thread(inspect_readiness, scope)
        return {
            **ready,
            **engine_observations(scope, "antigravity"),
            "login_launch_supported": ready["available"] and login_launch_supported(),
        }

    @router.get("/api/config/antigravity/models", tags=["config"])
    async def antigravity_models(request: Request) -> dict[str, Any]:
        scope_from_request(request)
        models = await asyncio.to_thread(model_catalog)
        return {
            "models": models,
            "controls": {"effort": True, "autocompact": False},
            "model_capabilities": model_capabilities(models),
        }

    @router.post("/api/config/antigravity/login", tags=["config"])
    async def antigravity_login(request: Request) -> dict[str, object]:
        ctx.require_admin(request)
        try:
            return await asyncio.to_thread(launch_login)
        except AntigravityError as exc:
            raise HTTPException(409, str(exc)) from None

    @router.get("/api/config/antigravity/quota", tags=["config"])
    async def antigravity_quota(
        request: Request,
        force: bool = Query(default=False),
    ) -> dict[str, Any]:
        scope = scope_from_request(request)
        return await asyncio.to_thread(fetch_quota, force=force, scope=scope)
