"""Internal loop and dispatch helpers for ``ephemeral_runner``.

Split out from ``ephemeral_runner.py`` to keep every function concise and
maintainable. Pure structural decomposition — no behavior changes.
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field
from typing import Any

from runtime.execution.suckers._ephemeral_events import (
    _emit_sub_text_delta,
    _emit_sub_tool_event,
    _emit_sub_user_message,
    _safe_ctx_emit,
)
from runtime.execution.suckers._ephemeral_tool_exec import _execute_tool_in_subagent
from runtime.execution.suckers.ephemeral_runner_support import (
    _CONTINUE_AFTER_LENGTH_LIMIT,
    EPHEMERAL_WRITEOUT_GRACE_ROUNDS,
    POLLING_TOOL_NAMES,
    _clone_registry_with_delegation,
    _handle_report_tool,
    _is_length_limited_finish,
    _looks_truncated_text,
    _tool_call_signature,
    _tool_path_args,
)

_log = logging.getLogger("runtime.execution.ephemeral_runner")


@dataclass(frozen=True)
class _RunnerConfig:
    """Resolved model and generation parameters for a runner invocation."""

    router: Any
    model: str
    max_tokens: int
    temperature: float
    system_provider: str


@dataclass
class _RoundOutcome:
    """Result of one LLM invocation inside the ephemeral agentic loop."""

    text: str = ""
    tool_calls: list[Any] = field(default_factory=list)
    output_tokens: int = 0
    finish_reason: str = "stop"
    aborted_text: str | None = None


@dataclass
class _AgenticLoopState:
    """Mutable bookkeeping carried across rounds of the ephemeral loop."""

    messages: list[Any]
    accumulated_text: str = ""
    seen_tool_signatures: set[tuple[str, str]] = field(default_factory=set)
    stall_rounds: int = 0
    executed_tools: list[dict[str, Any]] = field(default_factory=list)
    verification_nudged: bool = False
    writeout_grace_used: int = 0


def _try_run_react_loop(
    call: Any,
    ctx: dict[str, Any],
    effective_model: str,
    default_max_rounds: int,
) -> tuple[bool, str]:
    """Run opt-in main react-loop drive when eligible; returns ``(handled, output)``."""
    if not (ctx.get("react_loop_subagent") and ctx.get("react_stack") is not None):
        return False, ""

    from runtime.execution.subagents.react_drive import (
        dispatch_is_restricted,
        run_subagent_react_loop,
    )

    try:
        from runtime.platform.process.session import current_session

        session_meta = getattr(current_session(), "metadata", None) or {}
    except (ImportError, AttributeError, LookupError):
        session_meta = {}
    if dispatch_is_restricted(ctx, session_meta):
        return False, ""

    from runtime.safety.approval.approval_gate import ApprovalProvider

    parent_provider = session_meta.get("_approval_provider")
    result = run_subagent_react_loop(
        ctx["react_stack"],
        prompt=call.user_prompt,
        role_id=call.role.id,
        model=effective_model,
        thread_id=str(ctx.get("child_thread_id") or getattr(call, "caller_thread_id", None) or ""),
        session_id=str(ctx.get("subagent_session_id") or ""),
        emitter=ctx.get("event_emitter"),
        max_iterations=ctx.get("react_loop_max_iterations") or default_max_rounds,
        conversation_messages=[
            {"role": "system", "content": call.composed_system_prompt},
            {"role": "user", "content": call.user_prompt},
        ],
        tool_allowlist=tuple(call.role.tool_allowlist or ()),
        approval_provider=(
            parent_provider if isinstance(parent_provider, ApprovalProvider) else None
        ),
        metadata=ctx,
        steering_drain=(ctx.get("steering_drain") if callable(ctx.get("steering_drain")) else None),
    )
    if result is not None:
        return True, getattr(result, "final_answer", "") or ""
    return True, call.user_prompt


def _run_single_shot(cfg: _RunnerConfig, call: Any) -> str:
    """Single-shot LLM fallback when no tool registry was wired up."""
    from runtime.sensing.model_router import Message, ModelRequest

    req = ModelRequest(
        model=cfg.model,
        messages=[
            Message(role="system", content=call.composed_system_prompt),
            Message(role="user", content=call.user_prompt),
        ],
        max_tokens=cfg.max_tokens,
        temperature=cfg.temperature,
        system_provider=cfg.system_provider,
    )
    ctx_emitter = call.context.get("event_emitter") if call.context else None
    ctx_session_id = call.context.get("subagent_session_id") if call.context else ""
    _emit_sub_user_message(ctx_session_id, call.user_prompt)
    stream_fn = getattr(cfg.router, "call_stream", None)
    if callable(stream_fn):
        accumulated = ""
        try:
            for event in stream_fn(req):
                if event.type == "text_delta":
                    chunk = event.delta or ""
                    if chunk:
                        accumulated += chunk
                        _emit_sub_text_delta(
                            call.role.id,
                            1,
                            chunk,
                            session_id=ctx_session_id,
                            emitter=ctx_emitter,
                        )
                elif event.type == "done":
                    fin = event.final
                    if fin is not None and not accumulated:
                        accumulated = str(getattr(fin, "text", "") or "")
                    break
        except (ConnectionError, TimeoutError, OSError, ValueError, TypeError) as exc:  # noqa: BLE001
            _log.warning(
                "ephemeral LLM runner (single-shot stream) · role=%s model=%s · %s: %s",
                call.role.id,
                cfg.model,
                type(exc).__name__,
                exc,
            )
            raise
        return accumulated

    _log.warning(
        "ephemeral LLM runner (single-shot) · role=%s "
        "model=%s · call_stream unavailable, falling back "
        "to non-streaming call() — no live token streaming",
        call.role.id,
        cfg.model,
    )
    try:
        resp = cfg.router.call(req)
    except (ConnectionError, TimeoutError, OSError, ValueError, TypeError) as exc:  # noqa: BLE001
        _log.warning(
            "ephemeral LLM runner (single-shot) · role=%s model=%s · %s: %s",
            call.role.id,
            cfg.model,
            type(exc).__name__,
            exc,
        )
        raise
    return str(getattr(resp, "text", None) or "")


def _run_no_tools_fallback(cfg: _RunnerConfig, call: Any) -> str:
    """Degrade to a plain single-shot ``router.call`` when zero tools match."""
    from runtime.sensing.model_router import Message, ModelRequest

    req = ModelRequest(
        model=cfg.model,
        messages=[
            Message(role="system", content=call.composed_system_prompt),
            Message(role="user", content=call.user_prompt),
        ],
        max_tokens=cfg.max_tokens,
        temperature=cfg.temperature,
        system_provider=cfg.system_provider,
    )
    resp = cfg.router.call(req)
    return str(getattr(resp, "text", None) or "")


def _prepare_agentic_tool_specs(
    registry: Any,
    call: Any,
    ctx: dict[str, Any],
    max_delegation_depth: int,
) -> tuple[Any, list[Any], bool]:
    """Build filtered Anthropic tool specs and optional hierarchical clone."""
    from runtime.execution.suckers.layers import select_tool_specs
    from runtime.execution.tool_spec_builder import build_anthropic_tool_specs

    effective_registry = registry
    depth = ctx.get("delegation_depth", 0)
    allow_subdelegation = ctx.get("allow_subdelegation", False)
    if allow_subdelegation and depth < max_delegation_depth and registry:
        effective_registry = _clone_registry_with_delegation(
            registry,
            call=call,
            depth=depth,
        )

    all_specs = build_anthropic_tool_specs(effective_registry)
    ctx_allowlist = call.context.get("tool_allowlist") if call.context else None
    if isinstance(ctx_allowlist, (list, tuple, set)):
        allowlist = tuple(str(name).strip() for name in ctx_allowlist if str(name).strip())
    else:
        allowlist = tuple(call.role.tool_allowlist) if call.role.tool_allowlist else ()
    read_only = bool(call.context.get("tool_allowlist_read_only")) if call.context else False
    tool_specs = select_tool_specs(allowlist, all_specs, read_only=read_only)
    return effective_registry, list(tool_specs), read_only


def _drain_steering_messages(
    steering_drain: Any,
    messages: list[Any],
    role_id: str,
    message_cls: Any,
) -> None:
    """Poll user steering corrections and append them as a user turn."""
    try:
        corrections = [str(value).strip() for value in steering_drain() if str(value).strip()]
    except Exception:  # noqa: BLE001 - durable rows remain readable on retry
        corrections = []
        _log.warning(
            "ephemeral steering drain failed · role=%s",
            role_id,
            exc_info=True,
        )
    if corrections:
        messages.append(
            message_cls(
                role="user",
                content=(
                    "[User steering for this running task]\n"
                    + "\n".join(f"- {text}" for text in corrections)
                    + "\nApply these corrections now; do not merely acknowledge them."
                ),
            )
        )


def _invoke_round_llm(
    cfg: _RunnerConfig,
    *,
    call: Any,
    req: Any,
    round_i: int,
    accumulated_text: str,
    ctx_session_id: str,
    ctx_emitter: Any,
) -> _RoundOutcome:
    """Invoke ``call_stream`` or fallback ``call`` for one agentic round."""
    stream_fn = getattr(cfg.router, "call_stream", None)
    if not callable(stream_fn):
        _log.warning(
            "ephemeral agentic runner · role=%s model=%s "
            "round=%d · call_stream unavailable, falling back "
            "to non-streaming call() — UI will show no "
            "live token streaming for this role",
            call.role.id,
            cfg.model,
            round_i,
        )
        try:
            resp = cfg.router.call(req)
        except (ConnectionError, TimeoutError, OSError, ValueError, TypeError) as exc:  # noqa: BLE001
            _log.warning(
                "ephemeral agentic runner · role=%s model=%s round=%d · %s: %s",
                call.role.id,
                cfg.model,
                round_i,
                type(exc).__name__,
                exc,
            )
            if not accumulated_text:
                raise
            return _RoundOutcome(aborted_text=accumulated_text)
        int(getattr(resp, "input_tokens", 0) or 0)
        return _RoundOutcome(
            text=str(getattr(resp, "text", None) or ""),
            tool_calls=list(getattr(resp, "tool_calls", []) or []),
            output_tokens=int(getattr(resp, "output_tokens", 0) or 0),
            finish_reason=str(getattr(resp, "finish_reason", "stop") or "stop"),
        )

    text = ""
    tool_calls: list[Any] = []
    output_tokens_round = 0
    finish_reason_round = "stop"
    try:
        for event in stream_fn(req):
            etype = event.type
            if etype == "text_delta":
                chunk = event.delta or ""
                if chunk:
                    text += chunk
                    _emit_sub_text_delta(
                        call.role.id,
                        round_i + 1,
                        chunk,
                        session_id=ctx_session_id,
                        emitter=ctx_emitter,
                    )
            elif etype == "tool_use" and event.tool_call is not None:
                tool_calls.append(event.tool_call)
            elif etype == "done":
                fin = event.final
                if fin is not None:
                    int(getattr(fin, "input_tokens", 0) or 0)
                    output_tokens_round = int(getattr(fin, "output_tokens", 0) or 0)
                    finish_reason_round = str(getattr(fin, "finish_reason", "stop") or "stop")
                break
    except (ConnectionError, TimeoutError, OSError, ValueError, TypeError) as exc:  # noqa: BLE001
        _log.warning(
            "ephemeral agentic runner · role=%s model=%s round=%d · %s: %s",
            call.role.id,
            cfg.model,
            round_i,
            type(exc).__name__,
            exc,
        )
        partial = accumulated_text + text
        if not partial:
            raise
        return _RoundOutcome(aborted_text=partial)
    return _RoundOutcome(
        text=text,
        tool_calls=tool_calls,
        output_tokens=output_tokens_round,
        finish_reason=finish_reason_round,
    )


def _handle_no_tool_calls(
    state: _AgenticLoopState,
    outcome: _RoundOutcome,
    *,
    call: Any,
    effective_model: str,
    round_i: int,
    max_rounds: int | None,
    loop_deadline: float,
    max_tokens: int,
    ctx_session_id: str,
    ctx_emitter: Any,
    message_cls: Any,
) -> tuple[bool, str | None]:
    """Handle a round with no tool calls: write-out grace, truncation, or verification gate."""
    grace_left = (
        state.writeout_grace_used < EPHEMERAL_WRITEOUT_GRACE_ROUNDS
        and time.monotonic() < loop_deadline
    )
    can_continue_writeout = (
        max_rounds is None or round_i + 1 < max_rounds + state.writeout_grace_used or grace_left
    )
    if _is_length_limited_finish(outcome.finish_reason) and can_continue_writeout:
        if max_rounds is not None and round_i + 1 >= max_rounds + state.writeout_grace_used:
            state.writeout_grace_used += 1
            _log.info(
                "ephemeral write-out grace · role=%s round=%d · %d/%d used",
                call.role.id,
                round_i,
                state.writeout_grace_used,
                EPHEMERAL_WRITEOUT_GRACE_ROUNDS,
            )
        _log.info(
            "ephemeral agentic runner · role=%s model=%s "
            "round=%d · continuing after finish_reason=%s",
            call.role.id,
            effective_model,
            round_i,
            outcome.finish_reason,
        )
        state.messages.append(message_cls(role="assistant", content=outcome.text))
        state.messages.append(message_cls(role="user", content=_CONTINUE_AFTER_LENGTH_LIMIT))
        return True, None

    if (
        not _is_length_limited_finish(outcome.finish_reason)
        and (max_rounds is None or round_i + 1 < max_rounds + state.writeout_grace_used)
        and _looks_truncated_text(
            outcome.text,
            output_tokens=outcome.output_tokens,
            max_tokens=max_tokens,
        )
    ):
        _log.info(
            "ephemeral agentic runner · role=%s model=%s "
            "round=%d · continuing after inferred truncation",
            call.role.id,
            effective_model,
            round_i,
        )
        state.messages.append(message_cls(role="assistant", content=outcome.text))
        state.messages.append(message_cls(role="user", content=_CONTINUE_AFTER_LENGTH_LIMIT))
        return True, None

    if _is_length_limited_finish(outcome.finish_reason):
        notice = "\n\n[response truncated: model stopped at the output length limit]"
        _emit_sub_text_delta(
            call.role.id,
            round_i + 1,
            notice,
            session_id=ctx_session_id,
            emitter=ctx_emitter,
        )
        return False, state.accumulated_text + notice

    if not state.verification_nudged:
        from runtime.execution.suckers._ephemeral_verification import verification_gate_nudge

        nudge = verification_gate_nudge(
            state.executed_tools,
            max_rounds=max_rounds,
            current_round=round_i,
        )
        if nudge:
            state.verification_nudged = True
            _emit_sub_text_delta(
                call.role.id,
                round_i + 1,
                "\n\n[验证门] " + nudge,
                session_id=ctx_session_id,
                emitter=ctx_emitter,
            )
            state.messages.append(message_cls(role="assistant", content=outcome.text))
            state.messages.append(message_cls(role="user", content=nudge))
            return True, None
    return False, state.accumulated_text


def _execute_round_tool_calls(
    state: _AgenticLoopState,
    tool_calls: list[Any],
    *,
    round_text: str,
    registry: Any,
    tool_specs: list[Any],
    read_only: bool,
    call: Any,
    round_i: int,
    report_session_id: Any,
    report_delivery: str,
    ctx_session_id: str,
    ctx_emitter: Any,
    message_cls: Any,
) -> str | None:
    """Append assistant tool_use turn, execute tools, emit events, append tool_results."""
    import json as _json

    assistant_blocks: list[dict[str, Any]] = []
    if round_text:
        assistant_blocks.append({"type": "text", "text": round_text})
    for tc in tool_calls:
        assistant_blocks.append(
            {
                "type": "tool_use",
                "id": tc.id,
                "name": tc.name,
                "input": tc.input,
            }
        )
    state.messages.append(message_cls(role="assistant", content=assistant_blocks))

    allowed_tools = frozenset(spec.name for spec in tool_specs)
    terminal_report_content: str | None = None
    tool_results: list[dict[str, Any]] = []
    for tc in tool_calls:
        _emit_sub_tool_event(
            "sub_tool_start",
            role_id=call.role.id,
            tool_call=tc,
            iteration=round_i + 1,
        )
        try:
            args_preview = _json.dumps(getattr(tc, "input", {}) or {}, ensure_ascii=False)[:200]
        except (TypeError, ValueError):  # noqa: BLE001
            args_preview = repr(getattr(tc, "input", {}))[:200]
        _safe_ctx_emit(
            ctx_emitter,
            {
                "type": "sub_tool_start",
                "agent_id": call.role.id,
                "round": round_i + 1,
                "skill": getattr(tc, "name", "") or "",
                "tool_call_id": getattr(tc, "id", "") or "",
                "args_preview": args_preview,
            },
        )
        t0 = time.monotonic()
        if getattr(tc, "name", "") == "report" and report_session_id:
            output, is_error = _handle_report_tool(
                tc,
                report_session_id,
                delivery=report_delivery,
            )
            if not is_error:
                report_args = getattr(tc, "input", None) or {}
                report_content = (
                    report_args.get("output") if isinstance(report_args, dict) else None
                )
                if isinstance(report_content, str) and report_content.strip():
                    terminal_report_content = report_content.strip()
        else:
            output, is_error = _execute_tool_in_subagent(
                registry,
                tc,
                allowed_tools=allowed_tools,
                read_only=read_only,
            )
        state.executed_tools.append(
            {
                "name": getattr(tc, "name", "") or "",
                "input": getattr(tc, "input", None) or {},
                "ok": not is_error,
            }
        )
        duration_ms = int((time.monotonic() - t0) * 1000)
        _emit_sub_tool_event(
            "sub_tool_end",
            role_id=call.role.id,
            tool_call=tc,
            iteration=round_i + 1,
            output=output,
            is_error=is_error,
            duration_ms=duration_ms,
        )
        _safe_ctx_emit(
            ctx_emitter,
            {
                "type": "sub_tool_end",
                "agent_id": call.role.id,
                "round": round_i + 1,
                "skill": getattr(tc, "name", "") or "",
                "tool_call_id": getattr(tc, "id", "") or "",
                "args": _tool_path_args(getattr(tc, "input", None)),
                "status": "failed" if is_error else "success",
                "duration_ms": duration_ms,
                "output_preview": output[:1000],
            },
        )
        block: dict[str, Any] = {
            "type": "tool_result",
            "tool_use_id": tc.id,
            "content": output,
        }
        if is_error:
            block["is_error"] = True
        tool_results.append(block)
        if terminal_report_content is not None:
            break

    if terminal_report_content is not None:
        return terminal_report_content
    state.messages.append(message_cls(role="user", content=tool_results))
    return None


def _update_convergence_stall(
    state: _AgenticLoopState,
    tool_calls: list[Any],
    stall_limit: int,
) -> bool:
    """Update repeat-signature tracking; return ``True`` when stalled."""
    new_signatures = [
        sig
        for sig in (_tool_call_signature(tc) for tc in tool_calls)
        if sig not in state.seen_tool_signatures
    ]
    if new_signatures:
        state.seen_tool_signatures.update(new_signatures)
        state.stall_rounds = 0
        return False
    if tool_calls:
        if any(str(getattr(tc, "name", "") or "") in POLLING_TOOL_NAMES for tc in tool_calls):
            state.stall_rounds = 0
            return False
        state.stall_rounds += 1
        return state.stall_rounds >= stall_limit
    return False
