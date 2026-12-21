"""Dispatch, pre-flight safety, terminal canonicalization, and post-write helpers for ToolExecutor."""

from __future__ import annotations

import inspect
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from runtime.execution.misc.file_write_leases import (
    FileWriteLeaseConflict,
    WorkspaceContentDriftConflict,
    acquire_file_write_lease,
    verify_file_unchanged_since_read,
)
from runtime.execution.native_checkpoint import native_execution
from runtime.execution.tool_engine._executor_fileops import _extract_path
from runtime.execution.tool_engine._executor_helpers import (
    _READ_BEFORE_WRITE_TOOLS,
    ReadBeforeWriteRequired,
    _call_handler_with_transient_retry,
    _declared_write_scope_violation,
    _file_write_lease_owner,
    _file_write_lease_target,
    _prepare_scoped_args,
    _read_before_write_violation,
    _resolve_workspace_for_diagnostics,
    _validate_output,
)
from runtime.execution.tool_engine.effect_receipts import (
    EffectResolution,
    ToolEffectReceiptIndex,
    is_side_effecting,
    recovered_effect_step,
    should_refresh_read_result,
)
from runtime.execution.tool_engine.skill_gate import (
    canonical_tool_path,
    file_safety_target,
    use_trust_engine,
)
from runtime.execution.tool_engine.tool_protocol import output_signals_error
from runtime.platform.models import (
    ArmId,
    Budget,
    CostEntry,
    ExecutionResult,
    ExecutionStatus,
    SkillId,
    Step,
    TaskId,
    ToolCall,
)
from runtime.safety.auth import TrustEngine, check_file_write
from runtime.safety.validation.prompt_injection import (
    is_untrusted_tool,
    mark_injection_taint,
    scan_for_injection,
)

_AUTOMATION_SKILL_GROUPS = frozenset({"browser", "browser_act", "computer"})


def _runtime_automation_gate(skill_id: str) -> tuple[bool, str | None]:
    """Re-check mutable automation opt-outs at dispatch time.

    Registration-time filtering keeps disabled tools out of new prompts. This
    second gate closes the restart window for already-built registries and
    already-running turns: switching automation off takes effect on the very
    next tool call, even though switching it back on still requires rebuilding
    the tool catalog.
    """

    from runtime.execution.all_skills import skill_group

    group = skill_group(skill_id)
    if group not in _AUTOMATION_SKILL_GROUPS:
        return False, group
    from runtime.platform.runtime_policy.capabilities import load as load_capabilities

    return group in load_capabilities().disabled_skill_groups(), group


def _canonical_execution_provenance(
    skill: Any,
    *,
    handler_executed: bool,
    receipt_rewrite_source: str | None = None,
) -> tuple[bool, str]:
    """Classify the exact Skill handler captured for this execution.

    Registry names and metadata are replaceable. Object identity of the
    canonical built-in handler is the sealed fact a same-name plugin cannot
    forge, and using the already-captured ``skill`` closes the lookup/call
    race.  Handler identity alone is insufficient, however: a pre hook can
    bypass the handler and a post hook can replace the receipt later consumed
    by environment-gap classification.  Both cases fail closed.
    """

    if not handler_executed:
        return False, receipt_rewrite_source or "handler_not_executed"
    if receipt_rewrite_source is not None:
        return False, receipt_rewrite_source

    tool_name = str(getattr(skill, "skill_id", "") or getattr(skill, "name", ""))
    if tool_name not in {"exec_shell", "format_code", "lint_check", "run_tests"}:
        return False, "registered_noncanonical"

    from runtime.execution.suckers._write_skills_exec import _exec_shell
    from runtime.execution.suckers._write_skills_quality import (
        _format_code,
        _lint_check,
        _run_tests,
    )

    canonical_handlers = {
        "exec_shell": _exec_shell,
        "format_code": _format_code,
        "lint_check": _lint_check,
        "run_tests": _run_tests,
    }
    expected = canonical_handlers.get(tool_name)
    if expected is not None and getattr(skill, "handler", None) is expected:
        return True, "canonical_builtin"
    return False, "registered_noncanonical"


@dataclass
class _DispatchedCallOutcome:
    """Result bundle produced by ``_dispatch_skill_handler`` for ``execute_step``."""

    args: dict[str, Any]
    output: Any
    status: ExecutionStatus
    error_type: str | None
    stderr_tags: list[str]
    handler_executed: bool
    effect_resolution: EffectResolution | None = None
    lease_target: Path | None = None
    write_session: Any = None
    recovered_step: Step | None = None


