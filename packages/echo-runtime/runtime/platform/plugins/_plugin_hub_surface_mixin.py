"""Plugin query, route rollback, manifest resolution, and webhook mixin for PluginHub."""

from __future__ import annotations

import importlib
import inspect
import json
import logging
import sys
from contextlib import suppress
from pathlib import Path
from typing import TYPE_CHECKING, Any

from runtime.platform.plugins._plugin_hub_helpers import _normalize_manifest_identity
from runtime.platform.plugins.plugin_base import ModuleContext, ModulePlugin
from runtime.safety.auth.websocket_auth import authenticate_websocket

if TYPE_CHECKING:
    from runtime.platform.plugins.contribution_registry import ContributionRegistry

try:
    from fastapi import Request as _FastAPIRequest  # noqa: F401 – route annotation
    from fastapi import WebSocket as _FastAPIWebSocket  # noqa: F401 – route annotation
    from starlette.websockets import (  # noqa: F401
        WebSocketDisconnect as _FastAPIWebSocketDisconnect,
    )
except ImportError:
    _FastAPIRequest = None  # type: ignore[assignment,misc]
    _FastAPIWebSocket = None  # type: ignore[assignment,misc]
    _FastAPIWebSocketDisconnect = None  # type: ignore[assignment,misc]

_LOG = logging.getLogger("echo.platform.plugin_hub")


