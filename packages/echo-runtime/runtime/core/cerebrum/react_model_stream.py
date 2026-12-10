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

import contextlib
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
    _code_turn_needs_verification_buffer,
    _record_model_stream_usage,
    _safe_stream_end,
    _stream_answer_lane,
    _wait_rate_limit_backoff,
)
from runtime.core.cerebrum._react_model_stream_helpers import (
    _is_context_limit_error as _is_context_limit_error,
)
from runtime.core.cerebrum._react_model_stream_helpers import (
    _stream_answer_body as _stream_answer_body,
)
from runtime.core.cerebrum._react_model_stream_helpers import (
    _stream_has_protocol as _stream_has_protocol,
)
from runtime.core.cerebrum._react_model_stream_helpers import (
    _strip_public_update_paragraphs as _strip_public_update_paragraphs,
)
from runtime.core.cerebrum.react_context import (
    _compress_context,
    _estimate_messages_tokens,
    context_budget_tokens_for_model,
)
from runtime.core.cerebrum.react_final_answer_guards import (
    _final_answer_needs_pre_emit_guard,
    _looks_like_observation_echo,
    _research_final_answer_guards_active,
    _text_has_pending_tool_action,
)
from runtime.core.cerebrum.react_loop_controls import _emit_assistant_chunk
from runtime.core.cerebrum.react_loop_state import _LoopControl, _LoopState
from runtime.core.cerebrum.react_model_deadlines import (
    _MODEL_STREAM_DEADLINE,
    _iter_model_stream_with_deadline,
    _reasoning_only_watchdog_s,
    _stage_model_timeout_s,
)
from runtime.core.cerebrum.react_parsing import (
    _ACTION_RE,
    _FINAL_RE,
    _THOUGHT_RE,
    _looks_like_special_tool_envelope,
    extract_streamable_thought,
)
from runtime.core.cerebrum.react_types import _safe_react_error_message
from runtime.platform.models.context_snapshot import record_request_context
from runtime.platform.models.llm import (
    LLMResponseFormatError,
    Message,
    ModelRequest,
    thinking_budget_for_effort,
)
from runtime.platform.models.rescue_policy import (
    is_retryable_model_error,
    is_transient_rate_limit_error,
    is_zero_quota_error,
    note_model_zero_quota,
    parse_retry_after_seconds,
)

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
    """PHASE 6b · per-iteration model call + live anchor streaming.

    Moved verbatim from ``react_loop.py``. Returns ``NEXT_ITERATION``
    for the failover / transient-retry outer-loop continues,
    ``RETURN_NONE`` when the first iteration fails with no steps,
    ``BREAK`` for a terminal model error (``state.emit.terminated_reason`` is
    then ``"error"``), and ``CONTINUE`` on success (``state`` carries
    ``resp`` / ``raw_text`` / ``request_has_tool_evidence`` /
    ``iteration_soft_timed_out`` / ``maybe_emit_throughput`` for the
    later phases). ``_model_iteration_timeout_s`` is injected because
    tests patch it on ``react_loop``; ``_try_react_model_failover`` is
    injected because the closure bumps ``_model_failovers`` and reads
    ``_native_mode`` through react_loop nonlocals (and its
    ``next_custom_model_fallback`` lookup must stay patchable on
    react_loop).
    """
    # Injected callables under their original names.
    _model_iteration_timeout_s = model_iteration_timeout_s
    _try_react_model_failover = try_react_model_failover
    # Reference-typed aliases — mutations propagate to the main loop.
    intent = state.wiring.intent
    steps = state.convo.steps
    executed_beak_steps = state.convo.executed_beak_steps
    messages = state.convo.messages
    router = state.wiring.router
    stack = state.wiring.stack
    react_task_id = state.wiring.react_task_id
    thread_id = state.wiring.thread_id
    _pause = state.wiring.pause_controller
    # Turn-level cfg (assembled once, read-only here).
    temperature = state.model_call.temperature
    _max_tokens_per_iter = state.model_call.max_tokens_per_iter
    _wants_thinking = state.model_call.wants_thinking
    _reasoning_effort = state.model_call.reasoning_effort
    _native_evidence_update_tool_specs = state.model_call.native_evidence_update_tool_specs
    _native_public_update_tool_specs = state.model_call.native_public_update_tool_specs
    _budget_auto_pause_enabled = state.model_call.budget_auto_pause_enabled
    _budget_pause_threshold = state.model_call.budget_pause_threshold
    _budget_config = getattr(getattr(stack, "config", None), "budget", None)
    _user_context = getattr(intent, "user_context", None) or {}
    _cumulative_token_auto_pause_enabled = bool(
        _user_context.get("cumulative_token_auto_pause")
        or getattr(intent, "flags", {}).get("cumulative_token_auto_pause", False)
        or getattr(_budget_config, "cumulative_token_auto_pause", False)
    )
    _agent_id_for_pause = state.model_call.agent_id_for_pause
    _throughput_started_at = state.model_call.throughput_started_at
    _throughput_interval_s = state.model_call.throughput_interval_s
    _is_code_mode = state.mode.is_code_mode
    _browser_operation_mode = state.mode.browser_operation_mode
    _research_guard_active = _research_final_answer_guards_active(
        is_code_mode=_is_code_mode,
        goal=state.wiring.goal,
        steps=steps,
        tools_active=state.iteration.tools_active,
    )
    # Scalar mailbox — write-through: every write below syncs state immediately.
    effective_model = state.iteration.effective_model
    _native_mode = state.iteration.native_mode
    _evidence_convergence_active = state.iteration.evidence_convergence_active
    _force_convergence_next = state.iteration.force_convergence_next
    _terminal_convergence_active = state.iteration.terminal_convergence_active
    _throughput_chars = state.iteration.throughput_chars
    _final_stream_started = state.iteration.final_stream_started
    _streamed_final_chars = state.iteration.streamed_final_chars
    consecutive_llm_errors = state.iteration.consecutive_llm_errors
    _model_failovers = state.iteration.model_failovers
    _zero_action_rounds = state.iteration.zero_action_rounds
    resp = state.parse.resp = None
    state.parse.raw_text = _raw_text = ""
    _request_has_tool_evidence = state.parse.request_has_tool_evidence = False
    state.parse.iteration_soft_timed_out = _iteration_soft_timed_out = False
    try:
        try:
            _iteration_recovery_mode = _force_convergence_next
            _force_convergence_next = state.iteration.force_convergence_next = False
            _request_has_tool_evidence = state.parse.request_has_tool_evidence = bool(
                executed_beak_steps
                or any(
                    prior_step.action_results or (prior_step.action and prior_step.observation)
                    for prior_step in steps
                )
            )
            req = ModelRequest(
                model=effective_model,
                messages=list(messages),
                max_tokens=(
                    min(_max_tokens_per_iter, 4000)
                    if _iteration_recovery_mode
                    else _max_tokens_per_iter
                ),
                temperature=temperature,
                enable_thinking=_wants_thinking and not _iteration_recovery_mode,
                reasoning_effort=("low" if _iteration_recovery_mode else _reasoning_effort),
                thinking_budget=(
                    1024
                    if _iteration_recovery_mode
                    else thinking_budget_for_effort(
                        _reasoning_effort,
                        _max_tokens_per_iter,
                    )
                ),
                tools=(
                    (
                        _native_evidence_update_tool_specs
                        if _request_has_tool_evidence
                        else _native_public_update_tool_specs
                    )
                    if (
                        _native_mode
                        and _evidence_convergence_active is None
                        and not _iteration_recovery_mode
                        and not _terminal_convergence_active
                    )
                    else []
                ),
                # Action-deficit forcing. A model that answered the previous
                # round with prose only — no tool call — will usually do it
                # again: prompt-level reminders are advice, and the observed
                # failure mode is the model narrating "I'll check X next"
                # for several consecutive rounds while executing nothing
                # (trn_c2fbddce247b4164 / trn_2f015724ea194bfd: zero tool
                # calls each, terminated by the guard impasse). Constraining
                # the decode instead makes prose-only physically unavailable
                # for one round. Never applied while converging: the closing
                # round is *supposed* to be prose.
                require_tool_use=(
                    _native_mode
                    and _evidence_convergence_active is None
                    and not _iteration_recovery_mode
                    and not _terminal_convergence_active
                    and _zero_action_rounds > 0
                ),
            )
            with contextlib.suppress(Exception):
                record_request_context(thread_id, req.messages, req.tools, model=req.model)
            text_parts: list[str] = []
            thinking_parts: list[str] = []
            _saw_native_tool_use = False
            resp = state.parse.resp = None
            # Once we detect the ``Final Answer:`` anchor in the streaming
            # text we switch to live token streaming so short tasks see
            # first-byte latency closer to the LLM's TTFT instead of full
            # response time. Pre-anchor chunks must stay buffered because
            # they may contain Thought:/Action: prose that must not leak.
            _final_stream_started = state.iteration.final_stream_started = False
            _visible_stream_state = {"chars": 0}
            _streamed_final_chars = state.iteration.streamed_final_chars = 0
            _final_stream_guarded = False
            _final_anchor_action_checked = False
            state.emit.final_delta_emitted_this_iteration = False
            # Incremental Thought-streaming state: while the Final Answer
            # is still buffered, the Thought prose already decodes token
            # by token — surface it into the thinking block so tool-heavy
            # turns show signs of life long before the terminal answer.
            _thought_stream_cursor = 0
            _thought_stream_open = False
            state.parse.iteration_soft_timed_out = _iteration_soft_timed_out = False
            _base_iteration_timeout = _model_iteration_timeout_s(model_iteration_timeout_s_config)
            _has_tool_evidence = _request_has_tool_evidence
            _reasoning_watchdog_s = _reasoning_only_watchdog_s(
                has_tool_evidence=_has_tool_evidence,
                recovery=_iteration_recovery_mode,
            )
            _reasoning_started_at = time.monotonic()
            if _iteration_recovery_mode and _evidence_convergence_active is not None:
                _iteration_timeout = _stage_model_timeout_s(
                    _base_iteration_timeout, "evidence_synthesis"
                )
            elif _iteration_recovery_mode:
                _iteration_timeout = _stage_model_timeout_s(_base_iteration_timeout, "recovery")
            elif _has_tool_evidence:
                _iteration_timeout = _stage_model_timeout_s(_base_iteration_timeout, "post_tool")
            else:
                _iteration_timeout = _base_iteration_timeout

            def _maybe_emit_throughput(chars: int) -> dict[str, Any] | None:
                # The cadence cell lives on ``state`` (not a ``nonlocal``)
                # so PHASE 6c's calls through this closure update the same
                # value the next iteration syncs in.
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

            state.parse.maybe_emit_throughput = _maybe_emit_throughput

            def _visible_started(state: dict[str, Any] = _visible_stream_state) -> Any:
                return state["chars"]

            for evt in _iter_model_stream_with_deadline(
                router,
                req,
                _iteration_timeout,
                _visible_started,
                # Normal rounds: any streamed thinking token is liveness, so a
                # deep-reasoning model is never judged slow while it is still
                # emitting. Evidence-convergence rounds keep the strict
                # visible-text-only liveness so a tools-disabled provider that
                # streams reasoning forever while emitting phantom actions is
                # still bounded by the deadline.
                any_activity_counts=_evidence_convergence_active is None,
            ):
                if evt is _MODEL_STREAM_DEADLINE:
                    state.parse.iteration_soft_timed_out = _iteration_soft_timed_out = True
                    _logger.warning(
                        "react_loop iter %d model stream exceeded %.1fs before "
                        "a visible final answer; switching to convergence mode",
                        i + 1,
                        _iteration_timeout,
                    )
                    break
                # Check cancellation between SSE chunks so the
                # interrupt button can break us out of a slow /
                # hung upstream without waiting for the read timeout.
                # ``current_cancellation_token`` is a contextvar set
                # by the gateway's interrupt watcher when the user
                # clicks 停止.
                _ct_inner = None
                try:
                    from runtime.safety.approval.cancellation import (
                        current_cancellation_token,
                    )

                    _ct_inner = current_cancellation_token()
                except (ImportError, AttributeError, TypeError, UnboundLocalError):  # noqa: BLE001 — cancellation subsystem unavailable; mid-stream cancel check skipped
                    pass
                if _ct_inner is not None and _ct_inner.is_cancelled:
                    # A provider may have streamed answer-like prose before
                    # its terminal done/tool-call envelope. Cancellation is
                    # atomic: discard that pending lane and let PHASE 7 emit
                    # the explicit cancellation outcome.
                    state.emit.terminated_reason = "cancelled"
                    return _LoopControl.BREAK
                if evt.type == "tool_use":
                    _saw_native_tool_use = True
                    continue
                if evt.type == "text_delta":
                    text_parts.append(evt.delta)
                    # A native provider may stream polished-looking answer prose and
                    # only reveal its structured tool calls in the terminal ``done``
                    # event. Hold unanchored prose atomically whenever this
                    # request advertised native tools, but let an explicit
                    # ``Final Answer:`` anchor stream live if no tool call has fired.
                    if _native_mode and bool(req.tools):
                        _native_joined = "".join(text_parts)
                        if _saw_native_tool_use or not (
                            _final_stream_started or _FINAL_RE.search(_native_joined) is not None
                        ):
                            continue
                    joined = "".join(text_parts)
                    if _final_stream_started:
                        # Already past the anchor.  Re-evaluate the complete
                        # answer lane before releasing more text: providers can
                        # begin a ReAct Action several deltas after ordinary
                        # prose, and the marker itself may straddle chunks.
                        if evt.delta:
                            joined = "".join(text_parts)
                            answer_so_far = _stream_answer_lane(joined)
                            if (
                                _stream_has_protocol(answer_so_far)
                                or _looks_like_observation_echo(answer_so_far)
                                or (
                                    not _final_stream_guarded
                                    and _final_answer_needs_pre_emit_guard(
                                        answer_so_far,
                                        is_code_mode=_is_code_mode,
                                        browser_operation_mode=_browser_operation_mode,
                                        research_guard_active=_research_guard_active,
                                    )
                                )
                            ):
                                _final_stream_guarded = True
                                _final_stream_started = state.iteration.final_stream_started = False
                                continue
                            safe_end = _safe_stream_end(answer_so_far)
                            if safe_end > _streamed_final_chars:
                                delta_out = answer_so_far[_streamed_final_chars:safe_end]
                                _emit_assistant_chunk(
                                    stack,
                                    iteration=i + 1,
                                    delta=delta_out,
                                    task_id=react_task_id,
                                )
                                yield {
                                    "type": "text_delta",
                                    "delta": delta_out,
                                    "iteration": i + 1,
                                }
                                state.emit.final_delta_emitted_this_iteration = True
                                _streamed_final_chars = state.iteration.streamed_final_chars = (
                                    safe_end
                                )
                                _visible_stream_state["chars"] = safe_end
                                _throughput_chars = state.iteration.throughput_chars = (
                                    _throughput_chars + len(delta_out)
                                )
                                _tp = _maybe_emit_throughput(_throughput_chars)
                                if _tp is not None:
                                    yield _tp
                    else:
                        # Look for the Final Answer anchor in the joined
                        # buffer. Once it appears we can flush the
                        # post-anchor portion and switch to live mode for
                        # the rest of the stream — this is what makes
                        # short tasks feel responsive instead of
                        # blocking on full response decode.
                        joined = "".join(text_parts)
                        m = _FINAL_RE.search(joined)
                        if m and not _final_anchor_action_checked:
                            _final_anchor_action_checked = True
                            if _text_has_pending_tool_action(joined[: m.start()]):
                                # A Final Answer emitted beside an Action was
                                # written before that action's real result was
                                # available. Keep it private: PHASE 6d executes
                                # the action and deliberately discards this
                                # premature candidate before the next round.
                                _final_stream_guarded = True
                        # TTFT: while the answer is still anchored out,
                        # stream the Thought prose into the thinking
                        # block. Extraction spans only Thought→terminator
                        # inside the PRE-ANCHOR region (a "Thought:" quoted
                        # inside the answer body must not echo into the
                        # reasoning surface); skipped when the provider
                        # already streams native thinking (the two would
                        # duplicate in the reasoning surface).
                        if not thinking_parts:
                            _xml_final_at = joined.lower().find("<final_answer")
                            _thought_region_end = m.start() if m else len(joined)
                            if _xml_final_at != -1:
                                _thought_region_end = min(_thought_region_end, _xml_final_at)
                            (
                                _thought_delta,
                                _thought_stream_cursor,
                                _thought_stream_open,
                            ) = extract_streamable_thought(
                                joined[:_thought_region_end],
                                _thought_stream_cursor,
                                _thought_stream_open,
                            )
                            if _thought_delta:
                                _emit_assistant_chunk(
                                    stack,
                                    iteration=i + 1,
                                    delta=_thought_delta,
                                    task_id=react_task_id,
                                    kind="reasoning-delta",
                                )
                                yield {
                                    "type": "thinking_delta",
                                    "delta": _thought_delta,
                                    "iteration": i + 1,
                                }
                                _throughput_chars = state.iteration.throughput_chars = (
                                    _throughput_chars + len(_thought_delta)
                                )
                                _tp = _maybe_emit_throughput(_throughput_chars)
                                if _tp is not None:
                                    yield _tp
                        if m and m.group(1).strip():
                            answer_so_far = m.group(1)
                            # Don't pre-stream when the answer body
                            # contains tool-call leaders. The parser will
                            # later reclassify these as Actions and
                            # suppress them from the visible answer; if
                            # we leak them now the user sees raw XML/JSON
                            # before the real tool fires.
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
                                # Keep buffering; the post-loop emitter
                                # will decide what (if anything) is
                                # safe to surface. A leaked ReAct
                                # ``Action:`` block inside the Final Answer
                                # body is scrubbed by ``_parse_step`` before
                                # delivery, so never pre-stream the raw markup.
                                pass
                            elif answer_so_far:
                                if (
                                    _final_stream_guarded
                                    or _evidence_convergence_active is not None
                                    or (
                                        bool(req.tools)
                                        and not steps
                                        and (_native_mode or _is_code_mode)
                                    )
                                    or (
                                        _is_code_mode
                                        and bool(steps)
                                        and _code_turn_needs_verification_buffer(steps)
                                    )
                                    or _final_answer_needs_pre_emit_guard(
                                        answer_so_far,
                                        is_code_mode=_is_code_mode,
                                        browser_operation_mode=_browser_operation_mode,
                                        research_guard_active=_research_guard_active,
                                    )
                                ):
                                    _final_stream_guarded = True
                                    continue
                                safe_end = _safe_stream_end(answer_so_far)
                                if safe_end:
                                    delta_out = answer_so_far[:safe_end]
                                    _emit_assistant_chunk(
                                        stack,
                                        iteration=i + 1,
                                        delta=delta_out,
                                        task_id=react_task_id,
                                    )
                                    yield {
                                        "type": "text_delta",
                                        "delta": delta_out,
                                        "iteration": i + 1,
                                    }
                                    state.emit.final_delta_emitted_this_iteration = True
                                    _streamed_final_chars = state.iteration.streamed_final_chars = (
                                        safe_end
                                    )
                                    _throughput_chars = state.iteration.throughput_chars = (
                                        _throughput_chars + len(delta_out)
                                    )
                                    _tp = _maybe_emit_throughput(_throughput_chars)
                                    if _tp is not None:
                                        yield _tp
                                _final_stream_started = state.iteration.final_stream_started = True
                                _visible_stream_state["chars"] = _streamed_final_chars
                        elif (
                            not m
                            and bool(joined.strip())
                            and len(joined)
                            >= (1 if state.mode.no_tool_turn else _ZERO_ANCHOR_STREAM_GATE_CHARS)
                            and not (
                                state.mode.no_tool_turn
                                and any(
                                    leader.startswith(joined.lstrip().lower())
                                    for leader in (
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
                                )
                            )
                            and not _THOUGHT_RE.match(joined.lstrip())
                            and not _ACTION_RE.match(joined.lstrip())
                            and not _looks_like_observation_echo(joined)
                            and not _stream_has_protocol(joined)
                            and not joined.lstrip().startswith(
                                (
                                    "<tool_call>",
                                    "<tool_invocation",
                                    "<function=",
                                    "<seed:tool_call",
                                    "<final_answer",
                                )
                            )
                            and not _looks_like_special_tool_envelope(joined[:100])
                        ):
                            # Zero-anchor chat-style answer: model is
                            # writing plain markdown (no Thought/Action/
                            # Final Answer markers). Without this branch
                            # the salvage path at end of iteration emits
                            # all 700+ chars at once after a wasted
                            # second LLM round (zero-anchor needs 2
                            # consecutive rounds to bail). With it, the
                            # user sees text streaming the moment it's
                            # clear ReAct format isn't coming.
                            if (
                                _evidence_convergence_active is not None
                                or (
                                    bool(req.tools)
                                    and not steps
                                    and (_native_mode or _is_code_mode)
                                )
                                or (
                                    _is_code_mode
                                    and bool(steps)
                                    and _code_turn_needs_verification_buffer(steps)
                                )
                                or _final_answer_needs_pre_emit_guard(
                                    joined,
                                    is_code_mode=_is_code_mode,
                                    browser_operation_mode=_browser_operation_mode,
                                    research_guard_active=_research_guard_active,
                                )
                            ):
                                _final_stream_guarded = True
                                continue
                            # Emit only the NEWLY arrived portion so the
                            # frontend typewriter has real deltas to play —
                            # yielding the whole joined buffer here would
                            # dump the 24+ chars accumulated so far in one
                            # frame, defeating the streaming UX. The lane is
                            # the raw zero-anchor prose minus any
                            # ``Update:``/``Progress:`` checkpoints (PHASE 6d
                            # surfaces those as commentary, not answer text).
                            answer_so_far = _stream_answer_lane(joined)
                            safe_end = _safe_stream_end(answer_so_far)
                            if safe_end > _streamed_final_chars:
                                delta_out = answer_so_far[_streamed_final_chars:safe_end]
                                _emit_assistant_chunk(
                                    stack,
                                    iteration=i + 1,
                                    delta=delta_out,
                                    task_id=react_task_id,
                                )
                                yield {
                                    "type": "text_delta",
                                    "delta": delta_out,
                                    "iteration": i + 1,
                                }
                                state.emit.final_delta_emitted_this_iteration = True
                                _streamed_final_chars = state.iteration.streamed_final_chars = (
                                    safe_end
                                )
                                _throughput_chars = state.iteration.throughput_chars = (
                                    _throughput_chars + len(delta_out)
                                )
                                _tp = _maybe_emit_throughput(_throughput_chars)
                                if _tp is not None:
                                    yield _tp
                            _final_stream_started = state.iteration.final_stream_started = True
                            _visible_stream_state["chars"] = _streamed_final_chars
                elif evt.type == "thinking_delta":
                    if (
                        _reasoning_watchdog_s is not None
                        and time.monotonic() - _reasoning_started_at >= _reasoning_watchdog_s
                    ):
                        state.parse.iteration_soft_timed_out = _iteration_soft_timed_out = True
                        _logger.warning(
                            "react_loop iter %d stalled in private reasoning for %.1fs; "
                            "switching to convergence",
                            i + 1,
                            _reasoning_watchdog_s,
                        )
                        break
                    thinking_parts.append(evt.delta)
                    _emit_assistant_chunk(
                        stack,
                        iteration=i + 1,
                        delta=evt.delta or "",
                        task_id=react_task_id,
                        kind="reasoning-delta",
                    )
                    yield {
                        "type": "thinking_delta",
                        "delta": evt.delta,
                        "iteration": i + 1,
                    }
                    _throughput_chars = state.iteration.throughput_chars = _throughput_chars + len(
                        evt.delta or ""
                    )
                    _tp = _maybe_emit_throughput(_throughput_chars)
                    if _tp is not None:
                        yield _tp
                elif evt.type == "done":
                    # Release the held suffix only after the provider has
                    # completed the response and the whole candidate is known
                    # to be protocol-free.  If a late Action appeared, leave
                    # the suffix private; PHASE 6c will execute the parsed call
                    # and obtain a fresh, clean final answer on the next round.
                    if _final_stream_started and not _final_stream_guarded:
                        joined = "".join(text_parts)
                        answer_so_far = _stream_answer_lane(joined)
                        if (
                            _stream_has_protocol(answer_so_far)
                            or _looks_like_observation_echo(answer_so_far)
                            or _final_answer_needs_pre_emit_guard(
                                answer_so_far,
                                is_code_mode=_is_code_mode,
                                browser_operation_mode=_browser_operation_mode,
                                research_guard_active=_research_guard_active,
                            )
                        ):
                            _final_stream_guarded = True
                            _final_stream_started = state.iteration.final_stream_started = False
                        elif len(answer_so_far) > _streamed_final_chars:
                            delta_out = answer_so_far[_streamed_final_chars:]
                            _emit_assistant_chunk(
                                stack,
                                iteration=i + 1,
                                delta=delta_out,
                                task_id=react_task_id,
                            )
                            yield {
                                "type": "text_delta",
                                "delta": delta_out,
                                "iteration": i + 1,
                            }
                            state.emit.final_delta_emitted_this_iteration = True
                            _streamed_final_chars = state.iteration.streamed_final_chars = len(
                                answer_so_far
                            )
                            _visible_stream_state["chars"] = _streamed_final_chars
                            _throughput_chars = state.iteration.throughput_chars = (
                                _throughput_chars + len(delta_out)
                            )
                            _tp = _maybe_emit_throughput(_throughput_chars)
                            if _tp is not None:
                                yield _tp
                    resp = state.parse.resp = evt.final
            if resp is None:
                # The provider iterator may end immediately after arranging
                # cancellation, leaving no next event on which the in-loop
                # check can run. Re-check before synthesizing a response from
                # pending prose; an EOF without ``done`` is not permission to
                # publish a cancelled answer lane.
                try:
                    from runtime.safety.approval.cancellation import (
                        current_cancellation_token,
                    )

                    _ct_after_stream = current_cancellation_token()
                except (ImportError, AttributeError, TypeError, UnboundLocalError):  # noqa: BLE001
                    _ct_after_stream = None
                if _ct_after_stream is not None and _ct_after_stream.is_cancelled:
                    state.emit.terminated_reason = "cancelled"
                    return _LoopControl.BREAK
                if _native_mode and bool(req.tools):
                    # Native providers are allowed to stream answer-looking
                    # prose before revealing structured tool calls in the
                    # terminal envelope.  An EOF without ``done``, or a
                    # ``done`` event without its final response, is a
                    # protocol/transport failure, never evidence that the
                    # buffered prose is the final answer. Phrase this as an
                    # upstream EOF/reset so the existing model failover and
                    # transient-recovery policy can retry safely: no answer
                    # delta from this request has been exposed.
                    raise LLMResponseFormatError(
                        "terminal done event was missing or lacked its final response "
                        "(connection reset / protocol EOF)"
                    )
                from runtime.platform.models.llm import ModelResponse

                resp = state.parse.resp = ModelResponse(
                    text="".join(text_parts),
                    thinking="".join(thinking_parts),
                    model=effective_model,
                )
        except Exception as exc:
            _logger.warning(
                "react_loop iter %d LLM 调用失败 (%s): %s",
                i,
                type(exc).__name__,
                _safe_react_error_message(exc),
            )
            _error_text_was_exposed = bool(
                locals().get("_final_stream_started", False)
                or locals().get("_streamed_final_chars", 0)
            )
            if (
                not _error_text_was_exposed
                and _is_context_limit_error(exc)
                and consecutive_llm_errors < 2
            ):
                # Repeating the identical oversized request cannot recover.
                # Compact the in-memory conversation immediately, retain the
                # deterministic code continuation, and resume in this turn.
                _before_tokens = _estimate_messages_tokens(messages)
                _capacity_tokens = context_budget_tokens_for_model(effective_model)
                _target_tokens = max(
                    8_000,
                    min(int(_before_tokens * 0.60), int(_capacity_tokens * 0.30)),
                )
                _compacted = _compress_context(
                    messages,
                    max_tokens=_target_tokens,
                    router=router,
                    model=effective_model,
                    is_code_mode=_is_code_mode,
                )
                messages[:] = _compacted
                consecutive_llm_errors = state.iteration.consecutive_llm_errors = (
                    consecutive_llm_errors + 1
                )
                messages.append(
                    Message(
                        role="user",
                        content=(
                            "[SYSTEM CHECK - context recovery]\n"
                            "The provider rejected the previous request for context size. "
                            "The conversation has been compacted while preserving successful "
                            "tool results and workspace state. Continue from the next unfinished "
                            "action; do not repeat completed writes."
                        ),
                    )
                )
                yield {
                    "type": "commentary_delta",
                    "delta": "模型上下文已接近上限，已保留工作状态并压缩后继续。",
                    "progress_source": "runtime",
                    "iteration": i + 1,
                }
                yield {
                    "type": "react_retry",
                    "kind": "context_compaction",
                    "iteration": i + 1,
                    "attempt": consecutive_llm_errors,
                }
                return _LoopControl.NEXT_ITERATION
            _zero_quota_error = is_zero_quota_error(exc)
            if _zero_quota_error:
                note_model_zero_quota(str(effective_model or ""))
            _pinned_zero_quota_fail_fast = (
                _zero_quota_error
                and str(effective_model or "").startswith("echo-custom-model:v1:")
                and i == 0
                and not steps
            )
            if (
                not _error_text_was_exposed
                and is_transient_rate_limit_error(exc)
                and consecutive_llm_errors < 2
            ):
                _delay_s = parse_retry_after_seconds(
                    exc,
                    default_s=(5.0 if consecutive_llm_errors == 0 else 12.0),
                    max_s=15.0,
                )
                yield {
                    "type": "commentary_delta",
                    "delta": f"触发模型速率限制，等待 {_delay_s:.0f}s 后自动重试…",
                    "progress_source": "runtime",
                    "iteration": i + 1,
                }
                if not _wait_rate_limit_backoff(_delay_s):
                    state.emit.terminated_reason = "cancelled"
                    return _LoopControl.BREAK
                consecutive_llm_errors = state.iteration.consecutive_llm_errors = (
                    consecutive_llm_errors + 1
                )
                yield {
                    "type": "react_retry",
                    "kind": "rate_limit_backoff",
                    "iteration": i + 1,
                    "attempt": consecutive_llm_errors,
                }
                return _LoopControl.NEXT_ITERATION
            if (
                not _error_text_was_exposed
                and not _pinned_zero_quota_fail_fast
                and is_retryable_model_error(exc)
            ):
                _fallback_model = _try_react_model_failover(type(exc).__name__)
                # The injected wrapper bumped the counter through the
                # react_loop closure; refresh the local mirror.
                _model_failovers = state.iteration.model_failovers
                if _fallback_model:
                    messages.append(
                        Message(
                            role="user",
                            content=(
                                "[SYSTEM CHECK - model failover]\n"
                                "The previous provider failed before exposing an answer. "
                                "Every prior tool result and message remains authoritative. "
                                "Continue from the exact unfinished point without repeating "
                                "successful reads, writes, or verification."
                            ),
                        )
                    )
                    yield {
                        "type": "commentary_delta",
                        "delta": "当前模型响应异常，已保留上下文并切换备用模型继续。",
                        "progress_source": "runtime",
                        "iteration": i + 1,
                    }
                    yield {
                        "type": "react_retry",
                        "kind": "model_failover",
                        "model": _fallback_model,
                        "iteration": i + 1,
                        "attempt": _model_failovers,
                    }
                    # Keep tools enabled on model failover so the fallback model can
                    # genuinely resume multi-step work from the exact unfinished point.
                    _force_convergence_next = state.iteration.force_convergence_next = False
                    return _LoopControl.NEXT_ITERATION
            _auth_failure = _is_auth_failure_error(exc)
            if (
                not _error_text_was_exposed
                and not _auth_failure
                and not _zero_quota_error
                and consecutive_llm_errors < 2
                and (bool(steps) or is_retryable_model_error(exc))
            ):
                consecutive_llm_errors = state.iteration.consecutive_llm_errors = (
                    consecutive_llm_errors + 1
                )
                messages.append(
                    Message(
                        role="user",
                        content=(
                            "[SYSTEM CHECK - transient model-call recovery]\n"
                            "The previous model call failed before producing a "
                            f"user-visible answer ({type(exc).__name__}). Keep every "
                            "successful tool result already recorded, inspect current "
                            "workspace state when needed, and continue from the next "
                            "unfinished todo. Do not repeat successful writes or claim "
                            "the task is complete."
                        ),
                    )
                )
                yield {
                    "type": "react_retry",
                    "kind": "model_call",
                    "iteration": i + 1,
                    "attempt": consecutive_llm_errors,
                }
                return _LoopControl.NEXT_ITERATION
            if not steps:
                _err_msg = _safe_react_error_message(exc)
                _err_kind = (
                    "auth" if "current_actor" in _err_msg or "登录" in _err_msg else "router"
                )
                yield {
                    "type": "react_error",
                    "kind": _err_kind,
                    "message": _err_msg,
                    "iteration": i,
                    "task_id": str(react_task_id) if react_task_id else None,
                }
                _pause.unregister_active(str(react_task_id))
                return _LoopControl.RETURN_NONE
            state.emit.terminated_reason = "error"
            return _LoopControl.BREAK

        state.iteration.consecutive_llm_errors = 0
        state.parse.raw_text = _raw_text = "".join(text_parts)
        _record_model_stream_usage(
            resp=resp,
            stack=stack,
            react_task_id=react_task_id,
            iteration_idx=i,
            effective_model=effective_model,
            pause_controller=_pause,
            budget_pause_threshold=_budget_pause_threshold,
            budget_auto_pause_enabled=_budget_auto_pause_enabled,
            cumulative_token_auto_pause_enabled=_cumulative_token_auto_pause_enabled,
            thread_id=thread_id,
            agent_id_for_pause=_agent_id_for_pause,
        )
        return _LoopControl.CONTINUE
    finally:
        # Wave B: writes already land on state at their assignment sites, so
        # the old bulk push-back is reduced to the mirrors this body actually
        # keeps dual-written. The 6c handoff fields (resp / raw_text /
        # request_has_tool_evidence / iteration_soft_timed_out) are restated
        # from their mirrors so every exit path leaves state authoritative;
        # fields no phase reads back (last_public_update_key /
        # terminated_reason / final_delta_emitted_this_iteration) are not
        # pushed back here.
        state.iteration.force_convergence_next = _force_convergence_next
        state.iteration.throughput_chars = _throughput_chars
        state.iteration.final_stream_started = _final_stream_started
        state.iteration.streamed_final_chars = _streamed_final_chars
        state.iteration.consecutive_llm_errors = consecutive_llm_errors
        state.iteration.model_failovers = _model_failovers
        state.parse.resp = resp
        state.parse.request_has_tool_evidence = _request_has_tool_evidence
        state.parse.raw_text = _raw_text
        state.parse.iteration_soft_timed_out = _iteration_soft_timed_out
