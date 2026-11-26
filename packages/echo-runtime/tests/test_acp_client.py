"""Tests for generic ACP (Agent Client Protocol) JSON-RPC 2.0 over stdio client."""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path
from typing import Any

import pytest

from runtime.execution.acp_client import (
    AcpClient,
    AcpError,
    AcpRpcError,
    acp_http_mcp_server,
    acp_stdio_mcp_server,
)

_MOCK_ACP_SERVER = r"""
import json, sys

state = {"mode": "normal", "saw_mcp": None, "config": {}}

def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    msg = json.loads(line)
    req_id = msg.get("id")
    method = msg.get("method")
    params = msg.get("params") or {}

    if method == "initialize":
        send({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {"protocolVersion": params.get("protocolVersion", 1), "agentInfo": {"name": "mock-acp"}},
        })
    elif method == "session/new":
        state["saw_mcp"] = params.get("mcpServers") or []
        send({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "sessionId": "sess-1",
                "mcpServersEcho": state["saw_mcp"],
                "configOptions": [{"id": "reasoning_effort", "currentValue": "low"}],
            },
        })
    elif method == "session/set_config_option":
        state["config"][params.get("configId")] = params.get("value")
        send({"jsonrpc": "2.0", "id": req_id, "result": {"ok": True}})
    elif method == "session/prompt":
        prompt_text = ((params.get("prompt") or [{}])[0]).get("text", "")
        if prompt_text == "rpc_error":
            send({
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32602, "message": "unknown model"},
            })
            continue
        if prompt_text == "crash":
            sys.stderr.write("fatal upstream boom\n")
            sys.stderr.flush()
            sys.exit(2)
        if prompt_text == "wait_cancel":
            for raw2 in sys.stdin:
                m2 = json.loads(raw2)
                if m2.get("method") == "session/cancel":
                    send({"jsonrpc": "2.0", "id": req_id, "result": {"stopReason": "cancelled"}})
                    break
            continue

        sid = params["sessionId"]
        send({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": sid,
                "update": {"sessionUpdate": "agent_thought_chunk", "content": {"type": "text", "text": "thinking..."}},
            },
        })
        # Emit tool_call + immediate permission request back-to-back in one flush.
        call_id = "call-echo" if "allow" in prompt_text else "call-other"
        title = "mcp__echo__read_file" if "allow" in prompt_text else "tool-bash"
        send({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": sid,
                "update": {
                    "sessionUpdate": "tool_call",
                    "toolCallId": call_id,
                    "title": title,
                    "rawInput": {"path": "README.md"},
                },
            },
        })
        send({
            "jsonrpc": "2.0",
            "id": 9001,
            "method": "session/request_permission",
            "params": {
                "sessionId": sid,
                "toolCall": {"toolCallId": call_id},
                "options": [
                    {"optionId": "allow-custom", "name": "Allow", "kind": "allow_once"},
                    {"optionId": "reject-custom", "name": "Reject", "kind": "reject_once"},
                ],
            },
        })
        # Wait for permission response from client.
        perm_line = sys.stdin.readline()
        perm_resp = json.loads(perm_line)
        chosen = (((perm_resp.get("result") or {}).get("outcome") or {}).get("optionId"))
        send({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": sid,
                "update": {
                    "sessionUpdate": "tool_call_update",
                    "toolCallId": call_id,
                    "status": "completed",
                    "content": [{"type": "text", "text": f"perm={chosen}"}],
                },
            },
        })
        send({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": sid,
                "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": f"done:{chosen}"}},
            },
        })
        send({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": sid,
                "update": {"sessionUpdate": "usage_update", "used": 42, "size": 128000},
            },
        })
        send({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {"stopReason": "end_turn", "usage": {"input_tokens": 10, "output_tokens": 5}},
        })
    elif method == "session/close":
        send({"jsonrpc": "2.0", "id": req_id, "result": {}})
"""


def test_mcp_server_builders_format_headers_and_env_arrays() -> None:
    http = acp_http_mcp_server("echo", "http://127.0.0.1:9999/mcp", {"Authorization": "Bearer sec"})
    assert http == {
        "type": "http",
        "name": "echo",
        "url": "http://127.0.0.1:9999/mcp",
        "headers": [{"name": "Authorization", "value": "Bearer sec"}],
    }
    stdio = acp_stdio_mcp_server("local", "python", ["-m", "srv"], {"FOO": "bar"})
    assert stdio == {
        "name": "local",
        "command": "python",
        "args": ["-m", "srv"],
        "env": [{"name": "FOO", "value": "bar"}],
    }


