"""Claimed-task execution runner extracted from ProjectEngine."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from runtime.execution.claim_guard import ExecutionClaimGuard
from runtime.execution.workspace_isolation import (
    IsolatedWorkspace,
    infer_workspace_mode,
)
from runtime.projectos._engine_task_interruptions import interrupt_claimed_task
from runtime.projectos.model import TEAM_MODES_AI, TEAM_MODES_HUMAN, Milestone, Project, Task
from runtime.projectos.plan_execute import evaluate_replan_redlines
from runtime.safety.approval.cancellation import current_cancellation_token

MAX_TASK_ATTEMPTS = 2
HUMAN_NODE_UNCLAIMED = "等待真人认领：本任务为真人执行节点，不交由 AI 代为完成。"


def _error_text(exc: BaseException) -> str:
    return f"{type(exc).__name__}: {exc}"


def run_claimed_task(
    engine: Any,
    project: Project,
    ms: Milestone,
    tasks: list[Task],
    task: Task,
    claim_id: str,
    events: list[str],
    guard: ExecutionClaimGuard,
) -> None:
    """Execute one atomically claimed ProjectOS task with workspace isolation and QA."""

    def commit(
        task: Task, claim_id: str, event: str, events: list[str], *, interrupted: bool = False
    ) -> bool:
        if guard.claim_lost:
            current = engine.store.get_task(task.id)
            if current is not None:
                current.status = "blocked"
                current.qa_verdict = {
                    "approved": False,
                    "reason": "execution claim lost; recovery required",
                }
                engine.store.finalize_task_claim(current, claim_id)
            events.append(f"task_stale_result_ignored:{task.id}")
            return False
        return engine._commit_task_claim(task, claim_id, event, events, interrupted=interrupted)

    try:
        guard.checkpoint()
        allowed = ms.spec.get("phase_agents")
        if task.team_mode not in TEAM_MODES_HUMAN:
            if (
                allowed is not None
                and task.assigned_agent
                and task.assigned_agent not in allowed
            ):
                raise ValueError("assigned agent is not authorized for this phase")
            task.assigned_agent = task.assigned_agent or engine._assign(task)
            if allowed is not None and task.assigned_agent not in allowed:
                raise ValueError("selected agent is not authorized for this phase")
    except Exception as exc:  # noqa: BLE001 — assignment is an injected hook
        interrupt_claimed_task(task, claim_id, events, commit)
        task.output = f"assignment error: {_error_text(exc)}"
        if task.attempts >= MAX_TASK_ATTEMPTS:
            task.status = "failed"
            event = f"task_failed:{task.id}" if False else f"task_failed_assignment:{task.id}"
        else:
            task.status = "pending"
            event = f"task_assignment_error_retry:{task.id}"
        commit(task, claim_id, event, events)
        current_cancellation_token().throw_if_cancelled()
        return
    context: dict[str, Any] = {}
    execution_started = False
    isolated_ws: IsolatedWorkspace | None = None
    try:
        try:
            guard.checkpoint()
            if not (task.qa_verdict or {}).get("review_error"):
                context_tasks = [task if item.id == task.id else item for item in tasks]
                context = engine._context(project, ms, context_tasks)
                context["task_id"] = task.id
                if task.input.get("planner_guidance"):
                    context["planner_guidance"] = str(task.input["planner_guidance"])
                if (
                    engine._workspace_isolator is not None
                    and task.team_mode not in TEAM_MODES_HUMAN
                    and isinstance(context.get("workspace_path"), str)
                    and context["workspace_path"]
                    and Path(context["workspace_path"]).is_dir()
                ):
                    requested_ws = str(
                        task.workspace_mode or task.input.get("workspace_mode") or ""
                    )
                    ws_mode = infer_workspace_mode(task.type, requested=requested_ws or None)
                    isolated_ws = engine._workspace_isolator.acquire(
                        context["workspace_path"],
                        worker_id=f"{task.id}-{task.assigned_agent or task.assigned_role}",
                        mode=ws_mode,
                    )
                    context["workspace_path"] = str(isolated_ws.work_path)
                    context["workspace_isolation"] = {
                        "mode": isolated_ws.mode,
                        "source_path": str(isolated_ws.source_path),
                        "work_path": str(isolated_ws.work_path),
                    }
                execution_started = True
                if task.team_mode in TEAM_MODES_HUMAN:
                    runner = engine._run_task_human
                    if runner is None:
                        task.status = "blocked"
                        task.output = HUMAN_NODE_UNCLAIMED
                        commit(task, claim_id, f"task_awaiting_human:{task.id}", events)
                        return
                    task.output = runner(task, context)
                    context["_usage_seen"] = True
                elif task.team_mode in TEAM_MODES_AI and engine._run_task_team is not None:
                    task.output = engine._run_task_team(task, context)
                else:
                    task.output = engine._execute(task, context)
                if ms.spec.get("ai_budget_usd") is not None and not context.get("_usage_seen"):
                    context["record_project_usage"]({})
        except Exception as exc:  # noqa: BLE001 — one task failing must not kill the loop
            if (
                execution_started
                and ms.spec.get("ai_budget_usd") is not None
                and not context.get("_usage_seen")
            ):
                from runtime.projectos.governance import record_usage

                record_usage(engine.store, project.id, {}, task_id=task.id, milestone_id=ms.id)
            interrupt_claimed_task(task, claim_id, events, commit)
            error_str = f"error: {type(exc).__name__}: {exc}"
            task.output = error_str
            if engine._maybe_handle_replan(
                project,
                ms,
                tasks,
                task,
                claim_id,
                events,
                commit,
                error_text=error_str,
                is_qa_reject=False,
            ):
                return
            if task.attempts >= MAX_TASK_ATTEMPTS:
                task.status = "failed"
                event = f"task_failed:{task.id}"
            else:
                task.status = "pending"
                event = f"task_error_retry:{task.id}"
            commit(task, claim_id, event, events)
            return
        interrupt_claimed_task(task, claim_id, events, commit, preserve_output=True)
        if (
            engine._replan_milestone is not None
            and evaluate_replan_redlines(task, output=str(task.output or "")) is not None
            and engine._maybe_handle_replan(
                project,
                ms,
                tasks,
                task,
                claim_id,
                events,
                commit,
                error_text="",
                is_qa_reject=False,
            )
        ):
            return
        try:
            guard.checkpoint()
            verdict = engine._qa(task, ms)
        except Exception as exc:  # noqa: BLE001 — QA is an injected hook
            interrupt_claimed_task(task, claim_id, events, commit, preserve_output=True)
            task.qa_verdict = {
                "approved": False,
                "review_error": True,
                "reason": f"qa error: {_error_text(exc)}",
            }
            if task.attempts >= MAX_TASK_ATTEMPTS:
                task.status = "failed"
                event = f"task_failed_qa_error:{task.id}"
            else:
                task.status = "pending"
                event = f"task_qa_error_retry:{task.id}"
            commit(task, claim_id, event, events)
            current_cancellation_token().throw_if_cancelled()
            return
        interrupt_claimed_task(task, claim_id, events, commit, preserve_output=True)
        task.qa_verdict = verdict
        if verdict.get("approved"):
            if (
                isolated_ws is not None
                and isolated_ws.mode != "inherit"
                and engine._workspace_isolator is not None
                and engine._auto_land_workspace
            ):
                landed = engine._workspace_isolator.land(isolated_ws)
                events.append(f"task_workspace_landed:{task.id}:{len(landed.get('files', []))}")
            task.status = "done"
            if task.team_mode == "human":
                task.review_mode = "human_run"
                task.reviewed_by = (
                    str(
                        (task.output or {}).get("completed_by")
                        if isinstance(task.output, dict)
                        else ""
                    ).strip()
                    or "human"
                )
            else:
                task.review_mode = "ai_auto"
                task.reviewed_by = ""
            event = f"task_done:{task.id}"
            if commit(task, claim_id, event, events):
                engine._maybe_run_scheduled_review(project, ms, task, events)
            return
        if engine._maybe_handle_replan(
            project,
            ms,
            tasks,
            task,
            claim_id,
            events,
            commit,
            error_text="",
            is_qa_reject=True,
        ):
            return
        if task.attempts >= MAX_TASK_ATTEMPTS:
            task.status = "failed"
            event = f"task_failed_qa:{task.id}"
        else:
            task.status = "pending"
            event = f"task_rejected:{task.id}"
        commit(task, claim_id, event, events)
    finally:
        if isolated_ws is not None and engine._workspace_isolator is not None:
            engine._workspace_isolator.release(isolated_ws)
