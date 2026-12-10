"""Mesh swarm stream driver — auto-selecting swarm (mesh vs team) + fallback.

Extracted from ``realtime_team_stream.py``. Plans the graph, then routes it
to the boids/SignalBus MESH swarm (``SwarmRuntime``) when it is a parallel
graph, or to the sequential ``TeamRunner`` otherwise. Any mesh fault falls
back to react, so a swarm problem never takes down the turn.

Public API (re-exported by ``realtime_team_stream``):

* ``_graph_favors_mesh`` — decide whether a parallel mesh is worth it.
* ``_drive_swarm_mesh`` — run a swarm-mode turn on the best engine.
"""

from __future__ import annotations

import contextlib
import json
import logging
from typing import Any

from runtime.memory.threads.event_log import EventLog
from runtime.platform.models import ParsedIntent
from runtime.protocol import (
    AgentMessageItem,
    ItemStatus,
    ServerMethod,
    Turn,
    TurnStatus,
)
from runtime.sensing.gateway.realtime_gateway import EventEmitter

_logger = logging.getLogger(__name__)
_EXTERNAL_GRAPH_ENGINES = frozenset({"opencode", "codex", "codebuddy", "antigravity", "dsh", "acp"})


def _parse_serve_mesh_override(ctx: dict[str, Any]) -> tuple[bool, bool]:
    """Return ``(forced_off, forced_on)`` honoring ``serve_mesh`` and ``ECHO_SERVE_MESH``."""
    import os

    force = str(ctx.get("serve_mesh") or "").strip().lower()
    if not force:
        force = os.environ.get("ECHO_SERVE_MESH", "").strip().lower()
    forced_off = force in {"0", "false", "no", "off", "cluster"}
    forced_on = force in {"1", "true", "yes", "on", "swarm"}
    return forced_off, forced_on


def _mesh_runtime_options(intent: ParsedIntent) -> tuple[bool, float, str | None]:
    """Return ``(mesh_worktree, watchdog_s, workspace_root)`` for a mesh run."""
    import os

    ctx = intent.user_context if isinstance(intent.user_context, dict) else {}
    mesh_worktree = bool(ctx.get("mesh_worktree_isolated")) or os.environ.get(
        "ECHO_MESH_WORKTREE", ""
    ).strip().lower() in {"1", "true", "yes"}
    try:
        watchdog_s = float(ctx.get("mesh_watchdog_s") or 0.0)
    except (TypeError, ValueError):
        watchdog_s = 0.0
    workspace_root = str(ctx.get("workspace_path") or "").strip() or None
    return mesh_worktree, watchdog_s, (workspace_root if mesh_worktree else None)


async def _run_cancellable_mesh(turn: Turn, emitter: EventEmitter, fn: Any, *args: Any) -> Any:
    """Execute a synchronous mesh step in a worker thread linked to ``turn/interrupt``."""
    import asyncio

    from runtime.safety.approval.cancellation import (
        CancellationSource,
        current_cancellation_token,
        scoped_cancellation,
    )

    cancel_source = CancellationSource(parent=current_cancellation_token())

    def _run_in_scope() -> Any:
        with scoped_cancellation(cancel_source.token):
            return fn(*args)

    async def _watch_interrupt() -> None:
        is_interrupted = getattr(emitter, "is_turn_interrupted", None)
        if not callable(is_interrupted):
            return
        try:
            while not cancel_source.is_cancelled:
                if is_interrupted(turn.id):
                    cancel_source.cancel(reason="user interrupted turn")
                    return
                await asyncio.sleep(0.1)
        except asyncio.CancelledError:
            return

    watcher = asyncio.create_task(_watch_interrupt())
    try:
        return await asyncio.to_thread(_run_in_scope)
    finally:
        watcher.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await watcher


