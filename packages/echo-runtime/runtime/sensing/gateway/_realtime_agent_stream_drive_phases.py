"""Phase helpers for ``realtime_react_stream_drive_steps._drive_react``."""

from __future__ import annotations

import asyncio
import contextlib
import threading
import time
from collections.abc import Awaitable, Callable, Iterator
from concurrent.futures import CancelledError as FutureCancelledError
from concurrent.futures import Future, InvalidStateError
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, TypedDict

if TYPE_CHECKING:
    from runtime.protocol import Turn
    from runtime.sensing.gateway.realtime_cerebrum import CerebrumRuntime

from runtime.execution.subagents._ambient import react_stack_scope
from runtime.memory.threads.event_log import EventLog
from runtime.platform.models import ParsedIntent
from runtime.platform.models.llm import default_reasoning_effort
from runtime.protocol import TurnStatus
from runtime.safety.approval.approval_gate import ApprovalProvider
from runtime.sensing.gateway._realtime_agent_stream_helpers import (
    _CRITICAL_STRUCTURAL_EVENT_TYPES,
    _TERMINAL_REACT_EVENT_TYPES,
    _agentic_stream_event_to_react_event,
    _apply_react_session_metadata,
    _is_coalescable_delta,
    _logger,
    _QueuedReactEvent,
    _ReactStructuralDeliveryError,
    _safe_stream_error_message,
    _ToolStartAuditError,
)
from runtime.sensing.gateway.realtime_gateway import EventEmitter
from runtime.sensing.gateway.realtime_turn_input import _resume_task_id_from_intent

_FAST_STREAMING_DELTA_TYPES = frozenset({"text_delta", "thinking_delta", "commentary_delta"})


class _ReactBudgetKwargs(TypedDict, total=False):
    max_tokens_budget: int
    max_usd_budget: float


@dataclass(frozen=True)
class ReactDriveHooks:
    """Late-bound module hooks so monkeypatches on ``realtime_react_stream_drive_steps`` apply."""

    apply_react_event: Callable[..., Awaitable[None]]
    should_use_native_tool_loop: Callable[..., bool]
    lease_renewal_interval_s: Callable[[float], float]
    start_orchestrator_bridge: Callable[..., Any]
    start_subagent_lifecycle_bridge: Callable[..., Callable[[], None] | None]
    emit_turn_heartbeat: Callable[..., Awaitable[None]]
    try_enqueue_fast_delta: Callable[..., bool]
    cleanup_turn_bridge_tasks: Callable[..., Awaitable[None]]
    single_agent_heartbeat_interval_s: float
    react_queue_put_timeout_s: float
    interrupt_producer_drain_timeout_s: float


@dataclass
class ReactDriveContext:
    """Shared producer/consumer state for a single ``_drive_react`` invocation."""

    runtime: CerebrumRuntime
    turn: Turn
    log: EventLog
    emitter: EventEmitter
    intent: ParsedIntent
    provider: ApprovalProvider
    agent: Any
    model: str | None
    queue: asyncio.Queue[_QueuedReactEvent | dict[str, Any]]
    loop: asyncio.AbstractEventLoop
    producer_done: asyncio.Event
    interrupt_requested: asyncio.Event
    consumer_closed: threading.Event
    cancel_source: Any
    hooks: ReactDriveHooks
    pending_apply_receipts: set[Future[None]] = field(default_factory=set)
    pending_apply_receipts_lock: threading.Lock = field(default_factory=threading.Lock)
    producer_failure: BaseException | None = None
    supervisor: Any = None
    last_supervisor_heartbeat: float = field(default_factory=time.monotonic)
    supervisor_heartbeat_interval: float = 0.0
    saw_terminal_event: bool = False
    structural_apply_failure: dict[str, Any] | None = None
    user_interrupt_terminal: bool = False
    office_busy: threading.Event = field(default_factory=threading.Event)
    queue_getter: asyncio.Task[_QueuedReactEvent | dict[str, Any]] | None = None


def _settle_apply_receipt(
    receipt: Future[None] | None,
    *,
    error: BaseException | None = None,
) -> None:
    if receipt is None:
        return
    with contextlib.suppress(InvalidStateError):
        if error is None:
            receipt.set_result(None)
        else:
            receipt.set_exception(error)


