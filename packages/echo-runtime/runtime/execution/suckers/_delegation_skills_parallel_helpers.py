"""Private helper functions for ``_delegation_skills_parallel``."""

from __future__ import annotations

import concurrent.futures as _cf
import logging
import subprocess
import time
from collections.abc import Callable
from contextvars import copy_context
from dataclasses import dataclass
from typing import Any

from ._delegation_skills_agent import _propagate_hierarchical_delegation
from ._delegation_skills_common import (
    _delegation_budget_exhausted_message,
    _empty_parallel_result,
    _is_registered_persona_id,
    _parallel_route_decision,
    _resolve_custom_agent_id,
    _role_defaults_to_cheap,
    _should_auto_retry,
    _skill_context_from_spec,
    _wrap_prompt_with_role_label,
)
from .delegation_budget import (
    compute_fingerprint as _compute_fingerprint,
)
from .delegation_budget import (
    remaining_flat_delegations as _remaining_flat_delegations,
)

_LANE_CALL_ERRORS = (
    ConnectionError,
    TimeoutError,
    TypeError,
    ValueError,
    OSError,
    subprocess.SubprocessError,
)


@dataclass(frozen=True)
class _ParallelRunContext:
    """Shared execution environment passed from the parent thread to worker lanes."""

    session: Any
    context: dict[str, Any] | None
    parent_meta: Any
    total_lanes: int
    parent_tool_use_id: str
    ambient_react_stack: Any
    lane_cancellations: dict[int, Any]
    orch_budget: Any
    turn_id: str | None
    timeout_s: int
    record_delegation: Callable[..., Any]
    logger: logging.Logger


def _validate_and_clean_specs(
    specs: list[dict[str, Any]],
    *,
    allowed: set[str],
    context: dict[str, Any] | None,
) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
    """Validate, normalize, and disambiguate requested parallel lane specs."""
    cleaned: list[dict[str, Any]] = []
    for raw in specs:
        if not isinstance(raw, dict):
            continue
        aid_raw = (
            raw.get("agent_id")
            or raw.get("agent_name")
            or raw.get("agent")
            or raw.get("role")
            or raw.get("name")
            or ""
        )
        prm = (
            raw.get("prompt")
            or raw.get("task")
            or raw.get("message")
            or raw.get("query")
            or raw.get("description")
            or raw.get("instruction")
            or raw.get("goal")
            or ""
        )
        if not aid_raw and prm:
            aid_raw = "researcher"
        if not aid_raw or not prm:
            continue
        if _is_registered_persona_id(str(aid_raw)):
            return [], _empty_parallel_result(
                f"Registered persona {aid_raw!r} is a team member, not a solo subagent. "
                "Pass virtual temporary roles (e.g. explorer, researcher, reviewer, or a "
                "custom task role like 'deps-auditor') instead.",
            )
        aid_resolved, role_label = _resolve_custom_agent_id(str(aid_raw), allowed)
        if aid_resolved not in allowed:
            return [], _empty_parallel_result(
                f"no fallback subagent available for {aid_raw!r}. Available: {sorted(allowed)}.",
            )
        cheap_flag = (
            bool(raw.get("cheap")) if "cheap" in raw else _role_defaults_to_cheap(str(aid_resolved))
        )
        cleaned.append(
            {
                "spec_index": len(cleaned),
                "agent_id": aid_resolved,
                "agent_id_original": str(aid_raw),
                "bb_key": str(raw.get("bb_key") or raw.get("key") or "").strip(),
                "prompt": _wrap_prompt_with_role_label(str(prm), role_label),
                "task_preview": str(prm).replace("\n", " ").strip()[:240],
                "task_id": str(
                    raw.get("task_id") or raw.get("bb_key") or f"task-{len(cleaned) + 1}"
                ).strip()[:160],
                "objective": str(raw.get("objective") or prm).strip()[:4000],
                "inputs": raw.get("inputs") if raw.get("inputs") is not None else [],
                "deliverable": str(raw.get("deliverable") or "").strip()[:2000],
                "dependencies": raw.get("dependencies") or [],
                "acceptance_criteria": raw.get("acceptance_criteria") or [],
                "role_label": role_label,
                "cheap": cheap_flag,
                "context": _skill_context_from_spec(raw, context),
                "output_schema": raw.get("output_schema"),
                "input_files": raw.get("input_files"),
                "output_files": raw.get("output_files"),
                # Filesystem isolation opt-in is strictly boolean; never accept a path.
                "isolate": bool(raw.get("isolate")),
                "allow_subdelegation": bool(raw.get("allow_subdelegation", False)),
            }
        )

    if not cleaned:
        return [], _empty_parallel_result("no valid {agent_id, prompt} entries in specs")

    id_totals: dict[str, int] = {}
    for item in cleaned:
        key = str(item["agent_id_original"]).strip().lower()
        id_totals[key] = id_totals.get(key, 0) + 1
    id_seen: dict[str, int] = {}
    for item in cleaned:
        raw_name = str(item["agent_id_original"]).strip()
        key = raw_name.lower()
        if id_totals.get(key, 0) > 1:
            idx = id_seen.get(key, 0) + 1
            id_seen[key] = idx
            sep = " " if (not raw_name.isascii() or " " in raw_name) else "-"
            item["lane_requested_id"] = f"{raw_name}{sep}{idx}"
        else:
            item["lane_requested_id"] = raw_name
    return cleaned, None


