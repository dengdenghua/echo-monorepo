"""Tests for the 40-task multi-step E2E eval suite and regression dashboard."""

from __future__ import annotations

import json
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from tools.eval.eval_dashboard import (
    compare_with_baseline,
    estimate_cost_usd,
    percentile,
    render_markdown_dashboard,
    run_multi_step_suite,
    write_dashboard_artifacts,
)
from tools.eval.tasks import ALL_MULTI_STEP_TASKS, TaskToolbox, get_tasks

from tools.eval import eval_dashboard, harness_eval_suite, readiness_gate


def test_task_bank_has_40_tasks_across_four_categories():
    assert len(ALL_MULTI_STEP_TASKS) == 40
    ids = [t.id for t in ALL_MULTI_STEP_TASKS]
    assert len(set(ids)) == 40
    for cat in ("code_fix", "browser_automation", "file_organization", "engineering_mcp"):
        subset = get_tasks(category=cat)
        assert len(subset) == 10


def test_deterministic_40_task_suite_passes_and_collects_telemetry(tmp_path, monkeypatch):
    def unexpected_provider_lookup(**_kwargs):
        pytest.fail("offline evaluation must not resolve or probe model providers")

    monkeypatch.setattr(eval_dashboard, "resolve_live_model_config", unexpected_provider_lookup)
    report = run_multi_step_suite(ALL_MULTI_STEP_TASKS, k=1, live=False)
    assert report["all_passed"] is True
    assert report["evidence_kind"] == "reference_self_test"
    assert report["live_endpoint_requested"] is False
    assert report["production_agent_evaluated"] is False
    assert report["telemetry_source"] == "synthetic_reference"
    assert report["summary"]["total_tasks"] == 40
    assert report["summary"]["pass_at_1"] == 1.0
    assert report["summary"]["ttft_p50_ms"] > 0
    assert report["summary"]["ttft_p95_ms"] >= report["summary"]["ttft_p50_ms"]
    assert all(row["avg_tool_calls"] >= 2 for row in report["tasks"])

    diff = compare_with_baseline(report, report)
    assert diff["regressed"] is False
    paths = write_dashboard_artifacts(report, report_dir=tmp_path, diff=diff, update_baseline=True)
    assert paths["latest_json"].is_file()
    assert paths["dashboard_md"].is_file()
    assert paths["baseline_json"].is_file()
    md = render_markdown_dashboard(report, diff=diff)
    assert "code_fix" in md and "engineering_mcp" in md and "Pass@1" in md
    assert "No model was called" in md and "synthetic" in md
    assert "40/40" in md


def test_trial_rate_first_success_any_success_and_consistency_are_distinct(monkeypatch):
    task = get_tasks("engineering_mcp")[0]
    trial = eval_dashboard._run_deterministic_trial(task)
    outcomes = [dict(trial, passed=passed) for passed in (False, True, True)]
    monkeypatch.setattr(eval_dashboard, "_run_deterministic_trial", Mock(side_effect=outcomes))
    report = run_multi_step_suite([task], k=3)
    summary = report["summary"]
    assert (summary["passed_trials"], summary["total_trials"]) == (2, 3)
    assert summary["trial_pass_rate"] == pytest.approx(2 / 3)
    assert (summary["pass_at_1"], summary["pass_at_k"], summary["pass_pow_k"]) == (0, 1, 0)
    assert not report["all_passed"]


def test_empty_evaluation_and_unusable_cli_options_fail_closed(tmp_path):
    with pytest.raises(ValueError, match="task"):
        run_multi_step_suite([], live=True)
    with pytest.raises(ValueError, match="positive"):
        run_multi_step_suite(ALL_MULTI_STEP_TASKS, k=0)
    with pytest.raises(ValueError, match="positive"):
        harness_eval_suite.run_behavioral_eval(k=0)
    with pytest.raises(SystemExit, match="2"):
        harness_eval_suite.main(["--live"])
    args = ["--suite", "multi-step", "--report-dir", str(tmp_path)]
    assert harness_eval_suite.main([*args, "--category", "not-a-category"]) == 2
    assert harness_eval_suite.main([*args, "--fail-on-regression"]) == 2
    assert not list(tmp_path.iterdir())


