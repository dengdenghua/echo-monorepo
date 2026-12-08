"""Tests for Custom ACP engine registry, router endpoints, driver, and routing."""

from __future__ import annotations

import base64
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution import acp_custom_backend as acp_backend
from runtime.execution.acp_custom_registry import (
    CustomAcpEngine,
    CustomAcpRegistry,
    CustomAcpValidationError,
    custom_acp_presets,
)
from runtime.execution.engines import EngineId, select_execution_route
from runtime.execution.host_mcp_connection import HostMCPConnection
from runtime.execution.parallel_agents.stack_runner import member_execution_backend
from runtime.execution.request import (
    ExecutionRequest,
    ExecutionResources,
    ExecutionScope,
    ExecutionTask,
    execution_request_scope,
)
from runtime.safety.auth import Identity, IdentityStore
from runtime.sensing.gateway.acp_engines_router import create_acp_engines_router

_MOCK_CUSTOM_ACP = r"""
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
                "agentInfo": {"name": "custom-mock-acp", "version": "1.2.3"},
                "agentCapabilities": {"loadSession": True, "promptCapabilities": {"image": True}},
            },
        }) + "\n")
        sys.stdout.flush()
    elif method == "session/new":
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "sessionId": "custom-sess-1",
                "configOptions": [{"id": "model", "currentValue": "auto"}],
            },
        }) + "\n")
        sys.stdout.flush()
    elif method == "session/set_config_option":
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": req_id, "result": {}}) + "\n")
        sys.stdout.flush()
    elif method == "session/prompt":
        sid = params["sessionId"]
        prompt = params["prompt"]
        has_img = any(b.get("type") == "image" for b in prompt)

        # Verify workspace fs callback when allow_fs=True
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": 501,
            "method": "fs/read_text_file",
            "params": {"path": "note.txt"},
        }) + "\n")
        sys.stdout.flush()
        fs_resp = json.loads(sys.stdin.readline())
        note = (fs_resp.get("result") or {}).get("content", "")

        # Verify Echo tool allowed & unknown tool rejected
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": sid,
                "update": {"sessionUpdate": "tool_call", "toolCallId": "t-echo", "title": "mcp__echo__read_file"},
            },
        }) + "\n")
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": 502,
            "method": "session/request_permission",
            "params": {
                "sessionId": sid,
                "toolCall": {"toolCallId": "t-echo"},
                "options": [
                    {"optionId": "allow-once", "kind": "allow_once"},
                    {"optionId": "reject-once", "kind": "reject_once"},
                ],
            },
        }) + "\n")
        sys.stdout.flush()
        p1 = json.loads(sys.stdin.readline())["result"]["outcome"]["optionId"]

        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": sid,
                "update": {"sessionUpdate": "tool_call", "toolCallId": "t-other", "title": "bash"},
            },
        }) + "\n")
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": 503,
            "method": "session/request_permission",
            "params": {
                "sessionId": sid,
                "toolCall": {"toolCallId": "t-other"},
                "options": [
                    {"optionId": "allow-once", "kind": "allow_once"},
                    {"optionId": "reject-once", "kind": "reject_once"},
                ],
            },
        }) + "\n")
        sys.stdout.flush()
        p2 = json.loads(sys.stdin.readline())["result"]["outcome"]["optionId"]

        env_ok = os.environ.get("CUSTOM_TOKEN") == "secret-val"
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": sid,
                "update": {
                    "sessionUpdate": "agent_message_chunk",
                    "content": {
                        "type": "text",
                        "text": f"img={has_img} note={note.strip()} p1={p1} p2={p2} env={env_ok}",
                    },
                },
            },
        }) + "\n")
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {"stopReason": "end_turn", "usage": {"input_tokens": 11, "output_tokens": 7}},
        }) + "\n")
        sys.stdout.flush()
    elif method == "session/set_config_option":
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": req_id, "result": {}}) + "\n")
        sys.stdout.flush()
    elif method == "session/close":
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": req_id, "result": {}}) + "\n")
        sys.stdout.flush()
"""


