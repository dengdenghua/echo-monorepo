"""Regression tests for backend TTFT and streaming optimizations."""

from __future__ import annotations

import json
from types import SimpleNamespace
from unittest.mock import MagicMock

import httpx
import pytest

from runtime.platform.models import ParsedIntent
from runtime.platform.models.llm import (
    Message,
    ModelRequest,
    ModelResponse,
    ModelStreamEvent,
    ToolCall,
)
from runtime.sensing.gateway import _tool_bridge_loop_prompt
from runtime.sensing.gateway._realtime_detached_turn import _DetachedTurnEmitter
from runtime.sensing.gateway._tool_bridge_protocol import _NATIVE_TEXT_STREAM_TAIL_MARGIN
from runtime.sensing.gateway.openai_gateway import context_manager, request_parser
from runtime.sensing.gateway.openai_gateway.streaming_text_filter import (
    _StreamingPublicTextFilter,
)
from runtime.sensing.gateway.tool_bridge import stream_agentic_fallback
from runtime.sensing.model_router import _http_pool
from runtime.sensing.model_router.gemini_router import GeminiModelRouter
from runtime.sensing.model_router.ollama_router import OllamaModelRouter
from runtime.sensing.model_router.openai_compat_stream import iter_openai_sse
from runtime.sensing.model_router.openai_router import OpenAIModelRouter
from tests.test_tool_bridge_scope import _agent, _stack


def test_pooled_httpx_client_reuses_real_client_and_respects_monkeypatch(monkeypatch) -> None:
    _http_pool.close_pooled_httpx_clients()
    c1, close1 = _http_pool.get_pooled_httpx_client(httpx, timeout=15.0)
    c2, close2 = _http_pool.get_pooled_httpx_client(httpx, timeout=15.0)
    assert c1 is c2
    assert close1 is False and close2 is False
    _http_pool.close_pooled_httpx_clients()

    class FakeClient:
        def __init__(self, *, timeout=None) -> None:
            self.timeout = timeout

    fake_httpx = SimpleNamespace(Client=FakeClient)
    fc1, fclose1 = _http_pool.get_pooled_httpx_client(fake_httpx, timeout=10.0)
    fc2, fclose2 = _http_pool.get_pooled_httpx_client(fake_httpx, timeout=10.0)
    assert fc1 is not fc2
    assert fclose1 is True and fclose2 is True


def test_gemini_router_true_sse_streaming() -> None:
    sse_lines = [
        'data: {"candidates":[{"content":{"parts":[{"text":"思考...","thought":true}]}}]}',
        'data: {"candidates":[{"content":{"parts":[{"text":"你好"}]}}]}',
        'data: {"candidates":[{"content":{"parts":[{"text":"世界"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":2}}',
    ]

    class _StreamResp:
        status_code = 200

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def iter_lines(self):
            return iter(sse_lines)

    class _FakeClient:
        def stream(self, method, url, **_kw):
            assert method == "POST"
            assert "streamGenerateContent" in url
            return _StreamResp()

    router = GeminiModelRouter(api_key="k", default_model="gemini-2.5-flash", client=_FakeClient())
    events = list(
        router.call_stream(
            ModelRequest(model="gemini-2.5-flash", messages=[Message(role="user", content="hi")])
        )
    )
    assert [e.type for e in events] == ["thinking_delta", "text_delta", "text_delta", "done"]
    assert events[-1].final is not None
    assert events[-1].final.text == "你好世界"
    assert events[-1].final.thinking == "思考..."


def test_ollama_router_true_sse_streaming() -> None:
    sse_lines = [
        'data: {"choices":[{"delta":{"content":"hello "},"finish_reason":null}]}',
        'data: {"choices":[{"delta":{"content":"ollama"},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2}}',
        "data: [DONE]",
    ]

    class _StreamResp:
        status_code = 200

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def iter_lines(self):
            return iter(sse_lines)

    class _FakeClient:
        def stream(self, method, url, **_kw):
            assert method == "POST"
            assert url.endswith("/v1/chat/completions")
            return _StreamResp()

    router = OllamaModelRouter(
        base_url="http://localhost:11434", client=_FakeClient(), auto_detect=False
    )
    events = list(
        router.call_stream(
            ModelRequest(model="llama3.2", messages=[Message(role="user", content="hi")])
        )
    )
    text_deltas = [e.delta for e in events if e.type == "text_delta"]
    assert text_deltas == ["hello ", "ollama"]
    assert events[-1].type == "done" and events[-1].final.text == "hello ollama"


