from __future__ import annotations

from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from runtime.core.nerves.hooks import HookManager

from runtime.adapters.instrumentation import trace_stage
from runtime.execution.suckers import SkillRegistry
from runtime.execution.tool_engine._executor_dispatch import (
    _AUTOMATION_SKILL_GROUPS as _AUTOMATION_SKILL_GROUPS,
)
from runtime.execution.tool_engine._executor_dispatch import (
    _apply_post_write_diagnostics,
)
from runtime.execution.tool_engine._executor_dispatch import (
    _runtime_automation_gate as _runtime_automation_gate,
)
from runtime.execution.tool_engine._executor_helpers import (
    ReadBeforeWriteRequired,
    StepExecutionError,
)
from runtime.execution.tool_engine._executor_helpers import (
    _prepare_scoped_args as _prepare_scoped_args,
)
from runtime.execution.tool_engine._executor_helpers import (
    _restore_trusted_browser_loopback_access as _restore_trusted_browser_loopback_access,
)
from runtime.execution.tool_engine._executor_step_helpers import (
    _check_immunity_and_budget,
    _commit_budget_and_run_post_hooks,
    _dispatch_and_canonicalize,
    _evaluate_policy_and_hooks,
    _finalize_and_record_step,
    _prepare_and_check_availability,
    _run_legacy_pre_hook,
    _StepIdentity,
)
from runtime.execution.tool_engine.effect_receipts import (
    ToolEffectReceiptIndex,
)
from runtime.execution.tool_engine.effect_store import EffectStore, SQLiteEffectStore
from runtime.memory.journal import InMemoryJournal, Journal
from runtime.platform.models import (
    ArmId,
    Budget,
    CostEntry,
    SkillId,
    Step,
    TaskId,
)
from runtime.safety.auth import TrustEngine
from runtime.safety.governance import evaluate_execution_policy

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

            ident = _StepIdentity(
                step_id=step_id,
                node_id=node_id,
                sucker_id=sucker_id,
                caller=caller,
                task_id=task_id,
                arm_id=arm_id,
                actor=actor,
                span=span,
            )
            prepared, rejected = _prepare_and_check_availability(
                ident,
                registry=self.registry,
                immunity=self.immunity,
                journal=self.journal,
                args=args,
                predicted_cost=predicted_cost,
            )
            if rejected is not None or prepared is None:
                assert rejected is not None
                return rejected

            rejected = _evaluate_policy_and_hooks(
                ident,
                prepared,
                journal=self.journal,
                trusted_browser_loopback=trusted_browser_loopback,
                evaluate_policy_fn=evaluate_execution_policy,
            )
            if rejected is not None:
                return rejected

            report, est, reservation, rejected = _check_immunity_and_budget(
                ident,
                prepared,
                immunity=self.immunity,
                journal=self.journal,
                budget=budget,
            )
            if rejected is not None:
                return rejected

            pre_result, receipt_rewrite_source, rejected = _run_legacy_pre_hook(
                ident,
                prepared,
                hooks=self.hooks,
                budget=budget,
                reservation=reservation,
                journal=self.journal,
            )
            if rejected is not None:
                return rejected

            effect_receipt_index = self._current_effect_receipts()
            dispatch = _dispatch_and_canonicalize(
                ident,
                prepared,
                pre_result=pre_result,
                effect_attempt=effect_attempt,
                budget=budget,
                reservation=reservation,
                journal=self.journal,
                immunity=self.immunity,
                coordination_service=getattr(self, "coordination", None),
                effect_receipt_index=effect_receipt_index,
            )
            if dispatch.recovered_step is not None:
                return dispatch.recovered_step

            result, actual_cost, receipt_rewrite_source = _commit_budget_and_run_post_hooks(
                ident,
                call=prepared.call,
                args=dispatch.args,
                output=dispatch.output,
                status=dispatch.status,
                error_type=dispatch.error_type,
                stderr_tags=dispatch.stderr_tags or [],
                latency_ms=dispatch.latency_ms,
                est=est,
                budget=budget,
                reservation=reservation,
                immunity=self.immunity,
                journal=self.journal,
                hooks=self.hooks,
                receipt_rewrite_source=receipt_rewrite_source,
                apply_post_write_diagnostics_fn=_apply_post_write_diagnostics,
            )
            return _finalize_and_record_step(
                ident,
                skill=prepared.skill,
                call=prepared.call,
                args=dispatch.args,
                output=dispatch.output,
                status=dispatch.status,
                error_type=dispatch.error_type,
                latency_ms=dispatch.latency_ms,
                report=report,
                result=result,
                actual_cost=actual_cost,
                handler_executed=dispatch.handler_executed,
                receipt_rewrite_source=receipt_rewrite_source,
                effect_resolution=dispatch.effect_resolution,
                effect_receipt_index=effect_receipt_index,
                budget_tracker=self._budget_tracker,
                journal=self.journal,
                pre_content=dispatch.pre_content,
                pre_exists=dispatch.pre_exists,
            )