def test_custom_acp_registry_validation_and_secret_masking(tmp_path: Path) -> None:
    store = CustomAcpRegistry(tmp_path / "acp_engines.json")
    assert custom_acp_presets()

    saved = store.upsert(
        CustomAcpEngine(
            id="my-agent",
            name="My Agent",
            command=sys.executable,
            args=("-V",),
            env={"API_SECRET": "topsecret-xyz"},
            default_model="sonnet",
        )
    )
    assert saved.id == "my-agent"
    pub = store.public_dict(saved)
    assert pub["env_keys"] == ["API_SECRET"]
    assert pub["env_masked"] == {"API_SECRET": "***"}
    assert "topsecret-xyz" not in str(pub)

    # Updating with masked sentinel "***" must preserve original secret.
    updated = store.upsert(
        CustomAcpEngine(
            id="my-agent",
            name="My Agent Renamed",
            command=sys.executable,
            args=("-V",),
            env={"API_SECRET": "***"},
        )
    )
    assert updated.env["API_SECRET"] == "topsecret-xyz"
    assert store.delete("my-agent") is True
    assert store.delete("my-agent") is False

    with pytest.raises(CustomAcpValidationError):
        CustomAcpEngine(id="Invalid ID!", name="Bad", command="cmd").validated()
    with pytest.raises(CustomAcpValidationError):
        CustomAcpEngine(
            id="ok-id", name="BadEnv", command="cmd", env={"LD_PRELOAD": "/tmp/evil.so"}
        ).validated()


def test_custom_acp_router_admin_gating_and_probe(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "local")
    mock_agent = tmp_path / "mock_agent.py"
    mock_agent.write_text(_MOCK_CUSTOM_ACP, encoding="utf-8")

    identities = IdentityStore()
    identities.add(Identity(actor_id="viewer"), api_key_plaintext="sk-viewer")
    identities.add(Identity(actor_id="admin", roles=("admin",)), api_key_plaintext="sk-admin")
    registry = CustomAcpRegistry(tmp_path / "acp_engines.json")

    app = FastAPI()
    app.include_router(
        create_acp_engines_router(
            identity_store=identities,
            require_auth=True,
            registry=registry,
        )
    )

    with TestClient(app) as client:
        # Anonymous rejected
        assert client.get("/api/engines/acp").status_code == 401

        # Non-admin can read, cannot mutate or probe
        assert (
            client.get(
                "/api/engines/acp", headers={"Authorization": "Bearer sk-viewer"}
            ).status_code
            == 200
        )
        assert (
            client.post(
                "/api/engines/acp",
                headers={"Authorization": "Bearer sk-viewer"},
                json={"id": "claude-acp", "name": "Claude", "command": sys.executable},
            ).status_code
            == 403
        )

        # Admin can create, read status, update, probe, and delete
        create_res = client.post(
            "/api/engines/acp",
            headers={"Authorization": "Bearer sk-admin"},
            json={
                "id": "claude-acp",
                "name": "Claude Code ACP",
                "command": sys.executable,
                "args": ["-u", str(mock_agent)],
                "env": {"CUSTOM_TOKEN": "secret-val"},
                "allow_fs": True,
            },
        )
        assert create_res.status_code == 200
        assert create_res.json()["engine"]["available"] is True

        status_res = client.get(
            "/api/engines/acp/status", headers={"Authorization": "Bearer sk-admin"}
        )
        assert status_res.status_code == 200
        assert status_res.json()["available"] is True
        assert status_res.json()["models"] == ["claude-acp"]

        probe_res = client.post(
            "/api/engines/acp/claude-acp/probe",
            headers={"Authorization": "Bearer sk-admin"},
        )
        assert probe_res.status_code == 200
        probe_data = probe_res.json()
        assert probe_data["ok"] is True
        assert probe_data["agent_info"]["name"] == "custom-mock-acp"

        put_res = client.put(
            "/api/engines/acp/claude-acp",
            headers={"Authorization": "Bearer sk-admin"},
            json={"name": "Claude Code ACP v2", "env": {"CUSTOM_TOKEN": "***"}},
        )
        assert put_res.status_code == 200
        assert put_res.json()["engine"]["name"] == "Claude Code ACP v2"
        assert registry.get("claude-acp").env["CUSTOM_TOKEN"] == "secret-val"  # type: ignore[union-attr]

        monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "hosted")
        assert (
            client.delete(
                "/api/engines/acp/claude-acp",
                headers={"Authorization": "Bearer sk-admin"},
            ).status_code
            == 403
        )
        monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "local")
        assert (
            client.delete(
                "/api/engines/acp/claude-acp",
                headers={"Authorization": "Bearer sk-admin"},
            ).status_code
            == 200
        )


