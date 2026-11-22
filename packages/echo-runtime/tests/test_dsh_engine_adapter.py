"""Tests for DeepSeek Harness (``dsh``) pluggable engine adapter & safe profiles."""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution import dsh_backend
from runtime.execution.engines import EngineId, ExecutionPhase, _CAPABILITIES, select_execution_route
from runtime.protocol.items import ExecutionSnapshot, TurnParams
from runtime.sensing.gateway.realtime_dsh_backend import scope_for_turn


def test_engine_id_dsh_admission_and_capabilities() -> None:
    assert EngineId.DSH == "dsh"
    caps = _CAPABILITIES[EngineId.DSH]
    assert caps.tools is True
    assert caps.vision is False
    assert caps.credential_scope == "host_router"

    explicit = select_execution_route(requested_engine=EngineId.DSH, coding_task=True)
    assert explicit.engine is EngineId.DSH
    assert explicit.driver == "dsh_cli"
    assert explicit.reason == "explicit_engine"
    assert explicit.driver_for(ExecutionPhase.PRIMARY) == "dsh_cli"

    host_default = select_execution_route(default_engine=EngineId.DSH)
    assert host_default.engine is EngineId.DSH
    assert host_default.driver == "dsh_cli"
    assert host_default.reason == "host_default"

    coordinated = select_execution_route(
        coordinated=True,
        coordinator_engine=EngineId.DSH,
    )
    assert coordinated.engine is EngineId.DSH
    assert coordinated.reason == "team_coordinator"


def test_protocol_accepts_dsh_execution_engine_and_snapshot() -> None:
    params = TurnParams(
        threadId="thr-1",
        input=[{"type": "text", "text": "Implement feature X"}],
        execution_engine="dsh",
    )
    assert params.execution_engine == "dsh"

    snapshot = ExecutionSnapshot(
        engine="dsh",
        driver="dsh_cli",
        reason="explicit_engine",
        phase="primary",
        invocation=1,
    )
    assert snapshot.engine == "dsh"
    assert snapshot.driver == "dsh_cli"


