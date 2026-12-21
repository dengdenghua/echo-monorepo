from __future__ import annotations

import contextlib
import json
import logging
import queue
import threading
import time
from contextvars import copy_context
from typing import Any
from uuid import uuid4

from runtime.platform.models import ArmId, Budget, BudgetLimits, ParsedIntent
from runtime.platform.models.numeric_field import NumericField, prepare_numeric_lookup

from ..openai_formatting import (
    summarize_step_for_stream as _summarize_step_for_stream,
)
from .context_manager import _build_messages_for_llm, _runtime_soul_for_agent
from .request_parser import _model_runtime_options, _resolve_custom_model_router
from .streaming_text_filter import (
    _normalize_stream_markdown,
    _StreamingPublicTextFilter,
    _strip_inline_thinking_markup,
)

# Pseudo-stream pacing was REMOVED (TTFT work, 2026-07-28): the live path
# used to split any >40-char delta into 18-char pieces with a 12ms sleep
# per piece (~660ms of pure sleep for a 1KB batched delta), and the sync
# pseudo-stream slept 4ms per piece — both purely cosmetic ("feel like
# streaming"), never backpressure. The frontend buffers chunks per item
# and joins per animation frame, so bursts render in one frame safely.
# Deltas now go out as they arrive; a non-streaming model's response
# (which only exists complete) is yielded in one piece.


def _commit_direct_llm_cost(
    stack: Any,
    usage: dict[str, int] | None,
    agent: Any,
    *,
    reason: str = "direct_llm_fallback",
    model: str | None = None,
    cost_usd: float = 0.0,
) -> None:
    try:
        from uuid import uuid4

        from runtime.memory.journal.journal import Journal  # noqa: F401
        from runtime.platform.models import TaskId
        from runtime.platform.models.primitives import CostEntry
    except (ImportError, ModuleNotFoundError):
        return
    journal = getattr(stack, "journal", None)
    if journal is None or not usage:
        return
    tokens_in = int(usage.get("input_tokens") or 0)
    tokens_out = int(usage.get("output_tokens") or 0)
    if tokens_in == 0 and tokens_out == 0:
        return
    agent_id = getattr(agent, "agent_id", None) if agent else None
    actor = f"arms/{agent_id}" if agent_id else "arms/direct_llm"
    tid = TaskId(uuid4())
    try:
        journal.write_budget(
            "budget_commit",
            task_id=tid,
            actor=actor,
            reason=reason,
            cost=CostEntry(tokens_in=tokens_in, tokens_out=tokens_out),
        )
    except Exception as _e:
        _logger = logging.getLogger(__name__)
        _logger.warning("journal write_budget failed: %s", _e)
    if hasattr(journal, "write_token_usage"):
        with contextlib.suppress(Exception):
            journal.write_token_usage(
                task_id=str(tid),
                session_id="",
                iteration=1,
                input_tokens=tokens_in,
                output_tokens=tokens_out,
                cost_usd=float(cost_usd or 0.0),
                model=str(model or "echo-ai"),
            )


def _direct_llm_fallback_with_usage(
    stack: Any,
    intent: ParsedIntent,
    agent: Any,
    *,
    model: str | None = None,
    reasoning_effort: Any = None,
    max_tokens_cap: int | None = None,
) -> tuple[str | None, dict[str, int]]:
    reply, usage = _direct_llm_fallback_impl(
        stack,
        intent,
        agent,
        model=model,
        reasoning_effort=reasoning_effort,
        max_tokens_cap=max_tokens_cap,
    )
    return reply, usage


def _direct_llm_fallback(
    stack: Any,
    intent: ParsedIntent,
    agent: Any,
    *,
    model: str | None = None,
    reasoning_effort: Any = None,
) -> str | None:
    reply, _ = _direct_llm_fallback_impl(
        stack,
        intent,
        agent,
        model=model,
        reasoning_effort=reasoning_effort,
    )
    return reply


