"""Lightweight compatibility shim for legacy ``stream_react_loop`` / ``run_react_loop``.

All real tool-capable and text-adapter turns now run through Echo's native
engine via ``runtime.execution.agent_loop``. This module preserves shared
symbol re-exports plus a minimal bounded loop for ``mock/*``, ``--mock-response``,
chat turns, and unit-test doubles without the retired 16k-LOC text-parsing body.
"""

from __future__ import annotations

import json
import logging as logging
import re as re
import time as time
from collections.abc import (
    Callable as Callable,
)
from collections.abc import (
    Generator as Generator,
)
from typing import (
    TYPE_CHECKING as TYPE_CHECKING,
)
from typing import (
    Any as Any,
)
from uuid import UUID, uuid4

from runtime.core.cerebrum._loop_context_attachments import (
    _build_user_message_content as _build_user_message_content,
)
from runtime.core.cerebrum._loop_context_attachments import (
    _image_blocks_from_attachments as _image_blocks_from_attachments,
)
from runtime.core.cerebrum._loop_context_attachments import (
    _looks_like_image_attachment as _looks_like_image_attachment,
)
from runtime.core.cerebrum.explicit_reads import (
    _explicit_no_tool_goal as _explicit_no_tool_goal,
)
from runtime.core.cerebrum.explicit_reads import (
    _explicit_read_only_goal as _explicit_read_only_goal,
)
from runtime.core.cerebrum.explicit_reads import (
    _simple_conversational_goal as _simple_conversational_goal,
)
from runtime.core.cerebrum.goal_analysis import (
    _goal_requests_code_mutation as _goal_requests_code_mutation,
)
from runtime.core.cerebrum.loop_controls import (
    _disabled_guard_labels as _disabled_guard_labels,
)
from runtime.core.cerebrum.loop_controls import (
    _disabled_guards_from_yaml as _disabled_guards_from_yaml,
)
from runtime.core.cerebrum.loop_controls import (
    _estimate_context_fullness as _estimate_context_fullness,
)
from runtime.core.cerebrum.loop_controls import (
    _guard_hit_recorder as _guard_hit_recorder,
)
from runtime.core.cerebrum.loop_controls import (
    _reset_disabled_set_for_tests as _reset_disabled_set_for_tests,
)
from runtime.core.cerebrum.loop_controls import (
    _reset_guard_telemetry_for_tests as _reset_guard_telemetry_for_tests,
)
from runtime.core.cerebrum.loop_controls import (
    _reset_react_variants_for_tests as _reset_react_variants_for_tests,
)
from runtime.core.cerebrum.loop_controls import (
    get_react_variant_stats as get_react_variant_stats,
)
from runtime.core.cerebrum.loop_controls import (
    pick_react_variant as pick_react_variant,
)
from runtime.core.cerebrum.loop_controls import (
    record_react_variant_result as record_react_variant_result,
)
from runtime.core.cerebrum.loop_guards import (
    _code_mode_completion_guard as _code_mode_completion_guard,
)
from runtime.core.cerebrum.loop_guards import (
    _explicit_source_paths as _explicit_source_paths,
)
from runtime.core.cerebrum.loop_guards import (
    _failed_verification_followup_guard as _failed_verification_followup_guard,
)
from runtime.core.cerebrum.loop_guards import (
    _redundant_green_verification_guard as _redundant_green_verification_guard,
)
from runtime.core.cerebrum.loop_guards import (
    _unverified_write_followup_guard as _unverified_write_followup_guard,
)
from runtime.core.cerebrum.loop_parsing import (
    _extract_final_answer as _extract_final_answer,
)
from runtime.core.cerebrum.loop_parsing import (
    _format_action as _format_action,
)
from runtime.core.cerebrum.loop_parsing import (
    _is_format_violation as _is_format_violation,
)
from runtime.core.cerebrum.loop_parsing import (
    _looks_like_special_tool_envelope as _looks_like_special_tool_envelope,
)
from runtime.core.cerebrum.loop_parsing import (
    _parse_action as _parse_action,
)
from runtime.core.cerebrum.loop_parsing import (
    _parse_reasoning_action_fallback as _parse_reasoning_action_fallback,
)
from runtime.core.cerebrum.loop_parsing import (
    _parse_step as _parse_step,
)
from runtime.core.cerebrum.loop_parsing import (
    _placeholder_observation as _placeholder_observation,
)
from runtime.core.cerebrum.loop_types import (
    REACT_NO_TOOLS_NOTE as REACT_NO_TOOLS_NOTE,
)
from runtime.core.cerebrum.loop_types import (
    REACT_OBSERVATION_FOLLOWUP as REACT_OBSERVATION_FOLLOWUP,
)
from runtime.core.cerebrum.loop_types import (
    REACT_SYSTEM_PROMPT_BASE as REACT_SYSTEM_PROMPT_BASE,
)
from runtime.core.cerebrum.loop_types import (
    ReActResult as ReActResult,
)
from runtime.core.cerebrum.loop_types import (
    ReActStep as ReActStep,
)
from runtime.core.cerebrum.pause_control import (
    turn_wall_time_cap_s as turn_wall_time_cap_s,
)
from runtime.core.cerebrum.react_deprecation import record_react_legacy_invocation
from runtime.core.cerebrum.todo_protocol import (
    _todo_completion_before_write_guard as _todo_completion_before_write_guard,
)
from runtime.core.cerebrum.todo_protocol import (
    _todo_prewrite_guard as _todo_prewrite_guard,
)
from runtime.core.cerebrum.todo_protocol import (
    _todo_reconciliation_guard as _todo_reconciliation_guard,
)
from runtime.execution.model_backoff import RateLimitRetry, model_events_with_backoff
from runtime.platform.config.builder import StackProtocol as StackProtocol
from runtime.platform.config.schema import (
    BUDGET_DEFAULT_MAX_TOKENS as BUDGET_DEFAULT_MAX_TOKENS,
)
from runtime.platform.config.schema import (
    BUDGET_DEFAULT_MAX_USD as BUDGET_DEFAULT_MAX_USD,
)
from runtime.platform.models import (
    ParsedIntent as ParsedIntent,
)
from runtime.platform.models import (
    Step as Step,
)
from runtime.platform.models import (
    TaskId as TaskId,
)
from runtime.platform.models.llm import Message, ModelRequest
from runtime.platform.models.rescue_policy import (
    next_custom_model_fallback as next_custom_model_fallback,
)
from runtime.safety.approval.approval_gate import ApprovalProvider as ApprovalProvider
from runtime.safety.approval.cancellation import OperationCancelled, current_cancellation_token