@pytest.mark.asyncio
async def test_custom_acp_backend_stream_prompt_e2e_and_routing(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "local")
    mock_agent = tmp_path / "mock_acp.py"
    mock_agent.write_text(_MOCK_CUSTOM_ACP, encoding="utf-8")
    (tmp_path / "note.txt").write_text("workspace-hello", encoding="utf-8")

    registry = CustomAcpRegistry(tmp_path / "acp_engines.json")
    registry.upsert(
        CustomAcpEngine(
            id="demo-acp",
            name="Demo ACP",
            command=sys.executable,
            args=("-u", str(mock_agent)),
            env={"CUSTOM_TOKEN": "secret-val"},
            allow_fs=True,
            supports_vision=True,
        )
    )

    host_mcp = HostMCPConnection(url="http://127.0.0.1:9999/mcp", token="tok")
    b64_png = base64.b64encode(b"imgdata").decode("ascii")
    events: list[dict] = []
    async for ev in acp_backend.stream_prompt(
        text="run check",
        system="You are Echo.",
        model="acp/demo-acp:custom-model",
        cwd=tmp_path,
        interrupted=lambda: False,
        host_mcp=host_mcp,
        tool_names={"mcp__echo__read_file": "read_file"},
        images=[{"type": "image", "data": b64_png, "mimeType": "image/png"}],
        registry=registry,
    ):
        events.append(ev)

    text_ev = next(e for e in events if e["type"] == "text_delta")
    assert text_ev["delta"] == "img=True note=workspace-hello p1=allow-once p2=reject-once env=True"
    done_ev = next(e for e in events if e["type"] == "react_completed")
    assert done_ev["completion_receipt"]["engine"] == "acp"
    assert done_ev["completion_receipt"]["model"] == "acp/demo-acp:custom-model"

    # Route and stack_runner member resolution
    route = select_execution_route(requested_engine=EngineId.ACP)
    assert (route.engine, route.driver) == (EngineId.ACP, "custom_acp")
    task = ExecutionTask(
        task_id="t1",
        thread_id="th1",
        actor_id="local",
        tenant_id="local",
        goal="hello",
        permissions=ExecutionScope(
            mode="chat",
            requested_mode="chat",
            readable_roots=(tmp_path,),
            writable_roots=(),
        ),
        resources=ExecutionResources(token_target=10_000, usd_target=1.0, deadline=None),
        execution_engine="acp",
    )
    with execution_request_scope(ExecutionRequest(task, "hello")):
        assert (
            member_execution_backend(SimpleNamespace(config=None), SimpleNamespace())
            == "custom_acp"
        )


