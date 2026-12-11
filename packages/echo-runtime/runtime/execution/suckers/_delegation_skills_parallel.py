"""``_call_agent_parallel`` · concurrent fan-out + graceful-degradation envelope.

Extracted from delegation_skills.py. This module holds the parallel
delegation machinery: spec coercion, the concurrent fan-out worker, and the
pure ``_build_parallel_envelope`` aggregator. The names tests monkeypatch at
the ``delegation_skills`` module level (``_allowed_agent_ids`` /
``_check_absolute_cap`` / ``_record_delegation``) are resolved lazily via
``delegation_skills`` so a monkeypatch is still observed at call time — the
same pattern used by ``_delegation_skills_agent`` / ``_write_skills_background``.
"""

from __future__ import annotations

import json
import logging
from typing import Any

from ._delegation_skills_agent import _dispatch_group_delegation
from ._delegation_skills_common import (
    _DEFAULT_SUBAGENT_TIMEOUT_S,
    _coerce_timeout_s,
    _derive_error_type,
    _display_name_for_agent_id,
    _empty_parallel_result,
    _resolve_session_and_turn,
)
from ._delegation_skills_parallel_helpers import (
    _execute_parallel_pool,
    _prepare_parallel_execution,
    _run_parallel_lane,
    _validate_and_clean_specs,
)
from .delegation_budget import (
    current_orchestration_budget as _current_orchestration_budget,
)

_log = logging.getLogger(__name__)


def _coerce_parallel_specs(specs: Any) -> list[dict[str, Any]] | None:
    """Accept the common LLM shape where ``specs`` arrives as JSON text."""
    if isinstance(specs, list):
        return specs
    if isinstance(specs, dict):
        nested = specs.get("specs") or specs.get("agents") or specs.get("items")
        if isinstance(nested, list):
            return nested
        return None
    if not isinstance(specs, str):
        return None
    raw = specs.strip()
    if not raw:
        return None
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return None
    if isinstance(parsed, list):
        return parsed
    if isinstance(parsed, dict):
        nested = parsed.get("specs") or parsed.get("agents") or parsed.get("items")
        if isinstance(nested, list):
            return nested
    return None


