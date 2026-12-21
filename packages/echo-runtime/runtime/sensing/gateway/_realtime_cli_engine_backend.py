"""Shared driver for translating external CLI/server engine sessions into realtime items."""

from __future__ import annotations

import asyncio
import contextlib
import time
from collections.abc import Callable
from dataclasses import dataclass, replace
from typing import Any
from uuid import uuid4

import httpx

from runtime.platform.models import TaskId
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
    supports_images: bool = False
    uses_acp_pool: bool = False


def _extract_acp_images(turn: Any, context: dict[str, Any]) -> list[dict[str, Any]]:
    from runtime.core.cerebrum._loop_context_attachments import (
        _image_blocks_from_attachments,
    )
    from runtime.execution.acp_capabilities import acp_image_blocks_from_openai_blocks
    from runtime.sensing.gateway.realtime_turn_input_helpers import _input_attachments

    raw_attachments = context.get("attachments")
    if not isinstance(raw_attachments, list) or not raw_attachments:
        blocks = list(getattr(getattr(turn, "params", None), "input", None) or ())
        raw_attachments = _input_attachments(blocks)
    if not raw_attachments:
        return []
    image_blocks, _consumed = _image_blocks_from_attachments(raw_attachments)
    return acp_image_blocks_from_openai_blocks(image_blocks)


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
    supervisor = getattr(runtime, "_task_supervisor", None)
    last_supervisor_heartbeat = started
    supervisor_interval = 0.0
    if supervisor is not None:
        with contextlib.suppress(Exception):
            ttl = float(supervisor.lease_ttl_seconds)
            supervisor_interval = max(15.0, min(120.0, ttl / 3.0))

    async def heartbeat() -> None:
        nonlocal last_supervisor_heartbeat
        while True:
            now = time.monotonic()
            task_id = getattr(turn, "task_id", None)
            if (
                supervisor is not None
                and task_id
                and supervisor_interval > 0.0
                and now - last_supervisor_heartbeat >= supervisor_interval
            ):
                last_supervisor_heartbeat = now
                with contextlib.suppress(Exception):
                    supervisor.heartbeat(task_id)
            await emitter.notify(
                ServerMethod.TURN_HEARTBEAT,
                {
                    "threadId": turn.thread_id,
                    "turnId": turn.id,
                    "role": spec.heartbeat_role,
                    "elapsedMs": int((now - started) * 1000),
                },
            )
            await asyncio.sleep(5)

    def interrupted() -> bool:
        return bool(emitter.is_turn_interrupted(turn.id))

    pulse = asyncio.create_task(heartbeat())
    context = intent.user_context or {}
    tool_free = bool(context.get("direct_conversation_reply"))
    stack = getattr(runtime, "_stack", None)
    lifecycle_task_id = TaskId(uuid4())
    session_meta = dict(getattr(session, "metadata", None) or {})
    session_meta["task_id"] = lifecycle_task_id
    stack_journal = getattr(stack, "journal", None)
    if stack_journal is not None:
        session_meta["journal"] = stack_journal
    scoped_session = replace(session, metadata=session_meta)
    from runtime.sensing.gateway.realtime_agent_stream_drive_verify import (
        _start_subagent_lifecycle_bridge,
    )

    unsubscribe_lifecycle = (
        None
        if tool_free
        else _start_subagent_lifecycle_bridge(
            runtime,
            turn,
            log,
            emitter,
            asyncio.get_running_loop(),
            str(lifecycle_task_id),
        )
    )
    stream_kwargs: dict[str, Any] = {
        "request": request,
        "session": scoped_session,
        "context": context,
        "model": model,
        "text": history.prompt(text, resumed=True),
        "fresh_text": history.prompt(text, resumed=False),
        "tool_free": tool_free,
        "interrupted": interrupted,
    }
    if spec.pass_effort:
        stream_kwargs["effort"] = str(context.get("reasoning_effort") or "").strip() or None
    if spec.supports_images:
        acp_images = _extract_acp_images(turn, context)
        if acp_images:
            stream_kwargs["images"] = acp_images
    if spec.uses_acp_pool:
        from runtime.execution.acp_session_pool import runtime_acp_pool

        pool = runtime_acp_pool(runtime)
        if pool is not None:
            stream_kwargs["pool"] = pool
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
        lowered = message.lower()
        is_auth_error = any(
            token in lowered
            for token in (
                "官方账号验证失败",
                "账号验证失败",
                "重新授权",
                "unauthorized",
                "authentication",
                "401",
            )
        )
        error_event: dict[str, Any] = {
            "type": "react_error",
            "kind": spec.error_kind,
            "message": message,
        }
        if is_auth_error:
            error_event["failure_kind"] = "auth"
            error_event["engine"] = spec.engine
            error_event["reason"] = "unauthenticated"
        await runtime._apply_react_event(
            turn,
            log,
            emitter,
            bridge,
            error_event,
        )
    finally:
        if unsubscribe_lifecycle is not None:
            with contextlib.suppress(Exception):
                unsubscribe_lifecycle()
        pulse.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await pulse
        await bridge.flush(turn, log, emitter, status=bridge.prose_status_for_turn(turn.status))
