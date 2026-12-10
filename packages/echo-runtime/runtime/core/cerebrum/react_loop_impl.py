"""Split out of :mod:`react_loop` so that module stays under the 1000-line
god-file ratchet. Everything here is re-exported by the original module, so
import sites do not move.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Generator
from typing import Any

from runtime.core.cerebrum._react_loop_impl_phases import (
    _finalize_turn_from_runtime,
    _init_turn_runtime,
    _run_iteration_6a_and_6b,
    _run_iteration_6c_and_6d,
    _run_iteration_6e_to_6g,
    _run_prompt_and_start_phases,
)
from runtime.core.cerebrum._react_loop_reexports import *  # noqa: F403
from runtime.core.cerebrum.react_loop_controls import (
    get_react_variant_stats as get_react_variant_stats,
)
from runtime.core.cerebrum.react_loop_state import _LoopControl
from runtime.core.cerebrum.react_model_deadlines import _model_iteration_timeout_s
from runtime.core.cerebrum.react_prompt_assembly import _resolve_turn_bootstrap
from runtime.core.cerebrum.react_types import ReActResult
from runtime.execution.agents.base import Agent
from runtime.platform.config.builder import StackProtocol
from runtime.platform.config.schema import BUDGET_DEFAULT_MAX_TOKENS, BUDGET_DEFAULT_MAX_USD
from runtime.platform.models import ParsedIntent, TaskId
from runtime.platform.models.rescue_policy import next_custom_model_fallback
from runtime.safety.approval.approval_gate import ApprovalProvider

_logger = logging.getLogger(__name__)


def _mark_subagent_owner_thread(thread_id: str, *, busy: bool) -> None:
    """Mirror the parent turn's running/idle state to the report lane.

    dsh ``agent.status``: the driver marks the owning agent busy for the
    duration of its turn so a child ``report`` landing mid-turn is queued
    (``delivery='queued'``, dsh ``inject``) instead of being recorded as a
    wakeup that never fires. Best-effort: a missing store or a failed call
    never breaks or delays the turn.
    """
    if not thread_id:
        return
    try:
        from runtime.execution.subagents.sessions import (
            get_subagent_session_store,
        )

        store = get_subagent_session_store()
        if store is None:
            return
        if busy:
            store.mark_thread_busy(thread_id)
        else:
            store.mark_thread_idle(thread_id)
    except Exception:  # noqa: BLE001 — owner-status mirroring is best-effort
        _logger.debug("subagent owner-status mirror failed", exc_info=True)


def _stream_react_loop_impl(
    stack: StackProtocol,
    intent: ParsedIntent,
    agent: Agent | None,
    *,
    model: str | None = None,
    max_iterations: int = 30,
    temperature: float = 0.3,
    enable_tools: bool = True,
    resume_task_id: TaskId | None = None,
    thread_id: str = "",
    max_tokens_budget: int = BUDGET_DEFAULT_MAX_TOKENS,
    max_usd_budget: float = BUDGET_DEFAULT_MAX_USD,
    approval_provider: ApprovalProvider | None = None,
    output_chunk_sink: Callable[[str, str, str], None] | None = None,
    step_evaluator: Callable[[dict[str, Any]], Any] | None = None,
    planning_mode: bool = False,
    reasoning_effort: str | None = None,
    steering_drain: Callable[[], list[str]] | None = None,
    on_auto_parallel_batch: Callable[[str], None] | None = None,
) -> Generator[dict[str, Any], None, ReActResult | None]:
    """Orchestrate one ReAct turn across bootstrap, prompt, loop, and terminal phases."""
    budget = getattr(getattr(stack, "config", None), "budget", None)
    timeout_raw = getattr(budget, "model_iteration_timeout_s", None)
    model_iteration_timeout_s_config = float(timeout_raw) if timeout_raw is not None else None
    convergence_max_tokens = int(getattr(budget, "convergence_max_tokens", 2000))

    boot = _resolve_turn_bootstrap(
        stack,
        intent,
        agent,
        model=model,
        enable_tools=enable_tools,
        reasoning_effort=reasoning_effort,
        approval_provider=approval_provider,
        resume_task_id=resume_task_id,
    )
    if boot is None:
        return None

    (
        assembly,
        intent,
        native_mode,
        native_public_update_tool_specs,
        native_evidence_update_tool_specs,
    ) = yield from _run_prompt_and_start_phases(
        boot=boot,
        stack=stack,
        intent=intent,
        agent=agent,
        approval_provider=approval_provider,
        resume_task_id=resume_task_id,
        planning_mode=planning_mode,
        max_iterations=max_iterations,
        max_tokens_budget=max_tokens_budget,
        max_usd_budget=max_usd_budget,
        thread_id=thread_id,
        on_auto_parallel_batch=on_auto_parallel_batch,
    )

    rt = yield from _init_turn_runtime(
        boot=boot,
        assembly=assembly,
        intent=intent,
        agent=agent,
        stack=stack,
        thread_id=thread_id,
        resume_task_id=resume_task_id,
        approval_provider=approval_provider,
        output_chunk_sink=output_chunk_sink,
        step_evaluator=step_evaluator,
        steering_drain=steering_drain,
        on_auto_parallel_batch=on_auto_parallel_batch,
        temperature=temperature,
        planning_mode=planning_mode,
        enable_tools=enable_tools,
        native_mode=native_mode,
        native_public_update_tool_specs=native_public_update_tool_specs,
        native_evidence_update_tool_specs=native_evidence_update_tool_specs,
        model_iteration_timeout_s_config=model_iteration_timeout_s_config,
        convergence_max_tokens=convergence_max_tokens,
    )

    last_iter = 0
    iteration = rt.resume_from_iter
    while iteration < rt.max_iterations:
        i = iteration
        iteration += 1
        last_iter = i

        ctrl = yield from _run_iteration_6a_and_6b(
            rt,
            i=i,
            model_iteration_timeout_s=_model_iteration_timeout_s,
            fallback_fn=next_custom_model_fallback,
        )
        if ctrl is _LoopControl.RETURN_NONE:
            return None
        if ctrl is _LoopControl.BREAK:
            break
        if ctrl is _LoopControl.NEXT_ITERATION:
            continue

        ctrl = yield from _run_iteration_6c_and_6d(
            rt,
            i=i,
            fallback_fn=next_custom_model_fallback,
        )
        if ctrl is _LoopControl.RETURN_NONE:
            return None
        if ctrl is _LoopControl.BREAK:
            break
        if ctrl is _LoopControl.NEXT_ITERATION:
            continue

        ctrl = yield from _run_iteration_6e_to_6g(rt, i=i)
        if ctrl is _LoopControl.BREAK:
            break

    return (
        yield from _finalize_turn_from_runtime(
            rt,
            last_iter=last_iter,
            model_iteration_timeout_s=_model_iteration_timeout_s,
        )
    )
