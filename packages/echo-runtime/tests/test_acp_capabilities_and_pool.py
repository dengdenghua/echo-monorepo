"""Tests for opt-in workspace-confined ACP capabilities, session/load, and warm session pooling."""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

import pytest

from runtime.execution import acp_capabilities as caps_mod
from runtime.execution import dsh_backend as backend
from runtime.execution.acp_capabilities import AcpWorkspaceCapabilities
from runtime.execution.acp_client import AcpClient, AcpRpcError
from runtime.execution.acp_session_pool import AcpSessionPool
from runtime.execution.dsh_events import DshError

_CAP_PROBE_SERVER = r"""
import json, os, sys

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    msg = json.loads(line)
    if "method" not in msg:
        continue
    req_id = msg.get("id")
    method = msg.get("method")
    params = msg.get("params") or {}

    if method == "initialize":
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": 1,
                "agentInfo": {"name": "cap-probe", "pid": os.getpid()},
                "agentCapabilities": {"loadSession": True, "promptCapabilities": {"image": True}},
            },
        }) + "\n")
        sys.stdout.flush()
    elif method in ("session/new", "session/load"):
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {"sessionId": params.get("sessionId") or f"s-{os.getpid()}"},
        }) + "\n")
        sys.stdout.flush()
    elif method == "session/prompt":
        sid = params["sessionId"]
        action = json.loads(params["prompt"][0]["text"])
        if action["op"] == "call_client":
            sys.stdout.write(json.dumps({
                "jsonrpc": "2.0",
                "id": 700,
                "method": action["method"],
                "params": action["params"],
            }) + "\n")
            sys.stdout.flush()
            resp = json.loads(sys.stdin.readline())
            text = json.dumps(resp)
        else:
            text = f"pid={os.getpid()}"
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {"sessionId": sid, "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": text}}},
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

_POOL_MOCK_DSH = r"""
import json, os, sys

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
                "agentInfo": {"name": "dsh-pool-mock"},
                "agentCapabilities": {"loadSession": True, "promptCapabilities": {"image": True}},
            },
        }) + "\n")
        sys.stdout.flush()
    elif method in ("session/new", "session/load"):
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {"sessionId": params.get("sessionId") or f"dsh-{os.getpid()}"},
        }) + "\n")
        sys.stdout.flush()
    elif method == "session/prompt":
        sid = params["sessionId"]
        prompt = params["prompt"]
        txt = prompt[0]["text"]
        if txt == "boom":
            sys.stdout.write(json.dumps({
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32000, "message": "upstream failure"},
            }) + "\n")
            sys.stdout.flush()
            continue
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {"sessionId": sid, "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": f"pid={os.getpid()}:sid={sid}"}}},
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


