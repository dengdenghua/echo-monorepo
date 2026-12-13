"""Extracted streaming phase helpers for PHASE 6b (``react_model_stream``).

Splits request building, stream event handling, and live answer/thought
delta emission out of ``_phase_6b_model_stream`` so every function stays
well below the 200-line ceiling while preserving exact yield ordering and
``_LoopState`` handoff semantics. Never imports ``react_loop`` or
``react_model_stream``.
"""

from __future__ import annotations

import contextlib
import logging
import time
from collections.abc import Callable, Generator
from dataclasses import dataclass, field
from typing import Any

from runtime.core.cerebrum._react_model_stream_helpers import (
    _ZERO_ANCHOR_STREAM_GATE_CHARS,
    _code_turn_needs_verification_buffer,
    _safe_stream_end,
    _stream_answer_lane,
    _stream_has_protocol,
)
from runtime.core.cerebrum.react_final_answer_guards import (
    _final_answer_needs_pre_emit_guard,
    _looks_like_observation_echo,
    _text_has_pending_tool_action,
)
from runtime.core.cerebrum.react_loop_controls import _emit_assistant_chunk
from runtime.core.cerebrum.react_loop_state import _LoopControl, _LoopState
from runtime.core.cerebrum.react_model_deadlines import (
    _MODEL_STREAM_DEADLINE,
    _iter_model_stream_with_deadline,
    _stage_model_timeout_s,
)
from runtime.core.cerebrum.react_parsing import (
    _ACTION_RE,
    _FINAL_RE,
    _THOUGHT_RE,
    _extract_final_answer,
    _looks_like_special_tool_envelope,
    extract_streamable_thought,
)
from runtime.platform.models.context_snapshot import record_request_context
from runtime.platform.models.llm import (
    LLMResponseFormatError,
    ModelRequest,
    ModelResponse,
    thinking_budget_for_effort,
)
from runtime.platform.models.numeric_field import NumericField, prepare_numeric_lookup

_logger = logging.getLogger("runtime.core.cerebrum.react_model_stream")

_ZERO_ANCHOR_BLOCKED_LEADERS = (
    "thought:",
    "action:",
    "observation:",
    "final answer:",
    "update:",
    "progress:",
    "<tool_call>",
    "<tool_invocation",
    "<function=",
    "<seed:tool_call",
    "<final_answer",
)
_TOOL_XML_PREFIXES = (
    "<tool_call>",
    "<tool_invocation",
    "<function=",
    "<seed:tool_call",
    "<final_answer",
)


@dataclass
class _Stream6bContext:
    """Mutable per-iteration state for PHASE 6b stream processing."""

    effective_model: str
    native_mode: bool
    evidence_convergence_active: Any
    force_convergence_next: bool
    terminal_convergence_active: bool
    is_code_mode: bool
    browser_operation_mode: bool
    research_guard_active: bool
    throughput_chars: int
    final_stream_started: bool
    streamed_final_chars: int
    consecutive_llm_errors: int
    model_failovers: int
    zero_action_rounds: int
    req_has_tools: bool = False
    numeric_lookup: NumericField | None = None
    resp: Any = None
    raw_text: str = ""
    request_has_tool_evidence: bool = False
    iteration_soft_timed_out: bool = False
    text_parts: list[str] = field(default_factory=list)
    thinking_parts: list[str] = field(default_factory=list)
    saw_native_tool_use: bool = False
    visible_stream_state: dict[str, int] = field(default_factory=lambda: {"chars": 0})
    final_stream_guarded: bool = False
    final_anchor_action_checked: bool = False
    thought_stream_cursor: int = 0
    thought_stream_open: bool = False
    reasoning_watchdog_s: float | None = None
    reasoning_started_at: float = 0.0
    maybe_emit_throughput: Callable[[int], dict[str, Any] | None] = field(
        default=lambda _chars: None
    )


def _compute_6b_iteration_timeout(
    base_timeout: float,
    *,
    iteration_recovery_mode: bool,
    has_tool_evidence: bool,
    evidence_convergence_active: Any,
) -> float:
    """Select the soft stream timeout for this PHASE 6b stage."""
    if iteration_recovery_mode and evidence_convergence_active is not None:
        return _stage_model_timeout_s(base_timeout, "evidence_synthesis")
    if iteration_recovery_mode:
        return _stage_model_timeout_s(base_timeout, "recovery")
    if has_tool_evidence:
        return _stage_model_timeout_s(base_timeout, "post_tool")
    return base_timeout


