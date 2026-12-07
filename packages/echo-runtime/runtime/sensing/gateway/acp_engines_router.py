"""HUB CRUD & handshake probe endpoints for user-configured Custom ACP engines."""

from __future__ import annotations

import asyncio
import os
from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from runtime.execution.acp_custom_backend import (
    inspect_readiness,
    model_capabilities,
    model_catalog,
)
from runtime.execution.acp_custom_registry import (
    CustomAcpEngine,
    CustomAcpRegistry,
    CustomAcpValidationError,
    custom_acp_presets,
    probe_custom_acp_engine,
)
from runtime.execution.acp_session_pool import AcpSessionPool
from runtime.execution.engine_packages.acp_account import (
    clear_api_key as clear_managed_acp_api_key,
)
from runtime.execution.engine_packages.acp_account import (
    detect_all_auth_states,
    detect_auth_state,
)
from runtime.execution.engine_packages.acp_account import (
    launch_login as launch_managed_acp_login,
)
from runtime.execution.engine_packages.acp_account import (
    save_api_key as save_managed_acp_api_key,
)
from runtime.safety.auth.principal import require_roles

ACP_ADMIN_REQUIRED = "只有管理员可以配置或探测自定义 ACP 引擎，请联系本机管理员。"
ACP_LOCAL_ONLY = "自定义 ACP 引擎管理与探测仅在本机模式下开放。"


class CustomAcpEngineUpsertBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    command: str
    args: list[str] = Field(default_factory=list)
    env: dict[str, str] = Field(default_factory=dict)
    default_model: str = "auto"
    description: str = ""
    preset: str = "custom"
    enabled: bool = True
    supports_vision: bool = True
    allow_fs: bool = False
    allow_terminal: bool = False


class CustomAcpEngineUpdateBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    command: str | None = None
    args: list[str] | None = None
    env: dict[str, str] | None = None
    default_model: str | None = None
    description: str | None = None
    preset: str | None = None
    enabled: bool | None = None
    supports_vision: bool | None = None
    allow_fs: bool | None = None
    allow_terminal: bool | None = None


class ManagedAcpApiKeyBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    api_key: str = Field(..., min_length=1)


def _require_local_mode() -> None:
    if os.environ.get("ECHO_DEPLOYMENT_MODE", "local").strip().lower() != "local":
        raise HTTPException(403, ACP_LOCAL_ONLY)


