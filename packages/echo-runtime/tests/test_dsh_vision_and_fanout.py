"""Tests for DSH / ACP image attachment pass-through and group fanout fallback parity."""

from __future__ import annotations

import base64
import json
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from runtime.execution import dsh_backend as backend
from runtime.execution.engines import (
    CapabilityRequest,
    EngineId,
    engine_capabilities,
    select_execution_route,
)
from runtime.sensing.gateway._team_stream_group_fanout_member import (
    _GroupFanoutMemberMixin,
)

_IMAGE_ECHO_DSH = r"""
import json, sys

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    msg = json.loads(line)
    req_id = msg.get("id")
    method = msg.get("method")
    params = msg.get("params") or {}
    if method == "initialize":
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": 1,
                "agentInfo": {"name": "dsh-vision-mock"},
                "agentCapabilities": {"promptCapabilities": {"image": True}},
            },
        }) + "\n")
        sys.stdout.flush()
    elif method == "session/new":
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {"sessionId": "vision-sess-1"},
        }) + "\n")
        sys.stdout.flush()
    elif method == "session/prompt":
        sid = params["sessionId"]
        prompt = params["prompt"]
        kinds = [b.get("type") for b in prompt]
        img_mime = next((b.get("mimeType") for b in prompt if b.get("type") == "image"), "")
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": sid,
                "update": {
                    "sessionUpdate": "agent_message_chunk",
                    "content": {"type": "text", "text": f"blocks={','.join(kinds)};mime={img_mime}"},
                },
            },
        }) + "\n")
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {"stopReason": "end_turn"},
        }) + "\n")
        sys.stdout.flush()
    elif method == "session/close":
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": req_id, "result": {}}) + "\n")
        sys.stdout.flush()
"""


def test_dsh_and_acp_declare_vision_capability() -> None:
    assert engine_capabilities(EngineId.DSH).vision is True
    assert engine_capabilities(EngineId.ACP).vision is True
    assert (
        select_execution_route(
            requested_engine=EngineId.DSH, required=CapabilityRequest(vision=True)
        ).driver
        == "dsh_acp"
    )
    assert (
        select_execution_route(
            requested_engine=EngineId.ACP, required=CapabilityRequest(vision=True)
        ).driver
        == "custom_acp"
    )


