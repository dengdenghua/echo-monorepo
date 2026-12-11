"""Private helper functions for ``ToolExecutor.execute_step``."""

from __future__ import annotations

import contextlib
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from runtime.core.nerves.hooks import HookManager

from runtime.execution.misc.file_write_leases import (
    record_file_write_snapshot,
)
from runtime.execution.tool_engine._executor_dispatch import (
    _canonical_execution_provenance,
    _canonicalize_terminal_status,
    _dispatch_skill_handler,
    _runtime_automation_gate,
)
from runtime.execution.tool_engine._executor_fileops import (
    _apply_pre_tool_hook,
    _emit_file_op_from_step,
    _extract_path,
    _try_read_pre_content,
)
from runtime.execution.tool_engine._executor_helpers import (
    _check_capability_permission,
    _check_task_capability_permission,
    _current_execution_policy_context,
    _emit_skill_metrics,
    _extract_token_usage,
    _hash_output,
    _make_reject_step,
    _mark_task_waiting_approval,
    _notify_budget_warnings,
    _record_session_budget,
    _record_successful_read,
)
from runtime.execution.tool_engine.effect_receipts import (
    EffectResolution,
    ToolEffectReceiptIndex,
    build_server_effect_receipt,
)
from runtime.execution.tool_engine.skill_gate import antigen_for
from runtime.platform.models import (
    ArmId,
    Budget,
    CostEntry,
    ExecutionResult,
    ExecutionStatus,
    InsufficientBudget,
    SkillId,
    Step,
    TaskId,
    ToolCall,
)
from runtime.platform.process.utils import safe_repr as _safe_repr
from runtime.safety.auth import strip_model_controlled_overrides
from runtime.safety.governance import (
    GovernanceOutcome,
    build_execution_instruction,
)


@dataclass(frozen=True)
class _StepIdentity:
    """Immutable step identifiers shared across pre- and post-dispatch helpers."""

    step_id: int
    node_id: str
    sucker_id: SkillId
    caller: str
    task_id: TaskId
    arm_id: ArmId
    actor: str | None
    span: Any


@dataclass
class _PreparedStep:
    """Validated skill, stripped args, ToolCall, and signature before policy gates."""

    args: dict[str, Any]
    stripped_overrides: list[str]
    skill: Any
    predicted_cost: CostEntry | None
    call: ToolCall
    sig: Any


def _best_effort_notify(kind: str, details: dict[str, Any]) -> None:
    """Emit a monitoring hook notification without letting hook errors escape."""
    try:
        from runtime.platform.process.session import current_session as _cs
        from runtime.safety.hooks.runner import dispatch_notification

        dispatch_notification(kind=kind, details=details, session=_cs())
    except (TypeError, ValueError, AttributeError):  # noqa: BLE001
        pass


def _reject_step(
    ident: _StepIdentity,
    journal: Any,
    call: ToolCall,
    sig: Any,
    status: ExecutionStatus,
    reason: str | None,
    *,
    immune_reason: str | None = None,
    span_attrs: dict[str, Any] | None = None,
    waiting: tuple[str, dict[str, Any]] | None = None,
) -> Step:
    """Shared deny epilogue for the pre-dispatch gates.

    Order is part of the contract: task metadata first (the approval panel reads
    it), then the immune journal line, then span attributes, then the persisted
    reject step. ``immune_reason=None`` skips the immune write for gates that
    are not immunity verdicts (e.g. injection taint).
    """
    if waiting is not None:
        _mark_task_waiting_approval(
            str(ident.sucker_id),
            waiting[0],
            metadata_patch=waiting[1],
        )
    if immune_reason is not None:
        journal.write_immune(
            verdict="reject",
            signature=sig,
            task_id=ident.task_id,
            arm_id=ident.arm_id,
            actor=ident.actor,
            reason=immune_reason,
        )
        ident.span.set_attribute("echo.immunity.verdict", "reject")
    for attr_key, attr_value in (span_attrs or {}).items():
        ident.span.set_attribute(attr_key, attr_value)
    protocol_tags: list[str] = []
    if waiting is not None and bool(waiting[1].get("approval_required")):
        protocol_tags.extend(("waiting_user", "approval_required"))
    step = _make_reject_step(
        ident.step_id,
        ident.node_id,
        call,
        status,
        reason or "",
        protocol_tags=protocol_tags,
    )
    journal.write_step(ident.task_id, ident.arm_id, step, actor=ident.actor)
    return step


