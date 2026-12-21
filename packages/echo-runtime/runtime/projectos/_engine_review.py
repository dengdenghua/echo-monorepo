"""Replan, scheduled review, milestone gating, and execution context mixin."""

from __future__ import annotations

import time
from collections.abc import Callable
from contextlib import suppress
from typing import Any

from runtime.projectos._engine_recovery import reset_task_for_rerun, with_downstream_tasks
from runtime.projectos.model import TEAM_MODES_HUMAN, Milestone, Project, Task, ready_tasks
from runtime.projectos.plan_execute import ReplanTrigger, evaluate_replan_redlines


def _error_text(exc: BaseException) -> str:
    return f"{type(exc).__name__}: {exc}"


class ProjectEngineReviewMixin:
    """Replan, gating, and task-reset helpers mixed into ``ProjectEngine``."""

    def _maybe_handle_replan(
        self: Any,
        project: Project,
        ms: Milestone,
        tasks: list[Task],
        task: Task,
        claim_id: str,
        events: list[str],
        commit: Callable[..., bool],
        *,
        error_text: str,
        is_qa_reject: bool,
    ) -> bool:
        if self._replan_milestone is None:
            return False
        matched_redline = evaluate_replan_redlines(
            task,
            output=str(task.output or ""),
            verdict=task.qa_verdict,
            error=error_text,
        )
        streak_hit = (
            self._plan_execute.record_failure(ms.id) if self._plan_execute is not None else False
        )
        qa_trigger = bool(
            is_qa_reject
            and (self._plan_execute is None or self._plan_execute.config.replan_on_qa_reject)
        )
        if not (matched_redline or streak_hit or qa_trigger):
            return False

        reason = (
            "redline_triggered"
            if matched_redline
            else "consecutive_failures"
            if streak_hit
            else "qa_rejected"
        )
        trigger = ReplanTrigger(
            reason=reason,
            project_id=project.id,
            milestone_id=ms.id,
            task_id=task.id,
            matched_redline=matched_redline or "",
            evidence={
                "error": error_text,
                "qa_verdict": task.qa_verdict,
                "attempts": task.attempts,
            },
        )
        latest_tasks = [task if item.id == task.id else item for item in tasks]
        decision = self._replan_milestone(project, ms, trigger, latest_tasks)
        if decision.action == "retry_with_guidance":
            task.input["planner_guidance"] = decision.guidance or decision.reason
            task.status = "pending"
            commit(task, claim_id, f"task_replanned_guidance:{task.id}", events)
            return True
        if decision.action == "block":
            task.status = "blocked"
            task.qa_verdict = {
                "approved": False,
                "reason": decision.reason or "blocked by planner replan",
            }
            commit(task, claim_id, f"task_replan_blocked:{task.id}", events)
            return True
        if decision.action == "replan_milestone" and decision.revised_tasks:
            task.status = "rejected"
            task.qa_verdict = {
                "approved": False,
                "reason": decision.reason or "superseded by milestone replan",
            }
            committed = commit(task, claim_id, f"task_superseded_by_replan:{task.id}", events)
            if committed:
                saved_ms, _ = self.store.replan_milestone_tasks(
                    project.id,
                    ms.id,
                    decision.revised_tasks,
                    reason=decision.reason or reason,
                )
                ms.task_ids = list(saved_ms.task_ids)
                if self._plan_execute is not None:
                    self._plan_execute.reset_failure_streak(ms.id)
                    self._plan_execute.reset_review_counter(ms.id)
                events.append(f"milestone_replanned:{ms.id}")
            return True
        if decision.action == "replan_project" and decision.revised_milestones:
            saved_project, _saved_milestones = self.store.replan_project_milestones(
                project.id,
                decision.revised_milestones,
                reason=decision.reason or reason,
            )
            project.milestone_ids = list(saved_project.milestone_ids)
            events.append(f"project_replanned:{project.id}")
            return True
        return False

    def _maybe_run_scheduled_review(
        self: Any,
        project: Project,
        ms: Milestone,
        completed_task: Task,
        events: list[str],
    ) -> None:
        if self._plan_execute is None:
            return
        due = self._plan_execute.record_success(ms.id)
        if not due or self._replan_milestone is None:
            return
        self._plan_execute.reset_review_counter(ms.id)
        current_tasks = self.store.tasks_for_milestone(ms.id)
        trigger = ReplanTrigger(
            reason="scheduled_review",
            project_id=project.id,
            milestone_id=ms.id,
            task_id=completed_task.id,
            evidence={"completed_task_id": completed_task.id},
        )
        decision = self._replan_milestone(project, ms, trigger, current_tasks)
        events.append(f"milestone_plan_reviewed:{ms.id}")
        if decision.action == "replan_milestone" and decision.revised_tasks:
            saved_ms, _ = self.store.replan_milestone_tasks(
                project.id,
                ms.id,
                decision.revised_tasks,
                reason=decision.reason or "scheduled_review",
            )
            ms.task_ids = list(saved_ms.task_ids)
            events.append(f"milestone_replanned:{ms.id}")
        elif decision.action == "replan_project" and decision.revised_milestones:
            saved_project, _saved_milestones = self.store.replan_project_milestones(
                project.id,
                decision.revised_milestones,
                reason=decision.reason or "scheduled_review",
            )
            project.milestone_ids = list(saved_project.milestone_ids)
            events.append(f"project_replanned:{project.id}")
        elif decision.action == "block":
            ms.status = "blocked"
            self.store.save_milestone(project.id, ms)
            events.append(f"milestone_review_blocked:{ms.id}")
            self._block_project(
                project, ms.id, events, reason=decision.reason or "scheduled_review_blocked"
            )

    def _commit_task_claim(
        self: Any,
        task: Task,
        claim_id: str,
        event: str,
        events: list[str],
        *,
        interrupted: bool = False,
    ) -> bool:
        _current, committed = self.store.finalize_task_claim(
            task,
            claim_id,
            stale_before=time.time() - self._task_claim_timeout_seconds,
            interrupted=interrupted,
        )
        if committed:
            events.append(event)
        else:
            events.append(f"task_stale_result_ignored:{task.id}")
        return committed

    def _gate_milestone(self: Any, project: Project, ms: Milestone, events: list[str]) -> None:
        tasks = self.store.tasks_for_milestone(ms.id)
        if not tasks or not all(t.status == "done" for t in tasks):
            if any(t.status == "failed" for t in tasks):
                ms.status = "blocked"
                saved_ms = self.store.save_milestone(project.id, ms)
                if saved_ms.status != "blocked":
                    events.append(f"milestone_stale_block_ignored:{ms.id}")
                    return
                events.append(f"milestone_blocked:{ms.id}")
                self._block_project(project, ms.id, events, reason="task_failed")
            elif tasks and not any(t.status == "running" for t in tasks) and not ready_tasks(tasks):
                # A node waiting for a real person is not a broken DAG. Report
                # which one it is, so the workbench prompts for a human instead of
                # showing a dependency deadlock.
                awaiting_human = [
                    t.id for t in tasks if t.status == "blocked" and t.team_mode in TEAM_MODES_HUMAN
                ]
                ms.status = "blocked"
                saved_ms = self.store.save_milestone(project.id, ms)
                if saved_ms.status != "blocked":
                    events.append(f"milestone_stale_block_ignored:{ms.id}")
                    return
                events.append(
                    f"milestone_blocked_human:{ms.id}"
                    if awaiting_human
                    else f"milestone_blocked_dag:{ms.id}"
                )
                self._block_project(
                    project,
                    ms.id,
                    events,
                    reason="awaiting_human" if awaiting_human else "task_dag_blocked",
                )
            return
        try:
            gate = self._gate(ms, tasks)
        except Exception as exc:  # noqa: BLE001 — milestone gate is an injected hook
            ms.status = "blocked"
            saved_ms = self.store.save_milestone(project.id, ms)
            if saved_ms.status != "blocked":
                events.append(f"milestone_stale_gate_error_ignored:{ms.id}")
                return
            events.append(f"milestone_gate_error:{ms.id}")
            self._block_project(project, ms.id, events, reason="gate_error")
            self._audit(
                project.id,
                "project.gate_failed",
                {"milestone_id": ms.id, "error": _error_text(exc)},
            )
            return
        if gate.get("met"):
            if ms.spec.get("requires_owner_acceptance"):
                from runtime.projectos.acceptance import delivery_accepted

                if not delivery_accepted(self.store, project.id, ms, tasks) and not (
                    project.autonomy_mode == "autopilot"
                    and self._try_autopilot_accept(project, ms, tasks, events)
                ):
                    events.append(f"awaiting_owner_acceptance:{ms.id}")
                    return
            ms.status = "done"
            saved_ms = self.store.save_milestone(project.id, ms)
            if saved_ms.status != "done":
                events.append(f"milestone_stale_done_ignored:{ms.id}")
                return
            project.current_ms = None
            saved_project = self.store.save_project(project)
            if saved_project.current_ms is not None and saved_project.current_ms != "":
                events.append(f"project_stale_milestone_done_ignored:{project.id}")
                return
            events.append(f"milestone_done:{ms.id}")
        else:
            ms.status = "blocked"
            saved_ms = self.store.save_milestone(project.id, ms)
            if saved_ms.status != "blocked":
                events.append(f"milestone_stale_gate_failed_ignored:{ms.id}")
                return
            events.append(f"milestone_gate_failed:{ms.id}")
            self._block_project(project, ms.id, events, reason="gate_failed")

    def _block_project(
        self: Any,
        project: Project,
        milestone_id: str | None,
        events: list[str],
        *,
        reason: str,
    ) -> None:
        project.status = "blocked"
        if milestone_id:
            project.current_ms = milestone_id
        saved_project = self.store.save_project(project)
        if saved_project.status != "blocked":
            events.append(f"project_stale_block_ignored:{reason}")
            return
        events.append(f"project_blocked:{reason}")

    def _with_downstream_tasks(self: Any, tasks: list[Task], task_ids: set[str]) -> set[str]:
        return with_downstream_tasks(tasks, task_ids)

    def _reset_task_for_rerun(
        self: Any,
        task: Task,
        *,
        reset_attempts: bool,
        clear_outputs: bool,
    ) -> None:
        reset_task_for_rerun(task, reset_attempts=reset_attempts, clear_outputs=clear_outputs)
        self.store.save_task(task, allow_terminal_rewrite=True)

    def _audit(self: Any, project_id: str, kind: str, payload: dict) -> None:
        with suppress(Exception):
            self.store.append_event(project_id, kind=kind, payload=payload)

    def _context(self: Any, project: Project, ms: Milestone, tasks: list[Task]) -> dict[str, Any]:
        try:
            thread_id = self.store.thread_for_project(project.id) or ""
        except (AttributeError, TypeError, ValueError):
            thread_id = ""
        context: dict[str, Any] = {
            "project_id": project.id,
            "project_goal": project.goal,
            "owner_id": project.owner_id,
            "tenant_id": project.tenant_id,
            "thread_id": thread_id,
            "milestone_goal": ms.goal,
            "milestone_spec": ms.spec,
            "success_criteria": ms.success_criteria,
            "done_outputs": {t.id: t.output for t in tasks if t.status == "done"},
            "prerequisite_outputs": {
                dependency: {
                    t.id: t.output
                    for t in self.store.tasks_for_milestone(dependency)
                    if t.status == "done"
                }
                for dependency in ms.dependencies
            },
        }
        from runtime.projectos.governance import record_usage

        context["_usage_seen"] = []

        def observe_usage(result):
            context["_usage_seen"].append(
                record_usage(
                    self.store,
                    project.id,
                    result,
                    task_id=context.get("task_id", ""),
                    milestone_id=ms.id,
                )
            )

        context["record_project_usage"] = observe_usage
        context["model_tier_preset"] = getattr(project, "model_tier_preset", "balanced")
        context["autonomy_mode"] = getattr(project, "autonomy_mode", "governed")
        if self._plan_execute is not None and self._plan_execute.config.planner_model:
            context.setdefault("planner_model", self._plan_execute.config.planner_model)
        if self._plan_execute is not None and self._plan_execute.config.executor_model:
            context.setdefault("execution_model", self._plan_execute.config.executor_model)
        if self._resolve_thread_context is not None:
            resolved = self._resolve_thread_context(thread_id)
            if not isinstance(resolved, dict):
                raise TypeError("thread context resolver must return a mapping")
            workspace_path = resolved.get("workspace_path")
            runtime_metadata = resolved.get("runtime_session_metadata")
            if isinstance(workspace_path, str) and workspace_path:
                context["workspace_path"] = workspace_path
            if isinstance(runtime_metadata, dict):
                context["runtime_session_metadata"] = dict(runtime_metadata)
        if (
            not context.get("workspace_path")
            and isinstance(ms.spec.get("workspace_path"), str)
            and ms.spec["workspace_path"]
        ):
            context["workspace_path"] = ms.spec["workspace_path"]
        return context

    def _try_autopilot_initiation(self: Any, project: Project, events: list[str]) -> bool:
        from runtime.projectos.owner_decisions import (
            OwnerDecisionError,
            approve_initiation,
            governance_view,
        )

        view = governance_view(self.store, project).get("initiation") or {}
        if not view.get("required") or not view.get("staffing_available"):
            return False
        fingerprint = str(view.get("fingerprint") or "")
        if not fingerprint:
            return False
        try:
            approve_initiation(
                self.store,
                project.id,
                actor="autopilot",
                expected_fingerprint=fingerprint,
                source="autopilot",
            )
        except OwnerDecisionError:
            return False
        events.append(f"autopilot_initiation_approved:{project.id}")
        return True

    def _try_auto_authorize_phase(
        self: Any, project: Project, ms: Milestone, events: list[str]
    ) -> bool:
        from runtime.projectos.governance import phase_agents_of, phase_fingerprint
        from runtime.projectos.owner_decisions import OwnerDecisionError, authorize_phase

        if not phase_agents_of(ms):
            return False
        try:
            authorize_phase(
                self.store,
                project.id,
                ms.id,
                actor=str(project.autonomy_mode or "autopilot"),
                expected_fingerprint=phase_fingerprint(ms),
                source=str(project.autonomy_mode or "autopilot"),
            )
        except OwnerDecisionError:
            return False
        events.append(f"autopilot_phase_authorized:{ms.id}")
        return True

    def _try_autopilot_accept(
        self: Any, project: Project, ms: Milestone, tasks: list[Task], events: list[str]
    ) -> bool:
        from runtime.projectos.acceptance import delivery_fingerprint, has_delivery_content
        from runtime.projectos.owner_decisions import OwnerDecisionError, accept_delivery

        if any(t.team_mode in TEAM_MODES_HUMAN for t in tasks):
            return False
        if not tasks or any(not has_delivery_content(t.output) for t in tasks):
            return False
        try:
            accept_delivery(
                self.store,
                project.id,
                ms.id,
                actor="autopilot",
                expected_fingerprint=delivery_fingerprint(ms, tasks),
                source="autopilot",
            )
        except OwnerDecisionError:
            return False
        events.append(f"autopilot_delivery_accepted:{ms.id}")
        return True
