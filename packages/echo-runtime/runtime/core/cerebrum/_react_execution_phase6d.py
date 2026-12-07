"""PHASE 6d — action dispatch + observation for the ReAct loop.

Extracted from ``react_execution.py`` (Wave 2). Implements
``_phase_6d_dispatch_and_observe``: resolves the step's action(s), runs
approval/retry/cancel, dispatches single or parallel tool calls, and
projects the resulting observation. Cross-module helpers that would create
import cycles (``_dispatch_parallel_actions``, ``_WRITE_TOOLS``, the
quiet-evidence helpers, the five action-outcome helpers) are injected by the
caller. Imports only react_* leaf modules and sibling
``_react_execution_*`` submodules — never imports react_loop or
react_execution.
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
from runtime.core.cerebrum._react_approval_pause import (  # noqa: F401 — re-exported for tests
    _approval_could_not_reach_user,
    _approval_denied_observation,
    _latest_human_intent,
    _pause_for_unavailable_approval,
    _turn_auto_review_provider,
)
from runtime.core.cerebrum._react_execution_dispatch import (
    _execute_action_via_beak,
)
from runtime.core.cerebrum._react_execution_phase6d_helpers import (
    _ESCALABLE_TOOLS as _ESCALABLE_TOOLS,
)
from runtime.core.cerebrum._react_execution_phase6d_helpers import (
    _SANDBOX_ESCALATION_RISK as _SANDBOX_ESCALATION_RISK,
)
from runtime.core.cerebrum._react_execution_phase6d_helpers import (
    _SANDBOX_VIOLATION_RE as _SANDBOX_VIOLATION_RE,
)
from runtime.core.cerebrum._react_execution_phase6d_helpers import (
    _WORKSPACE_BOUNDARY_RISK_CATEGORIES as _WORKSPACE_BOUNDARY_RISK_CATEGORIES,
)
from runtime.core.cerebrum._react_execution_phase6d_helpers import (
    _WORKSPACE_LOCAL_VCS_TOOLS as _WORKSPACE_LOCAL_VCS_TOOLS,
)
from runtime.core.cerebrum._react_execution_phase6d_helpers import (
    _append_code_mode_post_write_diagnostics,
    _emit_post_observation_public_updates,
    _record_post_observation_bookkeeping_and_convergence,
)
from runtime.core.cerebrum._react_execution_phase6d_helpers import (
    _can_escalate_sandbox as _can_escalate_sandbox,
)
from runtime.core.cerebrum._react_execution_phase6d_helpers import (
    _flush_guard_notices as _flush_guard_notices,
)
from runtime.core.cerebrum._react_execution_phase6d_helpers import (
    _looks_like_sandbox_violation as _looks_like_sandbox_violation,
)
from runtime.core.cerebrum._react_execution_phase6d_helpers import (
    _observe_repeat_guard as _observe_repeat_guard,
)
from runtime.core.cerebrum._react_execution_phase6d_helpers import (
    _reviewed_call as _reviewed_call,
)
from runtime.core.cerebrum._react_execution_phase6g import (
    _phase_6d_pre_dispatch_guards,
)
from runtime.core.cerebrum._react_execution_results import (
    _background_task_info_from_observation,
    _tool_event_extras_from_beak_step,
)
from runtime.core.cerebrum.react_execution_receipts import (
    _execution_effect_receipt,
    _execution_receipt_trust,
    _retry_safe_effect_receipt,
)
from runtime.core.cerebrum.react_explicit_reads import (
    _narrow_command_direct_answer,
)
from runtime.core.cerebrum.react_final_answer_guards import (
    _record_rejected_step,
)
from runtime.core.cerebrum.react_loop_state import (
    _LoopControl,
    _LoopState,
)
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

_logger = logging.getLogger(__name__)


def _hard_workspace_sandbox_available() -> bool:
    """Whether native process execution has a kernel-enforced sandbox."""
    try:
        from runtime.safety.sandboxing.sandbox import (
            effective_process_sandbox_mode,
            resolved_process_backend,
        )

        return bool(resolved_process_backend(effective_process_sandbox_mode()).hard)
    except Exception:  # noqa: BLE001 - fail closed when isolation is uncertain
        return False


def _workspace_sandbox_handles_ordinary_action(
    tool_name: str,
    risk: Any,
    context: dict[str, Any],
) -> bool:
    """Let the workspace sandbox handle routine local commands and edits.

    Codex's Ask-for-approval and Approve-for-me modes run ordinary workspace
    work directly and invoke the selected reviewer only when the sandbox
    boundary is crossed. Echo's older capability gate asked before every
    shell command or file edit, which caused duplicate approval prompts. This
    helper removes that preflight only when the server has selected the
    workspace sandbox and the risk is fully enforceable by that sandbox.
    """
    from runtime.safety.approval.permission_modes import canonical_permission_mode

    if canonical_permission_mode(context.get("permission_mode")) not in {
        "default",
        "acceptEdits",
    }:
        return False
    if context.get("execution_environment") != "sandbox":
        return False
    if context.get("sandbox_mode") != "sandbox":
        return False
    if not _hard_workspace_sandbox_available():
        return False

    categories = frozenset(getattr(risk, "categories", ()) or ())
    if not categories or not categories <= _WORKSPACE_BOUNDARY_RISK_CATEGORIES:
        return False
    if getattr(risk, "level", "critical") == "critical":
        return False

    return (
        tool_name in _ESCALABLE_TOOLS
        or tool_name in _WORKSPACE_LOCAL_VCS_TOOLS
        or tool_name.startswith(("write_", "append_", "edit_", "delete_"))
    )


def _phase_6d_dispatch_and_observe(
    state: _LoopState,
    *,
    i: int,
    dispatch_parallel_actions: Callable[..., Any],
    write_tools: frozenset,
    result_checkpoint_is_meaningful: Callable[..., bool],
    should_accumulate_quiet_evidence: Callable[..., bool],
    quiet_evidence_checkpoint_due: Callable[..., bool],
    action_batch_fingerprint: Callable[..., str],
    deduplicate_actions: Callable[..., Any],
    per_action_outcomes: Callable[..., Any],
    retry_safe_affinity: Callable[..., bool],
    tool_call_succeeded: Callable[..., bool],
    observation_is_noop: Callable[[str], bool],
) -> Generator[dict[str, Any], None, _LoopControl]:
    """Dispatch the step's action(s), run approval/retry/cancel, observe.

    Moved verbatim from ``react_loop.py`` (PHASE 6d). Returns
    ``CONTINUE`` to proceed to PHASE 6e, ``NEXT_ITERATION`` for the
    approval-denied fast paths (Python ``continue`` in the original),
    or ``BREAK`` when the cancel token killed the tool mid-run.
    ``_dispatch_parallel_actions`` / ``_WRITE_TOOLS`` / the three
    quiet-evidence helpers / the five action-outcome helpers are
    injected because their home modules (react_parallel_dispatch,
    react_quiet_evidence, react_action_outcomes) import this one.
    """
    # Injected callables/constants under their original names.
    _dispatch_parallel_actions = dispatch_parallel_actions
    _WRITE_TOOLS = write_tools  # noqa: N806
    _result_checkpoint_is_meaningful = result_checkpoint_is_meaningful
    _should_accumulate_quiet_evidence = should_accumulate_quiet_evidence
    _quiet_evidence_checkpoint_due = quiet_evidence_checkpoint_due
    _action_batch_fingerprint = action_batch_fingerprint
    _deduplicate_actions = deduplicate_actions
    _per_action_outcomes = per_action_outcomes
    _tool_call_succeeded = tool_call_succeeded
    _observation_is_noop = observation_is_noop
    # Reference-typed aliases — mutations propagate to the main loop.
    step = state.parse.step
    assert step is not None, "phase 6d requires a parsed ReAct step"
    steps = state.convo.steps
    executed_beak_steps = state.convo.executed_beak_steps
    messages = state.convo.messages
    _working_set = state.convo.working_set
    stack = state.wiring.stack
    react_task_id = state.wiring.react_task_id
    executor = state.wiring.executor
    agent = state.wiring.agent
    intent = state.wiring.intent
    router = state.wiring.router
    thread_id = state.wiring.thread_id
    approval_provider = state.wiring.approval_provider
    # Guardian independent review (opt-in): high/critical risk actions get
    # a second opinion from an independent model before escalating to the
    # user. Off by default; budget is per-thread (exhaustion = long-task
    # exemption, no further reviews this turn); failures degrade to the
    # rule engine's conclusion. Built once per phase — the router and
    # user-context config are read here.
    _guardian_reviewer = None
    if intent.user_context.get("guardian_review_enabled", False):
        from runtime.safety.approval.guardian_review import (
            GuardianReviewer,
            GuardianReviewerConfig,
        )

        # Default the review model to the CONVERSATION's own model — the
        # user's chosen model is always available to them; only an explicit
        # override (guardian_review_model) switches to a dedicated reviewer.
        _guardian_model = intent.user_context.get("guardian_review_model")
        _guardian_reviewer = GuardianReviewer(
            router,
            GuardianReviewerConfig(
                enabled=True,
                per_turn_limit=int(intent.user_context.get("guardian_review_per_turn_limit", 3)),
                timeout_s=float(intent.user_context.get("guardian_review_timeout_s", 15.0)),
                guardian_model=(
                    str(_guardian_model).strip()
                    if isinstance(_guardian_model, str) and _guardian_model.strip()
                    else None
                ),
                # The conversation's own model — reference state directly, the
                # local ``effective_model`` scalar pull happens further down.
                default_model=state.iteration.effective_model,
            ),
        )
    # One automatic reviewer per turn (not per iteration): its denial
    # breakers must accumulate across iterations to ever trip.
    _auto_review_provider = _turn_auto_review_provider(state)
    output_chunk_sink = state.wiring.output_chunk_sink
    _metadata = state.wiring.metadata
    _effective_wp = state.wiring.effective_wp
    # Scalar pulls — read snapshots; every WRITE goes straight through to
    # state via double assignment (``local = state.<group>.<field> = value``) so no
    # bulk push-back is needed in the finally.
    # Config-driven ceilings (budget.approval_timeout_s /
    # budget.parallel_batch_timeout_s), mirroring react_loop's
    # model_iteration_timeout_s pattern: read off the stack when present,
    # fall back to the schema defaults otherwise.
    _budget_cfg = getattr(getattr(stack, "config", None), "budget", None)
    _approval_timeout_s = (
        float(_budget_cfg.approval_timeout_s)
        if _budget_cfg is not None and getattr(_budget_cfg, "approval_timeout_s", None) is not None
        else 600.0
    )
    _parallel_batch_timeout_s = (
        float(_budget_cfg.parallel_batch_timeout_s)
        if _budget_cfg is not None
        and getattr(_budget_cfg, "parallel_batch_timeout_s", None) is not None
        else 600.0
    )
    tools_active = state.iteration.tools_active
    effective_model = state.iteration.effective_model
    _current_phase = state.iteration.current_phase
    _is_code_mode = state.mode.is_code_mode
    _todo_protocol_required = state.mode.todo_protocol_required
    _todo_protocol_visible = state.mode.todo_protocol_visible
    _read_only_turn = state.mode.read_only_turn
    _is_goal_mode = state.wiring.is_goal_mode
    _observed_read_sequence = state.wiring.observed_read_sequence
    _ordered_result_handoffs = state.wiring.ordered_result_handoffs
    _realtime_public_orientation = state.wiring.realtime_public_orientation
    _realtime_public_narrative = state.wiring.realtime_public_narrative
    maybe_final = state.parse.maybe_final
    _evidence_convergence_active = state.iteration.evidence_convergence_active
    _force_convergence_next = state.iteration.force_convergence_next
    _consecutive_same_failed_actions = state.iteration.consecutive_same_failed_actions
    _last_failed_action_fingerprint = state.iteration.last_failed_action_fingerprint
    _consecutive_same_noop_actions = state.iteration.consecutive_same_noop_actions
    _last_noop_action_fingerprint = state.iteration.last_noop_action_fingerprint
    _green_verification_convergence_active = state.iteration.green_verification_convergence_active
    _green_convergence_todo_used = state.iteration.green_convergence_todo_used
    _result_handoff_ready = state.iteration.result_handoff_ready
    _last_public_update_key = state.iteration.last_public_update_key
    _saw_successful_code_write = state.iteration.saw_successful_code_write
    _clean_verification_rounds_after_write = state.iteration.clean_verification_rounds_after_write
    _quiet_evidence_steps = state.iteration.quiet_evidence_steps
    try:
        (
            observation,
            resolved_name,
            action_args,
            beak_step,
            tool_ok,
            tool_action_requested,
            maybe_final,
            _force_convergence_next,
            _green_convergence_todo_used,
            _duplicate_action_count,
            _explicit_read_scope_note,
            _current_action_fingerprint,
            _repeated_failure_skipped,
            _repeated_noop_skipped,
        ) = _phase_6d_pre_dispatch_guards(
            step,
            steps,
            intent,
            i,
            tools_active=tools_active,
            _effective_wp=_effective_wp,
            _read_only_turn=_read_only_turn,
            _observed_read_sequence=_observed_read_sequence,
            _consecutive_same_failed_actions=_consecutive_same_failed_actions,
            _last_failed_action_fingerprint=_last_failed_action_fingerprint,
            _consecutive_same_noop_actions=_consecutive_same_noop_actions,
            _last_noop_action_fingerprint=_last_noop_action_fingerprint,
            _evidence_convergence_active=_evidence_convergence_active,
            _todo_protocol_required=_todo_protocol_required,
            _is_goal_mode=_is_goal_mode,
            _todo_protocol_visible=_todo_protocol_visible,
            _is_code_mode=_is_code_mode,
            _green_verification_convergence_active=_green_verification_convergence_active,
            _green_convergence_todo_used=_green_convergence_todo_used,
            maybe_final=maybe_final,
            _force_convergence_next=_force_convergence_next,
            _deduplicate_actions=_deduplicate_actions,
            _action_batch_fingerprint=_action_batch_fingerprint,
        )
        state.parse.maybe_final = maybe_final
        state.iteration.force_convergence_next = _force_convergence_next
        state.iteration.green_convergence_todo_used = _green_convergence_todo_used

        # ``Update:`` is the explicit public checkpoint channel. Emit only
        # after the whole model turn has parsed, immediately before the tool
        # starts, so a partial ``Action:`` can never leak into conversation.
        # De-duplicate retries that repeat the same checkpoint verbatim.
        step.public_update = _safe_public_update(step.public_update)
        _checkpoint_actions = step.actions or [step.action]
        _prior_result_handoff = bool(
            _ordered_result_handoffs and _result_handoff_ready and tool_action_requested
        )
        if _prior_result_handoff:
            # The evidence narrator already gave the user the preceding fact
            # and next decision. Do not repeat a stochastic model paraphrase
            # immediately before the next tool row.
            step.public_update = ""
        if (
            not step.public_update
            and tool_action_requested
            and maybe_final is None
            and _realtime_public_orientation
            # Native tool schemas already require a structured public_update.
            # If a provider omits it, do not spend a second model call trying
            # to classify arbitrary prose as commentary: the real tool row is
            # sufficient activity feedback and private text stays private.
            and not state.iteration.native_mode
            and not _prior_result_handoff
        ):
            try:
                _repaired_public_update = yield from _stream_public_evidence_narrative(
                    router,
                    model=effective_model,
                    goal=intent.normalized_goal,
                    step=step,
                    convergence=None,
                    iteration=i + 1,
                    previous_key=_last_public_update_key,
                    pending_action=True,
                )
            except Exception as exc:  # noqa: BLE001 — optional public narration
                _logger.warning("public action orientation repair failed: %s", exc)
                _repaired_public_update = ""
            if _repaired_public_update:
                step.public_update = _repaired_public_update
                _last_public_update_key = state.iteration.last_public_update_key = (
                    re.sub(r"\s+", " ", _repaired_public_update).strip().casefold()
                )
        _model_supplied_update = bool(step.public_update)
        _public_update_key = re.sub(r"\s+", " ", step.public_update).strip().casefold()
        # Model-supplied ``Update:``/``Progress:`` checkpoints are stripped
        # from the zero-anchor streamed answer lane (react_model_stream), so
        # they must be surfaced here even when this iteration has no tool
        # action — otherwise the checkpoint would be lost entirely. Final
        # answers still suppress commentary so a checkpoint embedded in a
        # Final Answer body is not duplicated against the delivered answer.
        if (
            step.public_update
            and maybe_final is None
            and _public_update_key != _last_public_update_key
        ):
            yield {
                "type": "commentary_delta",
                "delta": step.public_update,
                "progress_source": "model",
                "start_new_segment": True,
                "iteration": i + 1,
            }
            _last_public_update_key = state.iteration.last_public_update_key = _public_update_key

        if tool_action_requested:
            state.iteration.result_handoff_ready = False
            observation = None
            step.observation = ""
            maybe_final = state.parse.maybe_final = None

        # Multi-action fast path: when the model emitted >1 tool call
        # in a single Action: block, dispatch them concurrently and
        # merge observations. Keeps the legacy single-action path
        # below untouched — that branch only runs when there is
        # exactly one action, preserving every existing
        # approval/retry/cancel/background-task behavior.
        def _review_batch_action(name: str, arguments: Any, batch_call_id: str):
            return review_tool_action(
                state,
                resolved_name=name,
                input_preview=arguments,
                call_id=batch_call_id,
                iteration=i + 1,
                guardian_reviewer=_guardian_reviewer,
                auto_review_provider=_auto_review_provider,
                approval_timeout_s=_approval_timeout_s,
            )

        _parallel_handled = False
        if tool_action_requested and len(step.actions) > 1:
            _parallel_obs, _parallel_results = yield from _dispatch_parallel_actions(
                step.actions,
                stack=stack,
                executor=executor,
                iteration=i + 1,
                react_task_id=react_task_id,
                agent=agent,
                intent=intent,
                beak_step_sink=executed_beak_steps,
                parallel_batch_timeout_s=_parallel_batch_timeout_s,
                review_action=_review_batch_action,
            )
            if _parallel_obs is not None:
                observation = _parallel_obs
                step.observation = _parallel_obs
                step.action_results = _parallel_results
                tool_ok = all(r.get("ok") for r in _parallel_results)
                _parallel_handled = True
                # dsh repeat-tool-reminder: observe each parallel attempt
                # (args re-parsed from the action text; the dispatcher
                # already deduplicated identical calls within the batch).
                if state.guard_tools.repeat_guard is not None:
                    for _r_idx, _r in enumerate(_parallel_results):
                        _r_parsed = _parse_action(step.actions[_r_idx])
                        _r_name = _r.get("tool_name") or (_r_parsed[0] if _r_parsed else "")
                        _r_args = (
                            _r_parsed[1]
                            if _r_parsed is not None and isinstance(_r_parsed[1], dict)
                            else {}
                        )
                        _observe_repeat_guard(state, _r_name, _r_args)

        if not _parallel_handled and not step.observation:
            will_attempt_tool = tool_action_requested
            if will_attempt_tool:
                assert executor is not None
                parsed = _parse_action(step.action)
                resolved_name = parsed[0] if parsed and executor.registry.has(parsed[0]) else None
                if resolved_name is not None:
                    assert parsed is not None
                    call_id = uuid.uuid4().hex[:12]
                    action_args = parsed[1] if isinstance(parsed[1], dict) else {}
                    _input_preview = action_args
                    # dsh repeat-tool-reminder: observe at attempt time so
                    # denied/rejected calls count too (a model hammering a
                    # denied call is exactly the loop worth breaking).
                    _observe_repeat_guard(state, resolved_name, action_args)
                    _tool_started_at = time.monotonic()
                    yield tool_lifecycle_event_to_react_event(
                        normalize_tool_lifecycle_event(
                            "tool_start",
                            {
                                "tool_name": resolved_name,
                                "tool_call_id": call_id,
                                "iteration": i + 1,
                                "input_preview": _input_preview,
                            },
                            origin="react_compat",
                        )
                    )
                    _review = yield from review_tool_action(
                        state,
                        resolved_name=resolved_name,
                        input_preview=_input_preview,
                        call_id=call_id,
                        iteration=i + 1,
                        guardian_reviewer=_guardian_reviewer,
                        auto_review_provider=_auto_review_provider,
                        approval_timeout_s=_approval_timeout_s,
                    )
                    _auto_approve = _review.auto_approve
                    _approval_policy = _review.approval_policy
                    if not _review.allowed:
                        observation = _review.observation
                        if _review.control == _LoopControl.NEXT_ITERATION:
                            _record_rejected_step(steps, messages, step, observation)
                            _flush_guard_notices(state, messages)
                        return cast(_LoopControl, _review.control)
                    if output_chunk_sink is not None:
                        from runtime.core.cerebrum.tool_output_sink import push_sink

                        _bound_call_id = call_id

                        def _local_sink(
                            stream: str,
                            chunk: str,
                            bound_call_id: str = _bound_call_id,
                        ) -> None:
                            output_chunk_sink(bound_call_id, stream, chunk)

                        def _sink_scope() -> Any:
                            return push_sink(_local_sink)
                    else:

                        def _sink_scope() -> Any:
                            return contextlib.nullcontext()

                    # This single-action path ran its own approval gate
                    # (incl. the injection-taint escalation) above, so tell
                    # the executor's chokepoint block this call was reviewed
                    # — otherwise it would double-block an approved tool.
                    # The reviewed-call mark does the same for the executor's
                    # ``enforce_executor_approval`` gate.
                    with _sink_scope(), _reviewed_call(resolved_name, _review, approval_provider):
                        set_injection_gate_handled(True)
                        try:
                            observation, beak_step = _execute_action_via_beak(
                                stack,
                                step.action,
                                react_task_id=react_task_id,
                                react_step_counter=i + 1,
                                agent=agent,
                                intent=intent,
                            )
                        finally:
                            set_injection_gate_handled(False)
                    if beak_step is not None:
                        executed_beak_steps.append(beak_step)
                    # Tool may have been killed mid-run by the cancel
                    # token. Detect this so we can label the event and
                    # break the loop — skipping the retry and the next
                    # LLM round, which would both waste budget.
                    _ct_post = None
                    try:
                        from runtime.safety.approval.cancellation import (
                            current_cancellation_token,
                        )

                        _ct_post = current_cancellation_token()
                    except (ImportError, AttributeError, TypeError, UnboundLocalError):  # noqa: BLE001 — cancellation subsystem unavailable; post-tool cancel check skipped
                        pass
                    _was_cancelled = bool(_ct_post and _ct_post.is_cancelled)

                    tool_ok = _tool_call_succeeded(observation, beak_step)
                    if _was_cancelled:
                        yield {
                            "type": "tool_end",
                            "tool_name": resolved_name,
                            "tool_call_id": call_id,
                            "iteration": i + 1,
                            "status": "cancelled",
                            "output_preview": "(已取消) 用户中断了此操作。",
                            "duration_ms": int((time.monotonic() - _tool_started_at) * 1000),
                        }
                        state.emit.terminated_reason = "cancelled"
                        return _LoopControl.BREAK
                    # ── Sandbox-blocked escalation ─────────────────────────
                    # A tool that ran inside the sandbox can be blocked
                    # (network denied / write outside workspace) and come back
                    # as a "sandbox_violation" execution error. That failure
                    # carries no approval prompt by itself. Escalate to the
                    # human: offer to re-run the same command with a relaxed
                    # sandbox (network allowed), and only re-execute after
                    # explicit approval — mirroring Codex's post-block prompt.
                    if (
                        not tool_ok
                        and observation
                        and _looks_like_sandbox_violation(observation)
                        and _can_escalate_sandbox(resolved_name)
                        and not _auto_approve
                    ):
                        _escalation_provider = (
                            _auto_review_provider or approval_provider or AutoDenyProvider()
                        )
                        _escalation_detail = (
                            f"{resolved_name} 被沙箱拦截（最可能是网络被禁用或写入超出工作区）。"
                            "是否允许以放宽沙箱（允许网络访问）重跑该命令？"
                        )
                        if _auto_review_provider is None:
                            yield {
                                "type": "tool_approval_request",
                                "tool_name": resolved_name,
                                "tool_call_id": call_id,
                                "iteration": i + 1,
                                "args_preview": (
                                    str(_input_preview)[:500] if _input_preview else ""
                                ),
                                "detail": _escalation_detail,
                                "risk": {
                                    "level": "high",
                                    "categories": ["sandbox_escalation"],
                                    "reason": (
                                        "sandbox blocked the command; user may approve relaxed "
                                        "constraints"
                                    ),
                                    "requires_approval": True,
                                },
                                "approval_action": "confirm",
                                "approval_policy": _approval_policy,
                                "sandbox_escalation": True,
                            }
                        _escalation_decision = _escalation_provider.request(
                            ApprovalRequest(
                                thread_id=thread_id,
                                tool_name=resolved_name,
                                tool_call_id=call_id,
                                args_preview=(str(_input_preview)[:500] if _input_preview else ""),
                                detail=_escalation_detail,
                            ),
                            timeout=_approval_timeout_s,
                        )
                        if not _escalation_decision.approved:
                            if _paused_preview := _pause_for_unavailable_approval(
                                state,
                                _escalation_decision,
                                iteration=i,
                                tool_name=resolved_name,
                                detail=_escalation_detail,
                                sandbox_escalation=True,
                            ):
                                yield {
                                    "type": "tool_end",
                                    "tool_name": resolved_name,
                                    "tool_call_id": call_id,
                                    "iteration": i + 1,
                                    "status": "waiting_approval",
                                    "output_preview": _paused_preview,
                                    "duration_ms": int(
                                        (time.monotonic() - _tool_started_at) * 1000
                                    ),
                                }
                                return _LoopControl.CONTINUE
                            turn_network_denials(state).note_denial(
                                resolved_name, _SANDBOX_ESCALATION_RISK, _input_preview
                            )
                            yield {
                                "type": "tool_end",
                                "tool_name": resolved_name,
                                "tool_call_id": call_id,
                                "iteration": i + 1,
                                "status": "rejected",
                                "output_preview": (
                                    _escalation_decision.reason
                                    or "User declined sandbox escalation (run with network)"
                                ),
                                "duration_ms": int((time.monotonic() - _tool_started_at) * 1000),
                            }
                            observation = _approval_denied_observation(
                                _escalation_decision, sandbox_escalation=True
                            )
                            _record_rejected_step(steps, messages, step, observation)
                            _flush_guard_notices(state, messages)
                            return _LoopControl.NEXT_ITERATION
                        _logger.info(
                            "react_loop iter %d · sandbox escalation approved for %s",
                            i + 1,
                            resolved_name,
                        )
                        with _sink_scope(), caller_reviewed_tool_call(resolved_name):
                            set_injection_gate_handled(True)
                            try:
                                esc_obs, esc_step = _execute_action_via_beak(
                                    stack,
                                    step.action,
                                    react_task_id=react_task_id,
                                    react_step_counter=i + 1,
                                    agent=agent,
                                    intent=intent,
                                    sandbox_override={
                                        "type": "dangerFullAccess",
                                        "networkAccess": True,
                                    },
                                )
                            finally:
                                set_injection_gate_handled(False)
                        if esc_step is not None:
                            executed_beak_steps.append(esc_step)
                        esc_ok = _tool_call_succeeded(esc_obs, esc_step)
                        if esc_ok:
                            observation = esc_obs
                            beak_step = esc_step
                            tool_ok = True
                        else:
                            observation = (observation or "") + (
                                "\n[已获授权放宽沙箱重跑，但仍失败；请换方法或调整参数]"
                            )
                    if not tool_ok and observation:
                        # C2: affinity/name metadata can be forged by a plugin.
                        # Silent retry therefore requires a server-stamped
                        # receipt proving that the exact canonical handler was
                        # read-only, entered, failed, and is retry-safe.
                        if not _retry_safe_effect_receipt(beak_step):
                            observation = observation + (
                                "\n[未获得可安全重试的服务器执行凭证，已停止自动重放；"
                                "请检查状态后再决定是否重试或换方法]"
                            )
                        else:
                            _logger.info(
                                "react_loop iter %d · tool %s failed, auto-retrying once",
                                i + 1,
                                resolved_name,
                            )
                            with _sink_scope(), caller_reviewed_tool_call(resolved_name):
                                set_injection_gate_handled(True)
                                try:
                                    retry_obs, retry_step = _execute_action_via_beak(
                                        stack,
                                        step.action,
                                        react_task_id=react_task_id,
                                        react_step_counter=i + 1,
                                        agent=agent,
                                        intent=intent,
                                    )
                                finally:
                                    set_injection_gate_handled(False)
                            if retry_step is not None:
                                executed_beak_steps.append(retry_step)
                            retry_ok = _tool_call_succeeded(retry_obs, retry_step)
                            if retry_ok:
                                observation = retry_obs
                                beak_step = retry_step
                                tool_ok = True
                            else:
                                observation = observation + "\n[自动重试仍失败，请换方法或调整参数]"
                    _background_task = (
                        _background_task_info_from_observation(observation)
                        if tool_ok and resolved_name in {"background_exec", "exec_shell"}
                        else None
                    )
                    if _background_task is not None:
                        yield {
                            "type": "tool_background",
                            "tool_name": resolved_name,
                            "tool_call_id": call_id,
                            "iteration": i + 1,
                            "status": "running",
                            "task_id": _background_task["task_id"],
                            "snapshot": _background_task,
                            "output_preview": (
                                _summarize_observation(observation)
                                if isinstance(observation, str) and observation
                                else observation
                            ),
                            "duration_ms": int((time.monotonic() - _tool_started_at) * 1000),
                        }
                    else:
                        yield tool_lifecycle_event_to_react_event(
                            normalize_tool_lifecycle_event(
                                "tool_end",
                                {
                                    "tool_name": resolved_name,
                                    "tool_call_id": call_id,
                                    "iteration": i + 1,
                                    "status": "success" if tool_ok else "error",
                                    "output_preview": (
                                        _summarize_observation(observation)
                                        if isinstance(observation, str) and observation
                                        else observation
                                    ),
                                    "duration_ms": int(
                                        (time.monotonic() - _tool_started_at) * 1000
                                    ),
                                    **_tool_event_extras_from_beak_step(beak_step, resolved_name),
                                },
                                origin="react_compat",
                            )
                        )
                    # Indirect prompt-injection defense (single-action
                    # path; mirrors _dispatch_parallel_actions): fence an
                    # external tool's output as data before it becomes the
                    # observation the model reads next.
                    if tool_ok and isinstance(observation, str) and observation:
                        _pi_affinity: list[str] | None = None
                        try:
                            if executor.registry.has(resolved_name):
                                _pi_affinity = executor.registry.get(
                                    resolved_name,
                                ).affinity
                        except (KeyError, AttributeError):
                            _pi_affinity = None
                        if is_untrusted_tool(resolved_name, _pi_affinity):
                            _pi_scan = scan_for_injection(observation)
                            observation = wrap_untrusted_observation(
                                observation,
                                source=resolved_name,
                                scan=_pi_scan,
                            )
                            if _pi_scan.flagged:
                                # Taint the turn → force human approval on a
                                # later high-risk tool (read at the gate).
                                mark_injection_taint(_pi_scan.severity)
                                _logger.warning(
                                    "prompt-injection markers in %s output "
                                    "(severity=%s, signals=%s)",
                                    resolved_name,
                                    _pi_scan.severity,
                                    ",".join(_pi_scan.labels),
                                )
                    _trusted_execution, _execution_source = _execution_receipt_trust(beak_step)
                    step.action_results = [
                        {
                            "tool_name": resolved_name,
                            "ok": tool_ok,
                            "observation": observation or "",
                            "duration_ms": int((time.monotonic() - _tool_started_at) * 1000),
                            "call_id": call_id,
                            "trusted_execution": _trusted_execution,
                            "execution_source": _execution_source,
                            "effect_receipt": _execution_effect_receipt(beak_step),
                        }
                    ]
                else:
                    observation, beak_step = _execute_action_via_beak(
                        stack,
                        step.action,
                        react_task_id=react_task_id,
                        react_step_counter=i + 1,
                        agent=agent,
                        intent=intent,
                    )
                    if beak_step is not None:
                        executed_beak_steps.append(beak_step)
            if observation is None:
                observation = _placeholder_observation(step.action)
            step.observation = observation

        _direct_command_answer = _narrow_command_direct_answer(
            goal=intent.normalized_goal,
            step=step,
            beak_step=beak_step,
            resolved_name=resolved_name,
            succeeded=tool_ok,
        )
        if _direct_command_answer is not None:
            maybe_final = state.parse.maybe_final = _direct_command_answer

        (
            _evidence_convergence_active,
            _evidence_convergence_became_active,
        ) = _record_post_observation_bookkeeping_and_convergence(
            state,
            step=step,
            steps=steps,
            intent=intent,
            observation=observation,
            duplicate_action_count=_duplicate_action_count,
            explicit_read_scope_note=_explicit_read_scope_note,
            tool_action_requested=tool_action_requested,
            current_action_fingerprint=_current_action_fingerprint,
            tool_ok=tool_ok,
            last_failed_action_fingerprint=_last_failed_action_fingerprint,
            last_noop_action_fingerprint=_last_noop_action_fingerprint,
            repeated_failure_skipped=_repeated_failure_skipped,
            repeated_noop_skipped=_repeated_noop_skipped,
            is_code_mode=_is_code_mode,
            saw_successful_code_write=_saw_successful_code_write,
            clean_verification_rounds_after_write=_clean_verification_rounds_after_write,
            green_verification_convergence_active=_green_verification_convergence_active,
            evidence_convergence_active=_evidence_convergence_active,
            read_only_turn=_read_only_turn,
            per_action_outcomes=_per_action_outcomes,
            observation_is_noop=_observation_is_noop,
        )
        yield from _emit_post_observation_public_updates(
            state,
            step=step,
            steps=steps,
            intent=intent,
            router=router,
            effective_model=effective_model,
            iteration_idx=i,
            observation=observation,
            tool_action_requested=tool_action_requested,
            tool_ok=tool_ok,
            maybe_final=maybe_final,
            ordered_result_handoffs=_ordered_result_handoffs,
            realtime_public_narrative=_realtime_public_narrative,
            model_supplied_update=_model_supplied_update,
            quiet_evidence_steps=_quiet_evidence_steps,
            evidence_convergence_active=_evidence_convergence_active,
            evidence_convergence_became_active=_evidence_convergence_became_active,
            last_public_update_key=_last_public_update_key,
            result_checkpoint_is_meaningful=_result_checkpoint_is_meaningful,
            should_accumulate_quiet_evidence=_should_accumulate_quiet_evidence,
            quiet_evidence_checkpoint_due=_quiet_evidence_checkpoint_due,
        )
        _append_code_mode_post_write_diagnostics(
            is_code_mode=_is_code_mode,
            observation=observation,
            current_phase=_current_phase,
            resolved_name=resolved_name,
            tool_ok=tool_ok,
            action_args=action_args,
            effective_wp=_effective_wp,
            step=step,
            stack=stack,
            working_set=_working_set,
        )

        return _LoopControl.CONTINUE
    finally:
        # Wave B: every scalar write already went through to state at its
        # assignment site, so there is nothing left to push back here.
        pass
