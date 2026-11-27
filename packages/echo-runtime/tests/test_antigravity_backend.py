"""Official Google Antigravity CLI (agy) protocol, runtime isolation, routing, and config endpoint tests."""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from types import SimpleNamespace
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
