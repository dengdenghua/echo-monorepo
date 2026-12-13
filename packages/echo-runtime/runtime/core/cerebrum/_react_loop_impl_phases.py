"""Extracted orchestration phases for ``react_loop_impl._stream_react_loop_impl``.

Breaks prompt/start assembly, turn state initialization, per-iteration phase
dispatch (6a-6g), and terminal finalization out of ``react_loop_impl.py`` so
every function stays well below the 200-line ceiling while preserving exact
generator yield ordering, ``_LoopState`` mutations, and monkeypatch hooks on
``react_loop_impl``.
"""

from __future__ import annotations

import logging
import re
import time
from collections.abc import Callable, Generator
from dataclasses import dataclass, field
from typing import Any

from runtime.core.cerebrum.react_action_outcomes import (
    _action_batch_fingerprint,
    _deduplicate_actions,
    _observation_is_noop,
    _per_action_outcomes,
    _retry_safe_affinity,
    _tool_call_succeeded,
)
from runtime.core.cerebrum.react_checkpointing import _auto_checkpoint_and_evaluate_step
from runtime.core.cerebrum.react_execution import (
    _build_research_progress_summary,
    _phase_6d_dispatch_and_observe,
    _phase_6g_housekeeping,
)
from runtime.core.cerebrum.react_final_answer_guards import _phase_6e_guards_and_step_emit
from runtime.core.cerebrum.react_in_flight_nudges import (
    _apply_in_flight_nudges,
    _should_terminal_environment_convergence,
)
from runtime.core.cerebrum.react_loop_controls import _cancel_pause_guard
from runtime.core.cerebrum.react_loop_state import _LoopControl, _LoopState
from runtime.core.cerebrum.react_model_stream import _phase_6b_model_stream
from runtime.core.cerebrum.react_parallel_dispatch import _WRITE_TOOLS, _dispatch_parallel_actions
from runtime.core.cerebrum.react_phase_6c import _phase_6c_parse_and_guard
from runtime.core.cerebrum.react_prompt_assembly import (
    _assemble_prompt_and_messages,
    _emit_turn_start_events,
)
from runtime.core.cerebrum.react_public_updates import _stream_public_evidence_narrative
from runtime.core.cerebrum.react_quiet_evidence import (
    _quiet_evidence_checkpoint_due,
    _result_checkpoint_is_meaningful,
    _should_accumulate_quiet_evidence,
)
from runtime.core.cerebrum.react_resume import _resume_or_register_turn
from runtime.core.cerebrum.react_terminal import _finalize_react_turn
from runtime.core.cerebrum.react_types import ReActResult, ReActStep
from runtime.platform.models import Step
from runtime.safety.guards.repeat_tool_reminder import build_repeat_tool_reminder

_logger = logging.getLogger("runtime.core.cerebrum.react_loop_impl")


@dataclass
class _TurnRuntime:
    """Per-turn coordinator state held alongside ``_LoopState``."""

    state: _LoopState
    max_iterations: int
    resume_from_iter: int
    progress_summary: str
    attempted_models: set[str]
    resolved_model: str
    wants_thinking: bool
    max_tokens_per_iter: int
    model_iteration_timeout_s_config: float | None
    convergence_max_tokens: int
    is_research_mode: bool
    is_swarm_mode: bool
    steering_drain: Callable[[], list[str]] | None
    step_evaluator: Callable[[dict[str, Any]], Any] | None
    on_auto_parallel_batch: Callable[[str], None] | None = None
    known_background_tasks: dict[str, dict[str, Any]] = field(default_factory=dict)
    context_pressure_signaled: bool = False
    env_degradation_signaled: bool = False


