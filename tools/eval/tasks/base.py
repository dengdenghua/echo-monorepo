"""Core task definition types for the 40-task multi-step eval benchmark."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from benchmarks.eval_harness import Verdict
from tools.eval.tasks.toolbox import TaskToolbox

TaskCategory = Literal[
    "code_fix",
    "browser_automation",
    "file_organization",
    "engineering_mcp",
]


@dataclass(frozen=True)
class MultiStepTask:
    """One self-contained multi-step evaluation scenario."""

    id: str
    category: TaskCategory
    title: str
    prompt: str
    difficulty: Literal["easy", "medium", "hard"]
    expected_tools: tuple[str, ...]
    setup_fn: Callable[[Path, TaskToolbox], dict[str, Any]]
    reference_fn: Callable[[Path, dict[str, Any], TaskToolbox], str]
    grade_fn: Callable[[Path, dict[str, Any], TaskToolbox, str], Verdict]