class _PluginHubSurfaceMixin:
    """Query APIs, route bookkeeping, manifest parsing, and webhook/WS mounting."""

    if TYPE_CHECKING:
        _dir: Path
        _bundled_dir: Path | None
        _fastapi_app: Any
        _service_bus: Any
        _contribution_registry: ContributionRegistry
        _plugins: dict[str, ModulePlugin]
        _contexts: dict[str, ModuleContext]
        _routers: dict[str, Any]
        _plugin_routes: dict[str, list[Any]]
        _started: set[str]
        _external_module_names: set[str]

        def discover(self) -> list[dict[str, Any]]: ...

    def get_plugin(self, name: str) -> ModulePlugin | None:
        return self._plugins.get(name)

    def is_started(self, name: str) -> bool:
        return name in self._started

    @property
    def contribution_registry(self) -> ContributionRegistry:
        return self._contribution_registry

    def list_plugins(self) -> list[dict[str, Any]]:
        """Return discovered plugins, including unloaded lifecycle state."""
        result: list[dict[str, Any]] = []
        for discovered in self.discover():
            pname = discovered["id"]
            instance = self._plugins.get(pname)
            ctx = self._contexts.get(pname)
            caps = []
            if instance is not None:
                for c in instance.capabilities:
                    caps.append({"type": c.type, "name": c.name, "description": c.description})
            if not discovered["installed"]:
                lifecycle_state = "uninstalled"
                unified_lifecycle_state = "available"
            elif not discovered["enabled"]:
                lifecycle_state = "disabled"
                unified_lifecycle_state = "disabled"
            elif instance is None:
                lifecycle_state = "installed"
                unified_lifecycle_state = "installed"
            else:
                lifecycle_state = "active"
                unified_lifecycle_state = "enabled"
            if discovered.get("activation_error"):
                unified_lifecycle_state = "broken"
            manifest_data = self._read_manifest_file(Path(discovered["dir"])) or {}
            result.append(
                {
                    **discovered,
                    "id": pname,
                    "name": (
                        (getattr(instance, "display_name", "") if instance else "")
                        or discovered["name"]
                    ),
                    "display_name": (
                        (getattr(instance, "display_name", "") if instance else "")
                        or discovered["display_name"]
                    ),
                    "version": (
                        getattr(instance, "version", discovered["version"])
                        if instance
                        else discovered["version"]
                    ),
                    "description": (
                        getattr(instance, "description", discovered["description"])
                        if instance
                        else discovered["description"]
                    ),
                    "author": (
                        getattr(instance, "author", discovered["author"])
                        if instance
                        else discovered["author"]
                    ),
                    "capabilities": caps,
                    "config_schema": (
                        ctx.manifest.config_schema
                        if ctx
                        else manifest_data.get("config_schema", {})
                    ),
                    "config_ui": instance.config_ui_component if instance else None,
                    "loaded": instance is not None,
                    "started": pname in self._started,
                    "error": discovered.get("activation_error"),
                    "dir": ctx.plugin_dir if ctx else discovered["dir"],
                    "dependencies": getattr(instance, "dependencies", []) if instance else [],
                    "state": lifecycle_state,
                    "lifecycle_state": unified_lifecycle_state,
                    "contributes": (
                        ctx.manifest.contributes if ctx else manifest_data.get("contributes", {})
                    ),
                    "permissions": (
                        ctx.manifest.permissions if ctx else manifest_data.get("permissions", [])
                    ),
                    "host_api": (ctx.manifest.host_api if ctx else manifest_data.get("host_api")),
                    "runtime_contributions": [
                        row.to_public() for row in self._contribution_registry.list(owner=pname)
                    ],
                }
            )
        return result

    def get_plugin_detail(self, name: str) -> dict[str, Any] | None:
        return next((item for item in self.list_plugins() if item["id"] == name), None)

    # ── Internal helpers ───────────────────────────────────────

    def _route_snapshot(self) -> tuple[Any, ...]:
        if self._fastapi_app is None:
            return ()
        router = getattr(self._fastapi_app, "router", None)
        routes = getattr(router, "routes", None)
        return tuple(routes or ())

    def _routes_added_since(self, snapshot: tuple[Any, ...]) -> list[Any]:
        if self._fastapi_app is None:
            return []
        before = {id(route) for route in snapshot}
        return [route for route in self._route_snapshot() if id(route) not in before]

    def _remove_route_objects(self, routes: list[Any]) -> None:
        if self._fastapi_app is None or not routes:
            return
        router = getattr(self._fastapi_app, "router", None)
        current = getattr(router, "routes", None)
        if current is None:
            return
        remove_ids = {id(route) for route in routes}
        current[:] = [route for route in current if id(route) not in remove_ids]
        self._invalidate_openapi_schema()

    def _invalidate_openapi_schema(self) -> None:
        if self._fastapi_app is not None and hasattr(self._fastapi_app, "openapi_schema"):
            self._fastapi_app.openapi_schema = None

    def _remove_plugin_routes(self, name: str) -> None:
        self._remove_route_objects(self._plugin_routes.pop(name, []))

    def _rollback_failed_load(
        self,
        name: str,
        instance: ModulePlugin,
        ctx: ModuleContext,
        route_snapshot: tuple[Any, ...],
    ) -> None:
        if self._service_bus is not None:
            with suppress(Exception):
                self._service_bus.unbind(name)
        with suppress(Exception):
            instance.on_unload(ctx)
        with suppress(Exception):
            ctx.cleanup_registrations()
        effect_scope = self._effect_scopes.pop(name, None) or getattr(
            ctx, "effect_scope", None
        )
        if effect_scope is not None:
            with suppress(Exception):
                effect_scope.dispose_all()
        self._remove_route_objects(self._routes_added_since(route_snapshot))
        self._routers.pop(name, None)
        self._plugin_routes.pop(name, None)
        self._contexts.pop(name, None)
        self._plugins.pop(name, None)
        self._started.discard(name)
        self._evict_external_module(name)

    def _plugin_roots(self) -> list[tuple[Path, bool]]:
        roots: list[tuple[Path, bool]] = []
        roots.append((self._dir / "workbench", False))
        roots.append((self._dir, False))
        if self._bundled_dir is not None:
            roots.append((self._bundled_dir, True))
        return roots

    def _evict_external_module(self, name: str) -> None:
        """Forget one external plugin generation and all its submodules."""

        if name not in self._external_module_names and name not in sys.modules:
            return
        prefix = f"{name}."
        for module_name in [
            module_name
            for module_name in sys.modules
            if module_name == name or module_name.startswith(prefix)
        ]:
            sys.modules.pop(module_name, None)
        self._external_module_names.discard(name)
        importlib.invalidate_caches()

    def _resolve_plugin_dir(self, name: str) -> Path | None:
        for item in self.discover():
            if item["id"] == name:
                return Path(item["dir"])
        return None

    def _read_manifest_file(self, plugin_dir: Path) -> dict[str, Any] | None:
        """Read plugin.yaml or plugin.json from the plugin directory."""
        for filename in ("plugin.yaml", "plugin.json"):
            path = plugin_dir / filename
            if path.exists():
                try:
                    raw = path.read_text(encoding="utf-8")
                    if filename.endswith(".yaml"):
                        import yaml

                        data = yaml.safe_load(raw)
                    else:
                        data = json.loads(raw)
                    if isinstance(data, dict):
                        return _normalize_manifest_identity(data)
                except Exception as exc:
                    _LOG.debug("Failed to parse %s: %s", path, exc)
        return None

    def _find_plugin_class(self, mod: Any) -> type[ModulePlugin] | None:
        """Find a ModulePlugin subclass in the imported module."""
        for attr_name in dir(mod):
            if attr_name.startswith("_"):
                continue
            attr = getattr(mod, attr_name)
            if (
                isinstance(attr, type)
                and issubclass(attr, ModulePlugin)
                and attr is not ModulePlugin
            ):
                return attr
        return None

    def _mount_webhooks(
        self,
        name: str,
        manifest_data: dict[str, Any],
        plugin_dir: Path,
    ) -> None:
        """Automatically mount routes declared in the manifest.

        ``webhooks`` items mount HTTP routes (path/method/handler); each
        handler receives ``(body: bytes, headers: dict)`` and may return a
        sync value or a coroutine. ``websockets`` items mount WebSocket
        routes (path/handler) for realtime streams — voice, co-editing,
        shared terminals. The websocket handler is a plugin coroutine
        receiving the ``WebSocket``; it owns accept/close (the hub closes
        with 4404 when the handler is missing, 1011 on handler error).
        """
        if self._fastapi_app is None:
            return

        webhooks = manifest_data.get("webhooks", [])
        websockets = manifest_data.get("websockets", [])
        if not webhooks and not websockets:
            return

        try:
            from fastapi import APIRouter

            route_prefix = f"/api/plugins/webhooks/{name}"
            router = APIRouter(prefix=route_prefix, tags=[f"webhook:{name}"])

            for wh in webhooks or []:
                path = wh.get("path", "/")
                method = wh.get("method", "POST").lower()
                handler_name = wh.get("handler", "handle_webhook")

                # Use a factory function with default args to capture loop variables
                def _build_webhook_handler(
                    _name: str = name,
                    _handler_name: str = handler_name,
                ):
                    async def _handler(request: _FastAPIRequest):  # type: ignore[valid-type]
                        body = await request.body()
                        headers = dict(request.headers)
                        instance = self._plugins.get(_name)
                        if instance and hasattr(instance, _handler_name):
                            try:
                                result = getattr(instance, _handler_name)(body, headers)
                                if inspect.iscoroutine(result):
                                    result = await result
                                return result
                            except Exception as exc:
                                _LOG.error(
                                    "Webhook handler %s/%s failed: %s",
                                    _name,
                                    _handler_name,
                                    exc,
                                )
                                return {"error": str(exc)}
                        return {"error": f"handler {_handler_name} not found"}

                    return _handler

                handler = _build_webhook_handler()

                router.add_api_route(path, handler, methods=[method.upper()])

                _LOG.info(
                    "Mounted webhook: %s%s [%s] -> %s.%s",
                    route_prefix,
                    path,
                    method.upper(),
                    name,
                    handler_name,
                )

            # WebSocket routes: realtime streams (voice / co-editing / …).
            # Manifest shape: ``websockets: [{path: "/ws/voice", handler: "…"}]``.
            for ws_item in websockets or []:
                path = str(ws_item.get("path", "/"))
                handler_name = ws_item.get("handler", "handle_websocket")

                def _build_ws_handler(
                    _name: str = name,
                    _handler_name: str = handler_name,
                ):
                    async def _handler(websocket: _FastAPIWebSocket):  # type: ignore[valid-type]
                        # Host session + Origin, as for the plugin's HTTP
                        # webhooks; refused with 1008 before the plugin runs.
                        # The handler accepts with state.echo_ws_auth.subprotocol.
                        auth = await authenticate_websocket(websocket)
                        if auth is None:
                            return
                        websocket.state.echo_ws_auth = auth
                        instance = self._plugins.get(_name)
                        if instance is None or not hasattr(instance, _handler_name):
                            await websocket.close(code=4404)
                            return
                        try:
                            result = getattr(instance, _handler_name)(websocket)
                            if inspect.iscoroutine(result):
                                await result
                        except _FastAPIWebSocketDisconnect:
                            # Client disconnected — normal WebSocket teardown,
                            # not a handler failure. Propagate so the ASGI
                            # framework finalizes the connection cleanly.
                            raise
                        except Exception as exc:  # noqa: BLE001 — surface, never crash
                            _LOG.error(
                                "WebSocket handler %s/%s failed: %s",
                                _name,
                                _handler_name,
                                exc,
                            )
                            with suppress(Exception):  # noqa: BLE001 – best-effort close
                                await websocket.close(code=1011)

                    return _handler

                router.add_websocket_route(path, _build_ws_handler())
                _LOG.info(
                    "Mounted websocket: %s%s -> %s.%s",
                    route_prefix,
                    path,
                    name,
                    handler_name,
                )

            self._fastapi_app.include_router(router)
            self._routers[name] = router

        except ImportError:
            _LOG.debug("FastAPI not available, skipping webhook mounting")
        except Exception as exc:
            _LOG.warning("Failed to mount webhooks for %s: %s", name, exc)
            raise
