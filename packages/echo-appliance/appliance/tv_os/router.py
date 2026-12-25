"""FastAPI router for ECHO TV OS profiles, PIN lock, smart scenes, HA integration, SSE bus, LAN remote, voice bridge, and vision snapshots."""

from __future__ import annotations

import asyncio
import json
from ipaddress import ip_address
from typing import Annotated, Any

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import FileResponse, HTMLResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

from ..security import ApplianceAuthenticator
from .remote_html import render_mobile_remote_html
from .service import TVOSService, WorkspaceHandoff


class TVProfileUpdatePayload(BaseModel):
    """Switch active family member profile or adjust profile defaults."""

    profile_id: str = Field(..., pattern="^(owner|elder|kids)$")
    large_text: bool | None = None
    voice_tts: bool | None = None
    voice_wake: bool | None = None


class TVParentPinPayload(BaseModel):
    """Set or clear the numeric parental control PIN."""

    pin: str | None = Field(None, max_length=12)


class TVParentVerifyPayload(BaseModel):
    """Verify the numeric parental control PIN."""

    pin: str = Field(..., min_length=1, max_length=12)


class TVCecActionPayload(BaseModel):
    """Allowlisted HDMI-CEC hardware action with state readback."""

    action: str = Field(..., min_length=1, max_length=32)


class TVAutomationsUpdatePayload(BaseModel):
    """Update proactive living-room automation policies."""

    night_guard_enabled: bool | None = None
    night_guard_hour: int | None = Field(None, ge=0, le=23)
    kids_watch_limit_minutes: int | None = Field(None, ge=0, le=240)
    pause_half_light_enabled: bool | None = None
    screensaver_minutes: int | None = Field(None, ge=0, le=60)


class TVSceneUpdatePayload(BaseModel):
    """Update a living-room smart-home scene and optional webhook or HA bindings."""

    name: str | None = Field(None, max_length=60)
    ambience: str | None = Field(None, pattern="^(normal|cinema|night)$")
    display_brightness: int | None = Field(None, ge=0, le=100)
    auto_on_play: bool | None = None
    webhook_url: str | None = Field(None, max_length=500)
    webhook_method: str | None = Field(None, pattern="^(POST|PUT|post|put)$")
    webhook_token: str | None = Field(None, max_length=512)
    clear_webhook_token: bool = False
    webhook_body: dict[str, Any] | None = None
    ha_actions: list[dict[str, Any]] | None = Field(None, max_length=8)


class TVHomeAssistantConfigPayload(BaseModel):
    """Configure Home Assistant base URL and access token."""

    ha_url: str | None = Field(None, max_length=500)
    ha_token: str | None = Field(None, max_length=512)
    clear_token: bool = False


class TVHomeAssistantDiscoverPayload(BaseModel):
    """Optional candidate URLs to probe during LAN Home Assistant discovery."""

    candidates: list[str] = Field(default_factory=list, max_length=4)


class TVHomeAssistantEntitiesPayload(BaseModel):
    """Override connection settings temporarily while listing HA entities."""

    ha_url: str | None = Field(None, max_length=500)
    ha_token: str | None = Field(None, max_length=512)


class TVCommandDispatchPayload(BaseModel):
    """Queue a structured remote/Agent control command for the active TV surface."""

    type: str = Field(..., min_length=1, max_length=64, pattern=r"^[a-z][a-z0-9_.-]{0,63}$")
    payload: dict[str, Any] = Field(default_factory=dict)


class TVFrameSnapshotPayload(BaseModel):
    """Store a paused video frame snapshot for multimodal X-Ray Agent inspection."""

    data_url: str = Field(..., min_length=24, max_length=3_000_000)
    media_title: str = Field("", max_length=200)
    position_seconds: float = Field(0.0, ge=0.0)
    subtitle_cue: str = Field("", max_length=400)


class TVFrameExtractPayload(BaseModel):
    """Server-side ffmpeg frame extraction fallback for streams without canvas readback."""

    media_url: str = Field(..., min_length=1, max_length=1200)
    media_title: str = Field("", max_length=200)
    position_seconds: float = Field(0.0, ge=0.0)
    subtitle_cue: str = Field("", max_length=400)


class TVVoiceTTSPayload(BaseModel):
    """Synthesize speech audio when a backend neural TTS provider is available."""

    text: str = Field(..., min_length=1, max_length=320)
    voice: str = Field("zh-CN-XiaoxiaoNeural", max_length=64)


class TVRemoteSessionRequest(BaseModel):
    """Create a LAN mobile companion session bound to the TV web port."""

    port: int | None = Field(None, ge=1, le=65535)


