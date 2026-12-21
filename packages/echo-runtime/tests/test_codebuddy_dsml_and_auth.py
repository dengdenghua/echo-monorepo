"""Regression tests for CodeBuddy auth error metadata, DSML filtering, and ACP session clear."""

from __future__ import annotations

import asyncio
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from runtime.execution.codebuddy_backend import _acquire_codebuddy_session
from runtime.execution.codebuddy_events import CodeBuddyAcpEvents, CodeBuddyError
from runtime.execution.turn_governance import strip_control_tags_outside_fences
from runtime.platform.models import ParsedIntent
from runtime.platform.process.session import Session
from runtime.protocol import Turn
from runtime.sensing.gateway._realtime_agent_stream_apply import _apply_react_error_event
from runtime.sensing.gateway._realtime_cli_engine_backend import (
    CliEngineDriverSpec,
    drive_cli_engine,
)


def test_strip_control_tags_outside_fences_handles_nested_and_orphan_dsml() -> None:
    raw = (
        "先看一段说明。\n\n"
        '<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="exec_shell">\n'
        '<｜｜DSML｜｜ parameter name="argv" string="false">["echo","1"]</｜｜DSML｜｜ parameter>\n'
        "</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>\n\n"
        '<｜｜DSML｜｜ invoke name="exec_shell">\n'
        '<｜｜DSML｜｜ parameter name="argv">["echo","2"]</｜｜DSML｜｜ parameter>\n'
        "</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>\n"
        "```markdown\n"
        '<｜｜DSML｜｜ calls><｜｜DSML｜｜ invoke name="demo"/></｜｜DSML｜｜ calls>\n'
        "```\n"
        "结尾。"
    )
    cleaned = strip_control_tags_outside_fences(raw)
    assert "<｜｜DSML｜｜" not in cleaned or "demo" in cleaned
    assert "exec_shell" not in cleaned
    assert "先看一段说明。" in cleaned
    assert "结尾。" in cleaned
    assert '<｜｜DSML｜｜ invoke name="demo"/>' in cleaned