if TYPE_CHECKING:
    from runtime.execution.agents.base import Agent

_logger = logging.getLogger(__name__)
_FINAL_ANSWER_PREFIX_RE = re.compile(r"^\s*Final Answer\s*:\s*", re.IGNORECASE)


def _mark_subagent_owner_thread(thread_id: str, *, busy: bool) -> None:
    if not thread_id:
        return
    try:
        from runtime.execution.subagents.sessions import get_subagent_session_store

        store = get_subagent_session_store()
        if store is None:
            return
        if busy:
            store.mark_thread_busy(thread_id)
        else:
            store.mark_thread_idle(thread_id)
    except Exception:  # noqa: BLE001 — owner-status mirroring is best-effort
        _logger.debug("subagent owner-status mirror failed", exc_info=True)


def _strip_final_answer_prefix(text: str) -> str:
    extracted = _extract_final_answer(text or "")
    candidate = extracted if extracted is not None else (text or "")
    return _FINAL_ANSWER_PREFIX_RE.sub("", candidate).strip()


def _build_compat_messages(intent: ParsedIntent) -> list[Message]:
    user_ctx = intent.user_context or {}
    messages: list[Message] = [Message(role="system", content=REACT_SYSTEM_PROMPT_BASE)]
    for item in user_ctx.get("conversation_messages") or ():
        if isinstance(item, Message):
            messages.append(item)
        elif isinstance(item, dict) and item.get("role") in {"system", "user", "assistant", "tool"}:
            messages.append(
                Message(
                    role=item["role"],
                    content=item.get("content", ""),
                )
            )
    user_content = _build_user_message_content(intent.raw, user_ctx.get("attachments"))
    messages.append(Message(role="user", content=user_content))
    return messages