def _prepare_direct_lookup(req: Any, intent: ParsedIntent) -> tuple[Any, NumericField | None]:
    """Only a self-contained user question can supply an authoritative inline value."""
    context = intent.user_context or {}
    if any(
        context.get(key)
        for key in (
            "attachments",
            "session_reference_context",
            "org_drive_reference_context",
            "force_deep",
        )
    ):
        return req, None
    return prepare_numeric_lookup(req, intent.normalized_goal)


def _select_direct_router(
    planner: Any,
    router: Any,
    intent: ParsedIntent,
    model: str | None,
    *,
    smart_routing: bool,
) -> tuple[Any, str, str]:
    """Keep mock defaults offline while respecting an explicit provider selection."""
    from runtime.sensing.model_router.models import MockModelRouter

    automatic = not model or model in {"auto", "echo-ai"}
    default = str(getattr(planner, "planner_model", None) or "echo-ai")
    requested = default if automatic else str(model)
    if requested == default and (
        isinstance(router, MockModelRouter) or default.startswith(("mock/", "mock-"))
    ):
        # Tier selection and the custom-model catalog can both replace an
        # injected offline router with a network provider.
        return router, requested, requested
    if smart_routing and automatic:
        try:
            from runtime.core.cerebrum.turn_complexity import (
                estimate_turn_complexity,
                select_model_for_complexity,
            )

            verdict = estimate_turn_complexity(getattr(intent, "normalized_goal", "") or "")
            selected, _ = select_model_for_complexity(verdict, user_model=model)
            requested = selected or requested
        except (ImportError, AttributeError) as exc:
            logging.getLogger(__name__).debug("smart model complexity routing skipped: %s", exc)
    router, effective = _resolve_custom_model_router(requested, router)
    return router, requested, effective


def _direct_llm_fallback_impl(
    stack: Any,
    intent: ParsedIntent,
    agent: Any,
    *,
    model: str | None = None,
    reasoning_effort: Any = None,
    max_tokens_cap: int | None = None,
) -> tuple[str | None, dict[str, int]]:
    router = getattr(stack.planner, "router", None)
    if router is None:
        return None, {}
    from runtime.sensing.model_router.models import (
        Message,
        ModelRequest,
        normalize_reasoning_effort,
        thinking_budget_for_effort,
    )

    messages: list[Message] = _build_messages_for_llm(intent, agent)

    router, requested_model, effective_model = _select_direct_router(
        stack.planner, router, intent, model, smart_routing=False
    )
    resolved_model = effective_model
    if hasattr(router, "_resolve"):
        try:
            _sub = router._resolve(effective_model)
            if _sub is not router:
                resolved_model = getattr(_sub, "default_model", None) or effective_model
        except (AttributeError, TypeError):  # noqa: BLE001 — subrouter doesn't expose default_model; fall back to effective_model
            pass
    wants_thinking, max_tokens = _model_runtime_options(requested_model, resolved_model)
    if max_tokens_cap is not None and (max_tokens is None or max_tokens > max_tokens_cap):
        max_tokens = max_tokens_cap
    normalized_effort = normalize_reasoning_effort(
        reasoning_effort or (intent.user_context or {}).get("reasoning_effort"),
    )
    req = ModelRequest(
        model=effective_model,
        messages=messages,
        max_tokens=max_tokens,
        temperature=0.3,
        enable_thinking=wants_thinking,
        reasoning_effort=normalized_effort,
        thinking_budget=thinking_budget_for_effort(normalized_effort, max_tokens),
    )
    req, field = _prepare_direct_lookup(req, intent)
    try:
        resp = router.call(req)
        filtered = _clean_stream_final_text(resp.text, intent, agent, field=field, response=resp)
        thinking = (getattr(resp, "thinking", "") or "").strip()
        import logging as _lg

        _tlog = _lg.getLogger("echo.thinking")
        if _tlog.isEnabledFor(_lg.DEBUG):
            _tlog.debug(
                "direct_llm_fallback · model=%s wants_thinking=%s "
                "thinking_len=%d text_len=%d thinking_head=%r",
                effective_model,
                wants_thinking,
                len(thinking),
                len(filtered or ""),
                thinking[:160],
            )
        usage = {
            "input_tokens": int(getattr(resp, "input_tokens", 0) or 0),
            "output_tokens": int(getattr(resp, "output_tokens", 0) or 0),
        }
        _commit_direct_llm_cost(stack, usage, agent, reason="direct_llm_fallback")
        return filtered, usage
    except Exception as _exc:  # noqa: BLE001
        import logging as _lg

        _lg.getLogger("echo.thinking").warning(
            "direct_llm_fallback · EXCEPTION model=%s err=%s",
            effective_model,
            _exc,
        )
        return None, {}