def _apply_flat_guardrail_caps(
    cleaned: list[dict[str, Any]],
    *,
    turn_id: str | None,
    orch_budget: Any,
) -> tuple[list[dict[str, Any]], int]:
    """Enforce optional guardrail and flat remaining-slot limits when not orchestrated."""
    dropped_specs = 0
    if orch_budget is None and turn_id:
        try:
            from runtime.execution.agents.org_management import (
                default_delegation_config_path,
                load_delegation_config,
            )

            if default_delegation_config_path().is_file():
                guardrails = load_delegation_config().get("guardrails") or {}
                max_parallel = int(guardrails.get("max_parallel_delegations") or 0)
                if max_parallel > 0 and len(cleaned) > max_parallel:
                    dropped_specs += len(cleaned) - max_parallel
                    cleaned = cleaned[:max_parallel]
        except Exception:  # noqa: BLE001 — optional guardrail cap
            pass
    if orch_budget is None:
        slots = _remaining_flat_delegations(turn_id)
        if slots is not None and len(cleaned) > slots:
            dropped_specs += len(cleaned) - slots
            cleaned = cleaned[:slots]
    return cleaned, dropped_specs


def _resolve_completion_target(
    policy: str,
    quorum: int | str | None,
    total: int,
) -> tuple[int | None, dict[str, Any] | None]:
    """Compute the required completed/succeeded lane count for the completion policy."""
    if policy == "quorum":
        try:
            completion_target = int(quorum) if quorum is not None else total // 2 + 1
        except (TypeError, ValueError):
            return None, _empty_parallel_result("quorum must be an integer")
        return max(1, min(completion_target, total)), None
    return (total if policy == "all" else 1), None


def _prepare_parallel_execution(
    cleaned: list[dict[str, Any]],
    *,
    session: Any,
    context: dict[str, Any] | None,
    policy: str,
    quorum: int | str | None,
    timeout_s: int,
    parent_sess: Any,
    turn_id: str | None,
    orch_budget: Any,
    check_absolute_cap: Callable[..., tuple[int, bool]],
    record_delegation: Callable[..., Any],
    logger: logging.Logger,
) -> tuple[
    list[dict[str, Any]],
    int,
    int,
    _ParallelRunContext | None,
    dict[str, Any] | None,
]:
    """Check delegation caps, build cancellation sources, and pack ``_ParallelRunContext``."""
    if session is None:
        session = parent_sess
    parent_meta = getattr(session, "metadata", None) if session is not None else None
    try:
        from runtime.platform.process.session import current_parent_tool_use_id

        parent_tool_use_id = str(current_parent_tool_use_id() or "")
    except (ImportError, AttributeError):
        parent_tool_use_id = ""
    if not parent_tool_use_id and isinstance(parent_meta, dict):
        parent_tool_use_id = str(parent_meta.get("_active_parent_tool_use_id") or "")

    cur_count, within = check_absolute_cap(turn_id, budget=orch_budget)
    if not within:
        return (
            cleaned,
            0,
            0,
            None,
            _empty_parallel_result(
                _delegation_budget_exhausted_message(
                    cur_count,
                    budget=orch_budget,
                    action="Do the rest yourself · do NOT call_agent again.",
                ),
            ),
        )

    cleaned, dropped_specs = _apply_flat_guardrail_caps(
        cleaned,
        turn_id=turn_id,
        orch_budget=orch_budget,
    )
    completion_target, target_err = _resolve_completion_target(policy, quorum, len(cleaned))
    if target_err is not None or completion_target is None:
        assert target_err is not None
        return cleaned, dropped_specs, 0, None, target_err

    from runtime.safety.approval.cancellation import CancellationSource

    lane_cancellations = {int(spec["spec_index"]): CancellationSource() for spec in cleaned}
    try:
        from runtime.execution.subagents._ambient import current_react_stack

        ambient_react_stack = current_react_stack()
    except (ImportError, AttributeError):
        ambient_react_stack = None

    run_ctx = _ParallelRunContext(
        session=session,
        context=context,
        parent_meta=parent_meta,
        total_lanes=len(cleaned),
        parent_tool_use_id=parent_tool_use_id,
        ambient_react_stack=ambient_react_stack,
        lane_cancellations=lane_cancellations,
        orch_budget=orch_budget,
        turn_id=turn_id,
        timeout_s=timeout_s,
        record_delegation=record_delegation,
        logger=logger,
    )
    return cleaned, dropped_specs, completion_target, run_ctx, None


