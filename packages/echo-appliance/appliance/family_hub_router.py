"""FastAPI router for Family Hub (Household Butler & Family Memory Curator)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from .family_hub import FAMILY_HUB_SCHEMA, FamilyHubService
from .security import ApplianceAuthenticator


class HouseholdTaskCreateBody(BaseModel):
    model_config = ConfigDict(extra="allow")
    space_id: str = Field(..., min_length=1, max_length=120)
    creator_person_id: str = Field(..., min_length=1, max_length=120)
    title: str = Field(..., min_length=1, max_length=160)
    due_at: str = Field("", max_length=80)
    description: str = Field("", max_length=600)
    participant_person_ids: list[str] = Field(default_factory=list)
    assignee_person_ids: list[str] | None = None


class HouseholdTaskRespondBody(BaseModel):
    model_config = ConfigDict(extra="allow")
    person_id: str = Field(..., min_length=1, max_length=120)
    action: str = Field(..., pattern="^(confirm|reschedule|cancel|complete)$")
    due_at: str = Field("", max_length=80)
    note: str = Field("", max_length=200)
    verified: bool = True
    evidence: str = Field("", max_length=400)


class FamilyMemoryCurateBody(BaseModel):
    model_config = ConfigDict(extra="allow")
    space_id: str = Field(..., min_length=1, max_length=120)
    curator_person_id: str = Field(..., min_length=1, max_length=120)
    album_title: str = Field("", max_length=120)
    items: list[dict[str, Any]] = Field(default_factory=list)


def create_family_hub_router(
    *,
    service: FamilyHubService,
    authenticator: ApplianceAuthenticator,
) -> APIRouter:
    """Create ``/api/appliance/family/*`` endpoints."""
    router = APIRouter(prefix="/api/appliance/family", tags=["family-hub"])
    require_auth = authenticator.dependency()

    @router.post("/tasks")
    def create_task(
        body: HouseholdTaskCreateBody,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        try:
            task = service.create_household_task(
                space_id=body.space_id,
                creator_person_id=body.creator_person_id,
                title=body.title,
                due_at=body.due_at,
                description=body.description,
                participant_person_ids=body.participant_person_ids,
                assignee_person_ids=body.assignee_person_ids,
            )
            return {"schema": FAMILY_HUB_SCHEMA, "task": task}
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.get("/tasks")
    def list_tasks(
        space_id: str | None = Query(default=None),
        person_id: str | None = Query(default=None),
        status: str | None = Query(default=None),
        limit: int = Query(default=50, ge=1, le=200),
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        items = service.list_household_tasks(
            space_id=space_id, person_id=person_id, status=status, limit=limit
        )
        return {"schema": FAMILY_HUB_SCHEMA, "items": items, "count": len(items)}

    @router.post("/tasks/{task_id}/respond")
    def respond_task(
        task_id: str,
        body: HouseholdTaskRespondBody,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        try:
            task = service.respond_household_task(
                task_id,
                person_id=body.person_id,
                action=body.action,
                due_at=body.due_at,
                note=body.note,
                verified=body.verified,
                evidence=body.evidence,
            )
            return {"schema": FAMILY_HUB_SCHEMA, "task": task}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/memories/curate")
    def curate_memories(
        body: FamilyMemoryCurateBody,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        try:
            album = service.curate_family_memories(
                space_id=body.space_id,
                curator_person_id=body.curator_person_id,
                items=body.items,
                album_title=body.album_title,
            )
            return {"schema": FAMILY_HUB_SCHEMA, "album": album}
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.get("/memories/albums")
    def list_albums(
        space_id: str = Query(...),
        viewer_person_id: str = Query(default=""),
        surface: str = Query(default="personal"),
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        return service.list_albums(
            space_id=space_id, viewer_person_id=viewer_person_id, surface=surface
        )

    @router.get("/memories/living-room")
    def living_room_showcase(
        space_id: str = Query(...),
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        return service.get_living_room_showcase(space_id)

    return router


__all__ = ["create_family_hub_router"]
