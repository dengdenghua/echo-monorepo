"""Multi-agent team-topology stream driver — topology resolution + bridge.

Extracted from ``realtime_team_stream.py`` to keep the swarm router lean.
This module owns the producer-thread → asyncio-queue bridge that streams
``TeamRunner`` live events onto ``item/*`` notifications, plus the topology
resolution + fallback-to-react logic.

Public API (re-exported by ``realtime_team_stream``):

* ``_drive_team_topology`` — run a turn through a multi-agent ``TeamTopology``.
"""

from __future__ import annotations

import asyncio
import logging
from typing import TYPE_CHECKING, Any

from runtime.memory.threads.event_log import EventLog
from runtime.platform.models import ParsedIntent
from runtime.protocol import Turn
from runtime.sensing.gateway._team_stream_topology_phases import (
    TopologyBridgeContext,
    consume_topology_events,
    emit_topology_marker,
    finalize_topology_turn,
    interrupt_topology_watcher,
    resolve_topology_or_fallback,
    run_topology_producer,
    teardown_topology_bridge,
)
from runtime.sensing.gateway.realtime_approval import GatewayApprovalProvider
from runtime.sensing.gateway.realtime_gateway import EventEmitter

if TYPE_CHECKING:
    from runtime.safety.organization.team_runner import TeamRunResult
    from runtime.sensing.gateway.realtime_cerebrum import CerebrumRuntime

_logger = logging.getLogger(__name__)


def _adaptive_orchestration_start_marker(context: dict[str, Any]) -> str | None:
    """Render a compact, factual receipt for a server-granted team capability."""

    if context.get("adaptive_team_orchestration") is not True:
        return None
    roster = context.get("agent_roster")
    if not isinstance(roster, list):
        return None
    seen: set[str] = set()
    for item in roster:
        if isinstance(item, str):
            raw = item
        elif isinstance(item, dict):
            raw = str(item.get("agent_id") or item.get("id") or item.get("name") or "")
        else:
            raw = ""
        if raw.strip():
            seen.add(raw.strip())
    if len(seen) < 2:
        return None
    return f"🧭 动态编排已启用 · {len(seen)} 位成员就绪 · 将按实际结果调整分工、顺序与复核"


async def _drive_team_topology(
    runtime: CerebrumRuntime,
    turn: Turn,
    log: EventLog,
    emitter: EventEmitter,
    intent: ParsedIntent,
    *,
    text: str,
    topology_id: str,
) -> None:
    """Run the turn through a multi-agent ``TeamTopology``.

    The topology id resolves through the organization registry by
    fingerprint *or* by name. On miss we fall back to single-agent
    ReAct so a stale ``topology_id`` never aborts the turn.

    Each role's output emits as a separate ``AgentMessageItem`` so
    the client sees the team's reasoning trace; the team's final
    output becomes the trailing AgentMessageItem and the run gets
    recorded into ``data/topology_performance.jsonl`` for the
    evolver to score next tick.
    """
    topology = await resolve_topology_or_fallback(
        runtime,
        turn,
        log,
        emitter,
        intent,
        text=text,
        topology_id=topology_id,
        approval_provider_cls=GatewayApprovalProvider,
    )
    if topology is None:
        return

    from runtime.execution.subagents.execution_context import parent_execution_task
    from runtime.platform.process.session import current_session
    from runtime.safety.approval.cancellation import CancellationSource

    parent_session = current_session()
    ctx = TopologyBridgeContext(
        runtime=runtime,
        turn=turn,
        log=log,
        emitter=emitter,
        intent=intent,
        text=text,
        topology=topology,
        runner_timeout=int(runtime._max_iterations * 30),
        queue=asyncio.Queue(maxsize=128),
        loop=asyncio.get_running_loop(),
        cancel_source=CancellationSource(),
        parent_session=parent_session,
        parent_task=parent_execution_task(parent_session),
        state=runtime._make_bridge_state(turn.thread_id),
        thread_id=turn.thread_id,
    )
    worker = asyncio.create_task(asyncio.to_thread(run_topology_producer, ctx))
    watcher = asyncio.create_task(interrupt_topology_watcher(ctx))

    adaptive_marker = _adaptive_orchestration_start_marker(
        dict(getattr(intent, "user_context", None) or {})
    )
    if adaptive_marker:
        await emit_topology_marker(
            ctx,
            adaptive_marker,
            icon="🧭",
            agent_display_name="群主",
        )

    run_result: TeamRunResult | None = None
    try:
        await consume_topology_events(ctx)
    finally:
        run_result = await teardown_topology_bridge(ctx, worker, watcher)
    if run_result is not None:
        await finalize_topology_turn(ctx, run_result)
