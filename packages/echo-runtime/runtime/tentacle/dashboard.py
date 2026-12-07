"""Tentacle Dashboard —— 移动设备控制面板 REST API.

提供 Web Dashboard 所需的 HTTP 端点：
  GET  /api/tentacle/devices          — 列出已连接设备
  GET  /api/tentacle/devices/{id}     — 设备详情
  POST /api/tentacle/task             — 提交任务（自然语言）
  GET  /api/tentacle/stats            — 协调器统计
  GET  /api/tentacle/dashboard        — Dashboard HTML 页面
  POST /api/tentacle/devices/{id}/analyze — VLM 视觉分析设备屏幕
  GET  /api/tentacle/devices/{id}/screenshot — 获取设备最新截图
  POST /api/tentacle/screen/subscribe — 返回 WebSocket URL
  WS   /api/tentacle/screen/stream    — 屏幕流 WebSocket 端点
  GET  /api/tentacle/pc-screen/stream — PC屏幕流 WebSocket 端点
  POST /api/tentacle/pc-screen/start  — 启动PC屏幕捕获
  POST /api/tentacle/pc-screen/stop   — 停止PC屏幕捕获
  GET  /api/tentacle/pc-screen/stats  — PC屏幕捕获统计
  POST /api/tentacle/remote-input     — 远程输入事件（手机→PC）
  GET  /api/tentacle/mcp/sse          — MCP SSE 连接端点
  POST /api/tentacle/mcp/message      — MCP 消息接收端点
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import re
from typing import Annotated, Any
from urllib.parse import quote

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi import Request as FastAPIRequest
from fastapi.responses import HTMLResponse, Response, StreamingResponse

from runtime.safety.auth import require_operator
from runtime.safety.auth.websocket_auth import (
    OPERATOR_ROLES,
    WebSocketAuthConfig,
    authenticate_websocket,
)
from runtime.tentacle._dashboard_device_routes import (
    register_device_routes,
    register_fleet_routes,
)
from runtime.tentacle._dashboard_html import _DASHBOARD_HTML
from runtime.tentacle._dashboard_mcp_routes import register_mcp_routes
from runtime.tentacle._dashboard_procedure_routes import (
    register_procedure_routes,
    register_telemetry_routes,
)
from runtime.tentacle._dashboard_screen_routes import (
    register_pc_screen_routes,
    register_screen_routes,
    register_vlm_routes,
)
from runtime.tentacle.coordinator import TentacleCoordinator

logger = logging.getLogger(__name__)


def create_tentacle_router(
    coordinator: TentacleCoordinator,
    *,
    identity_store: Any = None,
    require_auth: bool = True,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> APIRouter:
    """创建 Tentacle Dashboard 路由.

    Args:
        coordinator: 已启动的 TentacleCoordinator 实例
    """
    router = APIRouter(prefix="/api/tentacle", tags=["tentacle"])

    # ``require_auth`` is the deployment boundary.  Missing credentials must
    # never silently turn an explicitly protected dashboard into an anonymous
    # one; local callers that want the historical unauthenticated dashboard
    # opt into it by leaving ``require_auth`` disabled.
    _enforce_auth = require_auth
    # Browser screen streams share the HTTP session/token check and Origin
    # policy (runtime.safety.auth.websocket_auth); refusals close with 1008.
    ws_auth = WebSocketAuthConfig(
        identity_store=identity_store,
        require_auth=_enforce_auth,
        jwt_secret=jwt_secret,
        jwt_issuer=jwt_issuer,
        jwt_audience=jwt_audience,
    )

    @router.websocket("/device/ws")
    async def device_socket(websocket: WebSocket) -> None:
        from .transport.asgi import serve_device_socket

        # Device credentials are verified by device/hello, not dashboard JWTs.
        await serve_device_socket(websocket, coordinator.ws_server)

    def _require_http_auth(request: FastAPIRequest) -> None:
        """FastAPI dependency: enforce operator auth on HTTP endpoints when enabled.

        Every endpoint behind this dependency controls or observes the host's
        devices (screen capture, remote input, task dispatch), so being logged
        in is not enough: open-signup accounts (OCT/social) are plain users.
        Only ``admin``/``operator`` principals may use the control plane.

        Credentials resolve exactly as on every other HTTP route
        (``resolve_principal``): the ``Authorization`` header or the HttpOnly
        session cookie, whose browser Origins ``LocalOriginGuardMiddleware``
        polices. A browser session restored from its cookie carries no
        header (the JWT is kept out of script-readable storage), so a
        header-only check here refused signed-in operators.
        """
        if not _enforce_auth:
            return
        principal = require_operator(
            request,
            identity_store,
            True,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )
        if principal is not None:
            request.state.device_workspace_actor = principal.actor_id

    from .remote_desktop_api import create_remote_desktop_router

    router.include_router(
        create_remote_desktop_router(lambda: getattr(coordinator, "remote_desktop", None)),
        dependencies=[Depends(_require_http_auth)],
    )

    from .mirror_api import create_mirror_router

    router.include_router(
        create_mirror_router(lambda: coordinator), dependencies=[Depends(_require_http_auth)]
    )

    from .task_workspace_api import create_task_workspace_router

    router.include_router(
        create_task_workspace_router(lambda: coordinator),
        dependencies=[Depends(_require_http_auth)],
    )

    # Per-device credentials (invite / list / revoke / rotate) when the hub
    # has them installed — see runtime/tentacle/device_credentials.py.
    _device_credentials = getattr(
        getattr(coordinator, "ws_server", None), "device_credentials", None
    )
    if _device_credentials is not None:
        from .device_credentials import create_device_credentials_router, device_ws_url

        router.include_router(
            create_device_credentials_router(
                _device_credentials,
                ws_url_resolver=lambda _request: device_ws_url(coordinator.ws_server),
                dependencies=[Depends(_require_http_auth)],
            )
        )

    # 任务历史记录（内存，重启清空）
    _task_history: list[dict[str, Any]] = []

    # ── Dashboard HTML ──────────────────────────────────

    @router.get("/dashboard", response_class=HTMLResponse)
    async def dashboard():
        return HTMLResponse(_DASHBOARD_HTML)

    register_device_routes(router, coordinator, _require_http_auth, _task_history)
    register_procedure_routes(router, coordinator, _require_http_auth)
    register_telemetry_routes(router, coordinator, _require_http_auth)
    register_fleet_routes(router, coordinator, _require_http_auth, _task_history)
    register_vlm_routes(router, coordinator, _require_http_auth)
    register_screen_routes(router, coordinator, _require_http_auth, ws_auth)
    register_pc_screen_routes(router, coordinator, _require_http_auth, ws_auth)
    register_mcp_routes(
        router,
        coordinator,
        identity_store=identity_store,
        require_auth=require_auth,
        jwt_secret=jwt_secret,
        jwt_issuer=jwt_issuer,
        jwt_audience=jwt_audience,
    )

    _register_clipboard_routes(router, coordinator, _require_http_auth)
    _register_mirror_live_route(router, coordinator, ws_auth)

    return router


def _register_clipboard_routes(
    router: APIRouter,
    coordinator: TentacleCoordinator,
    require_http_auth: Any,
) -> None:
    """Register shared device clipboard REST & SSE routes."""
    from .clipboard_store import MAX_CLIPBOARD_BLOB_BYTES
    from .task_workspace import get_task_workspace

    def _clipboard_store() -> Any:
        bridge = getattr(coordinator, "super_device_bridge", None)
        if bridge is not None:
            return bridge
        return get_task_workspace(coordinator).clipboard_store

    def _actor_of(request: FastAPIRequest) -> str:
        return str(getattr(request.state, "device_workspace_actor", "") or "local:admin")

    @router.get("/clipboard", dependencies=[Depends(require_http_auth)])
    def read_clipboard(request: FastAPIRequest) -> dict[str, Any]:
        return _clipboard_store().get_clipboard(actor=_actor_of(request))

    @router.get("/clipboard/events", dependencies=[Depends(require_http_auth)])
    async def stream_clipboard_events(
        request: FastAPIRequest,
        once: bool = Query(False),
    ) -> StreamingResponse:
        store = _clipboard_store()
        actor = _actor_of(request)
        if not hasattr(store, "subscribe_events"):
            snap = store.get_clipboard(actor=actor)
            payload = json.dumps(
                {"schema": "echo.clipboard.events.v1", "actor": actor, "snapshot": snap},
                ensure_ascii=False,
            )
            return StreamingResponse(
                iter([f"event: ready\ndata: {payload}\n\n"]), media_type="text/event-stream"
            )
        loop = asyncio.get_running_loop()
        subscription = store.subscribe_events(loop=loop)
        queue = subscription[1]

        async def _generate():
            try:
                initial = {
                    "schema": "echo.clipboard.events.v1",
                    "actor": actor,
                    "snapshot": store.get_clipboard(actor=actor),
                }
                yield f"event: ready\ndata: {json.dumps(initial, ensure_ascii=False)}\n\n"
                if once:
                    return
                while True:
                    if await request.is_disconnected():
                        break
                    try:
                        msg = await asyncio.wait_for(queue.get(), timeout=20.0)
                        yield f"event: {msg['event']}\ndata: {json.dumps(msg['data'], ensure_ascii=False)}\n\n"
                    except TimeoutError:
                        yield ": keepalive\n\n"
            finally:
                store.unsubscribe_events(subscription)

        return StreamingResponse(
            _generate(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    @router.post("/clipboard", dependencies=[Depends(require_http_auth)])
    def write_clipboard(request: FastAPIRequest, body: dict[str, Any]) -> dict[str, Any]:
        try:
            return _clipboard_store().push_clipboard(
                actor=_actor_of(request),
                text=str(body.get("text") or ""),
                source_device=str(
                    body.get("sourceDevice") or body.get("source_device") or "ECHO AI"
                ),
                source_platform=str(
                    body.get("sourcePlatform") or body.get("source_platform") or "desktop"
                ),
                kind=body.get("kind"),
                otp_code=body.get("otpCode") or body.get("otp_code"),
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/clipboard/file", dependencies=[Depends(require_http_auth)])
    async def write_clipboard_file(
        request: FastAPIRequest,
        file: Annotated[UploadFile, File()],
        source_device: Annotated[str, Form(alias="sourceDevice")] = "ECHO AI",
        source_platform: Annotated[str, Form(alias="sourcePlatform")] = "desktop",
        note: Annotated[str, Form()] = "",
    ) -> dict[str, Any]:
        raw = await file.read(MAX_CLIPBOARD_BLOB_BYTES + 1)
        try:
            return _clipboard_store().push_clipboard_file(
                actor=_actor_of(request),
                filename=file.filename or "clip-file",
                content_type=file.content_type or "",
                data=raw,
                source_device=source_device,
                source_platform=source_platform,
                note=note,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.get("/clipboard/blobs/{blob_id}", dependencies=[Depends(require_http_auth)])
    def download_clipboard_blob(blob_id: str, download: bool = Query(False)) -> Response:
        try:
            data, mime_type, filename = _clipboard_store().read_clipboard_blob(blob_id)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        disposition = "attachment" if download else "inline"
        encoded_name = quote(filename)
        return Response(
            content=data,
            media_type=mime_type,
            headers={
                "Content-Disposition": f"{disposition}; filename*=UTF-8''{encoded_name}",
                "Cache-Control": "private, max-age=300",
            },
        )

    @router.delete("/clipboard/{entry_id}", dependencies=[Depends(require_http_auth)])
    def delete_clipboard_item(request: FastAPIRequest, entry_id: str) -> dict[str, Any]:
        return _clipboard_store().remove_clipboard_item(actor=_actor_of(request), entry_id=entry_id)

    @router.delete("/clipboard", dependencies=[Depends(require_http_auth)])
    def erase_clipboard(request: FastAPIRequest) -> dict[str, Any]:
        return _clipboard_store().clear_clipboard(actor=_actor_of(request))


def _register_mirror_live_route(
    router: APIRouter,
    coordinator: TentacleCoordinator,
    ws_auth: WebSocketAuthConfig,
) -> None:
    """Register live screen-mirror WebSocket endpoint."""

    @router.websocket("/devices/{device_id}/mirror/live-ws")
    async def mirror_live_socket(websocket: WebSocket, device_id: str) -> None:
        auth = await authenticate_websocket(websocket, config=ws_auth, roles=OPERATOR_ROLES)
        if auth is None:
            return
        if re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", device_id) is None:
            await websocket.close(code=1008, reason="invalid device id")
            return
        relay = getattr(coordinator, "screen_relay", None)
        device = coordinator.pool.get(device_id) if getattr(coordinator, "pool", None) else None
        if relay is None or device is None or not getattr(device, "is_online", False):
            await websocket.close(code=1008, reason="device offline")
            return
        await websocket.accept(subprotocol=auth.subprotocol)
        await relay.add_subscriber(device_id, websocket)
        raw_bitrate = websocket.query_params.get("bitrate")
        try:
            initial_bitrate = (
                max(800_000, min(6_000_000, int(raw_bitrate))) if raw_bitrate else 2_400_000
            )
        except ValueError:
            initial_bitrate = 2_400_000
        ws_server = getattr(coordinator, "ws_server", None)
        if ws_server is not None and hasattr(ws_server, "send_json"):
            with contextlib.suppress(Exception):
                await ws_server.send_json(
                    device_id,
                    {
                        "method": "mirror_live/start",
                        "payload": {
                            "fps": 60,
                            "audio": True,
                            "maxWidth": 720,
                            "bitrate": initial_bitrate,
                        },
                    },
                )
        try:
            while True:
                msg = await websocket.receive()
                if msg.get("type") == "websocket.disconnect":
                    break
                text = msg.get("text")
                if not isinstance(text, str):
                    continue
                trimmed = text.strip()
                if trimmed == "stop":
                    break
                if trimmed.startswith("{"):
                    with contextlib.suppress(Exception):
                        action_obj = json.loads(trimmed)
                        action = str(action_obj.get("action") or "").strip().lower()
                        if action == "stop":
                            break
                        if (
                            action == "keyframe"
                            and ws_server is not None
                            and hasattr(ws_server, "send_json")
                        ):
                            await ws_server.send_json(
                                device_id, {"method": "mirror_live/keyframe", "payload": {}}
                            )
                        elif (
                            action == "bitrate"
                            and ws_server is not None
                            and hasattr(ws_server, "send_json")
                        ):
                            req_br = max(
                                800_000, min(6_000_000, int(action_obj.get("bitrate", 2_400_000)))
                            )
                            await ws_server.send_json(
                                device_id,
                                {"method": "mirror_live/bitrate", "payload": {"bitrate": req_br}},
                            )
        except WebSocketDisconnect:
            logger.debug("mirror live websocket disconnected: %s", device_id)
        finally:
            await relay.remove_subscriber(websocket)
            remaining = (
                relay._subscribers.get(device_id, []) if hasattr(relay, "_subscribers") else []
            )
            if not remaining and ws_server is not None and hasattr(ws_server, "send_json"):
                with contextlib.suppress(Exception):
                    await ws_server.send_json(
                        device_id, {"method": "mirror_live/stop", "payload": {}}
                    )
