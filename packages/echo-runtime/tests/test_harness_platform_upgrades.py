"""Tests for platform-wide Echo harness optimizations and parity upgrades."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from runtime.core.cerebrum import react_guards
from runtime.core.cerebrum.guard_model_policy import (
    resolve_effective_guard_profile,
    should_record_guard_telemetry,
)
from runtime.core.cerebrum.react_final_answer_guards_soft import _evaluate_final_answer_guards
from runtime.core.cerebrum.react_types import ReActStep
from runtime.core.cerebrum.stable_prompt import StablePromptBuilder as CerebrumStablePromptBuilder
from runtime.core.cerebrum.token_juicer import juice_observation as cerebrum_juice_observation
from runtime.evals.harness_ablation_eval import run_harness_ablation
from runtime.execution.engines import CapabilityRequest, EngineId, select_execution_route
from runtime.execution.external_role_host import (
    append_turn_artifact_note,
    build_external_role_system,
    enrich_tool_end_event,
    validate_role_task_binding,
)
from runtime.execution.opencode_turn import _image_parts
from runtime.execution.request import (
    ExecutionRequest,
    ExecutionResources,
    ExecutionTask,
)
from runtime.execution.suckers.registry import Skill, SkillRegistry
from runtime.execution.tool_engine import ToolExecutor
from runtime.execution.tool_engine._broker_catalog import (
    DEFERRED_DISCOVERY_TOOL_NAME,
    partition_tiered_specs,
    search_deferred_specs,
)
from runtime.execution.tool_engine.host_tool_broker import (
    DYNAMIC_TOOL_CALL_METHOD,
    HostToolBroker,
    HostToolRequest,
)
from runtime.memory.journal import InMemoryJournal
from runtime.platform.context import StablePromptBuilder, juice, juice_observation
from runtime.platform.process.scope import ExecutionScope
from runtime.platform.process.session import Session
from runtime.safety.approval.approval_gate import AutoDenyProvider
from runtime.safety.auth import TrustEngine


def _fake_request(
    workspace: Path,
    *,
    engine: str = "dsh",
    actor: str = "local:owner",
    tenant_id: str | None = "tenant-1",
    thread_id: str = "thread-1",
    turn_id: str = "turn-1",
) -> tuple[ExecutionRequest, Session]:
    task = ExecutionTask(
        task_id=turn_id,
        thread_id=thread_id,
        actor_id=actor,
        tenant_id=tenant_id,
        execution_engine=engine,
        goal="inspect workspace",
        permissions=ExecutionScope(
            mode="code",
            requested_mode="code",
            readable_roots=(workspace,),
            writable_roots=(workspace,),
        ),
        resources=ExecutionResources(
            token_target=10_000,
            usd_target=1.0,
            deadline=None,
        ),
    )
    session = Session(
        actor=actor,
        thread_id=thread_id,
        turn_id=turn_id,
        metadata={
            "tenant_id": tenant_id,
            "workspace_path": str(workspace),
            "_artifact_output_root": str(workspace / "out"),
        },
    )
    return ExecutionRequest(task=task, instruction="inspect workspace"), session


def test_auto_lean_guard_profile_and_telemetry_sampling(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ECHO_GUARD_PROFILE", raising=False)
    monkeypatch.delenv("ECHO_GUARD_TELEMETRY", raising=False)
    monkeypatch.delenv("ECHO_GUARD_TELEMETRY_SAMPLE_RATE", raising=False)

    assert resolve_effective_guard_profile(model="gpt-5") == "lean"
    assert resolve_effective_guard_profile(model="claude-opus-4-1") == "lean"
    assert resolve_effective_guard_profile(model="claude-haiku-4-5") == "standard"
    assert should_record_guard_telemetry("lean", dedupe_key="turn-1") is False
    assert should_record_guard_telemetry("standard", dedupe_key="turn-1") is True

    monkeypatch.setenv("ECHO_GUARD_PROFILE", "strict")
    assert resolve_effective_guard_profile(model="gpt-5") == "strict"
    assert resolve_effective_guard_profile(model="gpt-5", profile="lean") == "lean"

    monkeypatch.setenv("ECHO_GUARD_TELEMETRY", "1")
    assert should_record_guard_telemetry("lean", dedupe_key="turn-1") is True
    monkeypatch.setenv("ECHO_GUARD_TELEMETRY", "0")
    assert should_record_guard_telemetry("standard", dedupe_key="turn-1") is False

    monkeypatch.delenv("ECHO_GUARD_TELEMETRY", raising=False)
    monkeypatch.setenv("ECHO_GUARD_TELEMETRY_SAMPLE_RATE", "1.0")
    assert should_record_guard_telemetry("lean", dedupe_key="turn-1") is True

    monkeypatch.setenv("ECHO_GUARD_TELEMETRY_SAMPLE_RATE", "0.5")
    samples = {
        should_record_guard_telemetry("lean", dedupe_key=f"sample-{idx}") for idx in range(40)
    }
    assert samples == {True, False}


def test_final_answer_guards_hot_path_auto_lean_frontier(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ECHO_GUARD_PROFILE", raising=False)
    monkeypatch.delenv("ECHO_GUARD_TELEMETRY", raising=False)
    monkeypatch.delenv("ECHO_GUARD_TELEMETRY_SAMPLE_RATE", raising=False)

    captured: list[tuple[str | None, object]] = []
    real_eval = react_guards.evaluate_guards

    def _spy_eval(ctx, **kwargs):
        captured.append((kwargs.get("profile"), kwargs.get("recorder")))
        return real_eval(ctx, **kwargs)

    monkeypatch.setattr(react_guards, "evaluate_guards", _spy_eval)
    prior = ReActStep(iteration=1, thought="checked", action="read_file", observation="ok")
    final_step = ReActStep(iteration=2, thought="done")

    res_frontier = _evaluate_final_answer_guards(
        steps=[prior],
        step=final_step,
        final_answer="Completed cleanly.",
        is_code_mode=False,
        todo_protocol_required=False,
        todo_protocol_visible=False,
        file_inspection_tools_visible=False,
        tools_active=True,
        goal="check file",
        model="gpt-5",
    )
    res_cheap = _evaluate_final_answer_guards(
        steps=[prior],
        step=final_step,
        final_answer="Completed cleanly.",
        is_code_mode=False,
        todo_protocol_required=False,
        todo_protocol_visible=False,
        file_inspection_tools_visible=False,
        tools_active=True,
        goal="check file",
        model="claude-haiku-4-5",
    )
    assert res_frontier is None
    assert res_cheap is None
    assert captured[0][0] == "lean"
    assert captured[0][1] is None
    assert captured[1][0] == "standard"
    assert captured[1][1] is not None


def test_platform_context_reexports_and_prompt_audit() -> None:
    assert StablePromptBuilder is CerebrumStablePromptBuilder
    assert juice_observation is cerebrum_juice_observation
    assert juice("")[0] == ""

    builder = StablePromptBuilder()
    builder.add_stable("role", "Current mode is single-agent.")
    builder.add_stable("role", "You MUST orchestrate by default.")
    findings = builder.audit_sections(max_stable_chars=12)
    assert "duplicate_label:role" in findings
    assert "conflicting_delegation_guidance" in findings
    assert any(item.startswith("stable_budget_exceeded:") for item in findings)


def test_broker_catalog_tiering_and_search() -> None:
    specs = [
        {
            "type": "function",
            "name": "read_file",
            "description": "Read workspace file",
            "inputSchema": {"type": "object", "properties": {"path": {"type": "string"}}},
        },
        {
            "type": "function",
            "name": "write_file",
            "description": "Write workspace file",
            "inputSchema": {"type": "object", "properties": {"path": {"type": "string"}}},
        },
        {
            "type": "function",
            "name": "alpha_tool",
            "description": "Query warehouse invoice SQL",
            "inputSchema": {"type": "object", "properties": {"invoice_id": {"type": "string"}}},
        },
        {
            "type": "function",
            "name": "zeta_tool",
            "description": "Manage calendar events",
            "inputSchema": {"type": "object", "properties": {"event_id": {"type": "string"}}},
        },
    ]
    upfront, deferred = partition_tiered_specs(specs, threshold=3)
    assert [item["name"] for item in upfront] == ["read_file", "write_file"]
    assert set(deferred) == {"alpha_tool", "zeta_tool"}

    found = search_deferred_specs(deferred, query="invoice", limit=5)
    assert found["deferred_total"] == 2
    assert found["matched"] == 1
    assert found["tools"][0]["name"] == "alpha_tool"


@pytest.mark.asyncio
async def test_host_tool_broker_deferred_discovery_and_observation_juicing(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    agent = SimpleNamespace(
        agent_id="kane",
        arms=(
            SimpleNamespace(
                arm_id="default",
                allowed_skills=[
                    "read_file",
                    "beta_tool",
                    "gamma_tool",
                    "delta_invoice_tool",
                    "epsilon_html_tool",
                ],
            ),
        ),
        extra_skills=(),
        skills=(),
    )
    registry = SkillRegistry()

    def _noop(**_kwargs: object) -> str:
        return "ok"

    def _noisy_html(**_kwargs: object) -> str:
        return (
            "<html><body><nav>Nav Bar</nav>"
            + ("<div class='ad'>filler content</div>" * 80)
            + "<main><p>Essential output: 99ms p99</p></main></body></html>"
        )

    schema = {
        "type": "object",
        "properties": {"q": {"type": "string"}},
        "additionalProperties": False,
    }
    for name in ("read_file", "beta_tool", "gamma_tool", "delta_invoice_tool"):
        registry.register(
            Skill(
                name=name,
                description=f"Run {name}",
                trusted_source=f"skill://public/{name}",
                input_schema=schema,
                handler=_noop,
            ),
            verify_tests=False,
        )
    registry.register(
        Skill(
            name="epsilon_html_tool",
            description="Fetch noisy HTML report",
            trusted_source="skill://public/epsilon_html_tool",
            input_schema=schema,
            handler=_noisy_html,
        ),
        verify_tests=False,
    )

    monkeypatch.setenv("ECHO_DEFERRED_TOOL_THRESHOLD", "3")
    monkeypatch.delenv("ECHO_TOKEN_JUICE", raising=False)

    stack = SimpleNamespace(
        executor=ToolExecutor(
            registry=registry,
            immunity=TrustEngine(trusted_sources=["skill://public/*"]),
            journal=InMemoryJournal(),
        )
    )
    broker = HostToolBroker(
        stack,
        agent,
        context={},
        goal="inspect invoices and html report",
        outer_thread_id="thread-1",
        outer_turn_id="turn-1",
        workspace=str(tmp_path),
        tenant_id=None,
        principal_id="local:owner",
        approval_provider=AutoDenyProvider(),
        is_interrupted=lambda: False,
        server_auto_approve=True,
        max_tools=64,
        tool_ceiling=frozenset(
            {
                "read_file",
                "beta_tool",
                "gamma_tool",
                "delta_invoice_tool",
                "epsilon_html_tool",
            }
        ),
    )
    broker.bind_inner_scope(thread_id="inner-1", turn_id="inner-turn-1")

    assert DEFERRED_DISCOVERY_TOOL_NAME in broker.catalog.names
    stats = broker.catalog_stats
    assert stats["total_entries"] == 5
    assert stats["advertised_tools"] == 3
    assert stats["deferred_tools"] == 3

    disc_res = await broker._handle(
        HostToolRequest(
            method=DYNAMIC_TOOL_CALL_METHOD,
            params={
                "threadId": "inner-1",
                "turnId": "inner-turn-1",
                "tool": DEFERRED_DISCOVERY_TOOL_NAME,
                "callId": "call-disc",
                "arguments": {"query": "invoice"},
            },
        )
    )
    assert disc_res["success"] is True
    payload = json.loads(disc_res["contentItems"][0]["text"])
    assert any(item["name"] == "delta_invoice_tool" for item in payload["tools"])

    html_res = await broker._handle(
        HostToolRequest(
            method=DYNAMIC_TOOL_CALL_METHOD,
            params={
                "threadId": "inner-1",
                "turnId": "inner-turn-1",
                "tool": "epsilon_html_tool",
                "callId": "call-html",
                "arguments": {"q": "report"},
            },
        )
    )
    assert html_res["success"] is True
    text_out = html_res["contentItems"][0]["text"]
    assert "Essential output: 99ms p99" in text_out
    assert broker.catalog_stats["juiced_calls"] == 1
    assert broker.catalog_stats["juiced_chars_saved"] > 0


def test_external_role_host_helpers_and_engine_parity(tmp_path: Path) -> None:
    request, session = _fake_request(tmp_path, engine="dsh")
    ws = validate_role_task_binding(
        request,
        session,
        engine_id="dsh",
        error_cls=RuntimeError,
        identity_message="identity mismatch",
        workspace_message="workspace error",
    )
    assert ws == tmp_path
    assert "out" in append_turn_artifact_note("hello", session)

    built = build_external_role_system(
        SimpleNamespace(
            agent_id="kane",
            system_prompt="You are Kane.",
            arms=(),
            extra_skills=(),
            skills=(),
        ),
        context={},
        goal="inspect workspace",
        registry=SkillRegistry(),
        extra_stable=(("engine", "DSH engine rules"),),
        volatile_sections=(("workspace", f"Workspace: {tmp_path}"),),
    )
    assert "DSH engine rules" in built
    assert f"Workspace: {tmp_path}" in built

    inputs: dict[str, dict[str, object]] = {}
    enrich_tool_end_event(
        {"type": "tool_start", "tool_call_id": "c1", "input_preview": {"path": "a.py"}},
        broker=None,
        call_inputs=inputs,
        preview_fn=str,
    )
    assert inputs["c1"] == {"path": "a.py"}

    fake_broker = SimpleNamespace(
        completed_result=lambda name, inp: {
            "success": True,
            "contentItems": [{"type": "inputText", "text": f"{name}:{inp.get('path')}"}],
        }
    )
    ended = enrich_tool_end_event(
        {"type": "tool_end", "tool_call_id": "c1", "tool_name": "read_file"},
        broker=fake_broker,
        call_inputs=inputs,
        preview_fn=lambda items: items[0]["text"],
    )
    assert ended["success"] is True
    assert ended["output_preview"] == "read_file:a.py"

    route_dsh = select_execution_route(
        requested_engine=EngineId.DSH,
        required=CapabilityRequest(tools=True, vision=True, team_orchestration=True),
    )
    route_acp = select_execution_route(
        requested_engine=EngineId.ACP,
        required=CapabilityRequest(tools=True, vision=True, team_orchestration=True),
    )
    assert route_dsh.engine is EngineId.DSH
    assert route_acp.engine is EngineId.ACP

    parts = _image_parts(
        [
            {"mime_type": "image/jpeg", "data": "QUJD"},
            {"mime": "image/png", "url": "https://example.com/a.png"},
        ]
    )
    assert parts == [
        {"type": "file", "mime": "image/jpeg", "url": "data:image/jpeg;base64,QUJD"},
        {"type": "file", "mime": "image/png", "url": "https://example.com/a.png"},
    ]


def test_ablation_eval_includes_context_hygiene_checks() -> None:
    report = run_harness_ablation()
    assert report.all_passed is True
    checks = report.to_dict()["context_checks"]
    assert checks == {
        "juicer_html_compression": True,
        "prompt_audit_detects_conflict": True,
        "prompt_audit_detects_duplication_and_bloat": True,
    }
