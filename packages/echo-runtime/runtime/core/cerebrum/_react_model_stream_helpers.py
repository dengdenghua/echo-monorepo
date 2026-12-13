"""Stream-lane sanitization, protocol leak guards, and post-stream usage accounting.

Extracted from ``react_model_stream.py`` so ``_phase_6b_model_stream`` and its
module remain below the god-file ceiling while keeping ReAct leaf dependencies
strictly acyclic (never imports ``react_loop`` or ``react_model_stream``).
"""

from __future__ import annotations

import contextlib
import logging
import re
import time
import uuid
from collections.abc import Callable, Generator
from typing import Any

from runtime.core.cerebrum.react_context import (
    _compress_context,
    _estimate_messages_tokens,
    context_budget_tokens_for_model,
)
from runtime.core.cerebrum.react_loop_state import _LoopControl, _LoopState
from runtime.core.cerebrum.react_parsing import (
    _FINAL_RE,
    _has_code_write,
    _has_react_protocol_stream_prefix,
    _has_successful_verification_observation,
    _latest_verification_observation_is_red,
    _looks_like_protocol_leak,
)
from runtime.core.cerebrum.react_types import _safe_react_error_message
from runtime.platform.models.llm import Message
from runtime.platform.models.provider_errors import ModelProviderHTTPError, describes_context_limit
from runtime.platform.models.rescue_policy import (
    is_retryable_model_error,
    is_transient_rate_limit_error,
    is_zero_quota_error,
    note_model_zero_quota,
    parse_retry_after_seconds,
)

_logger = logging.getLogger("runtime.core.cerebrum.react_model_stream")

# Plain, unanchored prose is ambiguous while the provider is still streaming:
# it can be a normal chat answer, or the beginning of a leaked ReAct/system
# transcript whose markers arrive a few chunks later. Buffer a modest prefix
# before exposing it. This keeps ordinary long answers progressive while
# giving the protocol-echo detector enough text to make a safe decision.
_ZERO_ANCHOR_STREAM_GATE_CHARS = 24

_REACT_STREAM_LEADERS = (
    "thought:",
    "action:",
    "observation:",
    "(real tool execution succeeded)",
)


def _is_context_limit_error(exc: BaseException) -> bool:
    if isinstance(exc, ModelProviderHTTPError) and exc.status_code is not None:
        return exc.context_exceeded
    return describes_context_limit(f"{type(exc).__name__}: {exc}")


def _preserves_retry_inputs(original: list[Any], compacted: list[Any]) -> bool:
    """Never retry a cheaper prompt that truncated its rules or active turn."""
    head = 0
    for message in original:
        if message.role != "system":
            break
        head += 1
    if compacted[:head] != original[:head]:
        return False
    # Tool observations and runtime reminders also occupy the user lane.
    # Keep the latest actual question (including structured content) intact.
    for message in reversed(original[head:]):
        if message.role != "user":
            continue
        if isinstance(message.content, str) and message.content.startswith(
            ("Observation:", "[SYSTEM CHECK", "<continuation-state>")
        ):
            continue
        return any(item is message for item in compacted[head:])
    return False


def _stream_answer_body(text: str) -> str:
    """Return the visible answer lane from a growing provider text buffer."""

    final_match = _FINAL_RE.search(text or "")
    return final_match.group(1) if final_match else (text or "")


_PUBLIC_UPDATE_LINE_RE = re.compile(r"^\s*(?:Update|Progress)\s*:", re.IGNORECASE)


