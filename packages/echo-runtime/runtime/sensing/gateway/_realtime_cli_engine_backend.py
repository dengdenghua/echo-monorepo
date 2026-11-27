"""Shared driver for translating external CLI/server engine sessions into realtime items."""

from __future__ import annotations

import asyncio
import contextlib
import time
from collections.abc import Callable
from dataclasses import dataclass, replace
from typing import Any

import httpx

from runtime.protocol import ServerMethod, TurnStatus
from runtime.safety.auth.scope import TenantScope


@dataclass(frozen=True)
class CliEngineDriverSpec:
    """Engine-specific strings and error behavior for :func:`drive_cli_engine`."""

    engine: str
    label: str
    heartbeat_role: str
    error_kind: str
    error_cls: type[Exception]
    pass_effort: bool = False


def scope_for_turn_with_error(turn: Any, error_cls: type[Exception]) -> TenantScope | None:
    """Validate actor/tenant symmetry for a turn and construct its TenantScope."""
    actor, tenant = turn.params.owner_actor_id, turn.params.tenant_id
    if bool(actor) != bool(tenant):
        raise error_cls("当前会话身份不完整，请重新登录。")
    return TenantScope(tenant_id=tenant, actor_id=actor) if actor and tenant else None


async def drive_cli_engine(
    spec: CliEngineDriverSpec,
    runtime: Any,
    turn: Any,
    log: Any,
    emitter: Any,
    intent: Any,
    agent: Any,
    provider: Any = None,
    *,
    text: str,
    resolve_and_format_model: Callable[[Any], tuple[Any, str]],
    stream_role_fn: Callable[..., Any],
    get_request: Callable[[], Any],
    get_session: Callable[[], Any],
    engine_history_for_turn_fn: Callable[[Any, Any, str], Any],
) -> None:
    """Drive an external CLI/server engine and apply its events onto the Echo turn."""
    scope_for_turn_with_error(turn, spec.error_cls)
    request = get_request()
    if request is None:
        raise spec.error_cls(f"{spec.label} 缺少宿主执行上下文。")
    session = get_session()
    if session is None:
        raise spec.error_cls(f"{spec.label} 缺少当前角色的宿主会话。")
    if (
        request.task.actor_id != turn.params.owner_actor_id
        or request.task.tenant_id != turn.params.tenant_id
        or request.task.thread_id != turn.thread_id
        or request.task.task_id != turn.id
    ):
        raise spec.error_cls(f"{spec.label} 回合与宿主任务不一致。")
    if provider is not None and provider is not request.task.approval_provider:
        request = replace(request, task=replace(request.task, approval_provider=provider))
    model, selection_id = resolve_and_format_model(turn.params.model)
    turn.params = turn.params.model_copy(update={"model": selection_id})
    if turn.execution is not None:
        log.turn_updated(
            turn.thread_id,
            turn.id,
            execution_model={
                "engine": spec.engine,
                "invocation": turn.execution.invocation,
                "model": turn.params.model,
            },
            durable=True,
        )
    turn.execution_engine = spec.engine
    turn.execution_agent_id = getattr(agent, "agent_id", None)
    history = engine_history_for_turn_fn(log, turn, spec.engine)
    bridge = runtime._make_bridge_state(turn.thread_id, turn.id, agent=agent)
    started = time.monotonic()

    async def heartbeat() -> None:
        while True:
            await emitter.notify(
                ServerMethod.TURN_HEARTBEAT,
                {
                    "threadId": turn.thread_id,
                    "turnId": turn.id,
                    "role": spec.heartbeat_role,
                    "elapsedMs": int((time.monotonic() - started) * 1000),
                },
            )
            await asyncio.sleep(5)

    def interrupted() -> bool:
        return bool(emitter.is_turn_interrupted(turn.id))

    pulse = asyncio.create_task(heartbeat())
    context = intent.user_context or {}
    tool_free = bool(context.get("direct_conversation_reply"))
    stream_kwargs: dict[str, Any] = {
        "request": request,
        "session": session,
        "context": context,
        "model": model,
        "text": history.prompt(text, resumed=True),
        "fresh_text": history.prompt(text, resumed=False),
        "tool_free": tool_free,
        "interrupted": interrupted,
    }
    if spec.pass_effort:
        stream_kwargs["effort"] = str(context.get("reasoning_effort") or "").strip() or None
    try:
        async with contextlib.aclosing(
            stream_role_fn(runtime._stack, agent, **stream_kwargs)
        ) as events:
            async for event in events:
                if event.get("type") == "react_completed":
                    history.mark_delivered()
                await runtime._apply_react_event(turn, log, emitter, bridge, event)
    except asyncio.CancelledError:
        turn.status = TurnStatus.CANCELLED
        turn.outcome_reason = "user_cancelled" if interrupted() else "execution_cancelled"
        await runtime._apply_react_event(
            turn,
            log,
            emitter,
            bridge,
            {
                "type": "react_cancelled",
                "reason": "用户停止了任务" if interrupted() else "任务已停止",
            },
        )
        raise
    except (spec.error_cls, httpx.HTTPError) as exc:
        message = (
            str(exc)
            if isinstance(exc, spec.error_cls)
            else f"{spec.label} 本地引擎连接中断，请重试。"
        )
        await runtime._apply_react_event(
            turn,
            log,
            emitter,
            bridge,
            {
                "type": "react_error",
                "kind": spec.error_kind,
                "message": message,
            },
        )
    finally:
        pulse.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await pulse
        await bridge.flush(turn, log, emitter, status=bridge.prose_status_for_turn(turn.status))
