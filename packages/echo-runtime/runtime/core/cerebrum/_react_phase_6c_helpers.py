"""Private helper functions for ``react_phase_6c._phase_6c_parse_and_guard``."""

from __future__ import annotations

import logging
from collections.abc import Callable, Generator
from typing import Any

from runtime.core.cerebrum._react_model_stream_helpers import _stream_has_protocol
from runtime.core.cerebrum.react_auto_inspect import (
    _try_auto_project_inspection_salvage,
)
from runtime.core.cerebrum.react_auto_verify import (
    _try_auto_verification_salvage,
)
from runtime.core.cerebrum.react_convergence import (
    build_direct_answer_directive,
)
from runtime.core.cerebrum.react_execution import (
    _persist_react_trajectory,
)
from runtime.core.cerebrum.react_final_answer_guards import (
    _evaluate_final_answer_guards,
    _final_answer_needs_pre_emit_guard,
    _guard_impasse_final_answer,
    _guard_rejection_outcome,
    _guard_repair_feedback,
    _looks_like_observation_echo,
    _research_final_answer_guards_active,
    _step_has_pending_tool_action,
    _try_clean_downgrade,
    _unfinished_implementation_recovery_needed,
)
from runtime.core.cerebrum.react_loop_controls import _emit_assistant_chunk
from runtime.core.cerebrum.react_loop_state import (
    _LoopControl,
    _LoopState,
)
from runtime.core.cerebrum.react_model_deadlines import (
    _finish_reason_is_length_limited,
    _model_stall_handoff_answer,
    _stage_update_timeout_fallback,
)
from runtime.core.cerebrum.react_native import (
    step_from_tool_calls,
)
from runtime.core.cerebrum.react_parsing import (
    _ACTION_RE,
    _FINAL_RE,
    _looks_like_special_tool_envelope,
    _looks_like_unfinished_work,
    _parse_reasoning_action_fallback,
    _parse_step,
)
from runtime.core.cerebrum.react_types import (
    _native_tool_calls_missing_required_args,
)
from runtime.platform.models.rescue_policy import note_model_stall

_logger = logging.getLogger(__name__)


def _parse_response_into_step(
    state: _LoopState,
    *,
    i: int,
    resp: Any,
    raw_text: str,
    request_has_tool_evidence: bool,
) -> tuple[Any, str | None, str, str, bool]:
    """Parse native tool calls or ReAct text into a step and update ``state.parse``."""
    text = state.parse.text = (resp.text or raw_text or "").strip()
    resp_thinking = (getattr(resp, "thinking", "") or "").strip()
    if state.iteration.native_mode and resp is not None and getattr(resp, "tool_calls", None):
        # Native tool-use: read the action straight off the structured tool_calls
        # instead of regex-parsing it out of free text.
        step = state.parse.step = step_from_tool_calls(
            resp.tool_calls,
            text=resp.text or "",
            thinking=getattr(resp, "thinking", "") or "",
            iteration=i + 1,
            evidence_round=request_has_tool_evidence,
        )
        maybe_final = state.parse.maybe_final = None
        missing_native_args = _native_tool_calls_missing_required_args(resp.tool_calls)
        if missing_native_args:
            # Dual-write: the injected failover closure reads the main loop's
            # ``_native_mode`` local via a wrapper that re-syncs from state.
            state.iteration.native_mode = False
            step.action = ""
            step.actions = []
            step.action_results = []
            step.observation = (
                "[tool-call-protocol-error] The provider emitted native "
                "tool call(s) without required JSON arguments: "
                + ", ".join(missing_native_args)
                + ". Nothing was executed. Retry on the next round using "
                "exactly Action: skill_name({JSON arguments}); include every "
                "required path, command, code, query, or content field."
            )
    else:
        step, maybe_final = _parse_step(text, iteration=i + 1)
        state.parse.step = step
        state.parse.maybe_final = maybe_final
        if not text and resp_thinking:
            reasoning_step = _parse_reasoning_action_fallback(
                resp_thinking,
                iteration=i + 1,
            )
            if reasoning_step is not None:
                step = state.parse.step = reasoning_step
                maybe_final = state.parse.maybe_final = None

    research_guard_active = _research_final_answer_guards_active(
        is_code_mode=state.mode.is_code_mode,
        goal=state.wiring.goal,
        steps=state.convo.steps + [step],
        tools_active=state.iteration.tools_active,
    )
    if _looks_like_special_tool_envelope(text) and not step.actions and not step.action:
        step.observation = (
            "[tool-call-protocol-error] Provider emitted a tool-call envelope "
            "without an executable tool name and JSON arguments. No tool was "
            "executed. Retry now using Action: skill_name({JSON}); do not narrate "
            "the intended call or repeat the private <|tool_calls_*|> markers."
        )
        maybe_final = state.parse.maybe_final = None
    if (
        _looks_like_observation_echo(text)
        and not step.observation
        and not step.action
        and maybe_final is None
    ):
        step.observation = text
    return step, maybe_final, text, resp_thinking, research_guard_active