def _prepare_and_check_availability(
    ident: _StepIdentity,
    *,
    registry: Any,
    immunity: Any,
    journal: Any,
    args: dict[str, Any],
    predicted_cost: CostEntry | None,
) -> tuple[_PreparedStep | None, Step | None]:
    """Strip unsafe overrides, verify skill availability, and build the ToolCall."""
    # Drop model-controllable privilege-escalation flags before the args reach
    # the ToolCall record, the journal, or ``handler(**args)``.
    args, stripped_overrides = strip_model_controlled_overrides(args)
    if stripped_overrides:
        ident.span.set_attribute(
            "echo.args.stripped_overrides",
            ",".join(stripped_overrides),
        )

    skill = registry.get(ident.sucker_id)
    if not registry.is_enabled(ident.sucker_id):
        call = ToolCall(
            caller=ident.caller,
            sucker_id=ident.sucker_id,
            args=args,
            predicted_cost=predicted_cost,
        )
        step = _make_reject_step(
            ident.step_id,
            ident.node_id,
            call,
            "failed",
            f"skill disabled: {ident.sucker_id}",
        )
        journal.write_step(ident.task_id, ident.arm_id, step, actor=ident.actor)
        ident.span.set_attribute("echo.skill.disabled", True)
        return None, step

    runtime_disabled, disabled_group = _runtime_automation_gate(str(ident.sucker_id))
    if runtime_disabled:
        call = ToolCall(
            caller=ident.caller,
            sucker_id=ident.sucker_id,
            args=args,
            predicted_cost=predicted_cost,
        )
        step = _make_reject_step(
            ident.step_id,
            ident.node_id,
            call,
            "failed",
            f"automation capability disabled: {disabled_group}",
        )
        journal.write_step(ident.task_id, ident.arm_id, step, actor=ident.actor)
        ident.span.set_attribute("echo.skill.disabled", True)
        ident.span.set_attribute(
            "echo.skill.disabled_group",
            disabled_group or "",
        )
        return None, step

    # Auto-fill predicted_cost from adaptive immunity baseline when the caller
    # doesn't supply one so TrustEngine.check() runs anomaly detection.
    if predicted_cost is None and immunity.adaptive is not None:
        predicted_cost = immunity.adaptive.predict(str(ident.sucker_id))

    call = ToolCall(
        caller=ident.caller,
        sucker_id=ident.sucker_id,
        args=args,
        predicted_cost=predicted_cost,
    )
    sig = antigen_for(skill)
    return (
        _PreparedStep(
            args=args,
            stripped_overrides=stripped_overrides,
            skill=skill,
            predicted_cost=predicted_cost,
            call=call,
            sig=sig,
        ),
        None,
    )


