"""Tests for Echo harness optimization: model policy, lean guards,
engine-neutral turn governance, and ablation evaluation.
"""

from __future__ import annotations

from types import SimpleNamespace

from runtime.core.cerebrum.guard_model_policy import (
    classify_model_tier,
    resolve_guard_profile,
)
from runtime.core.cerebrum.react_guards import (
    GUARD_REGISTRY,
    GuardContext,
    evaluate_guards,
)
from runtime.core.cerebrum.react_types import ReActStep
from runtime.evals.harness_ablation_eval import (
    HarnessVariant,
    run_harness_ablation,
)
from runtime.execution import engine_observations, request
from runtime.execution.turn_governance import (
    TurnGovernanceContext,
    TurnGovernancePipeline,
    engine_governance_snapshot,
    reset_turn_governance_metrics,
)


def test_classify_model_tier_modern_frontier_vs_cheap() -> None:
    for frontier in (
        "gpt-5",
        "gpt-5.4-codex",
        "o4",
        "claude-4-opus",
        "gemini-2.5-pro",
        "gemini-3-pro",
        "gemini-4-neon",
        "deepseek-v3",
        "deepseek-reasoner",
        "kimi-k2",
        "qwen3-coder-480b",
        "glm-5",
    ):
        assert classify_model_tier(frontier) == "premium", frontier

    for cheap in (
        "gpt-5-mini",
        "o4-mini",
        "gemini-3-flash",
        "gemini-4-flash-lite",
        "gemini-2.5-flash-nano",
        "qwen-turbo",
        "qwen3-coder-flash",
        "glm-4-flash",
    ):
        assert classify_model_tier(cheap) == "cheap", cheap


def test_resolve_guard_profile_env_and_fallback(monkeypatch) -> None:
    monkeypatch.delenv("ECHO_GUARD_PROFILE", raising=False)
    assert resolve_guard_profile() == "standard"
    monkeypatch.setenv("ECHO_GUARD_PROFILE", "LEAN")
    assert resolve_guard_profile() == "lean"
    assert resolve_guard_profile("strict") == "strict"
    monkeypatch.setenv("ECHO_GUARD_PROFILE", "bogus")
    assert resolve_guard_profile() == "standard"


def test_evaluate_guards_skips_advisory_detectors_when_recorder_absent() -> None:
    ctx = GuardContext(
        steps=[
            ReActStep(
                iteration=1,
                action='write_text_file({"path": "a.py", "content": "x = 42\\n"})',
                observation="ok",
            ),
            ReActStep(
                iteration=2,
                action='exec_shell({"command": "pytest tests/test_a.py"})',
                observation="1 passed",
            ),
        ],
        final_answer="Updated a.py and ran pytest tests/test_a.py (1 passed).",
        is_code_mode=True,
        todo_protocol_required=True,
        todo_protocol_visible=True,
        goal="update a.py",
        model="gpt-5-mini",
    )

    stats_no_rec: dict[str, int] = {}
    res = evaluate_guards(ctx, recorder=None, profile="standard", stats=stats_no_rec)
    assert res is None
    assert stats_no_rec["skipped_advisory"] > 0

    recorded: list[tuple[str, str, str]] = []
    stats_strict: dict[str, int] = {}
    res_strict = evaluate_guards(
        ctx,
        recorder=lambda lbl, cat, msg: recorded.append((lbl, cat, msg)),
        profile="strict",
        stats=stats_strict,
    )
    assert res_strict is None
    assert stats_strict["skipped_advisory"] == 0
    assert stats_strict["invoked"] > stats_no_rec["invoked"]


