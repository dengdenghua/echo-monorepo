from __future__ import annotations

import contextlib
import time
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from runtime.core.nerves.hooks import HookManager

from runtime.adapters.instrumentation import trace_stage
from runtime.execution.misc.file_write_leases import (
    record_file_write_snapshot,
)
from runtime.execution.suckers import SkillRegistry
from runtime.execution.tool_engine._executor_dispatch import (
    _AUTOMATION_SKILL_GROUPS as _AUTOMATION_SKILL_GROUPS,
)
from runtime.execution.tool_engine._executor_dispatch import (
    _apply_post_write_diagnostics,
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
    ReadBeforeWriteRequired,
    StepExecutionError,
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
from runtime.execution.tool_engine._executor_helpers import (
    _prepare_scoped_args as _prepare_scoped_args,
)
from runtime.execution.tool_engine._executor_helpers import (
    _restore_trusted_browser_loopback_access as _restore_trusted_browser_loopback_access,
)
from runtime.execution.tool_engine.effect_receipts import (
    EffectResolution,
    ToolEffectReceiptIndex,
    build_server_effect_receipt,
)
from runtime.execution.tool_engine.effect_store import EffectStore, SQLiteEffectStore
from runtime.execution.tool_engine.skill_gate import (
    antigen_for,
)
from runtime.memory.journal import InMemoryJournal, Journal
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
from runtime.safety.auth import (
    TrustEngine,
    strip_model_controlled_overrides,
)
from runtime.safety.governance import (
    GovernanceOutcome,
    build_execution_instruction,
    evaluate_execution_policy,
)

__all__ = [
    "ReadBeforeWriteRequired",
    "StepExecutionError",
    "ToolExecutor",
]


class ToolExecutor:
    """Skill-step executor with read-before-write + diff/rollback wiring.

    ╔════════════════════════════════════════════════════════════════════╗
    ║ executor.py · navigation map.                                      ║
    ║                                                                    ║
    ║   §1 helpers (_validate_output, retry classifier)  ~L54            ║
    ║   §2 ToolExecutor (the main class, ~775 lines)     ~L105           ║
    ║   §3 token usage extraction                        ~L880           ║
    ║   §4 read-before-write enforcement                 ~L920           ║
    ║   §5 file-write lease tracking                     ~L950           ║
    ║   §6 path canonicalisation + workspace resolve     ~L996           ║
    ║   §7 reject-step builders + capability check       ~L1043          ║
    ║   §8 output hashing + path extraction              ~L1076          ║
    ║   §9 diff computation + rollback payload           ~L1151          ║
    ║   §10 file_op event emission                       ~L1261          ║
    ╚════════════════════════════════════════════════════════════════════╝
    """

    def __init__(
        self,
        registry: SkillRegistry,
        immunity: TrustEngine,
        journal: Journal | None = None,
        *,
        hooks: HookManager | None = None,
        budget_tracker: Any = None,
        effect_store_path: str | Path | None = None,
        effect_store: EffectStore | None = None,
    ) -> None:
        if effect_store_path is not None and effect_store is not None:
            raise ValueError("effect_store_path and effect_store are mutually exclusive")
        self.registry = registry
        self.immunity = immunity
        self.journal = journal if journal is not None else InMemoryJournal()
        self._effect_store_override = effect_store
        self._effect_store_path = (
            Path(effect_store_path).expanduser().resolve(strict=False)
            if effect_store_path is not None
            else None
        )
        self._effect_receipts = self._build_effect_receipts()
        self._effect_receipts_journal = self.journal
        self.hooks = hooks  # Implementation note.
        # Session-level cumulative budget tracker (Round 18 primitive).
        # When provided, every successful step's cost is recorded into
        # the per-session ledger keyed off ``current_session().session_id``.
        # ``None`` (default) preserves prior behaviour — no session-level
        # tracking, only per-task ``Budget`` accounting.
        self._budget_tracker = budget_tracker

    def _build_effect_receipts(self) -> ToolEffectReceiptIndex | None:
        if not (
            hasattr(self.journal, "read_all") and hasattr(self.journal, "write_tool_effect_intent")
        ):
            return None
        store_path = self._effect_store_path
        if store_path is None:
            journal_path = getattr(self.journal, "_path", None)
            if isinstance(journal_path, Path):
                store_path = journal_path.with_suffix(journal_path.suffix + ".effects.sqlite3")
        store = self._effect_store_override
        if store is None and store_path is not None:
            store = SQLiteEffectStore(store_path)
        return ToolEffectReceiptIndex(self.journal, store=store)

    def configure_effect_store(self, path: str | Path) -> None:
        """Attach the process-shared receipt plane used by server workers."""

        if self._effect_store_override is not None:
            return
        self._effect_store_path = Path(path).expanduser().resolve(strict=False)
        self._effect_receipts = self._build_effect_receipts()
        self._effect_receipts_journal = self.journal

    @property
    def effect_store(self) -> EffectStore | None:
        receipts = self._current_effect_receipts()
        return receipts.store if receipts is not None else None

    def _current_effect_receipts(self) -> ToolEffectReceiptIndex | None:
        """Keep the receipt index aligned when a test/runtime swaps journals."""

        if self._effect_receipts_journal is not self.journal:
            self._effect_receipts_journal = self.journal
            self._effect_receipts = self._build_effect_receipts()
        return self._effect_receipts

    def execute_step(
        self,
        step_id: int,
        node_id: str,
        sucker_id: SkillId,
        args: dict[str, Any],
        *,
        caller: str,
        task_id: TaskId,
        arm_id: ArmId,
        budget: Budget,
        predicted_cost: CostEntry | None = None,
        actor: str | None = None,
        trusted_browser_loopback: bool = False,
        effect_attempt: str | None = None,
    ) -> Step:
        with trace_stage(
            "beak.execute_step",
            stage="execute",
            task_id=str(task_id),
            arm_id=arm_id,
        ) as span:
            span.set_attribute("echo.sucker_id", sucker_id)
            span.set_attribute("echo.node_id", node_id)
            if actor:
                span.set_attribute("echo.actor", actor)

            # Drop model-controllable privilege-escalation flags before the
            # args reach the ToolCall record, the journal, or
            # ``handler(**args)``. The published tool schema hides
            # ``allow_sensitive`` but is ``additionalProperties: True``, so a
            # model — or an indirect prompt injection in tool output — could
            # otherwise smuggle ``allow_sensitive`` / ``allow_private`` in to
            # defeat the sensitive-file / SSRF guards. Trusted internal callers
            # set these by invoking handlers directly, never via execute_step.
            args, _stripped_overrides = strip_model_controlled_overrides(args)
            if _stripped_overrides:
                span.set_attribute(
                    "echo.args.stripped_overrides",
                    ",".join(_stripped_overrides),
                )

            skill = self.registry.get(sucker_id)
            if not self.registry.is_enabled(sucker_id):
                call = ToolCall(
                    caller=caller,
                    sucker_id=sucker_id,
                    args=args,
                    predicted_cost=predicted_cost,
                )
                step = _make_reject_step(
                    step_id,
                    node_id,
                    call,
                    "failed",
                    f"skill disabled: {sucker_id}",
                )
                self.journal.write_step(task_id, arm_id, step, actor=actor)
                span.set_attribute("echo.skill.disabled", True)
                return step

            runtime_disabled, disabled_group = _runtime_automation_gate(str(sucker_id))
            if runtime_disabled:
                call = ToolCall(
                    caller=caller,
                    sucker_id=sucker_id,
                    args=args,
                    predicted_cost=predicted_cost,
                )
                step = _make_reject_step(
                    step_id,
                    node_id,
                    call,
                    "failed",
                    f"automation capability disabled: {disabled_group}",
                )
                self.journal.write_step(task_id, arm_id, step, actor=actor)
                span.set_attribute("echo.skill.disabled", True)
                span.set_attribute(
                    "echo.skill.disabled_group",
                    disabled_group or "",
                )
                return step

            # Auto-fill predicted_cost from adaptive immunity baseline when
            # the caller doesn't supply one. This activates the pre-execute
            # anomaly detection path in TrustEngine.check() — without it,
            # compute_risk() sees zero predictions and stays in cold-start.
            if predicted_cost is None and self.immunity.adaptive is not None:
                predicted_cost = self.immunity.adaptive.predict(str(sucker_id))

            call = ToolCall(
                caller=caller,
                sucker_id=sucker_id,
                args=args,
                predicted_cost=predicted_cost,
            )
            sig = antigen_for(skill)

            def _reject_step(
                status: ExecutionStatus,
                reason: str | None,
                *,
                immune_reason: str | None = None,
                span_attrs: dict[str, Any] | None = None,
                waiting: tuple[str, dict[str, Any]] | None = None,
            ) -> Step:
                """Shared deny epilogue for the pre-dispatch gates.

                Order is part of the contract: task metadata first (the
                approval panel reads it), then the immune journal line,
                then span attributes, then the persisted reject step.
                ``immune_reason=None`` skips the immune write for gates
                that are not immunity verdicts (e.g. injection taint).
                """
                if waiting is not None:
                    _mark_task_waiting_approval(
                        str(sucker_id),
                        waiting[0],
                        metadata_patch=waiting[1],
                    )
                if immune_reason is not None:
                    self.journal.write_immune(
                        verdict="reject",
                        signature=sig,
                        task_id=task_id,
                        arm_id=arm_id,
                        actor=actor,
                        reason=immune_reason,
                    )
                    span.set_attribute("echo.immunity.verdict", "reject")
                for attr_key, attr_value in (span_attrs or {}).items():
                    span.set_attribute(attr_key, attr_value)
                protocol_tags: list[str] = []
                if waiting is not None and bool(waiting[1].get("approval_required")):
                    protocol_tags.extend(("waiting_user", "approval_required"))
                step = _make_reject_step(
                    step_id,
                    node_id,
                    call,
                    status,
                    reason or "",
                    protocol_tags=protocol_tags,
                )
                self.journal.write_step(task_id, arm_id, step, actor=actor)
                return step

            # A workflow preset is trusted, per-turn policy metadata.  Enforce
            # audit read-only at the executor chokepoint so both native tool
            # use and text-protocol ReAct calls receive the same hard gate.
            # The advertised catalog is narrowed too, but this check is the
            # authoritative defence against forged/stale tool calls.
            from runtime.execution.misc.skill_policy import (
                audit_read_only_tool_denial,
            )
            from runtime.platform.process.session import current_session

            _policy_session = current_session()
            from runtime.execution.request import current_execution_request

            _host_request = current_execution_request()
            if (
                _host_request is not None
                and _host_request.task.allowed_tools is not None
                and str(sucker_id) not in _host_request.task.allowed_tools
            ):
                return _reject_step("failed", "tool is outside the host execution contract")

            _cancel_reason, args, call, _stripped_overrides = _apply_pre_tool_hook(
                sucker_id,
                args,
                call,
                caller,
                _policy_session,
                trusted_browser_loopback,
                _stripped_overrides,
                span,
            )
            if _cancel_reason is not None:
                return _reject_step(
                    "failed",
                    f"hook_cancel: {_cancel_reason}",
                    span_attrs={"echo.hook.cancelled": _cancel_reason},
                )

            _policy_context = getattr(_policy_session, "metadata", None) or {}
            _audit_denial = audit_read_only_tool_denial(
                sucker_id,
                args,
                context=_policy_context,
            )
            if _audit_denial is not None:
                return _reject_step(
                    "failed",
                    _audit_denial,
                    span_attrs={
                        "echo.audit_read_only.blocked": True,
                        "echo.audit_read_only.tool": str(sucker_id),
                    },
                )

            governance = evaluate_execution_policy(
                build_execution_instruction(
                    instruction_id=f"{task_id}:{arm_id}:{step_id}:{sucker_id}",
                    tool_name=str(sucker_id),
                    caller=caller,
                    args=args,
                    rewritten_fields=tuple(_stripped_overrides),
                ),
                context=_current_execution_policy_context(),
                task_capability=_check_task_capability_permission(sucker_id),
                capability=_check_capability_permission(skill),
            )
            governance_payload = governance.to_dict()
            span.set_attribute("echo.governance.outcome", governance.outcome.value)
            span.set_attribute("echo.governance.gate", governance.gate)
            span.set_attribute("echo.governance.risk", governance.instruction.risk.level)
            span.set_attribute("echo.governance.taint", governance.instruction.taint)

            if not governance.may_execute:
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
                    "immune_reject",
                    reject_reason,
                    immune_reason=immune_reason,
                    span_attrs=span_attrs,
                    waiting=waiting,
                )

            report = self.immunity.check(call, sig)
            self.journal.write_immune(
                verdict=report.verdict,
                signature=sig,
                task_id=task_id,
                arm_id=arm_id,
                actor=actor,
                reason=report.reason,
            )
            span.set_attribute("echo.immunity.verdict", report.verdict)

            if report.verdict == "reject":
                step = _make_reject_step(step_id, node_id, call, "immune_reject")
                self.journal.write_step(task_id, arm_id, step, actor=actor)
                # Notify monitoring · immune system blocked a call.
                # Best-effort · cannot rail the reject path.
                try:
                    from runtime.platform.process.session import (
                        current_session as _cs_im,
                    )
                    from runtime.safety.hooks.runner import (
                        dispatch_notification,
                    )

                    dispatch_notification(
                        kind="immune_reject",
                        details={
                            "task_id": str(task_id),
                            "arm_id": str(arm_id),
                            "sucker_id": str(sucker_id),
                            "trusted_source": skill.trusted_source,
                            "reason": report.reason or "",
                        },
                        session=_cs_im(),
                    )
                except (TypeError, ValueError, AttributeError):  # noqa: BLE001
                    pass
                return step

            est = predicted_cost or CostEntry(tokens_in=100, tokens_out=100, usd=0.001)
            try:
                reservation = budget.reserve(est)
            except InsufficientBudget as e:
                step = _make_reject_step(step_id, node_id, call, "circuit_broken", str(e))
                self.journal.write_step(task_id, arm_id, step, actor=actor)
                self.journal.write_budget(
                    "budget_squirt",
                    task_id=task_id,
                    actor=actor,
                    reason=str(e),
                )
                # Community hook notification · circuit-breaker fired.
                # Monitoring / alerting subscribers pick this up to
                # ring pages without having to tail the journal.
                try:
                    from runtime.platform.process.session import (
                        current_session as _cs_sq,
                    )
                    from runtime.safety.hooks.runner import (
                        dispatch_notification,
                    )

                    dispatch_notification(
                        kind="budget_squirt",
                        details={
                            "task_id": str(task_id),
                            "arm_id": str(arm_id),
                            "sucker_id": str(sucker_id),
                            "reason": str(e),
                            "usd_spent": budget.usd_spent,
                            "tokens_spent": budget.tokens_spent,
                        },
                        session=_cs_sq(),
                    )
                except (TypeError, ValueError, AttributeError):  # noqa: BLE001
                    pass
                return step

            pre_result: ExecutionResult | None = None
            _handler_executed = False
            _receipt_rewrite_source: str | None = None
            if self.hooks is not None:
                from runtime.core.nerves.hooks import HookContext, HookError

                pre_ctx = HookContext(
                    phase="pre",
                    task_id=task_id,
                    arm_id=arm_id,
                    sucker_id=sucker_id,
                    node_id=node_id,
                    step_id=step_id,
                    call=call.model_copy(deep=True),
                    result=None,
                )
                try:
                    pre_out = self.hooks.run_pre(pre_ctx)
                    if pre_out is not None and pre_out.replace_with is not None:
                        pre_result = pre_out.replace_with
                        _receipt_rewrite_source = "legacy_pre_hook_replaced"
                except HookError as he:
                    budget.commit(reservation, CostEntry())
                    self.journal.write_budget("budget_commit", task_id=task_id, actor=actor)
                    step = _make_reject_step(
                        step_id,
                        node_id,
                        call,
                        "failed",
                        reason=f"hook_block: {he.reason}",
                    )
                    self.journal.write_step(task_id, arm_id, step, actor=actor)
                    span.set_attribute("echo.hook.blocked", he.reason)
                    return step

            pre_content: str | None = None
            pre_exists = False
            if "file" in (skill.affinity or []):
                _pre_path = _extract_path(args, None)
                if _pre_path:
                    with contextlib.suppress(OSError, ValueError):
                        pre_exists = Path(_pre_path).is_file()
                pre_content = _try_read_pre_content(_pre_path)
            t0 = time.monotonic()

            _effect_resolution: EffectResolution | None = None
            _effect_receipt_index = self._current_effect_receipts()
            _lease_target: Path | None = None
            _write_session: Any = None
            if pre_result is not None:
                output = pre_result.output
                status = pre_result.status
                error_type = pre_result.error_type
                stderr_tags = list(pre_result.stderr_tags) + ["pre_hook_replaced"]
            else:
                outcome = _dispatch_skill_handler(
                    skill=skill,
                    sucker_id=sucker_id,
                    args=args,
                    caller=caller,
                    task_id=task_id,
                    arm_id=arm_id,
                    step_id=step_id,
                    node_id=node_id,
                    call=call,
                    actor=actor,
                    effect_attempt=effect_attempt,
                    budget=budget,
                    reservation=reservation,
                    journal=self.journal,
                    immunity=self.immunity,
                    coordination_service=getattr(self, "coordination", None),
                    effect_receipt_index=_effect_receipt_index,
                    span=span,
                )
                if outcome.recovered_step is not None:
                    return outcome.recovered_step
                args = outcome.args
                output = outcome.output
                status = outcome.status
                error_type = outcome.error_type
                stderr_tags = outcome.stderr_tags
                _handler_executed = outcome.handler_executed
                _effect_resolution = outcome.effect_resolution
                _lease_target = outcome.lease_target
                _write_session = outcome.write_session

            status, error_type, stderr_tags = _canonicalize_terminal_status(
                status, error_type, stderr_tags, output, span
            )

            # Only a handler result that remains canonically successful may
            # update read-before-write state or establish a write snapshot.
            # A pre-hook replacement never executed the handler and therefore
            # must not create either side effect.
            if _handler_executed and status == "success":
                if _lease_target is not None and not (
                    isinstance(output, dict) and output.get("error")
                ):
                    record_file_write_snapshot(
                        _write_session,
                        _lease_target,
                    )
                _record_successful_read(str(sucker_id), args, output)

            latency_ms = (time.monotonic() - t0) * 1000

            #
            # Real tokens take priority over the ``est`` placeholder when
            # the skill output surfaces them. Convention: an LLM-coupled
            # skill returns a dict with ``"cost": {input_tokens, output_tokens}``
            # (e.g. ``deep_evolve``) OR ``"meta": {input_tokens, output_tokens}``
            # (e.g. ``deep_reflect`` / ``learn_skill_from_text``). If
            # neither key is present (atomic skills · tool_use handlers
            # that don't call LLMs) we fall back to the ``est`` values,
            # which for atomic skills are close to zero anyway.
            _real_in, _real_out = _extract_token_usage(output)
            if _real_in > 0 or _real_out > 0:
                actual_cost = CostEntry(
                    tokens_in=_real_in,
                    tokens_out=_real_out,
                    usd=est.usd,  # usd estimation still from predicted_cost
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
            # Feed the adaptive-immunity baseline (protocols/immunity.md
            # Execute-time learning loop). No-op unless the adaptive tier
            # is enabled; builds the per-sucker latency/token baseline
            # from observed cost. Best-effort — must never break a
            # successful tool result.
            learn = getattr(self.immunity, "learn", None)
            if callable(learn):
                with contextlib.suppress(Exception):
                    learn(
                        call,
                        latency_ms=latency_ms,
                        tokens=float(actual_cost.tokens_in + actual_cost.tokens_out),
                    )
            self.journal.write_budget(
                "budget_commit",
                task_id=task_id,
                actor=actor,
                cost=actual_cost,
            )

            # Notify community hooks when the budget crosses 80% / 95%
            # utilization · at most once per level per Budget. Best-
            # effort · dispatch exceptions can't rail the commit path.
            _notify_budget_warnings(budget, task_id, arm_id)

            result = ExecutionResult(
                call_id=call.call_id,
                status=status,
                output=_safe_repr(output),
                output_hash=_hash_output(output),
                error_type=error_type,
                stderr_tags=stderr_tags,
                cost=actual_cost,
            )

            # 8a. PUBLIC PostToolUse hook · community handlers can
            # rewrite the output (e.g. scrub secrets before it reaches
            # the planner). Cancel is not meaningful post-hoc · any
            # side effect already happened · we honor modified_output
            # only.
            try:
                from runtime.platform.process.session import current_session as _cs2
                from runtime.safety.hooks.runner import dispatch_post_tool

                post_decision = dispatch_post_tool(
                    sucker_id=str(sucker_id),
                    args=args,
                    output=output,
                    success=(status == "success"),
                    session=_cs2(),
                )
                if post_decision.modified_output is not None:
                    _receipt_rewrite_source = "public_post_tool_rewritten"
                    # re-hash · keep ExecutionResult self-consistent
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

            # 8b. PUBLIC PostToolUseFailure hook · fires when the tool did
            # not succeed. Notification-type: the failure already happened;
            # handlers get a chance to observe (metrics, alerts) before the
            # error propagates to the planner.
            if status != "success":
                try:
                    from runtime.platform.process.session import current_session as _cs3
                    from runtime.safety.hooks.runner import dispatch_post_tool_failure

                    dispatch_post_tool_failure(
                        sucker_id=str(sucker_id),
                        args=args,
                        error=(result.error_type if isinstance(result.error_type, str) else ""),
                        session=_cs3(),
                    )
                except (TypeError, ValueError, RuntimeError):  # noqa: BLE001
                    pass

            # 8c. Post-write diagnostics · auto-trigger ruff/eslint and
            # attach a targeted regression matrix after successful writes.
            # Output is appended to ``result.output`` (frozen model ·
            # re-built via ``model_copy``) so the model sees lint feedback
            # and knows which verification commands fit the changed file.
            # Best-effort · hook helpers never raise into the executor.
            result = _apply_post_write_diagnostics(
                result,
                status=status,
                sucker_id=sucker_id,
                args=args,
                output=output,
            )

            if self.hooks is not None:
                from runtime.core.nerves.hooks import HookContext

                post_ctx = HookContext(
                    phase="post",
                    task_id=task_id,
                    arm_id=arm_id,
                    sucker_id=sucker_id,
                    node_id=node_id,
                    step_id=step_id,
                    call=call.model_copy(deep=True),
                    result=result,
                )
                post_out = self.hooks.run_post(post_ctx)
                if post_out is not None and post_out.replace_with is not None:
                    result = post_out.replace_with
                    _receipt_rewrite_source = "legacy_post_hook_replaced"
            # Stamp provenance only after all post hooks have finished, but
            # derive it from the exact Skill object captured before dispatch.
            # This survives a concurrent registry replacement without either
            # trusting the replacement or accidentally executing it.
            _trusted_execution, _execution_source = _canonical_execution_provenance(
                skill,
                handler_executed=_handler_executed,
                receipt_rewrite_source=_receipt_rewrite_source,
            )
            result = result.model_copy(
                update={
                    "trusted_execution": _trusted_execution,
                    "execution_source": _execution_source,
                    "effect_receipt": build_server_effect_receipt(
                        skill=skill,
                        call_id=call.call_id,
                        handler_executed=_handler_executed,
                        result_status=str(result.status),
                        resolution=_effect_resolution,
                        receipt_rewrite_source=_receipt_rewrite_source,
                    ),
                }
            )
            step = Step(
                step_id=step_id,
                node_id=node_id,
                action=call,
                result=result,
                immune_verdict=report.verdict,
            )
            # Commit the cross-process receipt as soon as the complete Step
            # exists.  The journal append and secondary diagnostics below can
            # be replayed; the external side effect cannot.  Persisting the
            # receipt first closes the dangerous handler-return → journal
            # window where a process crash used to leave the result unknown.
            if _effect_resolution is not None and _effect_receipt_index is not None:
                _effect_receipt_index.finish(_effect_resolution, step)

            # Beak-level metrics. Increment counters + record latency
            # so the /metrics endpoint reflects skill-execution shape
            # without requiring a separate emitter on every call site.
            # Best-effort: a metrics-registry import failure must NOT
            # break execution.
            _emit_skill_metrics(sucker_id, status, latency_ms, error_type)

            # Session-level cumulative budget tracking. Records the
            # actual cost of this step against the active session's
            # ledger so cross-task / cross-arm aggregates are visible
            # at /api/budget/sessions and warning callbacks fire at
            # 80% / 95% of the configured ceiling.
            #
            # ``Session.thread_id`` is the canonical per-chat key.
            # Fall back to ``turn_id`` so anonymous / legacy flows
            # still bucket coherently.
            #
            # Best-effort: any failure (no active session, no tracker
            # configured, BudgetExceeded raised by ceiling enforcement)
            # propagates only when ``BudgetExceeded`` was specifically
            # raised; otherwise we swallow so a misconfigured ledger
            # can't break execution.
            _record_session_budget(self._budget_tracker, actual_cost)

            affinity = set(skill.affinity or [])
            if (
                status == "success"
                and "file" in affinity
                and affinity
                & {
                    "write",
                    "edit",
                    "delete",
                    "dangerous",
                }
            ):
                with contextlib.suppress(Exception):
                    _emit_file_op_from_step(
                        journal=self.journal,
                        skill=skill,
                        args=args,
                        output=output,
                        task_id=task_id,
                        arm_id=arm_id,
                        actor=actor,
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

            self.journal.write_step(task_id, arm_id, step, actor=actor)

            span.set_attribute("echo.execution.status", status)
            span.set_attribute("echo.execution.latency_ms", latency_ms)
            return step