def _enqueue_coalescable_delta(ctx: ReactDriveContext, event: dict[str, Any]) -> None:
    coalesce_future: Future[None] | None = None
    try:

        async def _coalesce() -> None:
            with contextlib.suppress(asyncio.QueueFull):
                ctx.queue.put_nowait(event)

        coalesce_future = asyncio.run_coroutine_threadsafe(_coalesce(), ctx.loop)
        coalesce_future.result(timeout=0.05)
    except (RuntimeError, TimeoutError):
        if coalesce_future is not None:
            coalesce_future.cancel()
        _logger.debug(
            "react bridge coalesced-delta drop (consumer slow) event=%s",
            event.get("type") if isinstance(event, dict) else None,
        )


def _safe_put_react_event(
    ctx: ReactDriveContext,
    event: dict[str, Any],
    *,
    timeout: float | None = None,
) -> None:
    """Bounded enqueue from the worker thread with fast-path for prose deltas."""
    event_kind = str(event.get("type") or "")
    if ctx.consumer_closed.is_set():
        if event_kind == "tool_start":
            raise _ToolStartAuditError(
                "tool execution blocked because the interrupted turn already closed"
            )
        return

    timeout_s = ctx.hooks.react_queue_put_timeout_s if timeout is None else max(0.01, timeout)
    if _is_coalescable_delta(event):
        _enqueue_coalescable_delta(ctx, event)
        return

    if event_kind in _FAST_STREAMING_DELTA_TYPES and ctx.hooks.try_enqueue_fast_delta(
        ctx.loop, ctx.queue, event
    ):
        return

    apply_receipt: Future[None] | None = None
    queued_event: _QueuedReactEvent | dict[str, Any] = event
    if isinstance(event, dict) and event.get("type") == "tool_start":
        apply_receipt = Future()
        queued_event = _QueuedReactEvent(event=event, applied=apply_receipt)
        with ctx.pending_apply_receipts_lock:
            ctx.pending_apply_receipts.add(apply_receipt)

    put_future = asyncio.run_coroutine_threadsafe(ctx.queue.put(queued_event), ctx.loop)
    try:
        put_future.result(timeout=timeout_s)
    except (FutureCancelledError, RuntimeError, TimeoutError) as exc:
        put_future.cancel()
        if event_kind in _CRITICAL_STRUCTURAL_EVENT_TYPES:
            if apply_receipt is not None:
                apply_receipt.cancel()
            ctx.cancel_source.cancel(reason=f"critical {event_kind} enqueue failed")
            with ctx.pending_apply_receipts_lock:
                if apply_receipt is not None:
                    ctx.pending_apply_receipts.discard(apply_receipt)
            error_type = (
                _ToolStartAuditError
                if event_kind == "tool_start"
                else _ReactStructuralDeliveryError
            )
            raise error_type(f"critical react event {event_kind!r} could not be enqueued") from exc
        _logger.warning(
            "react bridge enqueue failed/timed out (event=%s) — "
            "text/tool events may be lost, frontend may show incomplete output",
            event.get("type") if isinstance(event, dict) else event,
        )
        return

    if apply_receipt is None:
        return
    try:
        apply_receipt.result(timeout=timeout_s)
    except Exception as exc:
        apply_receipt.cancel()
        ctx.cancel_source.cancel(reason="tool_start durable audit failed")
        raise _ToolStartAuditError(
            "tool execution blocked because its start event was not durably applied"
        ) from exc
    finally:
        with ctx.pending_apply_receipts_lock:
            ctx.pending_apply_receipts.discard(apply_receipt)


def _push_tool_output_chunk(
    ctx: ReactDriveContext,
    call_id: str,
    stream: str,
    chunk: str,
) -> None:
    evt = {
        "type": "tool_output_delta",
        "tool_call_id": call_id,
        "stream": stream,
        "delta": chunk,
    }

    async def _enqueue_chunk() -> None:
        with contextlib.suppress(asyncio.QueueFull):
            ctx.queue.put_nowait(evt)

    put_future = asyncio.run_coroutine_threadsafe(_enqueue_chunk(), ctx.loop)
    try:
        put_future.result(timeout=0.05)
    except (FutureCancelledError, RuntimeError, TimeoutError):
        put_future.cancel()
        _logger.warning(
            "tool_output_delta drop (consumer slow) — command output may be truncated in the UI"
        )