@pytest.mark.asyncio
async def test_acp_client_capabilities_fs_and_terminal_confinement(
    tmp_path: Path, monkeypatch
) -> None:
    import json

    ws = tmp_path / "workspace"
    ws.mkdir()
    outside = tmp_path / "secret.txt"
    outside.write_text("top-secret", encoding="utf-8")
    (ws / "hello.txt").write_text("line1\nline2\nline3\n", encoding="utf-8")

    # 1. Opt-out default: nothing advertised and server callbacks fail with -32601.
    argv = [sys.executable, "-u", "-c", _CAP_PROBE_SERVER]
    async with AcpClient(argv, cwd=ws) as client:
        init = await client.initialize()
        assert client.supports_load_session is True
        assert client.supports_image_prompt is True
        assert "agentCapabilities" in init
        sid = (await client.load_session(session_id="resumed-42", cwd=ws))["sessionId"]
        assert sid == "resumed-42"

        frames = [
            f
            async for f in client.prompt_stream(
                sid,
                [
                    {
                        "type": "text",
                        "text": json.dumps(
                            {
                                "op": "call_client",
                                "method": "fs/read_text_file",
                                "params": {"path": "hello.txt"},
                            }
                        ),
                    }
                ],
            )
        ]
        reply = json.loads(
            next(f["update"]["content"]["text"] for f in frames if f["kind"] == "update")
        )
        assert reply["error"]["code"] == -32601

    # 2. Opt-in fs + terminal: confined operations succeed, escapes and .env writes fail closed.
    caps = AcpWorkspaceCapabilities(ws, allow_fs=True, allow_terminal=True)
    async with AcpClient(argv, cwd=ws, capabilities=caps) as client:
        await client.initialize()
        assert caps.client_capabilities() == {
            "fs": {"readTextFile": True, "writeTextFile": True},
            "terminal": True,
        }
        sid = (await client.new_session(cwd=ws))["sessionId"]

        async def rpc_via_agent(method: str, params: dict[str, Any]) -> dict[str, Any]:
            frames = [
                f
                async for f in client.prompt_stream(
                    sid,
                    [
                        {
                            "type": "text",
                            "text": json.dumps(
                                {"op": "call_client", "method": method, "params": params}
                            ),
                        }
                    ],
                )
            ]
            return json.loads(
                next(f["update"]["content"]["text"] for f in frames if f["kind"] == "update")
            )

        read_slice = await rpc_via_agent(
            "fs/read_text_file", {"path": "hello.txt", "line": 2, "limit": 1}
        )
        assert read_slice["result"]["content"] == "line2\n"

        write_ok = await rpc_via_agent(
            "fs/write_text_file", {"path": "sub/out.txt", "content": "saved!"}
        )
        assert write_ok["result"] == {}
        assert (ws / "sub/out.txt").read_text(encoding="utf-8") == "saved!"

        # Path traversal & .env write must fail closed.
        traversal = await rpc_via_agent("fs/read_text_file", {"path": "../secret.txt"})
        assert traversal["error"]["code"] == -32000
        assert "escapes workspace" in traversal["error"]["message"]

        env_write = await rpc_via_agent("fs/write_text_file", {"path": ".env", "content": "BAD=1"})
        assert env_write["error"]["code"] == -32000

        # Symlink / reparse check blocks confined path pointing to symlink.
        link_file = ws / "sym.txt"
        link_file.write_text("placeholder", encoding="utf-8")
        monkeypatch.setattr(caps_mod, "_is_reparse_or_symlink", lambda p: p.name == "sym.txt")
        sym_res = await rpc_via_agent("fs/read_text_file", {"path": "sym.txt"})
        assert sym_res["error"]["code"] == -32000
        monkeypatch.undo()

        # Confined terminal lifecycle: create -> wait -> output -> release.
        created = await rpc_via_agent(
            "terminal/create",
            {"command": sys.executable, "args": ["-c", "print('term-ok')"]},
        )
        term_id = created["result"]["terminalId"]
        waited = await rpc_via_agent("terminal/wait_for_exit", {"terminalId": term_id})
        assert waited["result"]["exitCode"] == 0
        out = await rpc_via_agent("terminal/output", {"terminalId": term_id})
        assert "term-ok" in out["result"]["output"]
        rel = await rpc_via_agent("terminal/release", {"terminalId": term_id})
        assert rel["result"] == {}

        # Escaping cwd rejected.
        bad_term = await rpc_via_agent(
            "terminal/create",
            {"command": sys.executable, "args": ["-c", "print(1)"], "cwd": str(tmp_path)},
        )
        assert bad_term["error"]["code"] == -32000

    # 3. Direct handle_request verification of AcpRpcError import stays sound
    assert issubclass(AcpRpcError, Exception)


