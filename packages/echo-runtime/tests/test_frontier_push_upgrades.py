"""Tests for the Frontier Push (schema diet, persistent PTY/shell sessions, 429 escalation)."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from runtime.core.cerebrum.react_loop import stream_react_loop
from runtime.core.cerebrum.react_native import require_public_update_on_tool_specs
from runtime.evals.swe_code_eval import run_deterministic_suite
from runtime.execution.suckers import Skill, SkillRegistry
from runtime.execution.suckers._write_skills_interactive import (
    _close_shell_session,
    _open_shell_session,
    _write_shell_input,
)
from runtime.execution.suckers.write_skills import (
    INTERACTIVE_SHELL_SKILL_NAMES,
    register_exec_skill,
    register_interactive_shell_skills,
)
from runtime.execution.tool_engine import ToolExecutor
from runtime.execution.tool_spec_builder import build_anthropic_tool_specs
from runtime.platform.models import ParsedIntent
from runtime.platform.models.llm import CostEntry, ModelResponse, ModelStreamEvent, ToolSpec
from runtime.safety.auth import TrustEngine
from runtime.sensing.model_router.provider import ProviderCapabilities


def _drain(gen: Any) -> tuple[list[dict[str, Any]], Any]:
    events: list[dict[str, Any]] = []
    try:
        while True:
            events.append(next(gen))
    except StopIteration as stop:
        return events, stop.value


def test_compact_public_update_schema_preserves_contract_and_saves_tokens() -> None:
    spec = ToolSpec(
        name="read_file",
        description="Read a file.",
        input_schema={
            "type": "object",
            "properties": {"path": {"type": "string"}},
            "required": ["path"],
        },
    )
    pub0 = require_public_update_on_tool_specs([spec], evidence_round=False)[0]
    pub1 = require_public_update_on_tool_specs([spec], evidence_round=True)[0]

    assert pub0.input_schema["required"] == ["path", "public_update"]
    assert pub0.input_schema["properties"]["public_update"]["maxLength"] == 420
    assert pub1.input_schema["required"] == ["path", "confirmed_fact", "next_action"]
    assert "actual finding" in pub1.input_schema["properties"]["confirmed_fact"]["description"]
    # Compact single-line field guidance keeps per-tool evidence wrapper small.
    assert len(json.dumps(pub1.input_schema)) < 480


def test_slim_code_catalog_caps_at_22_and_trims_to_160_chars() -> None:
    reg = SkillRegistry()
    long_desc = "第一句精确说明工具的适用场景与核心边界。" + "冗余补充信息。" * 35
    names = [
        "apply_patch",
        "glob_files",
        "grep_text",
        "lsp_definition",
        "lsp_references",
        "lsp_document_symbols",
        "edit_file",
        "exec_shell",
        "call_agent_parallel",
        "show_visual",
        "docx",
    ] + [f"extra_skill_{i}" for i in range(40)]
    for name in names:
        reg.register(
            Skill(
                name=name,
                description=long_desc,
                handler=lambda **_kw: {"ok": True},
                trusted_source="builtin://test",
            ),
            verify_tests=False,
        )

    specs = build_anthropic_tool_specs(
        reg,
        goal="在当前仓库修复 Bug 并跨模块重构",
        user_context={"mode": "code", "workspace_path": "/tmp/ws"},
    )
    spec_names = {s.name for s in specs}
    assert len(specs) <= 22
    assert {"apply_patch", "glob_files", "call_agent_parallel"} <= spec_names
    assert "show_visual" not in spec_names
    assert "docx" not in spec_names
    assert all(len(s.description) <= 165 for s in specs)


def test_interactive_shell_session_lifecycle_and_error_guards(tmp_path: Path) -> None:
    assert _open_shell_session(command="")["error"]
    assert _write_shell_input(session_id="", data="x")["error"] == "missing session_id"
    assert "unknown session_id" in _write_shell_input(session_id="sh_missing", data="x")["error"]
    assert _close_shell_session(session_id="")["error"] == "missing session_id"
    assert "unknown session_id" in _close_shell_session(session_id="sh_missing")["error"]

    opened = _open_shell_session(
        command=[sys.executable, "-i", "-u"],
        cwd=str(tmp_path),
        wait_ms=400,
    )
    assert opened["running"] is True
    sid = opened["session_id"]
    try:
        r1 = _write_shell_input(session_id=sid, data="val = 19", append_newline=True, wait_ms=250)
        assert "error" not in r1
        r2 = _write_shell_input(
            session_id=sid,
            data="print(val + 23)",
            append_newline=True,
            wait_ms=400,
        )
        assert "42" in r2["output"]
        r3 = _write_shell_input(session_id=sid, data="", eof=True, wait_ms=500)
        assert r3["running"] is False or r3["status"] in {"exited", "running"}
    finally:
        closed = _close_shell_session(session_id=sid)
        assert closed["status"] == "closed"
        assert closed["running"] is False


def test_interactive_shell_skill_registration_keeps_exec_count_unchanged() -> None:
    reg = SkillRegistry()
    assert register_exec_skill(reg) == 7
    assert register_interactive_shell_skills(reg) == 3
    for name in INTERACTIVE_SHELL_SKILL_NAMES:
        assert reg.has(name)


def test_escalating_429_backoff_defaults(monkeypatch) -> None:
    waits: list[float] = []
    monkeypatch.setattr(
        "runtime.core.cerebrum.react_model_stream._wait_rate_limit_backoff",
        lambda sec, _c=None: waits.append(sec) or True,
    )

    class _DoubleRateLimitedRouter:
        capabilities = ProviderCapabilities(supports_tool_use=True)

        def __init__(self) -> None:
            self.calls = 0

        def call_stream(self, req: Any):  # noqa: ARG002
            self.calls += 1
            if self.calls <= 2:
                # No explicit Retry-After -> exercises escalating defaults 5.0s then 12.0s.
                raise RuntimeError("http_429: RESOURCE_EXHAUSTED quota exceeded")
            yield ModelStreamEvent(type="text_delta", delta="Final Answer: done after backoff")
            yield ModelStreamEvent(
                type="done",
                final=ModelResponse(
                    text="Final Answer: done after backoff", model="m1", cost=CostEntry()
                ),
            )

    stack = SimpleNamespace(
        planner=SimpleNamespace(router=_DoubleRateLimitedRouter(), planner_model="m1"),
        executor=ToolExecutor(
            SkillRegistry(), TrustEngine(trusted_sources=["*"], unknown_policy="allow")
        ),
    )
    intent = ParsedIntent(
        raw="hello", intent_type="task", normalized_goal="hello", user_context={"mode": "chat"}
    )
    _events, result = _drain(stream_react_loop(stack, intent, agent=None, max_iterations=5))
    assert waits == [5.0, 12.0]
    assert result is not None and result.final_answer == "done after backoff"


def test_deterministic_swe_suite_reaches_10_of_10() -> None:
    results = run_deterministic_suite()
    assert len(results) == 10
    assert all(r.passed for r in results), results
