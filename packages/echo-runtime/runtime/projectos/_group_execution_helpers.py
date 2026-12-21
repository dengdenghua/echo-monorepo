"""Helper functions for executing Project OS tasks over cowork groups."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any
from uuid import uuid4

from runtime.projectos.model import Task


def call_group_team_agent(
    agent_id: str,
    prompt: str,
    timeout_s: int = 300,
    *,
    agent_caller: Callable[[str, str, int], dict[str, Any]] | None = None,
    subagent_runner: Callable[..., str] | None = None,
    execution_context: dict[str, Any] | None = None,
    role_context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Dispatch a single team member call inside an inherited host execution boundary."""
    if agent_caller is not None:
        return agent_caller(agent_id, prompt, timeout_s)
    from runtime.execution.host_boundary import (
        create_host_execution_boundary,
        inherit_host_execution_session,
    )
    from runtime.execution.subagents import call_subagent
    from runtime.execution.subagents.execution_context import parent_execution_task
    from runtime.platform.process.session import Session

    project_context = dict(execution_context or {})
    host_parent = project_context.pop("_host_execution_session", None)
    thread_id = str(project_context.get("thread_id") or "")
    actor = str(project_context.get("owner_id") or project_context.get("actor") or "")
    tenant_id = str(project_context.get("tenant_id") or "")
    project_id = str(project_context.get("project_id") or "")
    task_id = str(project_context.get("task_id") or "")
    workspace_path = project_context.get("workspace_path")
    inherited_metadata = project_context.get("runtime_session_metadata")
    runtime_session_metadata = (
        dict(inherited_metadata) if isinstance(inherited_metadata, dict) else {}
    )
    runtime_session_metadata.update(
        {
            "source": "projectos_team_task",
            "project_id": project_id,
            "task_id": task_id,
            "tenant_id": tenant_id,
        }
    )
    if isinstance(workspace_path, str) and workspace_path:
        runtime_session_metadata.setdefault("workspace_path", workspace_path)
        runtime_session_metadata.setdefault("mode", "code")

    dispatch_context: dict[str, Any] = dict(role_context or {})
    dispatch_context.pop("_host_execution_session", None)
    dispatch_context.pop("_host_cancellation_token", None)
    dispatch_context.update(
        {
            "source": "projectos_team_task",
            "task_id": task_id,
            "projectos": {
                key: value for key, value in project_context.items() if not callable(value)
            },
            "runtime_session_metadata": runtime_session_metadata,
        }
    )
    # Each parallel member has its own receipt state. A sibling receipt
    # must not suppress this member's missing-usage fallback.
    usage_received: list[bool] = []
    report_usage = project_context.get("record_project_usage")
    if callable(report_usage):

        def record_member_usage(result: Any) -> None:
            report_usage(result)
            usage_received.append(True)

        dispatch_context["record_project_usage"] = record_member_usage

    if thread_id:
        dispatch_context["thread_id"] = thread_id
    if actor:
        dispatch_context["actor"] = actor
    if tenant_id:
        dispatch_context["tenant_id"] = tenant_id
    if isinstance(workspace_path, str) and workspace_path:
        dispatch_context["workspace_path"] = workspace_path

    if actor and not tenant_id:
        tenant_id = f"legacy:{actor}"
        runtime_session_metadata["tenant_id"] = tenant_id
        dispatch_context["tenant_id"] = tenant_id

    project_thread_id = thread_id or f"projectos-team-{uuid4().hex}"
    if isinstance(host_parent, Session) and parent_execution_task(host_parent) is not None:
        project_session = inherit_host_execution_session(
            host_parent,
            thread_id=project_thread_id,
            actor_id=actor or None,
            tenant_id=tenant_id or None,
            metadata=runtime_session_metadata,
        )
    else:
        if workspace_path:
            runtime_session_metadata.setdefault("mode", "code")
        project_session = create_host_execution_boundary(
            task_id=f"projectos-team-{task_id or uuid4().hex}",
            thread_id=project_thread_id,
            goal=prompt,
            timeout_s=float(timeout_s),
            actor_id=actor or None,
            tenant_id=tenant_id or None,
            metadata=runtime_session_metadata,
        ).session

    call_kwargs: dict[str, Any] = {
        "context": dispatch_context,
        "session": project_session,
        "timeout_s": timeout_s,
        "timeout_seconds": float(timeout_s),
    }
    if subagent_runner is not None:
        call_kwargs["runner"] = subagent_runner
    try:
        result = call_subagent(agent_id, prompt, **call_kwargs)
        if callable(report_usage) and not usage_received:
            report_usage(result)
        return {
            "success": bool(result.get("success")),
            "output": str(result.get("output") or result.get("parsed") or ""),
            "error": result.get("error"),
        }
    except Exception as exc:  # noqa: BLE001 — isolate one member's failure
        return {
            "success": False,
            "output": "",
            "error": f"{type(exc).__name__}: {exc}",
        }


