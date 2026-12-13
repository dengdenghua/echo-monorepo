"""Official Google Antigravity CLI (agy) protocol, runtime isolation, routing, and config endpoint tests."""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi import APIRouter, FastAPI, HTTPException
from fastapi.testclient import TestClient

from runtime.execution import antigravity_account as account
from runtime.execution import antigravity_backend as backend
from runtime.execution import antigravity_quota as quota
from runtime.execution.antigravity_events import (
    AntigravityError,
    AntigravityEvents,
    failure_message,
)
from runtime.execution.engine_packages import releases
from runtime.execution.engine_packages.status import engine_status
from runtime.execution.engines import EngineId, ExecutionPhase, select_execution_route
from runtime.execution.host_mcp_connection import HostMCPConnection
from runtime.memory.threads.event_log import EventLog
from runtime.platform.models import ParsedIntent
from runtime.protocol import Turn
from runtime.protocol.items import TurnParams
from runtime.sensing.gateway import _config_endpoints_antigravity as endpoints
from runtime.sensing.gateway.realtime_execution import TurnExecutionRequest, bind_turn_execution


def test_events_stream_deltas_tools_usage_and_errors():
    reducer = AntigravityEvents(
        tool_names={
            "mcp_echo_read_file": "read_file",
            "mcp__echo__list_dir": "list_dir",
        }
    )
    assert reducer.consume({"event": "init", "model": "gemini-4-neon-high"}) == []

    events: list[dict] = []
    events += reducer.consume(
        {
            "event": "step_update",
            "step_update": {"step_type": "agent_response", "text_delta": "Hello"},
        }
    )
    events += reducer.consume(
        {
            "event": "step_update",
            "step_update": {
                "step_type": "tool",
                "state": "RUNNING",
                "step_index": 1,
                "tool_info": {
                    "call_id": "call-1",
                    "name": "mcp__echo__read_file",
                    "parameters": {"path": "README.md"},
                },
            },
        }
    )
    events += reducer.consume(
        {
            "event": "step_update",
            "step_update": {
                "step_type": "tool",
                "state": "DONE",
                "step_index": 1,
                "tool_info": {
                    "call_id": "call-1",
                    "name": "mcp__echo__read_file",
                    "output": "ok",
                },
            },
        }
    )
    events += reducer.consume(
        {
            "event": "step_update",
            "step_update": {
                "step_type": "tool",
                "state": "RUNNING",
                "tool_id": "call-mcp",
                "tool_name": "call_mcp_tool",
                "tool_info": {"parameters": {"ToolName": "list_dir"}},
            },
        }
    )
    events += reducer.consume(
        {
            "event": "step_update",
            "step_update": {"step_type": "agent_response", "text_delta": " world"},
        }
    )
    events += reducer.consume(
        {
            "event": "result",
            "result": {
                "status": "SUCCESS",
                "usage": {"input_tokens": 14, "output_tokens": 6, "cache_read_tokens": 4},
            },
        }
    )

    assert "".join(e.get("delta", "") for e in events if e["type"] == "text_delta") == "Hello world"
    tool_starts = [e for e in events if e["type"] == "tool_start"]
    assert [t["tool_name"] for t in tool_starts] == ["read_file", "list_dir"]
    tool_ends = [e for e in events if e["type"] == "tool_end"]
    assert len(tool_ends) == 2
    assert events[-1]["completion_receipt"] == {
        "engine": "antigravity",
        "model": "gemini-4-neon-high",
        "tokens": {"input": 14, "output": 6, "cache": {"read": 4, "write": 0}},
    }

    with pytest.raises(AntigravityError, match="回合结束后"):
        reducer.consume(
            {
                "event": "step_update",
                "step_update": {"step_type": "agent_response", "text_delta": "!"},
            }
        )

    with pytest.raises(AntigravityError, match="尚未登录"):
        AntigravityEvents().consume(
            {"event": "error", "message": "401 Unauthorized API_KEY=secret-xyz"}
        )
    assert "secret-xyz" not in failure_message("401 Unauthorized secret-xyz")
    assert "配额" in failure_message("429 RESOURCE_EXHAUSTED")
    assert "切换模型" in failure_message("unknown model foo")

    with pytest.raises(AntigravityError, match="没有返回回答"):
        AntigravityEvents().consume({"event": "result", "result": {"status": "SUCCESS"}})


