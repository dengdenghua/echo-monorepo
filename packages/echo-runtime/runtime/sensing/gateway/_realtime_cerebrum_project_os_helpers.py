"""Principal, hook, control-execution, and output helpers for _realtime_cerebrum_project_os."""

from __future__ import annotations

import json
from typing import Any
from uuid import uuid4

from runtime.projectos.governance import governed_milestone_spec
from runtime.projectos.model import PROJECT_ORIGIN_CHAT
from runtime.protocol import ReasoningItem


def resolve_project_os_principal(
    runtime: Any,
    emitter: Any,
    context: dict[str, Any],
    thread_id: str,
) -> tuple[str, str, bool]:
    """Validate emitter vs context principal and resolve authenticated ownership."""
    emitter_actor = str(getattr(emitter, "actor_id", None) or "").strip()
    emitter_tenant = str(getattr(emitter, "tenant_id", None) or "").strip()
    context_actor = str(context.get("owner_actor_id") or "").strip()
    context_tenant = str(context.get("tenant_id") or "").strip()
    if emitter_actor and context_actor and emitter_actor != context_actor:
        raise PermissionError("realtime project principal does not match turn context")
    if emitter_tenant and context_tenant and emitter_tenant != context_tenant:
        raise PermissionError("realtime project tenant does not match turn context")
    owner_id = emitter_actor or context_actor
    tenant_id = emitter_tenant or context_tenant
    if owner_id and not tenant_id:
        tenant_id = f"legacy:{owner_id}"
    authenticated_project = bool(owner_id and tenant_id)

    if authenticated_project:
        from runtime.sensing.gateway.thread_access import ThreadAccessResolver

        if runtime._thread_store is None:
            raise PermissionError("authenticated project thread state is unavailable")
        access = ThreadAccessResolver(
            thread_store=runtime._thread_store,
            group_store=runtime._cowork_group_store,
            collaboration_store=runtime._collaboration_store,
        ).resolve(thread_id, owner_id, tenant_id)
        if access.thread is None or not access.can_manage:
            raise PermissionError("only the thread owner can control Project OS")
        owner_id = access.owner_actor_id or owner_id
        tenant_id = access.tenant_id or tenant_id
    return owner_id, tenant_id, authenticated_project


def configure_project_os_store_and_hooks(
    runtime: Any,
    turn: Any,
    emitter: Any,
    leader: Any,
    *,
    thread_id: str,
    owner_id: str,
    tenant_id: str,
    authenticated_project: bool,
    add_planning_hooks_fn: Any,
) -> tuple[Any, dict[str, Any]]:
    """Build scoped ``project_store`` and ``project_hooks`` for ``_drive_project_os``."""
    if runtime._project_store is None:
        from runtime.projectos.store import ProjectStore

        runtime._project_store = ProjectStore()

    project_store = runtime._project_store
    project_hooks = dict(runtime._project_os_hooks)
    if (
        getattr(getattr(turn, "execution", None), "engine", None) == "opencode"
        and leader is not None
    ):
        from functools import partial

        from runtime.projectos.execution_router import OpenCodePlanningRouter
        from runtime.projectos.initiation import prepare_proposal
        from runtime.projectos.llm_hooks import create_llm_hooks

        router = OpenCodePlanningRouter(
            runtime._stack,
            leader,
            lambda: emitter.is_turn_interrupted(turn.id),
        )
        selected_model = (turn.params.model if turn.params else None) or "big-pickle"
        selected_hooks = create_llm_hooks(router, model=selected_model)
        for key in ("generate_milestones", "decompose_tasks", "qa_task"):
            project_hooks[key] = selected_hooks[key]
        project_hooks["prepare_initiation"] = partial(
            prepare_proposal,
            router,
            model=selected_model,
        )
    add_planning_hooks_fn(runtime, turn, project_hooks)

    if authenticated_project:
        from runtime.safety.auth.scope import TenantScope
        from runtime.sensing.gateway.thread_workspace import verified_managed_workspace

        project_store = project_store.with_scope(
            TenantScope(tenant_id=tenant_id, actor_id=owner_id)
        )

        def _resolve_thread_context(resolved_thread_id: str) -> dict[str, Any]:
            if (
                resolved_thread_id != thread_id
                or runtime._thread_store is None
                or runtime._workspaces is None
                or not hasattr(runtime._thread_store, "get")
            ):
                raise RuntimeError("project must be bound to its authenticated thread")
            thread = runtime._thread_store.get(resolved_thread_id)
            raw_metadata = thread.get("metadata") if isinstance(thread, dict) else None
            thread_metadata = raw_metadata if isinstance(raw_metadata, dict) else {}
            if thread_metadata.get("owner_actor_id") != owner_id:
                raise PermissionError("project thread belongs to another actor")
            if thread_metadata.get("tenant_id") != tenant_id:
                raise PermissionError("project thread belongs to another tenant")
            workspace = verified_managed_workspace(
                runtime._workspaces.root,
                thread_id=resolved_thread_id,
                metadata=thread_metadata,
            )
            if workspace is None:
                raise RuntimeError("project thread has no verified managed workspace")
            layout = runtime._workspaces.bind_managed(resolved_thread_id, workspace)
            return {
                "workspace_path": str(layout.root),
                "runtime_session_metadata": {
                    "thread_id": resolved_thread_id,
                    "workspace_path": str(layout.root),
                    "_artifact_output_root": str(layout.final),
                    "tenant_id": tenant_id,
                    "owner_actor_id": owner_id,
                },
            }

        project_hooks["resolve_thread_context"] = _resolve_thread_context

    return project_store, project_hooks