def _evaluate_policy_and_hooks(
    ident: _StepIdentity,
    prepared: _PreparedStep,
    *,
    journal: Any,
    trusted_browser_loopback: bool,
    evaluate_policy_fn: Callable[..., Any],
) -> Step | None:
    """Run host contract, pre-tool hook, read-only audit, and governance checks."""
    from runtime.execution.misc.skill_policy import audit_read_only_tool_denial
    from runtime.execution.request import current_execution_request
    from runtime.platform.process.session import current_session

    policy_session = current_session()
    host_request = current_execution_request()
    if (
        host_request is not None
        and host_request.task.allowed_tools is not None
        and str(ident.sucker_id) not in host_request.task.allowed_tools
    ):
        return _reject_step(
            ident,
            journal,
            prepared.call,
            prepared.sig,
            "failed",
            "tool is outside the host execution contract",
        )

    cancel_reason, args, call, stripped_overrides = _apply_pre_tool_hook(
        ident.sucker_id,
        prepared.args,
        prepared.call,
        ident.caller,
        policy_session,
        trusted_browser_loopback,
        prepared.stripped_overrides,
        ident.span,
    )
    prepared.args = args
    prepared.call = call
    prepared.stripped_overrides = stripped_overrides
    if cancel_reason is not None:
        return _reject_step(
            ident,
            journal,
            prepared.call,
            prepared.sig,
            "failed",
            f"hook_cancel: {cancel_reason}",
            span_attrs={"echo.hook.cancelled": cancel_reason},
        )

    policy_context = getattr(policy_session, "metadata", None) or {}
    audit_denial = audit_read_only_tool_denial(
        ident.sucker_id,
        prepared.args,
        context=policy_context,
    )
    if audit_denial is not None:
        return _reject_step(
            ident,
            journal,
            prepared.call,
            prepared.sig,
            "failed",
            audit_denial,
            span_attrs={
                "echo.audit_read_only.blocked": True,
                "echo.audit_read_only.tool": str(ident.sucker_id),
            },
        )

    governance = evaluate_policy_fn(
        build_execution_instruction(
            instruction_id=f"{ident.task_id}:{ident.arm_id}:{ident.step_id}:{ident.sucker_id}",
            tool_name=str(ident.sucker_id),
            caller=ident.caller,
            args=prepared.args,
            rewritten_fields=tuple(prepared.stripped_overrides),
        ),
        context=_current_execution_policy_context(),
        task_capability=_check_task_capability_permission(ident.sucker_id),
        capability=_check_capability_permission(prepared.skill),
    )
    governance_payload = governance.to_dict()
    ident.span.set_attribute("echo.governance.outcome", governance.outcome.value)
    ident.span.set_attribute("echo.governance.gate", governance.gate)
    ident.span.set_attribute("echo.governance.risk", governance.instruction.risk.level)
    ident.span.set_attribute("echo.governance.taint", governance.instruction.taint)

    if governance.may_execute:
        return None

    reject_reason = governance.reason
    if governance.gate == "injection_taint":
        reject_reason = f"injection_taint_block: {reject_reason}"

    span_attrs: dict[str, Any] = {
        "echo.governance.blocked": True,
        "echo.governance.reason": governance.reason,
    }
    waiting: tuple[str, dict[str, Any]] | None = None
    immune_reason: str | None = None

    if governance.gate == "task_capability":
        immune_reason = governance.reason
        span_attrs["echo.task_capability.blocked"] = governance.reason
        waiting = (
            governance.reason,
            {
                "approval_required": False,
                "approval_denied": True,
                "approval_action": "capability_denied",
                "capability_denied": True,
                "capability_denial_reason": governance.reason,
                "governance_decision": governance_payload,
            },
        )
    elif governance.gate == "approval":
        immune_reason = governance.reason
        span_attrs["echo.executor_approval.blocked"] = True
        span_attrs["echo.executor_approval.action"] = governance.approval_action
        waiting = (
            governance.reason,
            {
                "approval_required": governance.requires_approval,
                "approval_denied": governance.outcome is GovernanceOutcome.DENY,
                "approval_action": governance.approval_action,
                "executor_approval": governance_payload,
                "governance_decision": governance_payload,
            },
        )
    elif governance.gate == "capability":
        immune_reason = governance.reason
        span_attrs["echo.capability.blocked"] = governance.reason
    elif governance.gate == "injection_taint":
        span_attrs["echo.injection.blocked"] = governance.reason

    return _reject_step(
        ident,
        journal,
        prepared.call,
        prepared.sig,
        "immune_reject",
        reject_reason,
        immune_reason=immune_reason,
        span_attrs=span_attrs,
        waiting=waiting,
    )


