"""Unit tests for MiniMax-inspired harness optimizations in Echo runtime."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

import pytest

from runtime.core.cerebrum._loop_context_helpers import (
    _build_code_continuation_note,
    _estimate_tokens,
)
from runtime.evals.harness_ablation_eval import run_harness_ablation
from runtime.execution.suckers import Skill, SkillRegistry
from runtime.execution.suckers.workflow_skill import register_workflow_skills
from runtime.execution.tool_engine._broker_catalog import (
    DEFAULT_DEFERRED_DESC_CHARS,
    DEFAULT_DEFERRED_TOOL_THRESHOLD,
    build_deferred_catalog_summary,
    deferred_description_char_budget,
    deferred_discovery_tool_spec,
    deferred_tool_threshold,
    partition_tiered_specs,
    search_deferred_specs,
)
from runtime.execution.tool_spec_builder import build_anthropic_tool_specs
from runtime.execution.workflow import (
    PTC_READ_ONLY_TOOLS,
    WorkflowEngine,
)
from runtime.memory.threads.llm_summariser import _SYSTEM_PROMPT
from runtime.platform.models.llm import Message
from runtime.sensing.model_router.prefix_stability import (
    PrefixStabilityTracker,
    compute_prefix_fingerprint,
)


def _sample_registry() -> SkillRegistry:
    registry = SkillRegistry()

    def _noop(**_kwargs: Any) -> str:
        return "ok"

    for name, desc in (
        ("read_file", "Read a file"),
        ("grep_text", "Search text"),
        ("mcp_payments_refund", "Refund a customer payment"),
        ("mcp_analytics_query", "Query analytics events"),
        ("mcp_calendar_list", "List calendar events"),
    ):
        registry.register(
            Skill(
                name=name,
                description=desc,
                trusted_source=f"skill://public/{name}",
                handler=_noop,
            ),
            verify_tests=False,
        )
    return registry


def test_deferred_thresholds_default_on_and_opt_out(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ECHO_DEFERRED_TOOL_THRESHOLD", raising=False)
    monkeypatch.delenv("ECHO_DEFERRED_TOOL_DESC_CHARS", raising=False)
    assert deferred_tool_threshold() == DEFAULT_DEFERRED_TOOL_THRESHOLD == 48
    assert deferred_description_char_budget() == DEFAULT_DEFERRED_DESC_CHARS == 80_000

    monkeypatch.setenv("ECHO_DEFERRED_TOOL_THRESHOLD", "0")
    monkeypatch.setenv("ECHO_DEFERRED_TOOL_DESC_CHARS", "0")
    assert deferred_tool_threshold() == 0
    assert deferred_description_char_budget() == 0

    monkeypatch.setenv("ECHO_DEFERRED_TOOL_THRESHOLD", "invalid")
    assert deferred_tool_threshold() == DEFAULT_DEFERRED_TOOL_THRESHOLD


def test_partition_tiered_specs_triggers_on_char_budget_and_keeps_core() -> None:
    specs = [
        {
            "type": "function",
            "name": "read_file",
            "description": "Read a workspace file",
            "inputSchema": {"type": "object", "properties": {"path": {"type": "string"}}},
        },
        {
            "type": "function",
            "name": "mcp_alpha_heavy",
            "description": "A" * 600,
            "inputSchema": {"type": "object", "properties": {"q": {"type": "string"}}},
        },
        {
            "type": "function",
            "name": "mcp_beta_heavy",
            "description": "B" * 600,
            "inputSchema": {"type": "object", "properties": {"q": {"type": "string"}}},
        },
    ]
    upfront, deferred = partition_tiered_specs(
        specs,
        threshold=64,
        max_description_chars=900,
    )
    assert [s["name"] for s in upfront] == ["read_file", "mcp_alpha_heavy"]
    assert set(deferred) == {"mcp_beta_heavy"}


def test_deferred_catalog_summary_and_bm25_cross_lingual_ranking() -> None:
    deferred_map = {
        "mcp_billing_refund": {
            "name": "mcp_billing_refund",
            "description": "Refund a payment order and handle 退款审批",
            "inputSchema": {"type": "object", "properties": {"order_id": {"type": "string"}}},
        },
        "mcp_billing_invoice": {
            "name": "mcp_billing_invoice",
            "description": "Fetch monthly billing invoice PDF",
            "inputSchema": {"type": "object", "properties": {"invoice_id": {"type": "string"}}},
        },
        "plugin_dingtalk__send": {
            "name": "plugin_dingtalk__send",
            "description": "Send message to DingTalk group",
            "inputSchema": {"type": "object", "properties": {"chat_id": {"type": "string"}}},
        },
        **{
            f"mcp_extra{i}_op": {
                "name": f"mcp_extra{i}_op",
                "description": f"Generic remote op {i}",
                "inputSchema": {"type": "object", "properties": {}},
            }
            for i in range(60)
        },
    }
    summary = build_deferred_catalog_summary(deferred_map, max_chars=2_400)
    assert 0 < len(summary) <= 2_400
    assert "mcp:billing (2)" in summary
    assert "plugin:plugin_dingtalk (1)" in summary

    disc_spec = deferred_discovery_tool_spec(deferred_map)
    assert "Deferred catalog (63 tools" in disc_spec["description"]

    en_hits = search_deferred_specs(deferred_map, query="invoice pdf", limit=3)
    assert en_hits["tools"][0]["name"] == "mcp_billing_invoice"

    zh_hits = search_deferred_specs(deferred_map, query="退款审批", limit=3)
    assert zh_hits["tools"][0]["name"] == "mcp_billing_refund"

    exact_hits = search_deferred_specs(deferred_map, query="mcp_billing_refund", limit=3)
    assert exact_hits["tools"][0]["name"] == "mcp_billing_refund"


def test_prefix_stable_tool_specs_freeze_prefix_across_goals() -> None:
    registry = _sample_registry()
    tracker = PrefixStabilityTracker()
    fingerprints: list[str] = []
    for goal in ("refund customer payment", "check calendar events", "query analytics events"):
        specs = build_anthropic_tool_specs(
            registry,
            max_skills=3,
            goal=goal,
            prefix_stable=True,
        )
        wire_tools = [
            {"name": s.name, "description": s.description, "input_schema": s.input_schema}
            for s in specs
        ]
        fingerprints.append(compute_prefix_fingerprint("sys", wire_tools))
        tracker.observe(system_prompt="sys", tools=wire_tools)
    assert len(set(fingerprints)) == 1
    summary = tracker.summary()
    assert summary["hit_rate"] == 1.0
    assert summary["invalidations"] == {}


def test_workflow_ptc_parallel_tool_calls_and_security_boundaries(tmp_path: Path) -> None:
    f1 = tmp_path / "alpha.py"
    f2 = tmp_path / "beta.py"
    f1.write_text("alpha = 1\n# MATCH: needle-1\n", encoding="utf-8")
    f2.write_text("beta = 2\n# MATCH: needle-2\n", encoding="utf-8")

    registry = SkillRegistry()

    def _read_file(path: str) -> str:
        return Path(path).read_text(encoding="utf-8")

    registry.register(
        Skill(
            name="read_file",
            description="Read file contents",
            trusted_source="skill://public/read_file",
            handler=_read_file,
        ),
        verify_tests=False,
    )
    registry.register(
        Skill(
            name="exec_shell",
            description="Run shell",
            trusted_source="skill://public/exec_shell",
            handler=lambda command: command,
        ),
        verify_tests=False,
    )
    register_workflow_skills(registry)
    ptc_skill = registry.get("run_code_query")
    assert ptc_skill is not None

    async def _run_batch() -> dict[str, Any]:
        script = (
            "paths = args['paths']\n"
            "contents = await parallel([lambda p=p: tool('read_file', {'path': p}) for p in paths])\n"
            "matches = [line for body in contents if body for line in body.splitlines() if 'MATCH:' in line]\n"
            "return {'count': len(matches), 'matches': matches}"
        )
        return await ptc_skill.handler(script=script, args={"paths": [str(f1), str(f2)]})

    ok_out = asyncio.run(_run_batch())
    assert ok_out["success"] is True
    assert ok_out["toolsCalled"] == 2
    assert ok_out["result"] == {
        "count": 2,
        "matches": ["# MATCH: needle-1", "# MATCH: needle-2"],
    }

    async def _run_denied() -> dict[str, Any]:
        return await ptc_skill.handler(script='return await tool("exec_shell", {"command": "id"})')

    denied_out = asyncio.run(_run_denied())
    assert denied_out["success"] is False
    assert "not allowed" in (denied_out["error"] or "")

    async def _run_agent_disabled() -> dict[str, Any]:
        return await ptc_skill.handler(script='return await agent("hello")')

    agent_out = asyncio.run(_run_agent_disabled())
    assert agent_out["success"] is False
    assert "disabled" in (agent_out["error"] or "")

    async def _run_tool_cap() -> dict[str, Any]:
        return await ptc_skill.handler(
            script=(
                "a = await tool('read_file', {'path': args['p']})\n"
                "b = await tool('read_file', {'path': args['p']})\n"
                "return [a, b]"
            ),
            args={"p": str(f1)},
            max_tool_calls=1,
        )

    cap_out = asyncio.run(_run_tool_cap())
    assert cap_out["success"] is False
    assert "total tool cap" in (cap_out["error"] or "")

    async def _run_cancel() -> str:
        async def _slow_tool(_req: dict[str, Any]) -> dict[str, Any]:
            await asyncio.sleep(5)
            return {"ok": True, "output": "late"}

        engine = WorkflowEngine(
            allow_agents=False,
            max_total_agents=0,
            allowed_tools=PTC_READ_ONLY_TOOLS,
            tool_dispatch=_slow_tool,
        )
        run = engine.start(
            {
                "meta": {"name": "ptc-cancel", "description": "cancel test"},
                "script": 'return await tool("read_file", {"path": "x"})',
            }
        )
        await asyncio.sleep(0.05)
        run.cancel("user stopped")
        res = await run.result
        await run.dispose()
        return res.stop_reason

    assert asyncio.run(_run_cancel()) == "cancelled"


def test_structured_handoff_preserves_dead_ends_decisions_and_asks() -> None:
    note = _build_code_continuation_note(
        [
            Message(role="user", content="Fix the cache bug"),
            Message(role="assistant", content='Action: exec_shell({"command": "pytest -q"})'),
            Message(
                role="user",
                content="Observation: exit code 1\nAssertionError: stale cache entry",
            ),
            Message(role="assistant", content='Action: edit_file({"path": "cache.py"})'),
            Message(role="user", content="Observation: applied edit to cache.py"),
            Message(role="user", content="Please verify ruff formatting afterwards"),
        ]
    )
    assert "dead_ends: (do not retry unchanged)" in note
    assert "AssertionError: stale cache entry" in note
    assert "key_decisions:" in note
    assert "applied edit to cache.py" in note
    assert "pending_asks:" in note
    assert "Please verify ruff formatting afterwards" in note
    assert _estimate_tokens(note) <= 2_000

    for heading in (
        "### Goal",
        "### Constraints",
        "### Completed Work",
        "### Current State",
        "### Dead Ends & Failed Attempts",
        "### Key Decisions",
        "### Pending Asks & Next Steps",
        "### Critical Files",
        "Security boundary:",
    ):
        assert heading in _SYSTEM_PROMPT


def test_ablation_eval_includes_efficiency_audit_and_passes() -> None:
    report = run_harness_ablation()
    assert report.all_passed is True
    checks = dict(report.efficiency_checks)
    assert checks["prefix_freeze_stability"] is True
    assert checks["deferred_tool_budget_savings"] is True
    assert checks["compaction_preserves_dead_ends"] is True
    assert checks["ptc_script_contract_and_cache_accounting"] is True
    assert report.efficiency_summary["prefix_hit_rate"] == 1.0
    assert report.efficiency_summary["deferred_schema_reduction_ratio"] >= 0.4
    assert "Efficiency audit:" in report.markdown_summary()
    data = report.to_dict()
    assert "efficiency_checks" in data
    assert "efficiency_summary" in data
