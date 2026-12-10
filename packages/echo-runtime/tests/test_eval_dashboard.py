"""Tests for the 40-task multi-step E2E eval suite and regression dashboard."""

from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

from tools.eval.eval_dashboard import (
    compare_with_baseline,
    estimate_cost_usd,
    percentile,
    render_markdown_dashboard,
    run_multi_step_suite,
    write_dashboard_artifacts,
)
from tools.eval.tasks import ALL_MULTI_STEP_TASKS, TaskToolbox, get_tasks


def test_task_bank_has_40_tasks_across_four_categories():
    assert len(ALL_MULTI_STEP_TASKS) == 40
    ids = [t.id for t in ALL_MULTI_STEP_TASKS]
    assert len(set(ids)) == 40
    for cat in ("code_fix", "browser_automation", "file_organization", "engineering_mcp"):
        subset = get_tasks(category=cat)
        assert len(subset) == 10


def test_deterministic_40_task_suite_passes_and_collects_telemetry(tmp_path):
    report = run_multi_step_suite(ALL_MULTI_STEP_TASKS, k=1, live=False)
    assert report["all_passed"] is True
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
        assert report["summary"]["total_input_tokens"] == 740
        assert report["summary"]["total_output_tokens"] == 77
        assert report["summary"]["total_cost_usd"] > 0
        assert report["summary"]["ttft_p50_ms"] > 0
    finally:
        server.shutdown()
        server.server_close()