def _strip_public_update_paragraphs(text: str) -> str:
    """Remove ``Update:``/``Progress:`` checkpoint paragraphs from the answer lane.

    In the ReAct protocol these paragraphs are public progress checkpoints that
    PHASE 6d surfaces as commentary (``commentary_delta``), never as answer
    prose. When the model writes them inside plain zero-anchor text the
    ``Final Answer:`` anchor is absent, so ``_stream_answer_body`` would
    otherwise leak the whole checkpoint into the visible answer message and the
    same sentence would appear twice (answer tail + commentary). Stripping here
    keeps the answer lane clean while the parser still recovers the checkpoint
    text for the commentary channel.

    A checkpoint paragraph starts at a line whose first token is
    ``Update:``/``Progress:`` and runs until the next blank line or end of
    text. The paragraph's trailing blank line is dropped too so the answer
    never ends up with a doubled separator.
    """
    if not text:
        return text
    out: list[str] = []
    skipping = False
    for line in text.split("\n"):
        stripped = line.lstrip()
        if skipping:
            if not stripped:
                # Blank line terminates the paragraph; swallow it so the
                # separator that preceded the checkpoint is the only one kept.
                skipping = False
            continue
        if _PUBLIC_UPDATE_LINE_RE.match(line):
            skipping = True
            continue
        out.append(line)
    return "\n".join(out)


def _stream_answer_lane(text: str) -> str:
    """Return the visible answer lane, stripping public checkpoints.

    Anchored text (has a ``Final Answer:``/``<final_answer>`` marker) is
    terminal prose and is returned as-is. Zero-anchor prose additionally
    strips ``Update:``/``Progress:`` paragraphs so the parser's checkpoint
    (surfaced by PHASE 6d as commentary) does not also leak into the answer.
    """
    body = _stream_answer_body(text)
    if _FINAL_RE.search(text or ""):
        return body
    return _strip_public_update_paragraphs(body)


def _safe_stream_end(text: str) -> int:
    """Return the exclusive end that is safe to expose for this delta.

    Only a possible protocol-leader suffix is held back.  Ordinary prose is
    still released token-by-token, so this protection does not turn short
    answers back into a single post-response dump.
    """

    if not text:
        return 0
    # Protocol markers are short. Inspect only the tail so both ``\nAct`` and
    # an already completed ``Action: echo`` leader remain private until the
    # strict parser can see the complete call. No word-boundary assumption is
    # needed; holding a rare prose suffix such as "act" for one chunk is safer
    # than exposing half a control token.
    tail_start = max(0, len(text) - 64)
    folded = text.casefold()

    def _at_protocol_boundary(index: int) -> bool:
        return index == 0 or text[index - 1].isspace() or text[index - 1] in "。.!！?？:：;；"

    for leader in _REACT_STREAM_LEADERS:
        marker_at = folded.rfind(leader, tail_start)
        if marker_at != -1 and _at_protocol_boundary(marker_at):
            return marker_at
        for prefix_len in range(1, len(leader)):
            prefix = leader[:prefix_len]
            if folded.endswith(prefix):
                prefix_at = len(text) - prefix_len
                if _at_protocol_boundary(prefix_at):
                    return prefix_at
    return len(text)


_FENCED_CODE_RE = re.compile(r"```.*?```", re.DOTALL)
_INLINE_PROTOCOL_LEAK_RE = re.compile(
    r"(?:^|[\s。.!！?？;；])(?:Action\s*:\s*(?:[A-Za-z_][A-Za-z0-9_.-]*\s*\(|\{)|"
    r"(?:Action|Thought|Observation|Update)\s*:)",
    re.IGNORECASE,
)


def _stream_has_protocol(text: str) -> bool:
    """Strict completed-marker check for an in-flight answer lane."""

    if _has_react_protocol_stream_prefix(text) or _looks_like_protocol_leak(text):
        return True
    unquoted = _FENCED_CODE_RE.sub(" ", text or "")
    return bool(_INLINE_PROTOCOL_LEAK_RE.search(unquoted))


def _ambient_subagent_session_id() -> str:
    """Return the sub-agent session id scoped by the bridge's worker thread.

    Lazily imports the ambient ContextVar so the core stream never hard-depends
    on the sub-agent runtime; unset (parent turn / one-shot child) is ``""`` and
    the usage row simply goes unattributed.
    """
    try:
        from runtime.execution.subagents._ambient import current_subagent_session_id

        return current_subagent_session_id()
    except Exception:  # noqa: BLE001 - optional attribution, never breaks streaming
        return ""


