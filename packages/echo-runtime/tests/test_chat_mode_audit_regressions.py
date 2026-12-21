"""Regression tests for Chat / Flash / Direct-Text conversation mode audit fixes."""

from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace

import pytest

from runtime.platform.models import ParsedIntent
from runtime.platform.models.llm import ModelResponse, ModelStreamEvent, ToolCall
from runtime.protocol.items import TurnParams
from runtime.sensing.gateway._realtime_agent_stream_helpers import (
    _should_use_direct_text_path,
)
from runtime.sensing.gateway._realtime_turn_dispatch import (
    _select_and_bind_turn_driver,
)
from runtime.sensing.gateway.openai_gateway.context_manager import (
    _build_messages_for_llm,
)
from runtime.sensing.gateway.openai_gateway.stream_handler import (
    _direct_llm_fallback_with_usage,
    _stream_direct_llm_fallback,
)
from runtime.sensing.gateway.realtime_turn_input import (
    _build_intent,
    _should_default_planning_mode,
    _should_default_topology,
)
from runtime.sensing.gateway.turn_session import (
    CONVERSATION_MODES,
    build_turn_metadata,
    is_conversation_mode,
)


@pytest.fixture(autouse=True)
def _no_provider_requests(monkeypatch):
    """All conversations here use local responses, even with a populated model catalog."""

    def reject(*args, **kwargs):
        pytest.fail("A mock conversation attempted an external provider request")

    monkeypatch.setattr("httpx.HTTPTransport.handle_request", reject)


def _make_stream_stack(deltas: list[str], final_text: str):
    class _Router:
        def call_stream(self, _req):
            for delta in deltas:
                yield ModelStreamEvent(type="text_delta", delta=delta)
            yield ModelStreamEvent(
                type="done",
                final=ModelResponse(
                    text=final_text,
                    input_tokens=4,
                    output_tokens=10,
                ),
            )

    return SimpleNamespace(
        planner=SimpleNamespace(router=_Router(), planner_model="mock-chat"),
        journal=None,
    )


_LOOKUP = (
    "Do not use tools. What is the value of balance? Reply with only the number. No explanation.\n"
    '{"id":99,"balance":384,"returned":7}'
)


def _lookup_intent(prompt=_LOOKUP):
    params = TurnParams.model_validate(
        {
            "threadId": "th-lookup",
            "input": [{"type": "text", "text": prompt, "metadata": {"context": {"mode": "react"}}}],
        }
    )
    assert _should_use_direct_text_path(prompt, params)
    return _build_intent(
        prompt, params, conversation_messages=[{"role": "user", "content": prompt}]
    )


def _lookup_stack(events, sync_reply=None):
    calls = []

    class Router:
        def call_stream(self, req):
            calls.append(("stream", req))
            for event in events:
                if isinstance(event, Exception):
                    raise event
                yield event

        def call(self, req):
            calls.append(("sync", req))
            assert sync_reply is not None, "unexpected synchronous retry"
            return sync_reply

    stack = SimpleNamespace(
        planner=SimpleNamespace(router=Router(), planner_model="mock-chat"), journal=None
    )
    return stack, calls


@pytest.mark.parametrize("model", [None, "", "auto", "echo-ai", "mock-chat"])
def test_default_mock_router_is_not_replaced_by_a_configured_tier(monkeypatch, model):
    from runtime.sensing.gateway.openai_gateway import stream_handler

    def reject(*args, **kwargs):
        pytest.fail("The mock planner must not consult a provider or smart routing")

    monkeypatch.setattr("runtime.core.cerebrum.turn_complexity.select_model_for_complexity", reject)
    monkeypatch.setattr(stream_handler, "_resolve_custom_model_router", reject)
    reply = ModelResponse(text="99")
    stack, calls = _lookup_stack([ModelStreamEvent(type="done", final=reply)], reply)
    intent = _lookup_intent()
    assert _direct_llm_fallback_with_usage(stack, intent, None, model=model)[0] == "384"
    assert list(_stream_direct_llm_fallback(stack, intent, None, model=model))[-1][2] == "384"
    assert [(kind, req.model) for kind, req in calls] == [
        ("sync", "mock-chat"),
        ("stream", "mock-chat"),
    ]


