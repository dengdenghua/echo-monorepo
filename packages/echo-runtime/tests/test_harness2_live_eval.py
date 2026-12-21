"""Tests for Echo's repeatable Harness² before-vs-after evaluation suite."""

from __future__ import annotations

from runtime.evals.harness2_live_eval import SCHEMA, run_harness2_live_eval


def test_harness2_live_eval_parallel_and_sequential() -> None:
    for mode in ("parallel", "sequential"):
        report = run_harness2_live_eval(mode=mode, k=2)
        assert report["schema"] == SCHEMA
        assert report["scenarios_total"] == 5
        assert report["baseline_pass_rate"] == 0.0
        assert report["post_harness2_pass_rate"] > report["baseline_pass_rate"]
        assert report["errors_eliminated"] > 0
        assert report["guard_regressions_blocked"] >= 1
        assert report["data_plane_verified"] is True
        assert report["improvement_harness_version"] == 5
        assert report["meta_lessons_count"] > 0
