"""Split out of :mod:`_realtime_react_stream_drive` so that module stays under the 1000-line
god-file ratchet. Everything here is re-exported by the original module, so
import sites do not move.
"""

from __future__ import annotations

import asyncio
import contextlib
import threading
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from runtime.protocol import Turn
    from runtime.sensing.gateway.realtime_cerebrum import CerebrumRuntime

from runtime.memory.threads.event_log import EventLog
from runtime.platform.models import ParsedIntent
from runtime.safety.approval.approval_gate import ApprovalProvider
from runtime.sensing.gateway._realtime_agent_stream_apply import (
    _apply_react_event as _apply_react_event,
)
from runtime.sensing.gateway._realtime_agent_stream_apply import (
    _start_orchestrator_bridge as _start_orchestrator_bridge,
)
from runtime.sensing.gateway._realtime_agent_stream_drive_phases import (
    _FAST_STREAMING_DELTA_TYPES as _FAST_STREAMING_DELTA_TYPES,
)
from runtime.sensing.gateway._realtime_agent_stream_drive_phases import (
    ReactDriveContext,
    ReactDriveHooks,
    compute_supervisor_heartbeat_interval,
    consume_react_events,
    finalize_react_turn,
    interrupt_react_watcher,
    run_react_producer,
)
from runtime.sensing.gateway._realtime_agent_stream_drive_phases import (
    _ReactBudgetKwargs as _ReactBudgetKwargs,
)
from runtime.sensing.gateway._realtime_agent_stream_helpers import (
    _CRITICAL_STRUCTURAL_EVENT_TYPES as _CRITICAL_STRUCTURAL_EVENT_TYPES,
)
from runtime.sensing.gateway._realtime_agent_stream_helpers import (
    _REACT_QUEUE_PUT_TIMEOUT_S as _REACT_QUEUE_PUT_TIMEOUT_S,
)
from runtime.sensing.gateway._realtime_agent_stream_helpers import (
    _SINGLE_AGENT_HEARTBEAT_INTERVAL_S as _SINGLE_AGENT_HEARTBEAT_INTERVAL_S,
)
from runtime.sensing.gateway._realtime_agent_stream_helpers import (
    _TERMINAL_REACT_EVENT_TYPES as _TERMINAL_REACT_EVENT_TYPES,
)
from runtime.sensing.gateway._realtime_agent_stream_helpers import (
    _agentic_stream_event_to_react_event as _agentic_stream_event_to_react_event,
)
from runtime.sensing.gateway._realtime_agent_stream_helpers import (
    _apply_react_session_metadata as _apply_react_session_metadata,
)
from runtime.sensing.gateway._realtime_agent_stream_helpers import (
    _emit_turn_heartbeat as _emit_turn_heartbeat,
)
from runtime.sensing.gateway._realtime_agent_stream_helpers import (
    _is_coalescable_delta as _is_coalescable_delta,
)
from runtime.sensing.gateway._realtime_agent_stream_helpers import (
    _lease_renewal_interval_s as _lease_renewal_interval_s,
)
from runtime.sensing.gateway._realtime_agent_stream_helpers import (
    _logger as _logger,
)
from runtime.sensing.gateway._realtime_agent_stream_helpers import (
    _QueuedReactEvent as _QueuedReactEvent,
)
from runtime.sensing.gateway._realtime_agent_stream_helpers import (
    _ReactStructuralDeliveryError as _ReactStructuralDeliveryError,
)
from runtime.sensing.gateway._realtime_agent_stream_helpers import (
    _safe_stream_error_message as _safe_stream_error_message,
)
from runtime.sensing.gateway._realtime_agent_stream_helpers import (
    _should_use_native_tool_loop as _should_use_native_tool_loop,
)
from runtime.sensing.gateway._realtime_agent_stream_helpers import (
    _ToolStartAuditError as _ToolStartAuditError,
)
from runtime.sensing.gateway.realtime_agent_stream_drive_verify import (  # noqa: F401  re-export: import sites stay stable
    _SUBAGENT_PROGRESS_EMIT_CHARS as _SUBAGENT_PROGRESS_EMIT_CHARS,
)
from runtime.sensing.gateway.realtime_agent_stream_drive_verify import (
    _SUBAGENT_PROGRESS_EMIT_INTERVAL_S as _SUBAGENT_PROGRESS_EMIT_INTERVAL_S,
)
from runtime.sensing.gateway.realtime_agent_stream_drive_verify import (
    _SUBAGENT_PROGRESS_PREVIEW_CHARS as _SUBAGENT_PROGRESS_PREVIEW_CHARS,
)
from runtime.sensing.gateway.realtime_agent_stream_drive_verify import (
    _start_subagent_lifecycle_bridge as _start_subagent_lifecycle_bridge,
)
from runtime.sensing.gateway.realtime_gateway import EventEmitter
from runtime.sensing.gateway.realtime_turn_input import (
    _resume_task_id_from_intent as _resume_task_id_from_intent,
)

