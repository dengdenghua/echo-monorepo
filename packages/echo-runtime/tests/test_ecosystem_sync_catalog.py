"""Tests for unified cross-platform Engine & Role Sync Catalog + ACP wiring."""

from __future__ import annotations

import asyncio
from pathlib import Path
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution import sync_catalog
from runtime.execution.engines import (
    EngineId,
    ExecutionPhase,
    engine_capabilities,
    select_execution_route,
)
from runtime.protocol.items import ExecutionSnapshot, TurnParams
from runtime.sensing.gateway.realtime_turn_input import external_model_owner
from runtime.sensing.gateway.task_runs_router import TaskStartRequest
from runtime.tentacle.task_workspace import TaskWorkspace


def test_acp_engine_admission_protocol_and_routing() -> None:
    assert EngineId.ACP == "acp"
    caps = engine_capabilities(EngineId.ACP)
    assert caps.tools is True
    assert caps.credential_scope == "client_identity"

    route = select_execution_route(requested_engine=EngineId.ACP, coding_task=True)
    assert route.engine is EngineId.ACP
    assert route.driver == "custom_acp"
    assert route.driver_for(ExecutionPhase.PRIMARY) == "custom_acp"

    params = TurnParams(
        threadId="thr-g1",
        input=[{"type": "text", "text": "hello"}],
        execution_engine="acp",
    )
    assert params.execution_engine == "acp"
    snap = ExecutionSnapshot(
        engine="acp",
        driver="custom_acp",
        reason="explicit_engine",
        phase="primary",
        invocation=1,
    )
    assert snap.engine == "acp"

    for engine in ("codex", "codebuddy", "opencode", "antigravity", "dsh", "acp", "echo"):
        req = TaskStartRequest(prompt="test", execution_engine=engine)
        assert req.execution_engine == engine

    assert (
        external_model_owner(
            TurnParams(
                threadId="t1", input=[{"type": "text", "text": "hi"}], execution_engine="dsh"
            )
        )
        == "dsh"
    )
    assert (
        external_model_owner(
            TurnParams(
                threadId="t1", input=[{"type": "text", "text": "hi"}], execution_engine="acp"
            )
        )
        == "acp"
    )


def _fake_registry() -> SimpleNamespace:
    agents = [
        SimpleNamespace(
            agent_id="coder",
            display_name="研发工程师",
            description="结构清晰、先读后改",
            icon="C",
            model="deepseek-chat",
            soul="我是 Echo 研发工程师。",
            capabilities={"default_engine": "dsh"},
            arms=[SimpleNamespace(arm_id="fs"), SimpleNamespace(arm_id="git")],
        ),
        SimpleNamespace(
            agent_id="researcher",
            display_name="调研分析师",
            description="深度检索与综合验证",
            icon="R",
            model=None,
            soul="严谨客观。",
            capabilities={},
            arms=[],
        ),
    ]
    return SimpleNamespace(all_agents=lambda: list(agents))


def test_sync_catalog_builders_and_version_bump() -> None:
    engines = sync_catalog.build_engine_catalog()
    assert engines["schema"] == sync_catalog.SCHEMA_ECOSYSTEM_CATALOG
    assert len(engines["revision"]) == 12
    ids = [e["id"] for e in engines["engines"]]
    assert ids == ["opencode", "codex", "codebuddy", "antigravity", "dsh", "acp", "echo"]

    dsh_entry = next(e for e in engines["engines"] if e["id"] == "dsh")
    assert "deepseek-chat" in dsh_entry["models"]

    registry = _fake_registry()
    roles_v1 = sync_catalog.build_role_catalog(registry, include_visuals=False)
    assert roles_v1["schema"] == sync_catalog.SCHEMA_ROLE_CATALOG
    assert roles_v1["count"] == 2
    assert roles_v1["roles"][0]["default_engine"] == "dsh"
    assert roles_v1["roles"][0]["tool_groups"] == ["fs", "git"]
    assert roles_v1["roles"][0]["persona_card"]["system_prompt"] == "我是 Echo 研发工程师。"

    sync_catalog.bump_role_catalog_version("test_update")
    roles_v2 = sync_catalog.build_role_catalog(registry, include_visuals=False)
    assert roles_v2["revision"] != roles_v1["revision"]

    boot = sync_catalog.build_sync_bootstrap(registry)
    assert boot["schema"] == sync_catalog.SCHEMA_SYNC_BOOTSTRAP
    assert len(boot["engines"]["engines"]) == 7
    assert len(boot["roles"]["roles"]) == 2


def test_sync_http_routes_and_task_workspace_dispatch(tmp_path: Path) -> None:
    registry = _fake_registry()
    app = FastAPI()
    app.include_router(
        sync_catalog.create_ecosystem_sync_router(
            agent_registry=registry,
            require_auth=False,
        )
    )
    client = TestClient(app)

    r_eng = client.get("/api/engines/catalog")
    assert r_eng.status_code == 200
    assert r_eng.json()["schema"] == sync_catalog.SCHEMA_ECOSYSTEM_CATALOG
    assert len(r_eng.json()["engines"]) == 7

    r_roles = client.get("/api/roles/catalog")
    assert r_roles.status_code == 200
    assert r_roles.json()["schema"] == sync_catalog.SCHEMA_ROLE_CATALOG
    assert r_roles.json()["count"] == 2

    r_boot = client.get("/api/sync/bootstrap")
    assert r_boot.status_code == 200
    body = r_boot.json()
    assert body["schema"] == sync_catalog.SCHEMA_SYNC_BOOTSTRAP
    assert len(body["engines"]["engines"]) == 7
    assert body["roles"]["count"] == 2

    coordinator = SimpleNamespace(
        pool=SimpleNamespace(all=lambda: [], get=lambda _id: None),
        agent_registry=registry,
    )
    ws = TaskWorkspace(coordinator, tmp_path / "tw-sync")

    ws_eng = asyncio.run(ws.dispatch("engines_catalog", {}, actor="mobile", source="phone-1"))
    assert ws_eng["schema"] == sync_catalog.SCHEMA_ECOSYSTEM_CATALOG
    assert len(ws_eng["engines"]) == 7

    ws_roles = asyncio.run(ws.dispatch("roles_catalog", {}, actor="mobile", source="phone-1"))
    assert ws_roles["schema"] == sync_catalog.SCHEMA_ROLE_CATALOG
    assert ws_roles["count"] == 2

    ws_boot = asyncio.run(ws.dispatch("sync_bootstrap", {}, actor="mobile", source="phone-1"))
    assert ws_boot["schema"] == sync_catalog.SCHEMA_SYNC_BOOTSTRAP
    assert ws_boot["roles"]["roles"][0]["id"] == "coder"
