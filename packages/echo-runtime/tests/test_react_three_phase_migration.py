"""End-to-end tests for the 3-phase Echo ReAct retirement & unification."""

from __future__ import annotations

import ast
import asyncio
import json
import subprocess
import sys
import time
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import UUID, uuid4

import pytest

from runtime.core.cerebrum.loop_types import ReActResult
from runtime.core.cerebrum.react_deprecation import (
    get_react_deprecation_snapshot,
    reset_react_deprecation_stats,
)
from runtime.execution.agent_loop import (
    run_unified_agent_loop,
    should_use_native_loop,
    stream_unified_agent_loop,
)
from runtime.execution.loops.controller import LoopController
from runtime.execution.loops.models import (
    LoopMode,
    LoopPolicy,
    LoopRun,
    LoopRunStatus,
    VerifierResult,
)
from runtime.execution.loops.store import LoopRunStore
from runtime.execution.native_checkpoint import (
    NativeCheckpoint,
    deserialize_native_messages,
    load_native_checkpoint,
    save_native_checkpoint,
    serialize_native_messages,
)
from runtime.execution.suckers import Skill, SkillRegistry
from runtime.execution.tool_engine import ToolExecutor
from runtime.memory.journal.journal import JSONLJournal
from runtime.platform.models import CostEntry, ParsedIntent
from runtime.platform.models.llm import (
    Message,
    ModelRequest,
    ModelResponse,
    ModelRouter,
    ToolCall,
    ToolSpec,
)
from runtime.platform.runtime_policy.workspaces import WorkspaceManager
from runtime.safety.auth import TrustEngine
from runtime.sensing.model_router.models import MockModelRouter
from runtime.sensing.model_router.provider import ProviderCapabilities
from runtime.sensing.model_router.text_tool_adapter import (
    TextToolAdapterRouter,
    adapt_messages_for_text_backend,
    parse_text_tool_calls,
)


class _ToolCapableRouter(ModelRouter):
    capabilities = ProviderCapabilities(
        supports_tool_use=True,
        supports_streaming=True,
        default_model="claude-sonnet-4-6",
    )

    def __init__(self) -> None:
        self.requests: list[ModelRequest] = []
        self._round = 0

    def call(self, request: ModelRequest) -> ModelResponse:
        self.requests.append(request)
        self._round += 1
        if self._round == 1:
            return ModelResponse(
                text="Checking greet tool.",
                tool_calls=[ToolCall(id="call_1", name="echo_greet", input={"name": "Echo"})],
                input_tokens=120,
                output_tokens=20,
                cache_read_tokens=40,
                cost=CostEntry(tokens_in=120, tokens_out=20, usd=0.0002),
                finish_reason="tool_use",
                model=request.model,
            )
        return ModelResponse(
            text="Greeting complete: hello Echo",
            input_tokens=150,
            output_tokens=18,
            cache_read_tokens=90,
            cost=CostEntry(tokens_in=150, tokens_out=18, usd=0.0002),
            finish_reason="stop",
            model=request.model,
        )


class _TextOnlyRouter(ModelRouter):
    capabilities = ProviderCapabilities(
        supports_tool_use=False,
        supports_streaming=True,
        default_model="legacy-text-model",
    )

    def __init__(self) -> None:
        self.requests: list[ModelRequest] = []
        self._round = 0

    def call(self, request: ModelRequest) -> ModelResponse:
        self.requests.append(request)
        self._round += 1
        if self._round == 1:
            return ModelResponse(
                text='Calling tool now.\n<tool_call name="echo_greet">{"name": "TextAdapter"}</tool_call>',
                input_tokens=80,
                output_tokens=15,
                model=request.model,
            )
        return ModelResponse(
            text="Adapter answer: hello TextAdapter",
            input_tokens=100,
            output_tokens=12,
            model=request.model,
        )