def _invoke_subagent_lane(
    spec: dict[str, Any],
    call_context: dict[str, Any],
    *,
    timeout_s: int,
    session: Any,
) -> dict[str, Any]:
    """Invoke ``call_subagent`` lazily so test monkeypatches on ``subagents`` apply."""
    from runtime.execution.subagents import call_subagent

    extra: dict[str, Any] = {
        key: spec[key] for key in ("input_files", "output_files") if spec.get(key) is not None
    }
    if spec.get("isolate"):
        extra["isolate"] = True
    return call_subagent(
        agent_id=spec["agent_id"],
        prompt=spec["prompt"],
        context=call_context,
        timeout_s=timeout_s,
        timeout_seconds=float(timeout_s),
        session=session,
        use_cheap_model=(bool(spec["cheap"]) if "cheap" in spec else None),
        output_schema=spec.get("output_schema"),
        **extra,
    )


def _lane_failure_result(
    spec: dict[str, Any],
    *,
    original_id: Any,
    role_label: Any,
    task_label: Any,
    route_decision: dict[str, Any],
    status: str,
    error: str,
    error_type: str,
) -> dict[str, Any]:
    """Build a uniform failed-lane result for pre-execution blocks/cancellations."""
    return {
        "agent_id": original_id,
        "resolved_to": spec.get("agent_id"),
        "custom_role": role_label,
        "output": "",
        "success": False,
        "status": status,
        "error": error,
        "error_type": error_type,
        "spec_index": spec.get("spec_index"),
        "task_label": task_label,
        "bb_key": spec.get("bb_key"),
        "task_preview": spec.get("task_preview"),
        "subagent_route_decision": route_decision,
    }


def _maybe_retry_lane(
    spec: dict[str, Any],
    call_context: dict[str, Any],
    result: dict[str, Any],
    *,
    lane_source: Any,
    task_label: Any,
    ctx: _ParallelRunContext,
    scoped_cancellation: Callable[[Any], Any],
) -> dict[str, Any]:
    """Auto-retry a lane once on transient failure when budget and policy permit."""
    if not (
        not spec.get("isolate")
        and not lane_source.is_cancelled
        and spec.get("input_files") is None
        and spec.get("output_files") is None
        and result.get("retry_allowed") is not False
        and _should_auto_retry(result)
    ):
        return result

    if ctx.orch_budget is not None and not ctx.orch_budget.try_charge():
        result["retry_skipped"] = True
        existing_err = result.get("error") or ""
        result["error"] = (
            f"{existing_err} (retry skipped: "
            f"{_delegation_budget_exhausted_message(ctx.orch_budget.used, budget=ctx.orch_budget, action='Retry skipped.')})"
        )
        return result

    try:
        with scoped_cancellation(lane_source.token):
            retry = _invoke_subagent_lane(
                spec,
                call_context,
                timeout_s=ctx.timeout_s,
                session=ctx.session,
            )
        if retry.get("success"):
            retry["retried"] = True
            result = retry
            result["spec_index"] = spec.get("spec_index")
            result["task_label"] = task_label
            result["bb_key"] = spec.get("bb_key")
            result["task_preview"] = spec.get("task_preview")
        else:
            result["retried"] = True
            existing_err = result.get("error") or ""
            result["error"] = (
                f"{existing_err} (retry also failed: {retry.get('error') or 'unknown'})"
            )
    except _LANE_CALL_ERRORS:
        result["retried"] = True
    return result


