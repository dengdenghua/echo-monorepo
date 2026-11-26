"""End-to-end tests for Echo AI running as a standard ACP stdio JSON-RPC server."""

from __future__ import annotations

import asyncio
import contextlib
import sys
from pathlib import Path
from typing import Any

import pytest

from runtime.execution.acp_client import AcpClient
from runtime.execution.acp_server import AcpServer, AcpTurnContext


@pytest.mark.asyncio
async def test_echo_acp_cli_subprocess_lifecycle_and_session_reload(tmp_path: Path) -> None:
    sessions_dir = tmp_path / "acp-sessions"
    workspace = tmp_path / "ws"
    workspace.mkdir()
    argv = [
        sys.executable,
        "-u",
        "-m",
        "runtime.cli",
        "acp",
        "--cwd",
        str(workspace),
        "--permission-mode",
        "bypassPermissions",
        "--sessions-dir",
        str(sessions_dir),
        "--mock-response",
        "Final Answer: echo acp live",
    ]
    async with AcpClient(argv, cwd=workspace, request_timeout=20.0) as client:
        init = await client.initialize(client_name="pytest-acp", client_version="1.0.0")
        assert init["agentInfo"]["name"] == "echo-ai"
        assert init["agentCapabilities"]["loadSession"] is True
        assert init["agentCapabilities"]["promptCapabilities"]["image"] is True

        sess = await client.new_session(cwd=workspace, mcp_servers=[])
        sid = sess["sessionId"]
        assert sid.startswith("echo_acp_")
        assert any(opt["id"] == "model" for opt in sess["configOptions"])
        assert any(opt["id"] == "reasoning_effort" for opt in sess["configOptions"])

        updated_cfg = await client.set_config_option(sid, "reasoning_effort", "high")
        effort_opt = next(o for o in updated_cfg["configOptions"] if o["id"] == "reasoning_effort")
        assert effort_opt["currentValue"] == "high"

        frames = [
            frame
            async for frame in client.prompt_stream(
                sid,
                [{"type": "text", "text": "say hi from acp"}],
            )
        ]
        chunks = [
            f["update"]["content"]["text"]
            for f in frames
            if f["kind"] == "update" and f["update"].get("sessionUpdate") == "agent_message_chunk"
        ]
        assert "echo acp live" in "".join(chunks)
        result = next(f["result"] for f in frames if f["kind"] == "result")
        assert result["stopReason"] == "end_turn"
        await client.close_session(sid)

    # Second process loads the persisted session via session/load.
    async with AcpClient(argv, cwd=workspace, request_timeout=20.0) as client2:
        await client2.initialize(client_name="pytest-acp", client_version="1.0.0")
        loaded = await client2.load_session(session_id=sid, cwd=workspace, mcp_servers=[])
        assert loaded["sessionId"] == sid
        effort_opt = next(o for o in loaded["configOptions"] if o["id"] == "reasoning_effort")
        assert effort_opt["currentValue"] == "high"


