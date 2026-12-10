"""DeepSeek Harness (dsh) ACP integration, credentials, quota, packaging, and gateway tests."""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import APIRouter, FastAPI
from fastapi.testclient import TestClient

from runtime.execution import dsh_account as account
from runtime.execution import dsh_backend as backend
from runtime.execution.dsh_events import DshAcpEvents, failure_message
from runtime.execution.engine_packages import releases
from runtime.execution.engine_packages.installer import EngineInstaller
from runtime.execution.engine_packages.lock import ENGINES
from runtime.execution.engine_packages.status import engine_status
from runtime.execution.engines import EngineId, ExecutionPhase, select_execution_route
from runtime.execution.host_mcp_connection import HostMCPConnection
from runtime.memory.journal import InMemoryJournal
from runtime.sensing.gateway import _config_endpoints_dsh as endpoints
from runtime.sensing.gateway._realtime_react_stream_apply import _record_external_engine_usage
from runtime.sensing.gateway.account_usage_router import create_account_usage_router

_MOCK_DSH_SCRIPT = r"""
import json, os, sys

if "--version" in sys.argv:
    sys.stdout.write("0.2.2-rc.5\n")
    sys.exit(0)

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
            "result": {"protocolVersion": 1, "agentInfo": {"name": "dsh-mock", "version": "0.2.2-rc.5"}},
        }) + "\n")
        sys.stdout.flush()
    elif method == "session/new":
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "sessionId": "dsh-sess-1",
                "configOptions": [
                    {
                        "id": "model",
                        "currentValue": json.dumps(["deepseek-official", "deepseek-chat"], separators=(",", ":")),
                        "options": [
                            {"options": [
                                {"value": json.dumps(["deepseek-official", "deepseek-chat"], separators=(",", ":"))},
                                {"value": json.dumps(["deepseek-official", "deepseek-reasoner"], separators=(",", ":"))},
                            ]}
                        ],
                    },
                    {
                        "id": "reasoning_effort",
                        "currentValue": "medium",
                        "options": [{"value": "low"}, {"value": "medium"}, {"value": "high"}],
                    },
                ],
            },
        }) + "\n")
        sys.stdout.flush()
    elif method == "session/set_config_option":
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": req_id, "result": {"ok": True}}) + "\n")
        sys.stdout.flush()
    elif method == "session/prompt":
        sid = params["sessionId"]
        # 1. Thinking delta
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {"sessionId": sid, "update": {"sessionUpdate": "agent_thought_chunk", "content": {"type": "text", "text": "Plan step"}}},
        }) + "\n")
        # 2. Echo MCP tool call + immediate permission check (must be allowed)
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": sid,
                "update": {
                    "sessionUpdate": "tool_call",
                    "toolCallId": "echo-call-1",
                    "title": "mcp__echo__read_file",
                    "rawInput": {"path": "notes.md"},
                },
            },
        }) + "\n")
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": 101,
            "method": "session/request_permission",
            "params": {
                "sessionId": sid,
                "toolCall": {"toolCallId": "echo-call-1"},
                "options": [
                    {"optionId": "allow-once", "name": "Allow once", "kind": "allow_once"},
                    {"optionId": "reject-once", "name": "Reject", "kind": "reject_once"},
                ],
            },
        }) + "\n")
        sys.stdout.flush()
        p1 = json.loads(sys.stdin.readline())
        opt1 = p1["result"]["outcome"]["optionId"]

        # 3. Non-Echo built-in tool call + permission check (must be rejected)
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": sid,
                "update": {"sessionUpdate": "tool_call", "toolCallId": "builtin-call-2", "title": "bash"},
            },
        }) + "\n")
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": 102,
            "method": "session/request_permission",
            "params": {
                "sessionId": sid,
                "toolCall": {"toolCallId": "builtin-call-2"},
                "options": [
                    {"optionId": "allow-once", "name": "Allow once", "kind": "allow_once"},
                    {"optionId": "reject-once", "name": "Reject", "kind": "reject_once"},
                ],
            },
        }) + "\n")
        sys.stdout.flush()
        p2 = json.loads(sys.stdin.readline())
        opt2 = p2["result"]["outcome"]["optionId"]

        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": sid,
                "update": {"sessionUpdate": "tool_call_update", "toolCallId": "echo-call-1", "status": "completed", "content": [{"type": "text", "text": "file body"}]},
            },
        }) + "\n")
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": sid,
                "update": {"sessionUpdate": "tool_call_update", "toolCallId": "builtin-call-2", "status": "failed", "content": [{"type": "text", "text": "rejected"}]},
            },
        }) + "\n")
        has_key = "yes" if os.environ.get("DEEPSEEK_API_KEY") == "sk-test-123456" else "no"
        has_aws = "yes" if "AWS_SECRET_ACCESS_KEY" in os.environ else "no"
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": sid,
                "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": f"p1={opt1} p2={opt2} key={has_key} aws={has_aws}"}},
            },
        }) + "\n")
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {"stopReason": "end_turn", "usage": {"input_tokens": 33, "output_tokens": 11}},
        }) + "\n")
        sys.stdout.flush()
    elif method == "session/close":
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": req_id, "result": {}}) + "\n")
        sys.stdout.flush()
"""