class AndroidTVPairCodePayload(BaseModel):
    host_url: str = ""
    space_id: str = "space_home"
    profile_id: str = "owner"


class AndroidTVRegisterPayload(BaseModel):
    code: str = Field(..., min_length=4, max_length=12)
    device_name: str = Field(..., min_length=1, max_length=120)
    model: str = ""
    vendor: str = "generic"
    android_version: str = ""
    capabilities: dict[str, Any] | None = None


class TVCommandStatusPayload(BaseModel):
    """Update cross-screen command execution & verification status."""

    status: str = Field(..., pattern="^(queued|accepted|executing|verifying|completed|failed)$")
    progress: float | None = Field(None, ge=0.0, le=1.0)
    verified: bool | None = None
    result: dict[str, Any] | None = None
    error: str = Field("", max_length=400)
    note: str = Field("", max_length=240)


def create_tv_transport_router(
    *,
    service: TVOSService,
    authenticator: ApplianceAuthenticator,
    loopback_only: bool = False,
) -> APIRouter:
    """Expose authenticated per-actor handoffs without TV control endpoints."""

    def require_loopback(request: Request) -> None:
        try:
            local = request.client is not None and ip_address(request.client.host).is_loopback
        except ValueError:
            local = False
        if not local:
            raise HTTPException(status_code=403, detail="loopback required")
        if not authenticator.required:
            raise HTTPException(status_code=401, detail="authentication required")

    router = APIRouter(
        prefix="/api/appliance/tv-os",
        tags=["appliance-tv-os"],
        dependencies=[Depends(require_loopback)] if loopback_only else [],
    )
    require_auth = authenticator.dependency()

    @router.post("/handoffs")
    async def dispatch_workspace_handoff(
        body: WorkspaceHandoff,
        response: Response,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        try:
            entry = service.enqueue_handoff(actor=actor, handoff=body)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        response.headers["Cache-Control"] = "no-store"
        return {"ok": True, "command": entry}

    @router.get("/commands/pending")
    async def poll_pending_tv_commands(
        response: Response,
        since_seq: int = Query(0, ge=0),
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        response.headers["Cache-Control"] = "no-store"
        return service.poll_commands(actor=actor, since_seq=since_seq)

    @router.get("/commands/{command_id}/receipt")
    @router.post("/commands/{command_id}/receipt")
    async def workspace_handoff_receipt(
        command_id: str,
        request: Request,
        response: Response,
        actor: str = Depends(require_auth),
    ) -> dict[str, bool]:
        received = service.handoff_receipt(
            actor=actor, command_id=command_id, acknowledge=request.method == "POST"
        )
        if received is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="handoff not found",
                headers={"Cache-Control": "no-store"},
            )
        response.headers["Cache-Control"] = "no-store"
        return {"ok": True, "received": received}

    @router.get("/commands/{command_id}")
    async def get_command_lifecycle(
        command_id: str,
        response: Response,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        task = service.get_command_task(actor=actor, command_id=command_id)
        if task is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="command task not found",
                headers={"Cache-Control": "no-store"},
            )
        response.headers["Cache-Control"] = "no-store"
        return {"ok": True, "task": task}

    @router.post("/commands/{command_id}/status")
    async def update_command_lifecycle(
        command_id: str,
        body: TVCommandStatusPayload,
        response: Response,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        try:
            task = service.update_command_status(
                actor=actor,
                command_id=command_id,
                status=body.status,
                progress=body.progress,
                verified=body.verified,
                result=body.result,
                error=body.error,
                note=body.note,
            )
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        if task is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="command task not found",
                headers={"Cache-Control": "no-store"},
            )
        response.headers["Cache-Control"] = "no-store"
        return {"ok": True, "task": task}

    @router.get("/events")
    async def stream_tv_events(
        request: Request,
        once: bool = Query(False),
        actor: str = Depends(require_auth),
    ) -> StreamingResponse:
        loop = asyncio.get_running_loop()
        queue = service.subscribe_events(actor=actor, loop=loop)

        async def _generate():
            try:
                ready_payload = json.dumps(
                    {"schema": "echo.tv_os.events.v1", "actor": actor}, ensure_ascii=False
                )
                yield f"event: ready\ndata: {ready_payload}\n\n"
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
                service.unsubscribe_events(queue)

        return StreamingResponse(
            _generate(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    return router


def create_tv_os_router(
    *,
    service: TVOSService,
    authenticator: ApplianceAuthenticator,
) -> APIRouter:
    """Create the ``/api/appliance/tv-os`` router."""
    router = create_tv_transport_router(service=service, authenticator=authenticator)
    require_auth = authenticator.dependency()
    require_operator = authenticator.operator_dependency()

    @router.get("/state")
    async def get_tv_os_state(actor: str = Depends(require_auth)) -> dict[str, Any]:
        _ = actor
        return service.get_state()

    @router.put("/profile")
    async def update_tv_profile(
        body: TVProfileUpdatePayload,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        try:
            state = service.update_profile(
                profile_id=body.profile_id,
                large_text=body.large_text,
                voice_tts=body.voice_tts,
                voice_wake=body.voice_wake,
            )
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        return {"ok": True, **state}

    @router.put("/profile/pin")
    async def set_tv_parent_pin(
        body: TVParentPinPayload,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        _ = actor
        try:
            state = service.set_parent_pin(body.pin)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        return {"ok": True, **state}

    @router.post("/profile/verify-parent")
    async def verify_tv_parent_pin(
        body: TVParentVerifyPayload,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        verified = service.verify_parent_pin(body.pin)
        return {"ok": verified, "verified": verified}

    @router.put("/automations")
    async def update_tv_automations(
        body: TVAutomationsUpdatePayload,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        state = service.update_automations(
            night_guard_enabled=body.night_guard_enabled,
            night_guard_hour=body.night_guard_hour,
            kids_watch_limit_minutes=body.kids_watch_limit_minutes,
            pause_half_light_enabled=body.pause_half_light_enabled,
            screensaver_minutes=body.screensaver_minutes,
        )
        return {"ok": True, **state}

    @router.put("/scenes/{scene_id}")
    async def update_tv_scene(
        scene_id: str,
        body: TVSceneUpdatePayload,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        _ = actor
        try:
            scene = service.update_scene(
                scene_id,
                name=body.name,
                ambience=body.ambience,
                display_brightness=body.display_brightness,
                auto_on_play=body.auto_on_play,
                webhook_url=body.webhook_url,
                webhook_method=body.webhook_method,
                webhook_token=body.webhook_token,
                clear_webhook_token=body.clear_webhook_token,
                webhook_body=body.webhook_body,
                ha_actions=body.ha_actions,
            )
        except KeyError as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        return {"ok": True, "scene": scene}

    @router.post("/scenes/{scene_id}/trigger")
    async def trigger_tv_scene(
        scene_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        try:
            return await service.trigger_scene(scene_id)
        except KeyError as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    @router.post("/scenes/{scene_id}/retry-failed")
    async def retry_tv_scene_failed(
        scene_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        try:
            return await service.retry_scene_failed_actions(scene_id)
        except KeyError as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    @router.post("/devices/cec")
    async def run_tv_cec_action(
        body: TVCecActionPayload,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        _ = actor
        return await asyncio.to_thread(service.execute_cec_action, body.action)

    @router.put("/smart-home/ha/config")
    async def update_ha_config(
        body: TVHomeAssistantConfigPayload,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        _ = actor
        try:
            state = service.update_ha_config(
                ha_url=body.ha_url,
                ha_token=body.ha_token,
                clear_token=body.clear_token,
            )
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        return {"ok": True, **state}

    @router.post("/smart-home/ha/discover")
    async def discover_ha(
        body: TVHomeAssistantDiscoverPayload | None = None,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        _ = actor
        discovered = await service.discover_home_assistant(
            candidates=(body.candidates if body else None)
        )
        return {"ok": True, "discovered": discovered}

    @router.post("/smart-home/ha/entities")
    async def list_ha_entities(
        body: TVHomeAssistantEntitiesPayload | None = None,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        try:
            entities = await service.list_home_assistant_entities(
                ha_url=body.ha_url if body else None,
                ha_token=body.ha_token if body else None,
            )
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        return {"ok": True, "entities": entities}

    @router.post("/command")
    async def dispatch_tv_command(
        body: TVCommandDispatchPayload,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        try:
            entry = service.enqueue_command(
                actor=actor,
                action_type=body.type,
                payload=body.payload,
            )
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        return {"ok": True, "command": entry}

    @router.post("/frame-snapshot")
    async def upload_frame_snapshot(
        body: TVFrameSnapshotPayload,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        try:
            snapshot = service.save_frame_snapshot(
                actor=actor,
                data_url=body.data_url,
                media_title=body.media_title,
                position_seconds=body.position_seconds,
                subtitle_cue=body.subtitle_cue,
            )
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        return {"ok": True, "snapshot": snapshot}

    @router.post("/frame-snapshot/extract")
    async def extract_frame_snapshot(
        body: TVFrameExtractPayload,
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        raw_url = body.media_url.strip()
        if raw_url.startswith("/"):
            resolved_url = f"{str(request.base_url).rstrip('/')}{raw_url}"
        else:
            resolved_url = raw_url
        try:
            return await service.extract_frame_snapshot_ffmpeg(
                actor=actor,
                media_url=resolved_url,
                media_title=body.media_title,
                position_seconds=body.position_seconds,
                subtitle_cue=body.subtitle_cue,
                auth_header=request.headers.get("authorization"),
            )
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    @router.get("/frame-snapshot/{snapshot_id}")
    async def get_frame_snapshot(
        snapshot_id: str,
        actor: str = Depends(require_auth),
    ) -> FileResponse:
        _ = actor
        try:
            path, mime = service.get_snapshot_path(snapshot_id)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
        return FileResponse(
            path=path,
            media_type=mime,
            headers={"Cache-Control": "private, max-age=600"},
        )

    @router.get("/voice/status")
    async def get_voice_status(actor: str = Depends(require_auth)) -> dict[str, Any]:
        _ = actor
        return {"ok": True, **service.probe_voice_runtime()}

    @router.post("/voice/tts")
    async def speak_tts(
        body: TVVoiceTTSPayload,
        actor: str = Depends(require_auth),
    ) -> Response:
        _ = actor
        audio = await service.synthesize_tts_audio(body.text, voice=body.voice)
        if not audio:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="后端神经网络 TTS 未启用，请回退浏览器语音合成",
            )
        return Response(
            content=audio,
            media_type="audio/mpeg",
            headers={"Cache-Control": "no-store"},
        )

    @router.post("/voice/transcribe")
    async def transcribe_voice(
        file: Annotated[UploadFile, File()],
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        raw_bytes = await file.read()
        try:
            return await service.transcribe_audio_bytes(raw_bytes)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    @router.post("/remote/session")
    async def create_remote_session(
        request: Request,
        body: TVRemoteSessionRequest | None = None,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        req_port = body.port if body and body.port else request.url.port or 13000
        session = service.create_remote_session(
            actor=actor,
            port=req_port,
            scheme=request.url.scheme or "http",
        )
        return {"ok": True, "session": session}

    @router.delete("/remote/session")
    async def revoke_remote_session(actor: str = Depends(require_auth)) -> dict[str, Any]:
        revoked = service.revoke_remote_sessions(actor=actor)
        return {"ok": True, "revoked": revoked}

    @router.get("/remote/app")
    async def get_mobile_remote_app(token: str = Query(..., min_length=16)) -> HTMLResponse:
        if not service.validate_remote_token(token):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="遥控配对二维码已过期，请在客厅电视重新生成",
            )
        return HTMLResponse(
            content=render_mobile_remote_html(token),
            headers={
                "X-Frame-Options": "DENY",
                "Referrer-Policy": "no-referrer",
                "Cache-Control": "no-store",
            },
        )

    @router.post("/remote/dispatch")
    async def dispatch_mobile_remote(
        request: Request,
        body: TVCommandDispatchPayload,
    ) -> dict[str, Any]:
        token = (request.headers.get("x-tv-remote-token") or "").strip()
        try:
            entry = service.dispatch_remote_action(
                token=token,
                action_type=body.type,
                payload=body.payload,
            )
        except PermissionError as exc:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        return {"ok": True, "command": entry}

    @router.post("/clients/pair-code")
    async def create_android_tv_pair_code(
        body: AndroidTVPairCodePayload | None = None,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        req = body or AndroidTVPairCodePayload()
        return service.create_android_tv_pair_code(
            host_url=req.host_url,
            space_id=req.space_id,
            profile_id=req.profile_id,
            actor=actor,
        )

    @router.post("/clients/register")
    async def register_android_tv_client(
        body: AndroidTVRegisterPayload,
    ) -> dict[str, Any]:
        try:
            return service.register_android_tv_client(
                code=body.code,
                device_name=body.device_name,
                model=body.model,
                vendor=body.vendor,
                android_version=body.android_version,
                capabilities=body.capabilities,
            )
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    @router.get("/clients")
    async def list_android_tv_clients(actor: str = Depends(require_auth)) -> dict[str, Any]:
        _ = actor
        items = service.list_android_tv_clients()
        return {"ok": True, "items": items, "count": len(items)}

    @router.get("/clients/{client_id}/bootstrap")
    async def get_android_tv_client_bootstrap(
        client_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        boot = service.get_android_tv_bootstrap(client_id)
        if boot is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="client not found")
        return boot

    @router.delete("/clients/{client_id}")
    async def revoke_android_tv_client(
        client_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        if not service.revoke_android_tv_client(client_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="client not found")
        return {"ok": True, "client_id": client_id}

    return router