def parse_control_and_prepare_goal(
    *,
    control: dict[str, Any] | None,
    project_store: Any,
    thread_id: str,
    intent: Any,
    text: str,
    context: dict[str, Any],
    help_text: str,
) -> tuple[str | None, dict[str, Any]]:
    """Normalise control command, max_ticks, goal, name, and review/refine IDs."""
    goal = str(getattr(intent, "normalized_goal", "") or text or "").strip() or "当前目标"
    raw_name = str(context.get("team_name") or context.get("project") or "").strip()
    name = raw_name[:80] if raw_name else "当前项目"
    try:
        max_ticks = int(context.get("project_os_max_ticks") or 50)
    except (TypeError, ValueError):
        max_ticks = 50
    max_ticks = max(1, min(max_ticks, 200))

    if control is not None and control.get("type") == "help":
        return help_text, {}

    review_id = ""
    refine_id = ""
    feedback = ""
    if control is not None and control.get("type") in {"review", "refine"}:
        if project_store.project_for_thread(thread_id) is not None:
            return "项目已经建立，无需重复立项。请在项目面板查看当前阶段。", {}
        if control["type"] == "refine":
            refine_id = control["proposal_id"]
            feedback = control["feedback"]
        else:
            review_id = control["proposal_id"]
        control = None
    if control is not None and control.get("type") == "run":
        if control.get("max_ticks") == 1:
            if project_store.project_for_thread(thread_id) is None:
                return "请先完成立项，再推进项目。", {}
            max_ticks = 1
        explicit_goal = str(control.get("goal") or "").strip()
        if explicit_goal:
            goal = explicit_goal
        control = None
    return None, {
        "goal": goal,
        "name": name,
        "max_ticks": max_ticks,
        "control": control,
        "review_id": review_id,
        "refine_id": refine_id,
        "feedback": feedback,
    }


