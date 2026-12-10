"""Unit tests for KV-cache prefix stability, SFT/DPO trajectory export, and eval trends."""

from __future__ import annotations

import json

from tools.eval.eval_dashboard import resolve_live_model_config
from tools.eval.eval_trends import (
    append_history_entry,
    load_history,
    render_trend_markdown_section,
    render_trends_svg,
)
from tools.eval.trajectory_exporter import (
    distill_tool_repair_hints,
    export_dpo_pairs_jsonl,
    export_sft_jsonl,
)

from runtime.sensing.model_router.prefix_stability import (
    PrefixStabilityTracker,
    canonicalize_tool_specs,
    compute_prefix_fingerprint,
)


def test_canonicalize_tools_and_prefix_stability_tracker():
    tools_a = [
        {"name": "write_text", "input_schema": {"b": 2, "a": 1}},
        {"name": "read_text", "input_schema": {"z": 9, "x": 3}},
    ]
    tools_b = [
        {"name": "read_text", "input_schema": {"x": 3, "z": 9}},
        {"name": "write_text", "input_schema": {"a": 1, "b": 2}},
    ]
    assert canonicalize_tool_specs(tools_a) == canonicalize_tool_specs(tools_b)
    fp_a = compute_prefix_fingerprint("sys", tools_a)
    fp_b = compute_prefix_fingerprint("sys", tools_b)
    assert fp_a == fp_b

    tracker = PrefixStabilityTracker()
    r1 = tracker.observe(system_prompt="sys", tools=tools_a)
    r2 = tracker.observe(system_prompt="sys", tools=tools_b)
    r3 = tracker.observe(system_prompt="sys-v2", tools=tools_b)
    assert r1["cause"] == "cold_start" and r1["cache_hit"] is False
    assert r2["cause"] == "stable" and r2["cache_hit"] is True
    assert r3["cause"] == "system_mutated" and r3["cache_hit"] is False
    summary = tracker.summary()
    assert summary["turns"] == 3
    assert summary["hits"] == 1
    assert summary["max_streak"] == 1
    assert summary["invalidations"]["system_mutated"] == 1


def test_trajectory_sft_dpo_and_repair_hints_export(tmp_path):
    trials = [
        {
            "task_id": "cf_01",
            "category": "code_fix",
            "prompt": "Fix paginate",
            "passed": True,
            "ttft_ms": 120.0,
            "cost_usd": 0.001,
            "tool_calls": 2,
            "tool_trace": [{"tool": "read_text", "args": {"rel_path": "solution.py"}, "ok": True}],
            "final_text": "done",
        },
        {
            "task_id": "cf_01",
            "category": "code_fix",
            "prompt": "Fix paginate",
            "passed": False,
            "reason": "off_by_one_assertion_failed",
            "ttft_ms": 140.0,
            "cost_usd": 0.002,
            "tool_calls": 1,
            "tool_trace": [{"tool": "read_text", "args": {"rel_path": "solution.py"}, "ok": True}],
            "final_text": "failed",
        },
    ]
    sft_path = tmp_path / "sft.jsonl"
    dpo_path = tmp_path / "dpo.jsonl"
    hints_path = tmp_path / "hints.json"

    assert export_sft_jsonl(trials, sft_path) == 1
    assert export_dpo_pairs_jsonl(trials, dpo_path) == 1
    hints = distill_tool_repair_hints(trials, hints_path)
    assert hints["failed_trials"] == 1
    assert hints["categories"]["code_fix"][0]["reason"] == "off_by_one_assertion_failed"

    dpo_row = json.loads(dpo_path.read_text(encoding="utf-8").strip())
    assert dpo_row["task_id"] == "cf_01"
    assert dpo_row["chosen"] and dpo_row["rejected"]


def test_eval_trends_ledger_svg_and_live_provider_detection(tmp_path, monkeypatch):
    hist = tmp_path / "history.jsonl"
    for idx, p1 in enumerate((0.92, 0.97, 1.0)):
        append_history_entry(
            {
                "generated_at": f"2026-12-07T0{idx}:00:00+00:00",
                "mode": "deterministic",
                "model": "deterministic-reference",
                "sandbox_posture": {"backend": "windows-appcontainer", "enforcement": "full"},
                "summary": {
                    "total_tasks": 40,
                    "pass_at_1": p1,
                    "pass_pow_k": p1,
                    "ttft_p50_ms": 0.6 + idx * 0.1,
                    "ttft_p95_ms": 1.3 + idx * 0.2,
                    "total_cost_usd": 0.01 * idx,
                },
                "categories": {"code_fix": {"pass_at_1": p1}},
            },
            hist,
        )
    loaded = load_history(hist)
    assert len(loaded) == 3
    svg = render_trends_svg(loaded)
    assert svg.startswith("<svg ") and "</svg>" in svg
    assert "Pass@1 (%)" in svg and "TTFT p50 / p95 (ms)" in svg and "Total Cost (USD)" in svg
    md = render_trend_markdown_section(loaded)
    assert "windows-appcontainer" in md

    for k in (
        "ECHO_EVAL_API_KEY",
        "OPENAI_API_KEY",
        "DEEPSEEK_API_KEY",
        "DASHSCOPE_API_KEY",
        "OPENROUTER_API_KEY",
    ):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("DEEPSEEK_API_KEY", "ds-test-key")
    cfg = resolve_live_model_config()
    assert cfg["provider"] == "deepseek"
    assert cfg["ready"] is True
    assert "deepseek.com" in cfg["base_url"]