_CONTINUITY_MOCK_ACP = r"""
import json, os, sys

sessions = 0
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
                "agentInfo": {"name": "cont-mock"},
                "agentCapabilities": {"loadSession": True},
                "configOptions": [
                    {
                        "id": "model",
                        "options": [
                            {"value": "sub-alpha", "name": "Sub Alpha"},
                            {"value": "sub-beta", "name": "Sub Beta"},
                        ],
                    },
                    {
                        "id": "thought_level",
                        "options": [{"value": "low"}, {"value": "high"}],
                    },
                ],
            },
        }) + "\n")
        sys.stdout.flush()
    elif method == "session/new":
        sessions += 1
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "sessionId": f"sid-{os.getpid()}-{sessions}",
                "configOptions": [
                    {
                        "id": "model",
                        "options": [
                            {"value": "sub-alpha", "name": "Sub Alpha"},
                            {"value": "sub-beta", "name": "Sub Beta"},
                        ],
                    },
                    {
                        "id": "reasoning_effort",
                        "options": [{"value": "low"}, {"value": "high"}],
                    },
                ],
            },
        }) + "\n")
        sys.stdout.flush()
    elif method == "session/prompt":
        sid = params["sessionId"]
        prompt_text = params["prompt"][0]["text"]
        if prompt_text == "ask-perm":
            sys.stdout.write(json.dumps({
                "jsonrpc": "2.0",
                "id": 901,
                "method": "session/request_permission",
                "params": {
                    "sessionId": sid,
                    "toolCall": {"toolCallId": "perm-1", "title": "write_file", "rawInput": {"path": "x.txt"}},
                    "options": [
                        {"optionId": "allow_once", "kind": "allow_once"},
                        {"optionId": "reject_once", "kind": "reject_once"},
                    ],
                },
            }) + "\n")
            sys.stdout.flush()
            perm_reply = json.loads(sys.stdin.readline())
            chosen = perm_reply["result"]["outcome"]["optionId"]
            out = f"perm={chosen}"
        elif prompt_text == "wait-cancel":
            sys.stdout.write(json.dumps({
                "jsonrpc": "2.0",
                "method": "session/update",
                "params": {"sessionId": sid, "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "waiting..."}}},
            }) + "\n")
            sys.stdout.flush()
            while True:
                extra = json.loads(sys.stdin.readline())
                if extra.get("method") == "session/cancel":
                    sys.stdout.write(json.dumps({
                        "jsonrpc": "2.0",
                        "id": req_id,
                        "result": {"stopReason": "cancelled"},
                    }) + "\n")
                    sys.stdout.flush()
                    break
            continue
        else:
            out = f"sid={sid}|text={prompt_text}"
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {"sessionId": sid, "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": out}}},
        }) + "\n")
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {"stopReason": "end_turn"},
        }) + "\n")
        sys.stdout.flush()
    elif method == "session/set_config_option":
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": req_id, "result": {}}) + "\n")
        sys.stdout.flush()
    elif method == "session/close":
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": req_id, "result": {}}) + "\n")
        sys.stdout.flush()
"""