_INTERRUPT_PRODUCER_DRAIN_TIMEOUT_S = 0.75


def _try_enqueue_fast_delta(
    loop: asyncio.AbstractEventLoop,
    queue: asyncio.Queue[Any],
    event: dict[str, Any],
) -> bool:
    """Enqueue prose deltas via ``call_soon_threadsafe`` when the queue has headroom."""
    if loop.is_closed() or queue.qsize() >= max(1, queue.maxsize // 2):
        return False
    try:
        loop.call_soon_threadsafe(queue.put_nowait, event)
    except (RuntimeError, asyncio.QueueFull):
        return False
    return True


async def _cleanup_turn_bridge_tasks(runtime: CerebrumRuntime, turn_id: Any) -> None:
    tasks_by_turn: dict[str, set[asyncio.Task]] = getattr(
        runtime, "_orchestrator_bridge_tasks_by_turn", {}
    )
    bridge_tasks = tasks_by_turn.pop(str(turn_id), set())
    for task in list(bridge_tasks):
        task.cancel()
    if bridge_tasks:
        with contextlib.suppress(asyncio.CancelledError):
            await asyncio.gather(*bridge_tasks, return_exceptions=True)


def _build_react_drive_hooks() -> ReactDriveHooks:
    return ReactDriveHooks(
        apply_react_event=_apply_react_event,
        should_use_native_tool_loop=_should_use_native_tool_loop,
        lease_renewal_interval_s=_lease_renewal_interval_s,
        start_orchestrator_bridge=_start_orchestrator_bridge,
        start_subagent_lifecycle_bridge=_start_subagent_lifecycle_bridge,
        emit_turn_heartbeat=_emit_turn_heartbeat,
        try_enqueue_fast_delta=_try_enqueue_fast_delta,
        cleanup_turn_bridge_tasks=_cleanup_turn_bridge_tasks,
        single_agent_heartbeat_interval_s=_SINGLE_AGENT_HEARTBEAT_INTERVAL_S,
        react_queue_put_timeout_s=_REACT_QUEUE_PUT_TIMEOUT_S,
        interrupt_producer_drain_timeout_s=_INTERRUPT_PRODUCER_DRAIN_TIMEOUT_S,
    )


async def _drive_react(
    runtime: CerebrumRuntime,
    turn: Turn,
    log: EventLog,
    emitter: EventEmitter,
    intent: ParsedIntent,
    provider: ApprovalProvider,
    agent: Any,
    *,
    model: str | None = None,
) -> None:
    """Pump the react_loop iterator, mapping each event to ``item/*``.

    The loop runs on a worker thread (``asyncio.to_thread``) so
    synchronous LLM calls inside ``stream_react_loop`` don't block
    the event loop. Each yielded event is delivered back to the
    coroutine via a queue.
    """
    from runtime.safety.approval.cancellation import CancellationSource

    hooks = _build_react_drive_hooks()
    ctx = ReactDriveContext(
        runtime=runtime,
        turn=turn,
        log=log,
        emitter=emitter,
        intent=intent,
        provider=provider,
        agent=agent,
        model=model,
        queue=asyncio.Queue(maxsize=256),
        loop=asyncio.get_running_loop(),
        producer_done=asyncio.Event(),
        interrupt_requested=asyncio.Event(),
        consumer_closed=threading.Event(),
        cancel_source=CancellationSource(),
        hooks=hooks,
        supervisor=getattr(runtime, "_task_supervisor", None),
        supervisor_heartbeat_interval=compute_supervisor_heartbeat_interval(runtime, hooks),
    )
    worker = asyncio.create_task(asyncio.to_thread(run_react_producer, ctx))
    state = runtime._make_bridge_state(turn.thread_id, turn.id, agent=agent)
    watcher = asyncio.create_task(interrupt_react_watcher(ctx))

    await consume_react_events(ctx, state, worker, watcher)
    await finalize_react_turn(ctx, state)