def test_model_discovery_grouping_and_wire_args(tmp_path, monkeypatch):
    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "local")
    monkeypatch.setattr(backend.Path, "home", lambda: tmp_path)

    fake_bin = tmp_path / "agy.exe"
    fake_bin.write_text("", encoding="utf-8")
    monkeypatch.setattr(backend, "executable", lambda: str(fake_bin))

    models_stdout = """# Available models:
gemini-4-neon-low       Gemini 4 Neon (Low)
gemini-4-neon-medium    Gemini 4 Neon (Medium)
gemini-4-neon-high      Gemini 4 Neon (High)
gemini-4-neon-xhigh     Gemini 4 Neon (XHigh)
gemini-pro-orchestrator-neon  Orchestrator (Neon)
gemini-3.8-flash-medium Gemini 3.8 Flash (Medium)
"""
    monkeypatch.setattr(
        backend.subprocess,
        "run",
        lambda *_a, **_k: SimpleNamespace(returncode=0, stdout=models_stdout),
    )

    assert backend.resolve_model(None) == "auto"
    assert backend.resolve_model("antigravity/gemini-4-neon") == "gemini-4-neon"
    with pytest.raises(AntigravityError, match="Antigravity CLI 模型"):
        backend.resolve_model("codex/gpt-5")
    with pytest.raises(AntigravityError, match="无效"):
        backend.resolve_model("antigravity/--bad")

    catalog = backend.model_catalog()
    assert catalog == [
        "gemini-4-neon",
        "gemini-pro-orchestrator-neon",
        "gemini-3.8-flash",
    ]
    caps = backend.model_capabilities(catalog)
    assert caps["gemini-4-neon"]["reasoning_efforts"] == ["low", "medium", "high", "xhigh"]
    assert caps["gemini-4-neon"]["default_reasoning_effort"] == "medium"
    assert caps["gemini-4-neon"]["context_window"] == backend.ANTIGRAVITY_GEMINI4_CONTEXT_WINDOW
    assert caps["gemini-pro-orchestrator-neon"]["reasoning_efforts"] == []
    assert caps["gemini-3.8-flash"]["context_window"] == backend.ANTIGRAVITY_GEMINI3_CONTEXT_WINDOW

    assert backend._resolve_wire_args("gemini-4-neon", "xhigh") == [
        "--model",
        "gemini-4-neon-xhigh",
    ]
    assert backend._resolve_wire_args("gemini-4-neon", None) == ["--model", "gemini-4-neon-medium"]
    assert backend._resolve_wire_args("gemini-pro-orchestrator-neon", "high") == [
        "--model",
        "gemini-pro-orchestrator-neon",
    ]
    assert backend._resolve_wire_args("auto", "high") == ["--effort", "high"]


def test_temp_runtime_readiness_and_stream_prompt(tmp_path, monkeypatch):
    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "cloud")
    assert backend.inspect_readiness()["reason_code"] == "local_only"

    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "local")
    monkeypatch.setattr(backend, "executable", lambda: None)
    assert backend.inspect_readiness()["reason_code"] == "not_installed"
    assert backend.model_catalog() == []

    sys_rule = backend._write_temp_runtime(
        tmp_path,
        system="Echo system prompt",
        host_mcp=HostMCPConnection(url="http://127.0.0.1:9999/mcp", token="tok-abc"),
        tool_names={"mcp_echo_read_file": "read_file"},
    )
    assert sys_rule.read_text(encoding="utf-8") == "Echo system prompt"
    assert (tmp_path / "AGENTS.md").read_text(encoding="utf-8") == "Echo system prompt"
    mcp_cfg = json.loads((tmp_path / ".agents" / "mcp_config.json").read_text(encoding="utf-8"))
    assert mcp_cfg["mcpServers"]["echo"] == {
        "serverUrl": "http://127.0.0.1:9999/mcp",
        "headers": {"Authorization": "Bearer tok-abc"},
        "tools": {"mcp_echo_read_file": {"eager": True}},
    }
    session_settings = json.loads(
        (tmp_path / ".agents" / "session_settings.json").read_text(encoding="utf-8")
    )
    assert session_settings == {"permissions": {"allow": ["mcp(echo/*)"]}}

    cli = tmp_path / "fake_agy.py"
    cli.write_text(
        """
import json, sys
line = sys.stdin.readline().strip()
payload = json.loads(line)
assert payload == {"event": "user", "message": {"content": "hello"}}
print(json.dumps({"event": "init", "model": "gemini-4-neon-medium"}), flush=True)
print(json.dumps({"event": "step_update", "step_update": {"step_type": "agent_response", "text_delta": "Hi from AGY"}}), flush=True)
print(json.dumps({"event": "result", "result": {"status": "SUCCESS", "usage": {"input_tokens": 5, "output_tokens": 3}}}), flush=True)
""",
        encoding="utf-8",
    )
    monkeypatch.setattr(backend, "executable", lambda: str(cli))
    monkeypatch.setattr(backend, "_build_argv", lambda b, m, e: [sys.executable, b])

    async def collect():
        return [
            event
            async for event in backend.stream_prompt(
                text="hello",
                system="sys",
                model="auto",
                interrupted=lambda: False,
            )
        ]

    events = asyncio.run(collect())
    assert [e["type"] for e in events] == ["text_delta", "react_completed"]
    assert events[0]["delta"] == "Hi from AGY"
    assert events[-1]["completion_receipt"]["engine"] == "antigravity"
    assert events[-1]["completion_receipt"]["model"] == "gemini-4-neon-medium"