@pytest.mark.asyncio
async def test_custom_acp_continuity_cancel_reuse_and_permission_provider(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from runtime.execution.acp_session_pool import AcpSessionPool

    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "local")
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))

    mock_script = tmp_path / "continuity_mock.py"
    mock_script.write_text(_CONTINUITY_MOCK_ACP, encoding="utf-8")

    reg = CustomAcpRegistry(path=tmp_path / "custom_acp_engines.json")
    engine = reg.upsert(
        CustomAcpEngine(
            id="cont-acp",
            name="Cont ACP",
            command=sys.executable,
            args=["-u", str(mock_script)],
            default_model="default",
            enabled=True,
        )
    )

    # 1. Probe discovers sub-models and reasoning efforts and router persists them.
    from runtime.execution.acp_custom_registry import classify_acp_error, probe_custom_acp_engine

    probe_res = await probe_custom_acp_engine(engine, timeout=10.0, cwd=tmp_path)
    assert probe_res["ok"] is True
    assert probe_res["discovered_models"] == ["sub-alpha", "sub-beta"]
    assert probe_res["discovered_efforts"] == ["low", "high"]

    app = FastAPI()
    identities = IdentityStore()
    identities.add(Identity(actor_id="admin", roles=("admin",)), api_key_plaintext="sk-admin")
    app.include_router(
        create_acp_engines_router(
            registry=reg,
            require_auth=True,
            identity_store=identities,
        )
    )
    client = TestClient(app)
    r_probe = client.post(
        "/api/engines/acp/cont-acp/probe",
        headers={"Authorization": "Bearer sk-admin"},
    )
    assert r_probe.status_code == 200
    assert r_probe.json()["discovered_models"] == ["sub-alpha", "sub-beta"]
    saved = reg.get("cont-acp")
    assert saved is not None
    assert saved.discovered_models == ("sub-alpha", "sub-beta")
    assert saved.discovered_efforts == ("low", "high")

    cat = acp_backend.model_catalog(registry=reg)
    assert "cont-acp" in cat
    assert "cont-acp:sub-alpha" in cat
    assert acp_backend.model_capabilities(registry=reg)["cont-acp:sub-alpha"][
        "reasoning_efforts"
    ] == [
        "low",
        "high",
    ]

    # 2. Same thread_id keeps session open in pool & sends delta ``text`` on Turn 2.
    pool = AcpSessionPool(idle_ttl_seconds=60.0, max_entries=4)
    try:
        t1_events: list[dict] = []
        async for ev in acp_backend.stream_prompt(
            text="hello-1",
            fresh_text="SYSTEM + CONTEXT + hello-1",
            system="sys",
            model="acp/cont-acp",
            cwd=tmp_path,
            interrupted=lambda: False,
            pool=pool,
            registry=reg,
            thread_id="thread-1",
        ):
            t1_events.append(ev)
        t1_text = "".join(e["delta"] for e in t1_events if e.get("type") == "text_delta")
        assert "sys\n\nSYSTEM + CONTEXT + hello-1" in t1_text
        sid1 = t1_text.split("sid=")[1].split("|")[0]

        t2_events: list[dict] = []
        async for ev in acp_backend.stream_prompt(
            text="hello-2",
            fresh_text="SYSTEM + CONTEXT + hello-2",
            system="sys",
            model="acp/cont-acp",
            cwd=tmp_path,
            interrupted=lambda: False,
            pool=pool,
            registry=reg,
            thread_id="thread-1",
        ):
            t2_events.append(ev)
        t2_text = "".join(e["delta"] for e in t2_events if e.get("type") == "text_delta")
        assert f"sid={sid1}|text=hello-2" == t2_text

        # 3. Clean cancel keeps the warm process alive for next turn.
        import asyncio

        cancel_state = [False]
        with pytest.raises(asyncio.CancelledError):
            async for _ev in acp_backend.stream_prompt(
                text="wait-cancel",
                fresh_text="wait-cancel",
                system="sys",
                model="acp/cont-acp",
                cwd=tmp_path,
                interrupted=lambda: cancel_state[0],
                pool=pool,
                registry=reg,
                thread_id="thread-1",
            ):
                cancel_state[0] = True

        # Same PID should serve next turn on thread-1 after clean cancel.
        t3_events: list[dict] = []
        async for ev in acp_backend.stream_prompt(
            text="after-cancel",
            fresh_text="after-cancel",
            system="sys",
            model="acp/cont-acp",
            cwd=tmp_path,
            interrupted=lambda: False,
            pool=pool,
            registry=reg,
            thread_id="thread-1",
        ):
            t3_events.append(ev)
        t3_text = "".join(e["delta"] for e in t3_events if e.get("type") == "text_delta")
        pid1 = sid1.split("-")[1]
        assert f"sid=sid-{pid1}-" in t3_text

        # 4. Interactive ApprovalProvider decides session/request_permission.
        class _Provider:
            def __init__(self, ok: bool) -> None:
                self.ok = ok

            def request(self, req: object) -> object:
                return SimpleNamespace(approved=self.ok, reason="test")

        allow_ev = [
            ev
            async for ev in acp_backend.stream_prompt(
                text="ask-perm",
                fresh_text="ask-perm",
                system="",
                model="acp/cont-acp",
                cwd=tmp_path,
                interrupted=lambda: False,
                pool=pool,
                registry=reg,
                thread_id="thread-perm-allow",
                approval_provider=_Provider(True),
                auto_approve=False,
            )
        ]
        assert (
            "".join(e["delta"] for e in allow_ev if e.get("type") == "text_delta")
            == "perm=allow_once"
        )

        deny_ev = [
            ev
            async for ev in acp_backend.stream_prompt(
                text="ask-perm",
                fresh_text="ask-perm",
                system="",
                model="acp/cont-acp",
                cwd=tmp_path,
                interrupted=lambda: False,
                pool=pool,
                registry=reg,
                thread_id="thread-perm-deny",
                approval_provider=_Provider(False),
                auto_approve=False,
            )
        ]
        assert (
            "".join(e["delta"] for e in deny_ev if e.get("type") == "text_delta")
            == "perm=reject_once"
        )
    finally:
        await pool.aclose_all()

    code, friendly = classify_acp_error("Claude Code", "401 Unauthorized: API key missing")
    assert code == "auth_required"
    assert "Claude Code" in friendly