def _clean_stream_final_text(
    text: str,
    intent: ParsedIntent,
    agent: Any,
    *,
    field: NumericField | None = None,
    response: Any = None,
) -> str:
    from runtime.platform.process.session import current_session
    from runtime.platform.runtime_policy.identity_filter import filter_text

    if field is None:
        return (
            filter_text(
                _strip_inline_thinking_markup(text),
                session=current_session(),
                user_message=intent.normalized_goal,
                agent=agent,
            )
            or ""
        )
    checked = field.checked_text(text, response)
    # The streaming filter also suppresses an unterminated reasoning block.
    output_filter = _StreamingPublicTextFilter(
        session=current_session(), user_message=intent.normalized_goal, agent=agent
    )
    public = output_filter.feed(checked) + output_filter.flush()
    # Never promote a refusal or wrapped response to a numeric answer. If
    # stripping markup exposed a different, unverified number, withhold it.
    if public != checked:
        visible = public.strip()
        if field.checked_text(visible, response) != visible:
            return ""
    return public


def _prepare_direct_llm_stream_request(
    stack: Any,
    intent: ParsedIntent,
    agent: Any,
    model: str | None,
    reasoning_effort: Any,
) -> tuple[Any, Any, str, str, NumericField | None] | None:
    router = getattr(stack.planner, "router", None)
    if router is None:
        return None
    from runtime.sensing.model_router.models import (
        ModelRequest,
        normalize_reasoning_effort,
        thinking_budget_for_effort,
    )

    messages = _build_messages_for_llm(intent, agent)
    router, requested_model, effective_model = _select_direct_router(
        stack.planner, router, intent, model, smart_routing=True
    )
    resolved_model = effective_model
    if hasattr(router, "_resolve"):
        try:
            _sub = router._resolve(effective_model)
            if _sub is not router:
                resolved_model = getattr(_sub, "default_model", None) or effective_model
        except (AttributeError, TypeError):  # noqa: BLE001 — subrouter doesn't expose default_model
            pass
    wants_thinking, max_tokens = _model_runtime_options(requested_model, resolved_model)
    normalized_effort = normalize_reasoning_effort(
        reasoning_effort or (intent.user_context or {}).get("reasoning_effort"),
    )
    req = ModelRequest(
        model=effective_model,
        messages=messages,
        max_tokens=max_tokens,
        temperature=0.3,
        enable_thinking=wants_thinking,
        reasoning_effort=normalized_effort,
        thinking_budget=thinking_budget_for_effort(normalized_effort, max_tokens),
    )
    req, field = _prepare_direct_lookup(req, intent)
    with contextlib.suppress(Exception):
        from runtime.memory.journal.journal_context import current_conversation_id
        from runtime.platform.models.context_snapshot import record_request_context

        _conv_id = current_conversation_id()
        if _conv_id:
            record_request_context(_conv_id, req.messages, [], model=requested_model or req.model)
    return router, req, effective_model, resolved_model, field


def _sync_direct_llm_as_stream(
    router: Any,
    req: Any,
    stack: Any,
    agent: Any,
    intent: ParsedIntent,
    effective_model: str,
    reason: str,
    field: NumericField | None = None,
):
    resp = router.call(req)
    raw_text = getattr(resp, "text", "") or ""
    final_text = _normalize_stream_markdown(
        _clean_stream_final_text(raw_text, intent, agent, field=field, response=resp)
    )
    if final_text:
        yield ("text", final_text, None)
    _usage_dict = {
        "input_tokens": int(getattr(resp, "input_tokens", 0) or 0),
        "output_tokens": int(getattr(resp, "output_tokens", 0) or 0),
    }
    _cost_usd = float(getattr(getattr(resp, "cost", None), "usd", 0.0) or 0.0)
    _commit_direct_llm_cost(
        stack,
        _usage_dict,
        agent,
        reason=reason,
        model=getattr(resp, "model", None) or effective_model,
        cost_usd=_cost_usd,
    )
    yield ("done", json.dumps(_usage_dict), final_text)