def _call_agent_parallel(
    specs: list[dict[str, Any]] | str | None = None,
    *,
    timeout_s: int | str = _DEFAULT_SUBAGENT_TIMEOUT_S,
    max_workers: int | str = 8,
    completion_policy: str = "all",
    quorum: int | str | None = None,
    context: dict[str, Any] | None = None,
    session: Any = None,
    **_kw: Any,
) -> dict[str, Any]:
    """Spawn N sub-agents concurrently and gather their results.

    Args:
        specs: list of ``{"agent_id": "<role>", "prompt": "<brief>"}``
            dicts. Each spec triggers one sub-agent run in its own
            worker thread; all share the parent's blackboard
            (``bb_read`` / ``bb_write``) via the parent's ``turn_id``.
        timeout_s: per-sub-agent timeout (default 900s, applies to
            EACH sub-agent independently — total wall clock is
            ``max(per-agent durations)``, not the sum). Bumped from
            300s in 2026-06 after research workloads hit the 5-round
            ceiling. Failed subagents auto-retry ONCE on transient
            (timeout / connection / rate-limit) errors.
        completion_policy: ``all`` (default), ``first_completed``,
            ``first_success``, or ``quorum``. Early-settling policies
            cooperatively cancel lanes that are no longer needed.
        quorum: required successful lanes for ``completion_policy=quorum``.
            Defaults to a strict majority and is clamped to the submitted
            lane count.

    Returns:
        ``{"ok": bool, "successes": [...], "failures": [...],
        "partial": bool, "total": int, "success_count": int,
        "notes": list[str], "outputs": [<success output strings>],
        "results": [...], "count": int}``

        ``ok=False`` only when ZERO sub-agents succeeded. ``partial=True``
        when at least one succeeded AND at least one failed — in that
        case ``notes`` carries a ``[partial-degradation]`` line so the
        main agent can decide whether to synthesise from the available
        outputs or escalate.

        Legacy ``results`` / ``count`` / ``outputs`` keys are preserved
        for callers written against the original shape.

    Budget rules (2026-06 smart-budget):
      - Absolute cap: 5 delegations per turn (hard limit)
      - Each spec counts independently against the budget:
          * Success counts
          * First-time spec failure is FREE (you can adjust and retry
            that one spec without burning the whole batch's budget)
          * Repeat failure on the same {agent, prompt} counts
      - Transient failures auto-retry once per spec
      - Parallel batches can iterate: if 1/3 specs fails, you can
        retry just that one spec for free in your next call

    TL;DR: failure is a learning opportunity, not a punishment. The
    framework only penalizes you for wasting calls on the EXACT SAME
    broken spec twice.
    """
    # Resolve the monkeypatch-visible names lazily via the delegation_skills
    # module so tests patching ``delegation_skills._allowed_agent_ids`` /
    # ``_check_absolute_cap`` / ``_record_delegation`` observe them here.
    from runtime.execution.suckers.delegation_skills import (
        _allowed_agent_ids,
        _check_absolute_cap,
        _record_delegation,
    )

    specs = _coerce_parallel_specs(specs)
    timeout_s = _coerce_timeout_s(timeout_s)
    try:
        worker_limit = max(1, min(8, int(max_workers)))
    except (TypeError, ValueError):
        worker_limit = 8
    if not specs or not isinstance(specs, list):
        return _empty_parallel_result(
            "specs is required (list of {agent_id, prompt})",
        )
    from runtime.execution.tool_engine.coordination_guard import current_group_coordination

    coordination = current_group_coordination()
    if coordination is not None:
        return _dispatch_group_delegation(
            coordination,
            specs,
            completion_policy=completion_policy,
            quorum=quorum,
            context=context,
        )
    policy = str(completion_policy or "all").strip().lower().replace("-", "_")
    if policy == "first":
        policy = "first_completed"
    if policy not in {"all", "first_completed", "first_success", "quorum"}:
        return _empty_parallel_result(
            "completion_policy must be all | first_completed | first_success | quorum",
        )

    cleaned, spec_err = _validate_and_clean_specs(
        specs,
        allowed=_allowed_agent_ids(),
        context=context,
    )
    if spec_err is not None:
        return spec_err

    parent_sess, turn_id = _resolve_session_and_turn()
    orch_budget = _current_orchestration_budget()
    cleaned, dropped_specs, completion_target, run_ctx, prep_err = _prepare_parallel_execution(
        cleaned,
        session=session,
        context=context,
        policy=policy,
        quorum=quorum,
        timeout_s=timeout_s,
        parent_sess=parent_sess,
        turn_id=turn_id,
        orch_budget=orch_budget,
        check_absolute_cap=_check_absolute_cap,
        record_delegation=_record_delegation,
        logger=_log,
    )
    if prep_err is not None or run_ctx is None:
        assert prep_err is not None
        return prep_err

    results, cancelled_specs, timed_out = _execute_parallel_pool(
        cleaned,
        worker_limit=worker_limit,
        timeout_s=timeout_s,
        policy=policy,
        completion_target=completion_target,
        lane_cancellations=run_ctx.lane_cancellations,
        run_one=lambda spec: _run_parallel_lane(spec, ctx=run_ctx),
    )
    envelope = _build_parallel_envelope(results, total=len(cleaned))
    return _finalize_parallel_envelope(
        envelope,
        results=results,
        total=len(cleaned),
        policy=policy,
        completion_target=completion_target,
        timed_out=timed_out,
        cancelled_specs=cancelled_specs,
        dropped_specs=dropped_specs,
    )


