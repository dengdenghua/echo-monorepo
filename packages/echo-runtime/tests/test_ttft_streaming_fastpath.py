from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest

from runtime.execution.suckers import Skill, SkillRegistry
from runtime.execution.tool_engine import ToolExecutor
from runtime.platform.models import ParsedIntent
from runtime.platform.models.rescue_policy import _recent_stall_expiry
from runtime.protocol import TurnParams
from runtime.safety.auth import TrustEngine
from runtime.sensing.gateway.realtime_turn_input import _build_intent
from runtime.sensing.model_router.dispatch_router import ModelDispatchRouter
from runtime.sensing.model_router.models import (
    CostEntry,
    Message,
    ModelRequest,
    ModelResponse,
    ModelRouter,
    ModelStreamEvent,
)


def _drain(gen: Any) -> tuple[list[dict[str, Any]], Any]:
    events: list[dict[str, Any]] = []
    try:
        while True:
            events.append(next(gen))
    except StopIteration as stop:
        return events, stop.value


def _build_native_stack(router: Any) -> Any:
    registry = SkillRegistry()
    registry.register(
        Skill(
            name="echo",
            description="Echo back text",
            parameters_schema={
                "type": "object",
                "properties": {"text": {"type": "string"}},
                "required": ["text"],
            },
            handler=lambda text="": {"echo": text},
            trusted_source="builtin://echo",
        )
    )
    return SimpleNamespace(
        planner=SimpleNamespace(router=router, planner_model="gemini-3.5-flash-lite"),
        executor=ToolExecutor(
            registry=registry,
            immunity=TrustEngine(
                trusted_sources=["builtin://*"],
                unknown_policy="allow",
            ),
        ),
    )


def test_dispatch_router_notes_unavailable_model_on_429() -> None:
    class _RateLimited(ModelRouter):
        def call(self, request: ModelRequest) -> ModelResponse:
            raise RuntimeError("http_429: quota exceeded")

        def call_stream(self, request: ModelRequest):
            raise RuntimeError("http_429: quota exceeded")
            yield  # pragma: no cover

    class _Healthy(ModelRouter):
        def call(self, request: ModelRequest) -> ModelResponse:
            return ModelResponse(text="ok", model=request.model)

        def call_stream(self, request: ModelRequest):
            yield ModelStreamEvent(type="text_delta", delta="ok")
            yield ModelStreamEvent(type="done", final=ModelResponse(text="ok", model=request.model))

    _recent_stall_expiry.clear()
    try:
        router = ModelDispatchRouter(fallback=_RateLimited())
        router.register("gemini-4-carbon", _RateLimited())
        router.register("healthy-model", _Healthy())

        list(
            router.call_stream(
                ModelRequest(
                    model="gemini-4-carbon",
                    messages=[Message(role="user", content="hi")],
                )
            )
        )
        assert "gemini-4-carbon" in _recent_stall_expiry
    finally:
        _recent_stall_expiry.clear()


def test_realtime_turn_input_disables_preface_for_flash_model_and_smalltalk() -> None:
    flash_params = TurnParams(
        threadId="t-flash",
        model="echo-custom-model:v1:gemini-google:gemini-3.5-flash-lite",
        input=[{"type": "input_text", "text": "帮我分析一下架构"}],
    )
    flash_intent = _build_intent("帮我分析一下架构", flash_params)
    assert (flash_intent.user_context or {}).get("realtime_public_preface") is False

    smalltalk_params = TurnParams(
        threadId="t-chat",
        model="gemini-4-carbon",
        input=[{"type": "input_text", "text": "你好"}],
    )
    smalltalk_intent = _build_intent("你好", smalltalk_params)
    assert (smalltalk_intent.user_context or {}).get("realtime_public_preface") is False
    assert (smalltalk_intent.user_context or {}).get("simple_conversational_turn") is True

    browser_params = TurnParams(
        threadId="t-browser",
        model="gemini-3.5-flash-lite",
        input=[
            {
                "type": "input_text",
                "text": "@Browser inspect current page",
                "metadata": {"context": {"mode": "chat"}},
            }
        ],
    )
    browser_intent = _build_intent("@Browser inspect current page", browser_params)
    assert (browser_intent.user_context or {}).get("realtime_public_preface") is True