def _stream_direct_llm_fallback(
    stack: Any,
    intent: ParsedIntent,
    agent: Any,
    *,
    model: str | None = None,
    reasoning_effort: Any = None,
):
    prepared = _prepare_direct_llm_stream_request(stack, intent, agent, model, reasoning_effort)
    if prepared is None:
        return
    router, req, effective_model, resolved_model, field = prepared

    from runtime.platform.process.session import current_session

    text_buf: list[str] = []
    thinking_buf: list[str] = []
    stream_filter = (
        None
        if field is not None
        else _StreamingPublicTextFilter(
            session=current_session(),
            user_message=intent.normalized_goal,
            agent=agent,
        )
    )
    emitted_text = False

    def _sync(reason: str):
        return _sync_direct_llm_as_stream(
            router, req, stack, agent, intent, effective_model, reason, field
        )

    try:
        _pseudo_stream_models: set[str] = set()
        if str(resolved_model or effective_model).lower() in _pseudo_stream_models:
            yield from _sync("pseudo_stream_direct_llm_fallback")
            return

        for event in router.call_stream(req):
            etype = event.type
            if etype == "text_delta":
                text_buf.append(event.delta)
                # The first public delta is persisted immediately by the realtime bridge.
                # A number is only safe to publish after its response is complete.
                if stream_filter is None:
                    continue
                public_delta = stream_filter.feed(event.delta)
                if public_delta:
                    emitted_text = True
                    yield ("text", public_delta, None)
            elif etype == "thinking_delta":
                thinking_buf.append(event.delta)
                yield ("reasoning", event.delta, None)
            elif etype == "done":
                tail_delta = stream_filter.flush() if stream_filter is not None else ""
                if tail_delta:
                    emitted_text = True
                    yield ("text", tail_delta, None)
                final = event.final
                raw_text = (final.text if final else "".join(text_buf)) or ""
                final_text = _clean_stream_final_text(
                    raw_text, intent, agent, field=field, response=final
                )
                # Withheld partial digits are not a genuine empty model response.
                retry_empty = field is None or (
                    not raw_text.strip()
                    and not any(part.strip() for part in text_buf)
                    and getattr(final, "finish_reason", None) in ("stop", "end_turn")
                    and not getattr(final, "tool_calls", None)
                )
                if not final_text.strip() and not emitted_text and retry_empty:
                    yield from _sync("empty_stream_direct_llm_fallback")
                    return
                _usage_dict = {
                    "input_tokens": int(getattr(final, "input_tokens", 0) or 0),
                    "output_tokens": int(getattr(final, "output_tokens", 0) or 0),
                }
                _usage_json = json.dumps(_usage_dict)
                _cost_usd = float(getattr(getattr(final, "cost", None), "usd", 0.0) or 0.0)
                _commit_direct_llm_cost(
                    stack,
                    _usage_dict,
                    agent,
                    reason="stream_direct_llm_fallback",
                    model=getattr(final, "model", None) or effective_model,
                    cost_usd=_cost_usd,
                )
                if field is not None and final_text:
                    yield ("text", final_text, None)
                yield ("done", _usage_json, final_text)
    except (ConnectionError, TimeoutError) as _exc:
        import logging as _lg

        _lg.getLogger("echo.thinking").warning(
            "stream_direct_llm_fallback · EXCEPTION model=%s err=%s",
            effective_model,
            _exc,
        )
        try:
            yield from _sync("stream_error_direct_llm_fallback")
        except (ConnectionError, TimeoutError) as _fallback_exc:
            _lg.getLogger("echo.thinking").warning(
                "stream_direct_llm_fallback sync fallback failed model=%s err=%s",
                effective_model,
                _fallback_exc,
            )
            raise _fallback_exc
        return