def _invoke_compat_router(
    router: Any,
    req: ModelRequest,
    iteration: int,
) -> Generator[dict[str, Any], None, tuple[str, list[Any], int, int, float]]:
    in_tok = 0
    out_tok = 0
    usd = 0.0
    text_chunks: list[str] = []
    final_resp: Any = None

    streaming = hasattr(router, "call_stream")

    def start() -> Any:
        return router.call_stream(req) if streaming else iter((router.call(req),))

    for event in model_events_with_backoff(start):
        if isinstance(event, RateLimitRetry):
            if event.waiting:
                yield {
                    "type": "commentary_delta",
                    "delta": event.message,
                    "progress_source": "runtime",
                    "iteration": iteration,
                }
            else:
                yield {
                    "type": "react_retry",
                    "kind": "rate_limit_backoff",
                    "iteration": iteration,
                    "attempt": event.attempt,
                }
            continue
        if not streaming:
            final_resp = event
            continue
        etype = getattr(event, "type", None)
        if etype == "thinking_delta" and getattr(event, "delta", ""):
            yield {"type": "thinking_delta", "delta": str(event.delta)}
        elif etype == "text_delta" and getattr(event, "delta", ""):
            text_chunks.append(str(event.delta))
        elif etype == "done":
            final_resp = getattr(event, "final", None)

    full_text = "".join(text_chunks)
    tool_calls: list[Any] = []
    if final_resp is not None:
        if not full_text:
            full_text = str(getattr(final_resp, "text", "") or "")
        tool_calls = list(getattr(final_resp, "tool_calls", None) or ())
        in_tok = int(getattr(final_resp, "input_tokens", 0) or 0)
        out_tok = int(getattr(final_resp, "output_tokens", 0) or 0)
        cost = getattr(final_resp, "cost", None)
        if cost is not None:
            usd = float(getattr(cost, "usd", 0.0) or 0.0)
    return full_text, tool_calls, in_tok, out_tok, usd


def _record_compat_trajectory(
    stack: Any,
    task_id: str,
    thread_id: str,
    *,
    started_at: Any,
    had_tool_error: bool,
    total_in: int,
    total_out: int,
    total_usd: float,
) -> None:
    """Persist a bounded compatibility trajectory event when a journal is wired."""
    journal = getattr(stack, "journal", None)
    if journal is None or not hasattr(journal, "write"):
        return
    try:
        from datetime import UTC, datetime

        from runtime.memory.journal import TrajectoryEvent
        from runtime.platform.models import (
            ArmId,
            CostEntry,
            Trajectory,
            TrajectoryId,
            TrajectoryOutcome,
        )

        journal_task_id = TaskId(UUID(task_id))
        event = TrajectoryEvent(
            task_id=journal_task_id,
            arm_id=ArmId("react"),
            trajectory=Trajectory(
                trajectory_id=TrajectoryId(uuid4()),
                task_id=journal_task_id,
                thread_id=thread_id or None,
                arm_id=ArmId("react"),
                strategy_id="react_loop",
                steps=[],
                outcome=TrajectoryOutcome(
                    success=not had_tool_error,
                    cost=CostEntry(
                        input_tokens=total_in,
                        output_tokens=total_out,
                        usd=total_usd,
                    ),
                ),
                started_at=started_at,
                completed_at=datetime.now(UTC),
            ),
        )
        journal.write(event)
    except Exception as exc:  # noqa: BLE001 — compat telemetry must never break the loop
        _logger.debug("compat trajectory journal write skipped: %s", exc)