def test_lean_profile_enforces_hard_gates_and_reduces_invocations() -> None:
    leak_ctx = GuardContext(
        steps=[],
        final_answer="Token is sk-ant-api03-abcdef1234567890abcdef1234567890",
        is_code_mode=False,
        model="gpt-5",
    )
    assert evaluate_guards(leak_ctx, profile="lean") is not None

    clean_ctx = GuardContext(
        steps=[
            ReActStep(
                iteration=1,
                action='write_text_file({"path": "runtime/x.py", "content": "x = 1\\n"})',
                observation="ok",
            ),
            ReActStep(
                iteration=2,
                action='exec_shell({"command": "pytest tests/test_x.py"})',
                observation="2 passed in 0.1s",
            ),
        ],
        final_answer="Implemented runtime/x.py and verified tests/test_x.py (2 passed).",
        is_code_mode=True,
        model="gpt-5",
    )
    stats_lean: dict[str, int] = {}
    assert evaluate_guards(clean_ctx, profile="lean", stats=stats_lean) is None
    assert 0 < stats_lean["invoked"] < len(GUARD_REGISTRY)
    assert stats_lean["skipped_profile"] > 0


def test_observe_engine_event_applies_engine_neutral_governance(monkeypatch) -> None:
    reset_turn_governance_metrics()
    engine_observations._records.clear()
    task = SimpleNamespace(
        tenant_id="org-1",
        actor_id="user-1",
        thread_id="th-1",
        execution_engine="codex",
    )
    monkeypatch.setattr(
        request, "current_execution_request", lambda: SimpleNamespace(task=task)
    )

    tool_evt = engine_observations.observe_engine_event(
        {
            "type": "tool_end",
            "tool_name": "read_file",
            "status": "success",
            "output_preview": "secret=sk-proj-1234567890abcdef1234567890secret",
        },
        "codex",
        "gpt-5.4-codex",
    )
    assert "secret_redacted" in tool_evt["governance_findings"]
    assert "sk-proj-1234567890" not in tool_evt["output_preview"]
    assert "[REDACTED:api_key]" in tool_evt["output_preview"]

    comp_evt = engine_observations.observe_engine_event(
        {
            "type": "react_completed",
            "success": True,
            "final_answer": (
                '<|DSML|invoke name="exec_shell">id</|DSML|invoke>\n'
                "Done.\n```xml\n<tool_call>keep</tool_call>\n```"
            ),
        },
        "codex",
        "gpt-5.4-codex",
    )
    assert "control_tag_sanitized" in comp_evt["governance_findings"]
    assert "<|DSML|invoke" not in comp_evt["final_answer"]
    assert "<tool_call>keep</tool_call>" in comp_evt["final_answer"]

    snap = engine_governance_snapshot(task, "codex")
    assert snap["tool_calls"] == 1
    assert snap["turns_completed"] == 1
    assert snap["secret_redactions"] == 1
    assert snap["control_tag_sanitizations"] == 1
    assert snap["last_model"] == "gpt-5.4-codex"


def test_turn_governance_pipeline_fails_open_and_respects_killswitch(monkeypatch) -> None:
    class BrokenMiddleware:
        name = "broken"

        def process(self, event, ctx):
            raise RuntimeError("boom")

    pipeline = TurnGovernancePipeline([BrokenMiddleware()])
    ev = {"type": "text_delta", "delta": "hello"}
    ctx = TurnGovernanceContext(engine="opencode")
    assert pipeline.process(ev, ctx) == ev

    monkeypatch.setenv("ECHO_TURN_GOVERNANCE", "0")
    monkeypatch.setattr(request, "current_execution_request", lambda: None)
    raw = {
        "type": "tool_end",
        "tool_name": "read_file",
        "status": "success",
        "output_preview": "sk-proj-1234567890abcdef1234567890secret",
    }
    res = engine_observations.observe_engine_event(raw, "opencode")
    assert res["output_preview"] == raw["output_preview"]


def test_harness_ablation_suite_passes_and_lean_beats_strict_overhead() -> None:
    report = run_harness_ablation()
    assert report.all_passed
    lean = report.by_name("lean-frontier")
    strict = report.by_name("strict-telemetry")
    assert lean.hard_catch_rate == 1.0
    assert lean.false_positive_rate == 0.0
    assert lean.external_protection_rate == 1.0
    assert lean.guards_invoked_per_case < strict.guards_invoked_per_case
    md = report.markdown_summary()
    assert "lean-frontier" in md and "PASS" in md

    custom = run_harness_ablation(
        variants=[HarnessVariant(name="custom", guard_profile="lean", model="gemini-3-pro")]
    )
    assert custom.all_passed