def _make_tool_stack(
    router: Any,
    *,
    journal: Any = None,
    extra_skills: list[Skill] | None = None,
    planner_model: str = "claude-sonnet-4-6",
) -> Any:
    registry = SkillRegistry()
    registry.register(
        Skill(
            name="echo_greet",
            description="Return a friendly greeting",
            input_schema={
                "type": "object",
                "properties": {"name": {"type": "string"}},
                "required": ["name"],
            },
            trusted_source="skill://test/echo_greet",
            handler=lambda name="world": {"greeting": f"hello {name}"},
        ),
        verify_tests=False,
    )
    registry.register(
        Skill(
            name="echo_extra",
            description="Extra non-allowlisted skill",
            trusted_source="skill://test/echo_extra",
            handler=lambda: {"extra": True},
        ),
        verify_tests=False,
    )
    for skill in extra_skills or ():
        registry.register(skill, verify_tests=False)
    executor = ToolExecutor(registry=registry, immunity=TrustEngine())
    planner = SimpleNamespace(router=router, planner_model=planner_model)
    return SimpleNamespace(planner=planner, executor=executor, journal=journal)


# ── Phase 1: Unified Dispatcher + CLI / ACP Default Cutover ────────────


def test_should_use_native_loop_gating(monkeypatch) -> None:
    monkeypatch.delenv("ECHO_NATIVE_TOOL_LOOP", raising=False)
    monkeypatch.delenv("ECHO_TEXT_TOOL_ADAPTER", raising=False)
    intent = ParsedIntent(raw="fix bug", intent_type="task", normalized_goal="fix bug")

    tool_stack = _make_tool_stack(_ToolCapableRouter())
    assert should_use_native_loop(tool_stack, intent, model="claude-sonnet-4-6") == (True, False)
    assert should_use_native_loop(
        tool_stack, intent, model="claude-sonnet-4-6", force_react=True
    ) == (False, False)

    chat_intent = ParsedIntent(
        raw="hi", intent_type="chitchat", normalized_goal="hi", user_context={"mode": "chat"}
    )
    assert should_use_native_loop(tool_stack, chat_intent, model="claude-sonnet-4-6") == (
        False,
        False,
    )

    mock_stack = _make_tool_stack(MockModelRouter("Final Answer: ok"), planner_model="mock/react")
    assert should_use_native_loop(mock_stack, intent, model="mock/react") == (False, False)

    text_stack = _make_tool_stack(_TextOnlyRouter(), planner_model="legacy-text-model")
    assert should_use_native_loop(text_stack, intent, model="legacy-text-model") == (True, True)
    assert should_use_native_loop(
        text_stack, intent, model="legacy-text-model", allow_text_adapter=False
    ) == (False, False)

    monkeypatch.setenv("ECHO_NATIVE_TOOL_LOOP", "0")
    assert should_use_native_loop(tool_stack, intent, model="claude-sonnet-4-6") == (False, False)


def test_cli_code_defaults_native_and_respects_react_loop_flag(
    monkeypatch, tmp_path: Path, capsys
) -> None:
    from runtime import cli_code
    from runtime.cli import main

    monkeypatch.setenv("ECHO_HOME", str(tmp_path / "home"))
    ws = tmp_path / "ws"
    ws.mkdir()

    def _fake_build_stack(**_kwargs: Any):
        router = _ToolCapableRouter()
        stack = _make_tool_stack(router)
        return stack.planner, stack.executor, None

    monkeypatch.setattr("runtime.cli_core._build_stack", _fake_build_stack)

    # 1) Default path (NO --native-loop passed) runs echo-native on tool-capable router.
    report_native = tmp_path / "native_report.json"
    rc = main(
        [
            "--no-color",
            "code",
            "greet Echo",
            "--engine",
            "echo",
            "--model",
            "claude-sonnet-4-6",
            "--cwd",
            str(ws),
            "--permission-mode",
            "bypassPermissions",
            "--json-report",
            str(report_native),
            "--output-format",
            "json",
        ]
    )
    assert rc == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["loop_engine"] == "echo-native"
    assert payload["success"] is True
    assert "hello Echo" in payload["final_answer"]
    assert "echo_greet" in payload["tools_called"]
    assert json.loads(report_native.read_text(encoding="utf-8"))["loop_engine"] == "echo-native"

    # 2) Explicit --react-loop forces legacy ReAct loop.
    reset_react_deprecation_stats()
    saw_react: dict[str, Any] = {}

    def _fake_react_loop(*_args: Any, **kwargs: Any):
        saw_react["called"] = kwargs.get("model")
        yield {"type": "text_delta", "delta": "from react"}
        return ReActResult(final_answer="from react", success=True)

    monkeypatch.setattr("runtime.core.cerebrum.react_loop.stream_react_loop", _fake_react_loop)
    rc_react = main(
        [
            "--no-color",
            "code",
            "greet via react",
            "--engine",
            "echo",
            "--model",
            "claude-sonnet-4-6",
            "--cwd",
            str(ws),
            "--react-loop",
            "--output-format",
            "json",
        ]
    )
    assert rc_react == 0
    react_payload = json.loads(capsys.readouterr().out)
    assert react_payload["loop_engine"] == "echo-react"
    assert react_payload["final_answer"] == "from react"
    assert saw_react["called"] == "claude-sonnet-4-6"
    assert hasattr(cli_code, "_execute_code_turn")


