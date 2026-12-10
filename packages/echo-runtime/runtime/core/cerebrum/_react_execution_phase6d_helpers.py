"""Repeat-guard, sandbox-escalation, and post-observation helpers for PHASE 6d.

Extracted from ``_react_execution_phase6d.py`` so ``_phase_6d_dispatch_and_observe``
stays below the god-file ceiling while keeping leaf dependencies acyclic (never imports
``react_loop``, ``react_execution``, or ``_react_execution_phase6d``).
"""

from __future__ import annotations

import contextlib
import logging
import re
from collections.abc import Callable, Generator, Iterator
from typing import Any

from runtime.core.cerebrum._react_execution_dispatch import _run_auto_diagnostics
from runtime.core.cerebrum.react_context import _prefetch_related_files
from runtime.core.cerebrum.react_convergence import (
    build_direct_answer_directive,
    read_only_evidence_convergence,
)
from runtime.core.cerebrum.react_explicit_reads import _narrow_command_direct_answer
from runtime.core.cerebrum.react_loop_state import _LoopState
from runtime.core.cerebrum.react_parsing import (
    _has_code_verification,
    _has_successful_verification_observation,
    _is_code_write_step,
)
from runtime.core.cerebrum.react_public_updates import (
    _observed_read_fallback_update,
    _safe_public_update,
    _stream_public_evidence_narrative,
)
from runtime.safety.approval.approval_gate import ApprovalRisk
from runtime.safety.approval.exec_consent import exec_consent_scope, is_human_provider
from runtime.safety.governance.execution_policy import caller_reviewed_tool_call
from runtime.safety.hooks.tool_edge_hooks import post_write_diagnostic_record

_logger = logging.getLogger("runtime.core.cerebrum._react_execution_phase6d")


def _observe_repeat_guard(state: _LoopState, tool_name: str, arguments: Any) -> None:
    """Advance the advisory repeat-call chain for one attempted call.

    dsh ``repeat-tool-reminder`` observes at post-execute (denied calls flow
    through the same waterfall); our deny fast paths return before the end of
    the phase, so we observe at attempt time instead — a model hammering a
    denied call is exactly the loop worth breaking. Best-effort: a guard
    failure must never break the turn.
    """
    guard = state.guard_tools.repeat_guard
    if guard is None:
        return
    try:
        reminder = guard.observe(
            tool_name,
            arguments,
            agent_key=state.wiring.thread_id or "default",
        )
    except Exception:  # noqa: BLE001 — advisory; never break the turn
        _logger.debug("repeat-tool guard observe skipped", exc_info=True)
        return
    if reminder:
        state.guard_tools.guard_notices.append(reminder)


def _flush_guard_notices(state: _LoopState, messages: Any) -> None:
    """Append queued guard reminders to the model context immediately.

    Used on the approval-denied fast paths (which skip PHASE 6g), so the
    nudge still lands before the next model call — dsh's post-execute
    ``additionalContexts`` timing. Notices are drained (never duplicated).
    """
    notices = state.guard_tools.guard_notices
    if not notices:
        return
    from runtime.platform.models.llm import Message

    for notice in notices:
        messages.append(Message(role="user", content=notice))
    notices.clear()


_SANDBOX_VIOLATION_RE = re.compile(r"sandbox[ _\-]?violation", re.IGNORECASE)
# Tools whose sandbox block is safe to escalate to the human (network/write
# denied for a command). Pure write/edit/delete tools are deliberately NOT
# listed — a blocked write must be re-considered, not auto-re-offered.
_ESCALABLE_TOOLS = frozenset(
    {
        "exec_shell",
        "exec_command",
        "run_command",
        "background_exec",
        "bash",
        "sh",
        "shell",
        "git",
        "git_network",
        "npm",
        "pnpm",
        "yarn",
        "pip",
        "pip3",
        "cargo",
        "go",
        "test",
        "typecheck",
        "lint",
        "verify",
        "verify_skills",
    }
)


def _looks_like_sandbox_violation(observation: str | None) -> bool:
    """Whether a tool observation is a sandbox rejection (post-execution)."""
    return bool(observation and _SANDBOX_VIOLATION_RE.search(observation))


def _can_escalate_sandbox(tool_name: str) -> bool:
    """Whether this tool is eligible for the sandbox-escalation prompt."""
    return tool_name in _ESCALABLE_TOOLS