@pytest.mark.asyncio
async def test_acp_session_pool_reuses_healthy_process_and_discards_on_error(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "local")
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("DEEPSEEK_API_KEY", "sk-test-pool-123456")

    fake_bin = tmp_path / "dsh-pool-mock.py"
    fake_bin.write_text(_POOL_MOCK_DSH, encoding="utf-8")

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

    pool = AcpSessionPool(idle_ttl_seconds=60.0, max_entries=4)
    try:

        async def run_turn(prompt: str, resume_sid: str | None = None) -> str:
            chunks: list[str] = []
            async for ev in backend.stream_prompt(
                text=prompt,
                system="You are Echo.",
                model="deepseek-chat",
                cwd=tmp_path,
                interrupted=lambda: False,
                pool=pool,
                resume_session_id=resume_sid,
            ):
                if ev.get("type") == "text_delta":
                    chunks.append(ev["delta"])
            return "".join(chunks)

        r1 = await run_turn("first")
        r2 = await run_turn("second", resume_sid="persist-7")
        pid1 = r1.split(":")[0]
        pid2 = r2.split(":")[0]
        assert pid1 == pid2
        assert "sid=persist-7" in r2

        # Errored turn must discard the warm client instead of poisoning the next turn.
        with pytest.raises(DshError):
            await run_turn("boom")

        r3 = await run_turn("after-error")
        pid3 = r3.split(":")[0]
        assert pid3 != pid1
    finally:
        await pool.aclose_all()


@pytest.mark.asyncio
async def test_acp_pool_key_isolates_threads_and_caps_enforce_readonly_and_approval(
    tmp_path: Path,
) -> None:
    from types import SimpleNamespace

    from runtime.execution.acp_client import AcpError
    from runtime.execution.acp_session_pool import AcpPoolKey

    k1 = AcpPoolKey(
        loop_id=1, engine="acp:x", argv=("cmd",), cwd=str(tmp_path), thread_id="thread-a"
    )
    k2 = AcpPoolKey(
        loop_id=1, engine="acp:x", argv=("cmd",), cwd=str(tmp_path), thread_id="thread-b"
    )
    assert k1 != k2

    ws = tmp_path / "ws"
    ws.mkdir()
    (ws / "sub").mkdir()

    # Empty writable_roots=() enforces read-only plan mode even when allow_fs=True.
    ro_caps = AcpWorkspaceCapabilities(ws, allow_fs=True, allow_terminal=True, writable_roots=())
    with pytest.raises((AcpError, AcpRpcError), match="read-only|writable"):
        await ro_caps.handle_request(
            "fs/write_text_file", {"path": "sub/blocked.txt", "content": "x"}
        )
    assert not (ws / "sub/blocked.txt").exists()

    # Interactive ApprovalProvider gates fs/write_text_file and terminal/create.
    class _RecordingProvider:
        def __init__(self, approved: bool) -> None:
            self.approved = approved
            self.requests: list[Any] = []

        def request(self, req: Any) -> Any:
            self.requests.append(req)
            return SimpleNamespace(approved=self.approved, reason="denied-by-test")

    deny_provider = _RecordingProvider(approved=False)
    deny_caps = AcpWorkspaceCapabilities(
        ws,
        allow_fs=True,
        allow_terminal=True,
        writable_roots=(ws,),
        approval_provider=deny_provider,
        thread_id="t-deny",
        auto_approve=False,
    )
    with pytest.raises((AcpError, AcpRpcError), match="Approval denied"):
        await deny_caps.handle_request("fs/write_text_file", {"path": "sub/a.txt", "content": "no"})
    with pytest.raises((AcpError, AcpRpcError), match="Approval denied"):
        await deny_caps.handle_request(
            "terminal/create",
            {"command": sys.executable, "args": ["-c", "print(1)"]},
        )
    assert len(deny_provider.requests) == 2
    assert deny_provider.requests[0].thread_id == "t-deny"

    allow_provider = _RecordingProvider(approved=True)
    allow_caps = AcpWorkspaceCapabilities(
        ws,
        allow_fs=True,
        allow_terminal=True,
        writable_roots=(ws,),
        approval_provider=allow_provider,
        thread_id="t-allow",
        auto_approve=False,
    )
    res = await allow_caps.handle_request(
        "fs/write_text_file", {"path": "sub/ok.txt", "content": "yes"}
    )
    assert res == (True, {})
    assert (ws / "sub/ok.txt").read_text(encoding="utf-8") == "yes"
    assert len(allow_provider.requests) == 1
