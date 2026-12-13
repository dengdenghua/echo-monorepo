"""Tests for GET/POST /api/observability/harness-eval endpoints."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

import runtime.sensing.gateway._observability_harness_eval as harness_mod
from runtime.evals import swe_snapshot
from runtime.evals.swe_code_eval import SweTaskResult
from runtime.safety.evolution import rsi_engine
from runtime.sensing.gateway.observability_router import create_observability_router


class _StubJournal:
    def recent(self, limit: int = 50) -> list[Any]:
        return []


class _StubRegistry:
    def list_skills(self) -> list[Any]:
        return []


def test_harness_eval_endpoints_run_and_persist(tmp_path: Path, monkeypatch: Any) -> None:
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))

    app = FastAPI()
    app.include_router(
        create_observability_router(
            journal=_StubJournal(),
            registry=_StubRegistry(),
            require_auth=False,
        )
    )
    client = TestClient(app)

    r0 = client.get("/api/observability/harness-eval")
    assert r0.status_code == 200
    body0 = r0.json()
    assert body0["has_run"] is False
    assert body0["total"] == 4
    assert body0["results"] == []

    fake_results = [
        SweTaskResult("cross_file_signature_refactor", True, "4/4 ok", 12.5, True, {}),
        SweTaskResult("context_eviction_accuracy", True, "ok", 9.0, True, {}),
        SweTaskResult("repo_map_symbol_navigation", True, "ok", 8.5, True, {}),
        SweTaskResult("broken_patch_atomic_rollback", True, "ok", 10.0, True, {}),
    ]
    monkeypatch.setattr(harness_mod, "run_deterministic_suite", lambda: fake_results)

    r1 = client.post("/api/observability/harness-eval/run")
    assert r1.status_code == 200
    body1 = r1.json()
    assert body1["has_run"] is True
    assert body1["passed"] == 4
    assert body1["total"] == 4
    assert body1["pass_rate"] == 1.0
    assert body1["grade"] == "S+"
    assert len(body1["results"]) == 4

    assert (tmp_path / "state" / "harness_eval_latest.json").is_file()
    r2 = client.get("/api/observability/harness-eval")
    assert r2.status_code == 200
    body2 = r2.json()
    assert body2["has_run"] is True
    assert body2["grade"] == "S+"
    assert body2["passed"] == 4


def test_rsi_gate_reads_only_its_own_current_scorecard(tmp_path: Path, monkeypatch: Any) -> None:
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "default"))
    monkeypatch.setattr(rsi_engine, "run_memory_benchmark", lambda: {"total": 8, "v2_passed": 8})
    swe_snapshot.save_swe_snapshot({"has_run": True, "total": 4, "passed": 4})
    assert rsi_engine.evaluate_hard_fitness_gate()["passed"] is True
    other = tmp_path / "other"
    assert rsi_engine.evaluate_hard_fitness_gate(data_dir=other)["swe_has_run"] is False
    swe_snapshot.save_swe_snapshot({"has_run": True, "total": 4, "passed": 1}, other)
    assert rsi_engine.evaluate_hard_fitness_gate(data_dir=other)["passed"] is False
    assert rsi_engine.evaluate_hard_fitness_gate()["passed"] is True
    # A newer report from another worker must not be masked by cached results.
    (other / "state" / "harness_eval_latest.json").write_text(
        '{"has_run":true,"total":4,"passed":4}', encoding="utf-8"
    )
    assert rsi_engine.evaluate_hard_fitness_gate(data_dir=other)["passed"] is True


def test_unwritable_snapshot_falls_back_only_for_its_directory(
    tmp_path: Path, monkeypatch: Any
) -> None:
    monkeypatch.setattr(swe_snapshot, "_UNSAVED", None)
    target = tmp_path / "blocked"
    target.touch()
    report = {"has_run": True, "total": 4, "passed": 2}
    swe_snapshot.save_swe_snapshot(report, target)
    assert swe_snapshot.load_swe_snapshot(target) == report
    assert swe_snapshot.load_swe_snapshot(tmp_path / "other") is None