@pytest.mark.asyncio
async def test_dsh_backend_passes_acp_image_blocks_end_to_end(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "local")
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("DEEPSEEK_API_KEY", "sk-test-vision-123456")

    fake_bin = tmp_path / "dsh-vision.py"
    fake_bin.write_text(_IMAGE_ECHO_DSH, encoding="utf-8")
    monkeypatch.setattr(backend, "executable", lambda: str(fake_bin))
    monkeypatch.setattr(backend, "command", lambda p: [sys.executable, "-u", p])
    monkeypatch.setattr(
        backend,
        "inspect_readiness",
        lambda _s=None: {
            "available": True,
            "reason_code": None,
            "reason": None,
            "api_key_configured": True,
            "masked_key": "sk-te•••3456",
            "dsh_account_detected": False,
        },
    )

    from runtime.sensing.gateway._realtime_cli_engine_backend import _extract_acp_images

    b64_png = base64.b64encode(b"\x89PNG\r\n\x1a\nfake").decode("ascii")
    acp_images = _extract_acp_images(
        SimpleNamespace(params=SimpleNamespace(input=[])),
        {
            "attachments": [
                {"data_url": f"data:image/png;base64,{b64_png}", "mediaType": "image/png"}
            ]
        },
    )
    assert acp_images == [{"type": "image", "data": b64_png, "mimeType": "image/png"}]

    deltas: list[str] = []
    async for ev in backend.stream_prompt(
        text="describe this",
        system="You are Echo.",
        model="deepseek-chat",
        cwd=tmp_path,
        interrupted=lambda: False,
        images=acp_images,
    ):
        if ev.get("type") == "text_delta":
            deltas.append(ev["delta"])
    assert "".join(deltas) == "blocks=text,image;mime=image/png"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("engine", "mod_path", "fn_name", "expected_fallback"),
    [
        ("dsh", "runtime.sensing.gateway.realtime_dsh_backend", "drive_dsh", "dsh_acp"),
        (
            "codebuddy",
            "runtime.sensing.gateway.realtime_codebuddy_backend",
            "drive_codebuddy",
            "codebuddy_cli",
        ),
        (
            "antigravity",
            "runtime.sensing.gateway.realtime_antigravity_backend",
            "drive_antigravity",
            "antigravity_cli",
        ),
        ("acp", "runtime.sensing.gateway.realtime_acp_backend", "drive_acp", "custom_acp"),
    ],
)
async def test_group_fanout_fallback_preserves_external_engines(
    monkeypatch,
    engine: str,
    mod_path: str,
    fn_name: str,
    expected_fallback: str,
) -> None:
    import importlib

    dispatched = AsyncMock()
    mod = importlib.import_module(mod_path)
    monkeypatch.setattr(mod, fn_name, dispatched)

    react_fallback = AsyncMock()
    runtime = SimpleNamespace(
        _trace_store=None,
        _wrap_with_policy=lambda p: p,
        _resolve_agent=lambda _p: SimpleNamespace(agent_id="leader"),
        _drive_react=react_fallback,
    )
    log = SimpleNamespace(item_started=lambda *_a: None, item_completed=lambda *_a: None)
    emitter = SimpleNamespace(notify=AsyncMock())
    turn = SimpleNamespace(
        id="trn_1",
        thread_id="thr_1",
        items=[],
        execution=SimpleNamespace(engine=engine),
    )
    intent = SimpleNamespace(user_context={"thread_id": "thr_1"})

    runner = object.__new__(_GroupFanoutMemberMixin)
    runner.runtime = runtime
    runner.turn = turn
    runner.log = log
    runner.emitter = emitter
    runner.intent = intent
    runner.text = "hello group"

    runner._record_fallback_audit("no_responders")
    await runner._fallback_to_bound_model()

    dispatched.assert_awaited_once()
    react_fallback.assert_not_awaited()
    audit_payload = json.loads(turn.items[0].content)
    assert audit_payload["fallback"] == expected_fallback


def test_acp_event_reducer_emits_deduplicated_tool_output_delta() -> None:
    from runtime.execution.dsh_events import AcpEventReducer

    reducer = AcpEventReducer(tool_names={"bash": "bash"}, model="m", engine_name="acp")
    start_evs = reducer.consume_update(
        {
            "sessionUpdate": "tool_call",
            "toolCallId": "call-1",
            "title": "bash",
            "kind": "execute",
        }
    )
    assert [e["type"] for e in start_evs] == ["tool_start"]

    # First in-progress output chunk emits full delta.
    d1 = reducer.consume_update(
        {
            "sessionUpdate": "tool_call_update",
            "toolCallId": "call-1",
            "status": "in_progress",
            "content": [{"type": "text", "text": "line1\n"}],
        }
    )
    assert d1 == [
        {
            "type": "tool_output_delta",
            "tool_name": "bash",
            "tool_call_id": "call-1",
            "delta": "line1\n",
        }
    ]

    # Cumulative chunk starting with previous output emits only the new suffix.
    d2 = reducer.consume_update(
        {
            "sessionUpdate": "tool_call_update",
            "toolCallId": "call-1",
            "status": "in_progress",
            "content": [{"type": "text", "text": "line1\nline2\n"}],
        }
    )
    assert d2 == [
        {
            "type": "tool_output_delta",
            "tool_name": "bash",
            "tool_call_id": "call-1",
            "delta": "line2\n",
        }
    ]

    # Identical repeated cumulative chunk emits nothing.
    assert (
        reducer.consume_update(
            {
                "sessionUpdate": "tool_call_update",
                "toolCallId": "call-1",
                "status": "in_progress",
                "content": [{"type": "text", "text": "line1\nline2\n"}],
            }
        )
        == []
    )

    # Terminal completed update closes tool_call and clears buffer.
    end_evs = reducer.consume_update(
        {
            "sessionUpdate": "tool_call_update",
            "toolCallId": "call-1",
            "status": "completed",
            "content": [{"type": "text", "text": "line1\nline2\n"}],
        }
    )
    assert [e["type"] for e in end_evs] == ["tool_end"]