def _run_parallel_lane(
    spec: dict[str, Any],
    *,
    ctx: _ParallelRunContext,
) -> dict[str, Any]:
    """Execute one sub-agent lane in a worker thread with session/budget/retry handling."""
    from runtime.safety.approval.cancellation import scoped_cancellation

    if ctx.session is not None:
        try:
            from runtime.platform.process.session import _current_session

            _current_session.set(ctx.session)
        except Exception:  # noqa: BLE001
            pass

    original_id = spec.get("agent_id_original") or spec["agent_id"]
    role_label = spec.get("role_label")
    task_label = spec.get("bb_key") or role_label or original_id
    route_decision = _parallel_route_decision(
        str(spec["agent_id"]),
        spec.get("context"),
    )
    if route_decision.get("action") == "block":
        return _lane_failure_result(
            spec,
            original_id=original_id,
            role_label=role_label,
            task_label=task_label,
            route_decision=route_decision,
            status="blocked",
            error=str(route_decision.get("reason") or "subagent blocked by routing policy"),
            error_type="subagent_route_blocked",
        )

    call_context = dict(spec.get("context") or {})
    call_context["requested_agent_id"] = str(spec.get("lane_requested_id") or original_id)
    call_context["resolved_agent_id"] = str(spec["agent_id"])
    call_context["_virtual_subagent"] = True
    _propagate_hierarchical_delegation(
        call_context,
        spec,
        ctx.context,
        ctx.parent_meta,
        ctx.total_lanes,
        ctx.logger,
    )
    if ctx.parent_tool_use_id:
        call_context["parent_tool_use_id"] = ctx.parent_tool_use_id
    if call_context.get("react_stack") is None and ctx.ambient_react_stack is not None:
        call_context["react_stack"] = ctx.ambient_react_stack
    call_context["subagent_route_decision"] = route_decision

    lane_source = ctx.lane_cancellations[int(spec["spec_index"])]
    if lane_source.is_cancelled:
        return _lane_failure_result(
            spec,
            original_id=original_id,
            role_label=role_label,
            task_label=task_label,
            route_decision=route_decision,
            status="cancelled_by_completion_policy",
            error="lane was no longer needed after completion policy settled",
            error_type="cancelled",
        )
    if ctx.orch_budget is not None and not ctx.orch_budget.try_charge():
        return _lane_failure_result(
            spec,
            original_id=original_id,
            role_label=role_label,
            task_label=task_label,
            route_decision=route_decision,
            status="budget_exhausted",
            error=_delegation_budget_exhausted_message(
                ctx.orch_budget.used,
                budget=ctx.orch_budget,
                action="This lane was not spawned.",
            ),
            error_type="budget_exhausted",
        )

    try:
        with scoped_cancellation(lane_source.token):
            result = _invoke_subagent_lane(
                spec,
                call_context,
                timeout_s=ctx.timeout_s,
                session=ctx.session,
            )
    except _LANE_CALL_ERRORS as exc:  # noqa: BLE001
        result = {
            "agent_id": spec["agent_id"],
            "output": "",
            "success": False,
            "error": f"{type(exc).__name__}: {exc}",
            "error_type": type(exc).__name__,
        }
    result["spec_index"] = spec.get("spec_index")
    result["task_label"] = task_label
    result["bb_key"] = spec.get("bb_key")
    result["task_preview"] = spec.get("task_preview")
    result["subagent_route_decision"] = route_decision

    result = _maybe_retry_lane(
        spec,
        call_context,
        result,
        lane_source=lane_source,
        task_label=task_label,
        ctx=ctx,
        scoped_cancellation=scoped_cancellation,
    )

    if ctx.orch_budget is None:
        spec_fingerprint = _compute_fingerprint(spec["agent_id"], spec["prompt"])
        ctx.record_delegation(
            ctx.turn_id,
            spec_fingerprint,
            succeeded=bool(result.get("success")),
        )
    if role_label:
        result["agent_id"] = original_id
        result["resolved_to"] = spec["agent_id"]
        result["custom_role"] = role_label
    return result