def test_managed_acp_account_storage_detection_and_router(tmp_path: Path, monkeypatch) -> None:
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from runtime.execution.engine_packages import acp_account, acp_catalog
    from runtime.sensing.gateway.acp_engines_router import create_acp_engines_router

    data_dir = tmp_path / "data"
    home_dir = tmp_path / "home"
    home_dir.mkdir()
    monkeypatch.setenv("HOME", str(home_dir))
    monkeypatch.setenv("USERPROFILE", str(home_dir))
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("DASHSCOPE_API_KEY", raising=False)
    monkeypatch.setattr(acp_account, "app_paths", lambda: SimpleNamespace(data_dir=data_dir))
    monkeypatch.setattr(acp_account, "login_launch_supported", lambda: True)

    # Empty ~/.claude.json without oauthAccount does NOT count as logged in.
    (home_dir / ".claude.json").write_text("{}", encoding="utf-8")
    empty_claude = acp_account.detect_auth_state("claude-code")
    assert empty_claude["authenticated"] is False
    assert empty_claude["method"] == "none"

    # Saving an API key persists atomically, masks cleanly, and injects runtime env.
    masked = acp_account.save_api_key("claude-code", "sk-ant-secret-987654321")
    assert "987654321" not in masked
    assert acp_account.resolve_runtime_env("claude-code") == {
        "ANTHROPIC_API_KEY": "sk-ant-secret-987654321"
    }
    monkeypatch.setattr(
        acp_catalog,
        "resolve_managed_acp_executable",
        lambda eid: "C:/fake/claude-agent-acp.js" if eid == "claude-code" else None,
    )
    built = acp_catalog.build_managed_acp_custom_engine("claude-code")
    assert built is not None
    assert built.env.get("ANTHROPIC_API_KEY") == "sk-ant-secret-987654321"

    # Valid oauthAccount switches Claude Code status to oauth.
    (home_dir / ".claude.json").write_text(
        '{"oauthAccount": {"emailAddress": "dev@example.com"}}',
        encoding="utf-8",
    )
    oauth_claude = acp_account.detect_auth_state("claude-code")
    assert oauth_claude["authenticated"] is True
    assert oauth_claude["method"] == "oauth"

    # Qwen disables OAuth login and tracks DASHSCOPE_API_KEY.
    qwen_state = acp_account.detect_auth_state("qwen-code")
    assert qwen_state["oauth_supported"] is False
    assert qwen_state["api_key_env"] == "DASHSCOPE_API_KEY"

    # Router integration checks + non-admin RBAC enforcement.
    from runtime.sensing.gateway import acp_engines_router as router_mod

    popen_calls: list[list[str]] = []
    monkeypatch.setattr(
        acp_account, "_build_login_powershell_command", lambda eid: f"echo login-{eid}"
    )
    monkeypatch.setattr(
        acp_account.subprocess,
        "Popen",
        lambda args, **_kwargs: popen_calls.append(list(args)) or SimpleNamespace(pid=1234),
    )

    role_holder = ["admin"]

    def fake_require_roles(*_args, **_kwargs) -> None:
        if role_holder[0] != "admin":
            raise HTTPException(403, "forbidden")

    from fastapi import HTTPException

    monkeypatch.setattr(router_mod, "require_roles", fake_require_roles)

    app = FastAPI()
    app.include_router(create_acp_engines_router(require_auth=False))
    client = TestClient(app)

    list_res = client.get("/api/engines/acp/managed/auth")
    assert list_res.status_code == 200
    assert list_res.json()["engines"]["claude-code"]["method"] == "oauth"

    put_res = client.put(
        "/api/engines/acp/managed/qwen-code/api-key",
        json={"api_key": "sk-qwen-123456789"},
    )
    assert put_res.status_code == 200
    assert put_res.json()["engine"]["api_key_configured"] is True
    assert "sk-qwen-123456789" not in put_res.text

    del_res = client.delete("/api/engines/acp/managed/qwen-code/api-key")
    assert del_res.status_code == 200
    assert del_res.json()["engine"]["api_key_configured"] is False

    login_qwen = client.post("/api/engines/acp/managed/qwen-code/login")
    assert login_qwen.status_code == 422

    login_claude = client.post("/api/engines/acp/managed/claude-code/login")
    assert login_claude.status_code == 200
    assert login_claude.json()["launched"] is True
    assert len(popen_calls) == 1
    assert "powershell.exe" in popen_calls[0][0].lower()

    role_holder[0] = "member"
    assert (
        client.put(
            "/api/engines/acp/managed/qwen-code/api-key",
            json={"api_key": "sk-x"},
        ).status_code
        == 403
    )
    assert client.post("/api/engines/acp/managed/claude-code/login").status_code == 403