def _run_pre_dispatch_safety_checks(
    skill: Any,
    sucker_id: SkillId,
    args: dict[str, Any],
) -> dict[str, Any]:
    """Scope args and enforce declared write scope, read-before-write, and file-safety gates."""
    # Session injection + workspace-scope defaulting and
    # enforcement. Raises PermissionError inside caller try
    # so scope escapes map to the same except branch as
    # every other file-safety denial.
    scoped_args = _prepare_scoped_args(skill, sucker_id, args)
    write_scope_reason = _declared_write_scope_violation(
        skill,
        sucker_id,
        scoped_args,
    )
    if write_scope_reason is not None:
        raise PermissionError(write_scope_reason)
    read_guard_reason = _read_before_write_violation(
        str(sucker_id),
        scoped_args,
    )
    if read_guard_reason is not None:
        raise ReadBeforeWriteRequired(
            read_guard_reason,
            target_path=canonical_tool_path(scoped_args),
        )
    # Credential-file denylist. Write scope decides
    # *where* a skill may write; this decides *what it may
    # never name* — .env, id_rsa, ~/.ssh/*, /etc/shadow,
    # etc. — regardless of scope. A sandbox-scoped write to
    # a `.env` is in-scope yet still a credential write, so
    # this layer is complementary, not redundant.
    fs_target = file_safety_target(skill, scoped_args)
    if fs_target is not None:
        fs_verdict = check_file_write(fs_target)
        if not fs_verdict.allow:
            raise PermissionError(
                f"write skill {sucker_id!r} blocked by file-safety: {fs_verdict.reason}"
            )
    return scoped_args


def _invoke_skill_handler_with_coordination(
    *,
    coordination_service: Any,
    immunity: TrustEngine,
    skill: Any,
    args: dict[str, Any],
    allow_retry: bool,
    lease_target: Path | None,
    write_session: Any,
    executed_flag: list[bool],
) -> tuple[Any, list[str]]:
    """Invoke ``skill.handler`` inside resource/file coordination locks and ambient trust."""

    def _invoke_captured_handler(**handler_args: Any) -> Any:
        from runtime.execution.tool_engine.coordination_guard import (
            coordinated_resource,
            coordination_scope,
        )
        from runtime.platform.io.file_coordination import coordinate_file_mutations

        # Hold inside the actual worker: a timeout must not release
        # a device while the timed-out handler is still operating it.
        with (
            coordination_scope(coordination_service),
            coordinated_resource(coordination_service, skill),
            coordinate_file_mutations([lease_target] if lease_target else []),
        ):
            # Recheck after entering the physical mutation boundary:
            # a sync/editor write could race the earlier inspection.
            if lease_target is not None:
                verify_file_unchanged_since_read(write_session, lease_target)
            executed_flag[0] = True
            result = skill.handler(**handler_args)
            if inspect.isawaitable(result):
                from runtime.execution.jobs._async_bridge import run_coro_sync

                result = run_coro_sync(result)
            return result

    with use_trust_engine(immunity):
        return _call_handler_with_transient_retry(
            _invoke_captured_handler,
            args,
            allow_retry=allow_retry,
            timeout_s=getattr(skill, "timeout_s", None),
        )


def _dispatch_exception_outcome(
    exc: BaseException,
    *,
    sucker_id: SkillId,
    args: dict[str, Any],
) -> tuple[Any, ExecutionStatus, str, list[str]]:
    """Map handler or pre-dispatch safety exceptions to structured Step outcome fields."""
    if isinstance(exc, ReadBeforeWriteRequired):
        read_tool = {
            "documents.replace_text": "documents.extract_text",
            "spreadsheets.update_cells": "spreadsheets.read_sheet",
            "presentations.replace_text": "presentations.extract_text",
        }.get(str(sucker_id), "read_file")
        output: Any = {
            "error": str(exc),
            "error_type": "read_before_write_required",
            "retryable": True,
            "blocked_operation": str(sucker_id),
            "recovery": {
                "tool": read_tool,
                "arguments": {"path": str(exc.target_path or canonical_tool_path(args))},
                "then": "review_current_content_and_retry",
                "message": (
                    "Read this file in the current turn, review its current contents, "
                    "adjust the edit if needed, then retry the file edit. "
                    "This precondition does not require broader permissions."
                ),
            },
        }
        return (
            output,
            "failed",
            "read_before_write_required",
            ["read_before_write_required", str(exc)],
        )
    if isinstance(exc, FileWriteLeaseConflict):
        return (
            {"error": str(exc)},
            "failed",
            "FileWriteLeaseConflict",
            [
                "file_write_lease_conflict",
                str(exc),
            ],
        )
    if isinstance(exc, WorkspaceContentDriftConflict):
        return (
            {"error": str(exc)},
            "failed",
            "WorkspaceContentDriftConflict",
            [
                "workspace_content_drift",
                str(exc),
            ],
        )
    if isinstance(exc, TimeoutError):
        return None, "timeout", "timeout", []
    if isinstance(exc, PermissionError):
        # Write-scope escapes and file-safety denials both
        # surface here. Preserve the reason in output/tags so
        # the block is attributable (the catch-all below would
        # drop the message, keeping only the type name).
        return {"error": str(exc)}, "failed", "PermissionError", ["permission_denied", str(exc)]
    error_type = type(exc).__name__
    return None, "failed", error_type, [error_type]