def _build_producer_session(
    ctx: ReactDriveContext,
) -> tuple[Any, Any, str | None, str | None, str | None]:
    from runtime.execution.request import current_execution_request
    from runtime.platform.process.session import Session, current_session

    session_metadata = dict(ctx.intent.user_context or {})
    _apply_react_session_metadata(session_metadata, ctx.runtime._stack, ctx.provider)
    shared_request = current_execution_request()
    host_session = current_session()
    if (
        shared_request is not None
        and shared_request.task.task_id == ctx.turn.id
        and host_session is not None
    ):
        session_metadata.update(host_session.metadata)

    from runtime.core.cerebrum.explicit_reads import _explicit_read_only_goal
    from runtime.core.cerebrum.todo_protocol import _is_read_only_analysis_goal

    turn_goal = str(ctx.intent.normalized_goal or ctx.intent.raw or "")
    if _explicit_read_only_goal(turn_goal) or _is_read_only_analysis_goal(turn_goal):
        session_metadata["_read_only_turn_enforced"] = True

    stack_journal = getattr(getattr(ctx.runtime, "_stack", None), "journal", None)
    if stack_journal is not None:
        session_metadata.setdefault("journal", stack_journal)
    if ctx.runtime._workspaces is not None:
        session_metadata["_artifact_output_root"] = str(
            ctx.runtime._workspaces.layout(ctx.turn.thread_id).final,
        )
    if ctx.runtime._trace_store is not None:
        session_metadata["_trace_store"] = ctx.runtime._trace_store

    session_agent = ctx.agent if hasattr(ctx.agent, "agent_id") else None
    journal_tenant_id = str(session_metadata.get("tenant_id") or "").strip() or None
    journal_owner_actor_id = str(session_metadata.get("owner_actor_id") or "").strip() or None
    turn_session = Session(
        actor=shared_request.task.actor_id
        if shared_request is not None
        else getattr(ctx.intent, "actor", None) or journal_owner_actor_id,
        agent=session_agent,
        thread_id=ctx.turn.thread_id,
        conversation_id=ctx.turn.thread_id,
        turn_id=ctx.turn.id,
        metadata=session_metadata,
    )
    journal_agent_id = getattr(session_agent, "agent_id", None)
    return turn_session, shared_request, journal_agent_id, journal_tenant_id, journal_owner_actor_id


def _make_producer_callbacks(
    ctx: ReactDriveContext,
) -> tuple[Callable[[str], None], Callable[[dict[str, Any]], None]]:
    def _orchestration_progress(line: str) -> None:
        _safe_put_react_event(ctx, {"type": "thinking_delta", "delta": line + "\n"})

    def _workflow_settlement(payload: dict[str, Any]) -> None:
        """Handle workflow completion and emit notification to client."""
        try:
            from runtime.protocol import ServerMethod

            notification_payload = {
                "threadId": ctx.turn.thread_id,
                "workflowName": payload.get("workflowName", "workflow"),
                "workflowDescription": payload.get("workflowDescription", ""),
                "runId": payload.get("runId", ""),
                "stopReason": payload.get("stopReason", "unknown"),
                "success": payload.get("success", False),
                "agentsStarted": payload.get("agentsStarted", 0),
                "error": payload.get("error"),
            }
            asyncio.run_coroutine_threadsafe(
                ctx.emitter.notify(ServerMethod.WORKFLOW_COMPLETED, notification_payload),
                ctx.loop,
            )
        except Exception:  # noqa: BLE001 — notification is best-effort
            pass

    return _orchestration_progress, _workflow_settlement


def _run_native_tool_loop(ctx: ReactDriveContext) -> None:
    from runtime.sensing.gateway.tool_bridge import stream_agentic_fallback

    for kind, delta, final in stream_agentic_fallback(
        ctx.runtime._stack,
        ctx.intent,
        ctx.agent,
        model=ctx.model,
        steering_drain=lambda: ctx.runtime._drain_turn_steering(ctx.turn.id),
    ):
        evt = _agentic_stream_event_to_react_event(kind, delta, final)
        if evt is not None:
            _safe_put_react_event(ctx, evt)