def test_engine_routes_package_manifest_and_endpoints(tmp_path, monkeypatch):
    route = select_execution_route(requested_engine=EngineId.ANTIGRAVITY)
    assert route.engine is EngineId.ANTIGRAVITY
    assert route.driver == "antigravity_cli"

    turn = Turn(threadId="t-agy", params=TurnParams(threadId="t-agy", model="auto"))
    turn.execution_workspace_path = str(tmp_path)
    log = EventLog(tmp_path / "events.jsonl")
    log.turn_started(turn.thread_id, turn)
    recorded: list[tuple[str, str]] = []

    async def fake_drive(*_args, **_kwargs):
        snap = EventLog(log.path).replay()[-1].execution
        recorded.append((snap.engine, snap.driver))

    monkeypatch.setattr(
        "runtime.sensing.gateway.realtime_antigravity_backend.drive_antigravity", fake_drive
    )
    execution = bind_turn_execution(
        SimpleNamespace(),
        turn,
        log,
        SimpleNamespace(notify=AsyncMock(), is_turn_interrupted=lambda _id: False),
        object(),
        object(),
        route,
    )
    intent = ParsedIntent(raw="hi", normalized_goal="hi", intent_type="task")
    asyncio.run(
        execution.execute(TurnExecutionRequest(intent, "hi", "auto"), phase=ExecutionPhase.PRIMARY)
    )
    assert recorded == [("antigravity", "antigravity_cli")]

    monkeypatch.setattr(
        "runtime.execution.engine_packages.status.read_release", lambda *_a, **_k: None
    )
    monkeypatch.setattr("runtime.execution.antigravity_backend.executable", lambda: None)
    st = engine_status("antigravity")
    assert st["id"] == "antigravity"
    assert st["name"] == "Antigravity CLI"
    assert st["state"] == "not_installed"
    assert st["supported"] is True

    monkeypatch.setattr(releases, "platform_key", lambda: "win32-x64")

    class _FakeResp:
        content = b"{}"

        @staticmethod
        def raise_for_status():
            return None

        @staticmethod
        def json():
            return {
                "version": "1.5.15",
                "sha512": "a" * 128,
                "url": "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.15/windows-x64/cli_windows_x64.exe",
            }

    class _FakeClient:
        def __init__(self, **_kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def get(self, _url):
            return _FakeResp()

    monkeypatch.setattr(releases.httpx, "Client", _FakeClient)
    latest_info = releases.latest("antigravity")
    assert latest_info["version"] == "1.5.15"
    assert latest_info["integrity"].startswith("sha512-")

    monkeypatch.setattr(
        endpoints,
        "inspect_readiness",
        lambda _scope=None: {
            "available": True,
            "reason_code": None,
            "reason": None,
            "auth_hint": "configured",
        },
    )
    monkeypatch.setattr(endpoints, "engine_observations", lambda _s, _e: {"capability_checks": {}})
    monkeypatch.setattr(endpoints, "login_launch_supported", lambda: True)
    monkeypatch.setattr(endpoints, "model_catalog", lambda: ["gemini-4-neon", "gemini-4-carbon"])
    monkeypatch.setattr(
        endpoints, "model_capabilities", lambda m: {x: {"context_window": 512000} for x in m}
    )
    launch = Mock(return_value={"launched": True, "flow": "official_cli"})
    monkeypatch.setattr(endpoints, "launch_login", launch)

    allowed = False

    def require_admin(_req):
        if not allowed:
            raise HTTPException(403, "admin required")

    app = FastAPI()
    router = APIRouter()
    endpoints._register_antigravity(router, SimpleNamespace(require_admin=require_admin))
    app.include_router(router)
    with TestClient(app) as client:
        status_resp = client.get("/api/config/antigravity/status")
        assert status_resp.status_code == 200
        assert status_resp.json()["available"] is True
        assert status_resp.json()["auth_hint"] == "configured"

        models_resp = client.get("/api/config/antigravity/models")
        assert models_resp.status_code == 200
        assert models_resp.json()["models"] == ["gemini-4-neon", "gemini-4-carbon"]
        assert models_resp.json()["controls"] == {"effort": True, "autocompact": False}

        assert client.post("/api/config/antigravity/login").status_code == 403
        allowed = True
        assert client.post("/api/config/antigravity/login").json() == {
            "launched": True,
            "flow": "official_cli",
        }

    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "cloud")
    with pytest.raises(AntigravityError, match="本机模式"):
        account.launch_login()