def _build_6b_model_request(
    state: _LoopState,
    ctx: _Stream6bContext,
    *,
    iteration_recovery_mode: bool,
) -> ModelRequest:
    """Assemble and snapshot the per-iteration ``ModelRequest``."""
    max_tokens_per_iter = state.model_call.max_tokens_per_iter
    reasoning_effort = state.model_call.reasoning_effort
    tools_enabled = (
        ctx.native_mode
        and ctx.evidence_convergence_active is None
        and not iteration_recovery_mode
        and not ctx.terminal_convergence_active
    )
    req = ModelRequest(
        model=ctx.effective_model,
        messages=list(state.convo.messages),
        max_tokens=min(max_tokens_per_iter, 4000)
        if iteration_recovery_mode
        else max_tokens_per_iter,
        temperature=state.model_call.temperature,
        enable_thinking=state.model_call.wants_thinking and not iteration_recovery_mode,
        reasoning_effort="low" if iteration_recovery_mode else reasoning_effort,
        thinking_budget=(
            1024
            if iteration_recovery_mode
            else thinking_budget_for_effort(reasoning_effort, max_tokens_per_iter)
        ),
        tools=(
            (
                state.model_call.native_evidence_update_tool_specs
                if ctx.request_has_tool_evidence
                else state.model_call.native_public_update_tool_specs
            )
            if tools_enabled
            else []
        ),
        # Action-deficit forcing: constrain decode for one round when prose-only
        # rounds occurred without tool calls (never while converging).
        require_tool_use=tools_enabled and ctx.zero_action_rounds > 0,
    )
    if (
        not state.iteration.tools_active
        and not ctx.request_has_tool_evidence
        and not iteration_recovery_mode
        and not (getattr(state.wiring.intent, "user_context", None) or {}).get("attachments")
    ):
        req, ctx.numeric_lookup = prepare_numeric_lookup(
            req, getattr(state.wiring.intent, "normalized_goal", "")
        )
    with contextlib.suppress(Exception):
        record_request_context(state.wiring.thread_id, req.messages, req.tools, model=req.model)
    return req


def _emit_stream_answer_slice(
    state: _LoopState,
    ctx: _Stream6bContext,
    *,
    i: int,
    answer_so_far: str,
    end_idx: int,
    update_visible_on_emit: bool = True,
) -> Generator[dict[str, Any], None, None]:
    """Emit a safe newly-available slice of the visible answer lane."""
    if end_idx <= ctx.streamed_final_chars:
        return
    delta_out = answer_so_far[ctx.streamed_final_chars : end_idx]
    _emit_assistant_chunk(
        state.wiring.stack,
        iteration=i + 1,
        delta=delta_out,
        task_id=state.wiring.react_task_id,
    )
    yield {
        "type": "text_delta",
        "delta": delta_out,
        "iteration": i + 1,
    }
    state.emit.final_delta_emitted_this_iteration = True
    ctx.streamed_final_chars = state.iteration.streamed_final_chars = end_idx
    if update_visible_on_emit:
        ctx.visible_stream_state["chars"] = end_idx
    ctx.throughput_chars = state.iteration.throughput_chars = ctx.throughput_chars + len(delta_out)
    tp = ctx.maybe_emit_throughput(ctx.throughput_chars)
    if tp is not None:
        yield tp


def _should_guard_candidate_answer(
    state: _LoopState,
    ctx: _Stream6bContext,
    candidate: str,
) -> bool:
    """Whether pre-anchor or zero-anchor candidate prose must stay buffered."""
    steps = state.convo.steps
    return (
        ctx.evidence_convergence_active is not None
        or (ctx.req_has_tools and not steps and (ctx.native_mode or ctx.is_code_mode))
        or (ctx.is_code_mode and bool(steps) and _code_turn_needs_verification_buffer(steps))
        or _final_answer_needs_pre_emit_guard(
            candidate,
            is_code_mode=ctx.is_code_mode,
            browser_operation_mode=ctx.browser_operation_mode,
            research_guard_active=ctx.research_guard_active,
        )
    )


