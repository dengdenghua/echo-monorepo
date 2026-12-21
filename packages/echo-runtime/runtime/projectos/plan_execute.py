"""Two-tier Plan/Execute model routing, Re-plan redlines, and periodic review cadence."""

from __future__ import annotations

import os
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Literal

from runtime.projectos.model import (
    Milestone,
    Project,
    Task,
    normalize_model_tier_preset,
)

REPLAN_REQUIRED_MARKER = "[REPLAN_REQUIRED]"
_STOPWORD_TOKENS = frozenset(
    {
        "when",
        "with",
        "from",
        "into",
        "that",
        "this",
        "have",
        "been",
        "failed",
        "failure",
        "error",
        "missing",
        "required",
        "replan",
        "如果",
        "出现",
        "失败",
        "需要",
        "缺失",
    }
)


@dataclass(frozen=True)
class ModelTierConfig:
    """Separate strong planner model (milestones/decomposition/QA/re-plan) from fast executor."""

    planner_model: str
    executor_model: str = ""
    review_cadence_tasks: int = 3
    max_consecutive_failures_before_replan: int = 2
    replan_on_qa_reject: bool = True

    def __post_init__(self) -> None:
        if not self.executor_model:
            object.__setattr__(self, "executor_model", self.planner_model)

    @classmethod
    def from_env(cls, default_model: str) -> ModelTierConfig:
        planner = (
            os.environ.get("ECHO_PROJECTOS_PLANNER_MODEL", "").strip()
            or str(default_model or "").strip()
        )
        executor = os.environ.get("ECHO_PROJECTOS_EXECUTOR_MODEL", "").strip() or planner
        raw_cadence = os.environ.get("ECHO_PROJECTOS_REVIEW_CADENCE", "3").strip()
        try:
            cadence = max(0, int(raw_cadence))
        except (TypeError, ValueError):
            cadence = 3
        raw_fail_limit = os.environ.get("ECHO_PROJECTOS_REPLAN_FAILURE_THRESHOLD", "2").strip()
        try:
            fail_limit = max(1, int(raw_fail_limit))
        except (TypeError, ValueError):
            fail_limit = 2
        return cls(
            planner_model=planner,
            executor_model=executor,
            review_cadence_tasks=cadence,
            max_consecutive_failures_before_replan=fail_limit,
        )


_PRESET_DEFAULTS: dict[str, tuple[int, int, bool]] = {
    "balanced": (3, 2, True),
    "fast": (0, 2, False),
    "frontier": (2, 3, True),
}


def resolve_model_tier_preset(preset: str, default_model: str) -> ModelTierConfig:
    """Build a :class:`ModelTierConfig` from a named preset while honoring explicit env overrides."""
    normalized = normalize_model_tier_preset(preset)
    cadence_default, fail_default, replan_on_qa = _PRESET_DEFAULTS[normalized]
    base = ModelTierConfig.from_env(default_model)
    cadence = (
        base.review_cadence_tasks
        if os.environ.get("ECHO_PROJECTOS_REVIEW_CADENCE", "").strip()
        else cadence_default
    )
    fail_limit = (
        base.max_consecutive_failures_before_replan
        if os.environ.get("ECHO_PROJECTOS_REPLAN_FAILURE_THRESHOLD", "").strip()
        else fail_default
    )
    return ModelTierConfig(
        planner_model=base.planner_model,
        executor_model=base.executor_model,
        review_cadence_tasks=cadence,
        max_consecutive_failures_before_replan=fail_limit,
        replan_on_qa_reject=replan_on_qa,
    )


@dataclass(frozen=True)
class ReplanTrigger:
    """Context handed to the planner model when execution hits a redline or review cadence."""

    reason: str
    project_id: str
    milestone_id: str
    task_id: str
    matched_redline: str = ""
    evidence: dict[str, Any] = field(default_factory=dict)


@dataclass
class ReplanDecision:
    """Structured planner verdict on how execution should recover or continue."""

    action: Literal[
        "continue", "retry_with_guidance", "replan_milestone", "replan_project", "block"
    ]
    reason: str = ""
    guidance: str = ""
    revised_tasks: list[Task] = field(default_factory=list)
    revised_milestones: list[Milestone] = field(default_factory=list)


ReplanHook = Callable[[Project, Milestone, ReplanTrigger, list[Task]], ReplanDecision]


def _redline_keywords(rule: str) -> list[str]:
    return [
        tok
        for tok in re.findall(r"[a-z0-9_./:-]{3,}|[\u4e00-\u9fff]{2,}", rule.lower())
        if tok not in _STOPWORD_TOKENS
    ]


def evaluate_replan_redlines(
    task: Task,
    *,
    output: str = "",
    verdict: dict[str, Any] | None = None,
    error: str = "",
) -> str | None:
    """Return the matched stop condition when an execution/QA artifact violates a redline."""

    verdict_reason = str((verdict or {}).get("reason") or "")
    combined = "\n".join(part for part in (error, output, verdict_reason) if part).strip()
    if not combined:
        return None
    if REPLAN_REQUIRED_MARKER.lower() in combined.lower():
        return REPLAN_REQUIRED_MARKER

    low = combined.lower()
    for rule in task.replan_if:
        rule_clean = str(rule or "").strip()
        if not rule_clean:
            continue
        if rule_clean.lower() in low:
            return rule_clean
        tokens = _redline_keywords(rule_clean)
        if tokens and sum(1 for tok in tokens if tok in low) >= min(2, len(tokens)):
            return rule_clean
    return None


class PlanExecuteCoordinator:
    """Tracks per-milestone progress cadence and consecutive failures for Plan/Execute."""

    def __init__(self, config: ModelTierConfig) -> None:
        self._config = config
        self._completed_since_review: dict[str, int] = {}
        self._consecutive_failures: dict[str, int] = {}

    @property
    def config(self) -> ModelTierConfig:
        return self._config

    def record_success(self, milestone_id: str) -> bool:
        """Reset failure streak and return True when periodic planner review is due."""
        self._consecutive_failures[milestone_id] = 0
        completed = self._completed_since_review.get(milestone_id, 0) + 1
        self._completed_since_review[milestone_id] = completed
        cadence = self._config.review_cadence_tasks
        return cadence > 0 and completed >= cadence

    def record_failure(self, milestone_id: str) -> bool:
        """Increment failure streak and return True when re-plan threshold is reached."""
        streak = self._consecutive_failures.get(milestone_id, 0) + 1
        self._consecutive_failures[milestone_id] = streak
        return streak >= self._config.max_consecutive_failures_before_replan

    def reset_review_counter(self, milestone_id: str) -> None:
        self._completed_since_review[milestone_id] = 0

    def reset_failure_streak(self, milestone_id: str) -> None:
        self._consecutive_failures[milestone_id] = 0

    def snapshot(self) -> dict[str, Any]:
        return {
            "planner_model": self._config.planner_model,
            "executor_model": self._config.executor_model,
            "review_cadence_tasks": self._config.review_cadence_tasks,
            "max_consecutive_failures_before_replan": (
                self._config.max_consecutive_failures_before_replan
            ),
            "replan_on_qa_reject": self._config.replan_on_qa_reject,
            "completed_since_review": dict(self._completed_since_review),
            "consecutive_failures": dict(self._consecutive_failures),
        }