def test_antigravity_backend_security_and_cleanup(tmp_path, monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-secret-key")
    monkeypatch.setenv("ECHO_API_TOKEN", "tok-secret")
    monkeypatch.setenv("SAFE_CUSTOM_VAR", "hello")
    env = backend.child_environment()
    assert "OPENAI_API_KEY" not in env
    assert "ECHO_API_TOKEN" not in env
    assert env.get("SAFE_CUSTOM_VAR") == "hello"

    monkeypatch.delenv("ECHO_ANTIGRAVITY_ALLOW_UNSAFE_SKIP_PERMISSIONS", raising=False)
    default_argv = backend._build_argv("agy", "auto", None)
    assert "--dangerously-skip-permissions" not in default_argv

    monkeypatch.setenv("ECHO_ANTIGRAVITY_ALLOW_UNSAFE_SKIP_PERMISSIONS", "1")
    opt_in_argv = backend._build_argv("agy", "auto", None)
    assert "--dangerously-skip-permissions" in opt_in_argv

    cli = tmp_path / "fake_agy_cleanup.py"
    cli.write_text(
        """
import json, sys
_ = sys.stdin.readline()
print(json.dumps({"event": "step_update", "step_update": {"step_type": "agent_response", "text_delta": "ok"}}), flush=True)
print(json.dumps({"event": "result", "result": {"status": "SUCCESS"}}), flush=True)
""",
        encoding="utf-8",
    )
    monkeypatch.setattr(backend, "executable", lambda: str(cli))
    monkeypatch.setattr(
        backend,
        "inspect_readiness",
        lambda _scope=None: {"available": True, "reason_code": None, "reason": None},
    )
    monkeypatch.setattr(backend, "_build_argv", lambda b, m, e: [sys.executable, b])

    unlinked: list[str] = []
    orig_unlink = Path.unlink

    def spy_unlink(self: Path, missing_ok: bool = False) -> None:
        unlinked.append(self.name)
        orig_unlink(self, missing_ok=missing_ok)

    monkeypatch.setattr(Path, "unlink", spy_unlink)

    async def run_stream():
        return [
            event
            async for event in backend.stream_prompt(
                text="hi",
                system="sys",
                model="auto",
                interrupted=lambda: False,
                host_mcp=HostMCPConnection(url="http://127.0.0.1:9999/mcp", token="tok"),
                tool_names={"mcp_echo_read_file": "read_file"},
            )
        ]

    events = asyncio.run(run_stream())
    assert events[-1]["type"] == "react_completed"
    assert "mcp_config.json" in unlinked
    assert "session_settings.json" in unlinked


def test_antigravity_events_unwrap_mcp_arguments_and_error_states():
    reducer = AntigravityEvents(tool_names={"mcp_echo_call_agent": "call_agent"})
    started = reducer.consume(
        {
            "event": "step_update",
            "step_update": {
                "step_type": "tool",
                "state": "ACTIVE",
                "step_index": 4,
                "tool_name": "call_mcp_tool",
                "tool_info": {
                    "name": "call_mcp_tool",
                    "parameters": {
                        "ServerName": "echo",
                        "ToolName": "call_agent",
                        "Arguments": {"agent_id": "kane", "prompt": "check deps"},
                    },
                },
            },
        }
    )
    assert started == [
        {
            "type": "tool_start",
            "tool_name": "call_agent",
            "tool_call_id": "step-4",
            "input_preview": {"agent_id": "kane", "prompt": "check deps"},
        }
    ]
    failed = reducer.consume(
        {
            "event": "step_update",
            "step_update": {
                "step_type": "tool",
                "state": "ERROR",
                "step_index": 4,
                "tool_name": "call_mcp_tool",
                "tool_info": {
                    "name": "call_mcp_tool",
                    "error": {"type": "TOOL_ERROR", "message": "user denied permission"},
                },
            },
        }
    )
    assert len(failed) == 1
    assert failed[0]["type"] == "tool_end"
    assert failed[0]["success"] is False
    assert failed[0]["status"] == "error"
    assert "user denied permission" in failed[0]["output_preview"]

    with pytest.raises(AntigravityError, match="权限被拒绝"):
        AntigravityEvents().consume(
            {
                "event": "result",
                "result": {"status": "SUCCESS", "denied_actions": [{"action": "mcp"}]},
            }
        )


def test_antigravity_model_discovery_does_not_cache_transient_failure(tmp_path, monkeypatch):
    fake_cli = tmp_path / "agy_bin.py"
    fake_cli.write_text("# agy", encoding="utf-8")
    monkeypatch.setattr(backend, "executable", lambda: str(fake_cli))
    monkeypatch.setattr(backend, "_settings_path", lambda: tmp_path / "missing_settings.json")

    calls = 0

    def fake_run(*_args, **_kwargs):
        nonlocal calls
        calls += 1
        if calls == 1:
            return SimpleNamespace(returncode=1, stdout="", stderr="temporary error")
        return SimpleNamespace(
            returncode=0,
            stdout="gemini-4-neon  Gemini 4 Neon\n",
        )

    monkeypatch.setattr(backend.subprocess, "run", fake_run)
    backend._discover_from_signature.cache_clear()
    try:
        first_specs = backend._catalog_specs()
        assert first_specs == backend.ANTIGRAVITY_DEFAULT_CATALOG
        second_models = backend.model_catalog()
        assert second_models == ["gemini-4-neon"]
        assert backend.model_catalog() == ["gemini-4-neon"]
        assert calls == 2
    finally:
        backend._discover_from_signature.cache_clear()


def test_antigravity_quota_parsing_cache_and_endpoint(tmp_path, monkeypatch):
    fake_cli = tmp_path / "agy.exe"
    fake_cli.write_text("# agy", encoding="utf-8")
    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "local")
    monkeypatch.setattr(quota, "executable", lambda: str(fake_cli))
    monkeypatch.setattr(
        quota,
        "inspect_readiness",
        lambda _scope=None: {"available": True, "reason_code": None, "reason": None},
    )

    usage_json = json.dumps(
        {
            "status": "SUCCESS",
            "command": {
                "name": "usage",
                "data": {
                    "groups": [
                        {
                            "name": "Gemini Models",
                            "description": "Gemini 4 Neon",
                            "buckets": [
                                {
                                    "id": "gemini-weekly",
                                    "name": "Weekly Limit Remaining",
                                    "window": "weekly",
                                    "remaining_fraction": 0.8747,
                                    "reset_time": "2026-11-30T20:04:43Z",
                                },
                                {
                                    "id": "gemini-5h",
                                    "name": "Five Hour Limit Remaining",
                                    "window": "5h",
                                    "remaining_fraction": 0.9838,
                                    "reset_time": "2026-11-25T06:37:40Z",
                                },
                            ],
                        },
                        {
                            "name": "Claude and GPT models",
                            "buckets": [
                                {
                                    "id": "3p-5h",
                                    "name": "Five Hour Limit Remaining",
                                    "window": "5h",
                                    "remaining_fraction": 1.0,
                                    "reset_time": "2026-11-25T07:05:11Z",
                                },
                            ],
                        },
                    ]
                },
            },
        }
    )
    credits_json = json.dumps(
        {
            "status": "SUCCESS",
            "command": {"name": "credits", "data": {"remaining_credits": 250}},
        }
    )

    seen_commands: list[str] = []

    def fake_run(cmd, **_kwargs):
        slash = cmd[2]
        seen_commands.append(slash)
        if slash == "/usage":
            return SimpleNamespace(returncode=0, stdout=usage_json)
        return SimpleNamespace(returncode=0, stdout=credits_json)

    monkeypatch.setattr(quota.subprocess, "run", fake_run)
    quota.clear_quota_cache()
    try:
        first = quota.fetch_quota()
        assert first["available"] is True
        assert first["remaining_credits"] == 250
        assert [g["id"] for g in first["groups"]] == ["gemini", "third_party"]
        # Sorted 5h before weekly inside each group
        assert [b["window"] for b in first["groups"][0]["buckets"]] == ["5h", "weekly"]
        assert [b["remaining_percent"] for b in first["groups"][0]["buckets"]] == [98.4, 87.5]

        # Cached call avoids re-spawning the CLI
        second = quota.fetch_quota()
        assert second["remaining_credits"] == 250
        assert len(seen_commands) == 2

        # Endpoint honors force=true
        app = FastAPI()
        router = APIRouter()
        endpoints._register_antigravity(router, SimpleNamespace(require_admin=lambda _r: None))
        app.include_router(router)
        with TestClient(app) as client:
            resp = client.get("/api/config/antigravity/quota?force=true")
            assert resp.status_code == 200
            body = resp.json()
            assert body["available"] is True
            assert body["groups"][0]["id"] == "gemini"
        assert len(seen_commands) == 4
    finally:
        quota.clear_quota_cache()