def _stream_pre_anchor_thought(
    state: _LoopState,
    ctx: _Stream6bContext,
    *,
    i: int,
    joined: str,
    final_match: Any,
) -> Generator[dict[str, Any], None, None]:
    """Stream Thought prose into the reasoning channel while Final Answer is buffered."""
    if ctx.thinking_parts:
        return
    xml_final_at = joined.lower().find("<final_answer")
    thought_region_end = final_match.start() if final_match else len(joined)
    if xml_final_at != -1:
        thought_region_end = min(thought_region_end, xml_final_at)
    thought_delta, cursor, is_open = extract_streamable_thought(
        joined[:thought_region_end],
        ctx.thought_stream_cursor,
        ctx.thought_stream_open,
    )
    ctx.thought_stream_cursor = cursor
    ctx.thought_stream_open = is_open
    if not thought_delta:
        return
    _emit_assistant_chunk(
        state.wiring.stack,
        iteration=i + 1,
        delta=thought_delta,
        task_id=state.wiring.react_task_id,
        kind="reasoning-delta",
    )
    yield {
        "type": "thinking_delta",
        "delta": thought_delta,
        "iteration": i + 1,
    }
    ctx.throughput_chars = state.iteration.throughput_chars = ctx.throughput_chars + len(
        thought_delta
    )
    tp = ctx.maybe_emit_throughput(ctx.throughput_chars)
    if tp is not None:
        yield tp


def _can_stream_zero_anchor_prose(state: _LoopState, joined: str) -> bool:
    """Whether unanchored text has cleared protocol/envelope ambiguity gates."""
    stripped = joined.lstrip()
    gate = 1 if state.mode.no_tool_turn else _ZERO_ANCHOR_STREAM_GATE_CHARS
    if not joined.strip() or len(joined) < gate:
        return False
    if state.mode.no_tool_turn and any(
        leader.startswith(stripped.lower()) for leader in _ZERO_ANCHOR_BLOCKED_LEADERS
    ):
        return False
    return (
        not _THOUGHT_RE.match(stripped)
        and not _ACTION_RE.match(stripped)
        and not _looks_like_observation_echo(joined)
        and not _stream_has_protocol(joined)
        and not stripped.startswith(_TOOL_XML_PREFIXES)
        and not _looks_like_special_tool_envelope(joined[:100])
    )


def _handle_6b_text_delta_started(
    evt: Any,
    state: _LoopState,
    ctx: _Stream6bContext,
    *,
    i: int,
) -> Generator[dict[str, Any], None, None]:
    """Process a ``text_delta`` once live answer streaming has started."""
    if not evt.delta:
        return
    answer_so_far = _stream_answer_lane("".join(ctx.text_parts))
    if (
        _stream_has_protocol(answer_so_far)
        or _looks_like_observation_echo(answer_so_far)
        or (
            not ctx.final_stream_guarded
            and _final_answer_needs_pre_emit_guard(
                answer_so_far,
                is_code_mode=ctx.is_code_mode,
                browser_operation_mode=ctx.browser_operation_mode,
                research_guard_active=ctx.research_guard_active,
            )
        )
    ):
        ctx.final_stream_guarded = True
        ctx.final_stream_started = state.iteration.final_stream_started = False
        return
    safe_end = _safe_stream_end(answer_so_far)
    yield from _emit_stream_answer_slice(
        state,
        ctx,
        i=i,
        answer_so_far=answer_so_far,
        end_idx=safe_end,
    )


