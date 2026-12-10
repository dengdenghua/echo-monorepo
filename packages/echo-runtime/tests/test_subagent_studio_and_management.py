"""Tests for P1+P2+P3 Subagent Studio, CRUD, Session Continuation, Governance & Tools."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import runtime.execution.subagents as subagents_pkg
from runtime.execution.subagents import (
    SubagentDefinition,
    SubagentRegistry,
    delete_subagent_file,
    load_subagent_registry,
    runtime_slot_summary,
    save_subagent_file,
    set_subagent_registry,
    validate_subagent_name,
)
from runtime.execution.subagents.governance import SubagentGovernanceStore
from runtime.execution.subagents.sessions import SubagentSessionStore
from runtime.execution.suckers import SkillRegistry
from runtime.execution.suckers.subagent_management_skills import (
    _define_subagent,
    _manage_subagents,
    register_subagent_management_skills,
)
from runtime.sensing.gateway.subagents_management_router import (
    create_subagents_management_router,
)
from runtime.sensing.gateway.subagents_router import create_subagents_router


def test_subagent_file_crud_and_name_validation(tmp_path: Path) -> None:
    for bad in ("", "../escape", "sessions", "governance", "BadName", "a b"):
        with pytest.raises(ValueError):
            validate_subagent_name(bad)

    project_root = tmp_path / "proj"
    user_home = tmp_path / "home"
    saved = save_subagent_file(
        SubagentDefinition(
            name="sec-auditor",
            description="Audit security posture",
            system_prompt="Check SQLi and XSS.",
            tools=("read_file", "grep"),
            model="gpt-4.1",
            capabilities=("security",),
            scope="project",
        ),
        project_root=project_root,
        user_home=user_home,
    )
    assert saved.scope == "project"
    assert (project_root / ".claude" / "agents" / "sec-auditor.md").exists()

    loaded = load_subagent_registry(
        project_root=project_root, user_home=user_home, agents_root=tmp_path / "empty"
    )
    assert loaded.has("sec-auditor")
    assert loaded.get("sec-auditor").tools == ("read_file", "grep")

    assert (
        delete_subagent_file(
            "sec-auditor", scope="project", project_root=project_root, user_home=user_home
        )
        is True
    )
    assert loaded.unregister("sec-auditor") is True
    assert loaded.has("sec-auditor") is False


def test_session_list_delete_and_governance_breaker(tmp_path: Path) -> None:
    store = SubagentSessionStore(tmp_path / "sessions")
    s1 = store.create(agent_id="reviewer", thread_id="t1", owner_actor_id="alice", tenant_id="org1")
    store.append_turn(s1.session_id, prompt="Check diff", output="Looks safe", success=True)
    s2 = store.create(agent_id="debugger", thread_id="t2", owner_actor_id="bob", tenant_id="org1")

    alice_list = store.list_sessions(owner_actor_id="alice", tenant_id="org1")
    assert [row["session_id"] for row in alice_list] == [s1.session_id]
    assert alice_list[0]["turn_count"] == 1
    assert alice_list[0]["last_prompt_preview"] == "Check diff"

    assert store.delete(s1.session_id, owner_actor_id="bob", tenant_id="org1") is False
    assert store.delete(s1.session_id, owner_actor_id="alice", tenant_id="org1") is True
    assert store.get(s1.session_id) is None
    assert store.get(s2.session_id) is not None

    gov = SubagentGovernanceStore(tmp_path / "gov.db")
    snap = gov.record_usage(
        "root-turn-1",
        usage_id="u-1",
        input_tokens=3_000_000,
        output_tokens=100,
        cost_usd=0.5,
        model="gpt-4.1",
    )
    assert snap["breaker"] == "tripped"
    roots = gov.list_roots(limit=10)
    assert len(roots) == 1 and roots[0]["root_id"] == "root-turn-1"
    reset = gov.reset_breaker("root-turn-1")
    assert reset["breaker"] == "open"
    assert reset["trip_reason"] is None

    slots = runtime_slot_summary()
    assert slots["max_active_slots"] >= 1


def test_subagents_management_router_crud_session_and_governance(
    tmp_path: Path, monkeypatch: Any
) -> None:
    reg = SubagentRegistry()
    proj = tmp_path / "repo"
    home = tmp_path / "home"
    sess_store = SubagentSessionStore(tmp_path / "sess")
    gov_store = SubagentGovernanceStore(tmp_path / "gov.db")
    gov_store.record_usage(
        "root-x", usage_id="u1", input_tokens=3_000_000, output_tokens=0, cost_usd=1.0
    )

    monkeypatch.setattr(
        "runtime.execution.subagents.sessions.get_subagent_session_store",
        lambda: sess_store,
    )
    monkeypatch.setattr(
        "runtime.execution.subagents.governance.governance_store",
        lambda: gov_store,
    )
    monkeypatch.setattr(
        subagents_pkg,
        "call_subagent",
        lambda **kw: {
            "agent_id": kw["agent_id"],
            "output": f"continued:{kw['prompt']}",
            "success": True,
            "error": None,
            "session_id": kw.get("continue_session_id"),
        },
    )

    app = FastAPI()
    app.include_router(
        create_subagents_management_router(registry=reg, project_root=proj, user_home=home)
    )
    app.include_router(create_subagents_router(registry=reg))
    client = TestClient(app)

    # Governance route is NOT shadowed by GET /api/subagents/{name}
    gov_resp = client.get("/api/subagents/governance")
    assert gov_resp.status_code == 200
    assert gov_resp.json()["roots"][0]["breaker"] == "tripped"

    reset_resp = client.post("/api/subagents/governance/reset", json={"root_id": "root-x"})
    assert reset_resp.status_code == 200
    assert reset_resp.json()["root"]["breaker"] == "open"

    # Definition CRUD
    created = client.post(
        "/api/subagents",
        json={
            "name": "api-reviewer",
            "description": "Review REST contracts",
            "system_prompt": "Check OpenAPI schemas.",
            "tools": ["read_file"],
            "scope": "project",
        },
    )
    assert created.status_code == 200
    assert created.json()["subagent"]["name"] == "api-reviewer"
    assert client.get("/api/subagents/api-reviewer").status_code == 200

    # Session list, detail, continue, delete
    s = sess_store.create(agent_id="api-reviewer", thread_id="thr-1")
    sess_store.append_turn(s.session_id, prompt="Initial", output="Done", success=True)

    listed = client.get("/api/subagents/sessions/list")
    assert listed.status_code == 200
    assert listed.json()["sessions"][0]["session_id"] == s.session_id

    detail = client.get(f"/api/subagents/sessions/{s.session_id}")
    assert detail.status_code == 200
    assert detail.json()["session"]["agent_id"] == "api-reviewer"

    cont = client.post(
        f"/api/subagents/sessions/{s.session_id}/message",
        json={"prompt": "Check pagination too"},
    )
    assert cont.status_code == 200
    assert cont.json()["result"]["output"] == "continued:Check pagination too"

    deleted_sess = client.delete(f"/api/subagents/sessions/{s.session_id}")
    assert deleted_sess.status_code == 200
    assert client.get(f"/api/subagents/sessions/{s.session_id}").status_code == 404

    deleted_def = client.delete("/api/subagents/api-reviewer?scope=project")
    assert deleted_def.status_code == 200


def test_p3_define_and_manage_subagent_skills(tmp_path: Path, monkeypatch: Any) -> None:
    skill_reg = SkillRegistry()
    count = register_subagent_management_skills(skill_reg)
    assert count == 2
    assert skill_reg.get("define_subagent") is not None
    assert skill_reg.get("manage_subagents") is not None

    sub_reg = SubagentRegistry()
    set_subagent_registry(sub_reg)
    sess_store = SubagentSessionStore(tmp_path / "sess")
    monkeypatch.setattr(
        "runtime.execution.subagents.sessions.get_subagent_session_store",
        lambda: sess_store,
    )

    out = _define_subagent(
        name="perf-analyst",
        description="Analyze profiling traces",
        system_prompt="Find hotspots.",
        tools="read_file,list_cwd",
        scope="memory",
    )
    assert out["success"] is True
    assert sub_reg.has("perf-analyst") is True

    s = sess_store.create(agent_id="perf-analyst", thread_id="t-1")
    sess_store.append_turn(s.session_id, prompt="Profile loop", output="20ms", success=True)

    listed = _manage_subagents(action="list")
    assert listed["success"] is True
    assert "perf-analyst" in listed["registered_subagents"]
    assert listed["sessions"][0]["session_id"] == s.session_id

    inspected = _manage_subagents(action="inspect", session_id=s.session_id)
    assert inspected["success"] is True
    assert inspected["session"]["turns"][0]["output"] == "20ms"

    removed = _manage_subagents(action="delete", session_id=s.session_id)
    assert removed["success"] is True
    assert sess_store.get(s.session_id) is None
