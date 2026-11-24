"""FastAPI router for ECHO TV OS profiles, smart-home scenes, command bus, and vision snapshots."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from ..security import ApplianceAuthenticator
from .service import TVOSService


class TVProfileUpdatePayload(BaseModel):
    """Switch active family member profile or adjust profile defaults."""

    profile_id: str = Field(..., pattern="^(owner|elder|kids)$")
    large_text: bool | None = None
    voice_tts: bool | None = None
    voice_wake: bool | None = None


class TVSceneUpdatePayload(BaseModel):
    """Update a living-room smart-home scene and optional webhook."""

    name: str | None = Field(None, max_length=60)
    ambience: str | None = Field(None, pattern="^(normal|cinema|night)$")
    display_brightness: int | None = Field(None, ge=0, le=100)
    auto_on_play: bool | None = None
    webhook_url: str | None = Field(None, max_length=500)
    webhook_method: str | None = Field(None, pattern="^(POST|PUT|post|put)$")
    webhook_token: str | None = Field(None, max_length=512)
    clear_webhook_token: bool = False
    webhook_body: dict[str, Any] | None = None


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


def create_tv_os_router(
    *,
    service: TVOSService,
    authenticator: ApplianceAuthenticator,
) -> APIRouter:
    """Create the ``/api/appliance/tv-os`` router."""
    router = APIRouter(prefix="/api/appliance/tv-os", tags=["appliance-tv-os"])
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

    @router.post("/command")
    async def dispatch_tv_command(
        body: TVCommandDispatchPayload,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        entry = service.enqueue_command(
            actor=actor,
            action_type=body.type,
            payload=body.payload,
        )
        return {"ok": True, "command": entry}

    @router.get("/commands/pending")
    async def poll_pending_tv_commands(
        since_seq: int = Query(0, ge=0),
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        return service.poll_commands(actor=actor, since_seq=since_seq)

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

    return router