def test_auto_title_runs_nonblocking_in_event_loop_and_prefers_last_model() -> None:
    import asyncio
    import threading

    from runtime.memory.threads.store import ThreadStateStore
    from runtime.protocol import Turn, TurnStatus, UserMessageItem
    from runtime.sensing.gateway._realtime_cerebrum_thread import _snapshot_to_thread_store
    from runtime.sensing.gateway._thread_state_auto_title import build_auto_title_service

    done = threading.Event()
    requested_models: list[str] = []

    class _TitleRouter(ModelRouter):
        def has(self, model_id: str) -> bool:
            return model_id == "gemini-3.5-flash-lite"

        def call(self, request: ModelRequest) -> ModelResponse:
            requested_models.append(request.model)
            done.set()
            return ModelResponse(text="测试标题", model=request.model)

    class _Log:
        def __init__(self, turn: Turn) -> None:
            self._turns = [turn]

        def replay(self) -> list[Any]:
            return self._turns

    async def _run() -> None:
        store = ThreadStateStore()
        service = build_auto_title_service(store, model_router=_TitleRouter())
        assert service is not None
        turn = Turn(
            threadId="th-async-title",
            status=TurnStatus.COMPLETED,
            items=[UserMessageItem(text="帮我解释 TCP 三次握手")],
            params=TurnParams(threadId="th-async-title", model="gemini-3.5-flash-lite"),
        )
        runtime = SimpleNamespace(_thread_store=store)
        _snapshot_to_thread_store(
            runtime,
            "th-async-title",
            _Log(turn),
            None,
            session_titles=service,
        )
        # Returned without blocking; let the background task run now.
        for _ in range(40):
            if done.is_set():
                break
            await asyncio.sleep(0.02)

    asyncio.run(_run())
    assert requested_models == ["gemini-3.5-flash-lite"]