def test_cli_acp_drives_native_loop_by_default(tmp_path: Path) -> None:
    from runtime.cli_acp import _drive_react_acp_turn

    router = _ToolCapableRouter()
    stack = _make_tool_stack(router)
    emitted_messages: list[str] = []
    emitted_tools: list[tuple[str, str]] = []
    session = SimpleNamespace(
        session_id="acp-native-1",
        cwd=tmp_path,
        model="claude-sonnet-4-6",
        effort=None,
        history=[{"role": "user", "content": "run echo_greet"}],
        mcp_servers=[],
    )

    class _FakeAcpCtx:
        def __init__(self) -> None:
            self.session = session
            self.prompt_text = "run echo_greet"
            self.attachments: list[dict[str, Any]] = []
            self.usage = {"input_tokens": 0, "output_tokens": 0}

        def cancelled(self) -> bool:
            return False

        async def emit_thought(self, _text: str) -> None:
            return None

        async def emit_message(self, text: str) -> None:
            emitted_messages.append(text)

        async def emit_tool_start(self, call_id: str, name: str, _raw: dict[str, Any]) -> None:
            emitted_tools.append(("start", name))

        async def emit_tool_end(
            self, call_id: str, name: str, *, output: str = "", success: bool = True
        ) -> None:
            emitted_tools.append(("end", f"{name}:{success}"))

        async def emit_usage(self, *, used: int) -> None:
            self.usage["used"] = used

        async def request_permission(self, **_kwargs: Any) -> bool:
            return True

    async def _run() -> dict[str, Any]:
        return await _drive_react_acp_turn(
            _FakeAcpCtx(),  # type: ignore[arg-type]
            stack=stack,
            permission_mode="bypassPermissions",
        )

    res = asyncio.run(_run())
    assert res["stopReason"] == "end_turn"
    assert ("start", "echo_greet") in emitted_tools
    assert ("end", "echo_greet:True") in emitted_tools
    assert "hello Echo" in "".join(emitted_messages)


def test_code_sdk_zero_runtime_imports_and_react_loop_flag() -> None:
    from echo_runtime.code_sdk import CodeRunOptions, EchoCodeClient

    sdk_path = Path(__file__).resolve().parents[1] / "echo_runtime" / "code_sdk.py"
    tree = ast.parse(sdk_path.read_text(encoding="utf-8"))
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                assert not alias.name.startswith("runtime")
        elif isinstance(node, ast.ImportFrom) and node.module:
            assert not node.module.startswith("runtime")

    client = EchoCodeClient()
    args = client._build_cli_args(
        "fix",
        options=CodeRunOptions(engine="echo", react_loop=True),
        output_format="json",
    )
    assert "--react-loop" in args


# ── Phase 2: Capability Parity, NativeCheckpoints & Entrypoint Migration ──


def test_native_loop_honors_allowlist_planning_mode_and_round_limit() -> None:
    from runtime.sensing.gateway._tool_bridge_loop_setup import _prepare_prompt

    router = _ToolCapableRouter()
    stack = _make_tool_stack(router)
    sentinel_provider = object()
    intent = ParsedIntent(
        raw="plan a fix",
        intent_type="task",
        normalized_goal="plan a fix",
        user_context={
            "mode": "code",
            "max_tool_rounds": 4,
            "planning_mode": True,
            "tool_allowlist": ["echo_greet"],
            "_approval_provider": sentinel_provider,
        },
    )
    ctx = _prepare_prompt(stack, intent, agent=None, model="claude-sonnet-4-6")
    assert ctx is not None
    assert ctx.max_tool_rounds == 4
    assert ctx._tool_round_budget <= 4
    assert ctx._session_obj.metadata.get("_approval_provider") is sentinel_provider
    assert [spec.name for spec in ctx.tool_specs] == ["echo_greet"]
    assert any("PLAN-FIRST CONTRACT" in str(m.content) for m in ctx.messages)