def _dispatch_skill_handler(
    *,
    skill: Any,
    sucker_id: SkillId,
    args: dict[str, Any],
    caller: str,
    task_id: TaskId,
    arm_id: ArmId,
    step_id: int,
    node_id: str,
    call: ToolCall,
    actor: str | None,
    effect_attempt: str | None,
    budget: Budget,
    reservation: Any,
    journal: Any,
    immunity: TrustEngine,
    coordination_service: Any,
    effect_receipt_index: ToolEffectReceiptIndex | None,
    span: Any,
) -> _DispatchedCallOutcome:
    """Run safety checks, idempotency receipt/lease guards, and the coordinated skill handler."""
    effect_resolution: EffectResolution | None = None
    lease_target: Path | None = None
    write_session: Any = None
    executed_flag = [False]
    scoped_args = args
    try:
        scoped_args = _run_pre_dispatch_safety_checks(skill, sucker_id, args)
        skill_affinities = {str(tag).strip().lower() for tag in (skill.affinity or [])}
        effect_side = (
            is_side_effecting(skill.affinity)
            or "mcp" in skill_affinities
            or str(sucker_id).lower().startswith(("mcp_", "mcp__"))
        )
        execution = native_execution.get()
        durable = caller == "react_loop" or (
            caller == "agentic" and execution is not None and execution.task_id == task_id
        )
        if durable and effect_receipt_index is not None and not should_refresh_read_result(skill):
            effect_resolution = effect_receipt_index.begin(
                task_id=task_id,
                step_id=step_id,
                sucker_id=sucker_id,
                args=scoped_args,
                side_effecting=effect_side,
                attempt=effect_attempt,
            )
            if effect_resolution.kind != "execute":
                budget.commit(reservation, CostEntry())
                journal.write_budget(
                    "budget_commit",
                    task_id=task_id,
                    actor=actor,
                    cost=CostEntry(),
                )
                return _DispatchedCallOutcome(
                    args=scoped_args,
                    output=None,
                    status="success",
                    error_type=None,
                    stderr_tags=[],
                    handler_executed=False,
                    effect_resolution=effect_resolution,
                    recovered_step=recovered_effect_step(
                        effect_resolution,
                        step_id=step_id,
                        node_id=node_id,
                        call=call,
                        journal=journal,
                        task_id=task_id,
                        arm_id=arm_id,
                        actor=actor,
                        span=span,
                    ),
                )
        lease_target = _file_write_lease_target(skill, scoped_args)
        if lease_target is not None:
            from runtime.platform.process.session import current_session

            write_session = current_session()
            verify_file_unchanged_since_read(write_session, lease_target)
            acquire_file_write_lease(
                write_session,
                lease_target,
                owner=_file_write_lease_owner(
                    actor=actor,
                    arm_id=arm_id,
                    caller=caller,
                ),
            )
        if effect_resolution is not None:
            assert effect_receipt_index is not None
            intent_event = journal.write_tool_effect_intent(
                task_id,
                arm_id,
                effect_key=effect_resolution.key,
                call_id=str(call.call_id),
                step_id=step_id,
                node_id=node_id,
                sucker_id=str(sucker_id),
                args_fingerprint=effect_resolution.args_fingerprint,
                side_effecting=effect_side,
                actor=actor,
            )
            effect_receipt_index.mark_intent(intent_event, effect_resolution)

        # Bind the runtime TrustEngine as the ambient engine for
        # the handler call. A meta-skill dispatches to an inner handler DIRECTLY;
        # binding here lets nested dispatches run the SAME immunity policy via
        # skill_gate.gate_inner_dispatch.
        output, retry_tags = _invoke_skill_handler_with_coordination(
            coordination_service=coordination_service,
            immunity=immunity,
            skill=skill,
            args=scoped_args,
            allow_retry=not durable or not effect_side,
            lease_target=lease_target,
            write_session=write_session,
            executed_flag=executed_flag,
        )
        status: ExecutionStatus = "success"
        error_type: str | None = None
        stderr_tags: list[str] = retry_tags
        # Taint the turn (chokepoint) if this tool's output is
        # external/untrusted and carries injection markers, so a
        # LATER risky tool on ANY path is gated.
        if is_untrusted_tool(
            str(sucker_id),
            list(skill.affinity or []),
            scoped_args if isinstance(scoped_args, dict) else None,
        ):
            inj_scan = scan_for_injection(str(output))
            if inj_scan.flagged:
                mark_injection_taint(inj_scan.severity)
        # Structured output validation
        output_schema = getattr(skill, "output_schema", None)
        if (
            output_schema
            and isinstance(output_schema, dict)
            and isinstance(output, dict)
            and status == "success"
        ):
            try:
                _validate_output(output, output_schema)
            except ValueError as ve:
                stderr_tags.append("schema_mismatch")
                span.set_attribute("echo.output_schema.error", str(ve))
    except Exception as exc:  # noqa: BLE001 - capture arbitrary handler/safety errors
        output, status, error_type, stderr_tags = _dispatch_exception_outcome(
            exc,
            sucker_id=sucker_id,
            args=scoped_args,
        )
    return _DispatchedCallOutcome(
        args=scoped_args,
        output=output,
        status=status,
        error_type=error_type,
        stderr_tags=stderr_tags,
        handler_executed=executed_flag[0],
        effect_resolution=effect_resolution,
        lease_target=lease_target,
        write_session=write_session,
    )


