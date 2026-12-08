"""Custom ACP role execution through Echo's authenticated host-tool broker."""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import AsyncGenerator, Callable
from dataclasses import replace
from pathlib import Path
from typing import Any
from uuid import uuid4

from runtime.execution import acp_custom_backend as backend
from runtime.execution.acp_custom_backend import CustomAcpError
from runtime.execution.acp_session_pool import AcpSessionPool
from runtime.execution.codebuddy_events import tool_result_preview
from runtime.execution.dsh_roles import _prepare_broker
from runtime.execution.engine_observations import observe_engine_event
from runtime.execution.opencode_roles import _task_deadline
from runtime.execution.request import (
    ExecutionRequest,
    current_execution_request,
    execution_request_scope,
)
from runtime.execution.tool_engine.role_instructions import compose_role_instructions
from runtime.platform.process.session import Session, current_session, session_scope
from runtime.safety.auth.scope import TenantScope


def _build_acp_system(
    stack: Any,
    agent: Any,
    *,
    request: ExecutionRequest,
    session: Session,
    context: dict[str, Any],
    workspace: Path,
    tool_free: bool,
    writable: bool,
) -> str:
    system = compose_role_instructions(
        agent,
        context=context,
        goal=request.instruction,
        registry=stack.executor.registry,
    )
    system += (
        "\n你是 Echo 当前选定的角色，由外部自定义 ACP 引擎执行。"
        "保持角色、记忆和技能指令；工具与审批严格受 Echo 宿主管控。"
    )
    if tool_free:
        system += "\n仅给出当前任务要求的回复，不调用任何工具。"
    else:
        system += "\n本轮可执行宿主已授权的写入工具。" if writable else "\n本轮只读，不得写入。"
    system += f"\n当前工作区：{workspace}。"
    return system


def _append_turn_artifact_note(prompt: str, session: Session) -> str:
    output_root = session.metadata.get("_artifact_output_root")
    if not output_root or not prompt:
        return prompt
    return f"{prompt}\n\n[本轮文件产物输出目录：{output_root}]"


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
    if (
        task.execution_engine != "acp"
        or task.actor_id != session.actor
        or task.tenant_id != session.metadata.get("tenant_id")
        or task.thread_id != session.thread_id
        or task.task_id != session.turn_id
    ):
        raise CustomAcpError("自定义 ACP 角色任务与宿主身份不一致。")
    workspace = Path(str(session.metadata.get("workspace_path") or ""))
    if not workspace.is_absolute() or not task.permissions.allows_read(workspace):
        raise CustomAcpError("当前工作区不在任务授权范围内，请重新选择工作区。")
    task.resources.remaining_seconds()
    if interrupted():
        raise asyncio.CancelledError()
    resolved_selection = backend.resolve_model(model)
    session = replace(
        session,
        metadata={
            **session.metadata,
            "model_name": resolved_selection,
            "_execution_task": task,
        },
    )
    scope = (
        TenantScope(tenant_id=task.tenant_id, actor_id=task.actor_id) if task.tenant_id else None
    )
    ready = backend.inspect_readiness(scope)
    if not ready["available"]:
        raise CustomAcpError(str(ready["reason"] or "自定义 ACP 引擎不可用。"))
    effective_context = {k: v for k, v in context.items() if k != "metadata"}
    effective_context.update(session.metadata)
    effective_context["caller_session"] = session
    broker, host_tools = (
        (None, None)
        if tool_free
        else _prepare_broker(
            stack,
            agent,
            request=request,
            session=session,
            effective_context=effective_context,
            workspace=workspace,
            tool_ceiling=tool_ceiling,
            interrupted=interrupted,
        )
    )
    system = _build_acp_system(
        stack,
        agent,
        request=request,
        session=session,
        context=effective_context,
        workspace=workspace,
        tool_free=tool_free,
        writable=bool(task.permissions.writable_roots),
    )
    tool_names = (
        {f"mcp__echo__{name}": broker.skill_name(name) or name for name in broker.catalog.names}
        if broker is not None
        else {}
    )
    auto_approve = bool(
        task.server_auto_approve
        and task.permissions.approval_policy == "never"
        and task.permissions.permission_mode in {"bypassPermissions", "autoSandbox"}
    )
    if task.permissions.permission_mode == "plan":
        from runtime.safety.approval.approval_gate import AutoDenyProvider

        effective_provider: Any = AutoDenyProvider()
    else:
        effective_provider = (
            broker.approval_provider if broker is not None else task.approval_provider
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
                    model=resolved_selection,
                    effort=effort,
                    cwd=workspace,
                    interrupted=interrupted,
                    host_mcp=connection,
                    tool_names=tool_names,
                    images=images,
                    pool=pool,
                    thread_id=task.thread_id,
                    approval_provider=effective_provider,
                    writable_roots=task.permissions.writable_roots,
                    auto_approve=auto_approve,
                )
            ) as events:
                call_inputs: dict[str, dict[str, Any]] = {}
                async for event in events:
                    call_id = str(event.get("tool_call_id") or "")
                    if event.get("type") == "tool_start":
                        call_inputs[call_id] = event.get("input_preview") or {}
                    elif event.get("type") == "tool_end" and broker is not None:
                        receipt = broker.completed_result(
                            str(event.get("tool_name") or ""), call_inputs.pop(call_id, {})
                        )
                        if receipt is not None:
                            event = {
                                **event,
                                "success": receipt["success"],
                                "status": "success" if receipt["success"] else "error",
                                "output_preview": tool_result_preview(receipt["contentItems"]),
                            }
                    yield observe_engine_event(event, "acp", resolved_selection)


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
    """Run a delegated custom ACP role inside the authenticated host ceiling."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:  # noqa: BLE001
        pass
    else:
        raise RuntimeError("Custom ACP synchronous roles must run via asyncio.to_thread")
    parent = current_execution_request()
    session = current_session()
    if parent is None or session is None:
        raise CustomAcpError("自定义 ACP 成员任务缺少宿主执行上下文。")
    if parent.task.actor_id != session.actor or parent.task.tenant_id != session.metadata.get(
        "tenant_id"
    ):
        raise CustomAcpError("自定义 ACP 成员任务的宿主身份不一致。")
    task = parent.task
    if task.parent_task_id is None or task.execution_engine is not None:
        child_id = f"role_{uuid4().hex}"
        task = replace(task, task_id=child_id, thread_id=child_id, parent_task_id=task.task_id)
    task = replace(task, execution_engine="acp", goal=goal)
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
        capabilities.get("acp_model") if isinstance(capabilities, dict) else None
    ) or getattr(agent, "model", None)
    if role_model == "echo-ai":
        role_model = None
    model = backend.resolve_model(context.get("model_name") or role_model)
    effort = str(context.get("reasoning_effort") or "").strip() or None

    async def run() -> str:
        output: list[str] = []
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
                    output.append(str(event.get("delta") or ""))
                elif event.get("type") == "react_completed":
                    completed = event.get("success") is True
        if not completed or not "".join(output).strip():
            raise CustomAcpError("自定义 ACP 成员任务没有完成回答。")
        return "".join(output).strip()

    try:
        return asyncio.run(run())
    except asyncio.CancelledError as exc:
        from runtime.safety.approval.cancellation import OperationCancelled

        raise OperationCancelled("Custom ACP member execution cancelled") from exc


__all__ = ["run_role_sync", "stream_role"]