def test_openai_compat_stream_parses_json_once(monkeypatch) -> None:
    import runtime.sensing.model_router.openai_compat_stream as stream_mod

    orig_loads = json.loads
    calls = 0

    def counting_loads(*args, **kwargs):
        nonlocal calls
        calls += 1
        return orig_loads(*args, **kwargs)

    monkeypatch.setattr(stream_mod.json, "loads", counting_loads)
    resp = SimpleNamespace(
        iter_lines=lambda: iter(
            [
                'data: {"choices":[{"delta":{"content":"a"},"finish_reason":null}]}',
                'data: {"choices":[{"delta":{"content":"b"},"finish_reason":"stop"}]}',
                "data: [DONE]",
            ]
        )
    )
    events = list(iter_openai_sse(resp, model="gpt-4o-mini", provider="openai_compat"))
    assert [e.delta for e in events if e.type == "text_delta"] == ["a", "b"]
    assert calls == 2


def test_custom_model_router_cache_and_invalidation(monkeypatch, tmp_path) -> None:
    target = tmp_path / "custom_models.json"
    monkeypatch.setattr(
        "runtime.platform.process.paths.app_paths",
        lambda: SimpleNamespace(custom_models_path=target),
    )
    request_parser._CUSTOM_MODELS_FILE_CACHE.clear()
    request_parser._CUSTOM_ROUTER_CACHE.clear()

    def write_cfg(key: str) -> None:
        target.write_text(
            json.dumps(
                {
                    "custom": {
                        "provider": "openai",
                        "base_url": "https://relay.example/v1",
                        "api_key": key,
                        "models": ["fast-m"],
                    }
                }
            ),
            encoding="utf-8",
        )

    write_cfg("key-1")
    sentinel = object()
    r1, m1 = request_parser._resolve_custom_model_router("fast-m", sentinel)
    r2, m2 = request_parser._resolve_custom_model_router("fast-m", sentinel)
    assert r1 is r2 and m1 == m2 == "fast-m"

    write_cfg("key-2-longer")
    r3, _ = request_parser._resolve_custom_model_router("fast-m", sentinel)
    assert r3 is not r1
    assert getattr(r3, "api_key", None) == "key-2-longer"


def test_prompt_cache_static_first_and_openai_cache_key() -> None:
    intent = ParsedIntent(
        raw="hi",
        intent_type="chitchat",
        normalized_goal="hi",
        user_context={
            "session_reference_context": "volatile-session-ref",
            "thinking_plan": {"enabled": True, "budget": 1000},
        },
    )
    agent = SimpleNamespace(soul="STATIC_SOUL_CONTENT", agent_id="agent-1")
    msgs = context_manager._build_messages_for_llm(intent, agent)
    sys_contents = [m.content for m in msgs if m.role == "system"]
    soul_idx = next(i for i, c in enumerate(sys_contents) if "STATIC_SOUL_CONTENT" in c)
    ref_idx = next(i for i, c in enumerate(sys_contents) if "volatile-session-ref" in c)
    assert soul_idx < ref_idx

    tool_msgs = [Message(role="system", content="STATIC_SOUL"), Message(role="user", content="go")]
    _tool_bridge_loop_prompt._insert_volatile_system_message(
        tool_msgs, Message(role="system", content="VOLATILE_MEM")
    )
    assert [m.content for m in tool_msgs] == ["STATIC_SOUL", "VOLATILE_MEM", "go"]

    openai_router = OpenAIModelRouter(
        base_url="https://api.openai.com/v1",
        api_key="sk-test",
        default_model="gpt-4o-mini",
    )
    payload_openai = openai_router._build_payload(
        ModelRequest(model="gpt-4o-mini", messages=tool_msgs), "gpt-4o-mini"
    )
    assert "prompt_cache_key" in payload_openai

    compat_router = OpenAIModelRouter(
        base_url="https://relay.example/v1",
        api_key="sk-test",
        default_model="custom-model",
    )
    payload_compat = compat_router._build_payload(
        ModelRequest(model="custom-model", messages=tool_msgs), "custom-model"
    )
    assert "prompt_cache_key" not in payload_compat


