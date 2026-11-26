"""Webhook and WebSocket mounting helpers for PluginHub."""

from __future__ import annotations

import inspect
import logging
from contextlib import suppress
from pathlib import Path
from typing import Any

from runtime.safety.auth.websocket_auth import authenticate_websocket

try:
    from fastapi import Request as _FastAPIRequest  # noqa: F401
    from fastapi import WebSocket as _FastAPIWebSocket  # noqa: F401
    from starlette.websockets import (  # noqa: F401
        WebSocketDisconnect as _FastAPIWebSocketDisconnect,
    )
except ImportError:
    _FastAPIRequest = None  # type: ignore[assignment,misc]
    _FastAPIWebSocket = None  # type: ignore[assignment,misc]
    _FastAPIWebSocketDisconnect = None  # type: ignore[assignment,misc]

_LOG = logging.getLogger("echo.platform.plugin_hub")


def mount_plugin_webhooks(
    hub: Any,
    name: str,
    manifest_data: dict[str, Any],
    plugin_dir: Path,
) -> None:
    """Mount HTTP webhooks and WebSocket routes declared in a plugin manifest."""
    del plugin_dir
    if hub._fastapi_app is None:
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

            def _build_webhook_handler(
                _name: str = name,
                _handler_name: str = handler_name,
            ):
                async def _handler(request: _FastAPIRequest):  # type: ignore[valid-type]
                    body = await request.body()
                    headers = dict(request.headers)
                    instance = hub._plugins.get(_name)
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

            router.add_api_route(path, _build_webhook_handler(), methods=[method.upper()])
            _LOG.info(
                "Mounted webhook: %s%s [%s] -> %s.%s",
                route_prefix,
                path,
                method.upper(),
                name,
                handler_name,
            )

        for ws_item in websockets or []:
            path = str(ws_item.get("path", "/"))
            handler_name = ws_item.get("handler", "handle_websocket")

            def _build_ws_handler(
                _name: str = name,
                _handler_name: str = handler_name,
            ):
                async def _handler(websocket: _FastAPIWebSocket):  # type: ignore[valid-type]
                    auth = await authenticate_websocket(websocket)
                    if auth is None:
                        return
                    websocket.state.echo_ws_auth = auth
                    instance = hub._plugins.get(_name)
                    if instance is None or not hasattr(instance, _handler_name):
                        await websocket.close(code=4404)
                        return
                    try:
                        result = getattr(instance, _handler_name)(websocket)
                        if inspect.iscoroutine(result):
                            await result
                    except _FastAPIWebSocketDisconnect:
                        raise
                    except Exception as exc:  # noqa: BLE001
                        _LOG.error(
                            "WebSocket handler %s/%s failed: %s",
                            _name,
                            _handler_name,
                            exc,
                        )
                        with suppress(Exception):  # noqa: BLE001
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

        hub._fastapi_app.include_router(router)
        hub._routers[name] = router

    except ImportError:
        _LOG.debug("FastAPI not available, skipping webhook mounting")
    except Exception as exc:
        _LOG.warning("Failed to mount webhooks for %s: %s", name, exc)
        raise