def test_codebuddy_tool_result_preview_never_truncates_json_mid_object():
    from runtime.execution.codebuddy_events import tool_result_preview

    long_receipt = {
        "agent_id": "deps-auditor",
        "success": True,
        "status": "completed",
        "session_id": "sub_1234",
        "output": "## Core Deps\n" + ("- dependency item description line\n" * 120),
    }
    preview = tool_result_preview(
        [{"type": "inputText", "text": json.dumps(long_receipt, ensure_ascii=False)}]
    )
    assert len(preview) <= 2000
    parsed = json.loads(preview)
    assert parsed["agent_id"] == "deps-auditor"
    assert parsed["success"] is True
    assert parsed["session_id"] == "sub_1234"
    assert parsed["output"].endswith("…")

    parallel_envelope = {
        "ok": True,
        "partial": False,
        "total": 2,
        "success_count": 2,
        "successes": [
            {"agent_id": "deps-auditor", "output": "x" * 1800},
            {"agent_id": "docs-analyst", "output": "y" * 1800},
        ],
        "results": [
            {"agent_id": "deps-auditor", "output": "x" * 1800},
            {"agent_id": "docs-analyst", "output": "y" * 1800},
        ],
    }
    parallel_preview = tool_result_preview(
        [{"type": "inputText", "text": json.dumps(parallel_envelope)}]
    )
    assert len(parallel_preview) <= 2000
    parsed_parallel = json.loads(parallel_preview)
    assert parsed_parallel["ok"] is True
    assert parsed_parallel["total"] == 2