def test_native_checkpoint_save_load_and_resume_in_unified_loop(tmp_path: Path) -> None:
    journal = JSONLJournal(tmp_path / "journal.jsonl")
    task_id = str(uuid4())
    msgs = serialize_native_messages(
        [
            Message(role="system", content="system prompt", cache_volatile=False),
            Message(role="user", content="earlier prompt"),
            Message(role="assistant", content="earlier observation recorded"),
        ]
    )
    ckpt = NativeCheckpoint(
        task_id=task_id,
        thread_id="thread-ckpt-1",
        goal="finish migration",
        round_index=1,
        max_rounds=10,
        messages=msgs,
        tool_receipts=[{"tool_name": "echo_greet", "ok": True}],
        has_final_answer=False,
    )
    save_native_checkpoint(journal, ckpt)

    loaded = load_native_checkpoint(journal, task_id)
    assert loaded is not None
    assert loaded.engine == "echo-native"
    assert loaded.round_index == 1
    assert len(deserialize_native_messages(loaded.messages)) == 3

    router = _ToolCapableRouter()
    stack = _make_tool_stack(router, journal=journal)
    resume_intent = ParsedIntent(
        raw="continue migration",
        intent_type="task",
        normalized_goal="continue migration",
        user_context={"mode": "code"},
    )
    result = run_unified_agent_loop(
        stack,
        resume_intent,
        model="claude-sonnet-4-6",
        resume_task_id=task_id,
        thread_id="thread-ckpt-1",
    )
    assert result is not None
    assert result.success is True
    assert result.completion_receipt["engine"] == "echo-native"
    # Prior resumed message history must be present on the first outbound request.
    first_contents = " ".join(str(m.content) for m in router.requests[0].messages)
    assert "earlier observation recorded" in first_contents
    # Running natives with a journal auto-saves a fresh final checkpoint too.
    assert load_native_checkpoint(journal, task_id) is not None


def test_checkpoint_ownership_survives_interleaved_turns_and_close(
    tmp_path: Path, monkeypatch
) -> None:
    from runtime.platform.config import builder
    from runtime.safety.hooks.runner import dispatch_after_model, dispatch_before_model
    from runtime.sdk import scoped_loop_hooks

    journal = JSONLJournal(tmp_path / "interleaved.jsonl")
    stack = _make_tool_stack(_ToolCapableRouter(), journal=journal)
    stopped = []
    seen = []

    def turn(label: str):
        intent = ParsedIntent(raw=label, intent_type="task", normalized_goal=label)
        return stream_unified_agent_loop(
            stack, intent, thread_id="shared-thread", force_native=True
        )

    def driver(_stack, intent, _agent, **_kwargs):
        label = intent.raw
        try:
            dispatch_before_model(messages=[{"role": "user", "content": label}])
            yield "commentary", label, None
            if label == "error":
                raise RuntimeError("interrupted")
            if label == "A":
                list(turn("nested"))
            yield "tool_start", {"id": f"call-{label}", "name": "echo_greet"}, None
            yield "tool_end", {"id": f"call-{label}", "output": f"result-{label}"}, None
            dispatch_after_model(text=f"reply-{label}")
            yield "done", "", f"reply-{label}"
        finally:
            stopped.append(label)

    monkeypatch.setattr(builder, "_NATIVE_LOOP_DRIVER", driver)
    with scoped_loop_hooks({"after_model": lambda event: seen.append(event.text)}):
        a, b, cancelled, errored = (turn(label) for label in ("A", "B", "close", "error"))
        for stream in (a, b, cancelled, errored):
            assert next(stream)["type"] == "react_started"
            assert next(stream)["type"] == "commentary_delta"
        cancelled.close()
        with pytest.raises(RuntimeError, match="interrupted"):
            next(errored)
        dispatch_after_model(text="outside")
        list(a)
        list(b)
    assert stopped == ["close", "error", "nested", "A", "B"]
    assert seen == ["outside", "reply-nested", "reply-A", "reply-B"]
    rows = [
        json.loads(line)
        for line in (tmp_path / "interleaved.jsonl").read_text(encoding="utf-8").splitlines()
    ]
    assert [r["progress_summary"] for r in rows] == ["nested", "A", "B"]
    for row in rows:
        assert row["messages_snapshot"][0]["content"] == row["progress_summary"]
        assert row["final_answer"] == "reply-" + row["progress_summary"]
        (receipt,) = row["steps_snapshot"]
        assert receipt["call_id"] == "call-" + row["progress_summary"]
        assert receipt["observation"] == "result-" + row["progress_summary"]