def _canonicalize_terminal_status(
    status: ExecutionStatus,
    error_type: str | None,
    stderr_tags: list[str],
    output: Any,
    span: Any,
) -> tuple[ExecutionStatus, str | None, list[str]]:
    """Canonicalize ambient cancellation and structured semantic tool errors."""
    from runtime.safety.approval.cancellation import (  # noqa: PLC0415
        current_cancellation_token,
    )

    ambient_execution_cancelled = current_cancellation_token().is_cancelled
    if (status == "success" and ambient_execution_cancelled) or error_type in {
        "OperationCancelled",
        "CancelledError",
    }:
        status = "failed"
        error_type = "cancelled"
        if "cancelled" not in stderr_tags:
            stderr_tags.append("cancelled")
        span.set_attribute("echo.execution.cancelled", True)

    if status == "success" and output_signals_error(output):
        status = "failed"
        error_type = "semantic_error"
        stderr_tags.append("semantic_error")
        span.set_attribute("echo.execution.semantic_error", True)
    return status, error_type, stderr_tags


def _apply_post_write_diagnostics(
    result: ExecutionResult,
    *,
    status: ExecutionStatus,
    sucker_id: SkillId,
    args: dict[str, Any],
    output: Any,
) -> ExecutionResult:
    """Attach ruff/eslint post-write diagnostics and regression matrix on successful writes."""
    if not (
        status == "success" and str(sucker_id) in _READ_BEFORE_WRITE_TOOLS | {"append_text_file"}
    ):
        return result
    try:
        from runtime.safety.hooks.tool_edge_hooks import (
            post_write_diagnostics,
            post_write_regression_matrix,
        )

        workspace_path = _resolve_workspace_for_diagnostics(args)
        if workspace_path is not None:
            diag_payload = (
                output if isinstance(output, dict) else {"path": _extract_path(args, output)}
            )
            diag = post_write_diagnostics(
                str(sucker_id),
                args,
                diag_payload,
                workspace_path=workspace_path,
            )
            matrix = post_write_regression_matrix(
                str(sucker_id),
                args,
                diag_payload,
                workspace_path=workspace_path,
            )
            if diag:
                new_output_text = (
                    (result.output or "")
                    + ("\n\n" if result.output else "")
                    + "[post-write diagnostics]\n"
                    + diag
                )
                result = result.model_copy(
                    update={
                        "output": new_output_text,
                        "stderr_tags": list(result.stderr_tags) + ["post_diagnostics"],
                    }
                )
            if matrix:
                new_output_text = (
                    (result.output or "")
                    + ("\n\n" if result.output else "")
                    + "[regression matrix]\n"
                    + matrix
                )
                result = result.model_copy(
                    update={
                        "output": new_output_text,
                        "stderr_tags": list(result.stderr_tags) + ["regression_matrix"],
                    }
                )
    except (TypeError, ValueError, RuntimeError):  # noqa: BLE001
        pass
    return result