def _check_immunity_and_budget(
    ident: _StepIdentity,
    prepared: _PreparedStep,
    *,
    immunity: Any,
    journal: Any,
    budget: Budget,
) -> tuple[Any, CostEntry, Any, Step | None]:
    """Run immunity check and reserve budget, returning a rejected Step on block."""
    report = immunity.check(prepared.call, prepared.sig)
    journal.write_immune(
        verdict=report.verdict,
        signature=prepared.sig,
        task_id=ident.task_id,
        arm_id=ident.arm_id,
        actor=ident.actor,
        reason=report.reason,
    )
    ident.span.set_attribute("echo.immunity.verdict", report.verdict)

    if report.verdict == "reject":
        step = _make_reject_step(ident.step_id, ident.node_id, prepared.call, "immune_reject")
        journal.write_step(ident.task_id, ident.arm_id, step, actor=ident.actor)
        _best_effort_notify(
            "immune_reject",
            {
                "task_id": str(ident.task_id),
                "arm_id": str(ident.arm_id),
                "sucker_id": str(ident.sucker_id),
                "trusted_source": prepared.skill.trusted_source,
                "reason": report.reason or "",
            },
        )
        return report, CostEntry(), None, step

    est = prepared.predicted_cost or CostEntry(tokens_in=100, tokens_out=100, usd=0.001)
    try:
        reservation = budget.reserve(est)
    except InsufficientBudget as e:
        step = _make_reject_step(
            ident.step_id, ident.node_id, prepared.call, "circuit_broken", str(e)
        )
        journal.write_step(ident.task_id, ident.arm_id, step, actor=ident.actor)
        journal.write_budget(
            "budget_squirt",
            task_id=ident.task_id,
            actor=ident.actor,
            reason=str(e),
        )
        _best_effort_notify(
            "budget_squirt",
            {
                "task_id": str(ident.task_id),
                "arm_id": str(ident.arm_id),
                "sucker_id": str(ident.sucker_id),
                "reason": str(e),
                "usd_spent": budget.usd_spent,
                "tokens_spent": budget.tokens_spent,
            },
        )
        return report, est, None, step

    return report, est, reservation, None


def _run_legacy_pre_hook(
    ident: _StepIdentity,
    prepared: _PreparedStep,
    *,
    hooks: HookManager | None,
    budget: Budget,
    reservation: Any,
    journal: Any,
) -> tuple[ExecutionResult | None, str | None, Step | None]:
    """Execute legacy pre-hook if configured; return replacement or blocked Step."""
    if hooks is None:
        return None, None, None
    from runtime.core.nerves.hooks import HookContext, HookError

    pre_ctx = HookContext(
        phase="pre",
        task_id=ident.task_id,
        arm_id=ident.arm_id,
        sucker_id=ident.sucker_id,
        node_id=ident.node_id,
        step_id=ident.step_id,
        call=prepared.call.model_copy(deep=True),
        result=None,
    )
    try:
        pre_out = hooks.run_pre(pre_ctx)
        if pre_out is not None and pre_out.replace_with is not None:
            return pre_out.replace_with, "legacy_pre_hook_replaced", None
    except HookError as he:
        budget.commit(reservation, CostEntry())
        journal.write_budget("budget_commit", task_id=ident.task_id, actor=ident.actor)
        step = _make_reject_step(
            ident.step_id,
            ident.node_id,
            prepared.call,
            "failed",
            reason=f"hook_block: {he.reason}",
        )
        journal.write_step(ident.task_id, ident.arm_id, step, actor=ident.actor)
        ident.span.set_attribute("echo.hook.blocked", he.reason)
        return None, None, step
    return None, None, None


@dataclass
class _DispatchOutcome:
    """Normalized execution output and timing returned by ``_dispatch_and_canonicalize``."""

    args: dict[str, Any]
    output: Any = None
    status: ExecutionStatus = "success"
    error_type: str | None = None
    stderr_tags: list[str] | None = None
    latency_ms: float = 0.0
    handler_executed: bool = False
    effect_resolution: EffectResolution | None = None
    pre_content: str | None = None
    pre_exists: bool = False
    recovered_step: Step | None = None