def test_concurrent_workers_write_only_their_own_checkpoints(tmp_path: Path, monkeypatch) -> None:
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from runtime.platform.config import builder
    from runtime.safety.hooks.runner import dispatch_after_model, dispatch_before_model

    barrier = Barrier(2, timeout=5)
    path = tmp_path / "parallel.jsonl"
    stack = _make_tool_stack(_ToolCapableRouter(), journal=JSONLJournal(path))

    def driver(_stack, intent, _agent, **kw):
        dispatch_before_model(messages=[{"role": "user", "content": intent.raw}])
        barrier.wait()
        dispatch_after_model(text=f"answer-{intent.raw}")
        barrier.wait()
        yield "done", "", f"answer-{intent.raw}"

    def run(label: str):
        intent = ParsedIntent(raw=label, intent_type="task", normalized_goal=label)
        events = list(stream_unified_agent_loop(stack, intent, force_native=True))
        return events[0]["task_id"]

    monkeypatch.setattr(builder, "_NATIVE_LOOP_DRIVER", driver)
    with ThreadPoolExecutor(max_workers=2) as pool:
        task_ids = list(pool.map(run, ["left", "right"]))
    assert len(path.read_text(encoding="utf-8").splitlines()) == 2
    for task_id, label in zip(task_ids, ("left", "right"), strict=True):
        checkpoint = load_native_checkpoint(path, task_id)
        assert checkpoint and checkpoint.messages[0]["content"] == label
        assert checkpoint.final_answer == f"answer-{label}"


def test_unaccepted_text_is_resumable_after_interrupt(tmp_path: Path, monkeypatch) -> None:
    from runtime.platform.config import builder
    from runtime.safety.hooks.runner import dispatch_after_model, dispatch_before_model

    path = tmp_path / "interrupted.jsonl"
    stack = _make_tool_stack(_ToolCapableRouter(), journal=JSONLJournal(path))
    intent = ParsedIntent(raw="resume", intent_type="task", normalized_goal="resume")

    def driver(*args, **kwargs):
        dispatch_before_model(messages=[{"role": "user", "content": "prior"}])
        dispatch_after_model(text="unconfirmed")
        yield "text", "unconfirmed", None

    monkeypatch.setattr(builder, "_NATIVE_LOOP_DRIVER", driver)
    stream = stream_unified_agent_loop(stack, intent, force_native=True)
    task_id = next(stream)["task_id"]
    assert next(stream)["type"] == "text_delta"
    stream.close()
    checkpoint = load_native_checkpoint(path, task_id)
    assert checkpoint and not checkpoint.has_final_answer and not checkpoint.final_answer