def test_antigravity_system_and_codex_instructions_advertise_parallel_virtual_subagents(
    tmp_path, monkeypatch
):
    from runtime.execution.antigravity_roles import _build_antigravity_system
    from runtime.execution.request import ExecutionRequest, ExecutionResources, ExecutionTask
    from runtime.platform.process.session import Session

    agent = SimpleNamespace(agent_id="eve", display_name="Eve", soul="Eve soul")
    monkeypatch.setattr(
        "runtime.execution.tool_engine.role_instructions.compose_role_instructions",
        lambda *_a, **_kw: "ROLE_BASE",
    )
    permissions = SimpleNamespace(allows_read=lambda *_: True, writable_roots=(tmp_path,))
    task = ExecutionTask(
        task_id="turn-1",
        thread_id="thread-1",
        actor_id="u1",
        tenant_id="t1",
        goal="派发2个并行子代理调研",
        execution_engine="antigravity",
        permissions=permissions,
        resources=ExecutionResources(token_target=1000, usd_target=1.0, deadline=9999999999.0),
    )
    req = ExecutionRequest(task, "派发2个并行子代理调研")
    sess = Session(
        actor="u1",
        agent=agent,
        thread_id="thread-1",
        conversation_id="thread-1",
        turn_id="turn-1",
        metadata={},
    )
    broker = SimpleNamespace(
        catalog=SimpleNamespace(names=("read_file", "call_agent", "call_agent_parallel"))
    )
    stack = SimpleNamespace(executor=SimpleNamespace(registry=None))

    prompt = _build_antigravity_system(
        stack,
        agent,
        request=req,
        session=sess,
        context={},
        workspace=tmp_path,
        tool_free=False,
        broker=broker,
        writable=True,
    )
    assert "call_agent_parallel" in prompt
    assert 'specs=[{"agent_id"' in prompt
    assert "Antigravity 内置隐藏子代理工具" in prompt

    single_only_broker = SimpleNamespace(catalog=SimpleNamespace(names=("read_file", "call_agent")))
    single_prompt = _build_antigravity_system(
        stack,
        agent,
        request=req,
        session=sess,
        context={},
        workspace=tmp_path,
        tool_free=False,
        broker=single_only_broker,
        writable=True,
    )
    assert "call_agent" in single_prompt
    assert "call_agent_parallel" not in single_prompt

    eve_registry = json.loads(
        (
            Path(__file__).resolve().parents[1]
            / "agents"
            / "eve"
            / "agent-core"
            / "tool-registry.jsonc"
        ).read_text(encoding="utf-8")
    )
    assert "call_agent_parallel" in eve_registry["private_skills"]


