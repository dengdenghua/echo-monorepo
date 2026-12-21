"""Single-turn Orchestrator: two-tier Plan/Execute model hot-swap for the native loop.

Brings Antigravity-style single-session orchestration to Echo without requiring
a heavy Project OS project:
  1. Strong ``planner_model`` handles initial exploration/planning, periodic
     reviews, redline/failure recovery, user mid-turn steering, and final
     convergence synthesis.
  2. Faster/cheaper ``executor_model`` handles routine tool-execution rounds and
     subagent fan-out workers when explicitly configured or auto-derived.
  3. Zero setup: falls back cleanly to ``planner_model`` when only one model is
     configured or when the executor route hits provider unavailability.
"""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass, field
from typing import Any, Literal

from . import turn_complexity

_logger = logging.getLogger("echo.turn_orchestrator")

TurnPhase = Literal["planning", "executing", "reviewing", "synthesizing"]
REPLAN_REQUIRED_MARKER = "[REPLAN_REQUIRED]"
DEFAULT_REVIEW_CADENCE_ROUNDS = 6
DEFAULT_FAILURE_THRESHOLD = 2

_DISABLED_ENV_VALUES = frozenset({"0", "false", "off", "no", "disabled"})
_AUTO_ENV_VALUES = frozenset({"auto", "1", "true", "on"})
_ORCHESTRATOR_PRESETS = frozenset({"orchestrator", "orchestrator.mode"})


def _nonempty_str(value: Any) -> str:
    return value.strip() if isinstance(value, str) and value.strip() else ""


def _parse_bounded_int(raw: Any, *, default: int, minimum: int) -> int:
    if raw is None or isinstance(raw, bool):
        return default
    try:
        return max(minimum, int(raw))
    except (TypeError, ValueError):
        return default


def is_orchestrator_requested(user_context: dict[str, Any] | None) -> bool:
    """Return True when the turn explicitly opts into single-turn Orchestrator mode."""
    ctx = user_context if isinstance(user_context, dict) else {}
    if ctx.get("orchestrator_mode") is True:
        return True
    for key in ("workflow_mode", "mode"):
        if _nonempty_str(ctx.get(key)).lower() == "orchestrator":
            return True
    for key in ("workflow_preset", "mode_preset"):
        if _nonempty_str(ctx.get(key)).lower() in _ORCHESTRATOR_PRESETS:
            return True
    return False


def should_activate_turn_orchestrator(
    *,
    user_context: dict[str, Any] | None,
    is_code_task: bool,
    goal: str = "",
) -> bool:
    """Decide whether a native-loop turn activates two-tier orchestration."""
    ctx = user_context if isinstance(user_context, dict) else {}
    if ctx.get("orchestrator_mode") is False:
        return False
    env_flag = os.environ.get("ECHO_TURN_ORCHESTRATOR", "").strip().lower()
    if env_flag in _DISABLED_ENV_VALUES:
        return False
    if is_orchestrator_requested(ctx):
        return True
    auto_enabled = ctx.get("auto_orchestrator") is True or env_flag in _AUTO_ENV_VALUES
    return bool(auto_enabled and (is_code_task or len((goal or "").strip()) >= 40))


def resolve_orchestrator_models(
    effective_model: str,
    user_context: dict[str, Any] | None = None,
) -> tuple[str, str]:
    """Resolve ``(planner_model, executor_model)`` without unsafe hardcoded downgrades."""
    ctx = user_context if isinstance(user_context, dict) else {}
    planner_model = (
        _nonempty_str(ctx.get("orchestrator_planner_model"))
        or _nonempty_str(ctx.get("planner_model"))
        or os.environ.get("ECHO_ORCHESTRATOR_PLANNER_MODEL", "").strip()
        or _nonempty_str(effective_model)
        or "echo-ai"
    )

    executor_model = (
        _nonempty_str(ctx.get("orchestrator_executor_model"))
        or _nonempty_str(ctx.get("executor_model"))
        or os.environ.get("ECHO_ORCHESTRATOR_EXECUTOR_MODEL", "").strip()
        or os.environ.get("ECHO_PROJECTOS_EXECUTOR_MODEL", "").strip()
        or os.environ.get("ECHO_MODEL_VALUE", "").strip()
    )
    if not executor_model:
        try:
            from runtime.platform.process.service_provider import get_provider

            configured = get_provider().get("smart_routing.value")
            executor_model = _nonempty_str(configured)
        except (ImportError, AttributeError, RuntimeError, OSError) as exc:
            _logger.debug("orchestrator smart_routing.value lookup skipped: %s", exc)
    if not executor_model:
        try:
            derived = turn_complexity._auto_derive_tier_from_custom_models("value")
            executor_model = _nonempty_str(derived)
        except (AttributeError, OSError, ValueError, TypeError) as exc:
            _logger.debug("orchestrator custom model auto-derive skipped: %s", exc)
    if not executor_model:
        executor_model = planner_model
    return planner_model, executor_model