# The escalation reruns the command with network, so declining it refuses the
# hosts the command names for the rest of the turn (the turn's network-denial
# memory). A host refused earlier never gets this far: the shell call itself
# is refused by the same memory before it runs.
_SANDBOX_ESCALATION_RISK = ApprovalRisk(
    level="high",
    categories=("sandbox_escalation",),
    reason="sandbox blocked the command; a rerun would allow network access",
)


_WORKSPACE_LOCAL_VCS_TOOLS = frozenset(
    {
        "git",
        "git_commit",
        "git_checkout",
        "git_merge",
        "git_status",
        "git_diff",
        "git_log",
    }
)
_WORKSPACE_BOUNDARY_RISK_CATEGORIES = frozenset(
    {"filesystem_write", "shell_execution", "vcs_mutation"}
)


@contextlib.contextmanager
def _reviewed_call(tool_name: str, review: Any, approval_provider: Any) -> Iterator[None]:
    """Run a reviewed tool call: mark it reviewed for the executor's own gate,
    and on a host without a hard sandbox let a command run only with a
    person's consent — the approval just given, or a prompt now."""

    human = approval_provider if is_human_provider(approval_provider) else None
    with (
        caller_reviewed_tool_call(tool_name),
        exec_consent_scope(approved=review.unconfined_consent, provider=human),
    ):
        yield


def _record_post_observation_bookkeeping_and_convergence(
    state: _LoopState,
    *,
    step: Any,
    steps: list[Any],
    intent: Any,
    observation: str | None,
    duplicate_action_count: int,
    explicit_read_scope_note: str,
    tool_action_requested: bool,
    current_action_fingerprint: str,
    tool_ok: bool,
    last_failed_action_fingerprint: str,
    last_noop_action_fingerprint: str,
    repeated_failure_skipped: bool,
    repeated_noop_skipped: bool,
    is_code_mode: bool,
    saw_successful_code_write: bool,
    clean_verification_rounds_after_write: int,
    green_verification_convergence_active: bool,
    evidence_convergence_active: Any,
    read_only_turn: bool,
    per_action_outcomes: Callable[..., Any],
    observation_is_noop: Callable[[str], bool],
) -> tuple[Any, bool]:
    """Attach dedup/scope notes and advance failure, noop, verification, and read-only convergence."""
    if duplicate_action_count and step.observation:
        step.observation += (
            "\n\n[duplicate-tools-collapsed] The provider emitted "
            f"{duplicate_action_count} duplicate call(s) with identical tool arguments "
            "in one model round. The runtime executed each unique call once."
        )
    if (
        explicit_read_scope_note
        and step.observation
        and explicit_read_scope_note not in step.observation
    ):
        step.observation += "\n\n" + explicit_read_scope_note
    if tool_action_requested and current_action_fingerprint:
        if tool_ok:
            state.iteration.last_failed_action_fingerprint = ""
            state.iteration.consecutive_same_failed_actions = 0
        elif current_action_fingerprint == last_failed_action_fingerprint:
            state.iteration.consecutive_same_failed_actions += 1
        else:
            state.iteration.last_failed_action_fingerprint = current_action_fingerprint
            state.iteration.consecutive_same_failed_actions = 1
        # Silent no-op detection: the tool returned ok=True but the
        # observation shows an empty/zero-count result.  This catches
        # the "wrong key" failure mode where the handler swallows the
        # unknown argument and returns a valid-but-empty payload.
        is_noop = tool_ok and observation_is_noop(step.observation or "")
        if is_noop and current_action_fingerprint == last_noop_action_fingerprint:
            state.iteration.consecutive_same_noop_actions += 1
        elif is_noop:
            state.iteration.last_noop_action_fingerprint = current_action_fingerprint
            state.iteration.consecutive_same_noop_actions = 1
        else:
            state.iteration.last_noop_action_fingerprint = ""
            state.iteration.consecutive_same_noop_actions = 0
    elif not repeated_failure_skipped and not repeated_noop_skipped and tool_action_requested:
        state.iteration.last_failed_action_fingerprint = ""
        state.iteration.consecutive_same_failed_actions = 0
        state.iteration.last_noop_action_fingerprint = ""
        state.iteration.consecutive_same_noop_actions = 0

    # Common single/parallel tool outlet. Keep terminal evidence here so
    # a model round that launches lint + tests together is counted exactly
    # like one that launches either verifier alone.
    if is_code_mode and tool_action_requested:
        ordered_outcomes = per_action_outcomes(step, default_ok=tool_ok)
        last_successful_write_idx = -1
        for outcome_idx, (outcome_step, outcome_ok) in enumerate(ordered_outcomes):
            if outcome_ok and _is_code_write_step(outcome_step):
                last_successful_write_idx = outcome_idx

        if last_successful_write_idx >= 0:
            saw_successful_code_write = state.iteration.saw_successful_code_write = True
            clean_verification_rounds_after_write = (
                state.iteration.clean_verification_rounds_after_write
            ) = 0
            verification_outcomes = ordered_outcomes[last_successful_write_idx + 1 :]
        else:
            verification_outcomes = ordered_outcomes

        if saw_successful_code_write:
            for outcome_step, outcome_ok in verification_outcomes:
                if not _has_code_verification([outcome_step]):
                    continue
                if outcome_ok and _has_successful_verification_observation([outcome_step]):
                    # Separate verifier calls in one serial multi-action
                    # batch are independent evidence rounds. Counting the
                    # whole batch once caused green code agents to run the
                    # same suite a dozen more times before convergence.
                    clean_verification_rounds_after_write += 1
                    state.iteration.clean_verification_rounds_after_write = (
                        clean_verification_rounds_after_write
                    )
                else:
                    clean_verification_rounds_after_write = (
                        state.iteration.clean_verification_rounds_after_write
                    ) = 0

        if clean_verification_rounds_after_write >= 2 and not green_verification_convergence_active:
            state.iteration.green_verification_convergence_active = True
            state.iteration.force_convergence_next = True
            step.observation = (step.observation or observation or "") + (
                "\n\n[green-verification-convergence]\n"
                "Two clean verifier rounds completed after the latest successful code "
                "write. The runtime has recorded terminal-quality evidence. Do not run "
                "another verifier or shell probe. Update todo_write once if needed, then "
                "emit Final Answer."
            )

    evidence_convergence_became_active = False
    if evidence_convergence_active is None and tool_action_requested:
        evidence_convergence_active = state.iteration.evidence_convergence_active = (
            read_only_evidence_convergence(
                goal=intent.normalized_goal,
                steps=steps + [step],
                read_only=read_only_turn,
            )
        )
        if evidence_convergence_active is not None:
            evidence_convergence_became_active = True
            state.iteration.force_convergence_next = True
            coverage = ", ".join(evidence_convergence_active.covered[:6])
            coverage_note = f" Covered evidence: {coverage}." if coverage else ""
            direct_answer_directive = build_direct_answer_directive(
                goal=intent.normalized_goal,
                decision=evidence_convergence_active,
                steps=steps + [step],
            )
            step.observation = (step.observation or observation or "") + (
                "\n\nThe user's requested read-only evidence is complete."
                + coverage_note
                + " The next response must answer directly from these observations. "
                "Do not call another tool or expand the investigation."
                + (f"\n\n{direct_answer_directive}" if direct_answer_directive else "")
            )

    return evidence_convergence_active, evidence_convergence_became_active