def _dispatch_and_canonicalize(
    ident: _StepIdentity,
    prepared: _PreparedStep,
    *,
    pre_result: ExecutionResult | None,
    effect_attempt: str | None,
    budget: Budget,
    reservation: Any,
    journal: Any,
    immunity: Any,
    coordination_service: Any,
    effect_receipt_index: ToolEffectReceiptIndex | None,
) -> _DispatchOutcome:
    """Capture pre-write file state, invoke skill handler (or pre_result), and canonicalize."""
    args = prepared.args
    skill = prepared.skill
    pre_content: str | None = None
    pre_exists = False
    if "file" in (skill.affinity or []):
        pre_path = _extract_path(args, None)
        if pre_path:
            with contextlib.suppress(OSError, ValueError):
                pre_exists = Path(pre_path).is_file()
        pre_content = _try_read_pre_content(pre_path)
    t0 = time.monotonic()

    handler_executed = False
    effect_resolution: EffectResolution | None = None
    lease_target: Path | None = None
    write_session: Any = None
    if pre_result is not None:
        output = pre_result.output
        status = pre_result.status
        error_type = pre_result.error_type
        stderr_tags = list(pre_result.stderr_tags) + ["pre_hook_replaced"]
    else:
        outcome = _dispatch_skill_handler(
            skill=skill,
            sucker_id=ident.sucker_id,
            args=args,
            caller=ident.caller,
            task_id=ident.task_id,
            arm_id=ident.arm_id,
            step_id=ident.step_id,
            node_id=ident.node_id,
            call=prepared.call,
            actor=ident.actor,
            effect_attempt=effect_attempt,
            budget=budget,
            reservation=reservation,
            journal=journal,
            immunity=immunity,
            coordination_service=coordination_service,
            effect_receipt_index=effect_receipt_index,
            span=ident.span,
        )
        if outcome.recovered_step is not None:
            return _DispatchOutcome(args=args, recovered_step=outcome.recovered_step)
        args = outcome.args
        output = outcome.output
        status = outcome.status
        error_type = outcome.error_type
        stderr_tags = outcome.stderr_tags
        handler_executed = outcome.handler_executed
        effect_resolution = outcome.effect_resolution
        lease_target = outcome.lease_target
        write_session = outcome.write_session

    status, error_type, stderr_tags = _canonicalize_terminal_status(
        status, error_type, stderr_tags, output, ident.span
    )
    if handler_executed and status == "success":
        if lease_target is not None and not (isinstance(output, dict) and output.get("error")):
            record_file_write_snapshot(write_session, lease_target)
        _record_successful_read(str(ident.sucker_id), args, output)

    latency_ms = (time.monotonic() - t0) * 1000
    return _DispatchOutcome(
        args=args,
        output=output,
        status=status,
        error_type=error_type,
        stderr_tags=stderr_tags,
        latency_ms=latency_ms,
        handler_executed=handler_executed,
        effect_resolution=effect_resolution,
        pre_content=pre_content,
        pre_exists=pre_exists,
    )


def _commit_budget_and_run_post_hooks(
    ident: _StepIdentity,
    *,
    call: ToolCall,
    args: dict[str, Any],
    output: Any,
    status: ExecutionStatus,
    error_type: str | None,
    stderr_tags: list[str],
    latency_ms: float,
    est: CostEntry,
    budget: Budget,
    reservation: Any,
    immunity: Any,
    journal: Any,
    hooks: HookManager | None,
    receipt_rewrite_source: str | None,
    apply_post_write_diagnostics_fn: Callable[..., ExecutionResult],
) -> tuple[ExecutionResult, CostEntry, str | None]:
    """Commit budget/immunity cost, construct ExecutionResult, and run post hooks."""
    real_in, real_out = _extract_token_usage(output)
    if real_in > 0 or real_out > 0:
        actual_cost = CostEntry(
            tokens_in=real_in,
            tokens_out=real_out,
            usd=est.usd,
            latency_ms=latency_ms,
        )
    else:
        actual_cost = CostEntry(
            tokens_in=est.tokens_in,
            tokens_out=est.tokens_out,
            usd=est.usd,
            latency_ms=latency_ms,
        )
    budget.commit(reservation, actual_cost)
    learn = getattr(immunity, "learn", None)
    if callable(learn):
        with contextlib.suppress(Exception):
            learn(
                call,
                latency_ms=latency_ms,
                tokens=float(actual_cost.tokens_in + actual_cost.tokens_out),
            )
    journal.write_budget(
        "budget_commit",
        task_id=ident.task_id,
        actor=ident.actor,
        cost=actual_cost,
    )
    _notify_budget_warnings(budget, ident.task_id, ident.arm_id)

    result = ExecutionResult(
        call_id=call.call_id,
        status=status,
        output=_safe_repr(output),
        output_hash=_hash_output(output),
        error_type=error_type,
        stderr_tags=stderr_tags,
        cost=actual_cost,
    )

    try:
        from runtime.platform.process.session import current_session as _cs2
        from runtime.safety.hooks.runner import dispatch_post_tool

        post_decision = dispatch_post_tool(
            sucker_id=str(ident.sucker_id),
            args=args,
            output=output,
            success=(status == "success"),
            session=_cs2(),
        )
        if post_decision.modified_output is not None:
            receipt_rewrite_source = "public_post_tool_rewritten"
            result = ExecutionResult(
                call_id=call.call_id,
                status=status,
                output=_safe_repr(post_decision.modified_output),
                output_hash=_hash_output(post_decision.modified_output),
                error_type=error_type,
                stderr_tags=stderr_tags + ["post_hook_rewrote"],
                cost=actual_cost,
            )
    except (TypeError, ValueError, RuntimeError):  # noqa: BLE001
        pass

    if status != "success":
        try:
            from runtime.platform.process.session import current_session as _cs3
            from runtime.safety.hooks.runner import dispatch_post_tool_failure

            dispatch_post_tool_failure(
                sucker_id=str(ident.sucker_id),
                args=args,
                error=(result.error_type if isinstance(result.error_type, str) else ""),
                session=_cs3(),
            )
        except (TypeError, ValueError, RuntimeError):  # noqa: BLE001
            pass

    result = apply_post_write_diagnostics_fn(
        result,
        status=status,
        sucker_id=ident.sucker_id,
        args=args,
        output=output,
    )

    if hooks is not None:
        from runtime.core.nerves.hooks import HookContext

        post_ctx = HookContext(
            phase="post",
            task_id=ident.task_id,
            arm_id=ident.arm_id,
            sucker_id=ident.sucker_id,
            node_id=ident.node_id,
            step_id=ident.step_id,
            call=call.model_copy(deep=True),
            result=result,
        )
        post_out = hooks.run_post(post_ctx)
        if post_out is not None and post_out.replace_with is not None:
            result = post_out.replace_with
            receipt_rewrite_source = "legacy_post_hook_replaced"

    return result, actual_cost, receipt_rewrite_source