def workbench_stream_context(frames):
    """Keep one request context across Starlette's thread-pool iterator calls."""
    import anyio

    request_context = copy_context()

    def _next_frame(end: object) -> Any:
        return request_context.run(next, frames, end)

    def _close_frames() -> None:
        request_context.run(frames.close)

    async def consume():
        end = object()
        try:
            while True:
                frame = await anyio.to_thread.run_sync(_next_frame, end)
                if frame is end:
                    break
                yield frame
        finally:
            with anyio.CancelScope(shield=True):
                await anyio.to_thread.run_sync(_close_frames)

    return consume()


def _stream_chat_wrapped(
    stack: Any,
    intent: ParsedIntent,
    model: str,
    default_arm: str,
    *,
    actor: str | None = None,
    agent: Any = None,
    agent_id: str | None = None,
    conversation_id: str | None = None,
    tenant_id: str | None = None,
    owner_actor_id: str | None = None,
    stream_mode: str = "full",
):
    import json

    from runtime.memory.journal.journal_context import (
        _AGENT_ID,
        _CONVERSATION_ID,
        _OWNER_ACTOR_ID,
        _TENANT_ID,
    )
    from runtime.sensing.model_router.actor_context import current_actor as _model_actor_ctx

    # ContextVars are shared across coroutines that reuse the same
    # OS thread (Starlette's SSE streams live in a threadpool). If we
    # ``.set()`` without keeping the token, the following turn served
    # by the same thread inherits this turn's actor — a cross-user
    # identity leak. Capture the tokens and reset in ``finally``.
    _agent_token = _AGENT_ID.set(agent_id)
    _convo_token = _CONVERSATION_ID.set(conversation_id)
    _tenant_token = _TENANT_ID.set(tenant_id)
    _owner_token = _OWNER_ACTOR_ID.set(owner_actor_id)
    _actor_token = _model_actor_ctx.set(actor) if actor else None
    try:
        chunk_id = f"chatcmpl-{uuid4().hex[:16]}"
        meta_chunk: dict[str, Any] = {
            "id": chunk_id,
            "object": "chat.completion.chunk",
            "created": int(time.time()),
            "model": model,
            "choices": [{"index": 0, "delta": {}, "finish_reason": None}],
            "echo": {
                "conversation_id": conversation_id,
                "agent": agent.agent_id if agent is not None else None,
            },
        }
        yield f"data: {json.dumps(meta_chunk)}\n\n"
        yield from _stream_chat(
            stack,
            intent,
            model,
            default_arm,
            actor=actor,
            agent=agent,
            stream_mode=stream_mode,
            conversation_id=conversation_id,
            tenant_id=tenant_id,
            owner_actor_id=owner_actor_id,
            response_id=chunk_id if stream_mode == "workbench_final" else None,
        )
    finally:
        try:  # noqa: SIM105
            _AGENT_ID.reset(_agent_token)
        except Exception:  # noqa: BLE001 — ContextVar.reset on a foreign token raises; benign on hand-off
            pass
        try:  # noqa: SIM105
            _CONVERSATION_ID.reset(_convo_token)
        except Exception:  # noqa: BLE001 — ContextVar.reset on a foreign token raises; benign on hand-off
            pass
        try:  # noqa: SIM105
            _TENANT_ID.reset(_tenant_token)
            _OWNER_ACTOR_ID.reset(_owner_token)
        except Exception:  # noqa: BLE001 — ContextVar.reset on a foreign token raises; benign on hand-off
            pass
        if _actor_token is not None:
            try:  # noqa: SIM105
                _model_actor_ctx.reset(_actor_token)
            except Exception:  # noqa: BLE001 — ContextVar.reset on a foreign token raises; benign on hand-off
                pass


def _stream_failure_content(workbench_agent: bool, kind: str, exc: BaseException) -> str:
    from runtime.safety.approval.cancellation import OperationCancelled

    if workbench_agent:
        if isinstance(exc, OperationCancelled):
            return "Echo 的任务已取消。"
        if kind == "planning":
            return "Echo 规划失败，任务尚未执行。"
        return "Echo 没有完成本次回复。请查看 Echo 中该任务的执行记录。"
    reason = str(exc).strip() or type(exc).__name__
    if kind == "planning":
        return (
            f"Planning failed before execution: {reason}. "
            "The stream closed cleanly; check the planner or model "
            "configuration and retry."
        )
    return (
        f"Runtime failed during execution: {reason}. "
        "The stream closed cleanly; inspect the tool logs and retry."
    )


