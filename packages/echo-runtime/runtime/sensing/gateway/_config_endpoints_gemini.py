"""Local Google Gemini CLI account & model helpers; the official CLI owns credentials."""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Any

from fastapi import HTTPException, Request

from runtime.execution.engine_observations import engine_observations
from runtime.execution.gemini_account import launch_login, login_launch_supported
from runtime.execution.gemini_backend import (
    inspect_readiness,
    model_capabilities,
    model_catalog,
)
from runtime.execution.gemini_events import GeminiError
from runtime.safety.auth.scope import scope_from_request

if TYPE_CHECKING:
    from ._config_endpoints import _ConfigCtx


def _register_gemini(router: Any, ctx: _ConfigCtx) -> None:
    @router.get("/api/config/gemini/status", tags=["config"])
    async def gemini_status(request: Request) -> dict[str, Any]:
        scope = scope_from_request(request)
        ready = await asyncio.to_thread(inspect_readiness, scope)
        return {
            **ready,
            **engine_observations(scope, "gemini"),
            "login_launch_supported": ready["available"] and login_launch_supported(),
        }

    @router.get("/api/config/gemini/models", tags=["config"])
    async def gemini_models(request: Request) -> dict[str, Any]:
        scope_from_request(request)
        models = await asyncio.to_thread(model_catalog)
        return {
            "models": models,
            "controls": {"effort": False, "autocompact": False},
            "model_capabilities": model_capabilities(models),
        }

    @router.post("/api/config/gemini/login", tags=["config"])
    async def gemini_login(request: Request) -> dict[str, object]:
        ctx.require_admin(request)
        try:
            return await asyncio.to_thread(launch_login)
        except GeminiError as exc:
            raise HTTPException(409, str(exc)) from None