def apply_approved_initiation_milestones(
    runtime: Any,
    leader: Any,
    proposal: Any,
    project_hooks: dict[str, Any],
) -> tuple[str, str]:
    """Bind owner-approved milestones onto ``project_hooks`` and return ``(name, goal)``."""
    registry = getattr(runtime, "_agent_registry", None)
    names = {a.agent_id: a.display_name for a in registry.all_agents()} if registry else {}
    names[leader.agent_id] = leader.display_name
    goal = proposal.render(names)

    from runtime.projectos.model import Milestone

    def approved_milestones(_goal: str) -> list[Milestone]:
        milestones: list[Milestone] = []
        for phase_number, description in enumerate(proposal.milestones, 1):
            milestones.append(
                Milestone(
                    id=f"MS-{uuid4().hex[:12]}",
                    name=description,
                    goal=description,
                    spec=governed_milestone_spec(
                        {leader.agent_id}
                        | {
                            n.agent_id
                            for n in proposal.staffing
                            if n.kind == "ai" and n.agent_id and phase_number in n.phases
                        },
                        ai_budget_usd=proposal.ai_budget_usd,
                        approved_brief=proposal.render(names),
                        max_tasks=proposal.max_tasks_per_phase,
                    ),
                    success_criteria=[description],
                    dependencies=[milestones[-1].id] if milestones else [],
                )
            )
        return milestones

    project_hooks["generate_milestones"] = approved_milestones
    return proposal.name, goal


async def handle_project_os_pre_run_actions(
    *,
    runtime: Any,
    turn: Any,
    log: Any,
    emitter: Any,
    project_store: Any,
    thread_id: str,
    control: dict[str, Any] | None,
    owner_id: str,
    tenant_id: str,
) -> bool:
    """Handle accept/budget/authorize_phase gates. Return True when execution should continue."""
    if control is not None and control.get("type") == "accept":
        from runtime.sensing.gateway.realtime_project_acceptance import accept_delivery

        await accept_delivery(
            runtime,
            turn,
            log,
            emitter,
            project_store=project_store,
            thread_id=thread_id,
            milestone_id=control.get("milestone_id", ""),
            owner_id=owner_id,
            tenant_id=tenant_id,
        )
        return False

    existing_project = project_store.project_for_thread(thread_id)
    if control is not None and control.get("type") == "budget":
        from runtime.sensing.gateway.realtime_project_phase import adjust_budget

        await adjust_budget(
            runtime,
            turn,
            log,
            emitter,
            store=project_store,
            project=existing_project,
            value=control.get("value"),
            owner_id=owner_id,
            tenant_id=tenant_id,
        )
        return False

    if existing_project is not None and (control is None or control.get("run")):
        from runtime.sensing.gateway.realtime_project_phase import authorize_phase

        if not await authorize_phase(
            runtime,
            turn,
            log,
            emitter,
            store=project_store,
            project=existing_project,
            owner_id=owner_id,
            tenant_id=tenant_id,
        ):
            return False
    return True


