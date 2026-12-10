"""PHASE 6b — LLM call + Final-Answer anchor streaming for the ReAct loop.

Extracted from ``react_loop.py`` (Wave 2 of the split documented in
``docs/design/react-loop-split-plan.md``). Builds the per-iteration
``ModelRequest``, streams the model response with a deadline, surfaces
Thought prose / the post-anchor Final Answer as
live deltas, and handles soft timeouts, cancellation, failover, retry,
and budget auto-pause bookkeeping.

Depends only on react_* leaf modules and platform layers; never imports
react_loop.
"""

from __future__ import annotations

import logging
import time
from collections.abc import Callable, Generator
from typing import Any

from runtime.core.cerebrum._react_model_stream_helpers import (
    _PUBLIC_UPDATE_LINE_RE as _PUBLIC_UPDATE_LINE_RE,
)
from runtime.core.cerebrum._react_model_stream_helpers import (
    _REACT_STREAM_LEADERS as _REACT_STREAM_LEADERS,
)
from runtime.core.cerebrum._react_model_stream_helpers import (
    _ZERO_ANCHOR_STREAM_GATE_CHARS as _ZERO_ANCHOR_STREAM_GATE_CHARS,
)
from runtime.core.cerebrum._react_model_stream_helpers import (
    _ambient_subagent_root_id as _ambient_subagent_root_id,
)
from runtime.core.cerebrum._react_model_stream_helpers import (
    _ambient_subagent_session_id as _ambient_subagent_session_id,
)
from runtime.core.cerebrum._react_model_stream_helpers import (
    _code_turn_needs_verification_buffer as _code_turn_needs_verification_buffer,
)
from runtime.core.cerebrum._react_model_stream_helpers import (
    _handle_model_stream_exception,
    _record_model_stream_usage,
    _wait_rate_limit_backoff,
)
from runtime.core.cerebrum._react_model_stream_helpers import (
    _is_context_limit_error as _is_context_limit_error,
)
from runtime.core.cerebrum._react_model_stream_helpers import (
    _safe_stream_end as _safe_stream_end,
)
from runtime.core.cerebrum._react_model_stream_helpers import (
    _stream_answer_body as _stream_answer_body,
)
from runtime.core.cerebrum._react_model_stream_helpers import (
    _stream_answer_lane as _stream_answer_lane,
)
from runtime.core.cerebrum._react_model_stream_helpers import (
    _stream_has_protocol as _stream_has_protocol,
)
from runtime.core.cerebrum._react_model_stream_helpers import (
    _strip_public_update_paragraphs as _strip_public_update_paragraphs,
)
from runtime.core.cerebrum._react_model_stream_phases import (
    _build_6b_model_request,
    _compute_6b_iteration_timeout,
    _Stream6bContext,
    _stream_6b_provider_events,
)
from runtime.core.cerebrum.react_final_answer_guards import _research_final_answer_guards_active
from runtime.core.cerebrum.react_loop_state import _LoopControl, _LoopState
from runtime.core.cerebrum.react_model_deadlines import _reasoning_only_watchdog_s
from runtime.core.cerebrum.react_types import _safe_react_error_message

_logger = logging.getLogger(__name__)


_AUTH_FAILURE_MARKERS = (
    "unauthorized",
    "authentication",
    "invalid api key",
    "current_actor",
    "登录",
)


def _is_auth_failure_error(exc: BaseException) -> bool:
    lowered = str(exc).lower()
    return any(marker in lowered for marker in _AUTH_FAILURE_MARKERS)