def _ambient_subagent_root_id() -> str:
    """Return the delegated root turn used by the durable spend breaker."""

    try:
        from runtime.execution.subagents._ambient import current_subagent_root_id

        return current_subagent_root_id()
    except Exception:  # noqa: BLE001 - optional attribution, never breaks streaming
        return ""


def _record_subtree_governance_usage(
    *,
    react_task_id: Any,
    iteration_idx: int,
    model_name: str,
    input_tokens: int,
    output_tokens: int,
    governance_cost: float,
    pause_controller: Any,
    thread_id: str | None,
    agent_id_for_pause: str | None,
) -> None:
    """Record subtree token/cost spend and pause if the subtree breaker trips."""
    governance_root = _ambient_subagent_root_id()
    if not (governance_root and (input_tokens or output_tokens or governance_cost)):
        return
    with contextlib.suppress(Exception):
        from runtime.execution.subagents.governance import governance_store

        governance_snapshot = governance_store().record_usage(
            governance_root,
            usage_id=(
                f"{_ambient_subagent_session_id()}:{react_task_id}:"
                f"{iteration_idx + 1}:{uuid.uuid4().hex}"
            ),
            session_id=_ambient_subagent_session_id(),
            task_id=str(react_task_id or ""),
            iteration=iteration_idx + 1,
            model=model_name,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            cost_usd=governance_cost,
        )
        if (
            governance_snapshot.get("breaker") == "tripped"
            and react_task_id is not None
            and not pause_controller.is_pause_requested(str(react_task_id))
        ):
            pause_controller.request_pause(
                task_id=str(react_task_id),
                reason="subagent_subtree_budget",
                requested_by="system",
                note=(
                    "自动暂停 · 协作子树预算已触发 · 累计 tokens "
                    f"{int(governance_snapshot.get('tokens_used') or 0):,}/"
                    f"{int(governance_snapshot.get('token_limit') or 0):,} · "
                    f"${float(governance_snapshot.get('cost_usd') or 0):.3f}/"
                    f"${float(governance_snapshot.get('cost_limit_usd') or 0):.3f}"
                ),
                thread_id=thread_id or "",
                agent_id=agent_id_for_pause,
            )


def _evaluate_budget_auto_pause(
    *,
    react_task_id: Any,
    updated: Any,
    pause_controller: Any,
    budget_pause_threshold: float,
    budget_auto_pause_enabled: bool,
    cumulative_token_auto_pause_enabled: bool,
    thread_id: str | None,
    agent_id_for_pause: str | None,
) -> None:
    """Evaluate per-task cumulative token and cost thresholds and pause if exceeded."""
    if react_task_id is None or updated is None:
        return
    token_pct = updated.tokens_spent / updated.max_tokens if updated.max_tokens > 0 else 0
    usd_pct = updated.cost_usd / updated.max_usd if updated.max_usd > 0 else 0
    context_pct = (
        updated.current_context_tokens / updated.context_capacity_tokens
        if updated.context_capacity_tokens > 0
        else 0.0
    )
    token_pressure = token_pct >= budget_pause_threshold
    cost_pressure = usd_pct >= budget_pause_threshold
    strict_token_pause = (
        budget_auto_pause_enabled and cumulative_token_auto_pause_enabled and token_pressure
    )
    hard_cost_pause = budget_auto_pause_enabled and cost_pressure
    if not (token_pressure or cost_pressure):
        return
    _logger.warning(
        "react_loop accounting budget above threshold · task %s · "
        "context %d/%d (%.0f%%) · cumulative tokens %d/%d (%.0f%%) · "
        "usd %.3f/%.3f (%.0f%%) · %s",
        react_task_id,
        updated.current_context_tokens,
        updated.context_capacity_tokens,
        context_pct * 100,
        updated.tokens_spent,
        updated.max_tokens,
        token_pct * 100,
        updated.cost_usd,
        updated.max_usd,
        usd_pct * 100,
        (
            "auto-pausing on cost"
            if hard_cost_pause
            else "auto-pausing on cumulative tokens"
            if strict_token_pause
            else "warning only"
        ),
    )
    if (hard_cost_pause or strict_token_pause) and not pause_controller.is_pause_requested(
        str(react_task_id)
    ):
        limit_label = "成本预算" if hard_cost_pause else "累计处理量"
        pause_controller.request_pause(
            task_id=str(react_task_id),
            reason="budget_near_limit",
            requested_by="system",
            note=(
                f"自动暂停 · {limit_label}临界 · 当前上下文 "
                f"{updated.current_context_tokens:,}/"
                f"{updated.context_capacity_tokens:,} · 累计 tokens "
                f"{updated.tokens_spent:,}/"
                f"{updated.max_tokens:,} "
                f"({int(token_pct * 100)}%) · "
                f"${updated.cost_usd:.3f}/"
                f"${updated.max_usd:.3f} "
                f"({int(usd_pct * 100)}%) · 加预算继续"
            ),
            thread_id=thread_id or "",
            agent_id=agent_id_for_pause,
        )