def _handle_6b_text_delta_pre_anchor(
    state: _LoopState,
    ctx: _Stream6bContext,
    *,
    i: int,
) -> Generator[dict[str, Any], None, None]:
    """Process a ``text_delta`` before ``Final Answer:`` streaming begins."""
    joined = "".join(ctx.text_parts)
    m = _FINAL_RE.search(joined)
    if m and not ctx.final_anchor_action_checked:
        ctx.final_anchor_action_checked = True
        if _text_has_pending_tool_action(joined[: m.start()]):
            ctx.final_stream_guarded = True
    yield from _stream_pre_anchor_thought(state, ctx, i=i, joined=joined, final_match=m)
    if m and m.group(1).strip():
        answer_so_far = m.group(1)
        if (
            "<tool_call>" in answer_so_far
            or "<tool_invocation" in answer_so_far
            or "<function=" in answer_so_far
            or "<seed:tool_call" in answer_so_far.lower()
            or _looks_like_special_tool_envelope(answer_so_far)
            or _looks_like_observation_echo(answer_so_far)
            or _stream_has_protocol(answer_so_far)
            or "```" in answer_so_far
        ):
            return
        if answer_so_far:
            if ctx.final_stream_guarded or _should_guard_candidate_answer(
                state, ctx, answer_so_far
            ):
                ctx.final_stream_guarded = True
                return
            safe_end = _safe_stream_end(answer_so_far)
            yield from _emit_stream_answer_slice(
                state,
                ctx,
                i=i,
                answer_so_far=answer_so_far,
                end_idx=safe_end,
                update_visible_on_emit=False,
            )
            ctx.final_stream_started = state.iteration.final_stream_started = True
            ctx.visible_stream_state["chars"] = ctx.streamed_final_chars
    elif not m and _can_stream_zero_anchor_prose(state, joined):
        if _should_guard_candidate_answer(state, ctx, joined):
            ctx.final_stream_guarded = True
            return
        answer_so_far = _stream_answer_lane(joined)
        safe_end = _safe_stream_end(answer_so_far)
        yield from _emit_stream_answer_slice(
            state,
            ctx,
            i=i,
            answer_so_far=answer_so_far,
            end_idx=safe_end,
            update_visible_on_emit=False,
        )
        ctx.final_stream_started = state.iteration.final_stream_started = True
        ctx.visible_stream_state["chars"] = ctx.streamed_final_chars


def _handle_6b_thinking_delta(
    evt: Any,
    state: _LoopState,
    ctx: _Stream6bContext,
    *,
    i: int,
) -> Generator[dict[str, Any], None, bool]:
    """Handle one ``thinking_delta``; returns ``True`` if the watchdog tripped."""
    if (
        ctx.reasoning_watchdog_s is not None
        and time.monotonic() - ctx.reasoning_started_at >= ctx.reasoning_watchdog_s
    ):
        state.parse.iteration_soft_timed_out = ctx.iteration_soft_timed_out = True
        _logger.warning(
            "react_loop iter %d stalled in private reasoning for %.1fs; switching to convergence",
            i + 1,
            ctx.reasoning_watchdog_s,
        )
        return True
    ctx.thinking_parts.append(evt.delta)
    _emit_assistant_chunk(
        state.wiring.stack,
        iteration=i + 1,
        delta=evt.delta or "",
        task_id=state.wiring.react_task_id,
        kind="reasoning-delta",
    )
    yield {
        "type": "thinking_delta",
        "delta": evt.delta,
        "iteration": i + 1,
    }
    ctx.throughput_chars = state.iteration.throughput_chars = ctx.throughput_chars + len(
        evt.delta or ""
    )
    tp = ctx.maybe_emit_throughput(ctx.throughput_chars)
    if tp is not None:
        yield tp
    return False