def _build_parallel_envelope(
    results: list[dict[str, Any]],
    *,
    total: int,
) -> dict[str, Any]:
    """Split raw per-spec results into successes/failures and build
    the graceful-degradation envelope. Pure function · easy to unit
    test in isolation."""
    successes: list[dict[str, Any]] = []
    failures: list[dict[str, Any]] = []
    outputs: list[str] = []
    partial_outputs: list[dict[str, Any]] = []

    for r in results:
        _normalize_envelope_result(
            r,
            successes=successes,
            failures=failures,
            outputs=outputs,
            partial_outputs=partial_outputs,
        )

    success_count = len(successes)
    failure_count = len(failures)
    partial = success_count > 0 and failure_count > 0
    ok = success_count > 0
    notes, status_summary, honesty_warning = _build_envelope_notes_and_warning(
        success_count=success_count,
        failure_count=failure_count,
        total=total,
        partial=partial,
        failures=failures,
    )

    return {
        # new graceful-degradation envelope
        "ok": ok,
        "status_summary": status_summary,
        "honesty_warning": honesty_warning,
        "successes": successes,
        "failures": failures,
        "partial": partial,
        "total": total,
        "success_count": success_count,
        "notes": notes,
        "partial_outputs": partial_outputs,
        # legacy keys preserved
        "results": results,
        "count": len(results),
        "succeeded": success_count,
        "failed": failure_count,
        "outputs": outputs,
    }


def _finalize_parallel_envelope(
    envelope: dict[str, Any],
    *,
    results: list[dict[str, Any]],
    total: int,
    policy: str,
    completion_target: int,
    timed_out: set[Any],
    cancelled_specs: list[dict[str, Any]],
    dropped_specs: int,
) -> dict[str, Any]:
    """Attach completion-policy metadata and early-settle / budget-clip notes."""
    if policy == "all":
        policy_satisfied = len(results) == total and not timed_out
    elif policy == "first_completed":
        policy_satisfied = bool(results)
    elif policy == "first_success":
        policy_satisfied = envelope["success_count"] >= 1
    else:
        policy_satisfied = envelope["success_count"] >= completion_target
    envelope.update(
        {
            "completion_policy": policy,
            "completion_target": completion_target,
            "policy_satisfied": policy_satisfied,
            "cancelled_count": len(cancelled_specs),
            "cancelled": [
                {
                    "agent_id": spec.get("agent_id_original") or spec.get("agent_id"),
                    "spec_index": spec.get("spec_index"),
                    "task_label": spec.get("bb_key")
                    or spec.get("role_label")
                    or spec.get("agent_id_original"),
                }
                for spec in cancelled_specs
            ],
        }
    )
    if cancelled_specs:
        envelope.setdefault("notes", []).append(
            f"[early-settle] {policy} reached its terminal condition; "
            f"cancelled {len(cancelled_specs)} no-longer-needed lane(s)."
        )
    if dropped_specs:
        envelope["dropped"] = dropped_specs
        envelope.setdefault("notes", []).append(
            f"[budget-clipped] {dropped_specs} spec(s) not spawned "
            "(per-turn delegation cap reached)."
        )
    return envelope