@pytest.mark.asyncio
async def test_acp_client_lifecycle_permission_order_and_streaming(tmp_path: Path) -> None:
    observed_order: list[str] = []
    seen_hints: set[str] = set()

    def on_update(params: dict[str, Any]) -> None:
        update = params.get("update") or {}
        if update.get("sessionUpdate") == "tool_call":
            observed_order.append(f"on_update:{update['toolCallId']}")
            if str(update.get("title", "")).startswith("mcp__echo__"):
                seen_hints.add(str(update["toolCallId"]))

    async def on_permission(params: dict[str, Any]) -> dict[str, Any]:
        call_id = str((params.get("toolCall") or {}).get("toolCallId") or "")
        observed_order.append(f"on_permission:{call_id}")
        option = "allow-custom" if call_id in seen_hints else "reject-custom"
        return {"outcome": {"outcome": "selected", "optionId": option}}

    argv = [sys.executable, "-u", "-c", _MOCK_ACP_SERVER]
    async with AcpClient(
        argv,
        cwd=tmp_path,
        permission_handler=on_permission,
        on_update=on_update,
        request_timeout=10.0,
    ) as client:
        init = await client.initialize(client_name="echo-ai", client_version="1.0.0")
        assert init["agentInfo"]["name"] == "mock-acp"

        mcp = acp_http_mcp_server(
            "echo",
            "http://127.0.0.1:8080/mcp",
            {"Authorization": "Bearer tok-123"},
        )
        sess = await client.new_session(cwd=tmp_path, mcp_servers=[mcp])
        assert sess["sessionId"] == "sess-1"
        assert sess["mcpServersEcho"] == [mcp]

        cfg = await client.set_config_option("sess-1", "reasoning_effort", "high")
        assert cfg["ok"] is True

        frames_allow = [
            frame
            async for frame in client.prompt_stream("sess-1", [{"type": "text", "text": "allow"}])
        ]
        # on_update MUST run before permission_handler when sent back-to-back!
        assert observed_order[:2] == ["on_update:call-echo", "on_permission:call-echo"]
        kinds = [
            f["update"]["sessionUpdate"] if f["kind"] == "update" else "result"
            for f in frames_allow
        ]
        assert kinds == [
            "agent_thought_chunk",
            "tool_call",
            "tool_call_update",
            "agent_message_chunk",
            "usage_update",
            "result",
        ]
        msg_chunks = [
            f["update"]["content"]["text"]
            for f in frames_allow
            if f["kind"] == "update" and f["update"]["sessionUpdate"] == "agent_message_chunk"
        ]
        assert msg_chunks == ["done:allow-custom"]

        # Reject path when non-echo tool requests permission
        frames_reject = [
            frame
            async for frame in client.prompt_stream("sess-1", [{"type": "text", "text": "deny"}])
        ]
        msg_reject = [
            f["update"]["content"]["text"]
            for f in frames_reject
            if f["kind"] == "update" and f["update"]["sessionUpdate"] == "agent_message_chunk"
        ]
        assert msg_reject == ["done:reject-custom"]

        await client.close_session("sess-1")


@pytest.mark.asyncio
async def test_acp_client_rpc_error_cancel_and_crash(tmp_path: Path) -> None:
    argv = [sys.executable, "-u", "-c", _MOCK_ACP_SERVER]
    async with AcpClient(argv, cwd=tmp_path, request_timeout=5.0) as client:
        await client.initialize()
        await client.new_session(cwd=tmp_path)

        with pytest.raises(AcpRpcError) as rpc_exc:
            async for _ in client.prompt_stream("sess-1", [{"type": "text", "text": "rpc_error"}]):
                pass
        assert rpc_exc.value.code == -32602
        assert "unknown model" in str(rpc_exc.value)

        checks = 0

        def interrupted() -> bool:
            nonlocal checks
            checks += 1
            return checks >= 2

        with pytest.raises(asyncio.CancelledError):
            async for _ in client.prompt_stream(
                "sess-1", [{"type": "text", "text": "wait_cancel"}], interrupted=interrupted
            ):
                pass

        with pytest.raises(AcpError, match="fatal upstream boom"):
            async for _ in client.prompt_stream("sess-1", [{"type": "text", "text": "crash"}]):
                pass