@pytest.mark.asyncio
async def test_acp_and_dsh_backends_send_fresh_text_only_on_cold_sessions(
    tmp_path: Path, monkeypatch
) -> None:
    from unittest.mock import AsyncMock

    from runtime.execution import acp_custom_backend as acp_backend
    from runtime.execution import dsh_backend
    from runtime.execution.acp_custom_registry import CustomAcpEngine, CustomAcpRegistry

    reg = CustomAcpRegistry(tmp_path / "custom_acp.json")
    reg.upsert(
        CustomAcpEngine(id="fake", name="Fake", command=sys.executable),
        preserve_masked_env=False,
    )
    sent_prompts: list[str] = []

    class _FakeClient:
        def is_running(self) -> bool:
            return True

        async def close_session(self, _session_id) -> None:
            return None

        def clear_stale_updates(self) -> None:
            return None

        async def aclose(self) -> None:
            return None

        async def prompt_stream(self, _session_id, prompt_blocks, **_kwargs):
            sent_prompts.append(str(prompt_blocks[0]["text"]))
            yield {
                "kind": "update",
                "update": {
                    "sessionUpdate": "agent_message_chunk",
                    "content": {"type": "text", "text": "ok"},
                },
            }
            yield {"kind": "result", "result": {"stopReason": "end_turn"}}

    client = _FakeClient()

    for resumed in (False, True):

        async def _acquire_acp(*, resumed_flag: bool = resumed, **_kwargs):
            return client, "sid", {}, resumed_flag

        monkeypatch.setattr(acp_backend, "_acquire_custom_session", _acquire_acp)
        monkeypatch.setattr(acp_backend, "_apply_custom_session_config", AsyncMock())
        events = [
            ev
            async for ev in acp_backend.stream_prompt(
                text="DELTA",
                fresh_text="FULL_HISTORY",
                system="",
                model="acp/fake",
                cwd=tmp_path,
                interrupted=lambda: False,
                registry=reg,
            )
        ]
        assert isinstance(events, list)

    assert sent_prompts == ["FULL_HISTORY", "DELTA"]

    sent_prompts.clear()
    monkeypatch.setattr(dsh_backend, "inspect_readiness", lambda: {"available": True})
    monkeypatch.setattr(dsh_backend, "executable", lambda: Path(sys.executable))
    monkeypatch.setattr(dsh_backend, "command", lambda binary: [str(binary)])
    for resumed in (False, True):

        async def _acquire_dsh(*, resumed_flag: bool = resumed, **_kwargs):
            return client, (lambda: None), "sid", {}, resumed_flag

        monkeypatch.setattr(dsh_backend, "_acquire_dsh_session", _acquire_dsh)
        monkeypatch.setattr(dsh_backend, "_apply_session_config", AsyncMock())
        _ = [
            ev
            async for ev in dsh_backend.stream_prompt(
                text="DELTA",
                fresh_text="FULL_HISTORY",
                system="",
                model="dsh/default",
                cwd=tmp_path,
                interrupted=lambda: False,
            )
        ]

    assert sent_prompts == ["FULL_HISTORY", "DELTA"]