def _run_prompt_and_start_phases(
    *,
    boot: Any,
    stack: Any,
    intent: Any,
    agent: Any,
    approval_provider: Any,
    resume_task_id: Any,
    planning_mode: bool,
    max_iterations: int,
    max_tokens_budget: int,
    max_usd_budget: float,
    thread_id: str,
    on_auto_parallel_batch: Callable[[str], None] | None,
) -> Generator[dict[str, Any], None, tuple[Any, Any, bool, list[Any], list[Any]]]:
    """Run PHASE 3-4.7: prompt assembly, native catalog refresh, start events, visibility."""
    visibility_token = None
    reset_active_trace: Callable[[Any], None] | None = None
    try:
        from runtime.core.cerebrum._visibility_trace import (
            active_trace,
            new_trace,
            set_active_trace,
        )
        from runtime.core.cerebrum._visibility_trace import (
            reset_active_trace as _reset_active_trace,
        )

        reset_active_trace = _reset_active_trace
        if active_trace() is None:
            visibility_token = set_active_trace(new_trace())
    except ImportError:  # pragma: no cover — module is always present
        _logger.debug("Visibility trace setup unavailable")

    try:
        assembly = _assemble_prompt_and_messages(
            intent=intent,
            agent=agent,
            stack=stack,
            executor=boot.executor,
            approval_provider=approval_provider,
            resume_task_id=resume_task_id,
            planning_mode=planning_mode,
            tools_active=boot.tools_active,
            native_mode=boot.native_mode,
            no_tool_turn=boot.no_tool_turn,
            strict_explicit_reads=boot.strict_explicit_reads,
            camouflage_suffix=boot.camouflage_suffix,
            max_iterations=max_iterations,
            max_tokens_budget=max_tokens_budget,
            max_usd_budget=max_usd_budget,
        )
        effective_goal = assembly.effective_goal or intent.normalized_goal
        if effective_goal != intent.normalized_goal:
            intent = intent.model_copy(update={"normalized_goal": effective_goal})

        from runtime.core.cerebrum.react_native import (
            build_loop_tool_spec_views,
            native_tool_use_active,
        )

        native_views = build_loop_tool_spec_views(
            boot.executor,
            enabled=bool(boot.tools_active)
            and native_tool_use_active(boot.router, boot.effective_model),
            agent=agent,
            goal=effective_goal,
            user_context=intent.user_context,
            strict_explicit_reads=boot.strict_explicit_reads,
            observed_read_sequence=bool(
                boot.strict_explicit_reads and boot.ordered_result_handoffs
            ),
        )
        yield from _emit_turn_start_events(
            react_task_id=boot.react_task_id,
            thread_id=thread_id,
            max_iterations=assembly.max_iterations,
            grounding_sources=assembly.grounding_sources,
            tools_active=boot.tools_active,
            planning_mode=planning_mode,
            intent=intent,
            executor=boot.executor,
            stack=stack,
            messages=assembly.messages,
            on_auto_parallel_batch=on_auto_parallel_batch,
        )

        visibility_trace = None
        try:
            from runtime.core.cerebrum._visibility_trace import active_trace

            visibility_trace = active_trace()
        except ImportError:  # pragma: no cover — module is always present
            _logger.debug("Visibility trace unavailable at prompt assembly")
        if visibility_trace is not None and not visibility_trace.empty():
            yield {
                "type": "visibility",
                "summary": "本轮能力路由 / 委派 / 技能目录决策",
                "steps": visibility_trace.export(),
            }
        return (
            assembly,
            intent,
            native_views.enabled,
            native_views.public_update,
            native_views.evidence_update,
        )
    finally:
        if visibility_token is not None and reset_active_trace is not None:
            reset_active_trace(visibility_token)


def _append_pending_live_steering(
    state: _LoopState,
    steering_drain: Callable[[], list[str]] | None,
) -> int:
    """Drain queued priority user follow-ups and reset repeat-call tracking."""
    if steering_drain is None:
        return 0
    try:
        pending = steering_drain()
    except Exception:  # noqa: BLE001 — live steering must not break the turn
        _logger.warning("live steering poll failed", exc_info=True)
        return 0
    from runtime.core.cerebrum.live_steering import append_live_steering_messages

    count = append_live_steering_messages(state.convo.messages, pending)
    if count:
        _logger.info(
            "react_loop accepted %d priority user follow-up(s) at a safe boundary",
            count,
        )
        repeat_guard = state.guard_tools.repeat_guard
        if repeat_guard is not None:
            try:
                repeat_guard.reset(agent_key=state.wiring.thread_id or "default")
            except Exception:  # noqa: BLE001 — advisory; never break the turn
                _logger.debug("repeat-tool guard reset skipped", exc_info=True)
    return count


def _resolve_model_thinking_budget(router: Any, model_name: str) -> tuple[str, bool, int]:
    """Resolve subrouter default model, thinking preference, and per-iter max_tokens."""
    from runtime.platform.models.llm import model_supports_thinking

    resolved_model = model_name
    if hasattr(router, "_resolve"):
        try:
            sub = router._resolve(model_name)
            if sub is not router:
                resolved_model = getattr(sub, "default_model", None) or model_name
        except (AttributeError, TypeError):  # noqa: BLE001 — optional router introspection
            pass
    wants_thinking = model_supports_thinking(resolved_model)
    max_tokens_per_iter = 8192 if wants_thinking else 8000
    return resolved_model, wants_thinking, max_tokens_per_iter