def _run_standard_react_loop(
    ctx: ReactDriveContext,
    turn_session: Any,
    shared_request: Any,
    planning_mode: bool,
) -> Callable[[], None] | None:
    from runtime.core.cerebrum.react_loop import stream_react_loop
    from runtime.core.cerebrum.step_evaluator import build_runtime_step_evaluator

    resume_task_id = _resume_task_id_from_intent(ctx.intent)

    def _on_auto_parallel_batch(batch_id: str) -> None:
        async def _spawn() -> None:
            ctx.hooks.start_orchestrator_bridge(
                ctx.runtime, ctx.turn, ctx.log, ctx.emitter, batch_id
            )

        with contextlib.suppress(RuntimeError):
            asyncio.run_coroutine_threadsafe(_spawn(), ctx.loop)

    budget_kwargs: _ReactBudgetKwargs = {}
    if shared_request is not None:
        budget_kwargs = {
            "max_tokens_budget": shared_request.task.resources.token_target,
            "max_usd_budget": shared_request.task.resources.usd_target,
        }
    events: Iterator[dict[str, Any]] = stream_react_loop(
        ctx.runtime._stack,
        ctx.intent,
        ctx.agent,
        thread_id=ctx.turn.thread_id,
        max_iterations=ctx.runtime._max_iterations,
        resume_task_id=resume_task_id,
        approval_provider=ctx.provider,
        output_chunk_sink=lambda call_id, stream, chunk: _push_tool_output_chunk(
            ctx, call_id, stream, chunk
        ),
        step_evaluator=build_runtime_step_evaluator(),
        planning_mode=planning_mode,
        model=ctx.model,
        reasoning_effort=(
            (ctx.intent.user_context or {}).get("reasoning_effort")
            or default_reasoning_effort(ctx.model)
        ),
        steering_drain=lambda: ctx.runtime._drain_turn_steering(ctx.turn.id),
        on_auto_parallel_batch=_on_auto_parallel_batch,
        **budget_kwargs,
    )
    unsubscribe_lifecycle: Callable[[], None] | None = None
    for evt in events:
        if (
            isinstance(evt, dict)
            and evt.get("type") == "react_started"
            and unsubscribe_lifecycle is None
        ):
            react_task_id = str(evt.get("task_id") or "").strip()
            if react_task_id:
                with contextlib.suppress(Exception):
                    turn_session.metadata["task_id"] = react_task_id
                unsubscribe_lifecycle = ctx.hooks.start_subagent_lifecycle_bridge(
                    ctx.runtime,
                    ctx.turn,
                    ctx.log,
                    ctx.emitter,
                    ctx.loop,
                    react_task_id,
                )
        _safe_put_react_event(ctx, evt)
    return unsubscribe_lifecycle


def run_react_producer(ctx: ReactDriveContext) -> None:
    """Run the synchronous react/fallback stream on a worker thread."""
    from runtime.execution.suckers.delegation_skills import (
        orchestration_progress_scope,
        workflow_settlement_scope,
    )
    from runtime.execution.suckers.research_progress import (
        public_research_status,
        watch_office_cleanup,
    )
    from runtime.memory.journal.journal_context import journal_context
    from runtime.platform.process.session import session_scope
    from runtime.safety.approval.cancellation import scoped_cancellation

    (
        turn_session,
        shared_request,
        journal_agent_id,
        journal_tenant_id,
        journal_owner_actor_id,
    ) = _build_producer_session(ctx)
    orchestration_progress, workflow_settlement = _make_producer_callbacks(ctx)

    def report_progress(line: str) -> None:
        if not ctx.cancel_source.token.is_cancelled:
            _safe_put_react_event(
                ctx,
                {
                    "type": "commentary_delta",
                    "delta": line,
                    "progress_source": "runtime",
                    "public_status": True,
                    "start_new_segment": True,
                },
            )

    with (
        session_scope(turn_session),
        journal_context(
            conversation_id=ctx.turn.thread_id,
            agent_id=journal_agent_id,
            tenant_id=journal_tenant_id,
            owner_actor_id=journal_owner_actor_id,
        ),
        scoped_cancellation(ctx.cancel_source.token),
        watch_office_cleanup(ctx.office_busy),
        public_research_status(report_progress),
        orchestration_progress_scope(orchestration_progress),
        workflow_settlement_scope(workflow_settlement),
        react_stack_scope(ctx.runtime._stack),
    ):
        unsubscribe_lifecycle: Callable[[], None] | None = None
        try:
            planning_mode = bool((ctx.intent.user_context or {}).get("planning_mode", False))
            if ctx.hooks.should_use_native_tool_loop(
                ctx.runtime._stack,
                ctx.intent,
                planning_mode=planning_mode,
                model=ctx.model,
            ):
                _run_native_tool_loop(ctx)
            else:
                unsubscribe_lifecycle = _run_standard_react_loop(
                    ctx, turn_session, shared_request, planning_mode
                )
        except Exception as exc:
            ctx.producer_failure = exc
            with contextlib.suppress(Exception):
                _safe_put_react_event(
                    ctx,
                    {
                        "type": "react_error",
                        "kind": exc.__class__.__name__,
                        "message": _safe_stream_error_message(exc),
                    },
                )
        finally:
            if unsubscribe_lifecycle is not None:
                with contextlib.suppress(Exception):
                    unsubscribe_lifecycle()
            with contextlib.suppress(RuntimeError):
                ctx.loop.call_soon_threadsafe(ctx.producer_done.set)


