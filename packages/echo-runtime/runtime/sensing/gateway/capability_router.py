"""统一「插件」市场路由 —— 所有外部能力(WorkBuddy MCP 服务 + Codex 插件)统一叫插件。

给前端一套统一「插件市场」:

  GET    /api/capabilities                   统一列表(连接器 + 插件)
  GET    /api/capabilities/{id}              单个能力详情
  POST   /api/capabilities/{id}/install      安装(技能→skills, 连接器 MCP 登记)
  DELETE /api/capabilities/{id}/install      卸载
  POST   /api/capabilities/{id}/enable       启用
  POST   /api/capabilities/{id}/disable      禁用
  GET    /api/capabilities/{id}/status       认证/连接状态
  POST   /api/capabilities/{id}/connect      认证编排(连接器)
  POST   /api/capabilities/{id}/disconnect   断开
  GET    /api/capabilities/{id}/device-flow 恢复 CLI 设备流授权态
  DELETE /api/capabilities/{id}/device-flow 取消 CLI 设备流并回收进程
  GET    /api/capabilities/{id}/headers      认证注入头

统一模型: runtime/platform/capabilities/capability_registry.py
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import mimetypes
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass
from typing import Any

try:
    from fastapi import APIRouter, Depends, HTTPException, Query, Request
    from fastapi.responses import FileResponse

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    APIRouter = None  # type: ignore[assignment, misc]
    Depends = None  # type: ignore[assignment, misc]
    HTTPException = None  # type: ignore[assignment, misc]
    Query = None  # type: ignore[assignment, misc]
    Request = None  # type: ignore[assignment, misc]
    FileResponse = None  # type: ignore[assignment, misc]

from runtime.platform.connectors import oauth_support
from runtime.platform.connectors.auth_orchestrator import RefreshCleanupRequiredError
from runtime.platform.plugins.codex_exclusions import (
    filter_conflicting_remote_codex_plugins,
    is_curated_hidden_plugin,
)
from runtime.safety.auth.scope import scope_from_request
from runtime.sensing._fastapi_guard import require_fastapi
from runtime.sensing.gateway._capability_icons import CapabilityIconIndex
from runtime.sensing.gateway._codex_catalog_reader import CodexCatalogReader
from runtime.sensing.gateway._device_flow_models import (
    DeviceFlowCancelResponse,
    DeviceFlowResponse,
)
from runtime.sensing.gateway._untrusted_content import untrusted_content_headers
from runtime.sensing.gateway.model_catalog_refresh import ModelCatalogRefreshLoop


def _is_manual_token_only(item: dict[str, Any]) -> bool:
    """Return True when a capability requires manual token entry without OAuth or CLI auth."""
    if item.get("model_provider"):
        return False
    if item.get("auth_mode") not in (
        "token",
        "oneid-token",
        "mcp",
        "oauth",
        "server-side",
    ):
        return False
    if item.get("oauth_supported") is True or item.get("oauth_provider"):
        return False
    return not item.get("has_cli_auth")


def _is_unusable_in_echo(item: dict[str, Any]) -> bool:
    if item.get("ownership_state") == "needs_adapter":
        return True
    return (
        item.get("source") == "codex_plugin"
        and item.get("is_codex_marketplace") is not True
        and "connected-account" in (item.get("auth_modes") or ())
    )


def _filter_capabilities(
    items: list[dict[str, Any]],
    *,
    source: str | None,
    ctype: str | None,
    search: str | None,
    include_manual: bool,
) -> list[dict[str, Any]]:
    if source == "echo":
        items = [
            i
            for i in items
            if i.get("is_codex_marketplace") is not True
            and (include_manual or i.get("installed") or not is_curated_hidden_plugin(i.get("id")))
        ]
    elif source:
        items = [i for i in items if i.get("source") == source]
    if ctype:
        items = [i for i in items if i.get("type") == ctype]
    if search:
        q = search.lower()
        items = [
            i
            for i in items
            if q in str(i.get("name", "")).lower()
            or q in str(i.get("name_zh", "")).lower()
            or q in str(i.get("description", "")).lower()
            or q in str(i.get("description_zh", "")).lower()
            or q in str(i.get("id", "")).lower()
        ]
    if not include_manual:
        items = [i for i in items if not _is_unusable_in_echo(i) or i.get("installed")]
    return items


@dataclass(frozen=True, slots=True)
class _CapabilityDeps:
    registry: Any
    codex_accounts: Any
    codex_catalog: CodexCatalogReader
    icon_index: CapabilityIconIndex
    model_provider_plugins: Any
    require_auth: bool
    allow_local_user_plugin_lifecycle: bool
    operator_dep: Callable[[Request], None]
    logger: logging.Logger


def _can_manage_local_plugin(deps: _CapabilityDeps, request: Request) -> bool:
    """Return whether this request may mutate a process-local plugin.

    The local desktop deployment has one trusted workspace and one active
    user, so making a bundled plugin installable is the expected personal
    app lifecycle. Shared/server deployments keep the operator boundary
    because the same registry is process-global for every tenant.
    """

    if not deps.require_auth or deps.allow_local_user_plugin_lifecycle:
        return True
    principal = getattr(getattr(request, "state", None), "principal", None)
    roles = set(getattr(principal, "roles", ()) or ())
    return bool(roles.intersection({"admin", "operator"}))


def _annotate_lifecycle(
    deps: _CapabilityDeps,
    item: dict[str, Any],
    request: Request,
) -> dict[str, Any]:
    public = dict(item)
    if public.get("is_codex_marketplace") is True:
        public.update(
            execution_owner="codex",
            ownership_state="external_host",
            ownership_label="通过 Codex 使用 · 尚未迁移到 Echo",
            native_verified=False,
        )
    elif public.get("source") == "codex_plugin":
        public.update(
            execution_owner="echo",
            ownership_state="local_package_unverified",
            ownership_label="ECHO AI 本地插件 · 授权适配待验证",
            native_verified=False,
        )
    if public.get("source") == "codex_plugin" and public.get("is_codex_marketplace") is not True:
        manageable = _can_manage_local_plugin(deps, request)
        public["lifecycle_manageable"] = manageable
        if not manageable:
            public["installable"] = False
    elif public.get("is_codex_marketplace") is True:
        # App Server state is principal-scoped, so any authenticated user
        # can manage their own installation.
        public["lifecycle_manageable"] = True
    return public


def _require_local_lifecycle(
    deps: _CapabilityDeps,
    item: dict[str, Any],
    request: Request,
) -> None:
    is_user_managed_plugin = item.get("source") == "codex_plugin" or bool(
        item.get("model_provider")
    )
    if is_user_managed_plugin and _can_manage_local_plugin(deps, request):
        return
    deps.operator_dep(request)


def _refresh_cleanup_conflict(exc: RefreshCleanupRequiredError) -> Any:
    return HTTPException(status_code=409, detail=exc.detail)


def _get_capability(deps: _CapabilityDeps, cid: str) -> dict[str, Any]:
    item = deps.registry.get(cid)
    if item is None:
        raise HTTPException(404, f"capability not found: {cid}")
    return deps.registry._public(item)


async def _get_any_capability(
    deps: _CapabilityDeps,
    cid: str,
    request: Request,
) -> dict[str, Any]:
    item = deps.registry.get(cid)
    if item is not None:
        return _annotate_lifecycle(deps, deps.registry._public(item), request)
    if deps.codex_accounts is not None and cid.startswith("codex-marketplace:"):
        try:
            plugins = await deps.codex_accounts.list_plugins(scope_from_request(request))
        except Exception as exc:  # noqa: BLE001 - mapped to a bounded gateway error
            raise HTTPException(502, "Codex plugin catalog is unavailable") from exc
        match = next((plugin for plugin in plugins if plugin.get("id") == cid), None)
        if match is not None:
            return _annotate_lifecycle(deps, dict(match), request)
    raise HTTPException(404, f"capability not found: {cid}")


async def _get_lifecycle_item(
    deps: _CapabilityDeps,
    cid: str,
    request: Request,
) -> dict[str, Any]:
    """Resolve a mutable capability without leaking registry membership.

    Known personal/model-provider plugins may be managed by an ordinary
    authenticated user. For an unknown id there is no such ownership
    evidence, so enforce the operator boundary before returning 404.
    """

    try:
        return await _get_any_capability(deps, cid, request)
    except HTTPException as exc:
        if exc.status_code != 404:
            raise
        deps.operator_dep(request)
        raise


def _refresh_model_provider_catalogs(deps: _CapabilityDeps) -> int:
    # A connected provider's catalog is a snapshot, not a live view, so a
    # model published upstream after the last connect would never reach the
    # picker. Re-run each connected provider's own discovery on a cadence;
    # failures keep the previous catalog and are logged, never fatal.
    if deps.model_provider_plugins is None:
        return 0
    connector_ids = deps.model_provider_plugins.managed_connector_ids()
    if not connector_ids:
        return 0
    available = {
        str(entry.get("id") or ""): entry
        for entry in deps.registry.list()
        if entry.get("model_provider")
    }
    refreshed = 0
    for cid in connector_ids:
        item = available.get(cid)
        if item is None:
            continue
        try:
            deps.model_provider_plugins.refresh(item)
        except Exception as exc:  # noqa: BLE001 - other providers still refresh
            deps.logger.warning("model catalog refresh failed for %s: %s", cid, exc)
            continue
        refreshed += 1
    return refreshed


def _register_capability_catalog_routes(router: Any, deps: _CapabilityDeps) -> None:
    @router.get("/api/capabilities")
    async def list_capabilities(
        request: Request,
        search: str | None = None,
        source: str | None = Query(default=None, alias="source"),
        ctype: str | None = Query(default=None, alias="type"),
        limit: int = Query(default=500, ge=1, le=1000),
        offset: int = Query(default=0, ge=0),
        include_manual: bool = Query(
            default=False,
            alias="include_manual",
            description="默认隐藏只能手动填 token 的插件;传 true 全部返回。",
        ),
        force_refetch: bool = Query(default=False, alias="force_refetch"),
    ) -> dict[str, Any]:
        items = await _local_and_codex_capabilities(
            deps.registry,
            deps.codex_catalog
            if deps.codex_accounts is not None and source not in ("connector", "echo")
            else None,
            scope_from_request(request),
            force_refetch=force_refetch,
        )
        items = _filter_capabilities(
            items,
            source=source,
            ctype=ctype,
            search=search,
            include_manual=include_manual,
        )
        total = len(items)
        # Only project and annotate the requested page. OAuth discovery and
        # public-shape conversion are the expensive parts of this endpoint.
        items = items[offset : offset + limit]
        # 网页 OAuth 授权支持探测:后台并发 + 磁盘缓存(不阻塞列表返回)
        urls: list[str] = []
        for i in items:
            urls.extend(
                str(s.get("url", ""))
                for s in i.get("mcp_servers", [])
                if isinstance(s, dict) and s.get("url")
            )
        oauth_support.prewarm(urls)
        items = [deps.registry._public(i) for i in items]
        items = [oauth_support.annotate(i) for i in items]
        for i in items:
            i.update(_annotate_lifecycle(deps, i, request))
            i["manual_token_only"] = _is_manual_token_only(i)
        if not include_manual:
            # 移除「只能手动填 token」且未安装的插件(已安装的保留以便管理/卸载)
            items = [i for i in items if not i["manual_token_only"] or i.get("installed")]
        return {"capabilities": items, "total": total}

    @router.get("/api/capabilities/{cid}")
    async def capability_detail(cid: str, request: Request) -> dict[str, Any]:
        return await _get_any_capability(deps, cid, request)

    @router.get("/api/capabilities/{cid}/install-plan")
    async def capability_install_plan(cid: str, request: Request) -> dict[str, Any]:
        item = await _get_lifecycle_item(deps, cid, request)
        _require_local_lifecycle(deps, item, request)
        try:
            return await asyncio.to_thread(deps.registry.install_plan, cid)
        except KeyError as exc:
            raise HTTPException(404, f"capability not found: {cid}") from exc
        except (RuntimeError, ValueError) as exc:
            raise HTTPException(409, "无法生成可验证的安装计划") from exc

    @router.get("/api/capabilities/{cid}/icon")
    async def capability_icon(cid: str, request: Request) -> Any:
        known, icon_path = await deps.icon_index.lookup(cid)
        if not known and deps.codex_accounts is not None and cid.startswith("codex-marketplace:"):
            try:
                icon_path = await deps.codex_accounts.plugin_icon_path(
                    scope_from_request(request),
                    catalog_id=cid,
                )
            except Exception as exc:  # noqa: BLE001 - do not expose local paths/protocol errors
                raise HTTPException(404, f"capability icon not found: {cid}") from exc
        elif not known:
            raise HTTPException(404, f"capability not found: {cid}")
        if icon_path is None or not icon_path.is_file():
            raise HTTPException(404, f"capability icon not found: {cid}")
        media_type = mimetypes.guess_type(icon_path.name)[0] or "application/octet-stream"
        # Marketplace icons are third-party files (often SVG) on the API origin.
        return FileResponse(
            str(icon_path),
            media_type=media_type,
            headers={
                "Cache-Control": "public, max-age=86400",
                **untrusted_content_headers(media_type),
            },
        )


def _register_capability_install_routes(router: Any, deps: _CapabilityDeps) -> None:
    @router.post("/api/capabilities/{cid}/install")
    async def capability_install(cid: str, request: Request) -> dict[str, Any]:
        item = await _get_lifecycle_item(deps, cid, request)
        if item.get("is_codex_marketplace") is True:
            if item.get("installable") is False:
                raise HTTPException(409, "Codex marketplace plugin is not installable")
            try:
                return await deps.codex_catalog.install_plugin(
                    scope_from_request(request),
                    catalog_id=cid,
                )
            except Exception as exc:  # noqa: BLE001 - hide protocol internals from clients
                raise HTTPException(502, "Codex plugin installation failed") from exc
        _require_local_lifecycle(deps, item, request)
        try:
            try:
                body = await request.json()
            except Exception:  # noqa: BLE001 - legacy clients may omit a body
                body = {}
            expected_plan_id = body.get("plan_id") if isinstance(body, dict) else None
            if expected_plan_id is not None:
                current_plan = await asyncio.to_thread(deps.registry.install_plan, cid)
                if expected_plan_id != current_plan.get("plan_id"):
                    raise HTTPException(
                        409,
                        {
                            "code": "INSTALL_PLAN_STALE",
                            "message": "插件目录或依赖状态已变化，请重新确认安装计划。",
                        },
                    )
            # Cloud-backed built-ins may download and extract a sizeable
            # first-party archive. Keep that blocking filesystem/network work
            # off the ASGI event loop so the rest of the app stays responsive.
            return await asyncio.to_thread(deps.registry.install, cid)
        except HTTPException:
            raise
        except Exception as exc:  # noqa: BLE001 - normalize lifecycle failures for the UI
            deps.logger.warning(
                "Local capability installation failed for %s (%s)",
                cid,
                type(exc).__name__,
            )
            from runtime.platform.plugins.install_errors import installation_failure

            status, detail = installation_failure(exc)
            raise HTTPException(status, detail) from exc

    @router.delete("/api/capabilities/{cid}/install")
    async def capability_uninstall(cid: str, request: Request) -> dict[str, Any]:
        item = await _get_lifecycle_item(deps, cid, request)
        if item.get("is_codex_marketplace") is True:
            try:
                return await deps.codex_catalog.uninstall_plugin(
                    scope_from_request(request),
                    catalog_id=cid,
                )
            except Exception as exc:  # noqa: BLE001 - hide protocol internals from clients
                raise HTTPException(502, "Codex plugin uninstall failed") from exc
        _require_local_lifecycle(deps, item, request)
        try:
            removed = await asyncio.to_thread(deps.registry.uninstall, cid)
        except RefreshCleanupRequiredError as exc:
            raise _refresh_cleanup_conflict(exc) from exc
        if not removed:
            raise HTTPException(404, f"capability not installed: {cid}")
        if item.get("model_provider") and deps.model_provider_plugins is not None:
            deps.model_provider_plugins.remove(item)
        return {"installed": False, "capability_id": cid}


def _register_capability_activation_routes(router: Any, deps: _CapabilityDeps) -> None:
    @router.post("/api/capabilities/{cid}/enable")
    async def capability_enable(cid: str, request: Request) -> dict[str, Any]:
        item = await _get_lifecycle_item(deps, cid, request)
        if item.get("is_codex_marketplace") is True:
            raise HTTPException(409, "Codex marketplace plugins are enabled during installation")
        _require_local_lifecycle(deps, item, request)
        try:
            body = await request.json()
        except Exception:  # noqa: BLE001 - an empty body means no grant
            body = {}
        grant_permissions = body.get("grant_permissions") if isinstance(body, dict) else None
        try:
            expected_plan_id = body.get("plan_id") if isinstance(body, dict) else None
            if expected_plan_id is not None:
                current_plan = await asyncio.to_thread(deps.registry.install_plan, cid)
                if expected_plan_id != current_plan.get("plan_id"):
                    raise HTTPException(
                        409,
                        {
                            "code": "INSTALL_PLAN_STALE",
                            "message": "插件版本或依赖状态已变化，请重新确认权限。",
                        },
                    )
            if grant_permissions is not None:
                deps.registry.grant_permissions(cid, grant_permissions)
            if not deps.registry.set_enabled(cid, True):
                raise HTTPException(404, f"capability not installed: {cid}")
        except PermissionError as exc:
            raise HTTPException(
                409,
                {
                    "code": "PERMISSION_REVIEW_REQUIRED",
                    "permissions": list(item.get("permissions") or []),
                    "message": "请确认该插件的全部签名权限后再启用。",
                },
            ) from exc
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        if item.get("model_provider"):
            if deps.model_provider_plugins is None:
                deps.registry.set_enabled(cid, False, revoke_credentials=False)
                raise HTTPException(503, "模型适配器服务尚未就绪")
            try:
                configured = await asyncio.to_thread(deps.model_provider_plugins.refresh, item)
            except Exception as exc:  # noqa: BLE001 - restore the lifecycle state
                deps.registry.set_enabled(cid, False, revoke_credentials=False)
                raise HTTPException(409, str(exc)) from exc
            return {"enabled": True, "capability_id": cid, **configured}
        return {"enabled": True, "capability_id": cid}

    @router.post("/api/capabilities/{cid}/disable")
    async def capability_disable(cid: str, request: Request) -> dict[str, Any]:
        item = await _get_lifecycle_item(deps, cid, request)
        if item.get("is_codex_marketplace") is True:
            raise HTTPException(409, "Codex marketplace plugins are managed by App Server")
        _require_local_lifecycle(deps, item, request)
        if item.get("model_provider") and deps.model_provider_plugins is not None:
            deps.model_provider_plugins.remove(item)
        try:
            disabled = deps.registry.set_enabled(
                cid,
                False,
                revoke_credentials=False if item.get("model_provider") else None,
            )
        except RefreshCleanupRequiredError as exc:
            raise _refresh_cleanup_conflict(exc) from exc
        if not disabled:
            raise HTTPException(404, f"capability not installed: {cid}")
        return {"enabled": False, "capability_id": cid}


def _register_capability_connection_routes(router: Any, deps: _CapabilityDeps) -> None:
    @router.get("/api/capabilities/{cid}/status")
    async def capability_status(cid: str, request: Request) -> dict[str, Any]:
        item = await _get_any_capability(deps, cid, request)
        if item.get("is_codex_marketplace") is True:
            return {
                "connected": bool(item.get("installed") and item.get("enabled")),
                "installed": bool(item.get("installed")),
                "enabled": bool(item.get("enabled")),
                "auth_mode": item.get("auth_mode") or "none",
            }
        return deps.registry.status(cid)

    @router.post(
        "/api/capabilities/{cid}/connect",
        response_model=DeviceFlowResponse,
        response_model_exclude_unset=True,
    )
    async def capability_connect(cid: str, request: Request) -> dict[str, Any]:
        item = await _get_lifecycle_item(deps, cid, request)
        if item.get("is_codex_marketplace") is True:
            return {
                "connected": bool(item.get("installed")),
                "capability_id": cid,
                "message": "Codex 插件由 App Server 管理。",
            }
        _require_local_lifecycle(deps, item, request)
        body: dict[str, Any] = {}
        try:
            body = await request.json()
        except Exception:  # noqa: BLE001 — 无 body / 非 JSON 按空处理
            body = {}
        try:
            tokens = body.get("tokens") or None
            if "grant_permissions" in body:
                deps.registry.grant_permissions(cid, body["grant_permissions"])
            deps.registry.require_permissions(cid)
            discovered: dict[str, Any] | None = None
            if item.get("model_provider"):
                if deps.model_provider_plugins is None:
                    raise ValueError("模型适配器服务尚未就绪")
                discovered = await asyncio.to_thread(
                    deps.model_provider_plugins.validate,
                    item,
                    tokens=tokens,
                )
            result = await asyncio.to_thread(
                deps.registry.connect,
                cid,
                tokens=tokens,
                run_cli=bool(body.get("run_cli")),
            )
            if discovered is not None:
                configured = deps.model_provider_plugins.configure(
                    item,
                    models=list(discovered.get("models") or []),
                    channels=discovered.get("channels"),
                    base_url=str(discovered.get("base_url") or "") or None,
                )
                deps.registry.set_enabled(cid, True)
                result.update(
                    {
                        "model_provider": configured,
                        "message": f"已接入 {len(configured['models'])} 个模型。",
                    }
                )
            return result
        except RefreshCleanupRequiredError as exc:
            raise _refresh_cleanup_conflict(exc) from exc
        except PermissionError as exc:
            raise HTTPException(
                409,
                {
                    "code": "PERMISSION_REVIEW_REQUIRED",
                    "permissions": list(item.get("permissions") or []),
                    "message": "请确认该插件的全部签名权限后再连接。",
                },
            ) from exc
        except ValueError as exc:
            raise HTTPException(400 if item.get("model_provider") else 409, str(exc)) from exc
        except Exception as exc:  # noqa: BLE001 - keep partial setup out of the runtime
            if item.get("model_provider") and deps.model_provider_plugins is not None:
                deps.model_provider_plugins.remove(item)
                with contextlib.suppress(Exception):
                    deps.registry.disconnect(cid)
            raise HTTPException(502, str(exc)) from exc

    @router.post("/api/capabilities/{cid}/disconnect")
    async def capability_disconnect(cid: str, request: Request) -> dict[str, Any]:
        item = await _get_lifecycle_item(deps, cid, request)
        if item.get("is_codex_marketplace") is True:
            raise HTTPException(409, "Codex marketplace plugin connections are app-managed")
        _require_local_lifecycle(deps, item, request)
        if item.get("model_provider") and deps.model_provider_plugins is not None:
            deps.model_provider_plugins.remove(item)
        try:
            return deps.registry.disconnect(cid)
        except RefreshCleanupRequiredError as exc:
            raise _refresh_cleanup_conflict(exc) from exc


def _register_capability_device_flow_routes(router: Any, deps: _CapabilityDeps) -> None:
    @router.get(
        "/api/capabilities/{cid}/device-flow",
        dependencies=[Depends(deps.operator_dep)],
        response_model=DeviceFlowResponse,
        response_model_exclude_unset=True,
    )
    def capability_device_flow(cid: str) -> dict[str, Any]:
        item = _get_capability(deps, cid)
        if item.get("source") != "connector":
            raise HTTPException(409, "capability does not support connector device flow")
        try:
            return deps.registry.device_flow_status(cid)
        except KeyError as exc:
            raise HTTPException(404, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    @router.delete(
        "/api/capabilities/{cid}/device-flow",
        dependencies=[Depends(deps.operator_dep)],
        response_model=DeviceFlowCancelResponse,
        response_model_exclude_unset=True,
    )
    def capability_device_flow_cancel(
        cid: str,
        expected_flow_id: str = Query(..., min_length=1, max_length=128),
    ) -> dict[str, Any]:
        item = _get_capability(deps, cid)
        if item.get("source") != "connector":
            raise HTTPException(409, "capability does not support connector device flow")
        try:
            return deps.registry.cancel_device_flow(
                cid,
                expected_flow_id=expected_flow_id,
            )
        except KeyError as exc:
            raise HTTPException(404, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    @router.get(
        "/api/capabilities/{cid}/headers",
        dependencies=[Depends(deps.operator_dep)],
    )
    def capability_headers(cid: str) -> dict[str, Any]:
        _get_capability(deps, cid)
        try:
            resolved = deps.registry.resolve_headers(cid)
        except PermissionError as exc:
            raise HTTPException(
                409,
                {
                    "code": "PERMISSION_REVIEW_REQUIRED",
                    "message": "插件凭据权限尚未确认。",
                },
            ) from exc
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        raw_headers = resolved.get("headers") if isinstance(resolved, dict) else None
        headers = raw_headers if isinstance(raw_headers, dict) else {}
        return {
            "configured": bool(headers),
            "header_names": sorted(str(name) for name in headers),
        }


def create_capability_router(
    *,
    registry: Any = None,
    codex_accounts: Any = None,
    model_provider_plugins: Any = None,
    identity_store: Any = None,
    require_auth: bool = False,
    allow_local_user_plugin_lifecycle: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> Any:
    require_fastapi(__name__)

    if registry is None:
        from runtime.platform.capabilities.capability_registry import (
            CapabilityRegistry,
        )

        registry = CapabilityRegistry()

    async def _auth_dep(request: Request) -> AsyncIterator[None]:
        from runtime.adapters.web_auth import _resolve_actor
        from runtime.platform.capabilities.tenant_context import (
            use_capability_scope,
        )

        _resolve_actor(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )  # AUTH-OK: actor-agnostic; resolved principal is consumed by use_capability_scope below
        with use_capability_scope(scope_from_request(request)):
            yield

    def _operator_dep(request: Request) -> None:
        from runtime.safety.auth.principal import require_roles

        require_roles(
            request,
            identity_store,
            require_auth,
            ("admin", "operator"),
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    deps = _CapabilityDeps(
        registry=registry,
        codex_accounts=codex_accounts,
        codex_catalog=CodexCatalogReader(codex_accounts),
        icon_index=CapabilityIconIndex(registry),
        model_provider_plugins=model_provider_plugins,
        require_auth=require_auth,
        allow_local_user_plugin_lifecycle=allow_local_user_plugin_lifecycle,
        operator_dep=_operator_dep,
        logger=logging.getLogger(__name__),
    )
    router = APIRouter(tags=["capabilities"], dependencies=[Depends(_auth_dep)])
    _register_capability_catalog_routes(router, deps)
    _register_capability_install_routes(router, deps)
    _register_capability_activation_routes(router, deps)
    _register_capability_connection_routes(router, deps)
    _register_capability_device_flow_routes(router, deps)

    catalog_refresh = ModelCatalogRefreshLoop(lambda: _refresh_model_provider_catalogs(deps))
    router.add_event_handler("startup", catalog_refresh.start)
    router.add_event_handler("shutdown", catalog_refresh.close)

    return router


async def _local_and_codex_capabilities(
    registry: Any,
    codex_catalog: CodexCatalogReader | None,
    scope: Any,
    *,
    force_refetch: bool,
) -> list[dict[str, Any]]:
    """Return registry rows merged with the Codex App Server catalog.

    The registry walk is blocking file IO (1-2 s on a dev profile). It runs in
    a worker thread alongside the bounded Codex catalog wait, so it neither
    stalls the event loop nor adds to that wait.
    """

    local = asyncio.to_thread(registry.list)
    if codex_catalog is None:
        return await local
    items: list[dict[str, Any]] | BaseException
    remote: list[dict[str, Any]] | BaseException
    items, remote = await asyncio.gather(
        local,
        codex_catalog.list_plugins(scope, force_refetch=force_refetch),
        return_exceptions=True,
    )
    if isinstance(items, BaseException):
        raise items
    if isinstance(remote, BaseException):
        if not isinstance(remote, Exception):
            raise remote
        # The local catalog remains usable offline.
        logging.getLogger(__name__).warning(
            "Codex plugin catalog unavailable; using local capabilities: %s", remote
        )
        return items
    # The App Server catalog owns install state for personal Codex
    # applications.  A checked-out/bundled copy is only an offline
    # source cache; letting it win here routed Browser/Documents/etc.
    # through the process-global legacy registry and made remote
    # uninstall/reinstall unreachable.
    filtered_remote = filter_conflicting_remote_codex_plugins(items, remote)
    remote_provider_ids = {
        str(plugin.get("provider_id") or plugin.get("id") or "") for plugin in filtered_remote
    }
    merged = [
        item
        for item in items
        if item.get("source") != "codex_plugin"
        or str(item.get("provider_id") or item.get("id") or "") not in remote_provider_ids
    ]
    merged.extend(filtered_remote)
    return merged