def _finalize_and_record_step(
    ident: _StepIdentity,
    *,
    skill: Any,
    call: ToolCall,
    args: dict[str, Any],
    output: Any,
    status: ExecutionStatus,
    error_type: str | None,
    latency_ms: float,
    report: Any,
    result: ExecutionResult,
    actual_cost: CostEntry,
    handler_executed: bool,
    receipt_rewrite_source: str | None,
    effect_resolution: EffectResolution | None,
    effect_receipt_index: ToolEffectReceiptIndex | None,
    budget_tracker: Any,
    journal: Any,
    pre_content: str | None,
    pre_exists: bool,
) -> Step:
    """Stamp provenance, finish effect receipt, record metrics/file_op, and persist Step."""
    trusted_execution, execution_source = _canonical_execution_provenance(
        skill,
        handler_executed=handler_executed,
        receipt_rewrite_source=receipt_rewrite_source,
    )
    result = result.model_copy(
        update={
            "trusted_execution": trusted_execution,
            "execution_source": execution_source,
            "effect_receipt": build_server_effect_receipt(
                skill=skill,
                call_id=call.call_id,
                handler_executed=handler_executed,
                result_status=str(result.status),
                resolution=effect_resolution,
                receipt_rewrite_source=receipt_rewrite_source,
            ),
        }
    )
    step = Step(
        step_id=ident.step_id,
        node_id=ident.node_id,
        action=call,
        result=result,
        immune_verdict=report.verdict,
    )
    if effect_resolution is not None and effect_receipt_index is not None:
        effect_receipt_index.finish(effect_resolution, step)

    _emit_skill_metrics(ident.sucker_id, status, latency_ms, error_type)
    _record_session_budget(budget_tracker, actual_cost)

    affinity = set(skill.affinity or [])
    if (
        status == "success"
        and "file" in affinity
        and affinity & {"write", "edit", "delete", "dangerous"}
    ):
        with contextlib.suppress(Exception):
            _emit_file_op_from_step(
                journal=journal,
                skill=skill,
                args=args,
                output=output,
                task_id=ident.task_id,
                arm_id=ident.arm_id,
                actor=ident.actor,
                pre_content=pre_content,
                pre_exists=pre_exists,
            )
            if isinstance(output, dict) and output.get("diff_preview"):
                result = result.model_copy(
                    update={
                        "output": _safe_repr(output),
                        "output_hash": _hash_output(output),
                    }
                )
                step = step.model_copy(update={"result": result})

    journal.write_step(ident.task_id, ident.arm_id, step, actor=ident.actor)
    ident.span.set_attribute("echo.execution.status", status)
    ident.span.set_attribute("echo.execution.latency_ms", latency_ms)
    return step