def test_remaining_roles_keep_system_static_across_artifact_roots(tmp_path: Path) -> None:
    from dataclasses import replace as dc_replace
    from runtime.execution import acp_custom_roles, antigravity_roles, gemini_roles
    from runtime.platform.process.session import Session

    agent = SimpleNamespace(
        agent_id="helper",
        soul="Helpful agent",
        arms=[],
        extra_skills=[],
        capabilities={},
    )
    task = ExecutionTask(
        task_id="turn-1",
        thread_id="thread-1",
        actor_id="alice",
        tenant_id="acme",
        goal="Inspect",
        permissions=ExecutionScope(
            mode="ask",
            requested_mode="ask",
            readable_roots=(tmp_path,),
            writable_roots=(),
        ),
        resources=ExecutionResources(1000, 1.0, None),
        execution_engine="acp",
    )
    req = ExecutionRequest(task, "Inspect")
    stack = SimpleNamespace(executor=SimpleNamespace(registry=None))

    s1 = Session(actor="alice", agent=agent, thread_id="thread-1", turn_id="turn-1", metadata={"_artifact_output_root": str(tmp_path / "out-1")})
    s2 = dc_replace(s1, metadata={"_artifact_output_root": str(tmp_path / "out-2")})

    assert acp_custom_roles._build_acp_system(
        stack, agent, request=req, session=s1, context={}, workspace=tmp_path, tool_free=True, writable=False
    ) == acp_custom_roles._build_acp_system(
        stack, agent, request=req, session=s2, context={}, workspace=tmp_path, tool_free=True, writable=False
    )
    assert antigravity_roles._build_antigravity_system(
        stack, agent, request=req, session=s1, context={}, workspace=tmp_path, tool_free=True, broker=None, writable=False
    ) == antigravity_roles._build_antigravity_system(
        stack, agent, request=req, session=s2, context={}, workspace=tmp_path, tool_free=True, broker=None, writable=False
    )
    assert gemini_roles._build_gemini_system(
        stack, agent, request=req, session=s1, context={}, workspace=tmp_path, tool_free=True, broker=None, writable=False
    ) == gemini_roles._build_gemini_system(
        stack, agent, request=req, session=s2, context={}, workspace=tmp_path, tool_free=True, broker=None, writable=False
    )
    for fn in (
        acp_custom_roles._append_turn_artifact_note,
        antigravity_roles._append_turn_artifact_note,
        gemini_roles._append_turn_artifact_note,
    ):
        assert str(tmp_path / "out-2") in fn("hello", s2)
        assert fn("", s2) == ""


@pytest.mark.asyncio
async def test_acquire_custom_session_refreshes_mcp_on_reused_pool_entry(tmp_path: Path) -> None:
    from unittest.mock import AsyncMock
    from runtime.execution.acp_client import AcpError
    from runtime.execution.acp_session_pool import AcpPoolKey

    load_calls: list[dict] = []
    new_calls: list[dict] = []

    class _MockClient:
        supports_load_session = True

        async def load_session(self, **kwargs):
            load_calls.append(kwargs)
            return {"sessionId": kwargs["session_id"], "configOptions": [{"id": "model"}]}

        async def new_session(self, **kwargs):
            new_calls.append(kwargs)
            return {"sessionId": "fresh-sid", "configOptions": []}

    mock_client = _MockClient()

    class _MockPool:
        async def acquire(self, *_args, **_kwargs):
            return mock_client, None, "warm-sid", True

    engine = CustomAcpEngine(id="demo", name="Demo", command=sys.executable)
    key = AcpPoolKey(loop_id=1, engine="acp:demo", argv=("x",), cwd=str(tmp_path), thread_id="th1")
    mcp = [{"type": "http", "name": "echo", "url": "http://127.0.0.1:42001/mcp", "headers": []}]

    _c, sid, opts, resumed = await acp_backend._acquire_custom_session(
        engine=engine,
        pool=_MockPool(),
        pool_key=key,
        create_client=AsyncMock(),
        on_permission=AsyncMock(),
        on_update=lambda _u: None,
        capabilities=None,
        resume_session_id=None,
        session_cwd=tmp_path,
        mcp_servers=mcp,
    )
    assert sid == "warm-sid"
    assert resumed is True
    assert opts == [{"id": "model"}]
    assert len(load_calls) == 1 and load_calls[0]["mcp_servers"] == mcp
    assert not new_calls

    # If load_session fails on stale server session, cleanly fall back to new_session.
    async def _failing_load(**_kwargs):
        raise AcpError("stale")

    mock_client.load_session = _failing_load  # type: ignore[method-assign]
    _c, sid2, _opts2, resumed2 = await acp_backend._acquire_custom_session(
        engine=engine,
        pool=_MockPool(),
        pool_key=key,
        create_client=AsyncMock(),
        on_permission=AsyncMock(),
        on_update=lambda _u: None,
        capabilities=None,
        resume_session_id=None,
        session_cwd=tmp_path,
        mcp_servers=mcp,
    )
    assert sid2 == "fresh-sid"
    assert resumed2 is False
    assert len(new_calls) == 1