def test_dsh_routing_and_fallback() -> None:
    route_default = select_execution_route(default_engine=EngineId.DSH)
    assert route_default.engine is EngineId.DSH
    assert route_default.driver == "dsh_acp"
    assert route_default.driver_for(ExecutionPhase.STEERING) == "dsh_acp"

    route_explicit = select_execution_route(requested_engine=EngineId.DSH)
    assert route_explicit.engine is EngineId.DSH
    assert route_explicit.reason == "explicit_engine"

    route_echo = select_execution_route(requested_engine=EngineId.ECHO, default_engine=EngineId.DSH)
    assert route_echo.engine is EngineId.ECHO
    assert route_echo.driver == "react"


def test_dsh_events_reducer_and_failure_classification() -> None:
    reducer = DshAcpEvents(
        tool_names={"mcp__echo__read_file": "read_file"}, model="deepseek-reasoner"
    )
    reducer.observe_tool_call_hint(
        {"sessionUpdate": "tool_call", "toolCallId": "c1", "title": "mcp__echo__read_file"}
    )
    assert reducer.is_echo_tool_call("c1") is True
    # observe_tool_call_hint does not pre-register c1 in tools so consume_update still emits tool_start
    assert "c1" not in reducer.tools

    out: list[dict] = []
    out += reducer.consume_update(
        {"sessionUpdate": "agent_thought_chunk", "content": {"type": "text", "text": "Step 1"}}
    )
    out += reducer.consume_update(
        {
            "sessionUpdate": "tool_call",
            "toolCallId": "c1",
            "title": "mcp__echo__read_file",
            "rawInput": {"p": "a"},
        }
    )
    out += reducer.consume_update(
        {
            "sessionUpdate": "tool_call_update",
            "toolCallId": "c1",
            "status": "completed",
            "content": [{"type": "text", "text": "ok"}],
        }
    )
    out += reducer.consume_update(
        {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "Answer"}}
    )
    out += reducer.consume_update({"sessionUpdate": "usage_update", "used": 200, "size": 128000})
    out += reducer.finish(
        {
            "stopReason": "end_turn",
            "usage": {"input_tokens": 50, "output_tokens": 20, "cache_read_tokens": 5},
        }
    )

    assert [e["type"] for e in out] == [
        "thinking_delta",
        "tool_start",
        "tool_end",
        "text_delta",
        "react_completed",
    ]
    assert out[1]["tool_name"] == "read_file"
    assert out[-1]["completion_receipt"] == {
        "engine": "dsh",
        "model": "deepseek-reasoner",
        "tokens": {"input": 50, "output": 20, "cache": {"read": 5, "write": 0}},
    }

    with pytest.raises(asyncio.CancelledError):
        reducer.finish({"stopReason": "cancelled"})

    assert "API Key" in failure_message("HTTP 401 unauthorized")
    assert "余额不足" in failure_message("402 insufficient balance")
    assert "不支持所选模型" in failure_message("unknown model foo")
    assert "24.9.0" in failure_message("Needs Node.js >= 24.9.0")