def _emit_post_observation_public_updates(
    state: _LoopState,
    *,
    step: Any,
    steps: list[Any],
    intent: Any,
    router: Any,
    effective_model: str,
    iteration_idx: int,
    observation: str | None,
    tool_action_requested: bool,
    tool_ok: bool,
    maybe_final: str | None,
    ordered_result_handoffs: bool,
    realtime_public_narrative: bool,
    model_supplied_update: bool,
    quiet_evidence_steps: list[Any],
    evidence_convergence_active: Any,
    evidence_convergence_became_active: bool,
    last_public_update_key: str,
    result_checkpoint_is_meaningful: Callable[..., bool],
    should_accumulate_quiet_evidence: Callable[..., bool],
    quiet_evidence_checkpoint_due: Callable[..., bool],
) -> Generator[dict[str, Any], None, None]:
    """Emit ordered-read receipts or optional public narrative commentary after a tool step."""
    meaningful_result_checkpoint = (
        tool_action_requested
        and observation
        and result_checkpoint_is_meaningful(
            step.actions or [step.action],
            succeeded=tool_ok,
        )
    )
    observed_result_checkpoint = bool(
        ordered_result_handoffs
        and tool_action_requested
        and observation
        and (
            tool_ok
            or str(observation).lstrip().startswith("(real tool execution succeeded)")
            or not re.search(
                r"(?:tool execution failed|file not found|no such file|"
                r"does not exist|permission denied|读取失败|未找到|不存在)",
                str(observation),
                re.IGNORECASE,
            )
        )
    )
    if tool_action_requested and should_accumulate_quiet_evidence(
        step,
        succeeded=tool_ok,
        observation=observation or "",
    ):
        quiet_evidence_steps.append(step)
        # Keep prompts bounded when a provider repeatedly inspects new
        # files without producing a checkpoint of its own.
        quiet_evidence_steps = state.iteration.quiet_evidence_steps = quiet_evidence_steps[-4:]
    quiet_evidence_due = quiet_evidence_checkpoint_due(quiet_evidence_steps)
    model_result_update = ""
    if observed_result_checkpoint and maybe_final is None:
        # Ordered read tasks need a guaranteed conversational beat between
        # batches. A second model call can be slow, return SKIP, or finish
        # after the next action is already visible. Publish the completed
        # read receipt immediately; it is factual, privacy-safe, and gives
        # the user a stable fact -> next action rhythm.
        model_result_update = _safe_public_update(
            _observed_read_fallback_update(
                goal=intent.normalized_goal,
                step=step,
            )
        )
        if model_result_update:
            yield {
                "type": "commentary_delta",
                "delta": model_result_update,
                "progress_source": "runtime",
                "public_evidence": True,
                "start_new_segment": True,
                "iteration": iteration_idx + 1,
            }
    if (
        (realtime_public_narrative or ordered_result_handoffs)
        and maybe_final is None
        and not model_result_update
        and (not model_supplied_update or quiet_evidence_due or observed_result_checkpoint)
        and (
            meaningful_result_checkpoint
            or observed_result_checkpoint
            or quiet_evidence_due
            or (
                evidence_convergence_became_active
                and evidence_convergence_active is not None
                and len(evidence_convergence_active.covered) > 1
            )
        )
    ):
        try:
            model_result_update = yield from _stream_public_evidence_narrative(
                router,
                model=effective_model,
                goal=intent.normalized_goal,
                step=step,
                convergence=(
                    evidence_convergence_active if evidence_convergence_became_active else None
                ),
                evidence_steps=(quiet_evidence_steps if quiet_evidence_due else steps + [step]),
                iteration=iteration_idx + 1,
                previous_key=last_public_update_key,
                succeeded=tool_ok,
            )
        except Exception as exc:  # noqa: BLE001 — optional public narration
            _logger.warning("public evidence narration failed: %s", exc)
            model_result_update = ""
    if quiet_evidence_due:
        # Whether the narrator spoke or the deterministic read receipt was
        # used, this evidence window has been considered. Start a fresh
        # window so long read-only tasks get bounded conversational beats.
        state.iteration.quiet_evidence_steps = []
    model_result_update_key = re.sub(r"\s+", " ", model_result_update).strip().casefold()
    if model_result_update and model_result_update_key != last_public_update_key:
        state.iteration.last_public_update_key = model_result_update_key
        if ordered_result_handoffs:
            state.iteration.result_handoff_ready = True