async def interrupt_react_watcher(ctx: ReactDriveContext) -> None:
    """Poll the gateway interrupt registry and cancel the worker cancellation token."""
    try:
        while not ctx.cancel_source.is_cancelled:
            if ctx.emitter.is_turn_interrupted(ctx.turn.id):
                ctx.interrupt_requested.set()
                ctx.cancel_source.cancel(reason="user interrupted turn")
                return
            await asyncio.sleep(0.1)
    except asyncio.CancelledError:
        return


def compute_supervisor_heartbeat_interval(
    runtime: CerebrumRuntime, hooks: ReactDriveHooks
) -> float:
    supervisor = getattr(runtime, "_task_supervisor", None)
    if supervisor is None:
        return 0.0
    try:
        return hooks.lease_renewal_interval_s(float(supervisor.lease_ttl_seconds))
    except Exception:  # noqa: BLE001 — malformed supervisor; skip renewal
        return 0.0


def _supervisor_heartbeat_if_due(ctx: ReactDriveContext, now: float) -> None:
    if (
        ctx.supervisor is None
        or ctx.supervisor_heartbeat_interval <= 0.0
        or now - ctx.last_supervisor_heartbeat < ctx.supervisor_heartbeat_interval
    ):
        return
    task_id = ctx.turn.task_id or ""
    if not task_id:
        return
    ctx.last_supervisor_heartbeat = now
    try:
        ctx.supervisor.heartbeat(task_id)
    except Exception as exc:  # noqa: BLE001 — lease lost/revoked; abort turn
        _logger.warning(
            "react supervisor heartbeat failed for %s: %s — cancelling turn",
            task_id,
            exc,
        )
        if not ctx.cancel_source.is_cancelled:
            ctx.cancel_source.cancel(reason="task supervisor lease lost")


def _mark_user_interrupted_turn(ctx: ReactDriveContext) -> None:
    ctx.user_interrupt_terminal = True
    if not ctx.cancel_source.is_cancelled:
        ctx.cancel_source.cancel(reason="user interrupted turn")
    ctx.turn.status = TurnStatus.CANCELLED
    ctx.turn.outcome_reason = "user_cancelled"
    if not ctx.turn.interrupt_reason:
        with contextlib.suppress(Exception):
            reason = ctx.emitter.get_interrupt_reason(ctx.turn.id)
            if reason:
                ctx.turn.interrupt_reason = reason


async def _wait_next_react_event(
    ctx: ReactDriveContext,
    producer_done_waiter: asyncio.Task[bool],
    interrupt_waiter: asyncio.Task[bool],
    loop_started: float,
) -> tuple[str, _QueuedReactEvent | dict[str, Any] | None]:
    queue_getter = asyncio.create_task(ctx.queue.get())
    ctx.queue_getter = queue_getter
    ready, _pending = await asyncio.wait(
        {queue_getter, producer_done_waiter, interrupt_waiter},
        timeout=ctx.hooks.single_agent_heartbeat_interval_s,
        return_when=asyncio.FIRST_COMPLETED,
    )
    if interrupt_waiter in ready:
        queue_getter.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await queue_getter
        _mark_user_interrupted_turn(ctx)
        return "break", None
    if queue_getter in ready:
        return "event", queue_getter.result()
    if producer_done_waiter in ready:
        if ctx.queue.empty():
            queue_getter.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await queue_getter
            return "break", None
        return "event", await queue_getter
    queue_getter.cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await queue_getter
    if not (ctx.cancel_source.is_cancelled or ctx.emitter.is_turn_interrupted(ctx.turn.id)):
        await ctx.runtime._publish_discovered_steering(ctx.turn, ctx.emitter)
        await ctx.hooks.emit_turn_heartbeat(ctx.emitter, ctx.turn, loop_started)
    return "continue", None