def test_direct_router_preserves_real_auto_and_explicit_selection(monkeypatch):
    from runtime.sensing.gateway.openai_gateway import stream_handler

    monkeypatch.setattr(
        "runtime.core.cerebrum.turn_complexity.select_model_for_complexity",
        lambda *a, **kw: ("tier-model", "configured"),
    )
    local = _make_stream_stack([], "unused")
    remote, calls = _lookup_stack([ModelStreamEvent(type="done", final=ModelResponse(text="384"))])
    monkeypatch.setattr(
        stream_handler,
        "_resolve_custom_model_router",
        lambda name, router: (remote.planner.router, name),
    )
    list(_stream_direct_llm_fallback(local, _lookup_intent(), None, model="explicit-model"))
    local.planner.planner_model = "production-model"
    list(_stream_direct_llm_fallback(local, _lookup_intent(), None, model="auto"))
    assert [req.model for _, req in calls] == ["explicit-model", "tier-model"]


def test_lookup_reaches_realtime_reflection_and_checks_before_first_public_delta():
    from runtime.safety.approval.cancellation import CancellationSource
    from runtime.sensing.gateway._realtime_agent_stream_reflection import _run_reflection_producer

    stack, calls = _lookup_stack(
        [
            ModelStreamEvent(type="thinking_delta", delta="thinking"),
            ModelStreamEvent(type="text_delta", delta="Final Answer: 9"),
            ModelStreamEvent(type="text_delta", delta="9"),
            ModelStreamEvent(
                type="done",
                final=ModelResponse(text="Final Answer: 99", input_tokens=21, output_tokens=3),
            ),
        ]
    )
    received = []
    _run_reflection_producer(
        SimpleNamespace(_stack=stack),
        SimpleNamespace(id="turn", thread_id="th-lookup"),
        SimpleNamespace(),
        _lookup_intent(),
        None,
        model="mock-chat",
        cancel_source=CancellationSource(),
        safe_put=lambda event, **kw: received.append(event),
    )
    assert [kind for kind, _ in calls] == ["stream"]
    last = calls[0][1].messages[-1]
    assert last.role == "user" and last.content.startswith(_LOOKUP)
    assert '{"balance":384}' in last.content[len(_LOOKUP) :]
    assert received[:2] == [
        {"type": "thinking_delta", "delta": "thinking"},
        {"type": "text_delta", "delta": "384"},
    ]
    assert received[2]["type"] == "throughput"
    assert json.loads(received[2]["usage"]) == {"input_tokens": 21, "output_tokens": 3}
    assert received[3:] == [None]


@pytest.mark.parametrize("source", ["sync", "empty", "connection"])
def test_lookup_sync_and_stream_fallback_verify_the_real_response_and_usage(source):
    events = [ModelStreamEvent(type="done", final=ModelResponse(text=""))]
    if source == "connection":
        events = [ModelStreamEvent(type="text_delta", delta="9"), ConnectionError()]
    stack, calls = _lookup_stack(events, ModelResponse(text="99", input_tokens=10, output_tokens=1))
    intent = _lookup_intent()
    if source == "sync":
        reply, usage = _direct_llm_fallback_with_usage(stack, intent, None)
        assert reply == "384"
        assert [k for k, _ in calls] == ["sync"]
    else:
        output = list(_stream_direct_llm_fallback(stack, intent, None))
        assert [k for k, _ in calls] == ["stream", "sync"]
        assert output[:-1] == [("text", "384", None)]
        assert output[-1][0] == "done" and output[-1][2] == "384"
        usage = json.loads(output[-1][1])
    assert usage == {"input_tokens": 10, "output_tokens": 1}
    assert all(req.messages[-1].content.startswith(_LOOKUP) for _, req in calls)
    assert intent.user_context["conversation_messages"][-1]["content"] == _LOOKUP


@pytest.mark.parametrize(
    "terminal",
    [
        None,
        ModelStreamEvent(type="done"),
        ModelStreamEvent(type="done", final=ModelResponse(text="9", finish_reason="length")),
        ModelStreamEvent(
            type="done", final=ModelResponse(text="9", finish_reason="content_filter")
        ),
        ModelStreamEvent(
            type="done",
            final=ModelResponse(text="9", tool_calls=[ToolCall(id="1", name="inspect")]),
        ),
    ],
)
def test_lookup_incomplete_number_is_neither_published_nor_retried(terminal):
    events = [ModelStreamEvent(type="text_delta", delta="9")]
    if terminal is not None:
        events.append(terminal)
    stack, calls = _lookup_stack(events)
    output = list(_stream_direct_llm_fallback(stack, _lookup_intent(), None))
    assert all(kind == "done" and not text for kind, _, text in output)
    assert [kind for kind, _ in calls] == ["stream"]


