"""Tests for single-turn Orchestrator two-tier Plan/Execute and Workflow-as-Code."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from typing import Any

import pytest

from runtime.core.cerebrum.turn_orchestrator import (
    REPLAN_REQUIRED_MARKER,
    TurnOrchestrator,
    TurnOrchestratorConfig,
    build_turn_orchestrator,
    is_orchestrator_requested,
    resolve_orchestrator_models,
    should_activate_turn_orchestrator,
)
from runtime.execution.suckers.registry import Skill, SkillRegistry
from runtime.execution.suckers.workflow_skill import (
    get_workflow_engine,
    register_workflow_skills,
    set_workflow_engine,
)
from runtime.execution.tool_engine.executor import ToolExecutor
from runtime.execution.tool_spec_builder import build_anthropic_tool_specs
from runtime.execution.workflow.engine import _default_child_dispatcher
from runtime.platform.models import CostEntry, ParsedIntent
from runtime.platform.process.session import Session, session_scope
from runtime.protocol import TurnParams
from runtime.safety.auth import TrustEngine
from runtime.sensing.gateway._realtime_turn_dispatch import _apply_composer_markers
from runtime.sensing.gateway.realtime_cerebrum import _agentic_stream_event_to_react_event
from runtime.sensing.gateway.realtime_turn_input_helpers import _extract_codex_composer_mode
from runtime.sensing.gateway.tool_bridge import stream_agentic_fallback
from runtime.sensing.model_router.models import (
    ModelResponse,
    ModelStreamEvent,
    ToolCall,
)


def _agent() -> SimpleNamespace:
    return SimpleNamespace(
        agent_id="coder",
        capabilities={"code_mode_unlock": True},
        extra_skills=["*"],
        soul="",
    )


def _dummy_skill(name: str, *, failing: bool = False) -> Skill:
    def _handler(**kwargs: Any) -> dict[str, Any]:
        if failing:
            raise RuntimeError("boom tool failure")
        return {"ok": True, "echo": kwargs}

    return Skill(
        name=name,
        description=f"Stub skill {name}.",
        affinity=["test"],
        trusted_source=f"skill://public/{name}",
        handler=_handler,
    )


def _make_orchestrator_stack(
    router: Any, *, extra_skills: list[Skill] | None = None
) -> SimpleNamespace:
    registry = SkillRegistry()
    for skill in (
        _dummy_skill("step_work"),
        _dummy_skill("failing_work", failing=True),
        _dummy_skill("todo_write"),
        *(extra_skills or []),
    ):
        registry.register(skill, verify_tests=False)
    return SimpleNamespace(
        executor=ToolExecutor(registry, TrustEngine()),
        planner=SimpleNamespace(router=router, planner_model="planner-pro"),
        metadata={"parallel_tool_use": False},
    )


def test_activation_flags_and_explicit_disable(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ECHO_TURN_ORCHESTRATOR", raising=False)
    assert (
        should_activate_turn_orchestrator(user_context=None, is_code_task=True, goal="fix bug")
        is False
    )
    assert is_orchestrator_requested({"orchestrator_mode": True}) is True
    assert is_orchestrator_requested({"workflow_mode": "orchestrator"}) is True
    assert is_orchestrator_requested({"workflow_preset": "orchestrator.mode"}) is True
    assert (
        should_activate_turn_orchestrator(
            user_context={"orchestrator_mode": True},
            is_code_task=False,
            goal="hi",
        )
        is True
    )
    assert (
        should_activate_turn_orchestrator(
            user_context={"orchestrator_mode": False, "workflow_mode": "orchestrator"},
            is_code_task=True,
            goal="refactor everything",
        )
        is False
    )
    monkeypatch.setenv("ECHO_TURN_ORCHESTRATOR", "auto")
    assert (
        should_activate_turn_orchestrator(user_context=None, is_code_task=True, goal="fix") is True
    )
    monkeypatch.setenv("ECHO_TURN_ORCHESTRATOR", "off")
    assert (
        should_activate_turn_orchestrator(
            user_context={"workflow_mode": "orchestrator"},
            is_code_task=True,
            goal="refactor everything",
        )
        is False
    )


def test_resolve_orchestrator_models_never_downgrades_to_glm_flash(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for var in (
        "ECHO_ORCHESTRATOR_PLANNER_MODEL",
        "ECHO_ORCHESTRATOR_EXECUTOR_MODEL",
        "ECHO_PROJECTOS_EXECUTOR_MODEL",
        "ECHO_MODEL_VALUE",
    ):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setattr(
        "runtime.core.cerebrum.turn_complexity._auto_derive_tier_from_custom_models",
        lambda tier: None,
    )
    monkeypatch.setattr(
        "runtime.platform.process.service_provider.get_provider",
        lambda: SimpleNamespace(get=lambda key: None),
    )

    planner, executor = resolve_orchestrator_models("claude-sonnet-4", {})
    assert planner == "claude-sonnet-4"
    assert executor == "claude-sonnet-4"
    assert executor != "glm-4-flash"

    planner2, executor2 = resolve_orchestrator_models(
        "claude-sonnet-4",
        {
            "orchestrator_planner_model": "opus-4",
            "orchestrator_executor_model": "haiku-4",
        },
    )
    assert (planner2, executor2) == ("opus-4", "haiku-4")


def test_turn_orchestrator_state_machine_cadence_redline_steering_and_failures() -> None:
    orch = TurnOrchestrator(
        TurnOrchestratorConfig(
            planner_model="planner-pro",
            executor_model="exec-fast",
            review_cadence_rounds=2,
            max_consecutive_failures=2,
        )
    )

    t0 = orch.prepare_round(round_i=0)
    assert (t0.phase, t0.model, t0.switched) == ("planning", "planner-pro", True)

    orch.observe_round_outcome(
        round_text="Plan ready",
        tool_calls=[ToolCall(id="c1", name="step_work", input={})],
        tool_result_blocks=[{"tool_use_id": "c1", "content": "ok", "is_error": False}],
    )
    t1 = orch.prepare_round(round_i=1)
    assert (t1.phase, t1.model, t1.reason) == ("executing", "exec-fast", "plan_to_execute")

    orch.observe_round_outcome(
        round_text="",
        tool_calls=[ToolCall(id="c2", name="step_work", input={})],
        tool_result_blocks=[{"tool_use_id": "c2", "content": "ok", "is_error": False}],
    )
    t2 = orch.prepare_round(round_i=2)
    assert (t2.phase, t2.model) == ("executing", "exec-fast")

    # 2nd execution success hits cadence=2 -> review on planner_model
    orch.observe_round_outcome(
        round_text="",
        tool_calls=[ToolCall(id="c3", name="step_work", input={})],
        tool_result_blocks=[{"tool_use_id": "c3", "content": "ok", "is_error": False}],
    )
    t3 = orch.prepare_round(round_i=3)
    assert (t3.phase, t3.model, t3.reason) == ("reviewing", "planner-pro", "review_cadence")
    assert "periodic checkpoint" in t3.review_prompt

    # Resume execution, then hit redline marker
    orch.observe_round_outcome(
        round_text="",
        tool_calls=[ToolCall(id="c4", name="step_work", input={})],
        tool_result_blocks=[{"tool_use_id": "c4", "content": "ok", "is_error": False}],
    )
    t4 = orch.prepare_round(round_i=4)
    assert (t4.phase, t4.model) == ("executing", "exec-fast")

    orch.observe_round_outcome(
        round_text=f"Need help {REPLAN_REQUIRED_MARKER}",
        tool_calls=[],
        tool_result_blocks=[],
    )
    t5 = orch.prepare_round(round_i=5)
    assert (t5.phase, t5.model, t5.reason) == ("reviewing", "planner-pro", "redline_triggered")

    # Resume execution, hit 2 consecutive errors -> review
    orch.observe_round_outcome(
        round_text="",
        tool_calls=[ToolCall(id="c5", name="step_work", input={})],
        tool_result_blocks=[{"tool_use_id": "c5", "content": "ok", "is_error": False}],
    )
    t6 = orch.prepare_round(round_i=6)
    assert t6.phase == "executing"
    orch.observe_round_outcome(
        round_text="",
        tool_calls=[ToolCall(id="c6", name="failing_work", input={})],
        tool_result_blocks=[{"tool_use_id": "c6", "content": "err", "is_error": True}],
    )
    orch.observe_round_outcome(
        round_text="",
        tool_calls=[ToolCall(id="c7", name="failing_work", input={})],
        tool_result_blocks=[{"tool_use_id": "c7", "content": "err", "is_error": True}],
    )
    t7 = orch.prepare_round(round_i=7)
    assert (t7.phase, t7.model, t7.reason) == ("reviewing", "planner-pro", "consecutive_failures")

    # Pending user steering during executing switches to planner review; convergence to synthesizing
    orch.observe_round_outcome(
        round_text="",
        tool_calls=[ToolCall(id="c8", name="step_work", input={})],
        tool_result_blocks=[{"tool_use_id": "c8", "content": "ok", "is_error": False}],
    )
    orch.prepare_round(round_i=8)
    t9 = orch.prepare_round(round_i=9, has_pending_steering=True)
    assert (t9.phase, t9.model, t9.reason) == ("reviewing", "planner-pro", "user_steering")

    t10 = orch.prepare_round(round_i=10, force_convergence=True)
    assert (t10.phase, t10.model, t10.reason) == (
        "synthesizing",
        "planner-pro",
        "convergence_synthesis",
    )


def test_turn_orchestrator_guard_hit_and_provider_fallback() -> None:
    orch = build_turn_orchestrator(
        effective_model="planner-pro",
        user_context={
            "orchestrator_mode": True,
            "orchestrator_executor_model": "exec-fast",
            "orchestrator_failure_threshold": 2,
        },
        is_code_task=False,
        goal="audit",
    )
    assert orch is not None
    orch.prepare_round(round_i=0)
    orch.observe_round_outcome(
        round_text="",
        tool_calls=[ToolCall(id="c1", name="step_work", input={})],
        tool_result_blocks=[{"tool_use_id": "c1", "content": "ok", "is_error": False}],
    )
    orch.prepare_round(round_i=1)
    orch.observe_guard_hit(reason="repeated_failure_guard")
    orch.observe_guard_hit(reason="repeated_failure_guard")
    t2 = orch.prepare_round(round_i=2)
    assert (t2.phase, t2.reason, t2.model) == (
        "reviewing",
        "repeated_failure_guard",
        "planner-pro",
    )
    fallback = orch.record_executor_provider_failure()
    assert fallback == "planner-pro"
    assert orch.active_executor_model == "planner-pro"
    assert orch.snapshot()["two_tier_active"] is False


def test_stream_agentic_fallback_two_tier_hotswap_and_events() -> None:
    seen_models: list[str] = []

    class _TwoTierRouter:
        def call_stream(self, req: Any):
            seen_models.append(req.model)
            round_idx = len(seen_models)
            if round_idx <= 4:
                yield ModelStreamEvent(
                    type="tool_use",
                    tool_call=ToolCall(
                        id=f"call_{round_idx}",
                        name="step_work",
                        input={"step": round_idx},
                    ),
                )
                yield ModelStreamEvent(
                    type="done",
                    final=ModelResponse(
                        text="",
                        tool_calls=[],
                        model=req.model,
                        cost=CostEntry(input_tokens=10, output_tokens=5, usd=0.001),
                    ),
                )
                return
            yield ModelStreamEvent(type="text_delta", delta="All steps verified.")
            yield ModelStreamEvent(
                type="done",
                final=ModelResponse(
                    text="All steps verified.",
                    tool_calls=[],
                    model=req.model,
                    cost=CostEntry(input_tokens=10, output_tokens=5, usd=0.001),
                ),
            )

    stack = _make_orchestrator_stack(_TwoTierRouter())
    intent = ParsedIntent(
        raw="/mode orchestrator run multi-step analysis",
        intent_type="task",
        normalized_goal="run multi-step analysis",
        user_context={
            "mode": "react",
            "orchestrator_mode": True,
            "orchestrator_planner_model": "planner-pro",
            "orchestrator_executor_model": "exec-fast",
            "orchestrator_review_cadence": 2,
        },
    )

    events = list(stream_agentic_fallback(stack, intent, _agent(), model="planner-pro"))

    # Round 1: planning (planner-pro)
    # Round 2: executing (exec-fast)
    # Round 3: executing (exec-fast) -> cadence=2 triggers review
    # Round 4: reviewing (planner-pro)
    # Round 5: executing (exec-fast) -> final text
    assert seen_models == ["planner-pro", "exec-fast", "exec-fast", "planner-pro", "exec-fast"]

    phase_events = [delta for kind, delta, _ in events if kind == "orchestrator_phase"]
    assert [e["phase"] for e in phase_events] == [
        "planning",
        "executing",
        "reviewing",
        "executing",
    ]
    assert [e["reason"] for e in phase_events] == [
        "initial_planning",
        "plan_to_execute",
        "review_cadence",
        "review_resumed_execution",
    ]

    stats_events = [delta for kind, delta, _ in events if kind == "stats"]
    assert len(stats_events) == 1
    orch_snap = stats_events[0]["orchestrator"]
    assert orch_snap["planner_rounds"] == 2
    assert orch_snap["executor_rounds"] == 3
    assert orch_snap["phase_switches"] == 3
    assert orch_snap["review_triggers"] == ["review_cadence"]


def test_stream_agentic_fallback_executor_provider_unavailable_falls_back(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen_models: list[str] = []

    class _UnavailableRouter:
        def call_stream(self, req: Any):
            seen_models.append(req.model)
            if req.model == "exec-down":
                raise ConnectionError("503 upstream overloaded")
            if len(seen_models) == 1:
                yield ModelStreamEvent(
                    type="tool_use",
                    tool_call=ToolCall(id="call_1", name="step_work", input={"step": 1}),
                )
                yield ModelStreamEvent(type="done", final=ModelResponse(text="", tool_calls=[]))
                return
            yield ModelStreamEvent(type="text_delta", delta="Recovered via planner.")
            yield ModelStreamEvent(
                type="done",
                final=ModelResponse(text="Recovered via planner.", tool_calls=[]),
            )

    monkeypatch.setattr(
        "runtime.sensing.gateway.tool_bridge._is_provider_unavailable_error",
        lambda exc: isinstance(exc, ConnectionError),
    )

    stack = _make_orchestrator_stack(_UnavailableRouter())
    intent = ParsedIntent(
        raw="run task",
        intent_type="task",
        normalized_goal="run task",
        user_context={
            "mode": "react",
            "orchestrator_mode": True,
            "orchestrator_planner_model": "planner-pro",
            "orchestrator_executor_model": "exec-down",
        },
    )

    events = list(stream_agentic_fallback(stack, intent, _agent(), model="planner-pro"))
    assert seen_models == ["planner-pro", "exec-down", "planner-pro"]
    assert any(
        kind == "orchestrator_phase" and delta.get("reason") == "executor_provider_fallback"
        for kind, delta, _ in events
    )
    assert any(kind == "done" and final == "Recovered via planner." for kind, _, final in events)


def test_composer_marker_realtime_event_tool_specs_and_workflow_wiring(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stripped, mode = _extract_codex_composer_mode("/mode orchestrator audit all modules")
    assert mode == "orchestrator"
    assert stripped == "audit all modules"

    params = TurnParams(
        threadId="th-orch-1",
        input=[{"type": "text", "text": "/mode orchestrator audit modules"}],
    )
    _auto_wake, text, validated = _apply_composer_markers(validated=params)
    assert text == "audit modules"
    ctx = validated.input[0]["metadata"]["context"]
    assert ctx["workflow_mode"] == "orchestrator"
    assert ctx["orchestrator_mode"] is True

    react_evt = _agentic_stream_event_to_react_event(
        "orchestrator_phase",
        {"phase": "executing", "model": "exec-fast"},
        None,
    )
    assert react_evt == {
        "type": "orchestrator_phase",
        "orchestrator": {"phase": "executing", "model": "exec-fast"},
    }

    registry = SkillRegistry()
    registry.register(_dummy_skill("read_file"), verify_tests=False)
    for idx in range(6):
        registry.register(_dummy_skill(f"filler_skill_{idx}"), verify_tests=False)
    register_workflow_skills(registry)
    set_workflow_engine(None)
    engine = get_workflow_engine()
    assert engine._tool_dispatch is not None
    set_workflow_engine(None)

    specs = build_anthropic_tool_specs(
        registry,
        agent=_agent(),
        user_context={"mode": "code", "orchestrator_mode": True},
        goal="fix bugs",
        max_skills=2,
    )
    spec_names = {spec.name for spec in specs}
    assert "workflow" in spec_names
    assert "run_code_query" in spec_names

    dispatched: list[dict[str, Any]] = []

    def _fake_call_subagent(**kwargs: Any) -> dict[str, Any]:
        dispatched.append(kwargs)
        return {"success": True, "output": "ok"}

    monkeypatch.setattr("runtime.execution.subagents.call_subagent", _fake_call_subagent)
    sess = Session(metadata={"_orchestrator_executor_model": "exec-fast"})
    with session_scope(sess):
        res1 = asyncio.run(
            _default_child_dispatcher({"prompt": "scan module a", "seq": 1, "label": "a"})
        )
        res2 = asyncio.run(
            _default_child_dispatcher(
                {"prompt": "review", "seq": 2, "label": "b", "model": "custom-reviewer"}
            )
        )
    assert res1["ok"] is True
    assert res2["ok"] is True
    assert dispatched[0]["context"] == {"model_name": "exec-fast"}
    assert dispatched[1]["context"] == {"model_name": "custom-reviewer"}
