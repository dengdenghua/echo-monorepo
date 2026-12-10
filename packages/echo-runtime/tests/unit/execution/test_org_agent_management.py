"""Tests for org agent roster injection, management skills, and routing API."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution.agents.base import Agent, AgentRegistry
from runtime.execution.agents.org_management import (
    bind_org_agent_registry,
    build_echo_org_roster_prompt,
    upsert_routing_rule,
)
from runtime.execution.arms.base import ArmPool
from runtime.execution.arms.presets import make_web_read_arm
from runtime.execution.suckers.org_agent_management_skills import (
    _create_or_clone_org_agent,
    _list_delegation_routing_rules,
    _list_org_agents,
    _set_delegation_routing_rule,
    _toggle_org_agent,
    _update_org_agent,
    register_org_agent_management_skills,
)
from runtime.execution.suckers.registry import SkillRegistry
from runtime.platform.ui.delegation_routing_router import create_delegation_routing_router


def _make_stub_agent(agent_id: str, display_name: str, desc: str = "desc") -> Agent:
    return Agent(
        agent_id=agent_id,
        display_name=display_name,
        description=desc,
        soul=f"# {display_name}",
        arms=ArmPool([make_web_read_arm(None)]),  # type: ignore[arg-type]
    )


def _seed_disk_agent(agents_dir: Path, agent_id: str, name: str) -> None:
    d = agents_dir / agent_id / "agent-core"
    d.mkdir(parents=True, exist_ok=True)
    (agents_dir / agent_id / "profile.jsonc").write_text(
        json.dumps(
            {
                "id": agent_id,
                "name": name,
                "description": f"{name} role",
                "model": {"provider": "auto", "name": "auto"},
                "budget": {"max_tokens": 100000, "max_usd": 1.0},
            }
        ),
        encoding="utf-8",
    )
    (d / "SOUL.md").write_text(f"# {name}\n", encoding="utf-8")
    (d / "IDENTITY.md").write_text(f"# {name}\n", encoding="utf-8")
    (d / "tool-registry.jsonc").write_text(
        json.dumps({"arms": ["web_read"], "private_skills": ["search_skills"]}),
        encoding="utf-8",
    )


def test_build_echo_org_roster_prompt_includes_agents_routing_and_guardrails(
    tmp_path: Path,
) -> None:
    reg = AgentRegistry()
    reg.register(_make_stub_agent("echo", "Echo", "self"))
    reg.register(_make_stub_agent("kane", "Kane", "Engineering partner"))
    reg.register(_make_stub_agent("eve", "Eve", "AI Chief of Staff"))

    cfg_path = tmp_path / "delegation_routing.json"
    upsert_routing_rule(
        topic="Frontend & Code",
        agent_id="kane",
        keywords=["react", "typescript"],
        note="Default engineering lead",
        config_path=cfg_path,
    )

    prompt = build_echo_org_roster_prompt(reg, config_path=cfg_path)
    assert "<org-agent-roster>" in prompt
    assert "`kane` (Kane): Engineering partner" in prompt
    assert "`eve` (Eve): AI Chief of Staff" in prompt
    assert "`echo` (Echo)" not in prompt
    assert "<delegation-routing-preferences>" in prompt
    assert "Frontend & Code (keywords: react, typescript): 优先委派 `kane`" in prompt
    assert "<delegation-guardrails>" in prompt


def test_org_agent_management_skills_crud_and_core_protection(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))
    agents_dir = tmp_path / "agents"
    _seed_disk_agent(agents_dir, "kane", "Kane")

    reg = AgentRegistry()
    reg.register(_make_stub_agent("kane", "Kane", "Engineering partner"))
    bind_org_agent_registry(reg, runtime=None, agents_dir=agents_dir)

    skill_reg = SkillRegistry()
    assert register_org_agent_management_skills(skill_reg) == 6

    listed = _list_org_agents()
    assert listed["success"] is True
    assert listed["agents"][0]["agent_id"] == "kane"

    # Protected core role cannot be disabled or overwritten via create
    blocked_toggle = _toggle_org_agent(agent_id="kane", enabled=False)
    assert blocked_toggle["success"] is False
    assert "cannot be disabled" in blocked_toggle["error"]

    blocked_create = _create_or_clone_org_agent(agent_id="eve", display_name="Fake Eve")
    assert blocked_create["success"] is False

    # Clone existing agent into custom specialist
    created = _create_or_clone_org_agent(
        agent_id="qa_bot",
        display_name="QA Bot",
        clone_from="kane",
        description="Automated test reviewer",
        private_skills=["run_tests"],
    )
    assert created["success"] is True
    assert created["cloned_from"] == "kane"
    assert (agents_dir / "qa_bot" / "profile.jsonc").is_file()

    # Update custom role profile, skills, budget, and soul
    updated = _update_org_agent(
        agent_id="qa_bot",
        model="gpt-6-astra",
        add_skills=["lint_check"],
        soul_append="Always verify edge cases.",
        max_usd=2.5,
    )
    assert updated["success"] is True
    assert set(updated["updated_fields"]) == {
        "model",
        "budget.max_usd",
        "private_skills",
        "soul",
    }

    # Toggle custom role off and back on
    disabled_res = _toggle_org_agent(agent_id="qa_bot", enabled=False)
    assert disabled_res["success"] is True
    assert disabled_res["enabled"] is False
    assert any(a["agent_id"] == "qa_bot" for a in _list_org_agents(include_disabled=True)["agents"])
    assert not any(
        a["agent_id"] == "qa_bot" for a in _list_org_agents(include_disabled=False)["agents"]
    )

    enabled_res = _toggle_org_agent(agent_id="qa_bot", enabled=True)
    assert enabled_res["success"] is True
    assert enabled_res["enabled"] is True

    # Routing preference tool roundtrip
    added_rule = _set_delegation_routing_rule(
        topic="Calendar & Mail",
        agent_id="kane",
        keywords=["schedule", "email"],
        note="Route test",
    )
    assert added_rule["success"] is True
    assert len(added_rule["rules"]) == 1
    assert len(_list_delegation_routing_rules()["rules"]) == 1

    # Restore clean global binding after test
    bind_org_agent_registry(None, runtime=None, agents_dir=None)


def test_delegation_routing_router_crud(tmp_path: Path) -> None:
    cfg_path = tmp_path / "routing.json"
    app = FastAPI()
    app.include_router(
        create_delegation_routing_router(config_path_getter=lambda: cfg_path, require_auth=False)
    )
    client = TestClient(app)

    res0 = client.get("/api/delegation/routing")
    assert res0.status_code == 200
    assert res0.json()["rules"] == []
    assert res0.json()["guardrails"]["max_parallel_delegations"] == 4

    res_post = client.post(
        "/api/delegation/routing/rules",
        json={
            "topic": "Code Delivery",
            "keywords": ["code", "bug"],
            "agent_id": "kane",
            "note": "Primary engineering owner",
        },
    )
    assert res_post.status_code == 200
    rule_id = res_post.json()["rule"]["id"]
    assert res_post.json()["rule"]["agent_id"] == "kane"

    res_put = client.put(
        "/api/delegation/routing/guardrails",
        json={"max_parallel_delegations": 6, "max_turn_usd": 3.5},
    )
    assert res_put.status_code == 200
    assert res_put.json()["guardrails"]["max_parallel_delegations"] == 6
    assert res_put.json()["guardrails"]["max_turn_usd"] == 3.5

    res_del = client.delete(f"/api/delegation/routing/rules/{rule_id}")
    assert res_del.status_code == 200
    assert res_del.json()["deleted"] is True
    assert res_del.json()["rules"] == []