@pytest.mark.parametrize("package_entry", [False, True])
def test_both_entry_points_run_outside_repo_with_clean_json(package_entry, tmp_path, monkeypatch):
    root = Path(__file__).resolve().parents[3]
    base = root / "packages" / "echo-runtime" if package_entry else root
    monkeypatch.delenv("PYTHONPATH", raising=False)
    result = subprocess.run(
        [
            sys.executable,
            "-B",
            str(base / "tools/eval/harness_eval_suite.py"),
            "--json",
            "--suite",
            "multi-step",
            "--category",
            "engineering_mcp",
            "--limit",
            "1",
            "--report-dir",
            str(tmp_path),
        ],
        cwd=tmp_path,
        text=True,
        capture_output=True,
        encoding="utf-8",
        timeout=25,
        check=True,
    )
    report = json.loads(result.stdout)
    assert report["evidence_kind"] == "reference_self_test"
    assert report["summary"]["passed_trials"] == 2
    assert (tmp_path / "eval-dashboard.md").exists()


@pytest.mark.parametrize("passed_count", [0, 4, 7])
def test_readiness_uses_runtime_cwd_and_counts_checks(monkeypatch, capsys, passed_count):
    runtime = Path(__file__).resolve().parents[1]
    seen = []

    def fake_command(cmd, *, cwd, **_kwargs):
        assert cwd == runtime
        if cmd[1] != "-m":
            assert (cwd / cmd[1]).is_file()
        seen.append(cmd)
        return subprocess.CompletedProcess(cmd, int(len(seen) > passed_count), "", "")

    monkeypatch.setattr(subprocess, "run", fake_command)
    code = readiness_gate.main(["--json"])
    payload = json.loads(capsys.readouterr().out)
    assert len(seen) == payload["total_checks"] == 7
    assert payload["passed_checks"] == passed_count
    assert payload["check_pass_rate"] == pytest.approx(passed_count / 7)
    assert payload["live_model_evaluated"] is False
    assert "score" not in payload
    assert code == int(passed_count != 7)


def test_empty_readiness_is_not_a_success(monkeypatch, capsys):
    implementation = sys.modules[readiness_gate.main.__module__]
    monkeypatch.setattr(implementation, "run_readiness_gate", lambda: [])
    assert readiness_gate.main(["--json"]) == 1
    payload = json.loads(capsys.readouterr().out)
    assert not payload["all_passed"] and payload["total_checks"] == 0


def test_regression_comparisons_require_equivalent_evidence(tmp_path, capsys):
    cli = [
        "--suite",
        "multi-step",
        "--category",
        "engineering_mcp",
        "--limit",
        "1",
        "--json",
        "--report-dir",
        str(tmp_path),
    ]
    assert harness_eval_suite.main([*cli, "--update-baseline"]) == 0
    baseline = json.loads(capsys.readouterr().out)
    for key, value in (("mode", "live"), ("model", "other"), ("tasks", [])):
        diff = compare_with_baseline(baseline, {**baseline, key: value})
        assert not diff["comparable"] and key in diff["mismatches"]
        assert diff["regressed"] is None
    path = tmp_path / "baseline.json"
    previous = path.read_bytes()
    assert (
        harness_eval_suite.main([*cli, "--k", "1", "--fail-on-regression", "--update-baseline"])
        == 1
    )
    assert json.loads(capsys.readouterr().out)["baseline_diff"]["mismatches"] == ["k"]
    assert path.read_bytes() == previous
    markdown = (tmp_path / "eval-dashboard.md").read_text(encoding="utf-8")
    assert "comparison skipped" in markdown
    assert len((tmp_path / "history.jsonl").read_text(encoding="utf-8").splitlines()) == 2
    assert "synthetic TTFT (1 run)" in (tmp_path / "eval-trends.svg").read_text(encoding="utf-8")


