"""Unified agent loop dispatcher and ReAct-compatible adapter.

Serves as the single orchestration boundary during the 3-phase ReAct
retirement:
* Phase 1: Promotes ``echo-native`` (``stream_agentic_fallback``) to default
  for tool-capable models across CLI & ACP while preserving mock/legacy fallback.
* Phase 2: Bridges ``max_iterations``, ``approval_provider``, ``planning_mode``,
  ``tool_allowlist``, and ``NativeCheckpoint`` resume across all runtime callers.
* Phase 3: Wraps real text-only routers (``supports_tool_use=False``) with
  ``TextToolAdapterRouter`` so they run directly on ``echo-native``.
"""

from __future__ import annotations

import json
import os
from collections.abc import Callable, Generator, Mapping
from contextlib import closing
from contextvars import copy_context
from typing import TYPE_CHECKING, Any
from uuid import UUID, uuid4

from runtime.core.cerebrum.loop_types import ReActResult, ReActStep
from runtime.core.cerebrum.native_loop_helpers import model_supports_tool_use
from runtime.core.cerebrum.todo_protocol import context_mode
from runtime.execution.native_checkpoint import (
    NativeCheckpoint,
    NativeCheckpointWriter,
    NativeExecution,
    load_native_checkpoint,
    make_native_checkpoint_hooks,
    native_execution,
    normalize_checkpoint_id,
)
from runtime.platform.config.schema import BUDGET_DEFAULT_MAX_TOKENS, BUDGET_DEFAULT_MAX_USD
from runtime.platform.models import ParsedIntent, TaskId
from runtime.platform.models.custom_model_flags import (
    model_supports_tool_use as _custom_model_flag_supports_tool_use,
)
from runtime.sensing.model_router.text_tool_adapter import TextToolAdapterRouter

if TYPE_CHECKING:
    from runtime.platform.config.builder import NativeLoopDriver

_CHECKPOINT_SCOPE = object()
_FALSY_FLAGS = frozenset({"0", "false", "off", "no"})
_MOCK_CLASS_PREFIXES = ("Mock", "mock", "_Scripted", "Scripted", "_Fake", "Fake")


def register_native_loop_driver(driver: NativeLoopDriver) -> None:
    """Keep the public registration API backed by the composition root."""
    from runtime.platform.config.builder import register_native_loop_driver as register

    register(driver)


def get_native_loop_driver() -> NativeLoopDriver | None:
    """Lazy bootstrap also covers entry points that build a stack manually."""
    from runtime.platform.config.builder import ensure_native_loop_driver

    try:
        return ensure_native_loop_driver()
    except ImportError:
        return None


def _resolve_effective_model(stack: Any, intent: ParsedIntent, model: str | None) -> str:
    if model and model not in ("", "auto", "echo-ai"):
        return str(model)
    user_ctx = intent.user_context or {}
    ctx_model = user_ctx.get("model_name") or user_ctx.get("model")
    if isinstance(ctx_model, str) and ctx_model and ctx_model not in ("auto", "echo-ai"):
        return ctx_model
    planner_model = getattr(getattr(stack, "planner", None), "planner_model", None)
    return str(planner_model or model or "")


def _is_mock_or_scripted_router(router: Any, effective_model: str) -> bool:
    if effective_model.startswith("mock/"):
        return True
    seen: set[int] = set()
    cur: Any = router
    for _ in range(8):
        if cur is None or id(cur) in seen:
            break
        seen.add(id(cur))
        cls_name = type(cur).__name__
        if cls_name.startswith(_MOCK_CLASS_PREFIXES):
            caps = getattr(cur, "capabilities", None)
            if getattr(caps, "supports_tool_use", None) is not True:
                return True
        next_hop = getattr(cur, "_inner", None) or getattr(cur, "primary", None)
        if next_hop is cur:
            break
        cur = next_hop
    return False


def _is_native_checkpoint_task(stack: Any, resume_task_id: TaskId | str) -> bool:
    if not resume_task_id:
        return False
    journal = getattr(stack, "journal", None)
    if journal is None:
        return False
    return load_native_checkpoint(journal, str(resume_task_id)) is not None


