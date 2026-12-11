"""PHASE 6c of the ReAct main loop: parse step / format-violation check.

Moved from ``react_loop.py`` (Wave 2). The phase runs as a generator
driven with ``yield from`` and returns a ``_LoopControl`` signal:
``CONTINUE`` to proceed to PHASE 6d, ``BREAK`` to leave the iteration
loop (``terminated_reason`` / ``final_answer`` already on the state),
``RETURN_NONE`` to abort the turn (trajectory persist + pause
unregister already performed). Scalar loop variables are pulled from
``_LoopState`` into same-named locals on entry and pushed back in a
``finally`` so the moved body stays verbatim; reference-typed state
(steps, executed_beak_steps, guard_impasse_state) mutates in place.

``try_react_model_failover`` and ``maybe_emit_throughput`` are injected
by the caller: the former is a react_loop-local closure that must keep
resolving ``next_custom_model_fallback`` through the react_loop module
global (tests patch it there).
"""

from __future__ import annotations

from collections.abc import Callable, Generator
from typing import Any

from runtime.core.cerebrum._react_phase_6c_helpers import (
    _handle_chat_style_answer_recovery,
    _handle_format_violation,
    _handle_iteration_soft_timeout,
    _maybe_emit_fallthrough_final,
    _parse_response_into_step,
)
from runtime.core.cerebrum.react_explicit_reads import (
    _recover_explicit_read_actions,
)
from runtime.core.cerebrum.react_loop_state import (
    _LoopControl,
    _LoopState,
)
from runtime.core.cerebrum.react_model_deadlines import (
    _finish_reason_is_length_limited,
)
from runtime.core.cerebrum.react_parsing import (
    _is_format_violation,
)


def _next_zero_action_rounds(
    current: int,
    *,
    step: Any,
    maybe_final: Any,
    final_answer_emitted: bool,
) -> int:
    """Consecutive count of rounds that neither acted nor concluded.

    Drives ``ModelRequest.require_tool_use`` on the following request. A round
    that emitted an action resets the count even if that action *failed*: the
    model is engaging with the tools rather than narrating around them, which
    is the behaviour the forcing exists to restore. Concluding the turn also
    resets, so a legitimate prose answer is never treated as a deficit.
    """
    if step is not None and (getattr(step, "action", "") or "").strip():
        return 0
    if maybe_final or final_answer_emitted:
        return 0
    return current + 1


def _zero_action_protocol_reminder(step: Any, consecutive_format_violations: int) -> str | None:
    """Corrective observation for an act-less, conclusion-less round.

    Two narration shapes need it:

    * the step published an ``Update:`` line but no ``Action:`` (Kimi K3
      style - stops after the progress line);
    * plain narration with neither anchor (GLM-5.3 style: "我来查一下…"
      prose that never mentions the protocol). The Update-only reminder
      misses this shape, and without any corrective observation the next
      round sees the model's own prose as the last word, repeats it, and
      the two-strike bail ends the turn with zero tool executions while
      the user was promised action.
    """
    if getattr(step, "action", ""):
        return None
    if getattr(step, "observation", None):
        return None
    if getattr(step, "public_update", None):
        return (
            "[protocol-reminder] Your previous turn published an Update but "
            "did not emit an Action tool call. The task is not complete. "
            'Emit exactly one Action: skill_name({"arg": "value"}) now '
            "to make progress - do not write another Update without an Action."
        )
    if consecutive_format_violations:
        return (
            "[protocol-reminder] Your previous reply narrated what you "
            "intend to do but executed nothing - narration is not action. "
            'Emit exactly one Action: skill_name({"arg": "value"}) now, '
            "or, if and only if the task is already complete, a "
            "Final Answer."
        )
    return None


