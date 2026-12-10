"""DeepSeek Harness (dsh) role execution through Echo's authenticated host-tool broker."""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import AsyncGenerator, Callable
from dataclasses import replace
from pathlib import Path
from typing import Any
from uuid import uuid4

from runtime.execution import dsh_backend as backend
from runtime.execution.acp_session_pool import AcpSessionPool
from runtime.execution.codebuddy_events import tool_result_preview
from runtime.execution.dsh_events import DshError
from runtime.execution.engine_observations import observe_engine_event
from runtime.execution.external_role_host import (
    append_turn_artifact_note as _append_turn_artifact_note,
)
from runtime.execution.external_role_host import (
    build_external_role_system,
    enrich_tool_end_event,
    prepare_external_broker,
    validate_role_task_binding,
    validate_sync_role_context,
)
from runtime.execution.opencode_roles import _task_deadline
from runtime.execution.request import (
    ExecutionRequest,
    execution_request_scope,
)
from runtime.platform.process.session import Session, session_scope
from runtime.safety.auth.scope import TenantScope


def _build_dsh_system(
    stack: Any,
    agent: Any,
    *,
    request: ExecutionRequest,
    session: Session,
    context: dict[str, Any],
    workspace: Path,
    tool_free: bool,
    broker: Any,
    writable: bool,
) -> str:
    extra_stable: list[tuple[str, str]] = [
        (
            "engine_directives",
            "你是 Echo 当前选定的角色，由 DeepSeek Harness (DSH) 引擎执行。"
            "保持角色、记忆和明确选中的技能指令；"
            "需要团队委派时，仅使用宿主实际提供的委派工具，并以工具返回的成员结果为依据。",
        )
    ]
    if tool_free:
        extra_stable.append(
            (
                "tool_policy",
                "仅给出当前任务要求的回复，遵循指定的格式、语言和长度，不调用任何工具。",
            )
        )
    else:
        extra_stable.append(
            (
                "tool_policy",
                "mcp__echo__ 开头的工具来自当前角色的 Echo 宿主授权目录。"
                "宿主权限、拒绝和审批结论具有最终效力。无法恢复的依赖应明确说明。",
            )
        )
        if broker is not None and "call_agent" in broker.catalog.names:
            extra_stable.append(
                (
                    "delegation_policy",
                    "当前委派工具为 mcp__echo__call_agent（技能文档中简称 call_agent）。"
                    "必须通过真实工具调用执行并等待返回，不得只在正文输出模拟调用文本。",
                )
            )
        extra_stable.append(
            (
                "write_policy",
                "本轮可执行宿主已授权的写入工具，以执行器校验为准。"
                if writable
                else "本轮只读，不得写入。",
            )
        )
    extra_stable.append(
        (
            "artifact_preview",
            "已成功生成的工作区图片可用 Markdown 图片语法展示（如 ![预览](output/final/preview.png)）。",
        )
    )
    return build_external_role_system(
        agent,
        context=context,
        goal=request.instruction,
        registry=stack.executor.registry,
        extra_stable=extra_stable,
        volatile_sections=(
            ("workspace", f"当前工作区：{workspace}。历史权限说明不代表当前状态。"),
        ),
    )


async def stream_role(
    stack: Any,
    agent: Any,
    *,
    request: ExecutionRequest,
    session: Session,
    context: dict[str, Any],
    model: str,
    effort: str | None = None,
    text: str,
    fresh_text: str | None = None,
    tool_free: bool = False,
    tool_ceiling: frozenset[str] | None = None,
    interrupted: Callable[[], bool],
    images: list[dict[str, Any]] | None = None,
    pool: AcpSessionPool | None = None,
) -> AsyncGenerator[dict[str, Any], None]:
    task = request.task
    workspace = validate_role_task_binding(
        request,
        session,
        engine_id="dsh",
        error_cls=DshError,
        identity_message="DeepSeek Harness (DSH) 角色任务与宿主身份不一致。",
        workspace_message="当前工作区不在任务授权范围内，请重新选择工作区。",
    )
    task.resources.remaining_seconds()
    if interrupted():
        raise asyncio.CancelledError()
    session = replace(
        session,
        metadata={
            **session.metadata,
            "model_name": "auto" if model == "auto" else f"dsh/{model}",
            "_execution_task": task,
        },
    )
    scope = (
        TenantScope(tenant_id=task.tenant_id, actor_id=task.actor_id) if task.tenant_id else None
    )
    ready = backend.inspect_readiness(scope)
    if not ready["available"]:
        raise DshError(ready["reason"])
    effective_context = {k: v for k, v in context.items() if k != "metadata"}
    effective_context.update(session.metadata)
    effective_context["caller_session"] = session
    broker, host_tools = (
        (None, None)
        if tool_free
        else prepare_external_broker(
            stack,
            agent,
            request=request,
            session=session,
            effective_context=effective_context,
            workspace=workspace,
            tool_ceiling=tool_ceiling,
            interrupted=interrupted,
            error_cls=DshError,
        )
    )
    system = _build_dsh_system(
        stack,
        agent,
        request=request,
        session=session,
        context=effective_context,
        workspace=workspace,
        tool_free=tool_free,
        broker=broker,
        writable=bool(task.permissions.writable_roots),
    )
    tool_names = (
        {f"mcp__echo__{name}": broker.skill_name(name) or name for name in broker.catalog.names}
        if broker is not None
        else {}
    )
    turn_text = _append_turn_artifact_note(text, session)
    turn_fresh_text = (
        _append_turn_artifact_note(fresh_text, session) if fresh_text is not None else None
    )
    with execution_request_scope(request), session_scope(session):
        async with _task_deadline(request), contextlib.AsyncExitStack() as lifetime:
            connection = (
                await lifetime.enter_async_context(host_tools.serve()) if host_tools else None
            )
            async with contextlib.aclosing(
                backend.stream_prompt(
                    text=turn_text,
                    fresh_text=turn_fresh_text,
                    system=system,
                    model=model,
                    effort=effort,
                    cwd=workspace,
                    interrupted=interrupted,
                    host_mcp=connection,
                    tool_names=tool_names,
                    images=images,
                    pool=pool,
                    thread_id=task.thread_id,
                )
            ) as events:
                call_inputs: dict[str, dict[str, Any]] = {}
                async for event in events:
                    event = enrich_tool_end_event(
                        event,
                        broker=broker,
                        call_inputs=call_inputs,
                        preview_fn=tool_result_preview,
                    )
                    yield observe_engine_event(event, "dsh", model)


