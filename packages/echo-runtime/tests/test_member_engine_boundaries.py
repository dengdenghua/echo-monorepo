"""The code that selects a role engine must also work without the dispatch stack."""

import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest


def test_policy_bridge_and_run_log_do_not_load_task_runners():
    # Collection can already have imported the runners. Use a cold interpreter
    # so package initializers are covered without mutating the suite's modules.
    subprocess.run(
        [
            sys.executable,
            "-B",
            "-c",
            """
import sys
from runtime.execution import member_engine
from runtime.execution.subagents import bridge
from runtime.safety.organization import performance_log

assert member_engine.resolve_member_backend(None, None) == "native"
assert "runtime.execution.parallel_agents.stack_runner" not in sys.modules
assert "runtime.safety.organization.team_runner" not in sys.modules
""",
        ],
        cwd=Path(__file__).resolve().parents[1],
        check=True,
        timeout=30,
    )


@pytest.mark.parametrize(
    "task,parent,capabilities,expected",
    [
        ("codex", "codebuddy", {}, "codex_app_server"),
        ("codex", "codebuddy", {"codex_app_server": False}, "codebuddy_cli"),
        ("echo", "antigravity", {}, "antigravity_cli"),
        ("dsh", "acp", {}, "dsh_acp"),
        ("acp", "dsh", {}, "custom_acp"),
        ("echo", "codex", {"codex_app_server": False}, "opencode_server"),
        (None, "codex", {}, "opencode_server"),
    ],
)
def test_stack_runner_keeps_context_hooks_and_inheritance_order(
    monkeypatch, task, parent, capabilities, expected
):
    from runtime.execution.parallel_agents import stack_runner

    request = SimpleNamespace(task=SimpleNamespace(execution_engine=task)) if task else None
    session = SimpleNamespace(metadata={"_parent_execution_engine": parent})
    monkeypatch.setattr(stack_runner, "current_execution_request", lambda: request)
    monkeypatch.setattr(stack_runner, "current_session", lambda: session)
    stack = SimpleNamespace(
        config=SimpleNamespace(execution=SimpleNamespace(member_engine="opencode"))
    )
    agent = SimpleNamespace(capabilities=capabilities)
    assert stack_runner.member_execution_backend(stack, agent) == expected


def test_pinned_role_does_not_touch_session_or_request(monkeypatch):
    from runtime.execution.parallel_agents import stack_runner

    never = Mock(side_effect=AssertionError("looked up context for a pinned role"))
    monkeypatch.setattr(stack_runner, "current_execution_request", never)
    monkeypatch.setattr(stack_runner, "current_session", never)
    role = SimpleNamespace(capabilities={"execution_backend": "  ECHO  "})
    assert stack_runner.member_execution_backend(None, role) == "native"
    never.assert_not_called()


@pytest.mark.parametrize(
    "configured,runner,model",
    [
        ("echo", "opencode_server", "lightweight"),
        ("opencode", "native", None),
        ("invalid", "native", "lightweight"),
        ("invalid", "opencode_server", None),
    ],
)
def test_ephemeral_dispatch_uses_host_policy_before_runner_fallback(
    monkeypatch, configured, runner, model
):
    from runtime.execution.subagents import bridge
    from runtime.execution.suckers import ephemeral_agents

    stack = SimpleNamespace(
        config=SimpleNamespace(execution=SimpleNamespace(member_engine=configured))
    )
    dispatch = Mock(return_value={"success": True})
    monkeypatch.setattr(ephemeral_agents, "is_ephemeral_role", lambda _: True)
    monkeypatch.setattr(ephemeral_agents, "run_ephemeral_role", dispatch)
    monkeypatch.setattr(
        ephemeral_agents,
        "get_ephemeral_role_runner",
        lambda: SimpleNamespace(execution_backend=runner),
    )
    monkeypatch.setattr(bridge, "_resolve_cheap_subagent_model", lambda: "lightweight")
    context = {"_virtual_subagent": True, "react_stack": stack}
    bridge._dispatch(
        agent_id="temporary",
        prompt="test",
        timeout_s=5,
        session=None,
        event_emitter=None,
        use_cheap_model=True,
        context=context,
    )
    dispatch.assert_called_once()
    assert dispatch.call_args.kwargs["context"].get("model_name") == model
    assert "model_name" not in context