def _phase_6c_parse_and_guard(
    state: _LoopState,
    *,
    i: int,
    try_react_model_failover: Callable[[str], str | None],
    maybe_emit_throughput: Callable[[int], dict[str, Any] | None],
) -> Generator[dict[str, Any], None, _LoopControl]:
    """Parse the model response into a step and run the guard machinery."""
    steps = state.convo.steps
    executor = state.wiring.executor
    effective_wp = state.wiring.effective_wp
    goal = state.wiring.goal
    read_only_turn = state.mode.read_only_turn

    # 6b writes the whole ``parse`` group in a ``finally``, so every exit path
    # leaves these authoritative on state. Reading them here instead of taking
    # them as kwargs removes a state → local → kwarg → local round trip.
    resp = state.parse.resp
    raw_text = state.parse.raw_text
    request_has_tool_evidence = state.parse.request_has_tool_evidence
    iteration_soft_timed_out = state.parse.iteration_soft_timed_out

    # Outputs consumed by 6d–6g; assigned unconditionally below so an exception
    # before the first real assignment leaves the expected clean state.
    state.parse.step = None
    state.parse.maybe_final = None
    state.parse.text = ""
    state.parse.length_limited = False
    state.parse.length_limit_should_continue = False
    try:
        step, maybe_final, text, resp_thinking, research_guard_active = _parse_response_into_step(
            state,
            i=i,
            resp=resp,
            raw_text=raw_text,
            request_has_tool_evidence=request_has_tool_evidence,
        )

        timeout_ctrl = yield from _handle_iteration_soft_timeout(
            state,
            i=i,
            step=step,
            maybe_final=maybe_final,
            iteration_soft_timed_out=iteration_soft_timed_out,
            try_react_model_failover=try_react_model_failover,
        )
        if timeout_ctrl is not None:
            return timeout_ctrl

        finish_reason = (getattr(resp, "finish_reason", "") or "").strip().lower()
        state.parse.length_limited = _finish_reason_is_length_limited(finish_reason)
        state.parse.length_limit_should_continue = False

        yield from _maybe_emit_fallthrough_final(
            state,
            i=i,
            step=step,
            maybe_final=maybe_final,
            research_guard_active=research_guard_active,
        )

        chat_ctrl = _handle_chat_style_answer_recovery(
            state,
            i=i,
            step=step,
            maybe_final=state.parse.maybe_final,
            text=text,
            research_guard_active=research_guard_active,
        )
        if chat_ctrl is not None:
            return chat_ctrl

        maybe_final = state.parse.maybe_final
        if maybe_final is None and not step.action and not step.observation:
            recovered_read_actions = _recover_explicit_read_actions(
                goal=goal,
                model_text=step.thought or text,
                workspace_path=(effective_wp if isinstance(effective_wp, str) else None),
                steps=steps,
                executor=executor,
                read_only=read_only_turn,
            )
            if recovered_read_actions:
                step.actions = recovered_read_actions
                step.action = "; ".join(recovered_read_actions)
                if not step.thought:
                    step.thought = text
                state.iteration.consecutive_format_violations = 0

        if _is_format_violation(step, state.parse.maybe_final):
            fmt_ctrl = yield from _handle_format_violation(
                state,
                i=i,
                step=step,
                maybe_final=state.parse.maybe_final,
                text=text,
                resp=resp,
                research_guard_active=research_guard_active,
            )
            if fmt_ctrl is not None:
                return fmt_ctrl
        else:
            state.iteration.consecutive_format_violations = 0

        # Inject a compact system nudge when the model emitted an Update without
        # an Action tool call or narrated intent without executing anything.
        if not step.action and not state.parse.maybe_final:
            reminder = _zero_action_protocol_reminder(
                step, state.iteration.consecutive_format_violations
            )
            if reminder:
                step.observation = reminder

        if resp_thinking and not step.thought:
            step.thought = resp_thinking

        state.iteration.throughput_chars = state.iteration.throughput_chars + len(text)
        tp = maybe_emit_throughput(state.iteration.throughput_chars)
        if tp is not None:
            yield tp
        return _LoopControl.CONTINUE
    finally:
        state.iteration.zero_action_rounds = _next_zero_action_rounds(
            state.iteration.zero_action_rounds,
            step=state.parse.step,
            maybe_final=state.parse.maybe_final,
            final_answer_emitted=state.emit.final_answer_emitted,
        )