def _has_live_subscribe(journal: Any) -> bool:
    # The base Journal.subscribe is a documented no-op that still
    # returns an unsubscribe callable — hasattr() therefore says yes
    # for EVERY journal, which used to switch off the polling
    # fallback and silently drop all step frames unless the journal
    # was wrapped in StreamingJournal. Only trust subscribe when the
    # class actually overrides the base no-op.
    subscribe = getattr(type(journal), "subscribe", None)
    if subscribe is None:
        return False
    try:
        from runtime.memory.journal.journal import Journal as _JournalBase
    except ImportError:  # pragma: no cover — journal package always ships
        return True
    return subscribe is not _JournalBase.subscribe


def _make_stream_frame(
    cid: str,
    created: int,
    model: str,
    workbench_agent: bool,
    delta: dict[str, Any],
    finish_reason: str | None = None,
) -> str:
    if workbench_agent and finish_reason == "failed":
        # An explanatory failure answer is a completed message on the
        # OpenAI wire. Echo's internal outcome is still settled as failed.
        finish_reason = "stop"
    chunk = {
        "id": cid,
        "object": "chat.completion.chunk",
        "created": created,
        "model": model,
        "choices": [
            {
                "index": 0,
                "delta": delta,
                "finish_reason": finish_reason,
            }
        ],
    }
    return f"data: {json.dumps(chunk)}\n\n"


def _poll_stream_journal_events(
    journal: Any,
    task_id: Any,
    seen_event_ids: set[str],
    enqueue_fn: Any,
) -> None:
    if not hasattr(journal, "read_by_task"):
        return
    try:
        events = journal.read_by_task(task_id)
    except (OSError, ValueError, TypeError):  # noqa: BLE001
        return
    for event in events:
        event_id = str(getattr(event, "event_id", id(event)))
        if event_id in seen_event_ids:
            continue
        seen_event_ids.add(event_id)
        enqueue_fn(event)


def _plan_stream_chat_graph(
    stack: Any,
    intent: ParsedIntent,
    agent: Any,
    turn_session: Any,
    model: str,
    workbench_agent: bool,
) -> Any:
    from runtime.platform.process.session import session_scope

    plan_kwargs: dict[str, Any] = {}
    if agent is not None:
        plan_kwargs["allowed_skills"] = agent.allowed_skill_union()
        runtime_soul = _runtime_soul_for_agent(agent)
        if runtime_soul:
            plan_kwargs["soul"] = runtime_soul
    if not workbench_agent and model and model not in ("echo-ai", "", None):
        plan_kwargs["model"] = model
    with session_scope(turn_session):
        try:
            return stack.planner.plan(intent, **plan_kwargs)
        except TypeError:
            if workbench_agent:
                raise
            return stack.planner.plan(intent)