def _handle_6b_done_event(
    evt: Any,
    state: _LoopState,
    ctx: _Stream6bContext,
    *,
    i: int,
) -> Generator[dict[str, Any], None, None]:
    """Flush any held tail suffix on ``done`` if the whole lane is guard-clean."""
    if ctx.numeric_lookup is not None:
        response = evt.final
        if response is None or ctx.saw_native_tool_use:
            raise LLMResponseFormatError("Missing complete numeric lookup response")
        # Nothing from this text lane has been published yet. Use the provider's
        # terminal text, including any refusal, and keep the original usage.
        # Use the same terminal answer as phase 6c. A thought or an XML /
        # Markdown wrapper must not hide a wrong or truncated numeric reply.
        # Leave protocol actions, refusals and other non-numeric text intact.
        candidate = _extract_final_answer(response.text) or response.text
        checked = ctx.numeric_lookup.checked_text(candidate, response)
        if checked == candidate or _ACTION_RE.search(response.text):
            checked = response.text
        ctx.text_parts[:] = [checked]
        ctx.resp = state.parse.resp = response.model_copy(update={"text": checked})
        return
    if ctx.final_stream_started and not ctx.final_stream_guarded:
        answer_so_far = _stream_answer_lane("".join(ctx.text_parts))
        if (
            _stream_has_protocol(answer_so_far)
            or _looks_like_observation_echo(answer_so_far)
            or _final_answer_needs_pre_emit_guard(
                answer_so_far,
                is_code_mode=ctx.is_code_mode,
                browser_operation_mode=ctx.browser_operation_mode,
                research_guard_active=ctx.research_guard_active,
            )
        ):
            ctx.final_stream_guarded = True
            ctx.final_stream_started = state.iteration.final_stream_started = False
        elif len(answer_so_far) > ctx.streamed_final_chars:
            yield from _emit_stream_answer_slice(
                state,
                ctx,
                i=i,
                answer_so_far=answer_so_far,
                end_idx=len(answer_so_far),
            )
    ctx.resp = state.parse.resp = evt.final


def _is_cancelled_now() -> bool:
    try:
        from runtime.safety.approval.cancellation import current_cancellation_token

        ct = current_cancellation_token()
    except (ImportError, AttributeError, TypeError, UnboundLocalError):  # noqa: BLE001
        return False
    return bool(ct is not None and ct.is_cancelled)


def _stream_6b_provider_events(
    state: _LoopState,
    ctx: _Stream6bContext,
    req: ModelRequest,
    *,
    i: int,
    iteration_timeout: float,
) -> Generator[dict[str, Any], None, _LoopControl | None]:
    """Consume provider stream events with deadline/cancel handling."""

    def _visible_started(vstate: dict[str, int] = ctx.visible_stream_state) -> int:
        return vstate["chars"]

    for evt in _iter_model_stream_with_deadline(
        state.wiring.router,
        req,
        iteration_timeout,
        _visible_started,
        any_activity_counts=ctx.evidence_convergence_active is None,
    ):
        if evt is _MODEL_STREAM_DEADLINE:
            state.parse.iteration_soft_timed_out = ctx.iteration_soft_timed_out = True
            _logger.warning(
                "react_loop iter %d model stream exceeded %.1fs before "
                "a visible final answer; switching to convergence mode",
                i + 1,
                iteration_timeout,
            )
            break
        if _is_cancelled_now():
            state.emit.terminated_reason = "cancelled"
            return _LoopControl.BREAK
        if evt.type == "tool_use":
            ctx.saw_native_tool_use = True
            continue
        if evt.type == "text_delta":
            ctx.text_parts.append(evt.delta)
            if ctx.numeric_lookup is not None:
                # The terminal response, not a partial digit, is checked and
                # emitted once by the usual phase 6c final-answer path.
                continue
            if ctx.native_mode and ctx.req_has_tools:
                native_joined = "".join(ctx.text_parts)
                if ctx.saw_native_tool_use or not (
                    ctx.final_stream_started or _FINAL_RE.search(native_joined) is not None
                ):
                    continue
            if ctx.final_stream_started:
                yield from _handle_6b_text_delta_started(evt, state, ctx, i=i)
            else:
                yield from _handle_6b_text_delta_pre_anchor(state, ctx, i=i)
        elif evt.type == "thinking_delta":
            if (yield from _handle_6b_thinking_delta(evt, state, ctx, i=i)):
                break
        elif evt.type == "done":
            yield from _handle_6b_done_event(evt, state, ctx, i=i)
    if ctx.resp is None:
        if _is_cancelled_now():
            state.emit.terminated_reason = "cancelled"
            return _LoopControl.BREAK
        if ctx.numeric_lookup is not None or (ctx.native_mode and ctx.req_has_tools):
            raise LLMResponseFormatError(
                "terminal done event was missing or lacked its final response "
                "(connection reset / protocol EOF)"
            )
        ctx.resp = state.parse.resp = ModelResponse(
            text="".join(ctx.text_parts),
            thinking="".join(ctx.thinking_parts),
            model=ctx.effective_model,
        )
    return None