def _append_code_mode_post_write_diagnostics(
    *,
    is_code_mode: bool,
    observation: str | None,
    current_phase: str,
    resolved_name: str,
    tool_ok: bool,
    action_args: Any,
    effective_wp: Any,
    step: Any,
    stack: Any,
    working_set: Any,
) -> None:
    """Append write-time diagnostics, auto-diagnostics, and related-file prefetches in code mode."""
    if not (is_code_mode and observation and current_phase in ("execute", "verify")):
        return
    write_tools = frozenset(
        {
            "write_text_file",
            "edit_file",
            "multi_edit_file",
            "edit_text_file",
            "edit_code",
            "str_replace",
            "write_file",
            "create_file",
        }
    )
    if not (resolved_name in write_tools and tool_ok):
        return
    diag_record = post_write_diagnostic_record(
        resolved_name,
        action_args or {},
        action_args or {},
        workspace_path=effective_wp if isinstance(effective_wp, str) else "",
    )
    diag_status = str(diag_record.get("status") or "skipped")
    diag_reason = str(diag_record.get("reason") or "")
    diag_target = str(diag_record.get("target") or "")
    diag_text = f"{diag_status}: {diag_reason}" + (f" · {diag_target}" if diag_target else "")
    step.observation = (step.observation or observation) + "\n\n[写后诊断记录]\n" + diag_text
    auto_diag = _run_auto_diagnostics(
        stack,
        workspace_path=effective_wp if isinstance(effective_wp, str) else None,
    )
    if auto_diag:
        step.observation = (step.observation or observation) + "\n\n[自动诊断结果]\n" + auto_diag
    prefetch = _prefetch_related_files(step.action, working_set)
    if prefetch:
        step.observation = (step.observation or observation) + "\n\n[关联文件预读]\n" + prefetch