def test_host_mcp_bridge_normalizes_mcp_echo_prefix_and_validates_lifecycle_task_id(tmp_path):
    from uuid import uuid4

    from runtime.execution.request import ExecutionRequest, ExecutionResources, ExecutionTask
    from runtime.execution.tool_engine.host_mcp import HostMCPBridge
    from runtime.memory.journal import SubToolStartEvent
    from runtime.platform.models import TaskId
    from runtime.platform.process.session import Session

    tid = TaskId(uuid4())
    ev = SubToolStartEvent(
        task_id=tid,
        role_id="reviewer",
        tool_call_id="c1",
        tool_name="read_file",
        iteration=1,
    )
    assert str(ev.task_id) == str(tid)

    invoked: list[str] = []

    async def fake_invoke(name: str, _args: dict, **_kw):
        invoked.append(name)
        return {"success": True, "contentItems": [{"type": "inputText", "text": "ok"}]}

    permissions = SimpleNamespace(allows_read=lambda *_: True, writable_roots=(tmp_path,))
    task = ExecutionTask(
        task_id="turn-1",
        thread_id="thread-1",
        actor_id="u1",
        tenant_id="t1",
        goal="check",
        permissions=permissions,
        resources=ExecutionResources(token_target=1000, usd_target=1.0, deadline=9999999999.0),
    )
    agent = SimpleNamespace(agent_id="eve")
    sess = Session(
        actor="u1",
        agent=agent,
        thread_id="thread-1",
        conversation_id="thread-1",
        turn_id="turn-1",
        metadata={"tenant_id": "t1"},
    )
    broker = SimpleNamespace(
        catalog=SimpleNamespace(names=("call_agent_parallel", "call_agent"), specs=()),
        bind_inner_scope=lambda **_kw: None,
        _interrupted=lambda: False,
        invoke=fake_invoke,
    )
    bridge = HostMCPBridge(broker, ExecutionRequest(task, "check"), sess)
    res = asyncio.run(
        bridge.call_tool(
            SimpleNamespace(request_id="req-1"),
            SimpleNamespace(name="mcp_echo_call_agent_parallel", arguments={"specs": []}),
        )
    )
    assert res.is_error is False
    assert invoked == ["call_agent_parallel"]