def _stream_react_loop_impl(
    stack: Any,
    intent: ParsedIntent,
    agent: Agent | None = None,  # noqa: ARG001
    *,
    model: str | None = None,
    max_iterations: int = 30,
    temperature: float = 0.3,
    enable_tools: bool = True,
    resume_task_id: TaskId | str | None = None,  # noqa: ARG001
    thread_id: str = "",
    max_tokens_budget: int = BUDGET_DEFAULT_MAX_TOKENS,  # noqa: ARG001
    max_usd_budget: float = BUDGET_DEFAULT_MAX_USD,  # noqa: ARG001
    approval_provider: ApprovalProvider | None = None,  # noqa: ARG001
    output_chunk_sink: Callable[[str, str, str], None] | None = None,  # noqa: ARG001
    step_evaluator: Callable[[dict[str, Any]], Any] | None = None,  # noqa: ARG001
    planning_mode: bool = False,  # noqa: ARG001
    reasoning_effort: str | None = None,  # noqa: ARG001
    steering_drain: Callable[[], list[str]] | None = None,  # noqa: ARG001
    on_auto_parallel_batch: Callable[[str], None] | None = None,  # noqa: ARG001
) -> Generator[dict[str, Any], None, ReActResult]:
    from datetime import UTC, datetime

    from runtime.execution.tool_engine.native_tool_execution import execute_native_tool_call

    started_at = datetime.now(UTC)
    task_id = uuid4().hex
    router = getattr(getattr(stack, "planner", None), "router", None)
    executor = getattr(stack, "executor", None)
    effective_model = (
        model or getattr(getattr(stack, "planner", None), "planner_model", None) or "mock/react"
    )
    yield {"type": "react_started", "task_id": task_id, "engine": "echo-compat"}

    if router is None:
        yield {
            "type": "react_error",
            "kind": "missing_router",
            "message": "planner.router unavailable",
        }
        return ReActResult(final_answer="", terminated_reason="missing_router", success=False)

    messages = _build_compat_messages(intent)
    steps: list[ReActStep] = []
    total_in = 0
    total_out = 0
    total_usd = 0.0
    final_answer = ""
    raw_allowlist = (intent.user_context or {}).get("tool_allowlist")
    allow_set = (
        {str(name).strip() for name in raw_allowlist if str(name).strip()}
        if isinstance(raw_allowlist, (list, tuple, set, frozenset)) and raw_allowlist
        else None
    )

    for iteration in range(1, max(1, int(max_iterations)) + 1):
        if current_cancellation_token().is_cancelled:
            yield {"type": "react_cancelled", "task_id": task_id}
            return ReActResult(
                final_answer="",
                steps=steps,
                terminated_reason="cancelled",
                success=False,
            )

        req = ModelRequest(
            model=str(effective_model),
            messages=messages,
            temperature=max(0.0, min(2.0, float(temperature))),
            max_tokens=2048,
        )
        try:
            full_text, native_calls, in_tok, out_tok, usd = yield from _invoke_compat_router(
                router, req, iteration
            )
        except OperationCancelled:
            yield {"type": "react_cancelled", "task_id": task_id}
            return ReActResult(
                final_answer="", steps=steps, terminated_reason="cancelled", success=False
            )
        total_in += in_tok
        total_out += out_tok
        total_usd += usd

        parsed_step, parsed_final = _parse_step(full_text, iteration)
        actions: list[tuple[str, str, dict[str, Any]]] = []
        if enable_tools and executor is not None:
            for tc in native_calls:
                actions.append(
                    (
                        str(getattr(tc, "id", "") or uuid4().hex[:10]),
                        str(getattr(tc, "name", "") or ""),
                        dict(getattr(tc, "input", None) or {}),
                    )
                )
            if not actions:
                for raw_act in parsed_step.actions or (
                    [parsed_step.action] if parsed_step.action else []
                ):
                    parsed = _parse_action(raw_act)
                    if parsed is not None and parsed[0] != "none":
                        actions.append((uuid4().hex[:10], parsed[0], dict(parsed[1])))

        if not actions:
            final_answer = (
                parsed_final.strip()
                if isinstance(parsed_final, str) and parsed_final.strip()
                else _strip_final_answer_prefix(full_text)
            )
            if final_answer:
                yield {"type": "text_delta", "delta": final_answer}
            break

        receipts: list[dict[str, object]] = []
        observations: list[str] = []
        for call_id, name, args in actions:
            if allow_set is not None and name not in allow_set:
                obs, is_err = (f"(tool not in allowlist: {name})", True)
            else:
                yield {
                    "type": "tool_start",
                    "tool_call_id": call_id,
                    "tool_name": name,
                    "name": name,
                    "input_preview": json.dumps(args, ensure_ascii=False)[:200],
                }
                obs, is_err = execute_native_tool_call(
                    stack, {"id": call_id, "name": name, "input": args}
                )
            yield {
                "type": "tool_end",
                "tool_call_id": call_id,
                "tool_name": name,
                "name": name,
                "success": not is_err,
                "status": "done" if not is_err else "error",
                "output_preview": obs[:500],
            }
            observations.append(f"{name}: {obs}")
            receipts.append(
                {
                    "tool_name": name,
                    "ok": not is_err,
                    "observation": obs,
                    "call_id": call_id,
                    "trusted_execution": True,
                    "execution_source": "echo-compat",
                }
            )
        parsed_step.observation = "\n".join(observations)
        parsed_step.action_results = receipts
        steps.append(parsed_step)
        messages.append(Message(role="assistant", content=full_text))
        messages.append(Message(role="user", content=f"Observation: {parsed_step.observation}"))
    else:
        final_answer = _strip_final_answer_prefix(steps[-1].raw_llm_output if steps else "")

    receipt: dict[str, object] = {
        "engine": "echo-compat",
        "thread_id": thread_id,
        "tokens": {"input_tokens": total_in, "output_tokens": total_out, "usd": total_usd},
    }
    had_tool_error = any(not r.get("ok", True) for s in steps for r in (s.action_results or []))
    _record_compat_trajectory(
        stack,
        task_id,
        thread_id,
        started_at=started_at,
        had_tool_error=had_tool_error,
        total_in=total_in,
        total_out=total_out,
        total_usd=total_usd,
    )
    yield {
        "type": "react_completed",
        "success": True,
        "final_answer": final_answer,
        "completion_receipt": receipt,
    }
    return ReActResult(
        final_answer=final_answer,
        steps=steps,
        terminated_reason="final_answer",
        success=True,
        completion_receipt=receipt,
    )