def should_use_native_loop(
    stack: Any,
    intent: ParsedIntent,
    *,
    model: str | None = None,
    planning_mode: bool = False,  # noqa: ARG001 — kept for caller symmetry
    resume_task_id: TaskId | str | None = None,
    force_react: bool = False,
    force_native: bool = False,
    allow_text_adapter: bool = True,
) -> tuple[bool, bool]:
    """Return ``(use_native, needs_text_adapter)`` for one agentic turn."""
    if force_react:
        return False, False

    if not force_native:
        flag = os.environ.get("ECHO_NATIVE_TOOL_LOOP", "1").strip().lower()
        if flag in _FALSY_FLAGS:
            return False, False

    user_context = intent.user_context or {}
    if not force_native:
        if user_context.get("native_tool_loop") is False:
            return False, False
        nested_meta = user_context.get("metadata")
        if isinstance(nested_meta, Mapping) and nested_meta.get("native_tool_loop") is False:
            return False, False
        if context_mode(dict(user_context)) == "chat":
            return False, False

    executor = getattr(stack, "executor", None)
    router = getattr(getattr(stack, "planner", None), "router", None)
    if executor is None or router is None or not hasattr(router, "call_stream"):
        return False, False

    if get_native_loop_driver() is None:
        return False, False

    effective_model = _resolve_effective_model(stack, intent, model)
    if resume_task_id is not None and not _is_native_checkpoint_task(stack, resume_task_id):
        return False, False

    if not force_native and _is_mock_or_scripted_router(router, effective_model):
        return False, False

    if force_native:
        return True, False

    if model_supports_tool_use(router, effective_model):
        return True, False

    adapter_enabled = os.environ.get("ECHO_TEXT_TOOL_ADAPTER", "1").strip().lower()
    if not allow_text_adapter or adapter_enabled in _FALSY_FLAGS:
        return False, False

    caps = getattr(router, "capabilities", None)
    explicitly_text_only = getattr(caps, "supports_tool_use", None) is False or (
        bool(effective_model) and not _custom_model_flag_supports_tool_use(effective_model)
    )
    if explicitly_text_only:
        return True, True
    return False, False


def _wrap_stack_with_text_adapter(stack: Any, effective_model: str) -> Any:
    orig_planner = getattr(stack, "planner", None)
    orig_router = getattr(orig_planner, "router", None)
    if (
        orig_planner is None
        or orig_router is None
        or isinstance(orig_router, TextToolAdapterRouter)
    ):
        return stack
    adapted_router = TextToolAdapterRouter(orig_router, model=effective_model)

    class _PlannerProxy:
        def __init__(self, inner: Any, router_override: Any) -> None:
            self._inner = inner
            self.router = router_override

        def __getattr__(self, name: str) -> Any:
            return getattr(self._inner, name)

    class _StackProxy:
        def __init__(self, inner: Any, planner_override: Any) -> None:
            self._inner = inner
            self.planner = planner_override

        def __getattr__(self, name: str) -> Any:
            return getattr(self._inner, name)

    return _StackProxy(stack, _PlannerProxy(orig_planner, adapted_router))


def _prepare_native_intent(
    stack: Any,
    intent: ParsedIntent,
    *,
    max_iterations: int,
    max_tokens_budget: int,
    max_usd_budget: float,
    approval_provider: Any,
    output_chunk_sink: Any,
    planning_mode: bool,
    reasoning_effort: str | None,
    resume_task_id: TaskId | str | None,
) -> tuple[ParsedIntent, str, NativeCheckpoint | None]:
    user_context = dict(intent.user_context or {})
    user_context.setdefault("max_tool_rounds", int(max_iterations))
    if max_tokens_budget > 0:
        user_context.setdefault("max_tokens_budget", int(max_tokens_budget))
    if max_usd_budget > 0:
        user_context.setdefault("max_usd_budget", float(max_usd_budget))
    if planning_mode:
        user_context["planning_mode"] = True
    if reasoning_effort and not user_context.get("reasoning_effort"):
        user_context["reasoning_effort"] = reasoning_effort
    if approval_provider is not None:
        user_context["_approval_provider"] = approval_provider
    if output_chunk_sink is not None:
        user_context["_output_chunk_sink"] = output_chunk_sink

    task_id = normalize_checkpoint_id(resume_task_id) if resume_task_id else str(uuid4())
    ckpt = None
    if resume_task_id:
        ckpt = load_native_checkpoint(getattr(stack, "journal", None), str(resume_task_id))
        if ckpt is None or ckpt.has_final_answer:
            raise ValueError("native checkpoint missing or already completed")
        if ckpt.messages:
            prior_history = [
                {"role": m["role"], "content": m["content"]}
                for m in ckpt.messages
                if isinstance(m, dict) and m.get("role") in {"user", "assistant", "tool"}
            ]
            existing_history = list(user_context.get("conversation_messages") or ())
            user_context["conversation_messages"] = prior_history + existing_history

    return (
        ParsedIntent(
            raw=intent.raw,
            intent_type=intent.intent_type,
            normalized_goal=intent.normalized_goal,
            modalities=intent.modalities,
            user_context=user_context,
        ),
        task_id,
        ckpt,
    )