def _run_stream_chat_worker(
    stack: Any,
    graph: Any,
    intent: ParsedIntent,
    arm_id_str: str,
    actor: str | None,
    agent: Any,
    workbench_agent: bool,
    turn_session: Any,
    stream_cancel: Any,
    event_queue: queue.Queue[Any],
    done: threading.Event,
    result_holder: dict[str, Any],
) -> None:
    from runtime.platform.process.session import session_scope
    from runtime.safety.approval.cancellation import scoped_cancellation

    budget = Budget(task_id=graph.task_id, limits=BudgetLimits(tokens=50_000, usd=0.50))
    try:
        with (
            scoped_cancellation(stream_cancel.token),
            # ContextVars do not cross into this worker thread. Rebind the
            # exact Session used by planning, including its managed
            # workspace and authoritative owner scope.
            session_scope(turn_session),
        ):
            traj = stack.runtime.run(
                graph,
                budget=budget,
                caller=f"arms/{arm_id_str}",
                arm_id=ArmId(arm_id_str),
                actor=actor,
            )
            if workbench_agent:
                from .._openai_gateway_router_synthesize import synthesize_reply
                from .context_manager import _conversation_messages_payload

                stream_cancel.token.throw_if_cancelled()
                result_holder["answer"] = synthesize_reply(
                    stack,
                    goal=intent.normalized_goal,
                    trajectory=traj,
                    model="echo-ai",
                    agent=agent,
                    conversation_messages=_conversation_messages_payload(intent),
                    user_context=intent.user_context,
                    workbench_agent=True,
                )
                stream_cancel.token.throw_if_cancelled()
        result_holder["trajectory"] = traj
    except Exception as exc:  # noqa: BLE001
        result_holder["error"] = exc
    finally:
        done.set()
        while True:
            try:
                event_queue.put_nowait(None)
                break
            except queue.Full:
                try:
                    event_queue.get_nowait()
                except queue.Empty:
                    break


