"""40-task multi-step evaluation suite registry."""

from __future__ import annotations

from tools.eval.tasks.base import MultiStepTask, TaskCategory
from tools.eval.tasks.browser_tasks import BROWSER_TASKS
from tools.eval.tasks.code_fix_tasks import CODE_FIX_TASKS
from tools.eval.tasks.engineering_mcp_tasks import ENGINEERING_MCP_TASKS
from tools.eval.tasks.file_org_tasks import FILE_ORG_TASKS
from tools.eval.tasks.toolbox import TaskToolbox

ALL_MULTI_STEP_TASKS: tuple[MultiStepTask, ...] = (
    *CODE_FIX_TASKS,
    *BROWSER_TASKS,
    *FILE_ORG_TASKS,
    *ENGINEERING_MCP_TASKS,
)


def get_tasks(category: str | None = None, limit: int | None = None) -> tuple[MultiStepTask, ...]:
    """Filter multi-step tasks by optional category and count cap."""
    tasks = ALL_MULTI_STEP_TASKS
    if category and category != "all":
        tasks = tuple(t for t in tasks if t.category == category)
    if limit is not None and limit > 0:
        tasks = tasks[:limit]
    return tasks


__all__ = [
    "ALL_MULTI_STEP_TASKS",
    "MultiStepTask",
    "TaskCategory",
    "TaskToolbox",
    "get_tasks",
]
