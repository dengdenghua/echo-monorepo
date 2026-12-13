"""Tests for unified 4-pillar flagship benchmark runner and observability endpoints."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

import runtime.sensing.gateway._observability_harness_eval as harness_mod
from runtime.evals.flagship_benchmark import format_flagship_markdown, run_flagship_benchmark
from runtime.sensing.gateway.observability_router import create_observability_router


class _StubJournal:
    def recent(self, limit: int = 50) -> list[Any]:
        return []


class _StubRegistry:
    def list_skills(self) -> list[Any]:
        return []


def test_run_flagship_benchmark_end_to_end() -> None:
    report = run_flagship_benchmark()
    assert report["schema"] == "echo.flagship_benchmark.v1"
    assert report["overall_passed"] is True
    assert report["overall_score"] >= 95.0
    assert report["grade"] == "S+"
    assert report["passed_pillars"] == 4
    assert report["total_pillars"] == 4
    assert report["passed_checks"] == report["total_checks"]
    assert report["total_checks"] >= 45

    pillar_ids = [item["id"] for item in report["pillars"]]
    assert pillar_ids == [
        "swe_coding",
        "computer_use",
        "multi_agent",
        "harness_governance",
    ]

    md = format_flagship_markdown(report)
    assert "Echo AI Flagship 4-Pillar Benchmark Scorecard" in md
    for item in report["pillars"]:
        assert item["title"] in md


def test_flagship_benchmark_endpoints_run_and_persist(tmp_path: Path, monkeypatch: Any) -> None:
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))
    monkeypatch.setattr(harness_mod, "_LATEST_FLAGSHIP_SNAPSHOT", None)

    app = FastAPI()
    app.include_router(
        create_observability_router(
            journal=_StubJournal(),
            registry=_StubRegistry(),
            require_auth=False,
        )
    )
    client = TestClient(app)

    r0 = client.get("/api/observability/flagship-benchmark")
    assert r0.status_code == 200
    body0 = r0.json()
    assert body0["has_run"] is False
    assert body0["total_pillars"] == 4
    assert len(body0["catalog"]) == 4
    assert body0["pillars"] == []

    r1 = client.post("/api/observability/flagship-benchmark/run")
    assert r1.status_code == 200
    body1 = r1.json()
    assert body1["has_run"] is True
    assert body1["overall_passed"] is True
    assert body1["grade"] == "S+"
    assert len(body1["pillars"]) == 4
    assert "Echo AI Flagship 4-Pillar Benchmark Scorecard" in body1["markdown"]

    snapshot_file = tmp_path / "state" / "flagship_benchmark_latest.json"
    assert snapshot_file.is_file()

    monkeypatch.setattr(harness_mod, "_LATEST_FLAGSHIP_SNAPSHOT", None)
    r2 = client.get("/api/observability/flagship-benchmark")
    assert r2.status_code == 200
    body2 = r2.json()
    assert body2["has_run"] is True
    assert body2["overall_score"] == body1["overall_score"]
    assert body2["grade"] == "S+"
