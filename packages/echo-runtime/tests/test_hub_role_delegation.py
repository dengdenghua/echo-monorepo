"""Public delegation selects installed HUB roles and executes their full policy."""

from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from runtime.execution.agents.base import AgentRegistry
from runtime.execution.parallel_agents.stack_runner import make_stack_subagent_runner
from runtime.execution.subagents import bridge, market_bridge
from runtime.execution.subagents.registry import SubagentDefinition, SubagentRegistry
from runtime.execution.suckers import _delegation_skills_common as common


@pytest.fixture
def installed(monkeypatch):
    role = SimpleNamespace(
        agent_id="hub-health",
        display_name="健康顾问",
        soul="Installed health role instructions",
        arms=[SimpleNamespace(allowed_skills=["read_file"])],
        extra_skills=["health_skill"],
        capabilities={"execution_backend": "opencode_server"},
        model=None,
    )
    registry = AgentRegistry()
    registry.register(role)
    runner = make_stack_subagent_runner(SimpleNamespace(), agent_registry=registry)
    identity = market_bridge.MarketIdentity(
        "hub-health",
        "健康顾问",
        "/api/agents/hub-health/avatar",
        "健康研究",
        "/roles/hub-health/SOUL.md",
    )
    broken = market_bridge.MarketIdentity("broken", "Broken", "", "Invalid tool policy")
    monkeypatch.setattr(
        market_bridge, "market_identity_index", lambda: {"hub-health": identity, "broken": broken}
    )
    monkeypatch.setattr(bridge, "_RUNNER", runner)
    return role, registry, runner


def test_solo_delegation_exposes_virtual_roles_and_rejects_registered_personas(installed):
    from runtime.execution.suckers import _delegation_skills_agent as solo_agent
    from runtime.execution.suckers import _delegation_skills_parallel as solo_parallel
    from runtime.execution.suckers.agent_meta_skills import _query_skill_for_registry
    from runtime.execution.suckers.registry import Skill, SkillRegistry

    skills = SkillRegistry()
    skills.register(
        Skill(
            name="call_agent",
            description="Old cached catalog",
            trusted_source="skill://public/call_agent",
            handler=lambda: None,
        ),
        verify_tests=False,
    )
    query = _query_skill_for_registry(skills)
    meta = query(name="call_agent")
    virtual_ids = {r["agent_id"] for r in meta["virtual_roles"]}
    assert {"explorer", "researcher", "reviewer", "debugger"} <= virtual_ids
    assert "kane" not in virtual_ids
    assert "hub-health" not in virtual_ids

    allowed = common._allowed_agent_ids()
    assert {"explorer", "researcher", "reviewer"} <= allowed
    assert "hub-health" not in allowed and "kane" not in allowed
    assert common._is_registered_persona_id("kane")
    assert common._is_registered_persona_id("Kane")
    assert common._is_registered_persona_id("hub-health")
    assert not common._is_registered_persona_id("explorer")
    assert common._resolve_custom_agent_id("deps-auditor", allowed) == ("reviewer", "deps-auditor")
    assert common._resolve_custom_agent_id("docs-analyzer", allowed)[1] == "docs-analyzer"

    catalog = common._format_role_catalog()
    assert "explorer" in catalog and "researcher" in catalog
    assert "hub-health" not in catalog and "kane" not in catalog

    rejected = solo_agent._call_agent(agent_id="kane", prompt="Check repo")
    assert rejected["success"] is False
    assert "virtual temporary roles" in rejected["error"]

    rejected_market = solo_agent._call_agent(agent_id="hub-health", prompt="Check repo")
    assert rejected_market["success"] is False
    assert "virtual temporary roles" in rejected_market["error"]

    rejected_parallel = solo_parallel._call_agent_parallel(
        [{"agent_id": "zero", "prompt": "Read README.md"}]
    )
    assert rejected_parallel["ok"] is False
    assert "virtual temporary roles" in rejected_parallel["error"]


