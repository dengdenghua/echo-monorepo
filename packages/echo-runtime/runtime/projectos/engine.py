"""L2 execution engine — the milestone-driven loop.

    while project_not_done:
        1. MS check        — activate the next milestone whose deps are met
        2. assign tasks    — decompose a fresh milestone into a task DAG
        3. agents execute  — run the ready frontier (role chosen by task type)
        4. QA evaluate     — gate each task output against the spec; retry/fail
        5. update MS       — when all tasks pass, gate the milestone & advance

The milestone is the stop condition (project done ⇔ all milestones done), not the
loop. Every step writes back through the store (resumable), and the four
intelligence hooks (generate / decompose / execute / qa / gate) are injected:
production wires them to LLM + the cowork subagent runner; tests/demo pass
deterministic stubs. The engine itself is pure orchestration.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from contextlib import suppress
from pathlib import Path
from typing import Any
from uuid import uuid4

from runtime.execution.claim_guard import ExecutionClaimGuard
from runtime.execution.workspace_isolation import (
    IsolatedWorkspace,
    WorkspaceIsolator,
    infer_workspace_mode,
)
from runtime.projectos._default_plan import (
    stub_decompose_tasks as stub_decompose_tasks,
)
from runtime.projectos._default_plan import (
    stub_generate_milestones as stub_generate_milestones,
)
from runtime.projectos._engine_interventions import ProjectInterventionMixin
from runtime.projectos._engine_recovery import recover_project
from runtime.projectos._engine_task_interruptions import handle_decomposition_failure
from runtime.projectos.model import (
    ROLE_FOR_TASK,
    TEAM_MODES_AI,
    TEAM_MODES_HUMAN,
    Milestone,
    Project,
    Task,
    ready_tasks,
)
from runtime.projectos.plan_execute import (
    PlanExecuteCoordinator,
    ReplanHook,
    ReplanTrigger,
    evaluate_replan_redlines,
)
from runtime.projectos.store import ProjectStore
from runtime.safety.auth.scope import TenantScope

MilestoneGenerator = Callable[[str], list[Milestone]]  # (project_goal) -> milestones
TaskDecomposer = Callable[[Milestone], list[Task]]  # (milestone) -> task DAG
Executor = Callable[[Task, dict[str, Any]], Any]  # (task, context) -> output
QAEvaluator = Callable[[Task, Milestone], dict[str, Any]]  # -> {"approved", "reason"}
MilestoneGate = Callable[[Milestone, list[Task]], dict[str, Any]]  # -> {"met", "reason"}

MAX_TASK_ATTEMPTS = 2
DEFAULT_RUN_MAX_TICKS = 50
HARD_MAX_RUN_TICKS = 200
MIN_RUN_TICKS = 1
DEFAULT_TASK_CLAIM_TIMEOUT_SECONDS = 60 * 60

# Shown on a human-required node that no human path can run yet. It is a
# deliberate dead end: the node waits for a real person instead of being handed
# to an agent, so the block is visible in the task output rather than silent.
HUMAN_NODE_UNCLAIMED = "等待真人认领：本任务为真人执行节点，不交由 AI 代为完成。"


def normalize_run_ticks(value: int | None) -> int:
    """Bound synchronous project runs so one request cannot monopolize workers."""
    try:
        ticks = int(value if value is not None else DEFAULT_RUN_MAX_TICKS)
    except (TypeError, ValueError):
        ticks = DEFAULT_RUN_MAX_TICKS
    return max(MIN_RUN_TICKS, min(ticks, HARD_MAX_RUN_TICKS))


def _error_text(exc: BaseException) -> str:
    return f"{type(exc).__name__}: {exc}"


def _default_execute(task: Task, context: dict[str, Any]) -> str:
    return f"[{task.assigned_role}] output for «{task.goal}»"


def _default_qa(task: Task, milestone: Milestone) -> dict[str, Any]:
    ok = bool(task.output)
    return {"approved": ok, "reason": "non-empty output" if ok else "empty output"}


def _default_gate(milestone: Milestone, tasks: list[Task]) -> dict[str, Any]:
    met = bool(tasks) and all(t.status == "done" for t in tasks)
    return {"met": met, "reason": "all tasks done" if met else "tasks pending"}


def _default_assign(task: Task) -> str:
    """Default routing: the fixed role for the task type. A custom group injects
    an assigner that picks one of ITS actual members instead (see group_execution)."""
    return ROLE_FOR_TASK.get(task.type, "engineer")


AgentAssigner = Callable[[Task], str]  # (task) -> concrete agent/member id
# (task, context) -> output — runs a task node as a *team* (swarm 蜂群 / cluster
# 集群) instead of a single agent. Injected by the cowork bridge so a project
# task can fan out to the group roster and reuse the cluster/swarm engines.
TaskTeamRunner = Callable[[Task, dict[str, Any]], Any]
# (task, context) -> output — runs a human-required node through the human claim
# path (cowork ``Assignment``: claim → lease → artifact) instead of an agent.
# Injected by whoever owns the human side of the market. When it is NOT injected,
# the engine fails closed and blocks the node: see the dispatch in ``_run_frontier``.
TaskHumanRunner = Callable[[Task, dict[str, Any]], Any]
ThreadContextResolver = Callable[[str], dict[str, Any]]


class ProjectEngine(ProjectInterventionMixin):
    def __init__(
        self,
        store: ProjectStore,
        *,
        generate_milestones: MilestoneGenerator,
        decompose_tasks: TaskDecomposer,
        execute_task: Executor = _default_execute,
        qa_task: QAEvaluator = _default_qa,
        gate_milestone: MilestoneGate = _default_gate,
        assign_agent: AgentAssigner = _default_assign,
        run_task_team: TaskTeamRunner | None = None,
        run_task_human: TaskHumanRunner | None = None,
        owner_id: str = "",
        tenant_id: str = "",
        scope: TenantScope | None = None,
        resolve_thread_context: ThreadContextResolver | None = None,
        task_claim_timeout_seconds: float = DEFAULT_TASK_CLAIM_TIMEOUT_SECONDS,
        required_execution_thread_id: str = "",
        require_initiation_approval: bool = False,
        replan_milestone: ReplanHook | None = None,
        plan_execute: PlanExecuteCoordinator | None = None,
        workspace_isolator: WorkspaceIsolator | None = None,
        auto_land_workspace: bool = True,
    ) -> None:
        if scope is None and owner_id and tenant_id:
            scope = TenantScope(tenant_id=tenant_id, actor_id=owner_id)
        self.scope = scope
        self.store = store.with_scope(scope) if scope is not None else store
        self._generate = generate_milestones
        self._decompose = decompose_tasks
        self._execute = execute_task
        self._qa = qa_task
        self._gate = gate_milestone
        self._assign = assign_agent
        self._run_task_team = run_task_team
        self._run_task_human = run_task_human
        self.owner_id = owner_id
        self.tenant_id = tenant_id
        self._resolve_thread_context = resolve_thread_context
        self._task_claim_timeout_seconds = max(1.0, float(task_claim_timeout_seconds))
        self._required_execution_thread_id = required_execution_thread_id
        # Surfaces outside chat also hold legacy (pre-governance) projects for
        # one owner approval; chat keeps running them as before.
        self._require_initiation_approval = require_initiation_approval
        self._replan_milestone = replan_milestone
        self._plan_execute = plan_execute
        self._workspace_isolator = workspace_isolator
        self._auto_land_workspace = auto_land_workspace

    # ── planning ─────────────────────────────────────────────────────────────
    def plan(
        self,
        name: str,
        goal: str,
        *,
        project_id: str | None = None,
        origin: str = "",
        milestone_spec: dict[str, Any] | None = None,
        icon: str | None = None,
        category: str | None = None,
    ) -> Project:
        """Turn a one-line goal into a project with generated milestones.

        ``origin`` labels the planning surface (see ``PROJECT_ORIGINS``).
        ``milestone_spec`` is laid over every generated phase's spec — the
        governed surfaces use it to attach ``governed_milestone_spec``.
        ``icon`` / ``category`` are display metadata (see ``appearance``).
        """
        pid = project_id or f"P-{uuid4().hex[:8]}"
        milestones = self._generate(goal)
        if not milestones:
            raise ValueError("项目规划为空，未创建项目。")
        for milestone in milestones if milestone_spec else ():
            milestone.spec = {**milestone.spec, **milestone_spec}
        from datetime import UTC, datetime

        project = Project(
            id=pid,
            name=name,
            goal=goal,
            milestone_ids=[m.id for m in milestones],
            status="running",
            owner_id=self.owner_id,
            tenant_id=self.tenant_id,
            owner=self.owner_id or "",
            created_at=datetime.now(UTC).isoformat(timespec="seconds"),
            origin=origin,
            icon=icon,
            category=category,
        )
        project, _resolved_milestones = self.store.create_project_plan(project, milestones)
        return project

    # ── the loop ─────────────────────────────────────────────────────────────
    def tick(self, project_id: str) -> dict[str, Any]:
        """One iteration of the loop. Returns the events it produced."""
        project = self.store.get_project(project_id)
        if project is None:
            return {"events": ["project_not_found"], "project_status": "failed"}
        if project.status in {"blocked", "done", "failed"}:
            return {
                "events": [f"project_not_runnable:{project.status}"],
                "project_status": project.status,
                "current_ms": project.current_ms,
            }
        events: list[str] = []

        stale_before = time.time() - self._task_claim_timeout_seconds
        orphaned_milestones = self.store.orphan_stale_milestone_claims(
            project_id,
            stale_before=stale_before,
        )
        orphaned = self.store.orphan_stale_task_claims(
            project_id,
            stale_before=stale_before,
        )
        if orphaned_milestones or orphaned:
            events.extend(
                f"milestone_decomposition_claim_orphaned:{milestone.id}"
                for milestone in orphaned_milestones
            )
            events.extend(f"task_claim_orphaned:{task.id}" for task in orphaned)
            reason = (
                "orphaned_decomposition_claim" if orphaned_milestones else "orphaned_task_claim"
            )
            events.append(f"project_blocked:{reason}")
            current = self.store.get_project(project_id)
            return {
                "events": events,
                "project_status": current.status if current else "failed",
                "current_ms": current.current_ms if current else None,
            }

        from runtime.projectos.governance import INITIATION_REQUIRED_STATES, initiation_state

        initiation = initiation_state(self.store, project)
        if initiation == "pending" or (
            initiation in INITIATION_REQUIRED_STATES and self._require_initiation_approval
        ):
            # Checked before the execution boundary so an unapproved project
            # never records a start or becomes undeletable.
            return {
                "events": ["awaiting_initiation_approval"],
                "project_status": project.status,
                "current_ms": project.current_ms,
            }
        if not self._confirm_execution_binding(project, events):
            current = self.store.get_project(project_id)
            return {
                "events": events,
                "project_status": current.status if current else "failed",
                "current_ms": current.current_ms if current else None,
            }

        active = self._ensure_active_milestone(project, events)
        if active is None:
            current = self.store.get_project(project_id)
            return {
                "events": events,
                "project_status": current.status if current else "failed",
                "current_ms": current.current_ms if current else None,
            }

        from runtime.projectos.governance import budget_reached, phase_authorized

        if not phase_authorized(self.store, project.id, active):
            return {
                "events": [f"awaiting_phase_authorization:{active.id}"],
                "project_status": project.status,
                "current_ms": active.id,
            }
        phase_tasks = (
            self.store.tasks_for_milestone(active.id)
            if active.spec.get("ai_budget_usd") is not None
            else []
        )
        needs_execution = not phase_tasks or any(task.status != "done" for task in phase_tasks)
        if needs_execution and budget_reached(self.store, project.id, active):
            return {
                "events": [f"project_budget_paused:{active.id}"],
                "project_status": project.status,
                "current_ms": active.id,
            }
        self._ensure_tasks(project_id, active, events)
        self._run_frontier(project, active, events)
        self._gate_milestone(project, active, events)
        current = self.store.get_project(project_id)
        return {
            "events": events,
            "project_status": current.status if current else "failed",
            "current_ms": current.current_ms if current else None,
        }

    def run(self, project_id: str, *, max_ticks: int = DEFAULT_RUN_MAX_TICKS) -> dict[str, Any]:
        """Drive ticks until the project is done/failed/blocked or max_ticks."""
        history: list[dict[str, Any]] = []
        bounded_ticks = normalize_run_ticks(max_ticks)
        for _ in range(bounded_ticks):
            from runtime.safety.approval.cancellation import current_cancellation_token

            current_cancellation_token().throw_if_cancelled()
            r = self.tick(project_id)
            history.append(r)
            if r["project_status"] in ("done", "failed", "blocked"):
                break
            if any(e == "no_runnable_milestone" for e in r["events"]):
                break  # blocked — nothing to advance
            if any(e.startswith("awaiting_owner_acceptance:") for e in r["events"]):
                break
            if any(
                e == "awaiting_initiation_approval"
                or e.startswith(("awaiting_phase_authorization:", "project_budget_paused:"))
                for e in r["events"]
            ):
                break
        final = self.store.get_project(project_id)
        result = {
            "ticks": len(history),
            "final_status": final.status if final else "failed",
            "history": history,
        }
        self._audit(
            project_id,
            "project.run",
            {
                "max_ticks": bounded_ticks,
                "ticks": result["ticks"],
                "final_status": result["final_status"],
                "history": history,
            },
        )
        return result

    def recover(
        self,
        project_id: str,
        *,
        task_ids: list[str] | None = None,
        reset_attempts: bool = True,
        clear_outputs: bool = True,
    ) -> dict[str, Any]:
        """Explicitly reopen blocked work using the configured recovery policy."""
        return recover_project(
            self,
            project_id,
            task_ids=task_ids,
            reset_attempts=reset_attempts,
            clear_outputs=clear_outputs,
        )

    # ── steps ────────────────────────────────────────────────────────────────
    def _confirm_execution_binding(self, project: Project, events: list[str]) -> bool:
        if project.status in {"done", "failed"}:
            return True
        thread_id = self._required_execution_thread_id or project.execution_thread_id
        if not thread_id:
            return True
        started = self.store.start_project_if_bound(project.id, thread_id)
        if started is not None:
            project.started_at = started.started_at
            project.execution_thread_id = started.execution_thread_id
            return True

        milestones = self.store.milestones_for(project.id)
        by_id = {milestone.id: milestone for milestone in milestones}
        blocked = by_id.get(project.current_ms or "")
        if blocked is None:
            blocked = next(
                (by_id[mid] for mid in project.milestone_ids if mid in by_id),
                None,
            )
        if blocked is not None and blocked.status not in {"done", "failed"}:
            blocked.status = "blocked"
            self.store.save_milestone(project.id, blocked)
            events.append(f"milestone_blocked:{blocked.id}")
        current = self.store.get_project(project.id)
        if current is not None:
            self._block_project(
                current,
                blocked.id if blocked is not None else current.current_ms,
                events,
                reason="execution_binding_lost",
            )
        events.append(f"project_execution_binding_lost:{thread_id}")
        self._audit(
            project.id,
            "project.execution_binding_lost",
            {"thread_id": thread_id, "recovery_required": True},
        )
        return False

    def _ensure_active_milestone(self, project: Project, events: list[str]) -> Milestone | None:
        mss = self.store.milestones_for(project.id)
        done = {m.id for m in mss if m.status == "done"}
        active = next((m for m in mss if m.status in ("active", "in_progress")), None)
        if active is not None:
            return active
        blocked = next((m for m in mss if m.status == "blocked"), None)
        if blocked is not None:
            self._block_project(project, blocked.id, events, reason="milestone_blocked")
            return None
        if mss and len(done) == len(mss):
            from datetime import UTC, datetime

            project.status = "done"
            project.finished_at = project.finished_at or datetime.now(UTC).isoformat(
                timespec="seconds"
            )
            saved = self.store.save_project(project)
            if saved.status == "done":
                events.append("project_done")
            else:
                events.append(f"project_terminal_write_ignored:{project.id}")
            return None
        nxt = next(
            (m for m in mss if m.status == "pending" and all(d in done for d in m.dependencies)),
            None,
        )
        if nxt is None:
            events.append("no_runnable_milestone")  # all blocked on unmet deps
            self._block_project(project, project.current_ms, events, reason="no_runnable_milestone")
            return None
        if not project.started_at:
            from datetime import UTC, datetime

            project.started_at = datetime.now(UTC).isoformat(timespec="seconds")
            self.store.save_project(project)
        nxt.status = "active"
        saved_ms = self.store.save_milestone(project.id, nxt)
        if saved_ms.status != "active":
            events.append(f"milestone_stale_activation_ignored:{nxt.id}")
            return None
        project.current_ms = nxt.id
        saved_project = self.store.save_project(project)
        if saved_project.current_ms != nxt.id or saved_project.status not in {
            "running",
            "planning",
        }:
            events.append(f"project_stale_activation_ignored:{project.id}")
            return None
        events.append(f"milestone_activated:{nxt.id}")
        return nxt

    def _ensure_tasks(self, project_id: str, ms: Milestone, events: list[str]) -> None:
        if self.store.tasks_for_milestone(ms.id):
            return
        claim = self.store.claim_milestone_decomposition(
            ms.id, lease_seconds=self._task_claim_timeout_seconds
        )
        if claim is None:
            canonical = self.store.get_milestone(ms.id)
            if canonical is not None:
                ms.status = canonical.status
                ms.task_ids = list(canonical.task_ids)
            self.store.tasks_for_milestone(ms.id)
            events.append(f"milestone_decompose_claim_ignored:{ms.id}")
            return
        claimed_ms, claim_id = claim
        project = self.store.get_project(project_id)
        try:
            new_tasks = self._decompose(claimed_ms)
            limit = claimed_ms.spec.get("max_tasks")
            if limit is not None and (
                type(limit) is not int or limit < 1 or len(new_tasks) > limit
            ):
                raise ValueError(f"任务拆解超过已审批数量上限：{limit}；未启动执行")
        except Exception as exc:  # noqa: BLE001 — decompose hook failure should block, not crash tick
            handle_decomposition_failure(
                self, project_id, project, ms, claim_id, events, _error_text(exc)
            )
            return
        if not new_tasks:
            events.append(f"tasks_decompose_empty:{ms.id}")
            saved_ms, committed = self.store.finalize_milestone_decomposition(
                project_id,
                ms.id,
                [],
                claim_id,
                blocked=True,
            )
            if committed and project is not None:
                ms.status = saved_ms.status if saved_ms is not None else "blocked"
                self._block_project(project, ms.id, events, reason="decompose_empty")
            elif not committed:
                events.append(f"milestone_stale_decompose_empty_ignored:{ms.id}")
            self._audit(
                project_id,
                "project.decompose_empty",
                {"milestone_id": ms.id},
            )
            return
        for t in new_tasks:
            t.milestone_id = ms.id
            t.assigned_role = t.assigned_role or ROLE_FOR_TASK.get(t.type, "engineer")
        try:
            saved_ms, committed = self.store.finalize_milestone_decomposition(
                project_id,
                ms.id,
                new_tasks,
                claim_id,
            )
        except Exception as exc:  # noqa: BLE001 — invalid external decomposition is recoverable
            events.append(f"tasks_decompose_failed:{ms.id}")
            blocked_ms, blocked = self.store.finalize_milestone_decomposition(
                project_id,
                ms.id,
                [],
                claim_id,
                blocked=True,
            )
            if blocked and project is not None:
                ms.status = blocked_ms.status if blocked_ms is not None else "blocked"
                self._block_project(project, ms.id, events, reason="decompose_failed")
            self._audit(
                project_id,
                "project.decompose_failed",
                {"milestone_id": ms.id, "error": _error_text(exc)},
            )
            return
        if not committed or saved_ms is None:
            events.append(f"milestone_stale_tasks_ignored:{ms.id}")
            return
        ms.task_ids = list(saved_ms.task_ids)
        ms.status = saved_ms.status
        events.append(f"tasks_created:{ms.id}:{len(new_tasks)}")

    def _run_frontier(self, project: Project, ms: Milestone, events: list[str]) -> None:
        tasks = self.store.tasks_for_milestone(ms.id)
        for ready_task in ready_tasks(tasks):
            from runtime.safety.approval.cancellation import current_cancellation_token

            current_cancellation_token().throw_if_cancelled()
            from runtime.projectos.governance import budget_reached

            if budget_reached(self.store, project.id, ms):
                events.append(f"project_budget_paused:{ms.id}")
                break
            assigned_role = ROLE_FOR_TASK.get(
                ready_task.type,
                ready_task.assigned_role or "engineer",
            )
            claim = self.store.claim_task(
                ready_task.id,
                assigned_role=assigned_role,
                lease_seconds=self._task_claim_timeout_seconds,
            )
            if claim is None:
                # Another worker or an operator changed the row after this
                # frontier snapshot. Re-read before skipping so this tick never
                # executes from stale pending/ready state.
                self.store.get_task(ready_task.id)
                events.append(f"task_stale_claim_ignored:{ready_task.id}")
                continue
            task, claim_id = claim

            def renew(task_id: str = task.id, claim_id: str = claim_id) -> bool:
                return self.store.heartbeat_task_claim(
                    task_id,
                    claim_id,
                    stale_before=time.time() - self._task_claim_timeout_seconds,
                )

            guard = ExecutionClaimGuard(
                renew,
                interval_s=min(5.0, self._task_claim_timeout_seconds / 3),
            )
            with guard.scope():
                self._run_claimed_task(project, ms, tasks, task, claim_id, events, guard)

    def _run_claimed_task(
        self,
        project: Project,
        ms: Milestone,
        tasks: list[Task],
        task: Task,
        claim_id: str,
        events: list[str],
        guard: ExecutionClaimGuard,
    ) -> None:
        from runtime.projectos._engine_task_interruptions import interrupt_claimed_task
        from runtime.safety.approval.cancellation import current_cancellation_token

        def commit(
            task: Task, claim_id: str, event: str, events: list[str], *, interrupted: bool = False
        ) -> bool:
            if guard.claim_lost:
                # Preserve durable state only; never publish the abandoned output.
                current = self.store.get_task(task.id)
                if current is not None:
                    current.status = "blocked"
                    current.qa_verdict = {
                        "approved": False,
                        "reason": "execution claim lost; recovery required",
                    }
                    self.store.finalize_task_claim(current, claim_id)
                events.append(f"task_stale_result_ignored:{task.id}")
                return False
            return self._commit_task_claim(task, claim_id, event, events, interrupted=interrupted)

        # Operator reassignment wins; otherwise pick a concrete group member
        # or fallback role for this execution. Assignment happens after the
        # atomic claim so an injected assigner is also called only once.
        #
        # A human node is not an AI member, so the phase's agent allow-list
        # does not govern it and the assigner must not touch it: filling in
        # an agent id would both mislabel the node in the workbench and hand
        # it to the executor it must never reach. Whoever claims it as a
        # person (run_task_human) is the one that fills assigned_agent.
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
                task.assigned_agent = task.assigned_agent or self._assign(task)
                if allowed is not None and task.assigned_agent not in allowed:
                    raise ValueError("selected agent is not authorized for this phase")
        except Exception as exc:  # noqa: BLE001 — assignment is an injected hook
            interrupt_claimed_task(task, claim_id, events, commit)
            task.output = f"assignment error: {_error_text(exc)}"
            if task.attempts >= MAX_TASK_ATTEMPTS:
                task.status = "failed"
                event = f"task_failed_assignment:{task.id}"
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
                # A review outage does not invalidate an already produced
                # deliverable. Retry QA without repeating task side effects.
                if not (task.qa_verdict or {}).get("review_error"):
                    context_tasks = [task if item.id == task.id else item for item in tasks]
                    context = self._context(project, ms, context_tasks)
                    context["task_id"] = task.id
                    if task.input.get("planner_guidance"):
                        context["planner_guidance"] = str(task.input["planner_guidance"])
                    if (
                        self._workspace_isolator is not None
                        and task.team_mode not in TEAM_MODES_HUMAN
                        and isinstance(context.get("workspace_path"), str)
                        and context["workspace_path"]
                        and Path(context["workspace_path"]).is_dir()
                    ):
                        requested_ws = str(
                            task.workspace_mode or task.input.get("workspace_mode") or ""
                        )
                        ws_mode = infer_workspace_mode(task.type, requested=requested_ws or None)
                        isolated_ws = self._workspace_isolator.acquire(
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
                        runner = self._run_task_human
                        if runner is None:
                            # Fail closed. Nobody can claim human work yet, so the
                            # node blocks and says so. Letting an agent run it
                            # would pass QA and then be sealed into the delivery
                            # fingerprint, i.e. an AI impersonating the human
                            # whose signature the acceptance gate relies on.
                            task.status = "blocked"
                            task.output = HUMAN_NODE_UNCLAIMED
                            commit(task, claim_id, f"task_awaiting_human:{task.id}", events)
                            return
                        task.output = runner(task, context)
                        # A human run consumes no provider tokens, so this
                        # context has no usage to report.
                        context["_usage_seen"] = True
                    elif task.team_mode in TEAM_MODES_AI and self._run_task_team is not None:
                        task.output = self._run_task_team(task, context)
                    else:
                        task.output = self._execute(task, context)
                    if ms.spec.get("ai_budget_usd") is not None and not context.get("_usage_seen"):
                        context["record_project_usage"]({})
            except Exception as exc:  # noqa: BLE001 — one task failing must not kill the loop
                if (
                    execution_started
                    and ms.spec.get("ai_budget_usd") is not None
                    and not context.get("_usage_seen")
                ):
                    from runtime.projectos.governance import record_usage

                    record_usage(self.store, project.id, {}, task_id=task.id, milestone_id=ms.id)
                interrupt_claimed_task(task, claim_id, events, commit)
                error_str = f"error: {type(exc).__name__}: {exc}"
                task.output = error_str
                if self._maybe_handle_replan(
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
                self._replan_milestone is not None
                and evaluate_replan_redlines(task, output=str(task.output or "")) is not None
                and self._maybe_handle_replan(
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
                verdict = self._qa(task, ms)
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
                    and self._workspace_isolator is not None
                    and self._auto_land_workspace
                ):
                    landed = self._workspace_isolator.land(isolated_ws)
                    events.append(f"task_workspace_landed:{task.id}:{len(landed.get('files', []))}")
                task.status = "done"
                # Review chain: only the human paths sign a delivery. The AI
                # path is explicitly stamped "ai_auto" with an empty reviewer —
                # an AI verdict can never be presented as a human approval.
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
                    self._maybe_run_scheduled_review(project, ms, task, events)
                return
            if self._maybe_handle_replan(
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
                task.status = "pending"  # QA rejected → retry next tick
                event = f"task_rejected:{task.id}"
            commit(task, claim_id, event, events)
        finally:
            if isolated_ws is not None and self._workspace_isolator is not None:
                self._workspace_isolator.release(isolated_ws)

    def _maybe_handle_replan(
        self,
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
        return False

    def _maybe_run_scheduled_review(
        self,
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
        elif decision.action == "block":
            ms.status = "blocked"
            self.store.save_milestone(project.id, ms)
            events.append(f"milestone_review_blocked:{ms.id}")
            self._block_project(
                project, ms.id, events, reason=decision.reason or "scheduled_review_blocked"
            )

    def _commit_task_claim(
        self,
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

    def _gate_milestone(self, project: Project, ms: Milestone, events: list[str]) -> None:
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

                if not delivery_accepted(self.store, project.id, ms, tasks):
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
        self,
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

    def _with_downstream_tasks(self, tasks: list[Task], task_ids: set[str]) -> set[str]:
        out = set(task_ids)
        changed = True
        while changed:
            changed = False
            for task in tasks:
                if task.id in out:
                    continue
                if any(dep in out for dep in task.depends_on):
                    out.add(task.id)
                    changed = True
        return out

    def _reset_task_for_rerun(
        self,
        task: Task,
        *,
        reset_attempts: bool,
        clear_outputs: bool,
    ) -> None:
        task.status = "pending"
        if reset_attempts:
            task.attempts = 0
        if clear_outputs:
            task.output = None
            task.qa_verdict = None
            # A rerun invalidates any previous sign-off: the review chain must
            # restart empty or a stale "reviewed by X" would outlive its proof.
            task.review_mode = ""
            task.reviewed_by = ""
        self.store.save_task(task, allow_terminal_rewrite=True)

    def _audit(self, project_id: str, kind: str, payload: dict) -> None:
        with suppress(Exception):
            self.store.append_event(project_id, kind=kind, payload=payload)

    def _context(self, project: Project, ms: Milestone, tasks: list[Task]) -> dict[str, Any]:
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