def test_antigravity_run_role_sync_mirrors_sub_tool_events_to_journal(tmp_path, monkeypatch):
    from uuid import uuid4

    from runtime.execution import antigravity_roles as agy_roles
    from runtime.execution.request import (
        ExecutionRequest,
        ExecutionResources,
        ExecutionTask,
        execution_request_scope,
    )
    from runtime.platform.models import TaskId
    from runtime.platform.process.session import Session, session_scope

    written: list[Any] = []
    fake_journal = SimpleNamespace(write=written.append)
    parent_task_id = str(uuid4())
    permissions = SimpleNamespace(allows_read=lambda *_: True, writable_roots=(tmp_path,))
    parent_task = ExecutionTask(
        task_id=parent_task_id,
        thread_id="thread-1",
        actor_id="u1",
        tenant_id="t1",
        goal="audit deps",
        execution_engine=None,
        permissions=permissions,
        resources=ExecutionResources(token_target=1000, usd_target=1.0, deadline=9999999999.0),
    )
    agent = SimpleNamespace(agent_id="explorer", capabilities={}, model="auto")
    sess = Session(
        actor="u1",
        agent=agent,
        thread_id="thread-1",
        conversation_id="thread-1",
        turn_id=parent_task_id,
        metadata={
            "tenant_id": "t1",
            "workspace_path": str(tmp_path),
            "journal": fake_journal,
            "task_id": TaskId(parent_task_id),
            "subagent_agent_id": "deps-auditor",
            "subagent_codename": "deps-auditor",
        },
    )

    async def fake_stream_role(*_a, **_kw):
        yield {
            "type": "tool_start",
            "tool_call_id": "call-1",
            "tool_name": "read_file",
            "input_preview": {"path": "pyproject.toml"},
        }
        yield {
            "type": "tool_end",
            "tool_call_id": "call-1",
            "tool_name": "read_file",
            "success": True,
            "output_preview": "[project]\nname='echo'",
        }
        yield {"type": "text_delta", "delta": "Checked pyproject.toml"}
        yield {"type": "react_completed", "success": True}

    monkeypatch.setattr(agy_roles, "stream_role", fake_stream_role)
    stack = SimpleNamespace(journal=fake_journal)
    with execution_request_scope(ExecutionRequest(parent_task, "audit deps")), session_scope(sess):
        result = agy_roles.run_role_sync(
            stack,
            agent,
            "check pyproject",
            context={"requested_agent_id": "deps-auditor"},
            interrupted=lambda: False,
        )

    assert result == "Checked pyproject.toml"
    event_types = [getattr(ev, "event_type", None) for ev in written]
    assert event_types == ["sub_tool_start", "sub_tool_end"]
    assert written[0].tool_name == "read_file"
    assert written[0].agent_id == "deps-auditor"
    assert str(written[0].task_id) == parent_task_id


def test_antigravity_login_status_probe_and_browser_oauth_launch(tmp_path, monkeypatch):
    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "local")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setattr(backend.Path, "home", lambda: tmp_path)

    fake_bin = tmp_path / "agy.exe"
    fake_bin.write_text("binary", encoding="utf-8")
    monkeypatch.setattr(backend, "executable", lambda: str(fake_bin))
    monkeypatch.setattr(account, "executable", lambda: str(fake_bin))
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))

    # Signed in via `agy login --status` even when settings.json does not exist
    backend.clear_login_status_cache()
    monkeypatch.setattr(
        backend.subprocess,
        "run",
        lambda cmd, **_kw: SimpleNamespace(
            returncode=0,
            stdout="Signed in as user@example.com (Google OAuth).\n",
            stderr="",
        ),
    )
    ready_signed = backend.inspect_readiness()
    assert ready_signed["available"] is True
    assert ready_signed["authenticated"] is True
    assert ready_signed["auth_hint"] == "oauth"
    assert ready_signed["account"] == "user@example.com"

    # Explicit logout / unauthenticated returns not_signed_in
    backend.clear_login_status_cache()
    monkeypatch.setattr(
        backend.subprocess,
        "run",
        lambda cmd, **_kw: SimpleNamespace(returncode=1, stdout="", stderr="Not signed in"),
    )
    ready_out = backend.inspect_readiness()
    assert ready_out["authenticated"] is False
    assert ready_out["auth_hint"] == "not_signed_in"
    assert ready_out["account"] is None

    # launch_login invokes `agy login` directly rather than opening interactive PowerShell CLI
    spawned: list[list[str]] = []

    class _FakeProc:
        pass

    monkeypatch.setattr(
        account.subprocess,
        "Popen",
        lambda argv, **_kw: spawned.append(list(argv)) or _FakeProc(),
    )
    res = account.launch_login()
    assert res == {"launched": True, "flow": "official_browser_oauth"}
    assert spawned == [[str(fake_bin), "login"]]

    backend.clear_login_status_cache()