def test_resolve_profile_blocks_creator_unless_opted_in(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ECHO_DSH_PROFILE", raising=False)
    monkeypatch.delenv("ECHO_DSH_ALLOW_CREATOR", raising=False)

    assert dsh_backend.resolve_profile(None) == "strict"
    assert dsh_backend.resolve_profile("balanced") == "balanced"
    assert dsh_backend.resolve_profile("minimal") == "minimal"

    with pytest.raises(dsh_backend.DshError, match="ECHO_DSH_ALLOW_CREATOR=1"):
        dsh_backend.resolve_profile("creator")

    with pytest.raises(dsh_backend.DshError, match="不支持的 DSH 运行模式"):
        dsh_backend.resolve_profile("untrusted-mode")

    monkeypatch.setenv("ECHO_DSH_ALLOW_CREATOR", "1")
    assert dsh_backend.resolve_profile("creator") == "creator"


def test_resolve_model_normalization_and_validation() -> None:
    assert dsh_backend.resolve_model(None) == "auto"
    assert dsh_backend.resolve_model("") == "auto"
    assert dsh_backend.resolve_model("auto") == "auto"
    assert dsh_backend.resolve_model("dsh/deepseek-reasoner") == "deepseek-reasoner"
    assert dsh_backend.resolve_model("deepseek-chat") == "deepseek-chat"

    for bad in ("gpt-4o", "dsh/", "dsh/-flag", "deepseek chat", "dsh/foo bar"):
        with pytest.raises(dsh_backend.DshError):
            dsh_backend.resolve_model(bad)


def test_child_environment_sanitization(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("NODE_OPTIONS", "--inspect")
    monkeypatch.setenv("NODE_PATH", "/tmp/evil")
    monkeypatch.setenv("DSH_PLUGIN_DIRS", "/tmp/plugins")
    monkeypatch.delenv("ECHO_DSH_ALLOW_CREATOR", raising=False)

    env = dsh_backend.child_environment(profile="strict")
    assert "NODE_OPTIONS" not in env
    assert "NODE_PATH" not in env
    assert "DSH_PLUGIN_DIRS" not in env
    assert env["DSH_PROFILE"] == "strict"
    assert env["DSH_CREATOR_MODE"] == "0"
    assert env["DSH_DISABLE_AUTOUPDATER"] == "1"
    assert env["DSH_DISABLE_TELEMETRY"] == "1"


def test_parse_dsh_event_line_translations() -> None:
    assert dsh_backend.parse_dsh_event_line("") is None
    assert dsh_backend.parse_dsh_event_line("plain output") == {
        "type": "react_delta",
        "delta": "plain output",
        "source": "dsh.stdout",
    }
    assert dsh_backend.parse_dsh_event_line(
        json.dumps({"type": "text_delta", "delta": "hi"})
    ) == {"type": "react_delta", "delta": "hi", "source": "dsh.harness"}

    assert dsh_backend.parse_dsh_event_line(
        json.dumps({"type": "reasoning_delta", "text": "plan"})
    ) == {"type": "react_reasoning", "delta": "plan", "source": "dsh.harness"}

    assert dsh_backend.parse_dsh_event_line(
        json.dumps(
            {
                "type": "tool_call",
                "call_id": "c1",
                "tool": "read_file",
                "arguments": {"path": "README.md"},
                "plugin_source": "dsh.fs",
            }
        )
    ) == {
        "type": "react_tool_call",
        "call_id": "c1",
        "tool": "read_file",
        "arguments": {"path": "README.md"},
        "plugin_source": "dsh.fs",
    }

    assert dsh_backend.parse_dsh_event_line(
        json.dumps(
            {
                "type": "verification",
                "call_id": "c1",
                "status": "verified",
                "verifier": "file_exists",
                "expected": "present",
                "observed": "present",
            }
        )
    ) == {
        "type": "react_verification",
        "call_id": "c1",
        "status": "verified",
        "verifier": "file_exists",
        "expected": "present",
        "observed": "present",
    }


def test_inspect_readiness_and_http_route(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.delenv("ECHO_DSH_URL", raising=False)
    monkeypatch.delenv("ECHO_DSH_BIN", raising=False)
    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "local")
    monkeypatch.setattr(dsh_backend, "executable", lambda: None)

    status = dsh_backend.inspect_readiness()
    assert status["available"] is False
    assert status["reason_code"] == "not_installed"
    assert status["profile"] == "strict"

    fake_bin = tmp_path / "dsh-wrapper.exe"
    fake_bin.write_text("stub", encoding="utf-8")
    monkeypatch.undo()
    monkeypatch.delenv("ECHO_DSH_URL", raising=False)
    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "local")
    monkeypatch.setenv("ECHO_DSH_BIN", str(fake_bin))

    cli_status = dsh_backend.inspect_readiness()
    assert cli_status["available"] is True
    assert cli_status["transport"] == "cli"
    assert cli_status["executable"] == str(fake_bin.resolve())

    monkeypatch.setenv("ECHO_DSH_URL", "http://127.0.0.1:9988")
    app = FastAPI()
    app.include_router(dsh_backend.create_dsh_router(require_auth=False))
    client = TestClient(app)
    res = client.get("/api/config/dsh/status")
    assert res.status_code == 200
    body = res.json()
    assert body["available"] is True
    assert body["transport"] == "http"
    assert body["endpoint"] == "http://127.0.0.1:9988"


def test_stream_dsh_turn_subprocess_events_and_error(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    script = tmp_path / "fake_dsh.py"
    script.write_text(
        "\n".join(
            [
                "import json, sys",
                "events = [",
                '    {"type": "reasoning_delta", "delta": "thinking..."},',
                '    {"type": "tool_call", "call_id": "c1", "tool": "write_file", "arguments": {"path": "a.txt"}},',
                '    {"type": "tool_result", "call_id": "c1", "tool": "write_file", "output": "ok"},',
                '    {"type": "verification", "call_id": "c1", "status": "verified", "verifier": "file_changed"},',
                '    {"type": "text_delta", "delta": "Done"},',
                '    {"type": "completed", "text": "Done", "model": "deepseek-chat"},',
                "]",
                "for ev in events:",
                "    print(json.dumps(ev), flush=True)",
            ]
        ),
        encoding="utf-8",
    )

    monkeypatch.setattr(dsh_backend, "executable", lambda: str(script))
    monkeypatch.setattr(dsh_backend, "command", lambda binary: [sys.executable, binary])

    async def collect() -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        async for ev in dsh_backend.stream_dsh_turn(
            prompt="hello",
            model="dsh/deepseek-chat",
            profile="strict",
            cwd=str(tmp_path),
        ):
            out.append(ev)
        return out

    received = asyncio.run(collect())
    assert [e["type"] for e in received] == [
        "react_reasoning",
        "react_tool_call",
        "react_tool_result",
        "react_verification",
        "react_delta",
        "react_completed",
    ]

    failing_script = tmp_path / "fail_dsh.py"
    failing_script.write_text(
        "import sys; sys.stderr.write('boom stderr\\n'); sys.exit(2)",
        encoding="utf-8",
    )
    monkeypatch.setattr(dsh_backend, "executable", lambda: str(failing_script))

    async def run_failing() -> None:
        async for _ in dsh_backend.stream_dsh_turn(prompt="fail", cwd=str(tmp_path)):
            pass

    with pytest.raises(dsh_backend.DshError, match="boom stderr"):
        asyncio.run(run_failing())


def test_scope_for_turn_rejects_partial_identity() -> None:
    class _Params:
        def __init__(self, actor: str | None, tenant: str | None) -> None:
            self.owner_actor_id = actor
            self.tenant_id = tenant

    class _Turn:
        def __init__(self, actor: str | None, tenant: str | None) -> None:
            self.params = _Params(actor, tenant)

    with pytest.raises(dsh_backend.DshError):
        scope_for_turn(_Turn("actor-1", None))

    scope = scope_for_turn(_Turn("actor-1", "tenant-1"))
    assert scope is not None
    assert scope.actor_id == "actor-1"
    assert scope.tenant_id == "tenant-1"