def _handle_iteration_soft_timeout(
    state: _LoopState,
    *,
    i: int,
    step: Any,
    maybe_final: str | None,
    iteration_soft_timed_out: bool,
    try_react_model_failover: Callable[[str], str | None],
) -> Generator[dict[str, Any], None, _LoopControl | None]:
    """Handle soft-timeout stall recovery or reset the stall counter on progress."""
    steps = state.convo.steps
    evidence_convergence_active = state.iteration.evidence_convergence_active
    if (
        iteration_soft_timed_out
        and maybe_final is None
        and (not step.action or evidence_convergence_active is not None)
    ):
        note_model_stall(str(state.iteration.effective_model or ""))
        recoveries = state.iteration.model_timeout_recoveries = (
            state.iteration.model_timeout_recoveries + 1
        )
        stall_break_threshold = max(2, min(6, state.iteration.iteration_limit // 5))
        if recoveries >= stall_break_threshold:
            if evidence_convergence_active is not None:
                state.emit.final_answer = _stage_update_timeout_fallback(steps)
                step.observation = (
                    "[model-iteration-timeout] evidence synthesis retry also timed out"
                )
            else:
                state.emit.final_answer = _model_stall_handoff_answer(steps)
                step.observation = "[model-iteration-timeout] convergence retry also timed out"
            steps.append(step)
            state.emit.terminated_reason = "model_stall"
            return _LoopControl.BREAK

        fallback_model = None
        if not state.iteration.final_stream_started:
            fallback_model = try_react_model_failover("model stream timeout")
        recovery_update = (
            "当前模型响应过慢，已保留现有结果并切换备用模型继续。"
            if fallback_model
            else (
                "这一轮响应超过了单轮时限；已保留前面的有效结果，"
                "下一轮会减少额外操作，直接收拢阶段结论、必要操作或最终答案。"
            )
        )
        yield {
            "type": "commentary_delta",
            "delta": recovery_update,
            "progress_source": "runtime",
            "public_status": True,
            "iteration": i + 1,
        }
        if fallback_model:
            yield {
                "type": "react_retry",
                "kind": "model_failover",
                "model": fallback_model,
                "iteration": i + 1,
                "attempt": state.iteration.model_failovers,
            }
        step.public_update = recovery_update
        timeout_recovery_observation = (
            "[model-iteration-timeout] The previous model stream kept producing "
            "private reasoning without a usable Action or Final Answer. Preserve "
            "all completed tool results. A backup model may now be active. "
            "On the next turn, do not deliberate at "
            "length: emit one concrete Update plus the next necessary Action, or "
            "emit the complete Final Answer directly."
        )
        if evidence_convergence_active is not None:
            recovery_directive = build_direct_answer_directive(
                goal=state.wiring.goal,
                decision=evidence_convergence_active,
                steps=steps,
            )
            if recovery_directive:
                timeout_recovery_observation += f"\n\n{recovery_directive}"
        step.observation = timeout_recovery_observation
        state.iteration.force_convergence_next = True
    elif step.action or maybe_final is not None:
        state.iteration.model_timeout_recoveries = 0
    return None


def _maybe_emit_fallthrough_final(
    state: _LoopState,
    *,
    i: int,
    step: Any,
    maybe_final: str | None,
    research_guard_active: bool,
) -> Generator[dict[str, Any], None, None]:
    """Emit non-streamed Final Answer text when no pre-emit guard applies."""
    if (
        maybe_final
        and not state.iteration.final_stream_started
        and not _step_has_pending_tool_action(step)
        and state.iteration.evidence_convergence_active is None
        and not _final_answer_needs_pre_emit_guard(
            maybe_final,
            is_code_mode=state.mode.is_code_mode,
            browser_operation_mode=state.mode.browser_operation_mode,
            research_guard_active=research_guard_active,
        )
    ):
        _emit_assistant_chunk(
            state.wiring.stack,
            iteration=i + 1,
            delta=maybe_final,
            task_id=state.wiring.react_task_id,
        )
        yield {
            "type": "text_delta",
            "delta": maybe_final,
            "iteration": i + 1,
        }
        state.emit.final_delta_emitted_this_iteration = True


def _evaluate_and_handle_guard_rejection(
    state: _LoopState,
    *,
    i: int,
    step: Any,
    candidate: str,
    impasse_context: str,
    clear_segments_on_hit: bool,
    research_guard_active: bool,
    set_emitted_false_on_downgrade: bool,
    reset_stream_started_on_repair: bool,
    reset_violations_on_repair: bool,
) -> tuple[_LoopControl | None, bool]:
    """Run final-answer guards and handle clean downgrade, salvage, impasse, or repair."""
    steps = state.convo.steps
    tools_active = state.iteration.tools_active
    browser_operation_mode = state.mode.browser_operation_mode
    is_code_mode = state.mode.is_code_mode
    guard_hit = _evaluate_final_answer_guards(
        steps=steps,
        step=step,
        final_answer=candidate,
        is_code_mode=is_code_mode,
        todo_protocol_required=state.mode.todo_protocol_required,
        todo_protocol_visible=state.mode.todo_protocol_visible,
        file_inspection_tools_visible=state.mode.file_inspection_tools_visible,
        tools_active=tools_active,
        goal=state.wiring.goal,
        browser_operation_mode=browser_operation_mode,
        grounded_source_paths=state.wiring.final_guard_grounded_source_paths,
        model=state.iteration.effective_model,
        prior_grounding_text=state.wiring.prior_grounding_text,
        categories=(
            None
            if (browser_operation_mode or is_code_mode)
            else frozenset({"security", "protocol", "research"})
        ),
    )
    if guard_hit is None:
        return None, False

    if clear_segments_on_hit and research_guard_active:
        state.convo.final_answer_segments.clear()

    downgrade = _try_clean_downgrade(candidate)
    if downgrade is not None:
        state.emit.final_answer = downgrade
        state.emit.terminated_reason = "final_answer_with_warning"
        if set_emitted_false_on_downgrade:
            state.emit.final_answer_emitted = False
        steps.append(step)
        return _LoopControl.BREAK, True

    guard_label, guard_message = guard_hit
    auto_inspect_step = _try_auto_project_inspection_salvage(
        guard_label,
        candidate,
        steps,
        iteration=i + 1,
        tools_active=tools_active,
    )
    if auto_inspect_step is not None:
        step.thought = auto_inspect_step.thought
        step.public_update = auto_inspect_step.public_update
        step.action = auto_inspect_step.action
        step.actions = auto_inspect_step.actions
        state.iteration.final_stream_started = False
        state.parse.maybe_final = None
        return _LoopControl.CONTINUE, True

    guard_outcome = _guard_rejection_outcome(
        state.wiring.guard_impasse_state,
        guard_label,
        steps,
    )
    if guard_outcome == "hard_stop":
        effective_wp = state.wiring.effective_wp
        auto_verify_step = _try_auto_verification_salvage(
            guard_label,
            steps,
            iteration=i + 1,
            cwd=effective_wp if isinstance(effective_wp, str) else None,
        )
        if auto_verify_step is not None:
            step.thought = auto_verify_step.thought
            step.public_update = auto_verify_step.public_update
            step.action = auto_verify_step.action
            step.actions = auto_verify_step.actions
            state.iteration.final_stream_started = False
            state.parse.maybe_final = None
            return _LoopControl.CONTINUE, True
        _logger.warning(
            "react_loop guard impasse (%s) · %s repeatedly rejected "
            "with no intervening tool execution — terminating",
            impasse_context,
            guard_label,
        )
        state.emit.final_answer = _guard_impasse_final_answer(
            guard_label,
            guard_message,
            steps,
        )
        state.emit.terminated_reason = "guard_impasse"
        steps.append(step)
        return _LoopControl.BREAK, True

    if reset_stream_started_on_repair:
        state.iteration.final_stream_started = False
    if reset_violations_on_repair:
        state.iteration.consecutive_format_violations = 0
    step.observation = (
        (((step.observation or "") + "\n\n") if step.observation else "")
        + f"[{guard_label}]\n"
        + _guard_repair_feedback(
            guard_label,
            guard_message,
            steps,
            candidate_was_published=(
                state.iteration.final_stream_started
                or state.emit.final_delta_emitted_this_iteration
            ),
        )
    )
    state.parse.maybe_final = None
    return None, True


def _handle_chat_style_answer_recovery(
    state: _LoopState,
    *,
    i: int,
    step: Any,
    maybe_final: str | None,
    text: str,
    research_guard_active: bool,
) -> _LoopControl | None:
    """Short-circuit plain streamed markdown replies when final-answer guards pass."""
    if not (
        state.iteration.final_stream_started
        and not state.parse.length_limited
        and not maybe_final
        and step.action.lower() in {"none", "n/a", ""}
        and not _looks_like_observation_echo(text)
        and not _FINAL_RE.search(text)
        and not _looks_like_unfinished_work(text)
    ):
        return None

    control, had_hit = _evaluate_and_handle_guard_rejection(
        state,
        i=i,
        step=step,
        candidate=text,
        impasse_context="chat-flush",
        clear_segments_on_hit=False,
        research_guard_active=research_guard_active,
        set_emitted_false_on_downgrade=False,
        reset_stream_started_on_repair=True,
        reset_violations_on_repair=False,
    )
    if control is not None:
        return control
    if not had_hit:
        state.emit.final_answer = text
        state.emit.terminated_reason = "final_answer"
        state.emit.final_answer_emitted = True
        state.convo.steps.append(step)
        return _LoopControl.BREAK
    return None


def _handle_length_truncated_violation(
    state: _LoopState,
    *,
    i: int,
    maybe_final: str | None,
    text: str,
    research_guard_active: bool,
) -> Generator[dict[str, Any], None, None]:
    """Buffer or stream prose from a length-truncated zero-anchor response."""
    truncated_has_protocol = bool(
        text
        and (
            _stream_has_protocol(text)
            or _ACTION_RE.search(text)
            or _looks_like_special_tool_envelope(text)
            or "Action:" in text
            or "Update:" in text
            or "<tool_call" in text
            or "<function=" in text
        )
    )
    if (
        text
        and not maybe_final
        and not state.iteration.final_stream_started
        and not truncated_has_protocol
    ):
        if research_guard_active:
            state.convo.final_answer_segments.append(text)
        else:
            _emit_assistant_chunk(
                state.wiring.stack,
                iteration=i + 1,
                delta=text,
                task_id=state.wiring.react_task_id,
            )
            yield {
                "type": "text_delta",
                "delta": text,
                "iteration": i + 1,
            }
    state.iteration.consecutive_format_violations = 0


def _handle_format_violation(
    state: _LoopState,
    *,
    i: int,
    step: Any,
    maybe_final: str | None,
    text: str,
    resp: Any,
    research_guard_active: bool,
) -> Generator[dict[str, Any], None, _LoopControl | None]:
    """Handle truncated, unfinished-work, or plain-answer zero-anchor rounds."""
    steps = state.convo.steps
    if _finish_reason_is_length_limited(getattr(resp, "finish_reason", "")):
        yield from _handle_length_truncated_violation(
            state,
            i=i,
            maybe_final=maybe_final,
            text=text,
            research_guard_active=research_guard_active,
        )
        return None

    if _unfinished_implementation_recovery_needed(
        text,
        state.wiring.goal,
        is_code_mode=state.mode.is_code_mode,
    ):
        state.iteration.consecutive_format_violations = 0
        state.iteration.final_stream_started = False
        step.observation = (
            "[unfinished-work-recovery] Your previous prose explicitly says work remains. "
            "Do not restate the diagnosis. Execute the next necessary tool call now using "
            "Action: skill_name({JSON}); after focused verification passes, emit Final Answer."
        )
        state.iteration.force_convergence_next = True
        yield {
            "type": "commentary_delta",
            "delta": "检测到尚未完成的实现诊断；已保留结论，下一轮直接执行修复。",
            "progress_source": "runtime",
            "iteration": i + 1,
        }
        return None

    consecutive_format_violations = state.iteration.consecutive_format_violations + 1
    state.iteration.consecutive_format_violations = consecutive_format_violations
    plain_answer_can_finish = bool(
        text
        and not maybe_final
        and (
            state.mode.no_tool_turn
            or i > 0
            or state.convo.executed_beak_steps
            or any(
                prior_step.action_results or (prior_step.action and prior_step.observation)
                for prior_step in steps
            )
        )
    )
    _logger.warning(
        "react_loop iter %d · LLM produced zero ReAct anchors (consec=%d/%d) · raw head=%r",
        i + 1,
        consecutive_format_violations,
        state.wiring.format_violation_bail_at,
        text[:200],
    )
    if (
        consecutive_format_violations < state.wiring.format_violation_bail_at
        and not plain_answer_can_finish
    ):
        return None

    plain_guard_candidate = text
    had_hit = False
    if text and not maybe_final:
        if research_guard_active and state.convo.final_answer_segments:
            plain_guard_candidate = "".join(state.convo.final_answer_segments + [text])
        control, had_hit = _evaluate_and_handle_guard_rejection(
            state,
            i=i,
            step=step,
            candidate=plain_guard_candidate,
            impasse_context="plain-answer recovery",
            clear_segments_on_hit=True,
            research_guard_active=research_guard_active,
            set_emitted_false_on_downgrade=True,
            reset_stream_started_on_repair=False,
            reset_violations_on_repair=True,
        )
        if control is not None:
            return control

    if had_hit:
        state.iteration.consecutive_format_violations = 0
        state.parse.maybe_final = None
        return None

    if text and not maybe_final:
        if not state.iteration.final_stream_started:
            _emit_assistant_chunk(
                state.wiring.stack,
                iteration=i + 1,
                delta=plain_guard_candidate,
                task_id=state.wiring.react_task_id,
            )
            yield {
                "type": "text_delta",
                "delta": plain_guard_candidate,
                "iteration": i + 1,
            }
        state.emit.final_answer = plain_guard_candidate
        if research_guard_active:
            state.convo.final_answer_segments.clear()
        state.emit.final_answer_emitted = True
        state.emit.terminated_reason = "final_answer"
        steps.append(step)
        return _LoopControl.BREAK

    _persist_react_trajectory(
        state.wiring.stack,
        react_task_id=state.wiring.react_task_id,
        beak_steps=state.convo.executed_beak_steps,
        success=False,
        disposition="failed",
    )
    state.wiring.pause_controller.unregister_active(str(state.wiring.react_task_id))
    return _LoopControl.RETURN_NONE