def _render_mesh_outputs(graph: Any, arms: list[Any], *, limit: int = 16_000) -> str:
    """Expose actual node results with bounded, inert Markdown rendering."""
    labels = {
        str(node.node_id): str(getattr(node, "skill_ref", "") or "")
        for node in getattr(graph, "nodes", [])
    }
    remaining = limit
    chunks: list[str] = []
    truncated = False
    for arm in arms:
        outputs = getattr(arm, "outputs", None)
        if not isinstance(outputs, dict):
            continue
        for node_id, output in outputs.items():
            if remaining <= 0:
                truncated = True
                break
            label = str(node_id)
            if label in labels:
                label += f" · {labels[label]}"
            try:
                body = json.dumps(
                    output, ensure_ascii=False, indent=2, default=lambda _: "<unavailable>"
                )
            except (TypeError, ValueError, RecursionError):
                body = "<result could not be rendered>"
            # Indentation keeps returned Markdown/HTML as data, including
            # backticks that would break out of a fixed fenced code block.
            block = "\n".join("    " + line for line in (label + "\n\n" + body).splitlines())
            clipped = block[:remaining]
            chunks.append(clipped)
            remaining -= len(clipped) + 2
            truncated |= len(clipped) < len(block)
    if truncated:
        chunks.append("Output truncated.")
    return "\n\n".join(chunks)


def _budget_for_graph(graph: Any) -> tuple[int, float]:
    """④ 预算随任务规模动态伸缩：节点越多给越大，同时保留硬上限。

    固定 200k/2.0 对单节点任务浪费、对大图又不够。按节点数线性扩展，
    token 上限 800k、USD 上限 8.0，防止失控。
    """
    node_count = max(1, len(getattr(graph, "nodes", None) or []) or 1)
    tokens = min(800_000, 100_000 + 40_000 * node_count)
    usd = min(8.0, 1.0 + 0.5 * node_count)
    return int(tokens), usd


def _build_mesh_budget(graph: Any, host_request: Any) -> Any:
    from runtime.platform.models import Budget, BudgetLimits

    tokens, usd = _budget_for_graph(graph)
    if host_request is not None:
        resources = host_request.task.resources
        tokens = min(tokens, resources.token_target)
        usd = min(usd, resources.usd_target)
    return Budget(
        task_id=graph.task_id,
        limits=BudgetLimits(tokens=int(tokens), usd=usd),
    )


def _graph_favors_mesh(graph: Any) -> bool:
    """Decide whether the parallel mesh swarm is worth it for this graph.

    Mesh only beats the sequential team when there is real parallelism to
    exploit — several nodes AND a topo-layer with independent siblings. A small
    or strictly-sequential graph runs no faster on the mesh (and the mesh skips
    the team's curated topologies), so those go to the team. This is what lets
    the engine be auto-selected instead of toggled by hand.
    """
    nodes = getattr(graph, "nodes", None) or []
    if len(nodes) < 3:
        return False
    try:
        from runtime.execution.swarm.runtime import _split_topo_layers

        layers = _split_topo_layers(graph)
    except Exception:  # noqa: BLE001 — undecidable → let the team handle it
        return False
    widest = max((len(layer) for layer in layers), default=1)
    return widest >= 2


async def _emit_mesh_message(turn: Turn, log: EventLog, emitter: EventEmitter, body: str) -> None:
    item = AgentMessageItem(text=body, status=ItemStatus.COMPLETED)
    turn.items.append(item)
    with contextlib.suppress(Exception):
        log.item_started(turn.thread_id, turn.id, item)
        log.item_completed(turn.thread_id, turn.id, item)
    payload = {
        "threadId": turn.thread_id,
        "turnId": turn.id,
        "item": item.model_dump(by_alias=True, mode="json"),
    }
    with contextlib.suppress(Exception):
        await emitter.notify(ServerMethod.ITEM_STARTED, payload)
        await emitter.notify(ServerMethod.ITEM_COMPLETED, payload)


def _extract_mesh_prose(output: Any) -> str | None:
    if isinstance(output, str):
        cleaned = output.strip()
        return cleaned or None
    if isinstance(output, dict):
        for key in ("content", "output", "summary", "text", "result", "answer"):
            val = output.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
    return None