def _phase_6b_model_stream(
    state: _LoopState,
    *,
    i: int,
    model_iteration_timeout_s: Callable[[float | None], float],
    model_iteration_timeout_s_config: float | None = None,
    try_react_model_failover: Callable[[str], str | None],
) -> Generator[dict, None, _LoopControl]:
    """PHASE 6b · per-iteration model call + live anchor streaming."""
    intent = state.wiring.intent
    steps = state.convo.steps
    executed_beak_steps = state.convo.executed_beak_steps
    router = state.wiring.router
    stack = state.wiring.stack
    react_task_id = state.wiring.react_task_id
    thread_id = state.wiring.thread_id
    _pause = state.wiring.pause_controller
    _budget_config = getattr(getattr(stack, "config", None), "budget", None)
    _user_context = getattr(intent, "user_context", None) or {}
    _cumulative_token_auto_pause_enabled = bool(
        _user_context.get("cumulative_token_auto_pause")
        or getattr(intent, "flags", {}).get("cumulative_token_auto_pause", False)
        or getattr(_budget_config, "cumulative_token_auto_pause", False)
    )
    _is_code_mode = state.mode.is_code_mode
    _research_guard_active = _research_final_answer_guards_active(
        is_code_mode=_is_code_mode,
        goal=state.wiring.goal,
        steps=steps,
        tools_active=state.iteration.tools_active,
    )
    ctx = _Stream6bContext(
        effective_model=state.iteration.effective_model,
        native_mode=state.iteration.native_mode,
        evidence_convergence_active=state.iteration.evidence_convergence_active,
        force_convergence_next=state.iteration.force_convergence_next,
        terminal_convergence_active=state.iteration.terminal_convergence_active,
        is_code_mode=_is_code_mode,
        browser_operation_mode=state.mode.browser_operation_mode,
        research_guard_active=_research_guard_active,
        throughput_chars=state.iteration.throughput_chars,
        final_stream_started=state.iteration.final_stream_started,
        streamed_final_chars=state.iteration.streamed_final_chars,
        consecutive_llm_errors=state.iteration.consecutive_llm_errors,
        model_failovers=state.iteration.model_failovers,
        zero_action_rounds=state.iteration.zero_action_rounds,
    )
    state.parse.resp = None
    state.parse.raw_text = ""
    state.parse.request_has_tool_evidence = False
    state.parse.iteration_soft_timed_out = False
    try:
        try:
            _iteration_recovery_mode = ctx.force_convergence_next
            ctx.force_convergence_next = state.iteration.force_convergence_next = False
            ctx.request_has_tool_evidence = state.parse.request_has_tool_evidence = bool(
                executed_beak_steps
                or any(
                    prior_step.action_results or (prior_step.action and prior_step.observation)
                    for prior_step in steps
                )
            )
            req = _build_6b_model_request(
                state,
                ctx,
                iteration_recovery_mode=_iteration_recovery_mode,
            )
            ctx.req_has_tools = bool(req.tools)
            ctx.final_stream_started = state.iteration.final_stream_started = False
            ctx.streamed_final_chars = state.iteration.streamed_final_chars = 0
            state.emit.final_delta_emitted_this_iteration = False
            ctx.iteration_soft_timed_out = state.parse.iteration_soft_timed_out = False

            _throughput_started_at = state.model_call.throughput_started_at
            _throughput_interval_s = state.model_call.throughput_interval_s

            def _maybe_emit_throughput(chars: int) -> dict[str, Any] | None:
                _now = time.monotonic()
                if _now - state.iteration.throughput_last_emit < _throughput_interval_s:
                    return None
                _elapsed = _now - _throughput_started_at
                state.iteration.throughput_last_emit = _now
                return {
                    "type": "throughput",
                    "chars": chars,
                    "elapsed_ms": int(_elapsed * 1000),
                    "chars_per_sec": (chars / _elapsed if _elapsed > 0 else 0.0),
                }

            ctx.maybe_emit_throughput = state.parse.maybe_emit_throughput = _maybe_emit_throughput
            ctx.reasoning_watchdog_s = _reasoning_only_watchdog_s(
                has_tool_evidence=ctx.request_has_tool_evidence,
                recovery=_iteration_recovery_mode,
            )
            ctx.reasoning_started_at = time.monotonic()
            _iteration_timeout = _compute_6b_iteration_timeout(
                model_iteration_timeout_s(model_iteration_timeout_s_config),
                iteration_recovery_mode=_iteration_recovery_mode,
                has_tool_evidence=ctx.request_has_tool_evidence,
                evidence_convergence_active=ctx.evidence_convergence_active,
            )
            _stream_ctrl = yield from _stream_6b_provider_events(
                state,
                ctx,
                req,
                i=i,
                iteration_timeout=_iteration_timeout,
            )
            if _stream_ctrl is not None:
                return _stream_ctrl
        except Exception as exc:
            _logger.warning(
                "react_loop iter %d LLM 调用失败 (%s): %s",
                i,
                type(exc).__name__,
                _safe_react_error_message(exc),
            )
            _error_text_was_exposed = bool(ctx.final_stream_started or ctx.streamed_final_chars)
            _ctrl = yield from _handle_model_stream_exception(
                exc,
                state=state,
                i=i,
                messages=state.convo.messages,
                router=router,
                effective_model=ctx.effective_model,
                is_code_mode=_is_code_mode,
                consecutive_llm_errors=ctx.consecutive_llm_errors,
                steps=steps,
                react_task_id=react_task_id,
                pause_controller=_pause,
                try_react_model_failover=try_react_model_failover,
                error_text_was_exposed=_error_text_was_exposed,
                auth_failure=_is_auth_failure_error(exc),
                wait_rate_limit_backoff=_wait_rate_limit_backoff,
            )
            ctx.consecutive_llm_errors = state.iteration.consecutive_llm_errors
            ctx.force_convergence_next = state.iteration.force_convergence_next
            ctx.model_failovers = state.iteration.model_failovers
            return _ctrl

        state.iteration.consecutive_llm_errors = 0
        state.parse.raw_text = ctx.raw_text = "".join(ctx.text_parts)
        _record_model_stream_usage(
            resp=ctx.resp,
            stack=stack,
            react_task_id=react_task_id,
            iteration_idx=i,
            effective_model=ctx.effective_model,
            pause_controller=_pause,
            budget_pause_threshold=state.model_call.budget_pause_threshold,
            budget_auto_pause_enabled=state.model_call.budget_auto_pause_enabled,
            cumulative_token_auto_pause_enabled=_cumulative_token_auto_pause_enabled,
            thread_id=thread_id,
            agent_id_for_pause=state.model_call.agent_id_for_pause,
        )
        return _LoopControl.CONTINUE
    finally:
        state.iteration.force_convergence_next = ctx.force_convergence_next
        state.iteration.throughput_chars = ctx.throughput_chars
        state.iteration.final_stream_started = ctx.final_stream_started
        state.iteration.streamed_final_chars = ctx.streamed_final_chars
        state.iteration.consecutive_llm_errors = ctx.consecutive_llm_errors
        state.iteration.model_failovers = ctx.model_failovers
        state.parse.resp = ctx.resp
        state.parse.request_has_tool_evidence = ctx.request_has_tool_evidence
        state.parse.raw_text = ctx.raw_text
        state.parse.iteration_soft_timed_out = ctx.iteration_soft_timed_out