def test_codebuddy_acp_events_suppresses_streamed_dsml_and_rejects_empty_dsml() -> None:
    reducer = CodeBuddyAcpEvents(model="deepseek-v4.1-flash")
    emitted: list[str] = []
    chunks = [
        "准备检查：",
        "<｜",
        '｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="exec_shell">\n'
        '<｜｜DSML｜｜ parameter name="argv">["ls"]</｜｜DSML｜｜ parameter>\n'
        "</｜｜DSML｜｜ invoke>\n</｜",
        "｜DSML｜｜ calls>",
        "\n已完成检查。",
    ]
    for chunk in chunks:
        for evt in reducer.consume_update(
            {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": chunk}}
        ):
            if evt.get("type") == "text_delta":
                emitted.append(evt["delta"])
    done_events = reducer.finish({"stopReason": "end_turn"})
    for evt in done_events:
        if evt.get("type") == "text_delta":
            emitted.append(evt["delta"])
    joined = "".join(emitted)
    assert "DSML" not in joined
    assert "exec_shell" not in joined
    assert "准备检查：" in joined and "已完成检查。" in joined

    dsml_only = CodeBuddyAcpEvents(model="deepseek-v4.1-flash")
    dsml_only_events = dsml_only.consume_update(
        {
            "sessionUpdate": "agent_message_chunk",
            "content": {
                "type": "text",
                "text": (
                    '<｜｜DSML｜｜ calls><｜｜DSML｜｜ invoke name="exec_shell">'
                    "</｜｜DSML｜｜ invoke></｜｜DSML｜｜ calls>"
                ),
            },
        }
    )
    assert dsml_only_events == []
    with pytest.raises(CodeBuddyError, match="DSML"):
        dsml_only.finish({"stopReason": "end_turn"})


def test_acquire_codebuddy_session_clears_stale_updates_after_load_session() -> None:
    calls: list[str] = []

    class _FakeClient:
        cwd = Path(".")
        supports_load_session = True

        async def load_session(self, **_: Any) -> dict[str, Any]:
            calls.append("load_session")
            return {"sessionId": "sid-loaded"}

        def clear_stale_updates(self) -> None:
            calls.append("clear_stale_updates")

        async def new_session(self, **_: Any) -> dict[str, Any]:
            calls.append("new_session")
            return {"sessionId": "sid-new"}

    client = _FakeClient()

    async def _create_client():
        return client, None

    _, _, sid, _, resumed = asyncio.run(
        _acquire_codebuddy_session(
            pool=None,
            pool_key=None,  # type: ignore[arg-type]
            create_client=_create_client,
            on_permission=None,
            on_update=None,
            resume_session_id="sid-prev",
            mcp_servers=[],
        )
    )
    assert resumed is True
    assert sid == "sid-loaded"
    assert calls == ["load_session", "clear_stale_updates"]


def test_codebuddy_auth_failure_emits_structured_auth_error_info() -> None:
    spec = CliEngineDriverSpec(
        engine="codebuddy",
        label="CodeBuddy",
        heartbeat_role="codebuddy-server",
        error_kind="codebuddy_engine_error",
        error_cls=CodeBuddyError,
        uses_acp_pool=False,
    )
    captured_events: list[dict[str, Any]] = []

    async def _apply_react_event(
        turn: Any, log: Any, emitter: Any, bridge: Any, evt: dict[str, Any]
    ):
        captured_events.append(evt)

    bridge_state = SimpleNamespace(
        flush=lambda *a, **kw: asyncio.sleep(0),
        prose_status_for_turn=lambda s: s,
    )

    runtime = SimpleNamespace(
        _stack=SimpleNamespace(journal=None),
        _apply_react_event=_apply_react_event,
        _make_bridge_state=lambda *a, **kw: bridge_state,
    )
    from runtime.protocol import TurnParams

    turn = Turn(
        id="trn-1",
        threadId="th-1",
        status="inProgress",
        startedAt="2026-12-15T00:00:00Z",
        params=TurnParams(
            threadId="th-1",
            input=[{"type": "text", "text": "NIHAO"}],
            model="auto",
            owner_actor_id="local",
            tenant_id="local",
        ),
    )
    intent = ParsedIntent(raw="NIHAO", intent_type="task", normalized_goal="NIHAO", user_context={})
    agent = SimpleNamespace(agent_id="eve")
    request = SimpleNamespace(
        task=SimpleNamespace(
            actor_id="local",
            tenant_id="local",
            thread_id="th-1",
            task_id="trn-1",
            approval_provider=None,
        )
    )

    class _Emitter:
        def is_turn_interrupted(self, _turn_id: str) -> bool:
            return False

        async def notify(self, *_args: Any, **_kwargs: Any) -> None:
            return None

    class _Log:
        def turn_updated(self, *_args: Any, **_kwargs: Any) -> None:
            return None

        def item_started(self, *_args: Any, **_kwargs: Any) -> None:
            return None

        def item_completed(self, *_args: Any, **_kwargs: Any) -> None:
            return None

    class _History:
        def prompt(self, text: str, *, resumed: bool = False) -> str:
            del resumed
            return text

        def mark_delivered(self) -> None:
            return None

    async def _failing_stream(*_args: Any, **_kwargs: Any):
        raise CodeBuddyError(
            "CodeBuddy 官方账号验证失败，请在 设置 → 模型 → 账号与本地 中点击「登录 / 重新授权」后重试。"
        )
        yield {}

    async def _run() -> None:
        await drive_cli_engine(
            spec,
            runtime,
            turn,
            _Log(),
            _Emitter(),
            intent,
            agent,
            text="NIHAO",
            resolve_and_format_model=lambda m: ("auto", "auto"),
            stream_role_fn=_failing_stream,
            get_request=lambda: request,
            get_session=lambda: Session(),
            engine_history_for_turn_fn=lambda *a: _History(),
        )

        assert captured_events and captured_events[0]["failure_kind"] == "auth"
        assert captured_events[0]["engine"] == "codebuddy"
        assert captured_events[0]["reason"] == "unauthenticated"

        await _apply_react_error_event(turn, _Log(), _Emitter(), bridge_state, captured_events[0])
        assert turn.items[-1].error_info["failure_kind"] == "auth"
        assert turn.items[-1].error_info["engine"] == "codebuddy"
        assert turn.items[-1].error_info["reason"] == "unauthenticated"

    asyncio.run(_run())