def _translate_native_event(
    kind: str,
    delta: Any,
    final: Any,
    *,
    receipts: list[dict[str, Any]],
    pending_tools: dict[str, dict[str, Any]],
    usage_totals: dict[str, Any],
    text_parts: list[str],
    done_text: list[str] | None = None,
) -> dict[str, Any] | None:
    if kind == "text":
        chunk = str(delta or "")
        if chunk:
            text_parts.append(chunk)
        return {"type": "text_delta", "delta": chunk}
    if kind == "reasoning":
        return {"type": "thinking_delta", "delta": str(delta or "")}
    if kind in {"commentary", "commentary_runtime"}:
        return {
            "type": "commentary_delta",
            "delta": str(delta or ""),
            "progress_source": "runtime" if kind == "commentary_runtime" else "model",
        }
    if kind == "tool-call-delta" and isinstance(delta, dict):
        return {
            "type": "tool_call_delta",
            "tool_call_id": str(delta.get("id") or ""),
            "tool_name": str(delta.get("name") or ""),
            "index": delta.get("index"),
            "argumentsDelta": str(delta.get("argumentsDelta") or ""),
        }
    if kind == "tool_start" and isinstance(delta, dict):
        call_id = str(delta.get("id") or f"call_{uuid4().hex[:10]}")
        name = str(delta.get("name") or delta.get("tool_name") or "tool")
        tool_input = delta.get("input") if isinstance(delta.get("input"), dict) else {}
        pending_tools[call_id] = {"name": name, "input": tool_input}
        preview = json.dumps(tool_input, ensure_ascii=False, default=str)[:200]
        return {
            "type": "tool_start",
            "tool_call_id": call_id,
            "tool_name": name,
            "name": name,
            "args": tool_input,
            "input_preview": tool_input if isinstance(delta.get("input"), dict) else preview,
        }
    if kind == "tool_end" and isinstance(delta, dict):
        call_id = str(delta.get("id") or "")
        started = pending_tools.pop(call_id, {})
        name = str(delta.get("name") or delta.get("tool_name") or started.get("name") or "tool")
        is_error = bool(delta.get("is_error")) or delta.get("status") == "error"
        output = str(delta.get("output") or delta.get("output_preview") or "")
        receipt = {
            "tool_name": name,
            "ok": not is_error,
            "observation": output,
            "call_id": call_id,
            "trusted_execution": True,
            "execution_source": "echo-native",
        }
        receipts.append(receipt)
        return {
            "type": "tool_end",
            "tool_call_id": call_id,
            "tool_name": name,
            "name": name,
            "status": "error" if is_error else "done",
            "success": not is_error,
            "output_preview": output[:500],
        }
    if kind == "stats" and isinstance(delta, dict):
        usage_totals["input_tokens"] = max(
            usage_totals["input_tokens"], int(delta.get("input_tokens") or 0)
        )
        usage_totals["output_tokens"] = max(
            usage_totals["output_tokens"], int(delta.get("output_tokens") or 0)
        )
        usage_totals["cache_read_tokens"] = max(
            usage_totals["cache_read_tokens"], int(delta.get("cache_read_tokens") or 0)
        )
        usage_totals["usd"] = max(usage_totals["usd"], float(delta.get("usd") or 0.0))
        return {"type": "throughput", "usage": delta}
    if kind == "error":
        payload = delta if isinstance(delta, dict) else {}
        return {
            "type": "react_error",
            "kind": str(payload.get("kind") or "agentic_error"),
            "message": str(payload.get("message") or delta or "agentic error"),
        }
    if kind == "done":
        if final and not isinstance(final, str):
            text_parts.append(str(final))
            return {"type": "text_delta", "delta": str(final)}
        final_text = str(final if isinstance(final, str) and final else delta or "").strip()
        if final_text and done_text is not None:
            done_text.append(final_text)
        return None
    return None


def _isolated_native_events(
    driver: NativeLoopDriver,
    hooks: dict[str, Any],
    execution: NativeExecution,
    *args: Any,
    **kwargs: Any,
) -> Generator[tuple[str, Any, Any], None, None]:
    """Resume and close the driver in its own context, including on early exit."""
    from runtime.sdk import scoped_loop_hooks

    def _events() -> Generator[tuple[str, Any, Any], None, None]:
        # An unjournalled child must also shadow its parent's checkpoint hooks.
        with scoped_loop_hooks(hooks, scope=_CHECKPOINT_SCOPE):
            yield from driver(*args, **kwargs)

    context = copy_context()
    context.run(native_execution.set, execution)
    events = _events()
    try:
        while True:
            try:
                item = context.run(next, events)
            except StopIteration:
                return
            yield item
    finally:
        context.run(events.close)


