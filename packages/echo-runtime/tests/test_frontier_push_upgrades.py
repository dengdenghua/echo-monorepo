"""Tests for the Frontier Push (schema diet, persistent PTY/shell sessions, 429 escalation)."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from runtime.core.cerebrum.native_loop_helpers import require_public_update_on_tool_specs
from runtime.core.cerebrum.react_loop import stream_react_loop
from runtime.evals.swe_code_eval import run_deterministic_suite
from runtime.execution import model_backoff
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
from runtime.platform.models.llm import (
    CostEntry,
    ModelRequest,
    ModelResponse,
    ModelStreamEvent,
    ToolSpec,
)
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
        model_backoff,
        "_wait_rate_limit_backoff",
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
    events, result = _drain(stream_react_loop(stack, intent, agent=None, max_iterations=5))
    assert waits == [5.0, 12.0]
    assert stack.planner.router.calls == 3
    assert [e["attempt"] for e in events if e["type"] == "react_retry"] == [1, 2]
    assert result is not None and result.final_answer == "done after backoff"


def test_native_429_retries_share_one_budget_and_deadline(monkeypatch) -> None:
    from runtime.sensing.gateway import _tool_bridge_loop_stream as native

    waits: list[float] = []
    settled = []
    requests = []
    monkeypatch.setattr(
        model_backoff, "_wait_rate_limit_backoff", lambda s: waits.append(s) or True
    )
    monkeypatch.setattr(native, "dispatch_after_model", lambda **_: None)

    def stream(request):
        requests.append(request)
        if len(requests) < 3:
            raise RuntimeError("http_429: quota exceeded")
        yield ModelStreamEvent(type="done", final=ModelResponse(text="ok", model="mock"))

    ctx = SimpleNamespace(
        router=SimpleNamespace(call_stream=stream),
        req=ModelRequest(model="mock", messages=[]),
        effective_model="mock",
        round_i=0,
        round_text_chunks=[],
        round_tool_calls=[],
        _round_timeout_s=5.0,
        _capture_steering=lambda: False,
        _round_stream_event_seen=False,
        _round_model_reservation="reserved",
        _round_model_reservation_settled=False,
        _settle_native_model_response=lambda key, response: settled.append((key, response)) or True,
        _session_obj=None,
    )
    events, directive = _drain(native._stream_model_round(ctx))
    assert waits == [5.0, 12.0]
    assert requests == [ctx.req] * 3
    assert [kind for kind, _, _ in events] == ["commentary", "commentary"]
    assert len(settled) == 1 and settled[0][1].text == "ok"
    assert directive is native._NativeLoopDirective.PROCEED


def test_429_retry_after_and_exhaustion(monkeypatch) -> None:
    waits: list[float] = []
    monkeypatch.setattr(
        model_backoff, "_wait_rate_limit_backoff", lambda s: waits.append(s) or True
    )
    errors = [
        RuntimeError("http_429: please retry in 6.5s"),
        RuntimeError("HTTP 429: Retry-After: 80"),
        RuntimeError("http_429: still limited"),
    ]

    def start():
        raise errors.pop(0)

    with pytest.raises(RuntimeError, match="still limited"):
        list(model_backoff.model_events_with_backoff(start))
    assert not errors
    assert waits == [6.5, 15.0]


def test_429_no_replay_after_output_or_permanent_error(monkeypatch) -> None:
    monkeypatch.setattr(model_backoff, "_wait_rate_limit_backoff", lambda _: pytest.fail("retried"))

    def partial():
        yield ModelStreamEvent(type="text_delta", delta="started")
        raise RuntimeError("http_429")

    def zero():
        raise RuntimeError("http_429: limit: 0")

    for stream in (partial, zero):
        with pytest.raises(RuntimeError, match="http_429"):
            list(model_backoff.model_events_with_backoff(stream))


def test_429_compat_cancelled_during_backoff(monkeypatch) -> None:
    waits: list[float] = []
    monkeypatch.setattr(
        model_backoff, "_wait_rate_limit_backoff", lambda s: waits.append(s) or False
    )

    class RateLimited(RuntimeError):
        response = SimpleNamespace(status_code=429, headers={"Retry-After": "7"})

    def call(_request):
        raise RateLimited("temporary failure")

    stack = SimpleNamespace(planner=SimpleNamespace(router=SimpleNamespace(call=call)))
    intent = ParsedIntent(raw="hello", intent_type="task", normalized_goal="hello")
    events, result = _drain(stream_react_loop(stack, intent, agent=None))
    assert waits == [7.0]
    assert result.terminated_reason == "cancelled" and not result.success
    assert [e["type"] for e in events] == ["react_started", "commentary_delta", "react_cancelled"]


def test_deterministic_swe_suite_reaches_10_of_10() -> None:
    results = run_deterministic_suite()
    assert len(results) == 10
    assert all(r.passed for r in results), results
