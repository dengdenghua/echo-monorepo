"""Closed-loop tests for Echo RSI orchestration, hard fitness gate, Memory L0 promotion, and rollback."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.memory import user_store
from runtime.safety.evolution import rsi_engine
from runtime.sensing.gateway.observability_router import create_observability_router


class _StubJournal:
    def recent(self, limit: int = 50) -> list[Any]:
        return []


class _StubRegistry:
    def list_skills(self) -> list[Any]:
        return []


def test_rsi_dual_helix_cycle_promote_rollback_and_gate_block(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))

    # 1. Seed Dual-Helix Echo failure vs Codex win + recurring failure cluster
    rsi_engine.seed_dual_helix_demo_pair()
    rsi_engine.record_rsi_sample(
        kind="turn_failure",
        engine="echo",
        goal="Git stash pop conflict",
        error_signature="git_dirty_worktree_pop",
    )
    rsi_engine.record_rsi_sample(
        kind="turn_failure",
        engine="echo",
        goal="Git stash pop conflict",
        error_signature="git_dirty_worktree_pop",
    )

    # 2. First cycle creates proposals and is idempotent on repeat
    res1 = rsi_engine.run_rsi_cycle()
    assert res1["ok"] is True
    assert res1["new_proposals_count"] == 2
    kinds = {p["kind"] for p in res1["new_proposals"]}
    assert kinds == {"dual_helix_distill", "failure_guard_rule"}

    res2 = rsi_engine.run_rsi_cycle()
    assert res2["new_proposals_count"] == 0

    distill_prop = next(p for p in res1["new_proposals"] if p["kind"] == "dual_helix_distill")
    pid = distill_prop["proposal_id"]

    # 3. Hard gate blocking prevents promotion when fitness drops
    monkeypatch.setattr(
        rsi_engine,
        "HARD_GATE_FN",
        lambda **_kw: {
            "schema": "echo.rsi_hard_gate.v1",
            "passed": False,
            "composite_score": 0.4,
            "grade": "BLOCKED",
            "reason": "Simulated SWE failure",
            "memory_passed": 8,
            "memory_total": 8,
            "memory_pass_rate": 1.0,
            "swe_has_run": True,
            "swe_passed": 1,
            "swe_total": 4,
            "swe_pass_rate": 0.25,
        },
    )
    blocked = rsi_engine.promote_rsi_proposal(pid)
    assert blocked["ok"] is False
    assert blocked["error"] == "hard_fitness_gate_failed"

    # Restore real hard gate and promote -> lands in Memory V2.5 L0 procedural rules + KG
    monkeypatch.setattr(rsi_engine, "HARD_GATE_FN", rsi_engine.evaluate_hard_fitness_gate)
    promoted = rsi_engine.promote_rsi_proposal(pid, promote_to_l0=True)
    assert promoted["ok"] is True
    assert promoted["memory_fact_id"]
    assert promoted["proposal"]["status"] == "applied"

    recalled = user_store.retrieve_tiered_memory("Windows PowerShell", limit=10)
    assert any(f["id"] == promoted["memory_fact_id"] for f in recalled["l0_facts"])

    # 4. Rollback archives Memory L0 rule cleanly and marks ledger rolled_back
    rolled = rsi_engine.rollback_rsi_proposal(pid)
    assert rolled["ok"] is True
    assert rolled["archived_memory"] is True
    assert rolled["proposal"]["status"] == "rolled_back"

    after_recalled = user_store.retrieve_tiered_memory("Windows PowerShell", limit=10)
    assert not any(f["id"] == promoted["memory_fact_id"] for f in after_recalled["l0_facts"])


def test_rsi_observability_http_endpoints(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))

    app = FastAPI()
    app.include_router(
        create_observability_router(
            journal=_StubJournal(),
            registry=_StubRegistry(),
            require_auth=False,
        )
    )
    client = TestClient(app)

    seeded = client.post("/api/observability/rsi/seed-demo")
    assert seeded.status_code == 200
    assert seeded.json()["snapshot"]["dual_helix"]["codex_wins"] >= 1

    cycle = client.post("/api/observability/rsi/cycle", json={"dry_run": False})
    assert cycle.status_code == 200
    cbody = cycle.json()
    assert cbody["new_proposals_count"] >= 1
    pid = cbody["new_proposals"][0]["proposal_id"]

    prom = client.post(
        f"/api/observability/rsi/proposals/{pid}/promote",
        json={"promote_to_l0": True},
    )
    assert prom.status_code == 200
    assert prom.json()["proposal"]["status"] == "applied"

    scorecard = client.get("/api/evolution/agent-scorecard?target_score=9.5")
    assert scorecard.status_code == 200
    sc_body = scorecard.json()
    assert sc_body["overall"]["echo"] > 0
    assert sc_body["ranking"][0]["competitor"] == "echo"
    assert sc_body["echo_strengths"][0]["scores"]["echo"] > 0

    rb = client.post(f"/api/observability/rsi/proposals/{pid}/rollback")
    assert rb.status_code == 200
    assert rb.json()["proposal"]["status"] == "rolled_back"