@pytest.mark.asyncio
async def test_acp_server_streaming_permissions_and_cancel_concurrently(tmp_path: Path) -> None:
    import json

    c2s: asyncio.Queue[bytes] = asyncio.Queue()
    s2c: asyncio.Queue[bytes] = asyncio.Queue()
    cancel_observed = asyncio.Event()

    async def runner(ctx: AcpTurnContext) -> dict[str, Any]:
        if ctx.prompt_text == "wait_for_cancel":
            await ctx.emit_thought("waiting for cancel...")
            try:
                await asyncio.sleep(5.0)
            except asyncio.CancelledError:
                cancel_observed.set()
                raise
            return {"stopReason": "end_turn"}

        assert len(ctx.attachments) == 1
        assert ctx.attachments[0]["mediaType"] == "image/png"
        await ctx.emit_thought("checking workspace")
        await ctx.emit_tool_start("c1", "write_text_file", {"path": "a.txt"})
        approved = await ctx.request_permission(
            call_id="c1", title="write_text_file", raw_input={"path": "a.txt"}
        )
        await ctx.emit_tool_end("c1", "write_text_file", output="ok", success=approved)
        await ctx.emit_usage(used=64, size=128_000)
        await ctx.emit_message(f"approved={approved}")
        return {"stopReason": "end_turn", "usage": {"input_tokens": 30, "output_tokens": 10}}

    server = AcpServer(
        read_line=c2s.get,
        write_line=s2c.put,
        turn_runner=runner,
        default_cwd=tmp_path,
    )
    serve_task = asyncio.create_task(server.serve())

    async def send(obj: dict[str, Any]) -> None:
        await c2s.put((json.dumps(obj) + "\n").encode("utf-8"))

    async def recv() -> dict[str, Any]:
        raw = await asyncio.wait_for(s2c.get(), timeout=5.0)
        return json.loads(raw.decode("utf-8"))

    try:
        await send({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
        init_res = await recv()
        assert init_res["id"] == 1
        assert init_res["result"]["agentCapabilities"]["loadSession"] is True

        await send(
            {"jsonrpc": "2.0", "id": 2, "method": "session/new", "params": {"cwd": str(tmp_path)}}
        )
        sid = (await recv())["result"]["sessionId"]

        await send(
            {
                "jsonrpc": "2.0",
                "id": 3,
                "method": "session/prompt",
                "params": {
                    "sessionId": sid,
                    "prompt": [
                        {"type": "text", "text": "run"},
                        {"type": "image", "data": "AA==", "mimeType": "image/png"},
                    ],
                },
            }
        )

        updates: list[dict[str, Any]] = []
        prompt_result: dict[str, Any] | None = None
        while prompt_result is None:
            msg = await recv()
            if msg.get("method") == "session/request_permission":
                await send(
                    {
                        "jsonrpc": "2.0",
                        "id": msg["id"],
                        "result": {"outcome": {"outcome": "selected", "optionId": "allow-once"}},
                    }
                )
            elif msg.get("method") == "session/update":
                updates.append(msg["params"]["update"])
            elif msg.get("id") == 3:
                prompt_result = msg["result"]

        assert prompt_result["stopReason"] == "end_turn"
        assert [u["sessionUpdate"] for u in updates] == [
            "agent_thought_chunk",
            "tool_call",
            "tool_call_update",
            "usage_update",
            "agent_message_chunk",
        ]
        assert updates[-1]["content"]["text"] == "approved=True"

        # Now start a blocking turn and verify session/cancel aborts it cleanly.
        await send(
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "session/prompt",
                "params": {
                    "sessionId": sid,
                    "prompt": [{"type": "text", "text": "wait_for_cancel"}],
                },
            }
        )
        thought = await recv()
        assert thought["params"]["update"]["sessionUpdate"] == "agent_thought_chunk"
        await send({"jsonrpc": "2.0", "method": "session/cancel", "params": {"sessionId": sid}})
        cancel_res = await recv()
        assert cancel_res["id"] == 4
        assert cancel_res["result"]["stopReason"] == "cancelled"
        await asyncio.wait_for(cancel_observed.wait(), timeout=2.0)
    finally:
        await c2s.put(b"")
        with contextlib.suppress(Exception):
            await asyncio.wait_for(serve_task, timeout=2.0)


def _init_git_workspace(git_ws: Path) -> None:
    import shutil
    import subprocess

    git_ws.mkdir()
    if shutil.which("git"):
        subprocess.run(
            ["git", "init"],
            cwd=str(git_ws),
            stdin=subprocess.DEVNULL,
            capture_output=True,
            check=True,
        )
    else:
        (git_ws / ".git").mkdir()


@pytest.mark.asyncio
async def test_echo_acp_cli_completes_prompt_inside_git_repo(tmp_path: Path) -> None:
    import os

    git_ws = tmp_path / "git_ws"
    await asyncio.to_thread(_init_git_workspace, git_ws)

    empty_data = tmp_path / "empty_data"
    empty_data.mkdir()
    sessions_dir = tmp_path / "acp-sessions"
    child_env = {k: v for k, v in os.environ.items() if k not in {"ECHO_MODEL", "ECHO_MODEL_VALUE"}}
    child_env["ECHO_DATA_DIR"] = str(empty_data)
    argv = [
        sys.executable,
        "-u",
        "-m",
        "runtime.cli",
        "acp",
        "--cwd",
        str(git_ws),
        "--permission-mode",
        "default",
        "--sessions-dir",
        str(sessions_dir),
    ]
    async with AcpClient(argv, cwd=git_ws, env=child_env, request_timeout=20.0) as client:
        await client.initialize(client_name="pytest-git-acp", client_version="1.0.0")
        sess = await client.new_session(cwd=git_ws, mcp_servers=[])
        sid = sess["sessionId"]
        frames = [
            frame
            async for frame in client.prompt_stream(
                sid,
                [{"type": "text", "text": "你好"}],
            )
        ]
        chunks = [
            f["update"]["content"]["text"]
            for f in frames
            if f["kind"] == "update" and f["update"].get("sessionUpdate") == "agent_message_chunk"
        ]
        answer = "".join(chunks)
        assert "Echo AI (Self ACP) 已通过标准 ACP 协议连通" in answer
        assert answer.count("Echo AI (Self ACP) 已通过标准 ACP 协议连通") == 1
        assert "这轮任务没有完成" not in answer
        assert '"reasoning"' not in answer
        assert "这轮任务没有完成" not in answer
        assert answer.count("Echo AI (Self ACP) 已通过标准 ACP 协议连通") == 1
        result = next(f["result"] for f in frames if f["kind"] == "result")
        assert result["stopReason"] == "end_turn"
        await client.close_session(sid)


@pytest.mark.asyncio
async def test_echo_acp_cli_does_not_trigger_auto_parallel_on_role_prompt(
    tmp_path: Path,
) -> None:
    import os

    empty_data = tmp_path / "empty_data"
    empty_data.mkdir()
    workspace = tmp_path / "ws"
    workspace.mkdir()
    sessions_dir = tmp_path / "acp-sessions"
    child_env = {k: v for k, v in os.environ.items() if k not in {"ECHO_MODEL", "ECHO_MODEL_VALUE"}}
    child_env["ECHO_DATA_DIR"] = str(empty_data)
    role_prompt = (
        "你是 Echo 当前选定的角色，由外部自定义 ACP 引擎执行。\n"
        "请先用 read_file 读取 AGENTS.md，并按照以下多个维度的要求并行处理并返回结构化结论：\n"
        + "\n".join(
            f"{i}. 检查模块 {i} 的配置、依赖、边界条件与日志输出，确认无异常；" for i in range(1, 9)
        )
        + "\n\n当前请求：你好，请做一次并行对比测试并汇报。"
    )
    assert len(role_prompt) > 300
    argv = [
        sys.executable,
        "-u",
        "-m",
        "runtime.cli",
        "acp",
        "--cwd",
        str(workspace),
        "--permission-mode",
        "default",
        "--sessions-dir",
        str(sessions_dir),
    ]
    async with AcpClient(argv, cwd=workspace, env=child_env, request_timeout=20.0) as client:
        await client.initialize(client_name="pytest-role-acp", client_version="1.0.0")
        sess = await client.new_session(cwd=workspace, mcp_servers=[])
        sid = sess["sessionId"]
        frames = [
            frame
            async for frame in client.prompt_stream(
                sid,
                [{"type": "text", "text": role_prompt}],
            )
        ]
        answer = "".join(
            f["update"]["content"]["text"]
            for f in frames
            if f["kind"] == "update" and f["update"].get("sessionUpdate") == "agent_message_chunk"
        )
        assert "Echo AI (Self ACP) 已通过标准 ACP 协议连通" in answer
        assert answer.count("Echo AI (Self ACP) 已通过标准 ACP 协议连通") == 1
        assert "这轮任务没有完成" not in answer
        result = next(f["result"] for f in frames if f["kind"] == "result")
        assert result["stopReason"] == "end_turn"
        await client.close_session(sid)


def test_build_acp_stack_uses_custom_models_without_anthropic_key(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import json

    from runtime.cli_acp import _build_acp_stack

    data_dir = tmp_path / "data"
    data_dir.mkdir()
    (data_dir / "custom_models.json").write_text(
        json.dumps(
            {
                "test-provider": {
                    "provider": "openai",
                    "base_url": "http://127.0.0.1:9999/v1",
                    "api_key": "sk-test-only",
                    "models": ["test-custom-model"],
                }
            }
        ),
        encoding="utf-8",
    )
    for var in (
        "ANTHROPIC_API_KEY",
        "ANTHROPIC_AUTH_TOKEN",
        "OPENAI_BASE_URL",
        "ECHO_MODEL",
        "ECHO_MODEL_VALUE",
    ):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("ECHO_DATA_DIR", str(data_dir))

    stack, model = _build_acp_stack(requested_model=None, mock_response=None)
    assert model == "test-custom-model"
    assert stack.planner.planner_model == "test-custom-model"


def test_mount_acp_mcp_servers_registers_and_unregisters_http_tools(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from types import SimpleNamespace

    from runtime.cli_acp import _mount_acp_mcp_servers
    from runtime.execution.suckers.registry import SkillRegistry

    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))
    closed: list[str] = []

    class _FakeHttpMcp:
        def __init__(self, cfg: Any) -> None:
            self.cfg = cfg

        def connect(self) -> None:
            return None

        def list_tools(self) -> list[Any]:
            return [
                SimpleNamespace(
                    name="ping_tool",
                    description="ping",
                    server_name="srv1",
                    input_schema={"type": "object", "properties": {}},
                    annotations=None,
                )
            ]

        def call_tool(self, name: str, args: dict[str, Any]) -> Any:
            return SimpleNamespace(content=[], is_error=False)

        def close(self) -> None:
            closed.append(self.cfg.name)

    monkeypatch.setattr("runtime.adapters.mcp_client.client.HttpMCPClient", _FakeHttpMcp)
    registry = SkillRegistry()
    clients, registered = _mount_acp_mcp_servers(
        registry,
        [
            {
                "name": "srv1",
                "type": "http",
                "url": "http://127.0.0.1:9999/mcp",
                "headers": [{"name": "Authorization", "value": "Bearer tok"}],
            }
        ],
    )
    assert len(clients) == 1
    assert registered and any("ping_tool" in name for name in registered)
    for name in registered:
        assert registry.has(name) is True
        assert registry.unregister(name) is True
        assert registry.has(name) is False
    for client in clients:
        client.close()
    assert closed == ["srv1"]