def test_dispatch_router_cools_down_rewritten_and_selection_id_models_and_skips_in_fallback(
    monkeypatch,
    tmp_path,
) -> None:
    import json

    from runtime.platform.models.custom_model_selection import custom_model_selection_id
    from runtime.platform.models.rescue_policy import is_model_stalled, next_custom_model_fallback

    cfg_path = tmp_path / "custom_models.json"
    cfg_path.write_text(
        json.dumps(
            {
                "gemini-google": {
                    "id": "gemini-google",
                    "base_url": "https://generativelanguage.googleapis.com/v1beta",
                    "models": ["gemini-4-carbon", "gemini-4-neon"],
                    "supports_tool_use": True,
                }
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setattr(
        "runtime.platform.process.paths.app_paths",
        lambda: SimpleNamespace(custom_models_path=cfg_path),
    )

    class _QuotaZeroFallback(ModelRouter):
        default_model = "gemini-4-carbon"

        def call(self, request: ModelRequest) -> ModelResponse:
            raise RuntimeError("http_429: limit: 0")

        def call_stream(self, request: ModelRequest):
            raise RuntimeError("http_429: limit: 0")
            yield  # pragma: no cover

    class _HealthyAlt(ModelRouter):
        def call(self, request: ModelRequest) -> ModelResponse:
            return ModelResponse(text="alt", model=request.model)

    _recent_stall_expiry.clear()
    try:
        import contextlib

        shared_bad = _QuotaZeroFallback()
        router = ModelDispatchRouter(fallback=shared_bad)
        neon_id = custom_model_selection_id("gemini-google", "gemini-4-neon")
        router.register(neon_id, shared_bad)
        router.register("gemini-4-carbon", shared_bad)
        router.register("alt-healthy", _HealthyAlt())

        # Unrouted claude-haiku-4-5 rewrites to gemini-4-carbon and cools BOTH down.
        with contextlib.suppress(RuntimeError):
            router.call(
                ModelRequest(
                    model="claude-haiku-4-5",
                    messages=[Message(role="user", content="title")],
                )
            )
        assert is_model_stalled("gemini-4-carbon")

        # Rescue picker skips stalled gemini-4-carbon and picks alt-healthy.
        rescue = router._pick_provider_rescue("claude-haiku-4-5", shared_bad)
        assert rescue is not None and rescue[0] == "alt-healthy"

        # next_custom_model_fallback also excludes concrete selection model (gemini-4-neon).
        assert next_custom_model_fallback(neon_id, {neon_id}) is None
    finally:
        _recent_stall_expiry.clear()


def test_realtime_turn_input_resolves_hashed_selection_id_for_flash_preface_skip(
    monkeypatch,
) -> None:
    from runtime.platform.models.custom_model_selection import custom_model_selection_id

    selection_id = custom_model_selection_id("gemini-google", "gemini-3.5-flash-lite")
    monkeypatch.setattr(
        "runtime.sensing.model_router.custom_model_flags.read_custom_models",
        lambda: {
            "gemini-google": {
                "id": "gemini-google",
                "models": ["gemini-3.5-flash-lite"],
                "supports_thinking": True,
            }
        },
    )
    params = TurnParams(
        threadId="t-hashed-flash",
        model=selection_id,
        input=[{"type": "text", "text": "帮我分析一段代码"}],
    )
    intent = _build_intent("帮我分析一段代码", params)
    assert (intent.user_context or {}).get("realtime_public_preface") is False


def test_stream_direct_llm_fallback_records_token_usage_for_engine_summary(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from runtime.memory.journal.journal_context import journal_context
    from runtime.sensing.gateway.account_usage_router import _aggregate_engine_buckets
    from runtime.sensing.gateway.openai_gateway.stream_handler import _stream_direct_llm_fallback

    monkeypatch.setattr(
        "runtime.sensing.gateway.openai_gateway.stream_handler._resolve_custom_model_router",
        lambda requested, router: (router, requested),
    )

    class _FakeJournal:
        def __init__(self) -> None:
            self.token_events: list[Any] = []
            self.budget_events: list[Any] = []

        def write_budget(self, *args: Any, **kwargs: Any) -> None:
            self.budget_events.append((args, kwargs))

        def write_token_usage(self, **kwargs: Any) -> None:
            self.token_events.append(
                SimpleNamespace(
                    ts=None,
                    conversation_id="t-direct-usage",
                    **kwargs,
                )
            )

        def read_by_type(self, event_type: str, **_kwargs: Any):
            return list(self.token_events) if event_type == "token_usage" else []

    class _DirectRouter:
        def call_stream(self, req: Any):  # noqa: ARG002
            yield ModelStreamEvent(type="text_delta", delta="TCP 是传输控制协议。")
            yield ModelStreamEvent(
                type="done",
                final=ModelResponse(
                    text="TCP 是传输控制协议。",
                    model="gemini-3.5-flash-lite",
                    input_tokens=42,
                    output_tokens=15,
                    cost=CostEntry(tokens_in=42, tokens_out=15, usd=0.0001),
                ),
            )

    journal = _FakeJournal()
    stack = SimpleNamespace(
        planner=SimpleNamespace(router=_DirectRouter(), planner_model="gemini-3.5-flash-lite"),
        journal=journal,
    )
    intent = ParsedIntent(
        raw="解释 TCP",
        intent_type="chitchat",
        normalized_goal="解释 TCP",
        user_context={"mode": "chat"},
    )
    with journal_context(conversation_id="t-direct-usage"):
        frames = list(
            _stream_direct_llm_fallback(
                stack,
                intent,
                agent=None,
                model="gemini-3.5-flash-lite",
            )
        )

    assert any(kind == "text" for kind, _payload, _final in frames)
    buckets = _aggregate_engine_buckets(
        journal,
        engine="echo",
        thread_id="t-direct-usage",
        scope=None,
    )
    assert buckets["thread"]["requests"] == 1
    assert buckets["thread"]["input_tokens"] == 42
    assert buckets["thread"]["output_tokens"] == 15


def test_optional_todo_guidance_skips_short_tasks_while_required_keeps_contract() -> None:
    from runtime.core.cerebrum.todo_protocol import render_todo_protocol_guidance

    optional_code = render_todo_protocol_guidance(required=False, mode="code")
    required_team = render_todo_protocol_guidance(required=True, mode="team")

    assert "Skip `todo_write`" in optional_code
    assert "TASK CHECKLIST PROTOCOL REQUIRED for team mode" in required_team
    assert "after tool work" in required_team


def test_code_mode_tool_spec_diet_omits_research_visual_swarm_and_caps_budget() -> None:
    from runtime.execution.tool_spec_builder import build_anthropic_tool_specs

    registry = SkillRegistry()
    names = [
        "read_file",
        "write_text_file",
        "edit_file",
        "exec_shell",
        "grep_text",
        "list_cwd",
        "todo_write",
        "ask_user_question",
        "search_capabilities",
        "find_capability",
        "query_capability",
        "use_capability",
        "execute_skill",
        "deep-research",
        "deep-research-swarm",
        "report-writing",
        "docx",
        "show_visual",
        "visual_guidelines",
        "visual_status",
        "swarm",
        "bb_keys",
        "bb_read",
        "bb_write",
        "call_agent",
        "call_agent_parallel",
        "collaboration",
    ]
    for idx in range(35):
        names.append(f"extra_skill_{idx}")
    for name in names:
        registry.register(
            Skill(
                name=name,
                description=("Verbose description " * 20) + f"for {name}.",
                handler=lambda **_kwargs: {"ok": True},
                trusted_source="builtin://test",
            ),
            verify_tests=False,
        )

    specs = build_anthropic_tool_specs(
        registry,
        goal="在当前目录创建 calc.py 并用 python 运行打印结果",
        user_context={"mode": "code", "workspace_path": "/tmp/ws"},
    )
    selected = {spec.name for spec in specs}
    assert len(specs) <= 30
    assert "deep-research" not in selected
    assert "show_visual" not in selected
    assert "swarm" not in selected
    assert "bb_write" not in selected
    assert all(len(spec.description) <= 261 for spec in specs)


def test_reflection_fast_path_propagates_journal_scope_for_usage_summary(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import asyncio

    from runtime.memory.journal.journal_context import current_owner_actor_id, current_tenant_id
    from runtime.protocol import Turn
    from runtime.sensing.gateway._realtime_agent_stream_reflection import (
        _drive_reflection_fast_path,
    )

    monkeypatch.setattr(
        "runtime.sensing.gateway.openai_gateway.stream_handler._resolve_custom_model_router",
        lambda requested, router: (router, requested),
    )

    seen_scope: dict[str, str | None] = {}

    class _RecordingRouter:
        def call_stream(self, req: Any):  # noqa: ARG002
            seen_scope["tenant_id"] = current_tenant_id()
            seen_scope["owner_actor_id"] = current_owner_actor_id()
            yield ModelStreamEvent(type="text_delta", delta="短答结果")
            yield ModelStreamEvent(
                type="done",
                final=ModelResponse(
                    text="短答结果",
                    model="gemini-3.5-flash-lite",
                    input_tokens=10,
                    output_tokens=4,
                    cost=CostEntry(),
                ),
            )

    class _Emitter:
        actor_id = "local:deep-test-runner"
        tenant_id = "tenant-test"

        async def notify(self, *_args: Any, **_kwargs: Any) -> None:
            return None

        def is_turn_interrupted(self, _turn_id: str) -> bool:
            return False

    class _Log:
        def append_item_delta(self, *_args: Any, **_kwargs: Any) -> None:
            return None

        def item_started(self, *_args: Any, **_kwargs: Any):
            return SimpleNamespace(event_id="ev-start")

        def item_completed(self, *_args: Any, **_kwargs: Any):
            return SimpleNamespace(event_id="ev-done")

        def turn_updated(self, *_args: Any, **_kwargs: Any) -> None:
            return None

    async def _run() -> None:
        turn = Turn(
            threadId="t-ref-scope",
            params=TurnParams(threadId="t-ref-scope", model="gemini-3.5-flash-lite"),
        )
        runtime = SimpleNamespace(
            _reflex_router=None,
            _stack=SimpleNamespace(
                planner=SimpleNamespace(
                    router=_RecordingRouter(), planner_model="gemini-3.5-flash-lite"
                ),
                journal=None,
            ),
            _record_react_trace_event=lambda *_a, **_k: None,
            _make_bridge_state=lambda thread_id, agent=None: SimpleNamespace(  # noqa: ARG005
                thread_id=thread_id,
                items={},
                agent=agent,
                seen_delta=False,
                pending_reasoning=[],
                tool_items={},
                approval_items={},
                last_text="",
                terminated=False,
                append_agent_message=lambda *_a, **_k: asyncio.sleep(0),
            ),
            _emit_agent_message=lambda *_a, **_k: asyncio.sleep(0),
            _emit_item_started=lambda *_a, **_k: asyncio.sleep(0),
            _emit_item_completed=lambda *_a, **_k: asyncio.sleep(0),
        )
        intent = ParsedIntent(
            raw="解释 TCP",
            intent_type="chitchat",
            normalized_goal="解释 TCP",
            user_context={"mode": "chat"},
        )
        await _drive_reflection_fast_path(
            runtime,
            turn,
            _Log(),
            _Emitter(),
            intent,
            None,
            model="gemini-3.5-flash-lite",
        )

    asyncio.run(_run())
    assert seen_scope == {
        "tenant_id": "tenant-test",
        "owner_actor_id": "local:deep-test-runner",
    }


def test_format_skill_catalog_slims_pure_code_mode_and_restores_on_extended_intent() -> None:
    from runtime.core.cerebrum._loop_context_helpers import _format_skill_catalog

    core = [
        "read_file",
        "write_text_file",
        "exec_shell",
        "search_skills",
        "query_skill",
        "git_status",
    ]
    non_code = ["show_visual", "web_search", "bb_write"]
    extras = [f"extra_skill_{idx}" for idx in range(45)]
    all_names = [*core, *non_code, *extras]
    skills = {
        name: SimpleNamespace(name=name, summary=f"summary for {name}", description=f"desc {name}")
        for name in all_names
    }

    class _FakeRegistry:
        coordination = None

        def all_names(self) -> list[str]:
            return list(all_names)

        def is_enabled(self, _name: str) -> bool:
            return True

        def get(self, name: str):
            return skills.get(name)

    registry = _FakeRegistry()
    slim = _format_skill_catalog(
        registry,
        max_skills=100,
        user_context={"mode": "code"},
        goal="在当前目录写一个 calc.py 实现 fib(n)",
    )
    slim_entries = [ln for ln in slim.splitlines() if ln.startswith("  - ")]
    assert len(slim_entries) <= 36
    for keep_name in core:
        assert f"  - {keep_name}:" in slim
    for drop_name in non_code:
        assert f"  - {drop_name}:" not in slim

    extended = _format_skill_catalog(
        registry,
        max_skills=100,
        user_context={"mode": "code"},
        goal="打开浏览器查看可视化图表并 web search 资料",
    )
    extended_entries = [ln for ln in extended.splitlines() if ln.startswith("  - ")]
    assert len(extended_entries) == len(all_names)
    for drop_name in non_code:
        assert f"  - {drop_name}:" in extended


def test_written_python_script_execution_counts_as_verification_unless_inline_or_red() -> None:
    from runtime.core.cerebrum.loop_parsing import (
        _has_code_verification,
        _has_language_specific_verification,
    )
    from runtime.core.cerebrum.loop_types import ReActStep

    ok_steps = [
        ReActStep(
            iteration=1,
            action='write_text_file({"path": "calc.py", "content": "def fib(n): return n\\nif __name__ == \'__main__\': print(55)\\n"})',
            observation="ok",
        ),
        ReActStep(
            iteration=2,
            action='exec_shell({"command": "python calc.py"})',
            observation="55",
        ),
    ]
    assert _has_code_verification(ok_steps) is True
    assert _has_language_specific_verification(ok_steps, language="python") is True

    inline_steps = [
        ReActStep(
            iteration=1,
            action='write_text_file({"path": "calc.py", "content": "def fib(n): return n\\n"})',
            observation="ok",
        ),
        ReActStep(
            iteration=2,
            action='exec_shell({"command": "python -c \\"print(\'ok\')\\""})',
            observation="ok",
        ),
    ]
    assert _has_code_verification(inline_steps) is False
    assert _has_language_specific_verification(inline_steps, language="python") is False

    traceback_steps = [
        ReActStep(
            iteration=1,
            action='write_text_file({"path": "calc.py", "content": "def fib(n): return n\\n"})',
            observation="ok",
        ),
        ReActStep(
            iteration=2,
            action='exec_shell({"command": "python calc.py"})',
            observation="Traceback (most recent call last):\nNameError: name 'x' is not defined",
        ),
    ]
    assert _has_code_verification(traceback_steps) is False
    assert _has_language_specific_verification(traceback_steps, language="python") is False


def test_new_python_code_without_test_guard_exempts_executed_standalone_script_only() -> None:
    from runtime.core.cerebrum.loop_guards import _new_python_code_without_test_guard
    from runtime.core.cerebrum.loop_types import ReActStep

    standalone_executed = [
        ReActStep(
            iteration=1,
            action='write_text_file({"path": "calc.py", "content": "def fib(n):\\n    return n\\n\\nif __name__ == \\"__main__\\":\\n    print(fib(10))\\n"})',
            observation="ok",
        ),
        ReActStep(
            iteration=2,
            action='exec_shell({"command": "python calc.py"})',
            observation="55",
        ),
    ]
    assert _new_python_code_without_test_guard(standalone_executed, "55", is_code_mode=True) is None

    standalone_unexecuted = [standalone_executed[0]]
    assert (
        _new_python_code_without_test_guard(standalone_unexecuted, "done", is_code_mode=True)
        is not None
    )

    package_executed = [
        ReActStep(
            iteration=1,
            action='write_text_file({"path": "runtime/foo.py", "content": "def fib(n):\\n    return n\\n\\nif __name__ == \\"__main__\\":\\n    print(fib(10))\\n"})',
            observation="ok",
        ),
        ReActStep(
            iteration=2,
            action='exec_shell({"command": "python runtime/foo.py"})',
            observation="55",
        ),
    ]
    assert (
        _new_python_code_without_test_guard(package_executed, "55", is_code_mode=True) is not None
    )