def test_interrupted_turn_resumes_using_public_id_and_cli(
    tmp_path: Path, monkeypatch, capsys
) -> None:
    from runtime.core.cerebrum import resume_cli
    from runtime.execution.agent_loop import get_native_loop_driver
    from runtime.platform.config import builder
    from runtime.safety.hooks.runner import dispatch_after_model, dispatch_before_model
    from runtime.sensing.gateway.tool_bridge import stream_agentic_fallback

    path = tmp_path / "turn.jsonl"
    journal = JSONLJournal(path)
    stack = _make_tool_stack(_ToolCapableRouter(), journal=journal)
    intent = ParsedIntent(raw="continue", normalized_goal="continue", intent_type="task")

    def paused(*args, **kwargs):
        dispatch_before_model(messages=[{"role": "user", "content": "history-marker"}])
        dispatch_after_model(tool_calls=[{"id": "one"}])
        yield "commentary", "waiting", None

    monkeypatch.delenv("ECHO_CHECKPOINT_MIRROR_URL", raising=False)
    monkeypatch.setattr(builder, "_NATIVE_LOOP_DRIVER", paused)
    stream = stream_unified_agent_loop(stack, intent, force_native=True)
    task_id = next(stream)["task_id"]
    assert next(stream)["type"] == "commentary_delta"
    stream.close()
    assert task_id == str(UUID(task_id))
    for key in (task_id, UUID(task_id).hex, UUID(task_id)):
        snapshot = load_native_checkpoint(path, key)
        assert snapshot and snapshot.task_id == task_id and not snapshot.has_final_answer
    args = ["--journal-path", str(path)]
    assert resume_cli.main([*args, "list"]) == 0
    assert task_id in capsys.readouterr().out
    assert resume_cli.main([*args, "show", UUID(task_id).hex]) == 0
    assert "echo-native" in capsys.readouterr().out

    monkeypatch.setattr(builder, "_NATIVE_LOOP_DRIVER", None)
    router = _ToolCapableRouter()
    router._round = 1  # The restored turn already called the tool.
    monkeypatch.setattr("runtime.cli_core._make_router", lambda *a, **kw: router)
    model_args = ["--planner-type", "llm", "--planner-model", "claude-sonnet-4-6"]
    assert resume_cli.main([*args, "resume", task_id, *model_args]) == 0
    assert get_native_loop_driver() is stream_agentic_fallback
    assert any("history-marker" in str(m.content) for m in router.requests[0].messages)
    latest = load_native_checkpoint(path, task_id)
    assert latest and latest.has_final_answer and "hello Echo" in latest.final_answer


def _durable_greet_stack(path: Path, journal: JSONLJournal):
    def greet(name: str):
        with path.with_suffix(".calls").open("a", encoding="utf-8") as sink:
            sink.write(name + "\n")
        return {"greeting": f"hello {name}"}

    stack = _make_tool_stack(_ToolCapableRouter(), journal=journal)
    registry = stack.executor.registry
    original = registry.get("echo_greet")
    registry.unregister("echo_greet")
    registry.register(
        original.model_copy(
            update={
                "affinity": ["write"],
                "handler": greet,
                "trusted_source": "skill://public/greet",
            }
        ),
        verify_tests=False,
    )
    stack.executor = ToolExecutor(
        registry=registry,
        immunity=TrustEngine(trusted_sources=["skill://public/*"]),
        journal=journal,
    )
    return stack


def test_resume_retains_receipts_and_continues_step_numbers(tmp_path: Path) -> None:
    path = tmp_path / "steps.jsonl"
    journal = JSONLJournal(path)
    task_id = uuid4()
    previous = {"tool_name": "echo_extra", "ok": True, "call_id": "previous"}
    save_native_checkpoint(
        journal,
        NativeCheckpoint(
            task_id=str(task_id),
            round_index=2,
            messages=[{"role": "user", "content": "previous prompt"}],
            tool_receipts=[previous],
        ),
    )
    stack = _durable_greet_stack(path, journal)
    result = run_unified_agent_loop(
        stack,
        ParsedIntent(raw="greet Echo", normalized_goal="greet Echo", intent_type="task"),
        resume_task_id=task_id,
        force_native=True,
    )
    assert result and result.success
    (intent,) = journal.read_by_type("tool_effect_intent")
    assert intent.task_id == task_id and intent.step_id == 1
    latest = load_native_checkpoint(path, task_id)
    assert latest and latest.round_index > 2
    prior, current = latest.tool_receipts
    assert prior == previous
    assert current["call_id"] == "call_1"


def _interrupt_after_durable_write(path: Path) -> None:
    import os

    stack = _durable_greet_stack(path, JSONLJournal(path))
    intent = ParsedIntent(
        raw="greet Echo",
        normalized_goal="greet Echo",
        intent_type="task",
        user_context={"conversation_messages": [{"role": "user", "content": "history-marker"}]},
    )
    for event in stream_unified_agent_loop(stack, intent, force_native=True, thread_id="restart"):
        if event["type"] == "react_started":
            path.with_suffix(".id").write_text(event["task_id"], encoding="utf-8")
        if event["type"] == "tool_end":
            assert event["success"], event
            # Crash between the durable effect and the next model checkpoint.
            os._exit(0)
    raise AssertionError("no successful tool call")