def _stream_chat(
    stack: Any,
    intent: ParsedIntent,
    model: str,
    default_arm: str,
    *,
    actor: str | None = None,
    agent: Any = None,
    keepalive_interval_s: float = 15.0,
    stream_mode: str = "full",
    conversation_id: str | None = None,
    tenant_id: str | None = None,
    owner_actor_id: str | None = None,
    response_id: str | None = None,
):
    from runtime.safety.approval.cancellation import (
        CancellationSource,
        OperationCancelled,
        current_cancellation_token,
    )

    from .turn_context import (
        candidate_outcome_for_trajectory,
        prepare_chat_turn,
        settle_candidate_outcomes,
    )

    workbench_agent = stream_mode == "workbench_final"
    cid = response_id or f"chatcmpl-{uuid4().hex[:16]}"
    created = int(time.time())
    turn_id = uuid4().hex
    turn_session = prepare_chat_turn(
        stack,
        turn_id=turn_id,
        actor=actor,
        agent=agent,
        conversation_id=conversation_id,
        tenant_id=tenant_id,
        owner_actor_id=owner_actor_id,
    ).session
    candidate_settled = False

    def _settle_once(success: bool | None) -> None:
        nonlocal candidate_settled
        if candidate_settled:
            return
        candidate_settled = True
        settle_candidate_outcomes(turn_id, success)

    def _frame(delta: dict[str, Any], finish_reason: str | None = None) -> str:
        return _make_stream_frame(cid, created, model, workbench_agent, delta, finish_reason)

    def _failure_content(kind: str, exc: BaseException) -> str:
        return _stream_failure_content(workbench_agent, kind, exc)

    yield _frame({"role": "assistant", "content": ""})

    try:
        graph = _plan_stream_chat_graph(stack, intent, agent, turn_session, model, workbench_agent)
    except OperationCancelled as e:
        _settle_once(None)
        yield _frame({"content": _failure_content("planning", e)}, "failed")
        yield "data: [DONE]\n\n"
        return
    except Exception as e:  # noqa: BLE001
        _settle_once(False)
        yield _frame({"content": _failure_content("planning", e)}, "failed")
        yield "data: [DONE]\n\n"
        return

    arm_id_str = default_arm
    if agent is not None and len(agent.arms) > 0:
        first = next(iter(agent.arms))
        arm_id_str = str(first.arm_id)

    event_queue: queue.Queue[Any] = queue.Queue(maxsize=1000)
    done = threading.Event()
    result_holder: dict[str, Any] = {}
    seen_event_ids: set[str] = set()
    # The SSE consumer and the runtime worker are different execution
    # contexts.  Keep an explicit source here so closing the generator
    # reaches the real worker thread; closing a Starlette response alone
    # cannot interrupt a Python thread.
    stream_cancel = CancellationSource()
    parent_cancel = current_cancellation_token()

    def _on_parent_cancelled(reason: str) -> None:
        stream_cancel.cancel(reason=reason or "parent cancelled")

    unlink_parent_cancel = parent_cancel.on_cancelled(_on_parent_cancelled)

    def _enqueue_event(event: Any) -> None:
        with contextlib.suppress(queue.Full):
            event_queue.put_nowait(event)

    unsubscribe = None
    if not workbench_agent and _has_live_subscribe(stack.journal):
        unsubscribe = stack.journal.subscribe(
            lambda event: (
                _enqueue_event(event) if getattr(event, "task_id", None) == graph.task_id else None
            ),
        )

    def _poll_journal_events() -> None:
        if workbench_agent or unsubscribe is not None:
            return
        _poll_stream_journal_events(stack.journal, graph.task_id, seen_event_ids, _enqueue_event)

    worker_args = (
        stack,
        graph,
        intent,
        arm_id_str,
        actor,
        agent,
        workbench_agent,
        turn_session,
        stream_cancel,
        event_queue,
        done,
        result_holder,
    )
    if workbench_agent:
        worker = threading.Thread(
            target=copy_context().run, args=(_run_stream_chat_worker, *worker_args), daemon=True
        )
    else:
        worker = threading.Thread(target=_run_stream_chat_worker, args=worker_args, daemon=True)
    worker.start()

    try:
        keepalive_interval_s = max(0.0, float(keepalive_interval_s))
        wait_timeout = min(0.25, max(0.01, keepalive_interval_s or 0.25))
        last_keepalive = time.monotonic()
        while True:
            _poll_journal_events()
            try:
                event = event_queue.get(timeout=wait_timeout)
            except queue.Empty:
                if done.is_set():
                    break
                if (
                    keepalive_interval_s > 0
                    and time.monotonic() - last_keepalive >= keepalive_interval_s
                ):
                    last_keepalive = time.monotonic()
                    yield ": keepalive\n\n"
                continue
            if event is None:
                _poll_journal_events()
                if not event_queue.empty():
                    continue
                break
            if stream_mode == "values":
                continue
            if getattr(event, "event_type", "") == "step":
                line = _summarize_step_for_stream(event.step)
                yield _frame({"content": line + "\n"})

        if "error" in result_holder:
            exc = result_holder["error"]
            _settle_once(None if isinstance(exc, OperationCancelled) else False)
            yield _frame({"content": _failure_content("runtime", exc)}, "failed")
        else:
            traj = result_holder.get("trajectory")
            _settle_once(candidate_outcome_for_trajectory(traj))
            success = bool(getattr(getattr(traj, "outcome", None), "success", False))
            if workbench_agent:
                yield _frame({"content": result_holder["answer"]})
            yield _frame({}, "stop" if success else "failed")
        yield "data: [DONE]\n\n"
    finally:
        # A client disconnect invokes generator teardown.  Trip cancellation
        # before waiting so stream_run, model adapters, and cooperative tools
        # stop at their next cancellation probe.  The bounded join is
        # deliberate: a non-cooperative third-party SDK must not make request
        # teardown hang forever.
        stream_cancel.cancel(reason="stream consumer teardown")
        unlink_parent_cancel()
        if unsubscribe is not None:
            with contextlib.suppress(Exception):
                unsubscribe()
        worker.join(timeout=2.0)
        if not candidate_settled:
            # Generator teardown is a user interruption, not quality
            # evidence. Discard any activation even if a non-cooperative
            # worker outlives the bounded join.
            _settle_once(None)
        if worker.is_alive():
            logging.getLogger(__name__).warning(
                "openai SSE worker did not stop within teardown grace period"
            )


def _reflex_stream_frames(completion: dict[str, Any], model: str):
    import json as _json

    content = completion["choices"][0]["message"]["content"]
    cid = completion["id"]
    created = completion["created"]

    def _mk_chunk(delta: dict[str, Any], finish_reason: str | None = None) -> str:
        chunk = {
            "id": cid,
            "object": "chat.completion.chunk",
            "created": created,
            "model": model,
            "choices": [{"index": 0, "delta": delta, "finish_reason": finish_reason}],
        }
        return f"data: {_json.dumps(chunk)}\n\n"

    yield _mk_chunk({"role": "assistant", "content": ""})
    yield _mk_chunk({"content": content})
    yield _mk_chunk({}, "stop")
    yield "data: [DONE]\n\n"