def test_virtual_subagent_identity_skips_registered_market_portraits(monkeypatch):
    from runtime.execution.subagents._bridge_identity import _resolve_display_identity
    from runtime.execution.suckers._delegation_skills_common import (
        _allowed_agent_ids,
        _resolve_custom_agent_id,
    )

    codename, _avatar, display_name, _desc, avatar_url, source = _resolve_display_identity(
        "reviewer",
        "deps-auditor",
        virtual_subagent=True,
    )
    assert source == "virtual-subagent"
    assert avatar_url == ""
    assert codename == "Deps Auditor"
    assert display_name == "Deps Auditor"

    zh_codename, _zh_av, zh_display, *_ = _resolve_display_identity(
        "reviewer",
        "依赖审计",
        virtual_subagent=True,
    )
    assert zh_codename == "依赖审计"
    assert zh_display == "依赖审计"

    builtin_codename, _b_av, builtin_display, *_ = _resolve_display_identity(
        "researcher",
        "researcher",
        virtual_subagent=True,
    )
    assert builtin_codename == "Research Specialist"
    assert builtin_display == "Research Specialist"

    allowed = _allowed_agent_ids()
    assert _resolve_custom_agent_id("依赖审计", allowed) == ("reviewer", "依赖审计")
    assert _resolve_custom_agent_id("文档调研", allowed) == ("researcher", "文档调研")


def test_host_ephemeral_runner_routes_antigravity_engine(monkeypatch):
    from runtime.execution.ephemeral_roles import make_host_ephemeral_runner
    from runtime.execution.request import (
        ExecutionRequest,
        ExecutionResources,
        ExecutionTask,
        execution_request_scope,
    )
    from runtime.execution.suckers.ephemeral_agents_registration import (
        EphemeralCall,
        EphemeralRoleDef,
    )
    from runtime.platform.process.scope import ExecutionScope
    from runtime.platform.process.session import Session, session_scope

    calls: list[dict] = []

    def fake_agy(stack, agent, goal, *, context, interrupted, tool_ceiling=None, on_event=None):
        calls.append(
            {"agent": agent, "goal": goal, "tool_ceiling": tool_ceiling, "context": context}
        )
        return "AGY_VIRTUAL_OK"

    monkeypatch.setattr("runtime.execution.antigravity_roles.run_role_sync", fake_agy)
    task = ExecutionTask(
        task_id="turn-agy",
        thread_id="thread-agy",
        actor_id="local:guest",
        tenant_id="local",
        goal="inspect",
        permissions=ExecutionScope("code", "code", (), ()),
        resources=ExecutionResources(token_target=10000, usd_target=1.0, deadline=None),
        execution_engine="antigravity",
    )
    runner = make_host_ephemeral_runner(
        SimpleNamespace(config=SimpleNamespace(execution=SimpleNamespace(member_engine="echo")))
    )
    call = EphemeralCall(
        role=EphemeralRoleDef(
            id="explorer",
            display_name="Codebase Explorer",
            description="explore",
            system_prompt="explore",
            tool_allowlist=("read_file",),
        ),
        user_prompt="read pyproject.toml",
        composed_system_prompt="explore system",
        caller_thread_id="thread-agy",
        caller_agent_id="eve",
        context={"tool_allowlist": ["read_file"], "model_name": "antigravity/claude-sonnet-5-5"},
    )
    with (
        execution_request_scope(ExecutionRequest(task, "inspect")),
        session_scope(Session(thread_id="thread-agy")),
    ):
        out = runner(call)
    assert out == "AGY_VIRTUAL_OK"
    assert len(calls) == 1
    assert calls[0]["agent"].agent_id == "explorer"
    assert calls[0]["tool_ceiling"] == frozenset({"read_file"})


def test_market_dispatch_retains_loaded_role_over_same_named_prompt_definition(
    installed, monkeypatch
):
    role, _, runner = installed
    legacy = SubagentRegistry()
    legacy.register(
        SubagentDefinition(name=role.agent_id, description="shadow", system_prompt="Wrong prompt")
    )
    monkeypatch.setattr(bridge, "_REGISTRY", legacy)
    run = Mock(return_value="HUB_RESULT")
    monkeypatch.setattr("runtime.execution.opencode_roles.run_role_sync", run)
    result = bridge._dispatch(
        agent_id=role.agent_id,
        prompt="Read-only verification",
        context={},
        timeout_s=30,
        session=None,
        event_emitter=None,
        runner=runner,
    )
    assert result["success"] is True and result["output"] == "HUB_RESULT"
    assert result["identity_source"] == "agent-market"
    assert result["market_agent_id"] == role.agent_id
    assert run.call_args.args[1] is role
    assert run.call_args.args[1].arms == role.arms
    assert run.call_args.args[1].extra_skills == ["health_skill"]
    assert run.call_args.kwargs["context"]["subagent_scope"] == "market"

    installed[1].remove(role.agent_id)
    run.reset_mock()
    missing = bridge._dispatch(
        agent_id=role.agent_id,
        prompt="Test",
        context={"_require_installed_market_role": True},
        timeout_s=30,
        session=None,
        event_emitter=None,
        runner=runner,
    )
    assert missing["success"] is False
    assert "no substitute" in missing["error"]
    run.assert_not_called()