def run_role_sync(
    stack: Any,
    agent: Any,
    goal: str,
    *,
    context: dict[str, Any],
    interrupted: Callable[[], bool],
    tool_ceiling: frozenset[str] | None = None,
    on_event: Callable[[dict[str, Any]], None] | None = None,
) -> str:
    """Run a delegated role inside the existing authenticated task ceiling."""
    parent, session = validate_sync_role_context(
        error_cls=DshError,
        no_loop_error_msg="DSH synchronous roles must be dispatched with asyncio.to_thread",
        missing_context_msg="DeepSeek Harness (DSH) 成员任务缺少宿主执行上下文。",
        identity_mismatch_msg="DeepSeek Harness (DSH) 成员任务的宿主身份不一致。",
    )
    task = parent.task
    if task.parent_task_id is None or task.execution_engine is not None:
        child_id = f"role_{uuid4().hex}"
        task = replace(task, task_id=child_id, thread_id=child_id, parent_task_id=task.task_id)
    task = replace(task, execution_engine="dsh", goal=goal)
    child = replace(
        session,
        thread_id=task.thread_id,
        turn_id=task.task_id,
        agent=agent,
        metadata={**session.metadata, "_execution_task": task},
    )
    request = ExecutionRequest(task, goal)
    capabilities = getattr(agent, "capabilities", None)
    role_model = (
        capabilities.get("dsh_model") if isinstance(capabilities, dict) else None
    ) or getattr(agent, "model", None)
    if role_model == "echo-ai":
        role_model = None
    model = backend.resolve_model(context.get("model_name") or role_model)
    effort = str(context.get("reasoning_effort") or "").strip() or None

    async def run() -> str:
        output: list[str] = []
        tool_inputs: dict[str, dict[str, Any]] = {}
        completed = False
        async with contextlib.aclosing(
            stream_role(
                stack,
                agent,
                request=request,
                session=child,
                context=context,
                model=model,
                effort=effort,
                text=goal,
                tool_free=bool(context.get("direct_conversation_reply"))
                or tool_ceiling == frozenset(),
                tool_ceiling=tool_ceiling,
                interrupted=interrupted,
            )
        ) as events:
            async for event in events:
                if on_event is not None:
                    on_event(event)
                if event.get("type") == "text_delta":
                    if event.get("start_new_segment"):
                        output.append("\n\n")
                    output.append(str(event.get("delta") or ""))
                elif event.get("type") == "react_completed":
                    completed = event.get("success") is True
                elif event.get("type") in {"tool_start", "tool_end"}:
                    call_id = str(event.get("tool_call_id") or "")
                    starting = event["type"] == "tool_start"
                    if starting:
                        tool_inputs[call_id] = event.get("input_preview") or {}
                    emit = context.get("event_emitter")
                    if callable(emit):
                        emit(
                            {
                                "type": "sub_tool_start" if starting else "sub_tool_end",
                                "name": event.get("tool_name", "tool"),
                                "skill": event.get("tool_name", "tool"),
                                "tool_call_id": call_id,
                                "status": (
                                    "started"
                                    if starting
                                    else ("success" if event.get("success") else "error")
                                ),
                                "args": tool_inputs.get(call_id, {}),
                                "output_preview": event.get("output_preview"),
                            }
                        )
                    if not starting:
                        tool_inputs.pop(call_id, None)
        if not completed or not "".join(output).strip():
            raise DshError("DeepSeek Harness (DSH) 成员任务没有完成回答。")
        return "".join(output).strip()

    try:
        return asyncio.run(run())
    except asyncio.CancelledError as exc:
        from runtime.safety.approval.cancellation import OperationCancelled

        raise OperationCancelled("DSH member execution cancelled") from exc


__all__ = ["run_role_sync", "stream_role"]
