"""FastAPI router for Device Link pairing, clipboard transfer, and live mirroring."""

from __future__ import annotations

import asyncio
import contextlib
import json
from typing import TYPE_CHECKING, Any
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import Response, StreamingResponse

from appliance._device_link_common import (
    _DEVICE_ID,
    DEFAULT_LIVE_BITRATE,
    DEVICE_LINK_DISABLE_ACTION,
    DEVICE_LINK_ENABLE_ACTION,
    DEVICE_LINK_LAN_TARGET,
    DEVICE_LINK_PAIR_ACTION,
    DEVICE_LINK_REVOKE_ACTION,
    MAX_CLIPBOARD_BLOB_BYTES,
    MAX_LIVE_BITRATE,
    MIN_LIVE_BITRATE,
    ClipboardPushPayload,
    DeviceLinkError,
)
from appliance.agent_api.auth import session_cookie_names
from appliance.approval import HighRiskApprovalService, consume_request_approval
from appliance.audit import ApplianceAudit, AuditIntegrityError
from appliance.security import ApplianceAuthenticator, resolve_authenticator

if TYPE_CHECKING:
    from appliance.device_link import DeviceLinkService


def create_device_link_router(
    service: DeviceLinkService,
    *,
    jwt_secret: str | None = None,
    approval: HighRiskApprovalService,
    audit: ApplianceAudit,
    authenticator: ApplianceAuthenticator | None = None,
) -> APIRouter:
    router = APIRouter(prefix="/api/appliance/device-link", tags=["appliance", "device-link"])

    @router.websocket("/ws")
    async def device_socket(websocket: WebSocket) -> None:
        # Device credentials are verified by device/hello, not administrator JWTs.
        await service.serve_socket(websocket)

    resolved_auth = resolve_authenticator(
        jwt_secret=jwt_secret, authenticator=authenticator
    )
    require_operator = resolved_auth.operator_dependency()

    from appliance.agent_api.devices import (
        create_device_mirror_router,
        create_device_remote_desktop_router,
        create_device_task_workspace_router,
    )

    router.include_router(
        create_device_task_workspace_router(lambda: service._coordinator),
        dependencies=[Depends(require_operator)],
    )

    router.include_router(
        create_device_mirror_router(lambda: service._coordinator),
        dependencies=[Depends(require_operator)],
    )

    router.include_router(
        create_device_remote_desktop_router(lambda: service._coordinator),
        dependencies=[Depends(require_operator)],
    )

    def _record(*, actor: str, action: str, target: str, outcome: str) -> None:
        try:
            audit.record(actor=actor, action=action, target=target, outcome=outcome)
        except (OSError, AuditIntegrityError) as exc:
            raise HTTPException(
                status_code=503, detail="appliance audit integrity check failed"
            ) from exc

    def _authorize(
        request: Request,
        *,
        actor: str,
        action: str,
        target: str,
    ) -> None:
        consume_request_approval(
            request,
            approval,
            actor=actor,
            action=action,
            target=target,
        )
        _record(actor=actor, action=action, target=target, outcome="attempted")

    @router.get("")
    def status(_actor: str = Depends(require_operator)) -> dict[str, Any]:
        return service.status()

    @router.get("/discovery")
    def discovery_status(_actor: str = Depends(require_operator)) -> dict[str, Any]:
        active = getattr(service._coordinator, "discovery", None)
        return active.snapshot() if active else {"available": False, "error": "", "devices": []}

    @router.post("/enable")
    async def enable(
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        action = DEVICE_LINK_ENABLE_ACTION
        target = DEVICE_LINK_LAN_TARGET
        _authorize(request, actor=actor, action=action, target=target)
        try:
            result = await service.enable()
        except DeviceLinkError as exc:
            _record(actor=actor, action=action, target=target, outcome="failed")
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
        _record(actor=actor, action=action, target=target, outcome="succeeded")
        return result

    @router.post("/disable")
    async def disable(
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        action = DEVICE_LINK_DISABLE_ACTION
        target = DEVICE_LINK_LAN_TARGET
        _authorize(request, actor=actor, action=action, target=target)
        try:
            result = await service.disable()
        except DeviceLinkError as exc:
            _record(actor=actor, action=action, target=target, outcome="failed")
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
        _record(actor=actor, action=action, target=target, outcome="succeeded")
        return result

    @router.post("/pairing-invitations")
    def create_invitation(
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        action = DEVICE_LINK_PAIR_ACTION
        target = DEVICE_LINK_LAN_TARGET
        _authorize(request, actor=actor, action=action, target=target)
        try:
            result = service.create_pairing_invitation(request_host=request.url.hostname or "")
        except DeviceLinkError as exc:
            _record(actor=actor, action=action, target=target, outcome="failed")
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
        _record(actor=actor, action=action, target=target, outcome="succeeded")
        return result

    @router.delete("/devices/{device_id}")
    async def revoke_device(
        device_id: str,
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        if _DEVICE_ID.fullmatch(device_id) is None:
            raise HTTPException(status_code=422, detail="invalid device id")
        action = DEVICE_LINK_REVOKE_ACTION
        _authorize(request, actor=actor, action=action, target=device_id)
        try:
            result = await service.revoke_device(device_id)
        except DeviceLinkError as exc:
            _record(actor=actor, action=action, target=device_id, outcome="failed")
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
        _record(actor=actor, action=action, target=device_id, outcome="succeeded")
        return result

    @router.get("/clipboard")
    def read_clipboard(actor: str = Depends(require_operator)) -> dict[str, Any]:
        return service.get_clipboard(actor)

    @router.get("/clipboard/events")
    async def stream_clipboard_events(
        request: Request,
        once: bool = Query(False),
        actor: str = Depends(require_operator),
    ) -> StreamingResponse:
        loop = asyncio.get_running_loop()
        subscription = service.subscribe_clipboard_events(loop=loop)
        queue = subscription[1]

        async def _generate():
            try:
                initial = {
                    "schema": "echo.clipboard.events.v1",
                    "actor": actor,
                    "snapshot": service.get_clipboard(actor),
                }
                yield f"event: ready\ndata: {json.dumps(initial, ensure_ascii=False)}\n\n"
                if once:
                    return
                while True:
                    if await request.is_disconnected():
                        break
                    try:
                        msg = await asyncio.wait_for(queue.get(), timeout=20.0)
                        encoded = json.dumps(msg["data"], ensure_ascii=False)
                        yield f"event: {msg['event']}\ndata: {encoded}\n\n"
                    except TimeoutError:
                        yield ": keepalive\n\n"
            finally:
                service.unsubscribe_clipboard_events(subscription)

        return StreamingResponse(
            _generate(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    @router.post("/clipboard")
    def write_clipboard(
        body: ClipboardPushPayload,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        try:
            return service.push_clipboard(
                actor,
                text=body.text,
                source_device=body.sourceDevice,
                source_platform=body.sourcePlatform,
                kind=body.kind,
                otp_code=body.otpCode,
            )
        except DeviceLinkError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    @router.post("/clipboard/file")
    async def write_clipboard_file(
        file: UploadFile = File(...),
        sourceDevice: str = Form("ECHO OS"),
        sourcePlatform: str = Form("desktop"),
        note: str = Form(""),
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        raw = await file.read(MAX_CLIPBOARD_BLOB_BYTES + 1)
        try:
            return service.push_clipboard_file(
                actor,
                filename=file.filename or "clip-file",
                content_type=file.content_type or "",
                data=raw,
                source_device=sourceDevice,
                source_platform=sourcePlatform,
                note=note,
            )
        except DeviceLinkError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    @router.get("/clipboard/blobs/{blob_id}")
    def download_clipboard_blob(
        blob_id: str,
        download: bool = Query(False),
        actor: str = Depends(require_operator),
    ) -> Response:
        _ = actor
        try:
            data, mime_type, filename = service.read_clipboard_blob(blob_id)
        except DeviceLinkError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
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

    @router.delete("/clipboard/{entry_id}")
    def delete_clipboard_item(
        entry_id: str, actor: str = Depends(require_operator)
    ) -> dict[str, Any]:
        return service.remove_clipboard_item(actor, entry_id)

    @router.delete("/clipboard")
    def erase_clipboard(actor: str = Depends(require_operator)) -> dict[str, Any]:
        return service.clear_clipboard(actor)

    @router.websocket("/devices/{device_id}/mirror/live-ws")
    async def mirror_live_socket(websocket: WebSocket, device_id: str) -> None:
        cookie_token = next(
            (
                str(websocket.cookies.get(name) or "").strip()
                for name in session_cookie_names()
                if str(websocket.cookies.get(name) or "").strip()
            ),
            "",
        )
        token = (
            str(websocket.query_params.get("token") or "").strip()
            or resolved_auth.bearer_token(websocket.headers.get("authorization"))
            or cookie_token
        )
        if resolved_auth.required and resolved_auth.verified_claims(token) is None:
            await websocket.close(code=1008, reason="unauthorized")
            return
        if _DEVICE_ID.fullmatch(device_id) is None:
            await websocket.close(code=1008, reason="invalid device id")
            return
        coordinator = service._coordinator
        relay = getattr(coordinator, "screen_relay", None) if coordinator is not None else None
        device = (
            coordinator.pool.get(device_id)
            if coordinator is not None and getattr(coordinator, "pool", None) is not None
            else None
        )
        if relay is None or device is None or not getattr(device, "is_online", False):
            await websocket.close(code=1008, reason="device offline")
            return
        await websocket.accept()
        await relay.add_subscriber(device_id, websocket)
        raw_bitrate = websocket.query_params.get("bitrate")
        try:
            initial_bitrate = (
                max(MIN_LIVE_BITRATE, min(MAX_LIVE_BITRATE, int(raw_bitrate)))
                if raw_bitrate
                else DEFAULT_LIVE_BITRATE
            )
        except ValueError:
            initial_bitrate = DEFAULT_LIVE_BITRATE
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
                                device_id,
                                {"method": "mirror_live/keyframe", "payload": {}},
                            )
                        elif (
                            action == "bitrate"
                            and ws_server is not None
                            and hasattr(ws_server, "send_json")
                        ):
                            req_br = max(
                                MIN_LIVE_BITRATE,
                                min(
                                    MAX_LIVE_BITRATE,
                                    int(action_obj.get("bitrate", DEFAULT_LIVE_BITRATE)),
                                ),
                            )
                            await ws_server.send_json(
                                device_id,
                                {"method": "mirror_live/bitrate", "payload": {"bitrate": req_br}},
                            )
        except WebSocketDisconnect:
            pass
        finally:
            await relay.remove_subscriber(websocket)
            remaining = relay._subscribers.get(device_id, []) if hasattr(relay, "_subscribers") else []
            if not remaining and ws_server is not None and hasattr(ws_server, "send_json"):
                with contextlib.suppress(Exception):
                    await ws_server.send_json(device_id, {"method": "mirror_live/stop", "payload": {}})

    return router