@dataclass(frozen=True)
class TurnOrchestratorConfig:
    """Configuration for single-turn two-tier Plan/Execute orchestration."""

    planner_model: str
    executor_model: str
    review_cadence_rounds: int = DEFAULT_REVIEW_CADENCE_ROUNDS
    max_consecutive_failures: int = DEFAULT_FAILURE_THRESHOLD

    @property
    def two_tier_active(self) -> bool:
        return bool(self.executor_model and self.executor_model != self.planner_model)


@dataclass(frozen=True)
class TurnPhaseTransition:
    """Result of preparing one native-loop round under the orchestrator."""

    phase: TurnPhase
    previous_phase: TurnPhase | None
    model: str
    previous_model: str | None
    reason: str
    round_index: int
    switched: bool
    review_prompt: str = ""

    def to_event_payload(self, orchestrator: TurnOrchestrator) -> dict[str, Any]:
        """Serialize transition + counters into the realtime camelCase event shape."""
        return {
            "phase": self.phase,
            "previousPhase": self.previous_phase,
            "model": self.model,
            "previousModel": self.previous_model,
            "plannerModel": orchestrator.config.planner_model,
            "executorModel": orchestrator.active_executor_model,
            "twoTierActive": orchestrator.config.two_tier_active
            and not orchestrator.executor_fallback,
            "reason": self.reason,
            "roundIndex": self.round_index,
            "plannerRounds": orchestrator.planner_rounds,
            "executorRounds": orchestrator.executor_rounds,
            "phaseSwitches": orchestrator.phase_switches,
        }


def _build_review_prompt(reason: str) -> str:
    if reason == "user_steering":
        return (
            "[ORCHESTRATOR REVIEW - user steering]\n"
            "The user sent new guidance mid-turn. Review the latest progress against this input, "
            "adjust your execution plan/todo list if needed, and either issue the next tool calls "
            "or synthesize the updated answer."
        )
    if reason == "redline_triggered":
        return (
            "[ORCHESTRATOR REVIEW - redline triggered]\n"
            "Execution raised `[REPLAN_REQUIRED]`. Re-evaluate broken assumptions and decide "
            "whether to redirect with a new approach or stop and explain the concrete blocker."
        )
    if reason in {"consecutive_failures", "repeated_failure_guard"}:
        return (
            "[ORCHESTRATOR REVIEW - repeated failures]\n"
            "Consecutive execution failures reached the review threshold. Inspect the errors above, "
            "diagnose the root cause rather than retrying the same call, and redirect or finish."
        )
    return (
        "[ORCHESTRATOR REVIEW - periodic checkpoint]\n"
        "Inspect tool outputs collected during execution, verify completeness and drift against "
        "the user's goal, update `todo_write` if needed, and either continue execution or finalize."
    )


def _block_contains_redline(tool_result_blocks: list[dict[str, Any]]) -> bool:
    marker = REPLAN_REQUIRED_MARKER.lower()
    for block in tool_result_blocks:
        content = block.get("content")
        if isinstance(content, str) and marker in content.lower():
            return True
    return False