def _try_react_model_failover(
    rt: _TurnRuntime,
    reason: str,
    *,
    fallback_fn: Callable[..., str | None],
) -> str | None:
    """Attempt a once-per-turn failover to a custom fallback model."""
    state = rt.state
    if state.iteration.model_failovers >= 1:
        return None
    effective_model = state.iteration.effective_model
    next_model = fallback_fn(
        effective_model,
        rt.attempted_models,
        require_tool_use=state.iteration.native_mode,
    )
    if not next_model:
        return None
    previous_model = effective_model
    state.iteration.effective_model = next_model
    rt.resolved_model, rt.wants_thinking, rt.max_tokens_per_iter = _resolve_model_thinking_budget(
        state.wiring.router, next_model
    )
    rt.attempted_models.add(next_model)
    state.iteration.model_failovers += 1
    _logger.warning(
        "react_loop switching model %s -> %s after %s",
        previous_model,
        next_model,
        reason,
    )
    return next_model


def _build_initial_loop_state(
    *,
    boot: Any,
    assembly: Any,
    rboot: Any,
    intent: Any,
    agent: Any,
    stack: Any,
    thread_id: str,
    approval_provider: Any,
    output_chunk_sink: Any,
    temperature: float,
    planning_mode: bool,
    enable_tools: bool,
    native_mode: bool,
    native_public_update_tool_specs: list[Any],
    native_evidence_update_tool_specs: list[Any],
    max_tokens_per_iter: int,
    wants_thinking: bool,
    last_public_update_key: str,
    throughput_started_at: float,
) -> _LoopState:
    """Assemble the initial ``_LoopState`` from bootstrap, prompt, and resume snapshots."""
    steps: list[ReActStep] = rboot.steps
    executed_beak_steps: list[Step] = []
    final_answer_segments: list[str] = []
    repeat_guard = build_repeat_tool_reminder(getattr(intent, "user_context", None) or None)
    effective_goal = assembly.effective_goal or intent.normalized_goal
    terminal_convergence_active = _should_terminal_environment_convergence(
        steps,
        is_code_mode=assembly.is_code_mode,
    )
    return _LoopState(
        repeat_guard=repeat_guard,
        stack=stack,
        goal=effective_goal,
        executor=boot.executor,
        react_task_id=rboot.react_task_id,
        pause_controller=rboot.pause_controller,
        effective_wp=assembly.effective_wp,
        format_violation_bail_at=2,
        final_guard_grounded_source_paths=assembly.final_guard_grounded_source_paths,
        guard_impasse_state=assembly.guard_impasse_state,
        prior_grounding_text=assembly.prior_grounding_text,
        intent=intent,
        agent=agent,
        thread_id=thread_id,
        approval_provider=approval_provider,
        output_chunk_sink=output_chunk_sink,
        router=boot.router,
        metadata=assembly.metadata,
        is_goal_mode=assembly.is_goal_mode,
        observed_read_sequence=assembly.observed_read_sequence,
        ordered_result_handoffs=boot.ordered_result_handoffs,
        realtime_public_orientation=assembly.realtime_public_orientation_requested,
        realtime_public_narrative=bool(intent.user_context.get("realtime_public_narrative")),
        is_code_mode=assembly.is_code_mode,
        browser_operation_mode=assembly.browser_operation_mode,
        todo_protocol_required=assembly.todo_protocol_required,
        todo_protocol_visible=assembly.todo_protocol_visible,
        file_inspection_tools_visible=assembly.file_inspection_tools_visible,
        read_only_turn=assembly.read_only_turn,
        no_tool_turn=boot.no_tool_turn,
        steps=steps,
        executed_beak_steps=executed_beak_steps,
        messages=rboot.messages,
        working_set=rboot.working_set,
        effective_model=boot.effective_model,
        final_answer_segments=final_answer_segments,
        planning_mode=planning_mode,
        enable_tools=enable_tools,
        tools_active=boot.tools_active,
        current_phase=rboot.current_phase,
        consecutive_same_failed_actions=0,
        last_failed_action_fingerprint="",
        terminal_convergence_active=terminal_convergence_active,
        green_verification_convergence_active=False,
        green_convergence_todo_used=False,
        result_handoff_ready=False,
        last_public_update_key=last_public_update_key,
        saw_successful_code_write=False,
        clean_verification_rounds_after_write=0,
        quiet_evidence_steps=[],
        native_mode=native_mode,
        throughput_chars=0,
        temperature=temperature,
        max_tokens_per_iter=max_tokens_per_iter,
        wants_thinking=wants_thinking,
        reasoning_effort=boot.reasoning_effort,
        native_evidence_update_tool_specs=native_evidence_update_tool_specs,
        native_public_update_tool_specs=native_public_update_tool_specs,
        budget_auto_pause_enabled=assembly.budget_auto_pause_enabled,
        budget_pause_threshold=assembly.budget_pause_threshold,
        agent_id_for_pause=rboot.agent_id_for_pause,
        throughput_started_at=throughput_started_at,
        throughput_interval_s=0.5,
        throughput_last_emit=throughput_started_at,
        consecutive_llm_errors=0,
        iteration_base_limit=rboot.max_iterations,
        iteration_limit=rboot.max_iterations,
        terminated_reason=rboot.terminated_reason,
        final_answer=rboot.final_answer,
        final_answer_emitted=False,
    )