def _record_model_stream_usage(
    *,
    resp: Any,
    stack: Any,
    react_task_id: Any,
    iteration_idx: int,
    effective_model: str,
    pause_controller: Any,
    budget_pause_threshold: float,
    budget_auto_pause_enabled: bool,
    cumulative_token_auto_pause_enabled: bool,
    thread_id: str | None,
    agent_id_for_pause: str | None,
) -> None:
    """Record journal usage, pricing ledger, subtree governance, and auto-pause thresholds."""
    try:
        in_tok = int(getattr(resp, "input_tokens", 0) or 0)
        out_tok = int(getattr(resp, "output_tokens", 0) or 0)
        cache_read_tok = int(getattr(resp, "cache_read_tokens", 0) or 0)
        thinking_tok = int(
            getattr(resp, "thinking_tokens", 0) or getattr(resp, "reasoning_tokens", 0) or 0
        )
        tok = in_tok + out_tok
        cost_obj = getattr(resp, "cost", None)
        cost = float(getattr(cost_obj, "usd", 0) or 0) if cost_obj else 0.0
        model_name = str(getattr(resp, "model", "") or "")
        journal = getattr(stack, "journal", None)
        if journal is not None and hasattr(journal, "write_token_usage"):
            with contextlib.suppress(Exception):
                journal.write_token_usage(
                    task_id=str(react_task_id),
                    session_id=_ambient_subagent_session_id(),
                    iteration=iteration_idx + 1,
                    input_tokens=in_tok,
                    output_tokens=out_tok,
                    cached_tokens=cache_read_tok,
                    thinking_tokens=thinking_tok,
                    cost_usd=cost,
                    model=model_name,
                )
        # Feed the process-level cost ledger so ECHO_MAX_COST_USD can
        # gate further subagent spawns in bridge.py.
        governance_cost = cost
        if in_tok or out_tok:
            with contextlib.suppress(Exception):
                from runtime.platform.budget import UsagePricing

                usage_record = UsagePricing.get().record(
                    model_name or "unknown",
                    in_tok,
                    out_tok,
                )
                if governance_cost <= 0:
                    governance_cost = float(usage_record.cost_usd)
        _record_subtree_governance_usage(
            react_task_id=react_task_id,
            iteration_idx=iteration_idx,
            model_name=model_name,
            input_tokens=in_tok,
            output_tokens=out_tok,
            governance_cost=governance_cost,
            pause_controller=pause_controller,
            thread_id=thread_id,
            agent_id_for_pause=agent_id_for_pause,
        )
        updated = pause_controller.update_active_usage(
            str(react_task_id),
            tokens_delta=tok,
            input_tokens_delta=in_tok,
            output_tokens_delta=out_tok,
            cache_read_tokens_delta=cache_read_tok,
            # Provider input usage is the strongest available measure of
            # the live request footprint because it includes tool schemas
            # and other provider-visible prompt material that the local
            # message estimator cannot see.
            current_context_tokens=in_tok,
            context_capacity_tokens=context_budget_tokens_for_model(
                model_name or str(effective_model or "")
            ),
            cost_delta=cost,
        )
        # Three distinct quantities are intentionally kept separate:
        # current request context, cumulative token accounting, and hard
        # monetary spend. Re-sent prompt tokens make the cumulative token
        # counter grow much faster than the live context window, so it is
        # warn-only unless strict legacy accounting is explicitly enabled.
        _evaluate_budget_auto_pause(
            react_task_id=react_task_id,
            updated=updated,
            pause_controller=pause_controller,
            budget_pause_threshold=budget_pause_threshold,
            budget_auto_pause_enabled=budget_auto_pause_enabled,
            cumulative_token_auto_pause_enabled=cumulative_token_auto_pause_enabled,
            thread_id=thread_id,
            agent_id_for_pause=agent_id_for_pause,
        )
    except (AttributeError, TypeError):
        _logger.debug("budget check failed", exc_info=True)