def resolve_group_team_host_session(
    *,
    task: Task,
    prompt: str,
    context: dict[str, Any],
) -> Any:
    """Resolve or create a root host execution session for a team project task."""
    from runtime.execution.host_boundary import create_host_execution_boundary
    from runtime.execution.subagents.execution_context import parent_execution_task
    from runtime.platform.process.session import current_session

    parent = current_session()
    if parent is not None and parent_execution_task(parent) is not None:
        return parent

    actor = str(context.get("owner_id") or context.get("actor") or "")
    tenant_id = str(context.get("tenant_id") or "")
    if actor and not tenant_id:
        tenant_id = f"legacy:{actor}"
    thread_id = str(context.get("thread_id") or "") or f"projectos-{uuid4().hex}"
    raw_metadata = context.get("runtime_session_metadata")
    metadata = dict(raw_metadata) if isinstance(raw_metadata, dict) else {}
    if context.get("workspace_path"):
        metadata.setdefault("mode", "code")
        metadata.setdefault("workspace_path", str(context["workspace_path"]))
    return create_host_execution_boundary(
        task_id=f"projectos-team-{task.id}-{uuid4().hex}",
        thread_id=thread_id,
        goal=prompt,
        timeout_s=900.0,
        actor_id=actor or None,
        tenant_id=tenant_id or None,
        metadata=metadata,
    ).session


def run_group_cluster_task(
    *,
    task: Task,
    prompt: str,
    ids: list[str],
    execution_context: dict[str, Any],
    call_agent: Callable[..., dict[str, Any]],
    compose_cluster_output: Callable[[dict[str, Any], str], str],
) -> str:
    """Execute a Project OS cluster task using `TeamRunner` over the cowork roster."""
    if not ids:
        raise RuntimeError("project cluster task needs at least one roster member")
    from runtime.safety.organization import (
        AgentSpec,
        CoordinationProtocol,
        Role,
        TeamTopology,
    )
    from runtime.safety.organization.team_runner import TeamRunner

    pool_id = ids[0]
    synth_id = task.assigned_agent or pool_id
    topology = TeamTopology(
        name="project-cluster",
        protocol=CoordinationProtocol.PARALLEL,
        agents={
            Role.PLANNER: AgentSpec(agent_id=synth_id),
            Role.RESEARCHER: AgentSpec(agent_id=pool_id, parallel_replicas=len(ids)),
            Role.SYNTHESIZER: AgentSpec(agent_id=synth_id),
        },
    )

    def _role_caller(
        *,
        agent_id: str,
        prompt: str,
        context: dict[str, Any] | None = None,
        timeout_seconds: int | None = None,
        use_cheap_model: bool = False,
        event_emitter: Callable[[dict[str, Any]], None] | None = None,
    ) -> dict[str, Any]:
        del use_cheap_model, event_emitter
        role = (context or {}).get("team_role")
        idx = (context or {}).get("team_replica_index")
        actual = agent_id
        if role == "researcher" and isinstance(idx, int) and 1 <= idx <= len(ids):
            actual = ids[idx - 1]
        return call_agent(
            actual,
            prompt,
            timeout_s=timeout_seconds or 300,
            execution_context=execution_context,
            role_context=context,
        )

    runner = TeamRunner(role_caller=_role_caller, timeout_seconds=900)
    return compose_cluster_output(runner.run(topology, prompt), prompt)