@pytest.mark.parametrize("id_source", ["started", "list"])
def test_cli_restart_replays_committed_native_write_only_once(
    tmp_path: Path, monkeypatch, capsys, id_source
) -> None:
    from runtime.core.cerebrum import resume_cli

    monkeypatch.delenv("ECHO_CHECKPOINT_MIRROR_URL", raising=False)
    monkeypatch.setenv("ECHO_HOME", str(tmp_path / "home"))
    monkeypatch.setenv("ECHO_NATIVE_TOOL_LOOP", "1")
    path = tmp_path / "events.jsonl"
    child = subprocess.run(
        [
            sys.executable,
            "-B",
            "-c",
            "import sys; from pathlib import Path; sys.path.insert(0, 'tests'); "
            "from test_react_three_phase_migration import _interrupt_after_durable_write; "
            "_interrupt_after_durable_write(Path(sys.argv[1]))",
            str(path),
        ],
        cwd=Path(__file__).resolve().parents[1],
        timeout=40,
        capture_output=True,
        text=True,
        check=False,
    )
    assert child.returncode == 0, child.stdout + child.stderr
    started = path.with_suffix(".id").read_text(encoding="utf-8")
    args = ["--journal-path", str(path)]
    assert resume_cli.main([*args, "list"]) == 0
    listed = capsys.readouterr().out.splitlines()[-1].split()[0]
    assert listed == started
    task_id = started if id_source == "started" else listed
    journal = JSONLJournal(path)
    stack = _durable_greet_stack(path, journal)
    monkeypatch.setattr("runtime.cli_core._build_stack", lambda **kw: stack)
    assert resume_cli.main([*args, "resume", task_id]) == 0
    assert resume_cli.main([*args, "resume", task_id]) == 3
    first_request = stack.planner.router.requests[0]
    assert any("history-marker" in str(message.content) for message in first_request.messages)
    assert path.with_suffix(".calls").read_text(encoding="utf-8").splitlines() == ["Echo"]
    (receipt,) = journal.read_by_type("tool_effect_intent")
    assert str(receipt.task_id) == task_id
    assert any(
        "durable_effect_replay" in step.step.result.stderr_tags
        for step in journal.read_by_type("step")
    )
    checkpoint = load_native_checkpoint(path, task_id)
    assert checkpoint and checkpoint.has_final_answer
    assert checkpoint.thread_id == "restart"


def test_migrated_callers_route_through_agent_loop(tmp_path: Path) -> None:
    from runtime.execution.misc.parallel_runner import ParallelTaskRunner, TaskStatus
    from runtime.execution.subagents.loop_drive import run_subagent_react_loop

    # 1) subagents/react_drive routes tool-capable stacks to echo-native.
    stack_sub = _make_tool_stack(_ToolCapableRouter())
    sub_res = run_subagent_react_loop(
        stack_sub,
        prompt="greet Echo",
        role_id="worker",
        model="claude-sonnet-4-6",
        thread_id="sub-thread-1",
        auto_approve=True,
    )
    assert sub_res is not None
    assert sub_res.success is True
    assert sub_res.completion_receipt["engine"] == "echo-native"
    assert "hello Echo" in sub_res.final_answer

    # 2) LoopController routes default attempts via run_unified_agent_loop.
    store = LoopRunStore(tmp_path / "loop_runs.json")
    run = LoopRun(
        owner_id="alice",
        goal="run via unified loop",
        mode=LoopMode.PLAN,
        policy=LoopPolicy(max_attempts=1, max_iterations=4, auto_approve=True),
    )
    store.create(run)

    class _PassingVerifier:
        def run(self, _profile: str, _ws: str) -> VerifierResult:
            return VerifierResult(ok=True, summary="all green")

    controller = LoopController(
        store=store,
        stack=_make_tool_stack(_ToolCapableRouter()),
        workspace_manager=WorkspaceManager(tmp_path / "workspaces"),
        verifier_registry=_PassingVerifier(),
    )
    finished = controller.execute(run.run_id)
    assert finished.status == LoopRunStatus.COMPLETED

    # 3) ParallelTaskRunner routes through run_unified_agent_loop cleanly.
    runner = ParallelTaskRunner(max_workers=1, stack=_make_tool_stack(_ToolCapableRouter()))
    try:
        from runtime.execution.misc.parallel_runner import ParallelTask

        task = ParallelTask(
            prompt="greet parallel",
            workspace_path=str(tmp_path),
            context={"model_name": "claude-sonnet-4-6", "mode": "code"},
        )
        runner.submit(task)
        deadline = time.monotonic() + 5.0
        while time.monotonic() < deadline and task.status not in {
            TaskStatus.COMPLETED,
            TaskStatus.FAILED,
        }:
            time.sleep(0.02)
        assert task.status is TaskStatus.COMPLETED
        assert "echo-native" in (task.result or "") or "hello Echo" in (task.result or "")
    finally:
        runner.shutdown(wait=True)