@dataclass
class TurnOrchestrator:
    """In-turn state machine coordinating planner and executor model phases."""

    config: TurnOrchestratorConfig
    phase: TurnPhase = "planning"
    current_model: str = field(init=False)
    executor_fallback: bool = False
    planner_rounds: int = 0
    executor_rounds: int = 0
    exec_rounds_since_review: int = 0
    consecutive_error_rounds: int = 0
    phase_switches: int = 0
    review_triggers: list[str] = field(default_factory=list)
    _pending_phase: TurnPhase | None = None
    _pending_reason: str = ""
    _started_emitted: bool = False

    def __post_init__(self) -> None:
        self.current_model = self.config.planner_model

    @property
    def active_executor_model(self) -> str:
        return self.config.planner_model if self.executor_fallback else self.config.executor_model

    def prepare_round(
        self,
        *,
        round_i: int,
        has_pending_steering: bool = False,
        force_convergence: bool = False,
    ) -> TurnPhaseTransition:
        """Select phase & model for ``round_i`` and emit any review prompt."""
        previous_phase: TurnPhase | None = self.phase if self._started_emitted else None
        previous_model: str | None = self.current_model if self._started_emitted else None
        reason = "continue_phase"
        review_prompt = ""

        if force_convergence:
            next_phase: TurnPhase = "synthesizing"
            next_model = self.config.planner_model
            reason = "convergence_synthesis"
            self._pending_phase = None
            self._pending_reason = ""
        elif has_pending_steering and self.phase == "executing":
            next_phase = "reviewing"
            next_model = self.config.planner_model
            reason = "user_steering"
            review_prompt = _build_review_prompt(reason)
            self._pending_phase = None
            self._pending_reason = ""
        elif self._pending_phase is not None:
            next_phase = self._pending_phase
            reason = self._pending_reason or f"transition_to_{next_phase}"
            self._pending_phase = None
            self._pending_reason = ""
            if next_phase == "executing":
                next_model = self.active_executor_model
            elif next_phase == "reviewing":
                next_model = self.config.planner_model
                review_prompt = _build_review_prompt(reason)
            else:
                next_model = self.config.planner_model
        elif round_i == 0 and not self._started_emitted:
            next_phase = "planning"
            next_model = self.config.planner_model
            reason = "initial_planning"
        else:
            next_phase = self.phase
            next_model = (
                self.active_executor_model
                if next_phase == "executing"
                else self.config.planner_model
            )

        switched = (
            (not self._started_emitted)
            or (next_phase != previous_phase)
            or (next_model != previous_model)
        )
        if previous_phase is not None and next_phase != previous_phase:
            self.phase_switches += 1

        self.phase = next_phase
        self.current_model = next_model
        self._started_emitted = True
        if next_phase == "executing":
            self.executor_rounds += 1
        else:
            self.planner_rounds += 1

        return TurnPhaseTransition(
            phase=next_phase,
            previous_phase=previous_phase,
            model=next_model,
            previous_model=previous_model,
            reason=reason,
            round_index=round_i,
            switched=switched,
            review_prompt=review_prompt,
        )

    def observe_round_outcome(
        self,
        *,
        round_text: str,
        tool_calls: list[Any],
        tool_result_blocks: list[dict[str, Any]],
    ) -> None:
        """Advance state after a tool batch finishes or emits a redline."""
        if REPLAN_REQUIRED_MARKER.lower() in (round_text or "").lower() or _block_contains_redline(
            tool_result_blocks
        ):
            self._pending_phase = "reviewing"
            self._pending_reason = "redline_triggered"
            self.review_triggers.append("redline_triggered")
            return
        if not tool_calls:
            return

        had_error = bool(tool_result_blocks) and any(
            bool(block.get("is_error")) for block in tool_result_blocks
        )
        if self.phase in {"planning", "reviewing"}:
            prev_reason = (
                "plan_to_execute" if self.phase == "planning" else "review_resumed_execution"
            )
            self._pending_phase = "executing"
            self._pending_reason = prev_reason
            self.exec_rounds_since_review = 0
            self.consecutive_error_rounds = 1 if had_error else 0
            return

        if self.phase == "executing":
            if had_error:
                self.consecutive_error_rounds += 1
                if self.consecutive_error_rounds >= self.config.max_consecutive_failures:
                    self._pending_phase = "reviewing"
                    self._pending_reason = "consecutive_failures"
                    self.review_triggers.append("consecutive_failures")
                    return
            else:
                self.consecutive_error_rounds = 0
                self.exec_rounds_since_review += 1
                cadence = self.config.review_cadence_rounds
                if cadence > 0 and self.exec_rounds_since_review >= cadence:
                    self.exec_rounds_since_review = 0
                    self._pending_phase = "reviewing"
                    self._pending_reason = "review_cadence"
                    self.review_triggers.append("review_cadence")

    def observe_guard_hit(self, *, reason: str = "repeated_failure_guard") -> None:
        """Record a native-call guard interception while executing."""
        if self.phase != "executing":
            return
        self.consecutive_error_rounds += 1
        if self.consecutive_error_rounds >= self.config.max_consecutive_failures:
            self._pending_phase = "reviewing"
            self._pending_reason = reason
            self.review_triggers.append(reason)

    def record_executor_provider_failure(self) -> str:
        """Pin remaining execution to ``planner_model`` when executor provider fails."""
        self.executor_fallback = True
        self.current_model = self.config.planner_model
        self.review_triggers.append("executor_provider_fallback")
        return self.config.planner_model

    def fallback_event_payload(self, *, round_index: int) -> dict[str, Any]:
        """Build an event payload after falling back from executor to planner."""
        return {
            "phase": self.phase,
            "previousPhase": self.phase,
            "model": self.config.planner_model,
            "previousModel": self.config.executor_model,
            "plannerModel": self.config.planner_model,
            "executorModel": self.active_executor_model,
            "twoTierActive": False,
            "reason": "executor_provider_fallback",
            "roundIndex": round_index,
            "plannerRounds": self.planner_rounds,
            "executorRounds": self.executor_rounds,
            "phaseSwitches": self.phase_switches,
        }

    def snapshot(self) -> dict[str, Any]:
        """Summarize orchestrator telemetry for stats and diagnostics."""
        return {
            "enabled": True,
            "phase": self.phase,
            "planner_model": self.config.planner_model,
            "executor_model": self.config.executor_model,
            "active_executor_model": self.active_executor_model,
            "two_tier_active": self.config.two_tier_active and not self.executor_fallback,
            "executor_fallback": self.executor_fallback,
            "planner_rounds": self.planner_rounds,
            "executor_rounds": self.executor_rounds,
            "phase_switches": self.phase_switches,
            "review_triggers": list(self.review_triggers),
        }