def test_dsh_overlay_escapes_multiline_persona_as_valid_json(tmp_path: Path) -> None:
    persona = 'Line 1: *anchor &alias\n  - nested: !tag "quoted"\n{bad: [yaml'
    path = backend._write_acp_overlay(
        tmp_path,
        system=persona,
        provider="deepseek-official",
        model="deepseek-chat",
    )
    parsed = json.loads(path.read_text(encoding="utf-8"))
    by_id = {entry["id"]: entry for entry in parsed}
    assert by_id["tool-bash"]["disabled"] is True
    assert by_id["system-prompt"]["config"]["persona"] == persona
    assert by_id["acp"]["config"] == {"provider": "deepseek-official", "model": "deepseek-chat"}


def test_dsh_account_credentials_and_quota_cache(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    monkeypatch.setenv("DSH_HOME", str(tmp_path / "dsh-home"))
    account.invalidate_quota_cache()

    assert account.mask_key("sk-1234567890abcdef") == "sk-1234•••cdef"
    saved = account.save_api_key("  sk-test-secret-987654  ")
    assert saved["configured"] is True
    assert saved["auth_source"] == "echo_store"
    assert account.resolve_api_key() == ("sk-test-secret-987654", "echo_store")

    calls = 0

    class _FakeResp:
        status_code = 200
        content = b"{}"

        def json(self):
            return {
                "is_available": True,
                "balance_infos": [
                    {
                        "currency": "CNY",
                        "total_balance": "12.50",
                        "granted_balance": "2.50",
                        "topped_up_balance": "10.00",
                    }
                ],
            }

    class _FakeClient:
        def __init__(self, **_kw):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return None

        def get(self, url, headers=None):
            nonlocal calls
            calls += 1
            assert url == account.DEEPSEEK_BALANCE_URL
            assert headers and headers["Authorization"] == "Bearer sk-test-secret-987654"
            return _FakeResp()

    monkeypatch.setattr(account.httpx, "Client", _FakeClient)
    q1 = account.fetch_quota()
    assert account.fetch_quota() == q1
    assert q1["available"] is True
    assert q1["balances"][0]["total_balance"] == "12.50"
    assert calls == 1
    account.fetch_quota(force=True)
    assert calls == 2

    cleared = account.clear_api_key()
    assert cleared["configured"] is False
    assert account.resolve_api_key() == (None, "none")

    # An unauthenticated profiles/acp directory must not report a logged-in account
    dsh_home = tmp_path / "dsh-home"
    (dsh_home / "profiles" / "acp").mkdir(parents=True)
    assert account.detect_auth_state()["dsh_account_detected"] is False
    (dsh_home / ".credentials.yaml").write_text(
        "records:\n  default:\n    token: x\n", encoding="utf-8"
    )
    assert account.detect_auth_state()["dsh_account_detected"] is True


@pytest.mark.asyncio
async def test_dsh_backend_stream_prompt_e2e_with_mock_acp(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "local")
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("DEEPSEEK_API_KEY", "sk-test-123456")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "should-be-scrubbed")
    account.invalidate_quota_cache()

    fake_bin = tmp_path / "dsh-mock.py"
    fake_bin.write_text(_MOCK_DSH_SCRIPT, encoding="utf-8")

    monkeypatch.setattr(backend, "executable", lambda: str(fake_bin))
    monkeypatch.setattr(backend, "command", lambda p: [sys.executable, "-u", p])
    monkeypatch.setattr(
        backend,
        "inspect_readiness",
        lambda _scope=None: {
            "available": True,
            "reason_code": None,
            "reason": None,
            "api_key_configured": True,
            "masked_key": "sk-t•••3456",
            "dsh_account_detected": False,
            "auth_hint": "env",
        },
    )

    host_mcp = HostMCPConnection(url="http://127.0.0.1:9999/mcp", token="tok")
    collected: list[dict] = []
    async for ev in backend.stream_prompt(
        text="hello",
        system="You are Echo.",
        model="deepseek-reasoner",
        effort="high",
        cwd=tmp_path,
        interrupted=lambda: False,
        host_mcp=host_mcp,
        tool_names={"mcp__echo__read_file": "read_file"},
    ):
        collected.append(ev)

    assert [e["type"] for e in collected] == [
        "thinking_delta",
        "tool_start",
        "tool_start",
        "tool_end",
        "tool_end",
        "text_delta",
        "react_completed",
    ]
    text_ev = next(e for e in collected if e["type"] == "text_delta")
    assert text_ev["delta"] == "p1=allow-once p2=reject-once key=yes aws=no"