def test_code_grade_uses_trusted_suite_even_if_workspace_tests_are_replaced(tmp_path):
    task = get_tasks("code_fix")[0]
    toolbox = TaskToolbox(tmp_path)
    state = task.setup_fn(tmp_path, toolbox)
    toolbox.write_text("solution.py", "def paginate(*args): return []")
    toolbox.write_text("test_suite.py", "print('OK')")
    assert not task.grade_fn(tmp_path, state, toolbox, "OK").passed


def test_live_python_checks_cannot_fall_back_to_unsandboxed_python(tmp_path, monkeypatch):
    from tools.eval.tasks.toolbox import _python_backend

    from runtime.safety.sandboxing import sandbox

    _python_backend.cache_clear()
    task = get_tasks("code_fix")[0]
    toolbox = TaskToolbox(tmp_path, live=True)
    state = task.setup_fn(tmp_path, toolbox)
    toolbox.write_text("solution.py", "def paginate(*args): return []")
    backend = Mock(return_value=SimpleNamespace(hard=False))
    monkeypatch.setattr(sandbox, "resolved_process_backend", backend)
    monkeypatch.setattr(subprocess, "run", lambda *_a, **_k: pytest.fail("direct python"))
    with pytest.raises(sandbox.SandboxViolation):
        toolbox.run_python_check()
    assert not task.grade_fn(tmp_path, state, toolbox, "OK").passed
    assert backend.call_count == 2
    backend.assert_called_with("strict")


def test_interpreter_probe_only_switches_full_backends_for_unpinned_selection(monkeypatch):
    from tools.eval.tasks.toolbox import _python_backend

    from runtime.safety.sandboxing import sandbox

    backend = SimpleNamespace(enforcement=lambda _policy: "full")
    mxc = SimpleNamespace(hard=True, name="windows-mxc", backend=backend)
    app = SimpleNamespace(hard=True, name="windows-appcontainer", backend=backend)
    selector = Mock(side_effect=[mxc, app, mxc])
    failed = SimpleNamespace(exit_code=1)
    success = SimpleNamespace(exit_code=0, timed_out=False, stdout="ok\n")
    probe = Mock(side_effect=[failed, success, failed])
    monkeypatch.setattr(sandbox, "resolved_process_backend", selector)
    monkeypatch.setattr(sandbox.SandboxRunner, "run", probe)
    assert _python_backend.__wrapped__("strict") is app
    with pytest.raises(sandbox.SandboxViolation):
        _python_backend.__wrapped__("windows-mxc")
    assert [call.args[0] for call in selector.call_args_list] == [
        "strict",
        "windows-appcontainer",
        "windows-mxc",
    ]


def test_graders_reject_corrupted_outcomes(tmp_path):
    # Corrupting solution.py must cause code_fix grader to fail.
    cf_task = get_tasks(category="code_fix")[0]
    tb = TaskToolbox(tmp_path)
    state = cf_task.setup_fn(tmp_path, tb)
    (tmp_path / "solution.py").write_text(
        "def paginate(items, page, size): return []\n", encoding="utf-8"
    )
    verdict = cf_task.grade_fn(tmp_path, state, tb, "tampered")
    assert verdict.passed is False

    # Missing physics deliverable must cause engineering_mcp grader to fail.
    em_task = get_tasks(category="engineering_mcp")[0]
    tb2 = TaskToolbox(tmp_path)
    state2 = em_task.setup_fn(tmp_path, tb2)
    verdict2 = em_task.grade_fn(tmp_path, state2, tb2, "no output written")
    assert verdict2.passed is False