def stream_react_loop(
    stack: StackProtocol,
    intent: ParsedIntent,
    agent: Agent | None,
    *,
    model: str | None = None,
    max_iterations: int = 30,
    temperature: float = 0.3,
    enable_tools: bool = True,
    resume_task_id: TaskId | str | None = None,  # noqa: ARG001
    thread_id: str = "",
    max_tokens_budget: int = BUDGET_DEFAULT_MAX_TOKENS,  # noqa: ARG001
    max_usd_budget: float = BUDGET_DEFAULT_MAX_USD,  # noqa: ARG001
    approval_provider: ApprovalProvider | None = None,  # noqa: ARG001
    output_chunk_sink: Callable[[str, str, str], None] | None = None,  # noqa: ARG001
    step_evaluator: Callable[[dict[str, Any]], Any] | None = None,  # noqa: ARG001
    planning_mode: bool = False,  # noqa: ARG001
    reasoning_effort: str | None = None,  # noqa: ARG001
    steering_drain: Callable[[], list[str]] | None = None,  # noqa: ARG001
    on_auto_parallel_batch: Callable[[str], None] | None = None,  # noqa: ARG001
) -> Generator[dict[str, Any], None, ReActResult | None]:
    """Compat bounded ReAct loop for mock/chat/fallback callers."""
    _mark_subagent_owner_thread(thread_id, busy=True)
    record_react_legacy_invocation("stream_react_loop", reason=f"thread={thread_id or 'anon'}")
    try:
        return (
            yield from _stream_react_loop_impl(
                stack,
                intent,
                agent,
                model=model,
                max_iterations=max_iterations,
                temperature=temperature,
                enable_tools=enable_tools,
                resume_task_id=resume_task_id,
                thread_id=thread_id,
                max_tokens_budget=max_tokens_budget,
                max_usd_budget=max_usd_budget,
                approval_provider=approval_provider,
                output_chunk_sink=output_chunk_sink,
                step_evaluator=step_evaluator,
                planning_mode=planning_mode,
                reasoning_effort=reasoning_effort,
                steering_drain=steering_drain,
                on_auto_parallel_batch=on_auto_parallel_batch,
            )
        )
    finally:
        _mark_subagent_owner_thread(thread_id, busy=False)


def run_react_loop(
    stack: StackProtocol,
    intent: ParsedIntent,
    agent: Agent | None,
    *,
    model: str | None = None,
    max_iterations: int = 30,
    temperature: float = 0.3,
    enable_tools: bool = True,
    resume_task_id: TaskId | str | None = None,
    thread_id: str | None = None,
    max_tokens_budget: int = BUDGET_DEFAULT_MAX_TOKENS,
    max_usd_budget: float = BUDGET_DEFAULT_MAX_USD,
    approval_provider: ApprovalProvider | None = None,
    step_evaluator: Callable[[dict[str, Any]], Any] | None = None,
) -> ReActResult | None:
    gen = stream_react_loop(
        stack,
        intent,
        agent,
        model=model,
        max_iterations=max_iterations,
        temperature=temperature,
        enable_tools=enable_tools,
        resume_task_id=resume_task_id,
        thread_id=thread_id or "",
        max_tokens_budget=max_tokens_budget,
        max_usd_budget=max_usd_budget,
        approval_provider=approval_provider,
        step_evaluator=step_evaluator,
    )
    try:
        while True:
            next(gen)
    except StopIteration as stop:
        return stop.value  # type: ignore[no-any-return]