def _init_turn_runtime(
    *,
    boot: Any,
    assembly: Any,
    intent: Any,
    agent: Any,
    stack: Any,
    thread_id: str,
    resume_task_id: Any,
    approval_provider: Any,
    output_chunk_sink: Any,
    step_evaluator: Callable[[dict[str, Any]], Any] | None,
    steering_drain: Callable[[], list[str]] | None,
    on_auto_parallel_batch: Callable[[str], None] | None,
    temperature: float,
    planning_mode: bool,
    enable_tools: bool,
    native_mode: bool,
    native_public_update_tool_specs: list[Any],
    native_evidence_update_tool_specs: list[Any],
    model_iteration_timeout_s_config: float | None,
    convergence_max_tokens: int,
) -> Generator[dict[str, Any], None, _TurnRuntime]:
    """Run PHASE 5 resume/register, optional public orientation, and build ``_TurnRuntime``."""
    from runtime.core.cerebrum.pause_control import turn_wall_time_cap_s

    wall_time_cap = turn_wall_time_cap_s(
        goal_mode=assembly.is_goal_mode,
        research_mode=assembly.is_research_mode,
        swarm_mode=assembly.is_swarm_mode,
    )
    rboot = _resume_or_register_turn(
        stack,
        intent,
        agent,
        resume_task_id=resume_task_id,
        react_task_id=boot.react_task_id,
        thread_id=thread_id,
        max_iterations=assembly.max_iterations,
        active_max_tokens_budget=assembly.active_max_tokens_budget,
        active_max_usd_budget=assembly.active_max_usd_budget,
        max_wall_time_seconds=wall_time_cap,
        messages=assembly.messages,
    )
    throughput_started_at = time.monotonic()
    if rboot.resume_event is not None:
        yield rboot.resume_event

    resolved_model, wants_thinking, max_tokens_per_iter = _resolve_model_thinking_budget(
        boot.router, boot.effective_model
    )
    last_public_update_key = ""
    if (
        bool((intent.user_context or {}).get("realtime_public_preface"))
        and assembly.realtime_public_orientation_requested
        and boot.tools_active
        and not boot.no_tool_turn
        and rboot.resume_from_iter == 0
        and not rboot.steps
    ):
        try:
            initial_public_update = yield from _stream_public_evidence_narrative(
                boot.router,
                model=boot.effective_model,
                goal=intent.normalized_goal,
                step=ReActStep(iteration=0),
                convergence=None,
                iteration=0,
                previous_key=last_public_update_key,
                pending_action=True,
            )
        except Exception as exc:  # noqa: BLE001 — optional first-public-beat repair
            _logger.warning("initial public orientation failed: %s", exc)
            initial_public_update = ""
        if initial_public_update:
            last_public_update_key = re.sub(r"\s+", " ", initial_public_update).strip().casefold()

    state = _build_initial_loop_state(
        boot=boot,
        assembly=assembly,
        rboot=rboot,
        intent=intent,
        agent=agent,
        stack=stack,
        thread_id=thread_id,
        approval_provider=approval_provider,
        output_chunk_sink=output_chunk_sink,
        temperature=temperature,
        planning_mode=planning_mode,
        enable_tools=enable_tools,
        native_mode=native_mode,
        native_public_update_tool_specs=native_public_update_tool_specs,
        native_evidence_update_tool_specs=native_evidence_update_tool_specs,
        max_tokens_per_iter=max_tokens_per_iter,
        wants_thinking=wants_thinking,
        last_public_update_key=last_public_update_key,
        throughput_started_at=throughput_started_at,
    )
    return _TurnRuntime(
        state=state,
        max_iterations=rboot.max_iterations,
        resume_from_iter=rboot.resume_from_iter,
        progress_summary=rboot.progress_summary,
        attempted_models={boot.effective_model},
        resolved_model=resolved_model,
        wants_thinking=wants_thinking,
        max_tokens_per_iter=max_tokens_per_iter,
        model_iteration_timeout_s_config=model_iteration_timeout_s_config,
        convergence_max_tokens=convergence_max_tokens,
        is_research_mode=assembly.is_research_mode,
        is_swarm_mode=assembly.is_swarm_mode,
        steering_drain=steering_drain,
        step_evaluator=step_evaluator,
        on_auto_parallel_batch=on_auto_parallel_batch,
    )