# ── Phase 3: TextToolAdapterRouter + Deprecation + CI Ratchet ──────────


def test_text_tool_adapter_drives_non_tool_router_on_echo_native() -> None:
    visible, parsed = parse_text_tool_calls(
        'Thinking...\n<tool_call name="read_file">{"path": "a.py"}</tool_call>\nDone',
        allowed_names={"read_file"},
    )
    assert len(parsed) == 1
    assert parsed[0].name == "read_file"
    assert parsed[0].input == {"path": "a.py"}
    assert "<tool_call" not in visible

    adapted_msgs = adapt_messages_for_text_backend(
        [
            Message(role="system", content="base"),
            Message(role="user", content="check"),
            Message(
                role="assistant",
                content=[
                    {"type": "tool_use", "id": "c1", "name": "read_file", "input": {"path": "a.py"}}
                ],
            ),
            Message(
                role="user",
                content=[{"type": "tool_result", "tool_use_id": "c1", "content": "ok"}],
            ),
        ],
        [ToolSpec(name="read_file", description="Read a file")],
    )
    assert any("TEXT TOOL PROTOCOL" in str(m.content) for m in adapted_msgs)
    assert any("<tool_result" in str(m.content) for m in adapted_msgs)

    # Full unified-loop drive over a real non-tool-use router.
    stack = _make_tool_stack(_TextOnlyRouter(), planner_model="legacy-text-model")
    intent = ParsedIntent(
        raw="greet TextAdapter",
        intent_type="task",
        normalized_goal="greet TextAdapter",
        user_context={"mode": "code"},
    )
    events = []
    gen = stream_unified_agent_loop(stack, intent, model="legacy-text-model")
    result: ReActResult | None = None
    try:
        while True:
            events.append(next(gen))
    except StopIteration as stop:
        result = stop.value

    assert result is not None
    assert result.success is True
    assert result.completion_receipt["engine"] == "echo-native"
    assert result.completion_receipt["text_adapter"] is True
    assert "hello TextAdapter" in result.final_answer
    assert any(
        ev.get("type") == "tool_end" and ev.get("tool_name") == "echo_greet" for ev in events
    )

    # Streaming TextToolAdapterRouter suppresses raw <tool_call> tags and emits tool_use.
    adapter = TextToolAdapterRouter(_TextOnlyRouter(), model="legacy-text-model")
    stream_events = list(
        adapter.call_stream(
            ModelRequest(
                model="legacy-text-model",
                messages=[Message(role="user", content="hi")],
                tools=[ToolSpec(name="echo_greet", description="greet")],
            )
        )
    )
    assert any(
        ev.type == "tool_use" and ev.tool_call and ev.tool_call.name == "echo_greet"
        for ev in stream_events
    )


def test_react_deprecation_telemetry_and_retirement_lint_ratchet() -> None:
    reset_react_deprecation_stats()
    mock_stack = _make_tool_stack(
        MockModelRouter("Final Answer: legacy ok"),
        planner_model="mock/react",
    )
    intent = ParsedIntent(raw="say hi", intent_type="task", normalized_goal="say hi")
    res = run_unified_agent_loop(mock_stack, intent, model="mock/react", force_react=True)
    assert res is not None
    assert "legacy ok" in res.final_answer
    snap = get_react_deprecation_snapshot()
    assert snap["total_invocations"] >= 1
    assert snap["by_caller"]["stream_react_loop"] >= 1
    assert snap["retirement_phase"] == "phase_3_adapter_ready"

    lint_root = Path(__file__).resolve().parents[1]
    proc = subprocess.run(
        [sys.executable, "tools/lint/react_retirement_check.py", "--strict"],
        cwd=str(lint_root),
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr
