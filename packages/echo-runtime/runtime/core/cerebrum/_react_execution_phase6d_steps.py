"""Extracted step helpers for PHASE 6d (``_react_execution_phase6d``).

Splits pre-dispatch narration, parallel-batch dispatch, and single-action
execution/escalation/retry/sanitization out of ``_phase_6d_dispatch_and_observe``
so every function stays well below the 200-line ceiling while preserving exact
generator yield ordering and ``_LoopState`` mutations. Never imports
``react_loop``, ``react_execution``, or ``_react_execution_phase6d``.
"""

from __future__ import annotations

import contextlib
import logging
import re
import time
import uuid
from collections.abc import Callable, Generator
from typing import Any, cast

from runtime.core.cerebrum._react_action_review import review_tool_action, turn_network_denials
from runtime.core.cerebrum._react_approval_pause import (
    _approval_denied_observation,
    _pause_for_unavailable_approval,
)
from runtime.core.cerebrum._react_execution_phase6d_helpers import (
    _SANDBOX_ESCALATION_RISK,
    _can_escalate_sandbox,
    _flush_guard_notices,
    _looks_like_sandbox_violation,
    _observe_repeat_guard,
    _reviewed_call,
)
from runtime.core.cerebrum._react_execution_phase6g import _phase_6d_pre_dispatch_guards
from runtime.core.cerebrum._react_execution_results import (
    _background_task_info_from_observation,
    _tool_event_extras_from_beak_step,
)
from runtime.core.cerebrum.react_execution_receipts import (
    _execution_effect_receipt,
    _execution_receipt_trust,
    _retry_safe_effect_receipt,
)
from runtime.core.cerebrum.react_final_answer_guards import _record_rejected_step
from runtime.core.cerebrum.react_loop_state import _LoopControl, _LoopState
from runtime.core.cerebrum.react_parsing import (
    _parse_action,
    _placeholder_observation,
    _summarize_observation,
)
from runtime.core.cerebrum.react_public_updates import (
    _safe_public_update,
    _stream_public_evidence_narrative,
)
from runtime.execution.tool_engine.tool_protocol import (
    normalize_tool_lifecycle_event,
    tool_lifecycle_event_to_react_event,
)
from runtime.safety.approval.approval_gate import ApprovalRequest, AutoDenyProvider
from runtime.safety.governance.execution_policy import caller_reviewed_tool_call
from runtime.safety.validation.prompt_injection import (
    is_untrusted_tool,
    mark_injection_taint,
    scan_for_injection,
    set_injection_gate_handled,
    wrap_untrusted_observation,
)

_logger = logging.getLogger("runtime.core.cerebrum._react_execution_phase6d")


def _build_guardian_reviewer(intent: Any, router: Any, default_model: str) -> Any:
    """Build the opt-in GuardianReviewer for high/critical risk actions."""
    if not intent.user_context.get("guardian_review_enabled", False):
        return None
    from runtime.safety.approval.guardian_review import (
        GuardianReviewer,
        GuardianReviewerConfig,
    )

    guardian_model = intent.user_context.get("guardian_review_model")
    return GuardianReviewer(
        router,
        GuardianReviewerConfig(
            enabled=True,
            per_turn_limit=int(intent.user_context.get("guardian_review_per_turn_limit", 3)),
            timeout_s=float(intent.user_context.get("guardian_review_timeout_s", 15.0)),
            guardian_model=(
                str(guardian_model).strip()
                if isinstance(guardian_model, str) and guardian_model.strip()
                else None
            ),
            default_model=default_model,
        ),
    )


def _read_phase6d_budget_timeouts(stack: Any) -> tuple[float, float]:
    """Return ``(approval_timeout_s, parallel_batch_timeout_s)`` with defaults."""
    budget_cfg = getattr(getattr(stack, "config", None), "budget", None)
    approval_timeout_s = (
        float(budget_cfg.approval_timeout_s)
        if budget_cfg is not None and getattr(budget_cfg, "approval_timeout_s", None) is not None
        else 600.0
    )
    parallel_batch_timeout_s = (
        float(budget_cfg.parallel_batch_timeout_s)
        if budget_cfg is not None
        and getattr(budget_cfg, "parallel_batch_timeout_s", None) is not None
        else 600.0
    )
    return approval_timeout_s, parallel_batch_timeout_s


def _emit_pre_dispatch_public_update(
    state: _LoopState,
    *,
    step: Any,
    i: int,
    tool_action_requested: bool,
    maybe_final: str | None,
) -> Generator[dict[str, Any], None, bool]:
    """Sanitize, optionally repair, and emit a model-supplied ``Update:`` checkpoint."""
    intent = state.wiring.intent
    router = state.wiring.router
    effective_model = state.iteration.effective_model
    last_public_update_key = state.iteration.last_public_update_key

    step.public_update = _safe_public_update(step.public_update)
    prior_result_handoff = bool(
        state.wiring.ordered_result_handoffs
        and state.iteration.result_handoff_ready
        and tool_action_requested
    )
    if prior_result_handoff:
        step.public_update = ""
    if (
        not step.public_update
        and tool_action_requested
        and maybe_final is None
        and state.wiring.realtime_public_orientation
        and not state.iteration.native_mode
        and not prior_result_handoff
    ):
        try:
            repaired_public_update = yield from _stream_public_evidence_narrative(
                router,
                model=effective_model,
                goal=intent.normalized_goal,
                step=step,
                convergence=None,
                iteration=i + 1,
                previous_key=last_public_update_key,
                pending_action=True,
            )
        except Exception as exc:  # noqa: BLE001 — optional public narration
            _logger.warning("public action orientation repair failed: %s", exc)
            repaired_public_update = ""
        if repaired_public_update:
            step.public_update = repaired_public_update
            last_public_update_key = state.iteration.last_public_update_key = (
                re.sub(r"\s+", " ", repaired_public_update).strip().casefold()
            )
    model_supplied_update = bool(step.public_update)
    public_update_key = re.sub(r"\s+", " ", step.public_update).strip().casefold()
    if step.public_update and maybe_final is None and public_update_key != last_public_update_key:
        yield {
            "type": "commentary_delta",
            "delta": step.public_update,
            "progress_source": "model",
            "start_new_segment": True,
            "iteration": i + 1,
        }
        state.iteration.last_public_update_key = public_update_key
    return model_supplied_update


def _dispatch_parallel_step_actions(
    state: _LoopState,
    *,
    step: Any,
    i: int,
    dispatch_parallel_actions: Callable[..., Any],
    guardian_reviewer: Any,
    auto_review_provider: Any,
    approval_timeout_s: float,
    parallel_batch_timeout_s: float,
) -> Generator[dict[str, Any], None, tuple[bool, Any, bool]]:
    """Run multi-action parallel dispatch and repeat-guard observation."""

    def _review_batch_action(name: str, arguments: Any, batch_call_id: str) -> Any:
        return review_tool_action(
            state,
            resolved_name=name,
            input_preview=arguments,
            call_id=batch_call_id,
            iteration=i + 1,
            guardian_reviewer=guardian_reviewer,
            auto_review_provider=auto_review_provider,
            approval_timeout_s=approval_timeout_s,
        )

    parallel_obs, parallel_results = yield from dispatch_parallel_actions(
        step.actions,
        stack=state.wiring.stack,
        executor=state.wiring.executor,
        iteration=i + 1,
        react_task_id=state.wiring.react_task_id,
        agent=state.wiring.agent,
        intent=state.wiring.intent,
        beak_step_sink=state.convo.executed_beak_steps,
        parallel_batch_timeout_s=parallel_batch_timeout_s,
        review_action=_review_batch_action,
    )
    if parallel_obs is None:
        return False, None, True
    step.observation = parallel_obs
    step.action_results = parallel_results
    tool_ok = all(r.get("ok") for r in parallel_results)
    if state.guard_tools.repeat_guard is not None:
        for r_idx, res in enumerate(parallel_results):
            r_parsed = _parse_action(step.actions[r_idx])
            r_name = res.get("tool_name") or (r_parsed[0] if r_parsed else "")
            r_args = r_parsed[1] if r_parsed is not None and isinstance(r_parsed[1], dict) else {}
            _observe_repeat_guard(state, r_name, r_args)
    return True, parallel_obs, tool_ok


def _make_sink_scope(output_chunk_sink: Any, call_id: str) -> Callable[[], Any]:
    """Return a context-manager factory binding ``output_chunk_sink`` to ``call_id``."""
    if output_chunk_sink is None:
        return contextlib.nullcontext
    from runtime.core.cerebrum.tool_output_sink import push_sink

    def _local_sink(stream: str, chunk: str, bound_call_id: str = call_id) -> None:
        output_chunk_sink(bound_call_id, stream, chunk)

    def _sink_scope() -> Any:
        return push_sink(_local_sink)

    return _sink_scope


def _run_beak_with_gate_handled(
    *,
    sink_scope: Callable[[], Any],
    review_ctx: Any,
    execute_action_via_beak: Callable[..., Any],
    stack: Any,
    action_text: str,
    react_task_id: Any,
    react_step_counter: int,
    agent: Any,
    intent: Any,
    executed_beak_steps: list[Any],
    sandbox_override: dict[str, Any] | None = None,
) -> tuple[Any, Any]:
    """Invoke ``execute_action_via_beak`` under sink/review scopes and append beak step."""
    with sink_scope(), review_ctx:
        set_injection_gate_handled(True)
        try:
            kwargs: dict[str, Any] = {
                "react_task_id": react_task_id,
                "react_step_counter": react_step_counter,
                "agent": agent,
                "intent": intent,
            }
            if sandbox_override is not None:
                kwargs["sandbox_override"] = sandbox_override
            obs, beak_step = execute_action_via_beak(stack, action_text, **kwargs)
        finally:
            set_injection_gate_handled(False)
    if beak_step is not None:
        executed_beak_steps.append(beak_step)
    return obs, beak_step


def _was_cancelled_post_tool() -> bool:
    try:
        from runtime.safety.approval.cancellation import current_cancellation_token

        ct_post = current_cancellation_token()
    except (ImportError, AttributeError, TypeError, UnboundLocalError):  # noqa: BLE001
        return False
    return bool(ct_post and ct_post.is_cancelled)


def _maybe_escalate_sandbox_blocked(
    state: _LoopState,
    *,
    step: Any,
    i: int,
    resolved_name: str,
    call_id: str,
    input_preview: Any,
    approval_policy: Any,
    auto_review_provider: Any,
    approval_timeout_s: float,
    tool_started_at: float,
    sink_scope: Callable[[], Any],
    execute_action_via_beak: Callable[..., Any],
    tool_call_succeeded: Callable[..., bool],
    observation: Any,
    beak_step: Any,
) -> Generator[dict[str, Any], None, tuple[_LoopControl | None, Any, Any, bool]]:
    """Offer post-sandbox-violation relaxed rerun after explicit approval."""
    escalation_provider = (
        auto_review_provider or state.wiring.approval_provider or AutoDenyProvider()
    )
    escalation_detail = (
        f"{resolved_name} 被沙箱拦截（最可能是网络被禁用或写入超出工作区）。"
        "是否允许以放宽沙箱（允许网络访问）重跑该命令？"
    )
    if auto_review_provider is None:
        yield {
            "type": "tool_approval_request",
            "tool_name": resolved_name,
            "tool_call_id": call_id,
            "iteration": i + 1,
            "args_preview": str(input_preview)[:500] if input_preview else "",
            "detail": escalation_detail,
            "risk": {
                "level": "high",
                "categories": ["sandbox_escalation"],
                "reason": "sandbox blocked the command; user may approve relaxed constraints",
                "requires_approval": True,
            },
            "approval_action": "confirm",
            "approval_policy": approval_policy,
            "sandbox_escalation": True,
        }
    escalation_decision = escalation_provider.request(
        ApprovalRequest(
            thread_id=state.wiring.thread_id,
            tool_name=resolved_name,
            tool_call_id=call_id,
            args_preview=str(input_preview)[:500] if input_preview else "",
            detail=escalation_detail,
        ),
        timeout=approval_timeout_s,
    )
    if not escalation_decision.approved:
        if paused_preview := _pause_for_unavailable_approval(
            state,
            escalation_decision,
            iteration=i,
            tool_name=resolved_name,
            detail=escalation_detail,
            sandbox_escalation=True,
        ):
            yield {
                "type": "tool_end",
                "tool_name": resolved_name,
                "tool_call_id": call_id,
                "iteration": i + 1,
                "status": "waiting_approval",
                "output_preview": paused_preview,
                "duration_ms": int((time.monotonic() - tool_started_at) * 1000),
            }
            return _LoopControl.CONTINUE, observation, beak_step, False
        turn_network_denials(state).note_denial(
            resolved_name, _SANDBOX_ESCALATION_RISK, input_preview
        )
        yield {
            "type": "tool_end",
            "tool_name": resolved_name,
            "tool_call_id": call_id,
            "iteration": i + 1,
            "status": "rejected",
            "output_preview": (
                escalation_decision.reason or "User declined sandbox escalation (run with network)"
            ),
            "duration_ms": int((time.monotonic() - tool_started_at) * 1000),
        }
        denied_obs = _approval_denied_observation(escalation_decision, sandbox_escalation=True)
        _record_rejected_step(state.convo.steps, state.convo.messages, step, denied_obs)
        _flush_guard_notices(state, state.convo.messages)
        return _LoopControl.NEXT_ITERATION, denied_obs, beak_step, False

    _logger.info(
        "react_loop iter %d · sandbox escalation approved for %s",
        i + 1,
        resolved_name,
    )
    esc_obs, esc_step = _run_beak_with_gate_handled(
        sink_scope=sink_scope,
        review_ctx=caller_reviewed_tool_call(resolved_name),
        execute_action_via_beak=execute_action_via_beak,
        stack=state.wiring.stack,
        action_text=step.action,
        react_task_id=state.wiring.react_task_id,
        react_step_counter=i + 1,
        agent=state.wiring.agent,
        intent=state.wiring.intent,
        executed_beak_steps=state.convo.executed_beak_steps,
        sandbox_override={"type": "dangerFullAccess", "networkAccess": True},
    )
    if tool_call_succeeded(esc_obs, esc_step):
        return None, esc_obs, esc_step, True
    return (
        None,
        (observation or "") + "\n[已获授权放宽沙箱重跑，但仍失败；请换方法或调整参数]",
        beak_step,
        False,
    )


def _maybe_retry_failed_tool(
    state: _LoopState,
    *,
    step: Any,
    i: int,
    resolved_name: str,
    sink_scope: Callable[[], Any],
    execute_action_via_beak: Callable[..., Any],
    tool_call_succeeded: Callable[..., bool],
    observation: str,
    beak_step: Any,
) -> tuple[Any, Any, bool]:
    """Auto-retry once if server effect receipt proves read-only retry safety."""
    if not _retry_safe_effect_receipt(beak_step):
        return (
            observation
            + "\n[未获得可安全重试的服务器执行凭证，已停止自动重放；请检查状态后再决定是否重试或换方法]",
            beak_step,
            False,
        )
    _logger.info(
        "react_loop iter %d · tool %s failed, auto-retrying once",
        i + 1,
        resolved_name,
    )
    retry_obs, retry_step = _run_beak_with_gate_handled(
        sink_scope=sink_scope,
        review_ctx=caller_reviewed_tool_call(resolved_name),
        execute_action_via_beak=execute_action_via_beak,
        stack=state.wiring.stack,
        action_text=step.action,
        react_task_id=state.wiring.react_task_id,
        react_step_counter=i + 1,
        agent=state.wiring.agent,
        intent=state.wiring.intent,
        executed_beak_steps=state.convo.executed_beak_steps,
    )
    if tool_call_succeeded(retry_obs, retry_step):
        return retry_obs, retry_step, True
    return observation + "\n[自动重试仍失败，请换方法或调整参数]", beak_step, False


def _emit_single_tool_completion(
    *,
    resolved_name: str,
    call_id: str,
    i: int,
    tool_ok: bool,
    observation: Any,
    beak_step: Any,
    tool_started_at: float,
) -> Generator[dict[str, Any], None, None]:
    """Emit either ``tool_background`` or ``tool_end`` lifecycle event."""
    background_task = (
        _background_task_info_from_observation(observation)
        if tool_ok and resolved_name in {"background_exec", "exec_shell"}
        else None
    )
    preview = (
        _summarize_observation(observation)
        if isinstance(observation, str) and observation
        else observation
    )
    duration_ms = int((time.monotonic() - tool_started_at) * 1000)
    if background_task is not None:
        yield {
            "type": "tool_background",
            "tool_name": resolved_name,
            "tool_call_id": call_id,
            "iteration": i + 1,
            "status": "running",
            "task_id": background_task["task_id"],
            "snapshot": background_task,
            "output_preview": preview,
            "duration_ms": duration_ms,
        }
        return
    yield tool_lifecycle_event_to_react_event(
        normalize_tool_lifecycle_event(
            "tool_end",
            {
                "tool_name": resolved_name,
                "tool_call_id": call_id,
                "iteration": i + 1,
                "status": "success" if tool_ok else "error",
                "output_preview": preview,
                "duration_ms": duration_ms,
                **_tool_event_extras_from_beak_step(beak_step, resolved_name),
            },
            origin="react_compat",
        )
    )


def _fence_and_record_single_action_result(
    *,
    executor: Any,
    step: Any,
    resolved_name: str,
    call_id: str,
    tool_ok: bool,
    observation: Any,
    beak_step: Any,
    tool_started_at: float,
) -> Any:
    """Apply indirect prompt-injection fencing and populate ``step.action_results``."""
    if tool_ok and isinstance(observation, str) and observation:
        pi_affinity: list[str] | None = None
        try:
            if executor.registry.has(resolved_name):
                pi_affinity = executor.registry.get(resolved_name).affinity
        except (KeyError, AttributeError):
            pi_affinity = None
        if is_untrusted_tool(resolved_name, pi_affinity):
            pi_scan = scan_for_injection(observation)
            observation = wrap_untrusted_observation(
                observation,
                source=resolved_name,
                scan=pi_scan,
            )
            if pi_scan.flagged:
                mark_injection_taint(pi_scan.severity)
                _logger.warning(
                    "prompt-injection markers in %s output (severity=%s, signals=%s)",
                    resolved_name,
                    pi_scan.severity,
                    ",".join(pi_scan.labels),
                )
    trusted_execution, execution_source = _execution_receipt_trust(beak_step)
    step.action_results = [
        {
            "tool_name": resolved_name,
            "ok": tool_ok,
            "observation": observation or "",
            "duration_ms": int((time.monotonic() - tool_started_at) * 1000),
            "call_id": call_id,
            "trusted_execution": trusted_execution,
            "execution_source": execution_source,
            "effect_receipt": _execution_effect_receipt(beak_step),
        }
    ]
    return observation


def _execute_resolved_single_tool(
    state: _LoopState,
    *,
    step: Any,
    i: int,
    resolved_name: str,
    action_args: dict[str, Any],
    beak_step: Any,
    tool_ok: bool,
    guardian_reviewer: Any,
    auto_review_provider: Any,
    approval_timeout_s: float,
    execute_action_via_beak: Callable[..., Any],
    tool_call_succeeded: Callable[..., bool],
) -> Generator[dict[str, Any], None, tuple[_LoopControl | None, Any, Any, bool]]:
    """Review, run, cancel-check, escalate/retry, emit end, and fence one resolved tool."""
    call_id = uuid.uuid4().hex[:12]
    _observe_repeat_guard(state, resolved_name, action_args)
    tool_started_at = time.monotonic()
    yield tool_lifecycle_event_to_react_event(
        normalize_tool_lifecycle_event(
            "tool_start",
            {
                "tool_name": resolved_name,
                "tool_call_id": call_id,
                "iteration": i + 1,
                "input_preview": action_args,
            },
            origin="react_compat",
        )
    )
    review = yield from review_tool_action(
        state,
        resolved_name=resolved_name,
        input_preview=action_args,
        call_id=call_id,
        iteration=i + 1,
        guardian_reviewer=guardian_reviewer,
        auto_review_provider=auto_review_provider,
        approval_timeout_s=approval_timeout_s,
    )
    if not review.allowed:
        observation = review.observation
        if review.control == _LoopControl.NEXT_ITERATION:
            _record_rejected_step(state.convo.steps, state.convo.messages, step, observation)
            _flush_guard_notices(state, state.convo.messages)
        return cast(_LoopControl, review.control), observation, beak_step, tool_ok
    sink_scope = _make_sink_scope(state.wiring.output_chunk_sink, call_id)
    observation, beak_step = _run_beak_with_gate_handled(
        sink_scope=sink_scope,
        review_ctx=_reviewed_call(resolved_name, review, state.wiring.approval_provider),
        execute_action_via_beak=execute_action_via_beak,
        stack=state.wiring.stack,
        action_text=step.action,
        react_task_id=state.wiring.react_task_id,
        react_step_counter=i + 1,
        agent=state.wiring.agent,
        intent=state.wiring.intent,
        executed_beak_steps=state.convo.executed_beak_steps,
    )
    tool_ok = tool_call_succeeded(observation, beak_step)
    if _was_cancelled_post_tool():
        yield {
            "type": "tool_end",
            "tool_name": resolved_name,
            "tool_call_id": call_id,
            "iteration": i + 1,
            "status": "cancelled",
            "output_preview": "(已取消) 用户中断了此操作。",
            "duration_ms": int((time.monotonic() - tool_started_at) * 1000),
        }
        state.emit.terminated_reason = "cancelled"
        return _LoopControl.BREAK, observation, beak_step, tool_ok
    if (
        not tool_ok
        and observation
        and _looks_like_sandbox_violation(observation)
        and _can_escalate_sandbox(resolved_name)
        and not review.auto_approve
    ):
        esc_ctrl, observation, beak_step, tool_ok = yield from _maybe_escalate_sandbox_blocked(
            state,
            step=step,
            i=i,
            resolved_name=resolved_name,
            call_id=call_id,
            input_preview=action_args,
            approval_policy=review.approval_policy,
            auto_review_provider=auto_review_provider,
            approval_timeout_s=approval_timeout_s,
            tool_started_at=tool_started_at,
            sink_scope=sink_scope,
            execute_action_via_beak=execute_action_via_beak,
            tool_call_succeeded=tool_call_succeeded,
            observation=observation,
            beak_step=beak_step,
        )
        if esc_ctrl is not None:
            return esc_ctrl, observation, beak_step, tool_ok
    if not tool_ok and observation:
        observation, beak_step, tool_ok = _maybe_retry_failed_tool(
            state,
            step=step,
            i=i,
            resolved_name=resolved_name,
            sink_scope=sink_scope,
            execute_action_via_beak=execute_action_via_beak,
            tool_call_succeeded=tool_call_succeeded,
            observation=observation,
            beak_step=beak_step,
        )
    yield from _emit_single_tool_completion(
        resolved_name=resolved_name,
        call_id=call_id,
        i=i,
        tool_ok=tool_ok,
        observation=observation,
        beak_step=beak_step,
        tool_started_at=tool_started_at,
    )
    observation = _fence_and_record_single_action_result(
        executor=state.wiring.executor,
        step=step,
        resolved_name=resolved_name,
        call_id=call_id,
        tool_ok=tool_ok,
        observation=observation,
        beak_step=beak_step,
        tool_started_at=tool_started_at,
    )
    return None, observation, beak_step, tool_ok