def test_lookup_cancelled_before_done_never_publishes_buffered_text():
    from runtime.safety.approval.cancellation import OperationCancelled

    stack, calls = _lookup_stack(
        [ModelStreamEvent(type="text_delta", delta="9"), OperationCancelled()]
    )
    with pytest.raises(OperationCancelled):
        next(_stream_direct_llm_fallback(stack, _lookup_intent(), None))
    assert [kind for kind, _ in calls] == ["stream"]


def test_lookup_chinese_preserves_numeric_scale_in_visible_and_terminal_events():
    prompt = '不要使用工具。请给出余额的值。只回复数字。\n{"编号":99,"余额":-32.50}'
    output = list(
        _stream_direct_llm_fallback(
            _make_stream_stack(["9", "9"], "99"), _lookup_intent(prompt), None
        )
    )
    assert output[:-1] == [("text", "-32.50", None)]
    assert output[-1][0] == "done" and output[-1][2] == "-32.50"


def test_lookup_preserves_refusal_and_suppresses_inline_thinking():
    refusal = "I cannot give you the number 99."
    text = "<thinking>private</thinking>" + refusal
    response = ModelResponse(text=text)
    stack, calls = _lookup_stack(
        [
            ModelStreamEvent(type="text_delta", delta="9"),
            ModelStreamEvent(type="done", final=response),
        ],
        response,
    )
    intent = _lookup_intent()
    output = list(_stream_direct_llm_fallback(stack, intent, None))
    assert output[:-1] == [("text", refusal, None)]
    assert output[-1][2] == refusal
    assert _direct_llm_fallback_with_usage(stack, intent, None)[0] == refusal
    assert [kind for kind, _ in calls] == ["stream", "sync"]


@pytest.mark.parametrize(
    "wrapped",
    [
        "<thinking>private</thinking>99",
        "<details><summary>思考过程</summary>private 99",
    ],
)
def test_lookup_cleaning_cannot_reveal_an_unverified_number_or_promote_it(wrapped):
    response = ModelResponse(text=wrapped, output_tokens=2)
    stack, calls = _lookup_stack(
        [
            ModelStreamEvent(type="text_delta", delta=response.text),
            ModelStreamEvent(type="done", final=response),
        ],
        response,
    )
    intent = _lookup_intent()
    output = list(_stream_direct_llm_fallback(stack, intent, None))
    assert len(output) == 1 and output[0][0] == "done" and output[0][2] == ""
    assert json.loads(output[0][1])["output_tokens"] == 2
    reply, usage = _direct_llm_fallback_with_usage(stack, intent, None)
    assert reply == "" and usage["output_tokens"] == 2
    assert [kind for kind, _ in calls] == ["stream", "sync"]


@pytest.mark.parametrize(
    "context",
    [
        {"attachments": [{"data_url": "data:image/png;base64,YQ=="}]},
        {"conversation_messages": [{"role": "user", "content": "Different latest question"}]},
        {"session_reference_context": "another source"},
    ],
)
def test_lookup_does_not_interfere_with_other_sources(context):
    intent = _lookup_intent()
    intent.user_context.update(context)
    output = list(_stream_direct_llm_fallback(_make_stream_stack(["9", "9"], "99"), intent, None))
    assert [text for kind, text, _ in output if kind == "text"] == ["9", "9"]
    assert output[-1][2] == "99"


def test_stream_direct_llm_preserves_chunk_spaces_and_markdown_newlines() -> None:
    deltas = ["Hello", " world", "!\n", "\n- item 1", "\n- item 2"]
    stack = _make_stream_stack(deltas, "".join(deltas))
    intent = ParsedIntent(
        raw="/raw hi",
        intent_type="task",
        normalized_goal="/raw hi",
        user_context={"conversation_messages": [{"role": "user", "content": "/raw hi"}]},
    )

    chunks = [
        delta
        for kind, delta, _ in _stream_direct_llm_fallback(
            stack,
            intent,
            agent=None,
            model="mock-chat",
        )
        if kind == "text"
    ]
    assert "".join(chunks) == "Hello world!\n\n- item 1\n- item 2"


def test_stream_direct_llm_strips_split_thinking_and_preserves_normal_html() -> None:
    deltas = [
        "<think",
        "ing>secret plan</think",
        "ing>\n\n<read_onl",
        "y>\n</read_only>\n<detai",
        "ls><summary>思考过程</summary>hidden</details>Visible: 1 < 2 ",
        "<details><summary>Notes</summary>ok</details>",
    ]
    stack = _make_stream_stack(deltas, "".join(deltas))
    intent = ParsedIntent(
        raw="/raw hi",
        intent_type="task",
        normalized_goal="/raw hi",
        user_context={"conversation_messages": [{"role": "user", "content": "/raw hi"}]},
    )

    chunks = [
        delta
        for kind, delta, _ in _stream_direct_llm_fallback(
            stack,
            intent,
            agent=None,
            model="mock-chat",
        )
        if kind == "text"
    ]
    assert "".join(chunks) == "Visible: 1 < 2 <details><summary>Notes</summary>ok</details>"


def test_stream_direct_llm_applies_identity_filter_across_split_deltas() -> None:
    deltas = ["我是", " Claude", "，由", " Anthropic ", "开发。"]
    stack = _make_stream_stack(deltas, "".join(deltas))
    intent = ParsedIntent(
        raw="你是谁？",
        intent_type="task",
        normalized_goal="你是谁？",
        user_context={"conversation_messages": [{"role": "user", "content": "你是谁？"}]},
    )

    chunks = [
        delta
        for kind, delta, _ in _stream_direct_llm_fallback(
            stack,
            intent,
            agent=None,
            model="mock-chat",
        )
        if kind == "text"
    ]
    joined = "".join(chunks)
    assert "Claude" not in joined
    assert "Anthropic" not in joined
    assert "Echo" in joined


def test_direct_text_path_rejects_turns_with_attachments_and_accepts_conversation_modes() -> None:
    for mode in CONVERSATION_MODES:
        params_plain = TurnParams.model_validate(
            {
                "threadId": f"th-{mode}",
                "input": [
                    {
                        "type": "text",
                        "text": "请解释一下这个架构取舍",
                        "metadata": {"context": {"mode": mode}},
                    }
                ],
            }
        )
        assert _should_use_direct_text_path("请解释一下这个架构取舍", params_plain) is True

        params_img = TurnParams.model_validate(
            {
                "threadId": f"th-{mode}-img",
                "input": [
                    {
                        "type": "text",
                        "text": "这是什么？",
                        "attachments": [
                            {
                                "filename": "a.png",
                                "mime_type": "image/png",
                                "data_url": "data:image/png;base64,AAAA",
                            }
                        ],
                        "metadata": {"context": {"mode": mode}},
                    }
                ],
            }
        )
        assert _should_use_direct_text_path("这是什么？", params_img) is False

    params_doc = TurnParams.model_validate(
        {
            "threadId": "th-doc",
            "input": [
                {
                    "type": "text",
                    "text": "帮我总结",
                    "attachments": [
                        {
                            "filename": "notes.md",
                            "mime_type": "text/markdown",
                            "extracted_text": "# Notes\ncontent",
                        }
                    ],
                    "metadata": {"context": {"mode": "chat"}},
                }
            ],
        }
    )
    assert _should_use_direct_text_path("帮我总结", params_doc) is False


def test_build_messages_for_llm_preserves_multimodal_history_attachments_and_context() -> None:
    intent = ParsedIntent(
        raw="它是什么颜色？",
        intent_type="task",
        normalized_goal="它是什么颜色？",
        user_context={
            "conversation_messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": "看这张图"},
                        {
                            "type": "image_url",
                            "image_url": {"url": "data:image/png;base64,AAA"},
                        },
                    ],
                },
                {"role": "assistant", "content": "这是一只猫"},
                {"role": "user", "content": "它是什么颜色？"},
            ],
            "attachments": [
                {
                    "filename": "cat2.png",
                    "mime_type": "image/png",
                    "data_url": "data:image/png;base64,BBB",
                }
            ],
            "personal_instructions": "请始终用粤语回复",
            "session_reference_context": "Referenced session: auth bug",
        },
    )

    messages = _build_messages_for_llm(intent, agent=None)
    system_text = "\n".join(str(m.content) for m in messages if m.role == "system")
    assert "请始终用粤语回复" in system_text
    assert "Referenced session: auth bug" in system_text

    user_messages = [m for m in messages if m.role == "user"]
    assert len(user_messages) == 2
    assert isinstance(user_messages[0].content, list)
    assert user_messages[0].content[0]["text"] == "看这张图"
    assert isinstance(user_messages[1].content, list)
    assert any(
        b.get("type") == "image_url" and b["image_url"]["url"] == "data:image/png;base64,BBB"
        for b in user_messages[1].content
    )


def test_build_intent_does_not_mutate_conversation_mode_to_code_on_audit_change() -> None:
    for mode in CONVERSATION_MODES:
        params = TurnParams.model_validate(
            {
                "threadId": f"th-audit-{mode}",
                "input": [
                    {
                        "type": "text",
                        "text": "帮我修复一下这个审计方案的思路",
                        "metadata": {"context": {"mode": mode}},
                    }
                ],
            }
        )
        intent = _build_intent("帮我修复一下这个审计方案的思路", params)
        assert intent.user_context["mode"] == mode
        assert "agent_mode" not in intent.user_context