def _register_managed_acp_auth_routes(
    router: APIRouter,
    *,
    auth_fn: Callable[[Request], None],
    admin_fn: Callable[[Request], None],
    local_mode_fn: Callable[[], None],
) -> None:
    @router.get("/api/engines/acp/managed/auth")
    async def list_managed_acp_auth(request: Request) -> dict[str, Any]:
        auth_fn(
            request
        )  # AUTH-OK: actor-agnostic — machine-wide managed ACP auth status; mutations require admin
        states = await asyncio.to_thread(detect_all_auth_states)
        return {"engines": states}

    @router.put("/api/engines/acp/managed/{engine_id}/api-key")
    async def put_managed_acp_api_key(
        request: Request,
        engine_id: str,
        body: ManagedAcpApiKeyBody,
    ) -> dict[str, Any]:
        admin_fn(request)
        local_mode_fn()
        try:
            await asyncio.to_thread(save_managed_acp_api_key, engine_id, body.api_key)
            state = await asyncio.to_thread(detect_auth_state, engine_id)
        except KeyError as exc:
            raise HTTPException(404, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        return {"ok": True, "engine": state}

    @router.delete("/api/engines/acp/managed/{engine_id}/api-key")
    async def delete_managed_acp_api_key(
        request: Request,
        engine_id: str,
    ) -> dict[str, Any]:
        admin_fn(request)
        local_mode_fn()
        try:
            await asyncio.to_thread(clear_managed_acp_api_key, engine_id)
            state = await asyncio.to_thread(detect_auth_state, engine_id)
        except KeyError as exc:
            raise HTTPException(404, str(exc)) from exc
        return {"ok": True, "engine": state}

    @router.post("/api/engines/acp/managed/{engine_id}/login")
    async def post_managed_acp_login(
        request: Request,
        engine_id: str,
    ) -> dict[str, Any]:
        admin_fn(request)
        local_mode_fn()
        try:
            result = await asyncio.to_thread(launch_managed_acp_login, engine_id)
            state = await asyncio.to_thread(detect_auth_state, engine_id)
        except KeyError as exc:
            raise HTTPException(404, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        except RuntimeError as exc:
            raise HTTPException(400, str(exc)) from exc
        return {**result, "engine": state}


def create_acp_engines_router(
    *,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
    registry: CustomAcpRegistry | None = None,
) -> APIRouter:
    router = APIRouter(tags=["engines"])
    store = registry or CustomAcpRegistry()

    def _auth(request: Request) -> None:
        from runtime.sensing.gateway.openai_gateway_router import _resolve_actor

        if require_auth and identity_store is None:
            raise HTTPException(401, "auth required")
        _resolve_actor(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )  # AUTH-OK: actor-agnostic — machine-wide engine list; mutations require admin below

    def _require_admin(request: Request) -> None:
        try:
            require_roles(
                request,
                identity_store,
                require_auth,
                ("admin",),
                jwt_secret=jwt_secret,
                jwt_issuer=jwt_issuer,
                jwt_audience=jwt_audience,
            )
        except HTTPException as exc:
            if exc.status_code != 403:
                raise
            raise HTTPException(403, ACP_ADMIN_REQUIRED) from exc

    @router.get("/api/engines/acp")
    async def list_custom_acp_engines(request: Request) -> dict[str, Any]:
        _auth(request)  # AUTH-OK: actor-agnostic — machine-wide ACP engines
        entries = await asyncio.to_thread(store.list_engines)
        return {
            "engines": [store.public_dict(item) for item in entries],
            "presets": custom_acp_presets(),
        }

    @router.get("/api/engines/acp/status")
    async def custom_acp_status(request: Request) -> dict[str, Any]:
        _auth(request)  # AUTH-OK: actor-agnostic — machine-wide ACP readiness
        status = await asyncio.to_thread(inspect_readiness, None, registry=store)
        models = await asyncio.to_thread(model_catalog, registry=store)
        caps = await asyncio.to_thread(model_capabilities, registry=store)
        return {
            **status,
            "models": models,
            "model_capabilities": caps,
        }

    @router.post("/api/engines/acp")
    async def upsert_custom_acp_engine(
        request: Request,
        body: CustomAcpEngineUpsertBody,
    ) -> dict[str, Any]:
        _auth(request)  # AUTH-OK: actor-agnostic — admin role checked next
        _require_admin(request)
        _require_local_mode()
        try:
            candidate = CustomAcpEngine.from_dict(body.model_dump())
            saved = await asyncio.to_thread(store.upsert, candidate, preserve_masked_env=True)
        except CustomAcpValidationError as exc:
            raise HTTPException(400, str(exc)) from exc
        return {"engine": store.public_dict(saved)}

    @router.put("/api/engines/acp/{engine_id}")
    async def update_custom_acp_engine(
        engine_id: str,
        request: Request,
        body: CustomAcpEngineUpdateBody,
    ) -> dict[str, Any]:
        _auth(request)  # AUTH-OK: actor-agnostic — admin role checked next
        _require_admin(request)
        _require_local_mode()
        existing = await asyncio.to_thread(store.get, engine_id)
        if existing is None:
            raise HTTPException(404, f"未找到自定义 ACP 引擎: {engine_id}")
        merged = {
            **existing.to_storage_dict(),
            **body.model_dump(exclude_unset=True),
            "id": existing.id,
        }
        try:
            candidate = CustomAcpEngine.from_dict(merged)
            saved = await asyncio.to_thread(store.upsert, candidate, preserve_masked_env=True)
        except CustomAcpValidationError as exc:
            raise HTTPException(400, str(exc)) from exc
        return {"engine": store.public_dict(saved)}

    @router.delete("/api/engines/acp/{engine_id}")
    async def delete_custom_acp_engine(engine_id: str, request: Request) -> dict[str, Any]:
        _auth(request)  # AUTH-OK: actor-agnostic — admin role checked next
        _require_admin(request)
        _require_local_mode()
        deleted = await asyncio.to_thread(store.delete, engine_id)
        if not deleted:
            raise HTTPException(404, f"未找到自定义 ACP 引擎: {engine_id}")
        return {"deleted": True, "id": engine_id.strip().lower()}

    @router.post("/api/engines/acp/{engine_id}/probe")
    async def probe_custom_acp(engine_id: str, request: Request) -> dict[str, Any]:
        _auth(request)  # AUTH-OK: actor-agnostic — admin role checked next
        _require_admin(request)
        _require_local_mode()
        existing = await asyncio.to_thread(store.get, engine_id)
        if existing is None:
            raise HTTPException(404, f"未找到自定义 ACP 引擎: {engine_id}")
        result = await probe_custom_acp_engine(existing)
        if result.get("ok"):
            models = tuple(
                str(m).strip() for m in (result.get("discovered_models") or ()) if str(m).strip()
            )
            efforts = tuple(
                str(e).strip() for e in (result.get("discovered_efforts") or ()) if str(e).strip()
            )
            if models != existing.discovered_models or efforts != existing.discovered_efforts:
                updated = CustomAcpEngine(
                    **{
                        **existing.to_storage_dict(),
                        "discovered_models": models,
                        "discovered_efforts": efforts,
                    }
                )
                await asyncio.to_thread(store.upsert, updated, preserve_masked_env=False)
        return result

    _register_managed_acp_auth_routes(
        router,
        auth_fn=_auth,
        admin_fn=_require_admin,
        local_mode_fn=_require_local_mode,
    )
    return router


def mount_acp_engines_router(ctx: Any) -> None:
    """Mount custom ACP engine endpoints and register pool cleanup at app shutdown."""
    ctx.app.include_router(
        create_acp_engines_router(
            identity_store=ctx.identity_store,
            require_auth=ctx.require_auth,
            jwt_secret=ctx.jwt_secret,
            jwt_issuer=ctx.jwt_issuer,
            jwt_audience=ctx.jwt_audience,
        )
    )

    async def _close_acp_session_pool() -> None:
        pool = getattr(getattr(ctx, "realtime_runtime", None), "_acp_session_pool", None)
        if isinstance(pool, AcpSessionPool):
            await pool.aclose_all()

    ctx.app.router.add_event_handler("shutdown", _close_acp_session_pool)


__all__ = [
    "create_acp_engines_router",
    "mount_acp_engines_router",
]