def _collect_future_result(
    future: Any,
    future_specs: dict[Any, dict[str, Any]],
) -> dict[str, Any]:
    """Unwrap one completed future or convert a worker exception into a lane failure."""
    try:
        return future.result(timeout=1)
    except _LANE_CALL_ERRORS as exc:  # noqa: BLE001
        spec = future_specs.get(future, {})
        task_label = spec.get("bb_key") or spec.get("role_label") or spec.get("agent_id_original")
        return {
            "agent_id": spec.get("agent_id_original") or spec.get("agent_id") or "?",
            "spec_index": spec.get("spec_index"),
            "task_label": task_label,
            "bb_key": spec.get("bb_key"),
            "task_preview": spec.get("task_preview"),
            "output": "",
            "success": False,
            "error": f"{type(exc).__name__}: {exc}",
            "error_type": type(exc).__name__,
        }


def _execute_parallel_pool(
    cleaned: list[dict[str, Any]],
    *,
    worker_limit: int,
    timeout_s: int,
    policy: str,
    completion_target: int,
    lane_cancellations: dict[int, Any],
    run_one: Callable[[dict[str, Any]], dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], set[Any]]:
    """Run all cleaned specs concurrently in a thread pool and enforce early-settle/timeout."""
    from runtime.safety.approval.cancellation import current_cancellation_token

    results: list[dict[str, Any]] = []
    worker_count = min(len(cleaned), worker_limit)
    pool = _cf.ThreadPoolExecutor(
        max_workers=worker_count,
        thread_name_prefix="subagent-parallel",
    )
    parent_cancellation = current_cancellation_token()

    def _make_cancel_cb(source: Any) -> Callable[[str | None], None]:
        def _cancel(reason: str | None = None) -> None:
            source.cancel(reason=reason or "parent cancelled")

        return _cancel

    unlink_parent = [
        parent_cancellation.on_cancelled(_make_cancel_cb(source))
        for source in lane_cancellations.values()
    ]
    cancelled_specs: list[dict[str, Any]] = []
    timed_out: set[Any] = set()
    try:
        future_specs = {pool.submit(copy_context().run, run_one, s): s for s in cleaned}
        pending = set(future_specs)
        deadline = (
            time.monotonic() + timeout_s * ((len(cleaned) + worker_count - 1) // worker_count) + 30
        )
        policy_satisfied = False
        policy_impossible = False

        while pending:
            remaining = max(0.0, deadline - time.monotonic())
            if remaining <= 0:
                break
            done_now, pending = _cf.wait(
                pending,
                timeout=remaining,
                return_when=_cf.FIRST_COMPLETED,
            )
            if not done_now:
                break
            for future in done_now:
                results.append(_collect_future_result(future, future_specs))

            success_count = sum(1 for result in results if result.get("success"))
            if policy == "first_completed":
                policy_satisfied = bool(results)
            elif policy == "first_success":
                policy_satisfied = success_count >= 1
            elif policy == "quorum":
                policy_satisfied = success_count >= completion_target
                policy_impossible = success_count + len(pending) < completion_target
            else:
                policy_satisfied = not pending
            if policy_satisfied or policy_impossible:
                break

        if pending and (policy_satisfied or policy_impossible):
            reason = (
                f"completion policy {policy} satisfied"
                if policy_satisfied
                else f"completion policy {policy} became impossible"
            )
            for future in pending:
                spec = future_specs.get(future, {})
                cancelled_specs.append(spec)
                source = lane_cancellations.get(int(spec.get("spec_index") or 0))
                if source is not None:
                    source.cancel(reason=reason)
                future.cancel()

        timed_out = pending if not (policy_satisfied or policy_impossible) else set()
        for f in timed_out:
            spec = future_specs.get(f, {})
            source = lane_cancellations.get(int(spec.get("spec_index") or 0))
            if source is not None:
                source.cancel(reason=f"parallel batch timed out after {timeout_s + 30}s")
            f.cancel()
            task_label = (
                spec.get("bb_key") or spec.get("role_label") or spec.get("agent_id_original")
            )
            results.append(
                {
                    "agent_id": spec.get("agent_id_original") or spec.get("agent_id") or "?",
                    "spec_index": spec.get("spec_index"),
                    "task_label": task_label,
                    "bb_key": spec.get("bb_key"),
                    "task_preview": spec.get("task_preview"),
                    "resolved_to": spec.get("agent_id"),
                    "custom_role": spec.get("role_label"),
                    "output": "",
                    "success": False,
                    "status": "timeout",
                    "error": f"subagent timed out after {timeout_s}s",
                    "error_type": "timeout",
                }
            )
    finally:
        for unlink in unlink_parent:
            unlink()
        pool.shutdown(wait=False, cancel_futures=True)

    return results, cancelled_specs, timed_out
