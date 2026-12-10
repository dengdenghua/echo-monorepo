"""Phase helpers for ``_team_stream_topology._drive_team_topology``."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any

from runtime.memory.threads.event_log import EventLog
from runtime.platform.models import ParsedIntent
from runtime.protocol import (
    AgentMessageItem,
    ErrorItem,
    ItemStatus,
    ServerMethod,
    SubagentItem,
    Turn,
    TurnStatus,
)
from runtime.sensing.gateway.realtime_gateway import EventEmitter

if TYPE_CHECKING:
    from runtime.safety.organization import TeamTopology
    from runtime.safety.organization.team_runner import TeamRunResult
    from runtime.sensing.gateway.realtime_cerebrum import CerebrumRuntime

_logger = logging.getLogger("runtime.sensing.gateway._team_stream_topology")


@dataclass
class TopologyBridgeContext:
    """Mutable state shared across producer/consumer phases of a topology turn."""

    runtime: CerebrumRuntime
    turn: Turn
    log: EventLog
    emitter: EventEmitter
    intent: ParsedIntent
    text: str
    topology: TeamTopology
    runner_timeout: int
    queue: asyncio.Queue[dict[str, Any] | None]
    loop: asyncio.AbstractEventLoop
    cancel_source: Any
    parent_session: Any
    parent_task: Any
    state: Any
    thread_id: str
    user_cancelled: bool = False
    streamed_chars: dict[str, int] = field(default_factory=dict)
    active_role_key: str = ""
    subagent_items: dict[str, SubagentItem] = field(default_factory=dict)
    subagent_seq: int = 0


async def _fallback_to_react(
    runtime: CerebrumRuntime,
    turn: Turn,
    log: EventLog,
    emitter: EventEmitter,
    intent: ParsedIntent,
    text: str,
    *,
    approval_provider_cls: Any,
) -> None:
    loop = asyncio.get_running_loop()
    gateway_provider = approval_provider_cls(
        emitter,
        loop,
        thread_id=intent.user_context.get("thread_id", turn.thread_id),
        turn_id=turn.id,
        trace_store=runtime._trace_store,
    )
    provider = runtime._wrap_with_policy(gateway_provider)
    from runtime.protocol.items import TurnParams  # local

    agent = None
    try:
        agent = runtime._resolve_agent(
            TurnParams(threadId=turn.thread_id, input=[]),  # type: ignore[call-arg]
        )
    except Exception:  # noqa: BLE001
        _logger.debug("agent resolution failed, using default", exc_info=True)
        agent = None
    engine = getattr(getattr(turn, "execution", None), "engine", "echo")
    from runtime.sensing.gateway._realtime_team_stream_mesh import _drive_bound_chat

    await _drive_bound_chat(runtime, turn, log, emitter, intent, agent, provider, engine, text)


async def resolve_topology_or_fallback(
    runtime: CerebrumRuntime,
    turn: Turn,
    log: EventLog,
    emitter: EventEmitter,
    intent: ParsedIntent,
    *,
    text: str,
    topology_id: str,
    approval_provider_cls: Any,
) -> TeamTopology | None:
    """Resolve ``topology_id`` and enforce policy, or route to fallback driver."""
    from runtime.safety.evolution.governance_audit import append_governance_audit_event
    from runtime.safety.evolution.subagent_policy import evaluate_agent_policy
    from runtime.safety.organization.forge import load_registry

    thread_id = turn.thread_id
    registry = load_registry()
    topology = registry.get(topology_id)
    if topology is None:
        # Allow name lookup as a convenience (UI users refer to topologies by name).
        for candidate in registry.values():
            if candidate.name == topology_id:
                topology = candidate
                break
    if topology is None:
        raw_roster = (intent.user_context or {}).get("agent_roster")
        valid_roster = [
            item
            for item in (raw_roster if isinstance(raw_roster, list) else [])
            if isinstance(item, dict) and item.get("agent_id")
        ]
        if len(valid_roster) >= 2 or bool((intent.user_context or {}).get("cowork_is_multi")):
            _logger.info(
                "topology_id %r not in registry · routing to multi-agent group fanout",
                topology_id,
            )
            from runtime.sensing.gateway._team_stream_group_fanout import _drive_group_fanout

            await _drive_group_fanout(runtime, turn, log, emitter, intent, text=text)
            return None
        _logger.warning("topology_id %r not in registry · falling back to react", topology_id)
        await _fallback_to_react(
            runtime,
            turn,
            log,
            emitter,
            intent,
            text,
            approval_provider_cls=approval_provider_cls,
        )
        return None
    policy_report = evaluate_agent_policy(
        {str(role): spec.agent_id for role, spec in topology.agents.items()}
    )
    if policy_report.get("blocked"):
        _logger.warning(
            "topology_id %r is blocked by operator subagent policy · falling back to react",
            topology_id,
        )
        with contextlib.suppress(Exception):
            append_governance_audit_event(
                event_type="topology_policy_block",
                target="topology_policy",
                status="blocked",
                agent_id=str(intent.user_context.get("agent_id") or ""),
                artifact={
                    "topology_id": topology_id,
                    "topology_name": topology.name,
                    "topology_fingerprint": topology.fingerprint,
                    "subagent_policy": policy_report,
                },
                decision_context={
                    "thread_id": thread_id,
                    "turn_id": turn.id,
                    "source": "realtime_team_topology",
                },
            )
        await _fallback_to_react(
            runtime,
            turn,
            log,
            emitter,
            intent,
            text,
            approval_provider_cls=approval_provider_cls,
        )
        return None
    return topology


def _push_topology_event(
    queue: asyncio.Queue[dict[str, Any] | None],
    loop: asyncio.AbstractEventLoop,
    event: dict[str, Any],
) -> None:
    try:
        asyncio.run_coroutine_threadsafe(queue.put(event), loop).result(timeout=10.0)
    except (RuntimeError, TimeoutError):
        _logger.debug("team_runner emitter push failed/timed out")


def _build_topology_producer_boundary(
    ctx: TopologyBridgeContext,
) -> tuple[Any, Any, dict[str, Any]]:
    from runtime.execution.artifact_contracts import HandoffRecorder
    from runtime.execution.host_boundary import (
        create_host_execution_boundary,
        inherit_host_execution_session,
    )
    from runtime.execution.request import ExecutionRequest
    from runtime.execution.tool_engine.session_metadata import project_tool_session_metadata

    session_metadata = dict(ctx.intent.user_context or {})
    params = getattr(ctx.turn, "params", None)
    actor = str(getattr(params, "owner_actor_id", None) or "").strip() or None
    tenant = str(getattr(params, "tenant_id", None) or "").strip() or None
    if bool(actor) != bool(tenant):
        raise ValueError("authenticated team execution principal is incomplete")

    if ctx.parent_session is not None and ctx.parent_task is not None:
        turn_session = inherit_host_execution_session(
            ctx.parent_session,
            thread_id=ctx.thread_id,
            actor_id=actor,
            tenant_id=tenant,
            metadata={
                "source": "realtime_team_topology",
                "team_id": ctx.topology.name,
            },
        )
        return turn_session, ExecutionRequest(ctx.parent_task, ctx.text), session_metadata

    trusted_metadata = project_tool_session_metadata(
        {key: value for key, value in session_metadata.items() if key != "metadata"}
    )
    trusted_metadata.update(
        {
            "source": "realtime_team_topology",
            "team_id": ctx.topology.name,
        }
    )
    trusted_metadata.setdefault("mode", "team")
    if ctx.turn.execution_workspace_path:
        workspace = Path(ctx.turn.execution_workspace_path).resolve(strict=False)
        trusted_metadata["workspace_path"] = str(workspace)
        trusted_metadata["_host_workspace_read_root"] = workspace
    workspaces = getattr(ctx.runtime, "_workspaces", None)
    if workspaces is not None:
        trusted_metadata["_artifact_output_root"] = str(workspaces.layout(ctx.thread_id).final)

    def read_handoffs() -> tuple[dict[str, Any], ...]:
        return tuple(
            dict(event.payload)
            for event in ctx.log.iter_events()
            if event.event == "execution_handoff" and event.thread_id == ctx.thread_id
        )

    def write_handoff(receipt: dict[str, Any]) -> None:
        ctx.log.execution_handoff(ctx.thread_id, ctx.turn.id, receipt)

    boundary = create_host_execution_boundary(
        task_id=ctx.turn.id,
        thread_id=ctx.thread_id,
        goal=ctx.text,
        timeout_s=float(ctx.runner_timeout),
        actor_id=actor,
        tenant_id=tenant,
        metadata=trusted_metadata,
        handoff_recorder=HandoffRecorder(write_handoff, read_handoffs),
    )
    return boundary.session, boundary.request, session_metadata


def run_topology_producer(ctx: TopologyBridgeContext) -> TeamRunResult:
    """Execute ``TeamRunner.run`` on the worker thread and emit progress onto ``ctx.queue``."""
    from runtime.execution.request import execution_request_scope
    from runtime.memory.journal.journal_context import journal_context
    from runtime.platform.process.session import session_scope
    from runtime.safety.approval.cancellation import scoped_cancellation
    from runtime.safety.organization.team_runner import TeamRunner, TeamRunResult

    turn_session, host_request, session_metadata = _build_topology_producer_boundary(ctx)
    with (
        execution_request_scope(host_request),
        session_scope(turn_session),
        journal_context(conversation_id=ctx.thread_id),
        scoped_cancellation(ctx.cancel_source.token),
    ):
        try:
            runner = TeamRunner(
                timeout_seconds=ctx.runner_timeout,
                event_emitter=lambda event: _push_topology_event(ctx.queue, ctx.loop, event),
            )
            return runner.run(
                ctx.topology,
                ctx.text,
                context={
                    **session_metadata,
                    "thread_id": ctx.thread_id,
                    "turn_id": ctx.turn.id,
                },
            )
        except Exception as exc:  # noqa: BLE001 - surface as event
            with contextlib.suppress(RuntimeError, TimeoutError):
                asyncio.run_coroutine_threadsafe(
                    ctx.queue.put(
                        {
                            "type": "team_runner_error",
                            "kind": exc.__class__.__name__,
                            "message": str(exc),
                        }
                    ),
                    ctx.loop,
                ).result(timeout=5.0)
            return TeamRunResult(
                topology_name=ctx.topology.name,
                topology_fingerprint=ctx.topology.fingerprint,
                task_bucket=ctx.topology.task_bucket,
                success=False,
                final_output="",
                error=f"{type(exc).__name__}: {exc}",
            )
        finally:
            with contextlib.suppress(RuntimeError, TimeoutError):
                asyncio.run_coroutine_threadsafe(ctx.queue.put(None), ctx.loop).result(timeout=5.0)


async def interrupt_topology_watcher(ctx: TopologyBridgeContext) -> None:
    """Trip cancellation when the gateway records a ``turn/interrupt``."""
    try:
        while not ctx.cancel_source.is_cancelled:
            if ctx.emitter.is_turn_interrupted(ctx.turn.id):
                ctx.user_cancelled = True
                ctx.cancel_source.cancel(reason="user interrupted turn")
                return
            await asyncio.sleep(0.1)
    except asyncio.CancelledError:
        return


async def _safe_notify(emitter: EventEmitter, method: Any, params: dict[str, Any]) -> None:
    try:
        await emitter.notify(method, params)
    except Exception as exc:  # noqa: BLE001
        _logger.debug("emitter.notify failed: %s", exc, exc_info=True)


async def _safe_emit_started(turn: Turn, log: EventLog, emitter: EventEmitter, item: Any) -> None:
    log.item_started(turn.thread_id, turn.id, item)
    await _safe_notify(
        emitter,
        ServerMethod.ITEM_STARTED,
        {
            "threadId": turn.thread_id,
            "turnId": turn.id,
            "item": item.model_dump(by_alias=True, mode="json"),
        },
    )


async def _safe_emit_completed(turn: Turn, log: EventLog, emitter: EventEmitter, item: Any) -> None:
    log.item_completed(turn.thread_id, turn.id, item)
    await _safe_notify(
        emitter,
        ServerMethod.ITEM_COMPLETED,
        {
            "threadId": turn.thread_id,
            "turnId": turn.id,
            "item": item.model_dump(by_alias=True, mode="json"),
        },
    )


async def emit_topology_marker(
    ctx: TopologyBridgeContext,
    text: str,
    *,
    icon: str = "💬",
    agent_display_name: str = "主持人",
) -> None:
    """Emit a one-shot phase-marker bubble so cluster optimizations stay visible."""
    await ctx.state.flush(ctx.turn, ctx.log, ctx.emitter)
    item = AgentMessageItem(
        text=text,
        status=ItemStatus.COMPLETED,
        agent_display_name=agent_display_name,
        agent_icon=icon,
    )
    ctx.turn.items.append(item)
    await _safe_emit_started(ctx.turn, ctx.log, ctx.emitter, item)
    await _safe_emit_completed(ctx.turn, ctx.log, ctx.emitter, item)


def _coerce_str_list(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    return [str(item) for item in value if item is not None]


def _subagent_key(evt: dict[str, Any]) -> str:
    raw = str(evt.get("agent_id") or evt.get("role") or "subagent") or "subagent"
    replica = evt.get("replica_index")
    return f"{raw}#{replica}" if replica is not None else raw


async def _emit_subagent_lifecycle(ctx: TopologyBridgeContext, evt: dict[str, Any]) -> None:
    ekind = str(evt.get("type") or "")
    agent_key = _subagent_key(evt)
    role = str(evt.get("role") or "") or None
    codename = str(evt.get("codename") or "") or None
    avatar = str(evt.get("avatar") or "") or None
    status = str(evt.get("status") or "") or None
    existing = ctx.subagent_items.get(agent_key)
    if existing is None:
        ctx.subagent_seq += 1
        safe_agent = re.sub(r"[^A-Za-z0-9_.:-]+", "_", agent_key).strip("_")
        item_id = f"sub_{safe_agent or 'agent'}_{ctx.subagent_seq}"[:80]
        existing = SubagentItem(
            id=item_id,
            subagent_id=agent_key,
            role=role,
            name=codename,
            codename=codename,
            avatar=avatar,
            status=ItemStatus.IN_PROGRESS,
        )
        ctx.subagent_items[agent_key] = existing
        ctx.turn.items.append(existing)
        await _safe_emit_started(ctx.turn, ctx.log, ctx.emitter, existing)
    elif ekind == "subagent_spawned":
        existing = existing.model_copy(
            update={
                "role": role or existing.role,
                "name": codename or existing.name,
                "codename": codename or existing.codename,
                "avatar": avatar or existing.avatar,
            }
        )
        ctx.subagent_items[agent_key] = existing
        ctx.turn.items = [existing if item.id == existing.id else item for item in ctx.turn.items]
        await _safe_emit_started(ctx.turn, ctx.log, ctx.emitter, existing)
    if ekind != "subagent_finished":
        return

    ok = bool(evt.get("ok", True)) and not evt.get("error")
    iteration_count: int | None
    try:
        iteration_count = int(evt.get("iteration_count") or 0)
    except (TypeError, ValueError):
        iteration_count = existing.iteration_count
    completed = existing.model_copy(
        update={
            "status": ItemStatus.COMPLETED if ok else ItemStatus.FAILED,
            "role": role or existing.role,
            "name": codename or existing.name,
            "codename": codename or existing.codename,
            "avatar": avatar or existing.avatar,
            "summary": status or existing.summary,
            "error": str(evt.get("error")) if evt.get("error") else None,
            "iteration_count": iteration_count,
            "files_touched": _coerce_str_list(evt.get("files_touched")),
        }
    )
    ctx.subagent_items[agent_key] = completed
    ctx.turn.items = [completed if item.id == completed.id else item for item in ctx.turn.items]
    await _safe_emit_completed(ctx.turn, ctx.log, ctx.emitter, completed)


async def _handle_role_end_event(ctx: TopologyBridgeContext, evt: dict[str, Any]) -> None:
    role_label = str(evt.get("role") or "role")
    replica_idx = evt.get("replica_index")
    rkey = f"{role_label}#{replica_idx}" if replica_idx is not None else role_label
    role_streamed = ctx.streamed_chars.pop(rkey, 0)
    if evt.get("status") == "error":
        await ctx.state.flush(ctx.turn, ctx.log, ctx.emitter, status=ItemStatus.FAILED)
        err_text = str(evt.get("error") or "role failed")
        item = AgentMessageItem(
            text=f"[{role_label}] FAILED · {err_text}", status=ItemStatus.COMPLETED
        )
        ctx.turn.items.append(item)
        await _safe_emit_started(ctx.turn, ctx.log, ctx.emitter, item)
        await _safe_emit_completed(ctx.turn, ctx.log, ctx.emitter, item)
        return
    await ctx.state.flush(ctx.turn, ctx.log, ctx.emitter)
    if role_streamed == 0:
        out_text = str(evt.get("output") or "").strip()
        if out_text:
            item = AgentMessageItem(
                text=f"[{role_label}] {out_text[:8000]}",
                status=ItemStatus.COMPLETED,
            )
            ctx.turn.items.append(item)
            await _safe_emit_started(ctx.turn, ctx.log, ctx.emitter, item)
            await _safe_emit_completed(ctx.turn, ctx.log, ctx.emitter, item)


async def _handle_marker_event(
    ctx: TopologyBridgeContext,
    ekind: str,
    evt: dict[str, Any],
) -> bool:
    if ekind == "team_parallel_start":
        replicas = int(evt.get("replicas") or 1)
        role_label = str(evt.get("role") or "role")
        await emit_topology_marker(
            ctx,
            f"🔀 并行 {role_label} 池 · {replicas} 个副本同时开工 · agent={evt.get('agent_id') or ''}",
            icon="🔀",
        )
        return True
    if ekind == "team_cross_check_start":
        replicas = int(evt.get("replicas") or 1)
        await emit_topology_marker(
            ctx,
            f"🔍 critic 交叉核查 · 对 {replicas} 个副本去重/冲突/缺口 · agent={evt.get('agent_id') or ''}",
            icon="🔍",
        )
        return True
    if ekind == "team_revision_start":
        round_no = int(evt.get("round_no") or 1)
        await emit_topology_marker(
            ctx,
            f"✍️ critic 反驳 → generator 修订 第 {round_no} 轮 · agent={evt.get('agent_id') or ''}",
            icon="✍️",
        )
        return True
    if ekind == "team_role_blocked":
        role_label = str(evt.get("role") or "role")
        reason = str(evt.get("error") or "subagent blocked by routing policy")
        await emit_topology_marker(ctx, f"⛔ {role_label} 被路由策略阻断 · {reason}", icon="⛔")
        return True
    return False


async def _dispatch_topology_event(ctx: TopologyBridgeContext, evt: dict[str, Any]) -> None:
    ekind = str(evt.get("type") or "")
    if ekind == "team_role_start":
        await ctx.state.flush(ctx.turn, ctx.log, ctx.emitter)
        role_label = str(evt.get("role") or "role")
        agent_id = str(evt.get("agent_id") or "")
        replica_idx = evt.get("replica_index")
        ctx.active_role_key = (
            f"{role_label}#{replica_idx}" if replica_idx is not None else role_label
        )
        header = (
            f"[{role_label} #{replica_idx}] starting · agent={agent_id}\n"
            if replica_idx is not None
            else f"[{role_label}] starting · agent={agent_id}\n"
        )
        await ctx.state.append_agent_message(ctx.turn, ctx.log, ctx.emitter, header)
        ctx.streamed_chars[ctx.active_role_key] = 0
    elif await _handle_marker_event(ctx, ekind, evt):
        return
    elif ekind == "sub_text_delta":
        chunk = str(evt.get("delta") or "")
        if chunk:
            await ctx.state.append_agent_message(ctx.turn, ctx.log, ctx.emitter, chunk)
            delta_role = evt.get("role")
            replica_idx = evt.get("replica_index")
            rkey = (
                (f"{delta_role}#{replica_idx}" if replica_idx is not None else str(delta_role))
                if delta_role
                else ctx.active_role_key
            )
            ctx.streamed_chars[rkey] = ctx.streamed_chars.get(rkey, 0) + len(chunk)
    elif ekind == "team_role_end":
        await _handle_role_end_event(ctx, evt)
    elif ekind == "sub_tool_start":
        call_id = str(evt.get("tool_call_id") or "") or (
            f"{evt.get('agent_id', 'role')}-r{evt.get('round', 0)}-{evt.get('skill', 'tool')}"
        )
        await ctx.state.start_tool(
            ctx.turn,
            ctx.log,
            ctx.emitter,
            {
                "tool_call_id": call_id,
                "tool_name": str(evt.get("skill") or "tool"),
                "input_preview": evt.get("args_preview"),
                "iteration": evt.get("round"),
            },
        )
    elif ekind == "sub_tool_end":
        call_id = str(evt.get("tool_call_id") or "") or (
            f"{evt.get('agent_id', 'role')}-r{evt.get('round', 0)}-{evt.get('skill', 'tool')}"
        )
        await ctx.state.complete_tool(
            ctx.turn,
            ctx.log,
            ctx.emitter,
            {
                "tool_call_id": call_id,
                "status": evt.get("status", "success"),
                "duration_ms": evt.get("duration_ms"),
                "output_preview": evt.get("output_preview"),
            },
        )
    elif ekind in {"subagent_spawned", "subagent_finished"}:
        await _emit_subagent_lifecycle(ctx, evt)
    elif ekind == "team_heartbeat":
        await _safe_notify(
            ctx.emitter,
            ServerMethod.TURN_HEARTBEAT,
            {
                "threadId": ctx.thread_id,
                "turnId": ctx.turn.id,
                "role": str(evt.get("role") or ""),
                "agentId": str(evt.get("agent_id") or ""),
                "elapsedS": evt.get("elapsed_s", 0),
            },
        )
    elif ekind == "team_runner_error":
        await ctx.state.flush(ctx.turn, ctx.log, ctx.emitter, status=ItemStatus.FAILED)
        err = ErrorItem(message=str(evt.get("message") or "team runner error"), will_retry=False)
        ctx.turn.status = TurnStatus.FAILED
        ctx.turn.items.append(err)
        await _safe_emit_started(ctx.turn, ctx.log, ctx.emitter, err)
        await _safe_emit_completed(ctx.turn, ctx.log, ctx.emitter, err)


async def consume_topology_events(ctx: TopologyBridgeContext) -> None:
    """Drain ``ctx.queue`` and forward team events until the sentinel ``None``."""
    while True:
        evt = await ctx.queue.get()
        if evt is None:
            break
        if ctx.emitter.is_turn_interrupted(ctx.turn.id):
            ctx.user_cancelled = True
            if not ctx.cancel_source.is_cancelled:
                ctx.cancel_source.cancel(reason="user interrupted turn")
            ctx.turn.status = TurnStatus.CANCELLED
            ctx.turn.outcome_reason = "user_cancelled"
            continue
        await _dispatch_topology_event(ctx, evt)


async def teardown_topology_bridge(
    ctx: TopologyBridgeContext,
    worker: asyncio.Task[Any],
    watcher: asyncio.Task[None],
) -> TeamRunResult | None:
    """Cancel watcher/producer if still live, flush prose, and reap the worker."""
    if not worker.done():
        ctx.cancel_source.cancel(reason="consumer teardown")
    watcher.cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await watcher
    with contextlib.suppress(Exception):
        await ctx.state.flush(
            ctx.turn,
            ctx.log,
            ctx.emitter,
            status=ctx.state.prose_status_for_turn(ctx.turn.status),
        )
    with contextlib.suppress(Exception):
        return await worker
    return None


async def finalize_topology_turn(ctx: TopologyBridgeContext, run_result: TeamRunResult) -> None:
    """Set final turn status, emit degraded-role note, finalize workbench, and record perf."""
    from runtime.safety.organization.performance_log import record_run

    if ctx.user_cancelled or ctx.emitter.is_turn_interrupted(ctx.turn.id):
        ctx.turn.status = TurnStatus.CANCELLED
        ctx.turn.outcome_reason = "user_cancelled"
    elif run_result.success:
        ctx.turn.status = TurnStatus.COMPLETED
    else:
        ctx.turn.status = TurnStatus.FAILED

    degraded = list(getattr(run_result, "degraded_roles", None) or [])
    if degraded:
        names = "、".join(degraded)
        rev = getattr(run_result, "revision_rounds", 0) or 0
        note = f"⚠️ 降级交付：{names} 未能完成，已保留部分产出继续；"
        note += f"critic 反驳后修订 {rev} 轮。" if rev else "其余角色已接力完成。"
        with contextlib.suppress(Exception):
            item = AgentMessageItem(
                text=note,
                status=ItemStatus.COMPLETED,
                agent_display_name="主持人",
                agent_avatar_url="/api/agents/swarm-moderator/avatar",
                agent_icon="⚠️",
            )
            ctx.turn.items.append(item)
            await _safe_emit_started(ctx.turn, ctx.log, ctx.emitter, item)
            await _safe_emit_completed(ctx.turn, ctx.log, ctx.emitter, item)

    with contextlib.suppress(Exception):
        await ctx.state.finalize_workbench(
            ctx.turn,
            ctx.log,
            ctx.emitter,
            terminal_status=ctx.turn.status,
        )

    with contextlib.suppress(Exception):
        record_run(run_result, extra={"thread_id": ctx.thread_id, "turn_id": ctx.turn.id})