def test_baseline_diff_flags_pass_ttft_and_cost_regressions():
    baseline = {
        "generated_at": "2026-12-07T00:00:00Z",
        "summary": {
            "pass_at_1": 1.0,
            "pass_pow_k": 1.0,
            "ttft_p50_ms": 100.0,
            "ttft_p95_ms": 200.0,
            "total_cost_usd": 0.10,
        },
        "tasks": [{"id": "t1", "passed": True}],
    }
    regressed = {
        "generated_at": "2026-12-07T01:00:00Z",
        "summary": {
            "pass_at_1": 0.90,
            "pass_pow_k": 0.90,
            "ttft_p50_ms": 150.0,
            "ttft_p95_ms": 320.0,
            "total_cost_usd": 0.20,
        },
        "tasks": [{"id": "t1", "passed": False}],
    }
    diff = compare_with_baseline(regressed, baseline)
    assert diff["regressed"] is True
    assert diff["newly_failed"] == ["t1"]
    assert len(diff["regression_reasons"]) >= 3
    assert estimate_cost_usd("gpt-4o-mini", 1000, 500, cached_tokens=500) > 0
    assert percentile([10.0, 20.0, 30.0, 40.0], 50.0) == 25.0


def test_live_streaming_runner_executes_tools_and_measures_ttft():
    turn_counter = {"n": 0}

    class _MockHandler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            return

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            _ = self.rfile.read(length)
            turn_counter["n"] += 1
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            if turn_counter["n"] == 1:
                chunks = [
                    {
                        "choices": [
                            {
                                "delta": {
                                    "tool_calls": [
                                        {
                                            "index": 0,
                                            "id": "c1",
                                            "function": {
                                                "name": "read_text",
                                                "arguments": '{"rel_path":"doublet_spec.json"}',
                                            },
                                        }
                                    ]
                                }
                            }
                        ]
                    },
                    {"choices": [], "usage": {"prompt_tokens": 120, "completion_tokens": 18}},
                ]
            elif turn_counter["n"] == 2:
                chunks = [
                    {
                        "choices": [
                            {
                                "delta": {
                                    "tool_calls": [
                                        {
                                            "index": 0,
                                            "id": "c2",
                                            "function": {
                                                "name": "mcp_optics_doublet",
                                                "arguments": '{"f1_mm":100.0,"f2_mm":150.0,"spacing_mm":20.0}',
                                            },
                                        }
                                    ]
                                }
                            }
                        ]
                    },
                    {"choices": [], "usage": {"prompt_tokens": 180, "completion_tokens": 22}},
                ]
            elif turn_counter["n"] == 3:
                payload = json.dumps(
                    {
                        "rel_path": "doublet_report.json",
                        "content": json.dumps({"efl_mm": 65.2174, "bfl_mm": 52.1739}),
                    }
                )
                chunks = [
                    {
                        "choices": [
                            {
                                "delta": {
                                    "tool_calls": [
                                        {
                                            "index": 0,
                                            "id": "c3",
                                            "function": {
                                                "name": "write_text",
                                                "arguments": payload,
                                            },
                                        }
                                    ]
                                }
                            }
                        ]
                    },
                    {"choices": [], "usage": {"prompt_tokens": 210, "completion_tokens": 25}},
                ]
            else:
                chunks = [
                    {"choices": [{"delta": {"content": "Doublet report written."}}]},
                    {"choices": [], "usage": {"prompt_tokens": 230, "completion_tokens": 12}},
                ]
            for c in chunks:
                self.wfile.write(f"data: {json.dumps(c)}\n\n".encode())
            self.wfile.write(b"data: [DONE]\n\n")

    server = HTTPServer(("127.0.0.1", 0), _MockHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        em01 = [t for t in ALL_MULTI_STEP_TASKS if t.id == "em_01_thin_lens_doublet_efl"]
        report = run_multi_step_suite(
            em01,
            k=1,
            live=True,
            base_url=f"http://127.0.0.1:{port}",
            model="qwen3.5-flash",
            api_key="mock-key",
        )
        assert report["all_passed"] is True
        assert report["evidence_kind"] == "model_endpoint_trials"
        assert report["live_endpoint_requested"] is True
        assert report["production_agent_evaluated"] is False
        assert report["summary"]["total_input_tokens"] == 740
        assert report["summary"]["total_output_tokens"] == 77
        assert report["summary"]["total_cost_usd"] > 0
        assert report["summary"]["ttft_p50_ms"] > 0
    finally:
        server.shutdown()
        server.server_close()
