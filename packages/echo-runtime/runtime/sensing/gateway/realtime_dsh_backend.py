"""Translate a DeepSeek Harness (``dsh``) turn into Echo's realtime items."""

from __future__ import annotations

import asyncio
import contextlib
import time
from dataclasses import replace
from typing import Any

from runtime.execution.dsh_backend import (
    DshError,
    resolve_model,
    resolve_profile,
    stream_dsh_turn,
)
from runtime.execution.request import current_execution_request
from runtime.execution.trajectory import get_trajectory_log
from runtime.platform.process.session import current_session
from runtime.protocol import ServerMethod, TurnStatus
from runtime.safety.auth.scope import TenantScope
from runtime.sensing.gateway.realtime_engine_history import engine_history_for_turn


def scope_for_turn(turn: Any) -> TenantScope | None:
    actor, tenant = turn.params.owner_actor_id, turn.params.tenant_id
    if bool(actor) != bool(tenant):
        raise DshError("当前会话身份不完整，请重新登录。")
    return TenantScope(tenant_id=tenant, actor_id=actor) if actor and tenant else None


async def drive_dsh(
    runtime: Any,
    turn: Any,
    log: Any,
    emitter: Any,
    intent: Any,
    agent: Any,
    provider: Any = None,
    *,
    text: str,
) -> None:
    scope_for_turn(turn)
    request = current_execution_request()
    if request is None:
        raise DshError("DSH 缺少宿主执行上下文。")
    session = current_session()
    if session is None:
        raise DshError("DSH 缺少当前角色的宿主会话。")
    if (
        request.task.actor_id != turn.params.owner_actor_id
        or request.task.tenant_id != turn.params.tenant_id
        or request.task.thread_id != turn.thread_id
        or request.task.task_id != turn.id
    ):
        raise DshError("DSH 回合与宿主任务不一致。")
    if provider is not None and provider is not request.task.approval_provider:
        request = replace(request, task=replace(request.task, approval_provider=provider))

    model = resolve_model(turn.params.model)
    user_ctx = intent.user_context or {}
    profile = resolve_profile(user_ctx.get("dsh_profile"))
    turn.params = turn.params.model_copy(
        update={"model": ("auto" if model == "auto" else f"dsh/{model}")}
    )
    if turn.execution is not None:
        log.turn_updated(
            turn.thread_id,
            turn.id,
            execution_model={
                "engine": "dsh",
                "invocation": turn.execution.invocation,
                "model": turn.params.model,
            },
            durable=True,
        )
    turn.execution_engine = "dsh"
    turn.execution_agent_id = getattr(agent, "agent_id", None)
    history = engine_history_for_turn(log, turn, "dsh")
    bridge = runtime._make_bridge_state(turn.thread_id, turn.id, agent=agent)
    trajectory = get_trajectory_log()
    trajectory.append(
        turn.id,
        "turn_start",
        {"engine": "dsh", "model": model, "profile": profile, "thread_id": turn.thread_id},
        plugin_source="dsh.harness",
    )
    started = time.monotonic()

    async def heartbeat() -> None:
        while True:
            await emitter.notify(
                ServerMethod.TURN_HEARTBEAT,
                {
                    "threadId": turn.thread_id,
                    "turnId": turn.id,
                    "role": "dsh-harness",
                    "elapsedMs": int((time.monotonic() - started) * 1000),
                },
            )
            await asyncio.sleep(5)

    def interrupted() -> bool:
        return bool(emitter.is_turn_interrupted(turn.id))

    pulse = asyncio.create_task(heartbeat())
    try:
        async with contextlib.aclosing(
            stream_dsh_turn(
                prompt=history.prompt(text, resumed=True),
                model=model,
                profile=profile,
                cwd=user_ctx.get("cwd") or user_ctx.get("work_dir"),
                interrupted=interrupted,
                session_id=turn.thread_id,
            )
        ) as events:
            async for event in events:
                ev_type = event.get("type")
                if ev_type == "react_tool_call":
                    trajectory.append(
                        turn.id,
                        "tool_call",
                        {
                            "call_id": event.get("call_id"),
                            "tool": event.get("tool"),
                            "arguments": event.get("arguments") or {},
                        },
                        plugin_source=str(event.get("plugin_source") or "dsh.tool"),
                    )
                elif ev_type == "react_tool_result":
                    trajectory.append(
                        turn.id,
                        "tool_result",
                        {
                            "call_id": event.get("call_id"),
                            "tool": event.get("tool"),
                            "error": event.get("error"),
                        },
                        plugin_source=str(event.get("plugin_source") or "dsh.tool"),
                    )
                elif ev_type == "react_verification":
                    trajectory.append(
                        turn.id,
                        "verification",
                        {
                            "call_id": event.get("call_id"),
                            "status": event.get("status"),
                            "verifier": event.get("verifier"),
                        },
                        plugin_source="dsh.verifier",
                    )
                    continue
                elif ev_type == "react_completed":
                    history.mark_delivered()
                    trajectory.append(
                        turn.id,
                        "turn_end",
                        {"status": "completed"},
                        plugin_source="dsh.harness",
                    )
                await runtime._apply_react_event(turn, log, emitter, bridge, event)
    except asyncio.CancelledError:
        turn.status = TurnStatus.CANCELLED
        trajectory.append(turn.id, "turn_end", {"status": "cancelled"}, plugin_source="dsh.harness")
        raise
    except DshError as exc:
        trajectory.append(
            turn.id,
            "turn_end",
            {"status": "error", "message": str(exc)},
            plugin_source="dsh.harness",
        )
        raise
    finally:
        pulse.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await pulse