def _run_native_unified(
    stack: Any,
    intent: ParsedIntent,
    agent: Any,
    *,
    model: str | None,
    max_iterations: int,
    max_tokens_budget: int,
    max_usd_budget: float,
    approval_provider: Any,
    output_chunk_sink: Any,
    planning_mode: bool,
    reasoning_effort: str | None,
    steering_drain: Callable[[], list[str]] | None,
    resume_task_id: TaskId | str | None,
    thread_id: str,
    needs_text_adapter: bool,
) -> Generator[dict[str, Any], None, ReActResult | None]:
    driver = get_native_loop_driver()
    assert driver is not None
    effective_model = _resolve_effective_model(stack, intent, model)
    effective_stack = (
        _wrap_stack_with_text_adapter(stack, effective_model) if needs_text_adapter else stack
    )
    effective_intent, task_id, restored = _prepare_native_intent(
        effective_stack,
        intent,
        max_iterations=max_iterations,
        max_tokens_budget=max_tokens_budget,
        max_usd_budget=max_usd_budget,
        approval_provider=approval_provider,
        output_chunk_sink=output_chunk_sink,
        planning_mode=planning_mode,
        reasoning_effort=reasoning_effort,
        resume_task_id=resume_task_id,
    )

    receipts: list[dict[str, Any]] = []
    pending_tools: dict[str, dict[str, Any]] = {}
    usage_totals: dict[str, Any] = {
        "input_tokens": 0,
        "output_tokens": 0,
        "cache_read_tokens": 0,
        "usd": 0.0,
    }
    text_parts: list[str] = []
    done_text: list[str] = []
    error_reason: str | None = None
    disposition = ""
    finished = False

    journal = getattr(effective_stack, "journal", None)
    writer = NativeCheckpointWriter(journal)
    hooks: dict[str, Any] = {}
    if journal is not None and hasattr(journal, "write_react_checkpoint"):
        hooks = make_native_checkpoint_hooks(
            journal=journal,
            task_id=task_id,
            thread_id=thread_id or (restored.thread_id if restored else ""),
            goal=effective_intent.normalized_goal,
            max_rounds=max_iterations,
            receipt_sink=receipts,
            writer=writer,
            restored=restored,
        )

    yield {"type": "react_started", "task_id": task_id, "engine": "echo-native"}
    events = _isolated_native_events(
        driver,
        hooks,
        NativeExecution(
            effective_intent, TaskId(UUID(task_id)), len(restored.tool_receipts) if restored else 0
        ),
        effective_stack,
        effective_intent,
        agent,
        model=model,
        steering_drain=steering_drain,
    )
    with closing(writer), closing(events):
        for kind, delta, final in events:
            if kind == "done":
                finished = True
            elif kind == "stats" and isinstance(delta, dict):
                disposition = str(delta.get("disposition") or disposition)
            elif kind in {"cancelled", "canceled"}:
                disposition = "cancelled"
            evt = _translate_native_event(
                kind,
                delta,
                final,
                receipts=receipts,
                pending_tools=pending_tools,
                usage_totals=usage_totals,
                text_parts=text_parts,
                done_text=done_text,
            )
            if evt is not None:
                if evt.get("type") == "react_error":
                    error_reason = str(evt.get("message") or "native_error")
                    if evt.get("kind") in {"cancelled", "canceled"}:
                        disposition = "cancelled"
                yield evt
        final_answer = (done_text[-1] if done_text else "") or "".join(text_parts).strip()
        if finished and not error_reason and disposition in {"", "completed"}:
            writer.accepted_answer = final_answer
    if disposition == "cancelled":
        error_reason = "cancelled"
    elif disposition == "blocked_on_user":
        error_reason = "paused"
    elif disposition and disposition != "completed":
        error_reason = error_reason or disposition
    final_success = finished and not error_reason and bool(final_answer)
    terminated = error_reason or ("completed" if final_success else "incomplete_native_turn")
    steps = [
        ReActStep(
            iteration=idx + 1,
            action=str(receipt.get("tool_name") or ""),
            observation=str(receipt.get("observation") or ""),
            actions=[str(receipt.get("tool_name") or "")],
            action_results=[receipt],
        )
        for idx, receipt in enumerate(receipts)
    ]
    completion_receipt: dict[str, object] = {
        "engine": "echo-native",
        "text_adapter": needs_text_adapter,
        "tokens": usage_totals,
        "tool_count": len(receipts),
        "disposition": disposition or ("completed" if final_success else "failed"),
    }
    yield {
        "type": "react_completed",
        "success": final_success,
        "final_answer": final_answer,
        "completion_receipt": completion_receipt,
    }
    return ReActResult(
        final_answer=final_answer,
        steps=steps,
        terminated_reason=terminated,
        success=final_success,
        completion_receipt=completion_receipt,
    )