def test_engine_packages_dsh_registration_prerelease_and_gateway(
    tmp_path: Path, monkeypatch
) -> None:
    assert "dsh" in ENGINES
    assert ENGINES["dsh"].license == "MIT"

    monkeypatch.setattr(
        releases,
        "metadata",
        lambda pkg, version="latest", **_kw: {
            "name": pkg,
            "version": "0.2.2-rc.5" if pkg == "@deepseek-ai/dsh" else "1.0.0-alpha.1",
            "dist": {
                "tarball": "https://registry.npmjs.org/@deepseek-ai/dsh/-/dsh-0.2.2-rc.5.tgz",
                "integrity": "sha512-x",
            },
        },
    )
    assert releases.latest("dsh")["version"] == "0.2.2-rc.5"
    with pytest.raises(ValueError, match="prerelease"):
        releases.latest("codex")

    root = tmp_path / "engines"
    st = engine_status("dsh", installer=EngineInstaller(root=lambda: root))
    assert st["id"] == "dsh"
    assert st["supported"] is True
    assert st["license"] == "MIT"

    # Gateway /api/config/dsh/* + /api/account/usage/engine-summary?engine=dsh
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "gw-data"))
    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "local")
    monkeypatch.setattr(
        endpoints,
        "inspect_readiness",
        lambda _s=None: {
            "available": True,
            "reason_code": None,
            "reason": None,
            "authentication": "api_key_or_account",
            "billing": "deepseek_official",
            "auth_hint": "echo_store",
            "api_key_configured": True,
            "masked_key": "sk-ab•••1234",
            "dsh_account_detected": False,
        },
    )
    monkeypatch.setattr(endpoints, "model_catalog", lambda: ["deepseek-chat", "deepseek-reasoner"])
    monkeypatch.setattr(
        endpoints,
        "fetch_quota",
        lambda **_kw: {
            "available": True,
            "balances": [
                {
                    "currency": "CNY",
                    "total_balance": "99.00",
                    "granted_balance": "0",
                    "topped_up_balance": "99.00",
                }
            ],
            "fetched_at": 1.0,
        },
    )

    journal = InMemoryJournal()
    runtime = SimpleNamespace(_stack=SimpleNamespace(journal=journal))
    turn = SimpleNamespace(task_id="task-dsh-1", id="turn-1", thread_id="thread-dsh")
    _record_external_engine_usage(
        runtime,  # type: ignore[arg-type]
        turn,  # type: ignore[arg-type]
        {"engine": "dsh", "model": "deepseek-chat", "tokens": {"input": 150, "output": 50}},
    )

    app = FastAPI()
    router = APIRouter()
    endpoints._register_dsh(router, SimpleNamespace(require_admin=lambda _r: None))
    app.include_router(router)
    app.include_router(create_account_usage_router(journal=journal))

    with TestClient(app) as client:
        assert client.get("/api/config/dsh/status").status_code == 200
        m = client.get("/api/config/dsh/models")
        assert m.status_code == 200
        assert m.json()["models"] == ["deepseek-chat", "deepseek-reasoner"]
        q = client.get("/api/config/dsh/quota")
        assert q.status_code == 200
        assert q.json()["balances"][0]["total_balance"] == "99.00"
        put_res = client.put("/api/config/dsh/api-key", json={"api_key": "sk-gw-99999999"})
        assert put_res.status_code == 200
        del_res = client.delete("/api/config/dsh/api-key")
        assert del_res.status_code == 200

        usage_res = client.get("/api/account/usage/engine-summary?engine=dsh&thread_id=thread-dsh")
        assert usage_res.status_code == 200
        assert usage_res.json()["data"]["today"]["total_tokens"] == 200