def test_turn_metadata_blocks_all_stale_fields_for_explicit_conversation_modes() -> None:
    class _Store:
        def get(self, _thread_id: str) -> dict[str, object]:
            return {
                "metadata": {
                    "mode": "code",
                    "capability_mode": "code",
                    "code_mode": "solo",
                    "agent_mode": "develop",
                    "interaction_mode": "coding",
                    "tool_surface": "browser",
                    "browser_surface": "chrome",
                    "browser_operation_mode": True,
                    "chrome_operation_mode": True,
                    "sandbox_mode": "full",
                    "project_signals": {"recommended_mode": "develop"},
                    "subagent_enabled": True,
                    "is_plan_mode": True,
                }
            }

    for body in (
        {"config": {"metadata": {"mode": "chat"}}, "context": {}},
        {"context": {"mode": " Chat "}},
        {"context": {"mode": "FLASH"}},
        {"context": {"mode": "discuss"}},
    ):
        meta = build_turn_metadata(thread_id="th-1", body=body, store=_Store())
        assert is_conversation_mode(meta["mode"])
        for leaked_key in (
            "capability_mode",
            "code_mode",
            "agent_mode",
            "interaction_mode",
            "tool_surface",
            "browser_surface",
            "browser_operation_mode",
            "chrome_operation_mode",
            "sandbox_mode",
            "project_signals",
            "subagent_enabled",
            "is_plan_mode",
        ):
            assert leaked_key not in meta, f"{leaked_key} leaked for {body}"


def test_conversation_mode_aliases_skip_planning_topology_and_clear_residual_topology() -> None:
    for mode in CONVERSATION_MODES:
        params = TurnParams.model_validate(
            {
                "threadId": f"th-route-{mode}",
                "topologyId": "research_swarm_v1",
                "input": [
                    {
                        "type": "text",
                        "text": "完整深度审计并重构这个项目",
                        "metadata": {
                            "context": {
                                "mode": mode,
                                "enable_auto_topology": True,
                            }
                        },
                    }
                ],
            }
        )
        assert _should_default_planning_mode("完整深度审计并重构这个项目", params) is False
        assert _should_default_topology("完整深度审计并重构这个项目", params) is None

    # Verify _select_and_bind_turn_driver clears residual topology_id for flash/discuss
    captured_topology: list[str | None] = []

    async def _fake_select_turn_route(**kwargs):
        captured_topology.append(kwargs["topology_id"])
        return True, SimpleNamespace(engine="echo", driver="reflection_fast_path")

    async def _fake_emit_turn_hints(**_kwargs):
        return None

    def _fake_bind_turn_execution(*_args, **kwargs):
        return SimpleNamespace(route=SimpleNamespace(driver=kwargs.get("topology_id")))

    from runtime.sensing.gateway import realtime_turn_lifecycle as lifecycle

    orig_select = lifecycle._select_turn_route
    orig_hints = lifecycle._emit_turn_hints
    orig_bind = lifecycle.bind_turn_execution
    lifecycle._select_turn_route = _fake_select_turn_route
    lifecycle._emit_turn_hints = _fake_emit_turn_hints
    lifecycle.bind_turn_execution = _fake_bind_turn_execution
    try:
        validated = TurnParams.model_validate(
            {
                "threadId": "th-flash-topo",
                "topologyId": "research_swarm_v1",
                "input": [
                    {
                        "type": "text",
                        "text": "你好",
                        "metadata": {"context": {"mode": "flash"}},
                    }
                ],
            }
        )
        ctx = SimpleNamespace(
            validated=validated,
            intent=SimpleNamespace(user_context={"mode": "flash"}, model_copy=lambda **kw: None),
            text="你好",
            explicit_project_command=False,
            agent=None,
            runtime=object(),
            conversation_messages=[],
            thread_id="th-flash-topo",
            turn=SimpleNamespace(params=validated),
            log=None,
            emitter=None,
            provider=None,
            requested_model_before_routing="auto",
        )
        asyncio.run(_select_and_bind_turn_driver(ctx))
        assert captured_topology == [None]
        assert ctx.topology_id is None
    finally:
        lifecycle._select_turn_route = orig_select
        lifecycle._emit_turn_hints = orig_hints
        lifecycle.bind_turn_execution = orig_bind
