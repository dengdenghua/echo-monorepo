"""Tests for the cross-device Continuity & Approval/Progress Bus (echo.continuity.v1)."""

from __future__ import annotations

import asyncio
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.tentacle.continuity_bus import (
    SCHEMA_CONTINUITY,
    ContinuityBus,
    create_continuity_router,
    emit_plan_execute_phase,
    emit_stall_report,
)
from runtime.tentacle.task_workspace import TaskWorkspace


def test_continuity_bus_lifecycle_persistence_and_idempotency(tmp_path: Path) -> None:
    storage = tmp_path / "continuity.json"
    bus = ContinuityBus(storage_path=storage)

    emit_plan_execute_phase(
        bus,
        run_id="run-1",
        title="Refactor Mobile Hub",
        phase="executing",
        summary="Implementing 4 aligned tabs",
    )
    emit_plan_execute_phase(
        bus,
        run_id="run-1",
        title="Refactor Mobile Hub",
        phase="verifying",
        summary="Running unit tests",
    )
    emit_stall_report(
        bus,
        run_id="run-stalled",
        title="Overnight Research",
        stalled_seconds=185.0,
        reason="No progress heartbeat for 3m",
    )
    approval = bus.request_approval(
        run_id="run-1",
        title="Deploy Personal App to Mobile",
        summary="Grant app.storage & task.request on Pixel",
        risk_level="high",
        target_devices=["pixel-9"],
        approval_id="apr_test_01",
    )
    handoff = bus.create_handoff(
        run_id="run-1",
        title="Continue Review on Phone",
        target_device="pixel-9",
        summary="Approve release bundle",
        route="/device-tasks",
    )
    assert handoff.status == "handoff_ready"

    snap = bus.snapshot(device_id="pixel-9")
    assert snap["schema"] == SCHEMA_CONTINUITY
    assert len(snap["active_tasks"]) == 1
    assert snap["active_tasks"][0]["phase"] == "verifying"
    assert len(snap["pending_approvals"]) == 1
    assert snap["pending_approvals"][0]["approval_id"] == approval.approval_id
    assert len(snap["stall_alerts"]) == 1
    assert len(snap["handoffs"]) == 1

    # Approve + idempotent replay + conflicting decision error
    decided = bus.decide_approval("apr_test_01", approved=True, decided_by="owner-phone", reason="LGTM")
    assert decided.status == "approved"
    replayed = bus.decide_approval("apr_test_01", approved=True, decided_by="owner-phone", reason="LGTM")
    assert replayed.status == "approved"
    with pytest.raises(ValueError):
        bus.decide_approval("apr_test_01", approved=False, decided_by="owner-phone")

    # Reload from disk preserves state
    reloaded = ContinuityBus(storage_path=storage)
    snap2 = reloaded.snapshot()
    assert snap2["pending_approvals"] == []
    assert snap2["active_tasks"][0]["phase"] == "verifying"
    assert any(e["kind"] == "approval_decision" and e["status"] == "approved" for e in snap2["events"])


def test_task_workspace_continuity_commands(tmp_path: Path) -> None:
    coordinator = SimpleNamespace(
        pool=SimpleNamespace(all=lambda: [], get=lambda _id: None),
        ws_server=SimpleNamespace(peer_grants={"pixel-9": {"desktop-1": ["handoff"]}}),
    )
    ws = TaskWorkspace(coordinator, tmp_path / "tw")
    req = ws.continuity.request_approval(
        run_id="run-tw-1",
        title="Approve Phone Tap Plan",
        summary="Open Settings on phone",
        target_devices=["pixel-9"],
        approval_id="apr_tw_1",
    )

    snap = asyncio.run(ws.dispatch("continuity_snapshot", {}, actor="mobile-user", source="pixel-9"))
    assert len(snap["pending_approvals"]) == 1
    assert snap["pending_approvals"][0]["approval_id"] == req.approval_id

    res = asyncio.run(
        ws.dispatch(
            "continuity_decide",
            {"approval_id": "apr_tw_1", "approved": True, "reason": "Confirmed"},
            actor="mobile-user",
            source="pixel-9",
        )
    )
    assert res["item"]["status"] == "approved"

    handoff = asyncio.run(
        ws.dispatch(
            "continuity_handoff",
            {"run_id": "run-tw-1", "title": "Inspect output", "target_device": "desktop-1"},
            actor="mobile-user",
            source="pixel-9",
        )
    )
    assert handoff["item"]["target_devices"] == ["desktop-1"]


def test_continuity_http_router(tmp_path: Path) -> None:
    bus = ContinuityBus(tmp_path / "http-continuity.json")
    bus.request_approval(
        run_id="run-http",
        title="Confirm Shell Step",
        summary="Run database vacuum",
        approval_id="apr_http_1",
    )

    api = FastAPI()
    api.include_router(create_continuity_router(bus_provider=lambda: bus, require_auth=False))
    client = TestClient(api)

    r_snap = client.get("/api/continuity/snapshot")
    assert r_snap.status_code == 200
    assert len(r_snap.json()["pending_approvals"]) == 1

    r_ok = client.post(
        "/api/continuity/approvals/apr_http_1/decision",
        json={"approved": False, "reason": "Not now"},
    )
    assert r_ok.status_code == 200
    assert r_ok.json()["item"]["status"] == "denied"

    r_conflict = client.post(
        "/api/continuity/approvals/apr_http_1/decision",
        json={"approved": True},
    )
    assert r_conflict.status_code == 409

    r_handoff = client.post(
        "/api/continuity/handoff",
        json={"run_id": "run-http", "title": "Take over on Mobile", "target_device": "phone-1"},
    )
    assert r_handoff.status_code == 200
    assert r_handoff.json()["item"]["status"] == "handoff_ready"