def _normalize_envelope_result(
    r: Any,
    *,
    successes: list[dict[str, Any]],
    failures: list[dict[str, Any]],
    outputs: list[str],
    partial_outputs: list[dict[str, Any]],
) -> None:
    """Classify and project one raw lane result into envelope accumulator lists."""
    if not isinstance(r, dict):
        failures.append(
            {
                "role": "?",
                "agent_id": "?",
                "error": f"non-dict result: {r!r}",
                "error_type": "malformed",
            }
        )
        return
    agent_id = str(r.get("agent_id") or "")
    resolved_to = r.get("resolved_to")
    output = str(r.get("output") or "")
    common = {
        "role": str(r.get("role") or r.get("custom_role") or agent_id),
        "agent_id": agent_id,
        "display_name": r.get("display_name")
        or _display_name_for_agent_id(str(resolved_to or agent_id)),
        "spec_index": r.get("spec_index"),
        "task_label": r.get("task_label"),
        "bb_key": r.get("bb_key"),
        "task_preview": r.get("task_preview"),
        "codename": r.get("codename"),
        "avatar": r.get("avatar"),
        "resolved_to": resolved_to,
        "custom_role": r.get("custom_role"),
        "iteration_count": r.get("iteration_count") or r.get("rounds_completed"),
        "rounds_completed": r.get("rounds_completed") or r.get("iteration_count"),
        "duration_s": r.get("duration_s"),
        "files_touched": list(r.get("files_touched") or []),
        "retried": bool(r.get("retried") or r.get("retry_attempted")),
        "round_cap_exceeded": bool(r.get("round_cap_exceeded")),
        "partial": bool(r.get("partial")),
        "subagent_route_decision": r.get("subagent_route_decision"),
        **{
            key: r[key]
            for key in (
                "isolated",
                "worktree",
                "artifact_handoff",
                "artifacts",
                "retry_allowed",
                "artifact_reconciliation_error",
                "retained_workspace",
            )
            if key in r
        },
    }
    if r.get("success"):
        success_entry = {**common, "output": output}
        if "parsed" in r:
            success_entry["parsed"] = r.get("parsed")
        if "schema_ok" in r:
            success_entry["schema_ok"] = r.get("schema_ok")
        for isolation_field in ("isolated", "branch", "diff"):
            if isolation_field in r:
                success_entry[isolation_field] = r.get(isolation_field)
        successes.append(success_entry)
        if output.strip():
            outputs.append(output)
        return

    error = str(r.get("error") or "")
    failure = {
        **common,
        "error": error,
        "error_type": _derive_error_type(r),
        "output": output,
        "partial_output": output,
        "status": r.get("status"),
    }
    failures.append(
        {
            key: value
            for key, value in failure.items()
            if key == "retry_allowed" or value not in (None, "", [], False)
        }
    )
    if output.strip():
        partial_outputs.append(
            {
                "agent_id": agent_id,
                "spec_index": r.get("spec_index"),
                "task_label": r.get("task_label"),
                "error": error,
                "error_type": _derive_error_type(r),
                "output": output,
            }
        )


def _build_envelope_notes_and_warning(
    *,
    success_count: int,
    failure_count: int,
    total: int,
    partial: bool,
    failures: list[dict[str, Any]],
) -> tuple[list[str], str, str]:
    """Build degradation notes, status_summary, and honesty_warning for the envelope."""
    notes: list[str] = []
    if partial:
        seen: set[str] = set()
        reasons: list[str] = []
        for f in failures:
            et = f.get("error_type") or "unknown"
            if et not in seen:
                seen.add(et)
                reasons.append(et)
        notes.append(
            f"[partial-degradation] {success_count}/{total} sub-agents "
            f"completed; {failure_count} failed "
            f"(reasons: {', '.join(reasons)}). Synthesise from the "
            "available outputs unless they're insufficient — in that "
            "case escalate to the user."
        )

    status_summary = (
        f"{success_count}/{total} sub-agents succeeded" if total else "0/0 sub-agents succeeded"
    )
    honesty_warning = (
        "Sub-agent outputs are delegated reports, not independently verified facts. "
        "Before presenting factual or code-audit claims, the parent must check their "
        "cited file/tool/source evidence and label anything unchecked as unverified."
    )
    if partial:
        failed_labels = [
            str(f.get("task_label") or f.get("agent_id") or f.get("role") or "?") for f in failures
        ]
        honesty_warning += (
            " "
            "PARTIAL RUN: do not claim all sub-agents completed. "
            f"State that {status_summary}; failed lanes: "
            f"{', '.join(failed_labels)}."
        )
    elif failure_count > 0:
        honesty_warning += (
            " "
            "FAILED RUN: no sub-agent completed successfully. Do not present "
            "a complete multi-agent result unless you independently filled "
            "the gaps and disclose that fallback."
        )
    return notes, status_summary, honesty_warning