def test_identity_filter_streams_ordinary_chinese_immediately() -> None:
    filt = _StreamingPublicTextFilter(user_message="帮我分析代码")
    assert filt.feed("我") == ""
    out = filt.feed("可以帮你")
    assert out == "我可以帮你"

    filt2 = _StreamingPublicTextFilter(user_message="你是谁")
    assert filt2.feed("我是 Claude，") == "" or "Claude" not in filt2.feed("我是 Claude，")
    combined = filt2.flush()
    assert "Claude" not in combined


def test_native_stream_margin_and_chunk1_suppression(tmp_path) -> None:
    assert _NATIVE_TEXT_STREAM_TAIL_MARGIN == 20
    answer = "文档说明：<function=foo> 只是示例文本，后面还有很多解释内容确保超过安全边界。"

    class Router:
        calls = 0

        def call_stream(self, _request):
            self.calls += 1
            if self.calls == 1:
                yield ModelStreamEvent(
                    type="tool_use",
                    tool_call=ToolCall(id="t1", name="list_cwd", input={"path": "."}),
                )
                yield ModelStreamEvent(type="done", final=ModelResponse(text="", model="m"))
                return
            yield ModelStreamEvent(type="text_delta", delta=answer[:30])
            yield ModelStreamEvent(type="text_delta", delta=answer[30:])
            yield ModelStreamEvent(type="done", final=ModelResponse(text=answer, model="m"))

    intent = ParsedIntent(
        raw="解释",
        intent_type="task",
        normalized_goal="解释",
        user_context={"metadata": {"mode": "code", "workspace_path": str(tmp_path)}},
    )
    events = list(stream_agentic_fallback(_stack(Router()), intent, _agent()))
    texts = [e[1] for e in events if e[0] == "text"]
    assert texts == [answer]


@pytest.mark.asyncio
async def test_detached_emitter_single_owner_probe_and_lightweight_snapshot() -> None:
    from runtime.memory.threads.store import ThreadStateStore

    store = ThreadStateStore()
    created = store.create(
        metadata={"owner_actor_id": "alice"}, values={"messages": [{"text": "big"}]}
    )
    snap = store.get_access_snapshot(created["thread_id"])
    assert snap is not None
    assert snap["metadata"]["owner_actor_id"] == "alice"
    assert "values" not in snap

    owner = MagicMock()
    owner._closed = False

    async def _noop_notify(*_args, **_kwargs):
        return None

    owner.notify = _noop_notify
    emitter = _DetachedTurnEmitter(gateway=None, thread_id=created["thread_id"], owner=owner)
    calls = 0

    def fake_live_targets():
        nonlocal calls
        calls += 1
        return [owner]

    emitter._live_targets = fake_live_targets  # type: ignore[method-assign]
    await emitter.notify("item/agentMessage/delta", {"delta": "hi"})
    assert calls == 1


def test_git_status_summary_cache_hit_and_head_invalidation(monkeypatch, tmp_path) -> None:
    from runtime.core.cerebrum import _react_context_project as proj

    proj._GIT_SUMMARY_CACHE.clear()
    git_dir = tmp_path / ".git"
    git_dir.mkdir()
    head_file = git_dir / "HEAD"
    head_file.write_text("ref: refs/heads/main\n", encoding="utf-8")

    import subprocess

    calls = 0

    def fake_run(cmd, **_kw):
        nonlocal calls
        calls += 1
        return SimpleNamespace(returncode=0, stdout="main\n")

    monkeypatch.setattr(subprocess, "run", fake_run)
    s1 = proj._git_status_summary(tmp_path)
    s2 = proj._git_status_summary(tmp_path)
    assert s1 == s2
    assert calls == 4

    head_file.write_text("ref: refs/heads/feat\n", encoding="utf-8")
    import os

    os.utime(
        head_file, ns=(head_file.stat().st_atime_ns + 1000, head_file.stat().st_mtime_ns + 1000)
    )
    proj._git_status_summary(tmp_path)
    assert calls == 8