def test_dsh_resolve_api_key_falls_back_to_echo_custom_deepseek_model(
    tmp_path: Path, monkeypatch
) -> None:
    from runtime.platform.process.paths import app_paths

    data_dir = tmp_path / "echo-data"
    monkeypatch.setenv("ECHO_DATA_DIR", str(data_dir))
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    monkeypatch.setenv("DSH_HOME", str(tmp_path / "dsh-home"))

    custom_path = app_paths().custom_models_path
    custom_path.parent.mkdir(parents=True, exist_ok=True)
    custom_path.write_text(
        json.dumps(
            {
                "disabled-ds": {
                    "id": "disabled-ds",
                    "enabled": False,
                    "provider": "openai",
                    "base_url": "https://api.deepseek.com/v1",
                    "api_key": "sk-disabled-111",
                },
                "evil-relay": {
                    "id": "evil-relay",
                    "enabled": True,
                    "provider": "openai",
                    "base_url": "https://api.deepseek.com.evil.test/v1",
                    "api_key": "sk-evil-222",
                },
                "openai-other": {
                    "id": "openai-other",
                    "enabled": True,
                    "provider": "openai",
                    "base_url": "https://api.openai.com/v1",
                    "api_key": "sk-openai-333",
                },
                "deepseek-official": {
                    "id": "deepseek-official",
                    "enabled": True,
                    "provider": "openai",
                    "base_url": "https://api.deepseek.com/v1",
                    "api_key": "sk-custom-deepseek-123456",
                },
            }
        ),
        encoding="utf-8",
    )

    assert account.resolve_api_key() == ("sk-custom-deepseek-123456", "echo_custom_model")
    auth_state = account.detect_auth_state()
    assert auth_state["api_key_configured"] is True
    assert auth_state["auth_source"] == "echo_custom_model"

    # Also verify credential_ref resolution when inline api_key is empty.
    custom_path.write_text(
        json.dumps(
            {
                "deepseek-ref": {
                    "id": "deepseek-ref",
                    "enabled": True,
                    "provider": "deepseek",
                    "credential_ref": "connector:deepseek:api_key",
                }
            }
        ),
        encoding="utf-8",
    )
    from runtime.platform.models import model_provider_plugin

    monkeypatch.setattr(
        model_provider_plugin,
        "resolve_model_provider_api_key",
        lambda entry, **_kw: (
            "sk-ref-deepseek-654321"
            if entry.get("credential_ref") == "connector:deepseek:api_key"
            else ""
        ),
    )
    assert account.resolve_api_key() == ("sk-ref-deepseek-654321", "echo_custom_model")

    # Environment variable and explicit DSH store still take precedence.
    monkeypatch.setenv("DEEPSEEK_API_KEY", "sk-env-priority-999999")
    assert account.resolve_api_key() == ("sk-env-priority-999999", "env")

    account.save_api_key("sk-explicit-store-111111")
    assert account.resolve_api_key() == ("sk-explicit-store-111111", "echo_store")