async def _process_queued_react_event(
    ctx: ReactDriveContext,
    state: Any,
    queued: _QueuedReactEvent | dict[str, Any],
) -> bool:
    if isinstance(queued, _QueuedReactEvent):
        evt = queued.event
        apply_receipt: Future[None] | None = queued.applied
    else:
        evt = queued
        apply_receipt = None
    await ctx.runtime._publish_discovered_steering(ctx.turn, ctx.emitter)
    event_kind = str(evt.get("type") or "")
    if ctx.emitter.is_turn_interrupted(ctx.turn.id):
        _settle_apply_receipt(
            apply_receipt,
            error=_ToolStartAuditError("tool_start was skipped because the turn was interrupted"),
        )
        _mark_user_interrupted_turn(ctx)
        return True
    try:
        await ctx.hooks.apply_react_event(ctx.runtime, ctx.turn, ctx.log, ctx.emitter, state, evt)
    except asyncio.CancelledError:
        _settle_apply_receipt(
            apply_receipt,
            error=_ToolStartAuditError("tool_start apply was cancelled before the audit boundary"),
        )
        raise
    except Exception as exc:  # noqa: BLE001
        _settle_apply_receipt(apply_receipt, error=exc)
        if event_kind in _CRITICAL_STRUCTURAL_EVENT_TYPES:
            ctx.cancel_source.cancel(reason=f"critical {event_kind} reducer apply failed")
            if ctx.structural_apply_failure is None:
                ctx.structural_apply_failure = {
                    "code": "react_structural_event_apply_failed",
                    "message": _safe_stream_error_message(exc),
                    "event_type": event_kind,
                    "exception_type": exc.__class__.__name__,
                }
            ctx.turn.status = TurnStatus.FAILED
            ctx.turn.outcome_reason = "react_structural_event_apply_failed"
            ctx.turn.error = dict(ctx.structural_apply_failure)
        _logger.warning(
            "react event apply failed (kind=%s): %s",
            evt.get("type") if isinstance(evt, dict) else "?",
            exc,
            exc_info=True,
        )
    else:
        if event_kind in _TERMINAL_REACT_EVENT_TYPES:
            ctx.saw_terminal_event = True
        if apply_receipt is not None and (
            ctx.cancel_source.is_cancelled or ctx.emitter.is_turn_interrupted(ctx.turn.id)
        ):
            _settle_apply_receipt(
                apply_receipt,
                error=_ToolStartAuditError(
                    "tool_start was durably recorded but execution was cancelled"
                ),
            )
        else:
            _settle_apply_receipt(apply_receipt)
    return False


async def _teardown_react_consumer(
    ctx: ReactDriveContext,
    producer_done_waiter: asyncio.Task[bool],
    interrupt_waiter: asyncio.Task[bool],
    watcher: asyncio.Task[None],
    worker: asyncio.Task[None],
) -> None:
    ctx.cancel_source.cancel(reason="consumer teardown")
    ctx.consumer_closed.set()
    if ctx.queue_getter is not None and not ctx.queue_getter.done():
        ctx.queue_getter.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await ctx.queue_getter
    for waiter in (producer_done_waiter, interrupt_waiter):
        if not waiter.done():
            waiter.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await waiter
    with ctx.pending_apply_receipts_lock:
        teardown_receipts = tuple(ctx.pending_apply_receipts)
    for receipt in teardown_receipts:
        _settle_apply_receipt(
            receipt,
            error=_ToolStartAuditError("tool_start skipped during consumer teardown"),
        )
    while True:
        try:
            abandoned = ctx.queue.get_nowait()
        except asyncio.QueueEmpty:
            break
        if isinstance(abandoned, _QueuedReactEvent):
            _settle_apply_receipt(
                abandoned.applied,
                error=_ToolStartAuditError("tool_start skipped during consumer teardown"),
            )
    watcher.cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await watcher
    if ctx.user_interrupt_terminal and not worker.done():
        drain_timeout = ctx.hooks.interrupt_producer_drain_timeout_s
        if ctx.office_busy.is_set():
            # Cancellation and the no-more-side-effects barrier are already
            # active. Give COM Quit and staged-file cleanup time to finish
            # and the checkpoint time to be saved before the next turn.
            # Never wait unboundedly on a blocked desktop application.
            drain_timeout = max(drain_timeout, 3.0)
        try:
            await asyncio.wait_for(asyncio.shield(worker), timeout=drain_timeout)
        except TimeoutError:
            _logger.warning(
                "react producer did not drain within %.2fs after interrupt; detaching it",
                drain_timeout,
            )

            def _consume_detached_worker_result(task: asyncio.Task[Any]) -> None:
                with contextlib.suppress(asyncio.CancelledError, Exception):
                    task.result()

            worker.add_done_callback(_consume_detached_worker_result)
        except Exception:  # noqa: BLE001 - producer records its own failure
            pass
    else:
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await worker
    await ctx.hooks.cleanup_turn_bridge_tasks(ctx.runtime, ctx.turn.id)


