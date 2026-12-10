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

import logging
from collections.abc import Callable, Generator
from typing import Any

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
    _can_escalate_sandbox as _can_escalate_sandbox,
)
from runtime.core.cerebrum._react_execution_phase6d_helpers import (
    _finalize_6d_post_observation,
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
from runtime.core.cerebrum._react_execution_phase6d_steps import (
    _build_guardian_reviewer,
    _dispatch_parallel_step_actions,
    _emit_pre_dispatch_public_update,
    _execute_single_step_action,
    _read_phase6d_budget_timeouts,
    _run_6d_pre_dispatch_guards,
)
from runtime.core.cerebrum.react_loop_state import (
    _LoopControl,
    _LoopState,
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
    """Dispatch the step's action(s), run approval/retry/cancel, observe."""
    del write_tools, retry_safe_affinity  # part of injected 6d signature contract
    step = state.parse.step
    assert step is not None, "phase 6d requires a parsed ReAct step"

    guardian_reviewer = _build_guardian_reviewer(
        state.wiring.intent, state.wiring.router, state.iteration.effective_model
    )
    auto_review_provider = _turn_auto_review_provider(state)
    approval_timeout_s, parallel_batch_timeout_s = _read_phase6d_budget_timeouts(state.wiring.stack)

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
        duplicate_action_count,
        explicit_read_scope_note,
        current_action_fingerprint,
        repeated_failure_skipped,
        repeated_noop_skipped,
    ) = _run_6d_pre_dispatch_guards(
        state,
        step=step,
        i=i,
        deduplicate_actions=deduplicate_actions,
        action_batch_fingerprint=action_batch_fingerprint,
    )

    model_supplied_update = yield from _emit_pre_dispatch_public_update(
        state,
        step=step,
        i=i,
        tool_action_requested=tool_action_requested,
        maybe_final=maybe_final,
    )

    if tool_action_requested:
        state.iteration.result_handoff_ready = False
        observation = None
        step.observation = ""
        maybe_final = state.parse.maybe_final = None

    parallel_handled = False
    if tool_action_requested and len(step.actions) > 1:
        parallel_handled, parallel_obs, parallel_ok = yield from _dispatch_parallel_step_actions(
            state,
            step=step,
            i=i,
            dispatch_parallel_actions=dispatch_parallel_actions,
            guardian_reviewer=guardian_reviewer,
            auto_review_provider=auto_review_provider,
            approval_timeout_s=approval_timeout_s,
            parallel_batch_timeout_s=parallel_batch_timeout_s,
        )
        if parallel_handled:
            observation = parallel_obs
            tool_ok = parallel_ok

    if not parallel_handled and not step.observation:
        (
            ctrl,
            observation,
            beak_step,
            resolved_name,
            action_args,
            tool_ok,
        ) = yield from _execute_single_step_action(
            state,
            step=step,
            i=i,
            tool_action_requested=tool_action_requested,
            observation=observation,
            beak_step=beak_step,
            resolved_name=resolved_name,
            action_args=action_args,
            tool_ok=tool_ok,
            guardian_reviewer=guardian_reviewer,
            auto_review_provider=auto_review_provider,
            approval_timeout_s=approval_timeout_s,
            execute_action_via_beak=_execute_action_via_beak,
            tool_call_succeeded=tool_call_succeeded,
        )
        if ctrl is not None:
            return ctrl

    yield from _finalize_6d_post_observation(
        state,
        step=step,
        i=i,
        observation=observation,
        beak_step=beak_step,
        resolved_name=resolved_name,
        action_args=action_args,
        tool_ok=tool_ok,
        tool_action_requested=tool_action_requested,
        maybe_final=maybe_final,
        duplicate_action_count=duplicate_action_count,
        explicit_read_scope_note=explicit_read_scope_note,
        current_action_fingerprint=current_action_fingerprint,
        repeated_failure_skipped=repeated_failure_skipped,
        repeated_noop_skipped=repeated_noop_skipped,
        model_supplied_update=model_supplied_update,
        per_action_outcomes=per_action_outcomes,
        observation_is_noop=observation_is_noop,
        result_checkpoint_is_meaningful=result_checkpoint_is_meaningful,
        should_accumulate_quiet_evidence=should_accumulate_quiet_evidence,
        quiet_evidence_checkpoint_due=quiet_evidence_checkpoint_due,
    )
    return _LoopControl.CONTINUE