def execute_project_os_sync(
    *,
    runtime: Any,
    project_store: Any,
    thread_id: str,
    control: dict[str, Any] | None,
    project_hooks: dict[str, Any],
    owner_id: str,
    tenant_id: str,
    max_ticks: int,
    name: str,
    goal: str,
    newly_initiated: bool,
    help_text: str,
) -> dict[str, Any]:
    """Blocking Project OS execution/control body invoked inside ``run_project_worker``."""
    from runtime.projectos.group_execution import (
        engine_for_group,
        full_project_state,
        run_project_from_group,
    )

    if control is None:
        return run_project_from_group(
            project_store,
            runtime._cowork_group_store,
            thread_id,
            name=name,
            goal=goal,
            hooks=project_hooks,
            run=not newly_initiated,
            max_ticks=max_ticks,
            reuse_active=True,
            actor=owner_id or "project-os",
            owner_id=owner_id,
            tenant_id=tenant_id,
            subagent_runner=getattr(runtime, "_subagent_runner", None),
            origin=PROJECT_ORIGIN_CHAT,
        )

    project = project_store.project_for_thread(thread_id)
    if project is None:
        return {
            "ok": False,
            "error": "project_not_found",
            "message": "Project OS 当前线程还没有可恢复或干预的项目。",
        }
    if control.get("type") in {"report", "retro"}:
        state = full_project_state(project_store, project.id) or {}
        return {
            "ok": True,
            "roster": [],
            "reused": True,
            "control": control,
            "result": {"final_status": project.status},
            **state,
        }
    if control.get("type") not in {"recover", "task"}:
        return {
            "ok": False,
            "error": "unknown_project_command",
            "message": help_text,
        }

    engine = engine_for_group(
        project_store,
        runtime._cowork_group_store,
        thread_id,
        hooks=project_hooks,
        owner_id=owner_id,
        tenant_id=tenant_id,
        subagent_runner=getattr(runtime, "_subagent_runner", None),
        require_execution_binding=True,
    )
    if control.get("type") == "recover":
        intervention = engine.recover(project.id, task_ids=control.get("task_ids") or [])
    else:
        intervention = engine.intervene_task(
            project.id,
            str(control.get("task_id") or ""),
            action=str(control.get("action") or ""),
            assigned_agent=control.get("assigned_agent"),
            assigned_role=control.get("assigned_role"),
            output=control.get("output"),
            reason=str(control.get("reason") or ""),
            cascade=bool(control.get("cascade", True)),
        )
        intervention_events = [str(event) for event in (intervention.get("events") or [])]
        if any(
            event.startswith(
                (
                    "task_not_found:",
                    "milestone_not_found:",
                    "unknown_task_action:",
                    "project_not_intervenable:",
                )
            )
            for event in intervention_events
        ):
            state = full_project_state(project_store, project.id) or {}
            return {
                "ok": False,
                "error": "project_task_intervention_failed",
                "message": "Project OS 任务控制命令未执行：" + ", ".join(intervention_events),
                "control": control,
                "intervention": intervention,
                **state,
            }

    result = (
        engine.run(project.id, max_ticks=max_ticks)
        if control.get("run")
        else {"final_status": intervention.get("project_status")}
    )
    state = full_project_state(project_store, project.id) or {}
    return {
        "ok": True,
        "roster": [],
        "reused": True,
        "control": control,
        "intervention": intervention,
        "result": result,
        **state,
    }


async def emit_project_os_outcome(
    runtime: Any,
    turn: Any,
    log: Any,
    emitter: Any,
    *,
    state: dict[str, Any],
    project_store: Any,
    thread_id: str,
    newly_initiated: bool,
    todo_item_fn: Any,
    format_result_fn: Any,
) -> None:
    """Attach audit traces and emit todo/reasoning/message items for Project OS."""
    state["initiated_only"] = newly_initiated
    raw_project = state.get("project")
    project: dict[str, Any] = raw_project if isinstance(raw_project, dict) else {}
    project_id = project.get("id")
    if project_id and isinstance(state.get("trace"), dict):
        state["trace"]["audit_events"] = project_store.events_for_project(
            str(project_id),
            limit=20,
        )
    if project_id and state.get("control"):
        state["trace"] = {
            "schema": "echo.projectos.control_trace.v1",
            "thread_id": thread_id,
            "project_id": project.get("id"),
            "project_name": project.get("name"),
            "project_status": (
                state.get("result", {}).get("final_status")
                if isinstance(state.get("result"), dict)
                else project.get("status")
            ),
            "available_actions": state.get("available_actions") or [],
            "action_specs": state.get("action_specs") or [],
            "control": state.get("control"),
            "intervention": state.get("intervention"),
            "audit_events": project_store.events_for_project(
                str(project_id),
                limit=20,
            ),
        }
    todo_item = todo_item_fn(state)
    if todo_item is not None:
        await runtime._emit_todo_list(turn, log, emitter, todo_item)
    trace = state.get("trace")
    if isinstance(trace, dict):
        await runtime._emit_reasoning(
            turn,
            log,
            emitter,
            ReasoningItem(
                summary=["Project OS run trace"],
                content=json.dumps(trace, ensure_ascii=False, sort_keys=True),
            ),
        )
    await runtime._emit_agent_message(
        turn,
        log,
        emitter,
        (
            "立项已通过，团队和项目计划已建立，尚未执行任务。可在项目管理中审阅计划，"
            "准备好后再发送 /project run 启动执行。\n\n"
            if newly_initiated
            else ""
        )
        + format_result_fn(state),
    )