def _wait_rate_limit_backoff(seconds: float, cancellation: Any = None) -> bool:
    """Sleep up to ``seconds`` in short cancellation-aware slices."""
    if cancellation is None:
        with contextlib.suppress(ImportError, AttributeError, TypeError, UnboundLocalError):
            from runtime.safety.approval.cancellation import current_cancellation_token

            cancellation = current_cancellation_token()
    deadline = time.monotonic() + max(0.0, float(seconds))
    while True:
        if cancellation is not None and getattr(cancellation, "is_cancelled", False):
            return False
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return True
        time.sleep(min(0.25, remaining))


def _code_turn_needs_verification_buffer(steps: list[Any]) -> bool:
    """Buffer unverified or red code-mode finals until guards run at ``done``."""
    if not steps or not _has_code_write(steps):
        return False
    if _latest_verification_observation_is_red(steps):
        return True
    return not _has_successful_verification_observation(steps)


def _handle_model_stream_exception(
    exc: BaseException,
    *,
    state: _LoopState,
    i: int,
    messages: list[Any],
    router: Any,
    effective_model: str,
    is_code_mode: bool,
    consecutive_llm_errors: int,
    steps: list[Any],
    react_task_id: Any,
    pause_controller: Any,
    try_react_model_failover: Callable[[str], str | None],
    error_text_was_exposed: bool,
    auth_failure: bool,
    wait_rate_limit_backoff: Callable[..., bool] | None = None,
) -> Generator[dict[str, Any], None, _LoopControl]:
    """Handle LLM streaming exceptions with compaction, backoff, failover, or fatal emit."""
    over_limit = not auth_failure and _is_context_limit_error(exc)
    if not error_text_was_exposed and over_limit and consecutive_llm_errors < 2:
        _before_tokens = _estimate_messages_tokens(messages)
        _capacity_tokens = context_budget_tokens_for_model(effective_model)
        _target_tokens = max(
            8_000,
            min(int(_before_tokens * 0.60), int(_capacity_tokens * 0.30)),
        )
        _compacted = _compress_context(
            messages,
            max_tokens=_target_tokens,
            router=router,
            model=effective_model,
            is_code_mode=is_code_mode,
        )
        reminder = Message(
            role="user",
            content=(
                "[SYSTEM CHECK - context recovery]\n"
                "The provider rejected the previous request for context size. "
                "The conversation has been compacted while preserving successful "
                "tool results and workspace state. Continue from the next unfinished "
                "action; do not repeat completed writes."
            ),
        )
        # A short turn with a large fixed system prompt may have no compressible
        # history. Repeating it with an added recovery note only increases pressure.
        if _estimate_messages_tokens(
            [*_compacted, reminder]
        ) < _before_tokens and _preserves_retry_inputs(messages, _compacted):
            messages[:] = [*_compacted, reminder]
            state.iteration.consecutive_llm_errors = consecutive_llm_errors + 1
            yield {
                "type": "commentary_delta",
                "delta": "模型上下文已接近上限，已保留工作状态并压缩后继续。",
                "progress_source": "runtime",
                "iteration": i + 1,
            }
            yield {
                "type": "react_retry",
                "kind": "context_compaction",
                "iteration": i + 1,
                "attempt": consecutive_llm_errors + 1,
            }
            return _LoopControl.NEXT_ITERATION
    _zero_quota_error = is_zero_quota_error(exc)
    if _zero_quota_error:
        note_model_zero_quota(str(effective_model or ""))
    _pinned_zero_quota_fail_fast = (
        _zero_quota_error
        and str(effective_model or "").startswith("echo-custom-model:v1:")
        and i == 0
        and not steps
    )
    if (
        not error_text_was_exposed
        and is_transient_rate_limit_error(exc)
        and consecutive_llm_errors < 2
    ):
        _delay_s = parse_retry_after_seconds(
            exc,
            default_s=(5.0 if consecutive_llm_errors == 0 else 12.0),
            max_s=15.0,
        )
        yield {
            "type": "commentary_delta",
            "delta": f"触发模型速率限制，等待 {_delay_s:.0f}s 后自动重试…",
            "progress_source": "runtime",
            "iteration": i + 1,
        }
        backoff_fn = wait_rate_limit_backoff or _wait_rate_limit_backoff
        if not backoff_fn(_delay_s):
            state.emit.terminated_reason = "cancelled"
            return _LoopControl.BREAK
        consecutive_llm_errors = state.iteration.consecutive_llm_errors = consecutive_llm_errors + 1
        yield {
            "type": "react_retry",
            "kind": "rate_limit_backoff",
            "iteration": i + 1,
            "attempt": consecutive_llm_errors,
        }
        return _LoopControl.NEXT_ITERATION
    if (
        not error_text_was_exposed
        and not _pinned_zero_quota_fail_fast
        and is_retryable_model_error(exc)
    ):
        _fallback_model = try_react_model_failover(type(exc).__name__)
        if _fallback_model:
            messages.append(
                Message(
                    role="user",
                    content=(
                        "[SYSTEM CHECK - model failover]\n"
                        "The previous provider failed before exposing an answer. "
                        "Every prior tool result and message remains authoritative. "
                        "Continue from the exact unfinished point without repeating "
                        "successful reads, writes, or verification."
                    ),
                )
            )
            yield {
                "type": "commentary_delta",
                "delta": "当前模型响应异常，已保留上下文并切换备用模型继续。",
                "progress_source": "runtime",
                "iteration": i + 1,
            }
            yield {
                "type": "react_retry",
                "kind": "model_failover",
                "model": _fallback_model,
                "iteration": i + 1,
                "attempt": state.iteration.model_failovers,
            }
            state.iteration.force_convergence_next = False
            return _LoopControl.NEXT_ITERATION
    if (
        not error_text_was_exposed
        and not auth_failure
        and not over_limit
        and not _zero_quota_error
        and consecutive_llm_errors < 2
        and (bool(steps) or is_retryable_model_error(exc))
    ):
        consecutive_llm_errors = state.iteration.consecutive_llm_errors = consecutive_llm_errors + 1
        messages.append(
            Message(
                role="user",
                content=(
                    "[SYSTEM CHECK - transient model-call recovery]\n"
                    "The previous model call failed before producing a "
                    f"user-visible answer ({type(exc).__name__}). Keep every "
                    "successful tool result already recorded, inspect current "
                    "workspace state when needed, and continue from the next "
                    "unfinished todo. Do not repeat successful writes or claim "
                    "the task is complete."
                ),
            )
        )
        yield {
            "type": "react_retry",
            "kind": "model_call",
            "iteration": i + 1,
            "attempt": consecutive_llm_errors,
        }
        return _LoopControl.NEXT_ITERATION
    if not steps:
        _err_msg = _safe_react_error_message(exc)
        _err_kind = "auth" if "current_actor" in _err_msg or "登录" in _err_msg else "router"
        yield {
            "type": "react_error",
            "kind": _err_kind,
            "message": _err_msg,
            "iteration": i,
            "task_id": str(react_task_id) if react_task_id else None,
        }
        pause_controller.unregister_active(str(react_task_id))
        return _LoopControl.RETURN_NONE
    state.emit.terminated_reason = "error"
    return _LoopControl.BREAK
