"""Smoke & budget regression test for the Computer Co-Pilot latency benchmark."""

from __future__ import annotations

from runtime.evals.computer_latency_bench import SCHEMA, run_computer_latency_benchmark


def test_computer_latency_benchmark_runs_and_meets_local_budget() -> None:
    report = run_computer_latency_benchmark(iterations=5, live_uia=False)
    assert report["schema"] == SCHEMA
    stages = report["stages"]
    for key in (
        "route_preview_http",
        "steering_barge_in_http",
        "stop_takeover_http",
        "annotate_multi_http",
        "clear_annotations_http",
        "uia_fast_path_decision",
        "directory_recovery_local",
        "source_vote_replay",
    ):
        assert key in stages
        assert stages[key]["iterations"] == 5
        assert 0.0 <= stages[key]["p50_ms"] <= stages[key]["p95_ms"] <= stages[key]["max_ms"]
    assert report["local_control_plane_p50_ms"] < 250.0