def stream_unified_agent_loop(
    stack: Any,
    intent: ParsedIntent,
    agent: Any = None,
    *,
    model: str | None = None,
    max_iterations: int = 30,
    temperature: float = 0.3,
    enable_tools: bool = True,
    resume_task_id: TaskId | str | None = None,
    thread_id: str = "",
    max_tokens_budget: int = BUDGET_DEFAULT_MAX_TOKENS,
    max_usd_budget: float = BUDGET_DEFAULT_MAX_USD,
    approval_provider: Any = None,
    output_chunk_sink: Callable[[str, str, str], None] | None = None,
    step_evaluator: Callable[[dict[str, Any]], Any] | None = None,
    planning_mode: bool = False,
    reasoning_effort: str | None = None,
    steering_drain: Callable[[], list[str]] | None = None,
    on_auto_parallel_batch: Callable[[str], None] | None = None,
    force_react: bool = False,
    force_native: bool = False,
    allow_text_adapter: bool = True,
) -> Generator[dict[str, Any], None, ReActResult | None]:
    """Stream one agentic turn, preferring ``echo-native`` and falling back to ReAct."""
    use_native, needs_text_adapter = should_use_native_loop(
        stack,
        intent,
        model=model,
        planning_mode=planning_mode,
        resume_task_id=resume_task_id,
        force_react=force_react,
        force_native=force_native,
        allow_text_adapter=allow_text_adapter,
    )
    if use_native and enable_tools:
        return (
            yield from _run_native_unified(
                stack,
                intent,
                agent,
                model=model,
                max_iterations=max_iterations,
                max_tokens_budget=max_tokens_budget,
                max_usd_budget=max_usd_budget,
                approval_provider=approval_provider,
                output_chunk_sink=output_chunk_sink,
                planning_mode=planning_mode,
                reasoning_effort=reasoning_effort,
                steering_drain=steering_drain,
                resume_task_id=resume_task_id,
                thread_id=thread_id,
                needs_text_adapter=needs_text_adapter,
            )
        )

    from runtime.core.cerebrum.react_loop import stream_react_loop

    return (
        yield from stream_react_loop(
            stack=stack,
            intent=intent,
            agent=agent,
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


def run_unified_agent_loop(
    stack: Any,
    intent: ParsedIntent,
    agent: Any = None,
    *,
    model: str | None = None,
    max_iterations: int = 30,
    temperature: float = 0.3,
    enable_tools: bool = True,
    resume_task_id: TaskId | str | None = None,
    thread_id: str | None = None,
    max_tokens_budget: int = BUDGET_DEFAULT_MAX_TOKENS,
    max_usd_budget: float = BUDGET_DEFAULT_MAX_USD,
    approval_provider: Any = None,
    step_evaluator: Callable[[dict[str, Any]], Any] | None = None,
    force_react: bool = False,
    force_native: bool = False,
    allow_text_adapter: bool = True,
) -> ReActResult | None:
    """Synchronous driver around ``stream_unified_agent_loop`` (or legacy ``run_react_loop``)."""
    use_native, _ = should_use_native_loop(
        stack,
        intent,
        model=model,
        resume_task_id=resume_task_id,
        force_react=force_react,
        force_native=force_native,
        allow_text_adapter=allow_text_adapter,
    )
    if not use_native or not enable_tools:
        # Delegate straight to react_loop.run_react_loop so test monkeypatches
        # against ``runtime.core.cerebrum.react_loop.run_react_loop`` continue working.
        from runtime.core.cerebrum.react_loop import run_react_loop

        return run_react_loop(
            stack=stack,
            intent=intent,
            agent=agent,
            model=model,
            max_iterations=max_iterations,
            temperature=temperature,
            enable_tools=enable_tools,
            resume_task_id=resume_task_id,
            thread_id=thread_id,
            max_tokens_budget=max_tokens_budget,
            max_usd_budget=max_usd_budget,
            approval_provider=approval_provider,
            step_evaluator=step_evaluator,
        )

    gen = stream_unified_agent_loop(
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
        force_react=force_react,
        force_native=force_native,
        allow_text_adapter=allow_text_adapter,
    )
    try:
        while True:
            next(gen)
    except StopIteration as stop:
        return stop.value  # type: ignore[no-any-return]