def _execute_single_step_action(
    state: _LoopState,
    *,
    step: Any,
    i: int,
    tool_action_requested: bool,
    observation: Any,
    beak_step: Any,
    resolved_name: Any,
    action_args: Any,
    tool_ok: bool,
    guardian_reviewer: Any,
    auto_review_provider: Any,
    approval_timeout_s: float,
    execute_action_via_beak: Callable[..., Any],
    tool_call_succeeded: Callable[..., bool],
) -> Generator[dict[str, Any], None, tuple[_LoopControl | None, Any, Any, Any, Any, bool]]:
    """Run the single-action review, execution, escalation, retry, and result recording."""
    executor = state.wiring.executor
    if tool_action_requested:
        assert executor is not None
        parsed = _parse_action(step.action)
        resolved_name = parsed[0] if parsed and executor.registry.has(parsed[0]) else None
        if resolved_name is not None:
            assert parsed is not None
            action_args = parsed[1] if isinstance(parsed[1], dict) else {}
            ctrl, observation, beak_step, tool_ok = yield from _execute_resolved_single_tool(
                state,
                step=step,
                i=i,
                resolved_name=resolved_name,
                action_args=action_args,
                beak_step=beak_step,
                tool_ok=tool_ok,
                guardian_reviewer=guardian_reviewer,
                auto_review_provider=auto_review_provider,
                approval_timeout_s=approval_timeout_s,
                execute_action_via_beak=execute_action_via_beak,
                tool_call_succeeded=tool_call_succeeded,
            )
            if ctrl is not None:
                return ctrl, observation, beak_step, resolved_name, action_args, tool_ok
        else:
            observation, beak_step = execute_action_via_beak(
                state.wiring.stack,
                step.action,
                react_task_id=state.wiring.react_task_id,
                react_step_counter=i + 1,
                agent=state.wiring.agent,
                intent=state.wiring.intent,
            )
            if beak_step is not None:
                state.convo.executed_beak_steps.append(beak_step)
    if observation is None:
        observation = _placeholder_observation(step.action)
    step.observation = observation
    return None, observation, beak_step, resolved_name, action_args, tool_ok


def _run_6d_pre_dispatch_guards(
    state: _LoopState,
    *,
    step: Any,
    i: int,
    deduplicate_actions: Callable[..., Any],
    action_batch_fingerprint: Callable[..., str],
) -> tuple[Any, ...]:
    """Invoke pre-dispatch guards and sync scalar guard flags onto ``state``."""
    result = _phase_6d_pre_dispatch_guards(
        step,
        state.convo.steps,
        state.wiring.intent,
        i,
        tools_active=state.iteration.tools_active,
        _effective_wp=state.wiring.effective_wp,
        _read_only_turn=state.mode.read_only_turn,
        _observed_read_sequence=state.wiring.observed_read_sequence,
        _consecutive_same_failed_actions=state.iteration.consecutive_same_failed_actions,
        _last_failed_action_fingerprint=state.iteration.last_failed_action_fingerprint,
        _consecutive_same_noop_actions=state.iteration.consecutive_same_noop_actions,
        _last_noop_action_fingerprint=state.iteration.last_noop_action_fingerprint,
        _evidence_convergence_active=state.iteration.evidence_convergence_active,
        _todo_protocol_required=state.mode.todo_protocol_required,
        _is_goal_mode=state.wiring.is_goal_mode,
        _todo_protocol_visible=state.mode.todo_protocol_visible,
        _is_code_mode=state.mode.is_code_mode,
        _green_verification_convergence_active=state.iteration.green_verification_convergence_active,
        _green_convergence_todo_used=state.iteration.green_convergence_todo_used,
        maybe_final=state.parse.maybe_final,
        _force_convergence_next=state.iteration.force_convergence_next,
        _deduplicate_actions=deduplicate_actions,
        _action_batch_fingerprint=action_batch_fingerprint,
    )
    state.parse.maybe_final = result[6]
    state.iteration.force_convergence_next = result[7]
    state.iteration.green_convergence_todo_used = result[8]
    return result