async def consume_react_events(
    ctx: ReactDriveContext,
    state: Any,
    worker: asyncio.Task[None],
    watcher: asyncio.Task[None],
) -> None:
    """Drain queued producer events and always run consumer teardown."""
    producer_done_waiter = asyncio.create_task(ctx.producer_done.wait())
    interrupt_waiter = asyncio.create_task(ctx.interrupt_requested.wait())
    try:
        loop_started = time.monotonic()
        while True:
            _supervisor_heartbeat_if_due(ctx, time.monotonic())
            if ctx.producer_done.is_set() and ctx.queue.empty():
                break
            action, queued = await _wait_next_react_event(
                ctx, producer_done_waiter, interrupt_waiter, loop_started
            )
            if action == "break":
                break
            if action == "continue" or queued is None:
                continue
            if await _process_queued_react_event(ctx, state, queued):
                break
    finally:
        await _teardown_react_consumer(ctx, producer_done_waiter, interrupt_waiter, watcher, worker)


async def finalize_react_turn(ctx: ReactDriveContext, state: Any) -> None:
    """Reconcile terminal turn status, missing-answer guard, prose flush, and workbench."""
    if ctx.structural_apply_failure is not None:
        ctx.turn.status = TurnStatus.FAILED
        ctx.turn.outcome_reason = "react_structural_event_apply_failed"
        ctx.turn.error = dict(ctx.structural_apply_failure)
    if ctx.producer_failure is not None and ctx.turn.status == TurnStatus.IN_PROGRESS:
        structural_delivery_failure = isinstance(
            ctx.producer_failure,
            _ReactStructuralDeliveryError,
        )
        failure_code = (
            "react_structural_event_delivery_failed"
            if structural_delivery_failure
            else "react_producer_failed"
        )
        ctx.turn.status = TurnStatus.FAILED
        ctx.turn.outcome_reason = failure_code
        ctx.turn.error = {
            "code": failure_code,
            "message": _safe_stream_error_message(ctx.producer_failure),
            "exception_type": ctx.producer_failure.__class__.__name__,
        }
    if not ctx.saw_terminal_event and ctx.turn.status == TurnStatus.IN_PROGRESS:
        answer_text = (
            str(state.agent_message.text or "").strip() if state.agent_message is not None else ""
        )
        if answer_text:
            await ctx.hooks.apply_react_event(
                ctx.runtime,
                ctx.turn,
                ctx.log,
                ctx.emitter,
                state,
                {"type": "react_completed", "recovered_from_text": True},
            )
        else:
            await ctx.hooks.apply_react_event(
                ctx.runtime,
                ctx.turn,
                ctx.log,
                ctx.emitter,
                state,
                {
                    "type": "react_error",
                    "kind": "missing_terminal_answer",
                    "message": (
                        "模型执行已结束，但没有生成可确认的最终答案。阶段进度已保留；"
                        "请点击继续重新收敛，或切换模型后重试。"
                    ),
                },
            )
    with contextlib.suppress(Exception):
        await state.flush(
            ctx.turn,
            ctx.log,
            ctx.emitter,
            status=state.prose_status_for_turn(ctx.turn.status),
        )
    with contextlib.suppress(Exception):
        await state.finalize_workbench(
            ctx.turn,
            ctx.log,
            ctx.emitter,
            terminal_status=(
                TurnStatus.COMPLETED
                if ctx.turn.status == TurnStatus.IN_PROGRESS
                else ctx.turn.status
            ),
        )
