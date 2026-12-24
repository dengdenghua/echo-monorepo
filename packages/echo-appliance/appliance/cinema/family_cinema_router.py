"""FastAPI routes for Flagship Scene 01: Family AI Private Cinema movie nights."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from ..security import ApplianceAuthenticator
from .family_cinema_orchestrator import FAMILY_CINEMA_SCHEMA, FamilyCinemaOrchestrator


class MovieNightCreateBody(BaseModel):
    model_config = ConfigDict(extra="allow")
    space_id: str = Field(..., min_length=1, max_length=120)
    host_person_id: str = Field(..., min_length=1, max_length=120)
    participant_person_ids: list[str] = Field(default_factory=list)
    genre: str = Field("", max_length=64)
    scheduled_for: str = Field("", max_length=80)
    prompt: str = Field("", max_length=400)
    catalog_items: list[dict[str, Any]] | None = None
    member_memories: dict[str, list[dict[str, Any]]] | None = None
    scene_id: str = Field("cinema", max_length=64)
    restore_scene_id: str = Field("home", max_length=64)


class MovieNightRespondBody(BaseModel):
    model_config = ConfigDict(extra="allow")
    person_id: str = Field(..., min_length=1, max_length=120)
    action: str = Field(..., pattern="^(confirm|reschedule|cancel)$")
    candidate_id: str = Field("", max_length=120)
    scheduled_for: str = Field("", max_length=80)
    note: str = Field("", max_length=240)


class MovieNightPreflightBody(BaseModel):
    model_config = ConfigDict(extra="allow")
    capabilities: dict[str, Any] | None = None
    media_streams: dict[str, Any] | None = None


def create_family_cinema_router(
    *,
    orchestrator: FamilyCinemaOrchestrator,
    authenticator: ApplianceAuthenticator,
) -> APIRouter:
    """Create ``/api/appliance/cinema/movie-nights`` endpoints."""
    router = APIRouter(prefix="/api/appliance/cinema/movie-nights", tags=["family-cinema"])
    require_auth = authenticator.dependency()

    @router.post("")
    def create_movie_night(
        body: MovieNightCreateBody,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        try:
            session = orchestrator.create_movie_night(
                space_id=body.space_id,
                host_person_id=body.host_person_id,
                participant_person_ids=body.participant_person_ids,
                genre=body.genre,
                scheduled_for=body.scheduled_for,
                prompt=body.prompt,
                catalog_items=body.catalog_items,
                member_memories=body.member_memories,
                scene_id=body.scene_id,
                restore_scene_id=body.restore_scene_id,
            )
            return {"schema": FAMILY_CINEMA_SCHEMA, "session": session}
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.get("")
    def list_movie_nights(
        space_id: str | None = Query(default=None),
        limit: int = Query(default=50, ge=1, le=200),
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        items = orchestrator.list_sessions(space_id=space_id, limit=limit)
        return {"schema": FAMILY_CINEMA_SCHEMA, "items": items, "count": len(items)}

    @router.get("/{session_id}")
    def get_movie_night(
        session_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        session = orchestrator.get_session(session_id)
        if session is None:
            raise HTTPException(status_code=404, detail="movie night session not found")
        return {"schema": FAMILY_CINEMA_SCHEMA, "session": session}

    @router.post("/{session_id}/respond")
    def respond_movie_night(
        session_id: str,
        body: MovieNightRespondBody,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        try:
            session = orchestrator.respond_to_session(
                session_id,
                person_id=body.person_id,
                action=body.action,
                candidate_id=body.candidate_id,
                scheduled_for=body.scheduled_for,
                note=body.note,
            )
            return {"schema": FAMILY_CINEMA_SCHEMA, "session": session}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/{session_id}/preflight")
    def preflight_movie_night(
        session_id: str,
        body: MovieNightPreflightBody | None = None,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        try:
            session = orchestrator.run_preflight_check(
                session_id,
                capabilities=body.capabilities if body else None,
                media_streams=body.media_streams if body else None,
            )
            return {"schema": FAMILY_CINEMA_SCHEMA, "session": session}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    @router.post("/{session_id}/start")
    async def start_movie_night(
        session_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        try:
            session = await orchestrator.start_showtime(session_id, actor=actor)
            return {"schema": FAMILY_CINEMA_SCHEMA, "session": session}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    @router.post("/{session_id}/finish")
    async def finish_movie_night(
        session_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        try:
            session = await orchestrator.finish_and_restore(session_id)
            return {"schema": FAMILY_CINEMA_SCHEMA, "session": session}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    return router


__all__ = ["create_family_cinema_router"]