def _format_mesh_readable_outputs(graph: Any, arms: list[Any], *, limit: int = 16_000) -> str:
    """Format parallel mesh outputs as readable Markdown, falling back to JSON only for opaque payloads."""
    labels = {
        str(node.node_id): str(getattr(node, "skill_ref", "") or "")
        for node in getattr(graph, "nodes", [])
    }
    remaining = limit
    prose_blocks: list[str] = []
    opaque_arms: list[Any] = []
    truncated = False
    for arm in arms:
        outputs = getattr(arm, "outputs", None)
        if not isinstance(outputs, dict):
            continue
        opaque_outputs: dict[str, Any] = {}
        for node_id, output in outputs.items():
            prose = _extract_mesh_prose(output)
            if prose is None:
                opaque_outputs[str(node_id)] = output
                continue
            if remaining <= 0:
                truncated = True
                break
            node_key = str(node_id)
            label = f"{node_key} · {labels[node_key]}" if node_key in labels else node_key
            block = f"- **{label}**: {prose}"
            clipped = block[:remaining]
            prose_blocks.append(clipped)
            remaining -= len(clipped) + 1
            truncated |= len(clipped) < len(block)
        if opaque_outputs:
            opaque_arms.append(type("ArmOutputs", (), {"outputs": opaque_outputs})())
    if truncated:
        prose_blocks.append("……部分输出已截断。")
    sections = ["\n".join(prose_blocks)] if prose_blocks else []
    if opaque_arms and remaining > 0:
        raw_fallback = _render_mesh_outputs(graph, opaque_arms, limit=remaining)
        if raw_fallback:
            sections.append(raw_fallback)
    return "\n\n".join(sections)


async def _emit_mesh_outcomes(
    turn: Turn,
    log: Any,
    emitter: EventEmitter,
    graph: Any,
    result: Any,
    signal_count: int,
) -> None:
    arms = list(getattr(result, "arm_results", []) or [])
    failed = [a for a in arms if str(getattr(a, "status", "")) != "success"]
    for arm in failed:
        reason = str(getattr(arm, "reason", "") or "").strip()[:2000]
        await _emit_mesh_message(
            turn, log, emitter, f"部分协作分支未完成（{reason or '未知错误'}）"
        )
    done = len(arms) - len(failed)
    tail = f"，{len(failed)} 路需关注" if failed else ""
    shared = f" · 共享 {signal_count} 条进度信号" if signal_count else ""
    await _emit_mesh_message(
        turn, log, emitter, f"本次并行协同完成 {done}/{len(arms)} 路任务{tail}{shared}"
    )
    outputs = _format_mesh_readable_outputs(graph, arms)
    if outputs:
        await _emit_mesh_message(turn, log, emitter, outputs)


def _is_turn_interrupted(emitter: EventEmitter, turn: Turn) -> bool:
    check = getattr(emitter, "is_turn_interrupted", None)
    return bool(callable(check) and check(turn.id))