def _run_iteration_6a_and_6b(
    rt: _TurnRuntime,
    *,
    i: int,
    model_iteration_timeout_s: Callable[[float | None], float],
    fallback_fn: Callable[..., str | None],
) -> Generator[dict[str, Any], None, _LoopControl]:
    """Run PHASE 6a cancel/pause guard, spin escalation switch, and PHASE 6b model stream."""
    state = rt.state
    guard_terminated_reason = yield from _cancel_pause_guard(
        iteration=i,
        react_task_id=state.wiring.react_task_id,
        max_iterations=rt.max_iterations,
        stack=state.wiring.stack,
        messages=state.convo.messages,
        steps=state.convo.steps,
        working_set=state.convo.working_set,
        progress_summary=rt.progress_summary,
        current_phase=state.iteration.current_phase,
        pause_controller=state.wiring.pause_controller,
        append_pending_live_steering=lambda: _append_pending_live_steering(
            state, rt.steering_drain
        ),
    )
    if guard_terminated_reason is not None:
        state.emit.terminated_reason = guard_terminated_reason
        return _LoopControl.BREAK

    if state.iteration.spin_model_switch_requested:
        state.iteration.spin_model_switch_requested = False
        fallback_model = _try_react_model_failover(rt, "model_spinning", fallback_fn=fallback_fn)
        if fallback_model is not None:
            _logger.warning(
                "react_loop spin-escalation model switch → %s before iter %d (task %s)",
                fallback_model,
                i,
                state.wiring.react_task_id,
            )

    return (
        yield from _phase_6b_model_stream(
            state,
            i=i,
            model_iteration_timeout_s=model_iteration_timeout_s,
            model_iteration_timeout_s_config=rt.model_iteration_timeout_s_config,
            try_react_model_failover=lambda reason: _try_react_model_failover(
                rt, reason, fallback_fn=fallback_fn
            ),
        )
    )


def _run_iteration_6c_and_6d(
    rt: _TurnRuntime,
    *,
    i: int,
    fallback_fn: Callable[..., str | None],
) -> Generator[dict[str, Any], None, _LoopControl]:
    """Run PHASE 6c parse/guard and PHASE 6d tool dispatch + observation."""
    state = rt.state
    ctrl = yield from _phase_6c_parse_and_guard(
        state,
        i=i,
        try_react_model_failover=lambda reason: _try_react_model_failover(
            rt, reason, fallback_fn=fallback_fn
        ),
        maybe_emit_throughput=state.parse.maybe_emit_throughput,
    )
    if ctrl in (_LoopControl.RETURN_NONE, _LoopControl.BREAK):
        return ctrl
    assert state.parse.step is not None, "phase 6c must produce a ReAct step before execution"

    ctrl = yield from _phase_6d_dispatch_and_observe(
        state,
        i=i,
        dispatch_parallel_actions=_dispatch_parallel_actions,
        write_tools=_WRITE_TOOLS,
        result_checkpoint_is_meaningful=_result_checkpoint_is_meaningful,
        should_accumulate_quiet_evidence=_should_accumulate_quiet_evidence,
        quiet_evidence_checkpoint_due=_quiet_evidence_checkpoint_due,
        action_batch_fingerprint=_action_batch_fingerprint,
        deduplicate_actions=_deduplicate_actions,
        per_action_outcomes=_per_action_outcomes,
        retry_safe_affinity=_retry_safe_affinity,
        tool_call_succeeded=_tool_call_succeeded,
        observation_is_noop=_observation_is_noop,
    )
    rt.max_iterations = max(rt.max_iterations, state.iteration.iteration_limit)
    return ctrl


