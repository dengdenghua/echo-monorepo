"""Tests for Scenario 05: AI Spatial Intelligence & verified hardware actuation."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from appliance.security import ApplianceAuthenticator
from appliance.spatial_intelligence import (
    SPATIAL_INTELLIGENCE_SCHEMA,
    SpatialIntelligenceService,
)
from appliance.spatial_intelligence_router import create_spatial_intelligence_router
from fastapi import FastAPI
from fastapi.testclient import TestClient
from runtime.safety.auth.identity import encode_jwt_hs256

_JWT_SECRET = "test-spatial-intel-" * 4


@pytest.mark.asyncio
async def test_spatial_telemetry_autonomy_quiet_mode_and_verification_gate(tmp_path: Path) -> None:
    svc = SpatialIntelligenceService(tmp_path / "spatial.json")

    svc.upsert_policy(
        policy_id="p_dim",
        room_id="living_room",
        sensor_kind="ambient_lux",
        operator="lt",
        threshold=40,
        autonomy_level="A3",
        target_scene_id="cinema",
    )
    svc.upsert_policy(
        policy_id="p_confirm",
        room_id="living_room",
        sensor_kind="room_noise_db",
        operator="gt",
        threshold=65,
        autonomy_level="A2",
        target_scene_id="quiet",
    )
    svc.upsert_policy(
        policy_id="p_overheat",
        room_id="living_room",
        sensor_kind="projector_temp_c",
        operator="gt",
        threshold=78,
        autonomy_level="A4",
        target_scene_id="cooldown",
        safety_critical=True,
    )

    async def _ok_scene(scene_id: str) -> dict[str, Any]:
        return {"ok": True, "verified": True, "scene_id": scene_id}

    async def _fail_scene(_scene_id: str) -> dict[str, Any]:
        return {"ok": False, "verified": False, "error": "ha_offline"}

    # A3 lighting triggers & verifies.
    lux_ok = await svc.ingest_telemetry(
        room_id="living_room",
        sensor_kind="ambient_lux",
        value=22,
        unit="lux",
        scene_executor=_ok_scene,
    )
    assert lux_ok["schema"] == SPATIAL_INTELLIGENCE_SCHEMA
    assert lux_ok["actions"][0]["action"] == "executed_verified"
    assert lux_ok["actions"][0]["verified"] is True

    # Failed HA readback MUST refuse executed_verified and flag recovery_needed.
    lux_fail = await svc.ingest_telemetry(
        room_id="living_room",
        sensor_kind="ambient_lux",
        value=18,
        scene_executor=_fail_scene,
    )
    assert lux_fail["actions"][0]["action"] == "verification_failed"
    assert lux_fail["actions"][0]["verified"] is False
    assert lux_fail["actions"][0]["recovery_needed"] is True

    # quiet_mode suppresses comfort automation (A3).
    lux_quiet = await svc.ingest_telemetry(
        room_id="living_room",
        sensor_kind="ambient_lux",
        value=15,
        quiet_mode=True,
        scene_executor=_ok_scene,
    )
    assert lux_quiet["actions"] == []
    assert lux_quiet["suppressed"][0]["reason"] == "quiet_mode_active"

    # A2 awaits confirmation without actuating.
    noise_res = await svc.ingest_telemetry(
        room_id="living_room",
        sensor_kind="room_noise_db",
        value=72,
    )
    assert noise_res["actions"][0]["action"] == "awaiting_confirmation"
    assert noise_res["actions"][0]["verified"] is False

    # Safety-critical overheating BYPASSES quiet_mode and escalates.
    heat_res = await svc.ingest_telemetry(
        room_id="living_room",
        sensor_kind="projector_temp_c",
        value=82,
        unit="C",
        quiet_mode=True,
        scene_executor=_fail_scene,
    )
    assert heat_res["actions"][0]["verified"] is False
    assert heat_res["actions"][0]["escalated"] is True
    assert heat_res["actions"][0]["recovery_needed"] is True


def test_spatial_router_crud_and_telemetry(tmp_path: Path) -> None:
    svc = SpatialIntelligenceService(tmp_path / "spatial_api.json")
    app = FastAPI()
    app.include_router(
        create_spatial_intelligence_router(
            service=svc,
            authenticator=ApplianceAuthenticator(_JWT_SECRET),
        )
    )
    client = TestClient(app)
    token = encode_jwt_hs256({"sub": "alice", "exp": 9_999_999_999, "iat": 0}, secret=_JWT_SECRET)
    headers = {"Authorization": f"Bearer {token}"}

    created = client.post(
        "/api/appliance/spatial/policies",
        headers=headers,
        json={
            "policy_id": "p_api",
            "room_id": "theater",
            "sensor_kind": "projector_temp_c",
            "operator": "gte",
            "threshold": 75,
            "autonomy_level": "A1",
            "safety_critical": True,
        },
    )
    assert created.status_code == 200
    assert client.get("/api/appliance/spatial/policies", headers=headers).json()["count"] == 1

    tel = client.post(
        "/api/appliance/spatial/telemetry",
        headers=headers,
        json={"room_id": "theater", "sensor_kind": "projector_temp_c", "value": 79, "unit": "C"},
    )
    assert tel.status_code == 200
    assert tel.json()["actions"][0]["action"] == "alert_only"
    assert tel.json()["actions"][0]["escalated"] is True
    assert client.get("/api/appliance/spatial/rooms", headers=headers).json()["count"] == 1

    patched = client.patch(
        "/api/appliance/spatial/policies/p_api",
        headers=headers,
        json={"paused": True},
    )
    assert patched.status_code == 200
    assert patched.json()["policy"]["paused"] is True
    assert client.delete("/api/appliance/spatial/policies/p_api", headers=headers).status_code == 200
