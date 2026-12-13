"""Exercise the registered parallel tool while replacing only the external child runner."""

from __future__ import annotations

import pytest
from runtime.execution import subagents
from runtime.execution.subagents import market_bridge
from runtime.execution.suckers.ephemeral_agents import (
    EphemeralCall,
    EphemeralRoleDef,
    _compose_system_prompt,
)
from runtime.execution.suckers.ephemeral_runner import (
    MAX_DELEGATION_DEPTH,
    _clone_registry_with_delegation,
)
from runtime.execution.suckers.registry import SkillRegistry
from runtime.execution.suckers.role_delegation_guidance import get_delegation_guidance
from runtime.platform.process.session import Session

ROLE = EphemeralRoleDef(
    id="reviewer",
    display_name="Security Reviewer",
    description="Reviews permission boundaries",
    system_prompt="You are a security reviewer.",
    share_context=False,
    share_memory=False,
)


def _registry(context):
    call = EphemeralCall(
        role=ROLE,
        user_prompt="Review the plan",
        composed_system_prompt=ROLE.system_prompt,
        caller_thread_id="test-thread",
        caller_agent_id="eve",
        context=context,
    )
    source = SkillRegistry()
    cloned = _clone_registry_with_delegation(source, call=call, depth=context["delegation_depth"])
    assert not source.has("call_agent_parallel")
    return cloned


@pytest.fixture
def captured_children(monkeypatch):
    roles = {
        name: market_bridge.MarketIdentity(name, name, "", "Delegation test role")
        for name in ("reviewer", "researcher")
    }
    monkeypatch.setattr(market_bridge, "runnable_market_roles", lambda runner=None: roles)
    children = {}

    def record_child(*, agent_id, context, prompt, **kwargs):
        children[prompt] = context
        return {"success": True, "output": "reviewed", "agent_id": agent_id}

    monkeypatch.setattr(subagents, "call_subagent", record_child)
    return children


def test_recursive_delegation_end_to_end_with_guidance(captured_children):
    root = {
        "delegation_depth": 0,
        "subdelegation_budget": 100_000,
        "allow_subdelegation": True,
    }
    registry = _registry(root)
    assert registry.has("call_agent_parallel")
    result = registry.get("call_agent_parallel").handler(
        specs=[
            {"agent_id": "reviewer", "prompt": "Review", "allow_subdelegation": True},
            {"agent_id": "researcher", "prompt": "Research", "allow_subdelegation": True},
        ],
        context=root,
    )
    assert result["success_count"] == 2
    assert set(captured_children) == {"Review", "Research"}
    for child in captured_children.values():
        assert child["delegation_depth"] == 1
        assert child["orchestration_token_budget"] == 50_000
        assert child["subdelegation_budget"] == 25_000
        assert child["allow_subdelegation"] is True

    reviewer = captured_children["Review"]
    guidance = reviewer["delegation_guidance"]
    assert guidance == get_delegation_guidance("reviewer")
    assert "call_agent_parallel" in guidance
    assert "decompose" in guidance.lower()
    registry = _registry(reviewer)
    assert registry.has("call_agent_parallel")
    result = registry.get("call_agent_parallel").handler(
        specs=[{"agent_id": "researcher", "prompt": "Verify", "allow_subdelegation": True}],
        context=reviewer,
    )
    assert result["success_count"] == 1
    grandchild = captured_children["Verify"]
    assert grandchild["delegation_depth"] == 2
    assert grandchild["orchestration_token_budget"] == 25_000
    assert grandchild["subdelegation_budget"] == 12_500
    assert grandchild["allow_subdelegation"] is False
    assert not _registry(grandchild).has("call_agent_parallel")
    assert grandchild.get("delegation_guidance") is None
    assert "call_agent_parallel" not in _compose_system_prompt(ROLE, None, grandchild)
    assert reviewer["delegation_guidance"] == guidance


def test_role_delegation_guidance_coverage():
    for role_id in ("reviewer", "researcher", "implementer", "critic", "architect"):
        guidance = get_delegation_guidance(role_id)
        assert guidance is not None, f"Role {role_id} missing delegation guidance"
        assert len(guidance) > 100, f"Role {role_id} guidance too short"
        assert "call_agent_parallel" in guidance
        assert "orchestrate" in guidance.lower() or "decompose" in guidance.lower()


def test_delegation_guidance_injection_into_system_prompt():
    session = Session(thread_id="test-thread", actor="eve")
    enabled = {
        "delegation_depth": 0,
        "subdelegation_budget": 50_000,
        "allow_subdelegation": True,
        "delegation_guidance": get_delegation_guidance("reviewer"),
        "share_history": False,
    }
    prompt = _compose_system_prompt(ROLE, session, enabled)
    assert "## Hierarchical Orchestration" in prompt
    assert "call_agent_parallel" in prompt
    assert "decompose" in prompt.lower()

    disabled = {
        "delegation_depth": 2,
        "subdelegation_budget": 0,
        "allow_subdelegation": False,
        "share_history": False,
    }
    prompt = _compose_system_prompt(ROLE, session, disabled)
    assert "## Hierarchical Orchestration" not in prompt
    assert "call_agent_parallel" not in prompt


def test_parent_tool_use_id_tracking(captured_children):
    session = Session(
        actor="eve",
        thread_id="test-thread",
        metadata={"_active_parent_tool_use_id": "parent-tool-123"},
    )
    root = {"delegation_depth": 0, "subdelegation_budget": 50_000, "allow_subdelegation": True}
    result = (
        _registry(root)
        .get("call_agent_parallel")
        .handler(
            specs=[{"agent_id": "researcher", "prompt": "Research", "allow_subdelegation": True}],
            session=session,
            context=root,
        )
    )
    assert result["success_count"] == 1
    assert captured_children["Research"]["parent_tool_use_id"] == "parent-tool-123"


def test_max_delegation_depth_enforcement():
    assert MAX_DELEGATION_DEPTH == 2
    for depth in (0, 1, 2):
        registry = _registry(
            {
                "delegation_depth": depth,
                "subdelegation_budget": 10_000,
                "allow_subdelegation": True,
            }
        )
        assert registry.has("call_agent_parallel") is (depth < 2)


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
