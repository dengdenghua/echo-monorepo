"""Tests for TV cross-screen handoff lifecycle, idempotency, verification gate, and restart recovery."""

from __future__ import annotations

from pathlib import Path

import pytest
from appliance.security import ApplianceAuthenticator
from appliance.tv_os.handoff_tracker import TVHandoffTracker
from appliance.tv_os.router import create_tv_transport_router
from appliance.tv_os.service import TVOSService, WorkspaceHandoff
from fastapi import FastAPI
from fastapi.testclient import TestClient
from runtime.safety.auth.identity import encode_jwt_hs256

_JWT_SECRET = "test-tv-lifecycle-" * 4


def _build_app(tmp_path: Path) -> tuple[FastAPI, TVOSService]:
    service = TVOSService(tmp_path)
    auth = ApplianceAuthenticator(_JWT_SECRET)
    app = FastAPI()
    app.include_router(create_tv_transport_router(service=service, authenticator=auth))
    return app, service


def _token(actor: str) -> str:
    return encode_jwt_hs256({"sub": actor, "exp": 9_999_999_999, "iat": 0}, secret=_JWT_SECRET)


def test_tv_handoff_full_lifecycle_and_verification_gate(tmp_path: Path) -> None:
    app, service = _build_app(tmp_path)
    client = TestClient(app)
    headers = {"Authorization": f"Bearer {_token('denghua')}"}

    queued = client.post(
        "/api/appliance/tv-os/handoffs",
        headers=headers,
        json={"handoffId": "h-life-1", "title": "Cinema Night", "threadId": "t-1"},
    )
    assert queued.status_code == 200
    cmd_id = queued.json()["command"]["id"]

    # Idempotent handoffId returns the same command without duplicating.
    dup = client.post(
        "/api/appliance/tv-os/handoffs",
        headers=headers,
        json={"handoffId": "h-life-1", "title": "Cinema Night", "threadId": "t-1"},
    )
    assert dup.status_code == 200
    assert dup.json()["command"]["id"] == cmd_id

    # Receipt endpoint remains backward compatible and advances lifecycle to accepted.
    ack = client.post(f"/api/appliance/tv-os/commands/{cmd_id}/receipt", headers=headers)
    assert ack.status_code == 200
    assert ack.json() == {"ok": True, "received": True}

    task = client.get(f"/api/appliance/tv-os/commands/{cmd_id}", headers=headers).json()["task"]
    assert task["status"] == "accepted"

    # Reject marking completed when verified=False.
    bad = client.post(
        f"/api/appliance/tv-os/commands/{cmd_id}/status",
        headers=headers,
        json={"status": "completed", "verified": False},
    )
    assert bad.status_code == 400

    for st in ("executing", "verifying"):
        r = client.post(
            f"/api/appliance/tv-os/commands/{cmd_id}/status",
            headers=headers,
            json={"status": st},
        )
        assert r.status_code == 200
        assert r.json()["task"]["status"] == st

    done = client.post(
        f"/api/appliance/tv-os/commands/{cmd_id}/status",
        headers=headers,
        json={"status": "completed", "verified": True, "result": {"playing": True}},
    )
    assert done.status_code == 200
    done_task = done.json()["task"]
    assert done_task["status"] == "completed"
    assert done_task["verified"] is True
    assert [h["status"] for h in done_task["history"]] == [
        "queued",
        "accepted",
        "executing",
        "verifying",
        "completed",
    ]

    # Restart persistence: reload tracker from disk.
    reloaded = TVHandoffTracker(tmp_path / "tv_handoff_tasks.json")
    assert reloaded.get_task("denghua", cmd_id)["status"] == "completed"  # type: ignore[index]


def test_tv_handoff_restart_recovery_flags_in_flight(tmp_path: Path) -> None:
    svc_a = TVOSService(tmp_path)
    cmd = svc_a.enqueue_handoff(
        actor="denghua",
        handoff=WorkspaceHandoff(handoffId="h-crash", title="Play Movie", threadId="t-2"),
    )
    svc_a.update_command_status(actor="denghua", command_id=cmd["id"], status="executing")

    svc_b = TVOSService(tmp_path)
    recovered = svc_b.recover_interrupted_commands()
    assert recovered["count"] == 1
    task = svc_b.get_command_task(actor="denghua", command_id=cmd["id"])
    assert task is not None
    assert task["status"] == "failed"
    assert task["verified"] is False
    assert task["recovery_needed"] is True
    assert task["error"] == "interrupted_by_restart"

    with pytest.raises(ValueError):
        svc_b.update_command_status(
            actor="denghua", command_id=cmd["id"], status="completed", verified=False
        )