async def _drive_swarm_mesh(
    runtime: Any,
    turn: Turn,
    log: EventLog,
    emitter: EventEmitter,
    intent: ParsedIntent,
    *,
    text: str,
    topology_id: str = "",
) -> None:
    """Run a swarm-mode turn on the best engine for the task — auto-selected.

    Plans the graph, then: a parallel graph (>=3 nodes, a layer with
    independent siblings) runs on the boids/SignalBus MESH swarm
    (``SwarmRuntime`` — parallel arms over a registry-derived pool with live
    Arm-to-Arm coordination); a small or sequential graph runs on the
    sequential ``TeamRunner`` (``topology_id``). ``ECHO_SERVE_MESH=1``/``0``
    forces mesh/team; unset = auto. Any mesh fault falls back to react, so a
    swarm problem never takes down the turn.
    """
    import asyncio

    from runtime.execution.host_boundary import inherit_host_execution_session
    from runtime.execution.request import ExecutionRequest, current_execution_request
    from runtime.platform.process.session import current_session

    # Resolve the parent module lazily so ``_drive_team_topology`` and
    # ``GatewayApprovalProvider`` stay monkeypatchable on
    # ``realtime_team_stream`` (tests swap them out) without a module-level
    # circular import.
    from runtime.sensing.gateway import realtime_team_stream as _parent

    parent_session = current_session()
    host_request = current_execution_request()
    trusted_session = None
    if parent_session is not None and "_execution_task" in parent_session.metadata:
        params = getattr(turn, "params", None)
        trusted_session = inherit_host_execution_session(
            parent_session,
            thread_id=turn.thread_id,
            actor_id=getattr(params, "owner_actor_id", None),
            tenant_id=getattr(params, "tenant_id", None),
            metadata={"source": "realtime_swarm_mesh"},
        )
        task = trusted_session.metadata["_execution_task"]
        if host_request is not None and host_request.task is not task:
            raise ValueError("mesh execution request does not match host session")
        host_request = host_request or ExecutionRequest(task, text)
        task.resources.remaining_seconds()
    elif host_request is not None:
        raise ValueError("mesh execution request has no host session")
    bound_engine = getattr(getattr(turn, "execution", None), "engine", None)
    if bound_engine in {"opencode", "codex", "codebuddy"} and (
        host_request is None or host_request.task.execution_engine != bound_engine
    ):
        raise ValueError("external mesh execution requires its bound host task")

    async def _emit(body: str) -> None:
        await _emit_mesh_message(turn, log, emitter, body)

    async def _fallback_to_react() -> None:
        loop = asyncio.get_running_loop()
        gateway_provider = _parent.GatewayApprovalProvider(
            emitter,
            loop,
            thread_id=intent.user_context.get("thread_id", turn.thread_id),
            turn_id=turn.id,
            trace_store=runtime._trace_store,
        )
        provider = runtime._wrap_with_policy(gateway_provider)
        from runtime.protocol.items import TurnParams

        agent = None
        with contextlib.suppress(Exception):
            agent = runtime._resolve_agent(
                TurnParams(threadId=turn.thread_id, input=[]),  # type: ignore[call-arg]
            )
        engine = getattr(getattr(turn, "execution", None), "engine", "echo")
        await _drive_bound_chat(runtime, turn, log, emitter, intent, agent, provider, engine, text)

    @contextlib.contextmanager
    def _session():
        from runtime.execution.request import execution_request_scope
        from runtime.memory.journal.journal_context import journal_context
        from runtime.platform.process.session import Session, session_scope

        if trusted_session is not None and host_request is not None:
            host_request.task.resources.remaining_seconds()
            with (
                session_scope(trusted_session),
                execution_request_scope(host_request),
                journal_context(conversation_id=turn.thread_id),
            ):
                yield
            return

        session_metadata = dict(intent.user_context or {})
        params = getattr(turn, "params", None)
        actor = str(getattr(params, "owner_actor_id", None) or "").strip() or None
        tenant = str(getattr(params, "tenant_id", None) or "").strip()
        if tenant:
            session_metadata["tenant_id"] = tenant
        turn_session = Session(
            actor=actor,
            agent=None,
            thread_id=turn.thread_id,
            conversation_id=turn.thread_id,
            turn_id=turn.id,
            metadata=session_metadata,
        )
        with session_scope(turn_session), journal_context(conversation_id=turn.thread_id):
            yield

    def _plan() -> Any:
        with _session():
            if (
                host_request is not None
                and host_request.task.execution_engine in _EXTERNAL_GRAPH_ENGINES
            ):
                from runtime.execution.graph_planning import plan_external_graph

                return plan_external_graph(
                    runtime._stack, intent, engine=host_request.task.execution_engine
                )
            # Extract user-selected model from intent.user_context
            user_model = None
            if isinstance(intent.user_context, dict):
                user_model = intent.user_context.get("model_name")
            return runtime._stack.planner.plan(intent, model=user_model)

    def _run(graph: Any) -> Any:
        from runtime.core.graph_runtime import GraphRuntime
        from runtime.execution.swarm.drive import build_arm_pool_from_registry, run_swarm
        from runtime.safety.chromatophores import SignalBus

        stack = runtime._stack
        mesh_worktree, watchdog_s, worktree_root = _mesh_runtime_options(intent)
        with _session():
            grt = GraphRuntime(executor=stack.executor, journal=stack.journal)
            sb = SignalBus()
            pool = build_arm_pool_from_registry(
                stack.registry, grt, signal_bus=sb, worktree_isolated=mesh_worktree
            )
            budget = _build_mesh_budget(graph, host_request)
            strategy = "topo_layers" if getattr(graph, "edges", None) else "per_node"
            signals: list[Any] = []
            result = run_swarm(
                graph,
                budget,
                arm_pool=pool,
                signal_bus=sb,
                journal=stack.journal,
                split_strategy=strategy,
                on_signal=signals.append,
                registry=stack.registry,  # ADR-010 Phase 2 · skill-declared exclusivity
                worker_watchdog_s=watchdog_s,
                worktree_root=worktree_root,
            )
            return result, len(signals)

    forced_off, forced_on = _parse_serve_mesh_override(getattr(intent, "user_context", None) or {})
    if _is_turn_interrupted(emitter, turn):
        turn.status = TurnStatus.CANCELLED
        turn.outcome_reason = "user_cancelled"
        return

    graph: Any = None
    # Explicit sequential execution already determines the route. Do not
    # create a model-generated graph that the team driver will never consume.
    if not forced_off:
        if (
            host_request is not None
            and host_request.task.execution_engine in _EXTERNAL_GRAPH_ENGINES
        ):
            # A failed external model call must not acquire a native planner
            # or quietly launch a different plan through the team driver.
            graph = await _run_cancellable_mesh(turn, emitter, _plan)
        else:
            with contextlib.suppress(Exception):
                graph = await _run_cancellable_mesh(turn, emitter, _plan)

    if _is_turn_interrupted(emitter, turn):
        turn.status = TurnStatus.CANCELLED
        turn.outcome_reason = "user_cancelled"
        return

    use_mesh = graph is not None and not forced_off and (forced_on or _graph_favors_mesh(graph))
    if not use_mesh:
        # small / sequential / planning failed / forced off → sequential team
        await _parent._drive_team_topology(
            runtime,
            turn,
            log,
            emitter,
            intent,
            text=text,
            topology_id=topology_id,
        )
        return

    try:
        result, signal_count = await _run_cancellable_mesh(turn, emitter, _run, graph)
        if _is_turn_interrupted(emitter, turn):
            turn.status = TurnStatus.CANCELLED
            turn.outcome_reason = "user_cancelled"
            return
        await _emit_mesh_outcomes(turn, log, emitter, graph, result, signal_count)
    except Exception as exc:  # noqa: BLE001 — never break the turn on a mesh fault
        if _is_turn_interrupted(emitter, turn):
            turn.status = TurnStatus.CANCELLED
            turn.outcome_reason = "user_cancelled"
            return
        _logger.warning(
            "mesh swarm failed (%s: %s) — falling back to react",
            type(exc).__name__,
            exc,
        )
        await _fallback_to_react()


async def _drive_bound_chat(runtime, turn, log, emitter, intent, agent, provider, engine, text):
    if engine == "antigravity":
        from runtime.sensing.gateway.realtime_antigravity_backend import drive_antigravity as drive
    elif engine == "dsh":
        from runtime.sensing.gateway.realtime_dsh_backend import drive_dsh as drive
    elif engine == "acp":
        from runtime.sensing.gateway.realtime_acp_backend import drive_acp as drive
    elif engine == "codebuddy":
        from runtime.sensing.gateway.realtime_codebuddy_backend import drive_codebuddy as drive
    elif engine == "opencode":
        from runtime.sensing.gateway.realtime_opencode_backend import drive_opencode as drive
    elif engine == "codex":
        drive = runtime._drive_codex_app_server
        await drive(turn, log, emitter, intent, agent, provider, text=text)
        return
    else:
        await runtime._drive_react(turn, log, emitter, intent, provider, agent)
        return
    await drive(runtime, turn, log, emitter, intent, agent, provider, text=text)
