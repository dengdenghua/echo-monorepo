"""Local DeepSeek Harness (dsh) account, API key, model catalog, and balance helpers."""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Any

from fastapi import HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict

from runtime.execution.dsh_account import (
    clear_api_key,
    fetch_quota,
    launch_login,
    login_launch_supported,
    save_api_key,
)
from runtime.execution.dsh_backend import (
    inspect_readiness,
    model_capabilities,
    model_catalog,
)
from runtime.execution.dsh_events import DshError
from runtime.execution.engine_observations import engine_observations
from runtime.safety.auth.scope import scope_from_request

if TYPE_CHECKING:
    from ._config_endpoints import _ConfigCtx


class _DshApiKeyPayload(BaseModel):
    model_config = ConfigDict(extra="allow")
    api_key: str | None = ""


def _register_dsh(router: Any, ctx: _ConfigCtx) -> None:
    @router.get("/api/config/dsh/status", tags=["config"])
    async def dsh_status(request: Request) -> dict[str, Any]:
        scope = scope_from_request(request)
        ready = await asyncio.to_thread(inspect_readiness, scope)
        return {
            **ready,
            **engine_observations(scope, "dsh"),
            "login_launch_supported": ready["available"] and login_launch_supported(),
        }

    @router.get("/api/config/dsh/models", tags=["config"])
    async def dsh_models(request: Request) -> dict[str, Any]:
        scope_from_request(request)
        models = await asyncio.to_thread(model_catalog)
        return {
            "models": models,
            "controls": {"effort": True, "autocompact": False},
            "model_capabilities": model_capabilities(models),
        }

    @router.put("/api/config/dsh/api-key", tags=["config"])
    async def dsh_save_api_key(
        request: Request,
        payload: _DshApiKeyPayload | None = None,
    ) -> dict[str, Any]:
        ctx.require_admin(request)
        raw_key = str((payload.api_key if payload else "") or "")
        try:
            saved = await asyncio.to_thread(save_api_key, raw_key)
        except DshError as exc:
            raise HTTPException(400, str(exc)) from None
        scope = scope_from_request(request)
        ready = await asyncio.to_thread(inspect_readiness, scope)
        return {**ready, **saved}

    @router.delete("/api/config/dsh/api-key", tags=["config"])
    async def dsh_clear_api_key(request: Request) -> dict[str, Any]:
        ctx.require_admin(request)
        cleared = await asyncio.to_thread(clear_api_key)
        scope = scope_from_request(request)
        ready = await asyncio.to_thread(inspect_readiness, scope)
        return {**ready, **cleared}

    @router.post("/api/config/dsh/login", tags=["config"])
    async def dsh_login(request: Request) -> dict[str, object]:
        ctx.require_admin(request)
        try:
            return await asyncio.to_thread(launch_login)
        except DshError as exc:
            raise HTTPException(409, str(exc)) from None

    @router.get("/api/config/dsh/quota", tags=["config"])
    async def dsh_quota(
        request: Request,
        force: bool = Query(default=False),
    ) -> dict[str, Any]:
        scope = scope_from_request(request)
        return await asyncio.to_thread(fetch_quota, force=force, scope=scope)