def _finalize_6d_post_observation(
    state: _LoopState,
    *,
    step: Any,
    i: int,
    observation: Any,
    beak_step: Any,
    resolved_name: Any,
    action_args: Any,
    tool_ok: bool,
    tool_action_requested: bool,
    maybe_final: Any,
    duplicate_action_count: int,
    explicit_read_scope_note: str,
    current_action_fingerprint: str,
    repeated_failure_skipped: bool,
    repeated_noop_skipped: bool,
    model_supplied_update: bool,
    per_action_outcomes: Callable[..., Any],
    observation_is_noop: Callable[[str], bool],
    result_checkpoint_is_meaningful: Callable[..., bool],
    should_accumulate_quiet_evidence: Callable[..., bool],
    quiet_evidence_checkpoint_due: Callable[..., bool],
) -> Generator[dict[str, Any], None, None]:
    """Run direct-answer check, convergence bookkeeping, public updates, and code diagnostics."""
    intent = state.wiring.intent
    steps = state.convo.steps
    direct_command_answer = _narrow_command_direct_answer(
        goal=intent.normalized_goal,
        step=step,
        beak_step=beak_step,
        resolved_name=resolved_name,
        succeeded=tool_ok,
    )
    if direct_command_answer is not None:
        maybe_final = state.parse.maybe_final = direct_command_answer

    (
        evidence_convergence_active,
        evidence_convergence_became_active,
    ) = _record_post_observation_bookkeeping_and_convergence(
        state,
        step=step,
        steps=steps,
        intent=intent,
        observation=observation,
        duplicate_action_count=duplicate_action_count,
        explicit_read_scope_note=explicit_read_scope_note,
        tool_action_requested=tool_action_requested,
        current_action_fingerprint=current_action_fingerprint,
        tool_ok=tool_ok,
        last_failed_action_fingerprint=state.iteration.last_failed_action_fingerprint,
        last_noop_action_fingerprint=state.iteration.last_noop_action_fingerprint,
        repeated_failure_skipped=repeated_failure_skipped,
        repeated_noop_skipped=repeated_noop_skipped,
        is_code_mode=state.mode.is_code_mode,
        saw_successful_code_write=state.iteration.saw_successful_code_write,
        clean_verification_rounds_after_write=state.iteration.clean_verification_rounds_after_write,
        green_verification_convergence_active=state.iteration.green_verification_convergence_active,
        evidence_convergence_active=state.iteration.evidence_convergence_active,
        read_only_turn=state.mode.read_only_turn,
        per_action_outcomes=per_action_outcomes,
        observation_is_noop=observation_is_noop,
    )
    yield from _emit_post_observation_public_updates(
        state,
        step=step,
        steps=steps,
        intent=intent,
        router=state.wiring.router,
        effective_model=state.iteration.effective_model,
        iteration_idx=i,
        observation=observation,
        tool_action_requested=tool_action_requested,
        tool_ok=tool_ok,
        maybe_final=maybe_final,
        ordered_result_handoffs=state.wiring.ordered_result_handoffs,
        realtime_public_narrative=state.wiring.realtime_public_narrative,
        model_supplied_update=model_supplied_update,
        quiet_evidence_steps=state.iteration.quiet_evidence_steps,
        evidence_convergence_active=evidence_convergence_active,
        evidence_convergence_became_active=evidence_convergence_became_active,
        last_public_update_key=state.iteration.last_public_update_key,
        result_checkpoint_is_meaningful=result_checkpoint_is_meaningful,
        should_accumulate_quiet_evidence=should_accumulate_quiet_evidence,
        quiet_evidence_checkpoint_due=quiet_evidence_checkpoint_due,
    )
    _append_code_mode_post_write_diagnostics(
        is_code_mode=state.mode.is_code_mode,
        observation=observation,
        current_phase=state.iteration.current_phase,
        resolved_name=resolved_name,
        tool_ok=tool_ok,
        action_args=action_args,
        effective_wp=state.wiring.effective_wp,
        step=step,
        stack=state.wiring.stack,
        working_set=state.convo.working_set,
    )
