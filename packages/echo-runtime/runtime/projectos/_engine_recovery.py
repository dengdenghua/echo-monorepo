"""Prepare explicit recovery from one project snapshot, without any I/O."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from runtime.projectos._store_helpers import _require_id
from runtime.projectos.model import Milestone, Project, Task

if TYPE_CHECKING:
    from runtime.projectos.engine import ProjectEngine

_RETRYABLE = frozenset({"failed", "rejected", "blocked"})


def with_downstream_tasks(tasks: list[Task], task_ids: set[str]) -> set[str]:
    """Include transitive dependants, bounded by this milestone's task graph."""
    dependants: dict[str, list[str]] = {}
    for task in tasks:
        for dependency in task.depends_on:
            dependants.setdefault(dependency, []).append(task.id)
    affected = set(task_ids)
    pending = list(task_ids)
    while pending:
        for task_id in dependants.get(pending.pop(), []):
            if task_id not in affected:
                affected.add(task_id)
                pending.append(task_id)
    return affected


def reset_task_for_rerun(task: Task, *, reset_attempts: bool, clear_outputs: bool) -> None:
    """Apply the same reset policy to recovery and manual interventions."""
    task.status = "pending"
    if reset_attempts:
        task.attempts = 0
    if clear_outputs:
        task.output = None
        task.qa_verdict = None
        # Sign-off must not outlive the delivery it reviewed.
        task.review_mode = ""
        task.reviewed_by = ""


@dataclass(frozen=True, slots=True)
class RecoveryRequest:
    task_ids: frozenset[str]
    reset_attempts: bool
    clear_outputs: bool

    def prepare(
        self,
        project: Project,
        milestones: list[Milestone],
        tasks_by_ms: dict[str, list[Task]],
    ) -> list[tuple[Milestone, list[Task]]]:
        """Validate all selected tasks before changing even the first phase."""
        if project.status != "blocked":
            raise ValueError(
                "项目当前未阻塞，无需恢复；如需继续推进，请使用 /project run"
                if project.status == "running"
                else "项目已取消，不能再恢复"
                if project.status == "failed"
                else "项目当前未阻塞，无需恢复；请先查看项目报告"
            )

        by_id = {task.id: task for tasks in tasks_by_ms.values() for task in tasks}
        foreign = sorted(self.task_ids - by_id.keys())
        if foreign:
            raise ValueError(f"recovery tasks do not belong to this project: {', '.join(foreign)}")
        if any(by_id[task_id].status not in _RETRYABLE for task_id in self.task_ids):
            raise ValueError("recovery tasks must be failed, rejected, or blocked")

        changes: list[tuple[Milestone, list[Task]]] = []
        for ms in milestones:
            tasks = tasks_by_ms[ms.id]
            if self.task_ids:
                selected = {task.id for task in tasks if task.id in self.task_ids}
                if not selected:
                    continue
                reset_ids = with_downstream_tasks(tasks, selected)
            else:
                reset_ids = {task.id for task in tasks if task.status in _RETRYABLE}
                if not reset_ids and ms.status != "blocked":
                    continue

            affected = [task for task in tasks if task.id in reset_ids]
            for task in affected:
                # A failed review call retries QA against the existing output.
                reset_task_for_rerun(
                    task,
                    reset_attempts=self.reset_attempts,
                    clear_outputs=self.clear_outputs
                    and not (task.qa_verdict or {}).get("review_error"),
                )
            ms.status = "in_progress"
            changes.append((ms, affected))
        if changes:
            project.status = "running"
            project.current_ms = changes[0][0].id
        return changes


def recover_project(
    engine: ProjectEngine,
    project_id: str,
    *,
    task_ids: list[str] | None = None,
    reset_attempts: bool = True,
    clear_outputs: bool = True,
) -> dict[str, Any]:
    """Recover blocked work, including same-phase dependants of explicit tasks."""
    request = RecoveryRequest(
        task_ids=frozenset(_require_id(task_id, label="task_id") for task_id in task_ids or ()),
        reset_attempts=reset_attempts,
        clear_outputs=clear_outputs,
    )
    return engine.store.recover_project(project_id, request)