def _run_iteration_6e_to_6g(
    rt: _TurnRuntime,
    *,
    i: int,
) -> Generator[dict[str, Any], None, _LoopControl]:
    """Run PHASE 6e nudges/guards, PHASE 6f checkpoint/eval, and PHASE 6g housekeeping."""
    state = rt.state
    step = state.parse.step
    assert step is not None
    (
        rt.context_pressure_signaled,
        state.iteration.green_verification_convergence_active,
        state.iteration.force_convergence_next,
        rt.env_degradation_signaled,
        state.iteration.terminal_convergence_active,
    ) = _apply_in_flight_nudges(
        steps=state.convo.steps,
        step=step,
        i=i,
        known_background_tasks=rt.known_background_tasks,
        todo_protocol_required=state.mode.todo_protocol_required,
        todo_protocol_visible=state.mode.todo_protocol_visible,
        is_code_mode=state.mode.is_code_mode,
        messages=state.convo.messages,
        effective_model=state.iteration.effective_model,
        context_pressure_signaled=rt.context_pressure_signaled,
        green_verification_convergence_active=state.iteration.green_verification_convergence_active,
        force_convergence_next=state.iteration.force_convergence_next,
        env_degradation_signaled=rt.env_degradation_signaled,
        terminal_convergence_active=state.iteration.terminal_convergence_active,
    )

    state.iteration.progress_summary = rt.progress_summary
    ctrl = yield from _phase_6e_guards_and_step_emit(
        state,
        i=i,
        append_pending_live_steering=lambda: _append_pending_live_steering(
            state, rt.steering_drain
        ),
        build_research_progress_summary=_build_research_progress_summary,
    )
    if ctrl is _LoopControl.BREAK:
        return ctrl

    yield from _auto_checkpoint_and_evaluate_step(
        maybe_final=state.parse.maybe_final,
        step=step,
        stack=state.wiring.stack,
        react_task_id=state.wiring.react_task_id,
        max_iterations=rt.max_iterations,
        messages=state.convo.messages,
        steps=state.convo.steps,
        working_set=state.convo.working_set,
        progress_summary=rt.progress_summary,
        current_phase=state.iteration.current_phase,
        public_progress_summary=state.iteration.public_progress_summary,
        step_evaluator=rt.step_evaluator,
        retry_hint_sink=state.guard_tools.guard_notices,
    )
    state.convo.steps.append(step)

    ctrl = _phase_6g_housekeeping(state, i=i, max_iterations=rt.max_iterations)
    rt.progress_summary = state.iteration.progress_summary
    rt.max_iterations = max(rt.max_iterations, state.iteration.iteration_limit)
    return ctrl


def _finalize_turn_from_runtime(
    rt: _TurnRuntime,
    *,
    last_iter: int,
    model_iteration_timeout_s: Callable[[float | None], float],
) -> Generator[dict[str, Any], None, ReActResult | None]:
    """Run PHASE 7-8 terminal handling and emit ``react_completed``."""
    state = rt.state
    return (
        yield from _finalize_react_turn(
            terminated_reason=state.emit.terminated_reason,
            final_answer=state.emit.final_answer,
            i=last_iter,
            react_task_id=state.wiring.react_task_id,
            pause_controller=state.wiring.pause_controller,
            messages=state.convo.messages,
            is_code_mode=state.mode.is_code_mode,
            is_research_mode=rt.is_research_mode,
            is_swarm_mode=rt.is_swarm_mode,
            effective_model=state.iteration.effective_model,
            router=state.wiring.router,
            steps=state.convo.steps,
            executed_beak_steps=state.convo.executed_beak_steps,
            stack=state.wiring.stack,
            todo_protocol_required=state.mode.todo_protocol_required,
            todo_protocol_visible=state.mode.todo_protocol_visible,
            file_inspection_tools_visible=state.mode.file_inspection_tools_visible,
            tools_active=state.iteration.tools_active,
            goal=state.wiring.intent.normalized_goal,
            browser_operation_mode=state.mode.browser_operation_mode,
            final_guard_grounded_source_paths=state.wiring.final_guard_grounded_source_paths,
            prior_grounding_text=state.wiring.prior_grounding_text,
            final_answer_emitted=state.emit.final_answer_emitted,
            model_iteration_timeout_s=model_iteration_timeout_s,
            model_iteration_timeout_s_config=rt.model_iteration_timeout_s_config,
            convergence_max_tokens=rt.convergence_max_tokens,
        )
    )
