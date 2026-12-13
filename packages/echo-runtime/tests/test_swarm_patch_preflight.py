"""Tests for POST /api/swarm/sessions/{session_id}/patches/preflight."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution.swarm.session_board import SwarmSessionManager
from runtime.sensing.gateway.swarm_router import create_swarm_router


def test_swarm_patch_preflight_detects_conflicts_and_order(
    tmp_path: Path, monkeypatch: Any
) -> None:
    mgr = SwarmSessionManager(storage_path=tmp_path / "sessions.json")
    session = mgr.create_session(title="Preflight Test", goal="Check overlaps")
    mgr.add_worker(
        session.session_id, name="worker-a", role="coder", brief="Fix A", auto_start=False
    )
    mgr.add_worker(
        session.session_id, name="worker-b", role="coder", brief="Fix B", auto_start=False
    )
    mgr.add_worker(
        session.session_id, name="worker-c", role="coder", brief="Fix C", auto_start=False
    )

    s = mgr._sessions[session.session_id]
    s.workers["worker-a"].candidate_patch_hash = "hash-a"
    s.workers["worker-b"].candidate_patch_hash = "hash-b"
    s.workers["worker-c"].candidate_patch_hash = "hash-c"

    inspections = {
        "hash-a": {
            "ok": True,
            "inspection_id": "inspection-a",
            "contract_valid": True,
            "files": ["src/shared.py", "src/a.py"],
        },
        "hash-b": {
            "ok": True,
            "inspection_id": "inspection-b",
            "contract_valid": True,
            "files": ["src/shared.py"],
        },
        "hash-c": {
            "ok": True,
            "inspection_id": "inspection-c",
            "contract_valid": True,
            "files": ["src/c.py"],
        },
    }
    import runtime.execution.subagents.candidate_patch as cp_mod

    monkeypatch.setattr(cp_mod, "inspect_candidate_patch", lambda h: inspections[h])

    app = FastAPI()
    app.include_router(create_swarm_router(session_manager=mgr, require_auth=False))
    client = TestClient(app)

    res = client.post(f"/api/swarm/sessions/{session.session_id}/patches/preflight")
    assert res.status_code == 200
    body = res.json()
    assert body["total_pending"] == 3
    assert body["safe_to_batch_apply"] is False
    assert body["conflicts"] == [{"file": "src/shared.py", "workers": ["worker-a", "worker-b"]}]
    assert body["recommended_order"][0] == "worker-c"

    # Resolve conflict by removing overlap on hash-b
    inspections["hash-b"]["files"] = ["src/b.py"]
    res_clean = client.post(f"/api/swarm/sessions/{session.session_id}/patches/preflight")
    assert res_clean.status_code == 200
    clean_body = res_clean.json()
    assert clean_body["safe_to_batch_apply"] is True
    assert clean_body["conflicts"] == []
