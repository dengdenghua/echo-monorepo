"""FastAPI router for Scenario 05: AI Spatial Intelligence."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from .security import ApplianceAuthenticator
from .spatial_intelligence import SPATIAL_INTELLIGENCE_SCHEMA, SpatialIntelligenceService


class SpatialPolicyUpsertBody(BaseModel):
    model_config = ConfigDict(extra="allow")
    policy_id: str | None = None
    title: str = ""
    room_id: str = Field(..., min_length=1, max_length=64)
    space_id: str = ""
    sensor_kind: str
    operator: str
    threshold: Any
    autonomy_level: str = "A1"
    target_scene_id: str = ""
    cec_action: str = ""
    safety_critical: bool = False
    paused: bool = False
    cooldown_seconds: int = 0


class SpatialPolicyPatchBody(BaseModel):
    model_config = ConfigDict(extra="allow")
    title: str | None = None
    autonomy_level: str | None = None
    target_scene_id: str | None = None
    cec_action: str | None = None
    threshold: Any = None
    safety_critical: bool | None = None
    paused: bool | None = None
    cooldown_seconds: int | None = None


class SpatialTelemetryBody(BaseModel):
    model_config = ConfigDict(extra="allow")
    room_id: str = Field(..., min_length=1, max_length=64)
    space_id: str = ""
    sensor_kind: str
    value: Any
    unit: str = ""
    quiet_mode: bool = False


def create_spatial_intelligence_router(
    *,
    service: SpatialIntelligenceService,
    authenticator: ApplianceAuthenticator,
) -> APIRouter:
    """Create ``/api/appliance/spatial/*`` endpoints."""
    router = APIRouter(prefix="/api/appliance/spatial", tags=["spatial-intelligence"])
    require_auth = authenticator.dependency()

    @router.get("/rooms")
    def list_rooms(actor: str = Depends(require_auth)) -> dict[str, Any]:
        _ = actor
        items = service.list_rooms()
        return {"schema": SPATIAL_INTELLIGENCE_SCHEMA, "items": items, "count": len(items)}

    @router.get("/policies")
    def list_policies(
        room_id: str | None = Query(default=None),
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        items = service.list_policies(room_id=room_id)
        return {"schema": SPATIAL_INTELLIGENCE_SCHEMA, "items": items, "count": len(items)}

    @router.post("/policies")
    def upsert_policy(
        body: SpatialPolicyUpsertBody,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        try:
            policy = service.upsert_policy(
                policy_id=body.policy_id,
                title=body.title,
                room_id=body.room_id,
                space_id=body.space_id,
                sensor_kind=body.sensor_kind,
                operator=body.operator,
                threshold=body.threshold,
                autonomy_level=body.autonomy_level,
                target_scene_id=body.target_scene_id,
                cec_action=body.cec_action,
                safety_critical=body.safety_critical,
                paused=body.paused,
                cooldown_seconds=body.cooldown_seconds,
            )
            return {"schema": SPATIAL_INTELLIGENCE_SCHEMA, "policy": policy}
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.patch("/policies/{policy_id}")
    def patch_policy(
        policy_id: str,
        body: SpatialPolicyPatchBody,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        try:
            updated = service.patch_policy(policy_id, **body.model_dump(exclude_unset=True))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if updated is None:
            raise HTTPException(status_code=404, detail="spatial policy not found")
        return {"schema": SPATIAL_INTELLIGENCE_SCHEMA, "policy": updated}

    @router.delete("/policies/{policy_id}")
    def delete_policy(
        policy_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        if not service.delete_policy(policy_id):
            raise HTTPException(status_code=404, detail="spatial policy not found")
        return {"ok": True, "policy_id": policy_id}

    @router.post("/telemetry")
    async def ingest_telemetry(
        body: SpatialTelemetryBody,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        try:
            return await service.ingest_telemetry(
                room_id=body.room_id,
                space_id=body.space_id,
                sensor_kind=body.sensor_kind,
                value=body.value,
                unit=body.unit,
                quiet_mode=body.quiet_mode,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    return router


__all__ = ["create_spatial_intelligence_router"]