def build_turn_orchestrator(
    *,
    effective_model: str,
    user_context: dict[str, Any] | None,
    is_code_task: bool,
    goal: str = "",
) -> TurnOrchestrator | None:
    """Build a per-turn orchestrator when enabled for this request."""
    if not should_activate_turn_orchestrator(
        user_context=user_context,
        is_code_task=is_code_task,
        goal=goal,
    ):
        return None
    ctx = user_context if isinstance(user_context, dict) else {}
    planner_model, executor_model = resolve_orchestrator_models(effective_model, ctx)
    cadence = _parse_bounded_int(
        ctx.get("orchestrator_review_cadence")
        if ctx.get("orchestrator_review_cadence") is not None
        else os.environ.get("ECHO_ORCHESTRATOR_REVIEW_CADENCE"),
        default=DEFAULT_REVIEW_CADENCE_ROUNDS,
        minimum=0,
    )
    failure_threshold = _parse_bounded_int(
        ctx.get("orchestrator_failure_threshold")
        if ctx.get("orchestrator_failure_threshold") is not None
        else os.environ.get("ECHO_ORCHESTRATOR_FAILURE_THRESHOLD"),
        default=DEFAULT_FAILURE_THRESHOLD,
        minimum=1,
    )
    return TurnOrchestrator(
        TurnOrchestratorConfig(
            planner_model=planner_model,
            executor_model=executor_model,
            review_cadence_rounds=cadence,
            max_consecutive_failures=failure_threshold,
        )
    )


def render_orchestrator_contract(
    *,
    planner_model: str,
    executor_model: str,
    review_cadence_rounds: int,
    has_workflow_tool: bool,
    has_code_query_tool: bool,
) -> str:
    """Concise system guidance for single-turn two-tier Orchestrator execution."""
    lines = [
        "ORCHESTRATOR MODE (single-turn plan -> execute -> review -> synthesize):",
        f"- Tiers: planner=`{planner_model}`, executor=`{executor_model}`, review_cadence={review_cadence_rounds} rounds.",
        "- Phase 1 (Plan): Briefly inspect or clarify first, record concrete steps via `todo_write` if available, and name any critical stop conditions.",
        "- Phase 2 (Execute & Verify): Execute cleanly in bounded steps, keep evidence factual, and run focused checks before concluding.",
        f"- Redline handback: If assumptions break or repeated blockers appear, emit `{REPLAN_REQUIRED_MARKER}` with the concrete reason so the planner reviews and redirects.",
    ]
    if has_workflow_tool or has_code_query_tool:
        tools_hint: list[str] = []
        if has_workflow_tool:
            tools_hint.append("`workflow` (fan out parallel subagents/pipelines via Python script)")
        if has_code_query_tool:
            tools_hint.append(
                "`run_code_query` (batch & filter read-only workspace tools in sandbox)"
            )
        lines.append(
            "- Workflow-as-Code available in this turn (no project setup needed): "
            + "; ".join(tools_hint)
            + "."
        )
    return "\n".join(lines)
