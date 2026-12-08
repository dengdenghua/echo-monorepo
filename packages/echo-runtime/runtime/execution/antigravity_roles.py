"""Google Antigravity CLI role execution through Echo's authenticated host-tool broker."""

from __future__ import annotations

import asyncio
import contextlib
import time
from collections.abc import AsyncGenerator, Callable
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

from runtime.execution import antigravity_backend as backend
from runtime.execution.antigravity_events import AntigravityError
from runtime.execution.codebuddy_events import tool_result_preview
from runtime.execution.engine_observations import observe_engine_event
from runtime.execution.opencode_roles import _task_deadline
from runtime.execution.request import (
    ExecutionRequest,
    current_execution_request,
    execution_request_scope,
)
from runtime.platform.process.session import Session, current_session, session_scope
from runtime.safety.auth.scope import TenantScope


def _build_antigravity_system(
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
    from runtime.execution.tool_engine.role_instructions import compose_role_instructions

    system = compose_role_instructions(
        agent,
        context=context,
        goal=request.instruction,
        registry=stack.executor.registry,
    )
    system += (
        "\n你是 Echo 当前选定的角色，由 Antigravity CLI (agy) 引擎执行。"
        "保持角色、记忆和明确选中的技能指令；"
        "需要团队委派时，仅使用宿主实际提供的委派工具，并以工具返回的成员结果为依据。"
    )
    if tool_free:
        system += "\n仅给出当前任务要求的回复，遵循指定的格式、语言和长度，不调用任何工具。"
    else:
        system += (
            "\nmcp_echo_ 开头的工具来自当前角色的 Echo 宿主授权目录。"
            "宿主权限、拒绝和审批结论具有最终效力。无法恢复的依赖应明确说明。"
        )
        has_parallel = broker is not None and "call_agent_parallel" in broker.catalog.names
        has_single = broker is not None and "call_agent" in broker.catalog.names
        if has_parallel or has_single:
            tool_list = " / ".join(
                name
                for name, enabled in (("call_agent_parallel", has_parallel), ("call_agent", has_single))
                if enabled
            )
            parallel_hint = (
                '多个并行子任务调用 call_agent_parallel（参数 specs=[{"agent_id": "<虚拟角色名>", "prompt": "<具体任务>"}, ...]），'
                if has_parallel
                else ""
            )
            single_hint = (
                "单个子任务调用 call_agent（参数 agent_id 与 prompt）；"
                if has_single
                else ""
            )
            system += (
                f"\n当前单聊子代理委派工具在 Echo MCP 服务中注册为 {tool_list}"
                f"（调用时使用实际工具名 {tool_list}，不要加 mcp_echo_ 前缀）。"
                "当用户要求派发子代理、并行调研、拆分多角色审查或同时执行多个子任务时，"
                f"必须优先调用 Echo 宿主工具：{parallel_hint}{single_hint}"
                "严禁改用 Antigravity 内置隐藏子代理工具（只有 Echo 工具会在工作台展示子代理卡片与实时过程）。"
                "单聊子代理必须使用贴合子任务职责的简明虚拟角色名（匹配当前对话语言，如中文任务用「依赖审计」「文档调研」「安全审查」，英文任务用 deps-auditor、docs-analyst，或用 explorer、researcher、reviewer、debugger），"
                "严禁传入已注册角色成员（如 eve、kane、zero、luna 等）。"
                "必须通过真实工具调用执行并等待返回，不得只在正文输出模拟调用文本。"
            )
        system += (
            "\n本轮可执行宿主已授权的写入工具，以执行器校验为准。"
            if writable
            else "\n本轮只读，不得写入。"
        )
    system += f"\n当前工作区：{workspace}。历史权限说明不代表当前状态。"
    system += (
        "\n已成功生成的工作区图片可用 Markdown 图片语法展示（如 ![预览](output/final/preview.png)）。"
    )
    return system


def _append_turn_artifact_note(prompt: str, session: Session) -> str:
    output_root = session.metadata.get("_artifact_output_root")
    if not output_root or not prompt:
        return prompt
    return f"{prompt}\n\n[本轮文件产物输出目录：{output_root}]"


def _prepare_broker(
    stack: Any,
    agent: Any,
    *,
    request: ExecutionRequest,
    session: Session,
    effective_context: dict[str, Any],
    workspace: Path,
    tool_ceiling: frozenset[str] | None,
    interrupted: Callable[[], bool],
) -> tuple[Any, Any]:
    from runtime.execution.tool_engine.host_mcp import HostMCPBridge
    from runtime.execution.tool_engine.host_tool_broker import HostToolBroker
    from runtime.safety.approval.guardian_review import (
        AutoReviewApprovalProvider,
        approval_router_for_stack,
    )
    from runtime.safety.approval.permission_modes import approval_reviewer_for_mode

    task = request.task
    auto_approve = bool(
        task.server_auto_approve
        and task.permissions.approval_policy == "never"
        and task.permissions.permission_mode in {"bypassPermissions", "autoSandbox"}
    )
    provider = task.approval_provider
    if (
        not auto_approve
        and approval_reviewer_for_mode(task.permissions.permission_mode) == "auto_review"
    ):
        router = approval_router_for_stack(stack)
        if router is None:
            raise AntigravityError("自动审批缺少审核模型，请选择其他权限模式。")
        provider = AutoReviewApprovalProvider(
            router,
            user_intent=task.authorization_intent or task.goal,
        )
    broker = HostToolBroker(
        stack,
        agent,
        context=effective_context,
        goal=request.instruction,
        outer_thread_id=task.thread_id,
        outer_turn_id=task.task_id,
        workspace=str(workspace),
        tenant_id=task.tenant_id,
        principal_id=task.actor_id,
        approval_provider=provider,
        is_interrupted=interrupted,
        server_auto_approve=auto_approve,
        max_tools=128,
        tool_ceiling=tool_ceiling,
    )
    return broker, HostMCPBridge(broker, request, session)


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
) -> AsyncGenerator[dict[str, Any], None]:
    task = request.task
    if (
        task.execution_engine != "antigravity"
        or task.actor_id != session.actor
        or task.tenant_id != session.metadata.get("tenant_id")
        or task.thread_id != session.thread_id
        or task.task_id != session.turn_id
    ):
        raise AntigravityError("Antigravity CLI 角色任务与宿主身份不一致。")
    workspace = Path(str(session.metadata.get("workspace_path") or ""))
    if not workspace.is_absolute() or not task.permissions.allows_read(workspace):
        raise AntigravityError("当前工作区不在任务授权范围内，请重新选择工作区。")
    task.resources.remaining_seconds()
    if interrupted():
        raise asyncio.CancelledError()
    stream_meta = {
        **session.metadata,
        "model_name": "auto" if model == "auto" else f"antigravity/{model}",
        "_execution_task": task,
    }
    stream_meta.setdefault("task_id", task.task_id)
    stack_journal = getattr(stack, "journal", None)
    if stack_journal is not None and stream_meta.get("journal") is None:
        stream_meta["journal"] = stack_journal
    session = replace(session, metadata=stream_meta)
    scope = (
        TenantScope(tenant_id=task.tenant_id, actor_id=task.actor_id) if task.tenant_id else None
    )
    ready = backend.inspect_readiness(scope)
    if not ready["available"]:
        raise AntigravityError(ready["reason"])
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
    system = _build_antigravity_system(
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
        {f"mcp_echo_{name}": broker.skill_name(name) or name for name in broker.catalog.names}
        if broker is not None
        else {}
    )
    turn_text = _append_turn_artifact_note(
        fresh_text if fresh_text is not None else text,
        session,
    )
    with execution_request_scope(request), session_scope(session):
        async with _task_deadline(request), contextlib.AsyncExitStack() as lifetime:
            connection = (
                await lifetime.enter_async_context(host_tools.serve()) if host_tools else None
            )
            async with contextlib.aclosing(
                backend.stream_prompt(
                    text=turn_text,
                    system=system,
                    model=model,
                    effort=effort,
                    interrupted=interrupted,
                    host_mcp=connection,
                    tool_names=tool_names,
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
                    yield observe_engine_event(event, "antigravity", model)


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
    try:
        asyncio.get_running_loop()
    except RuntimeError:  # noqa: BLE001 — expected when no event loop is running in sync worker
        pass
    else:
        raise RuntimeError(
            "Antigravity synchronous roles must be dispatched with asyncio.to_thread"
        )
    parent = current_execution_request()
    session = current_session()
    if parent is None or session is None:
        raise AntigravityError("Antigravity CLI 成员任务缺少宿主执行上下文。")
    if parent.task.actor_id != session.actor or parent.task.tenant_id != session.metadata.get(
        "tenant_id"
    ):
        raise AntigravityError("Antigravity CLI 成员任务的宿主身份不一致。")
    task = parent.task
    outer_task_id = session.metadata.get("task_id") or parent.task.task_id
    if task.parent_task_id is None or task.execution_engine is not None:
        child_id = f"role_{uuid4().hex}"
        task = replace(task, task_id=child_id, thread_id=child_id, parent_task_id=task.task_id)
    task = replace(task, execution_engine="antigravity", goal=goal)
    child_meta = {
        **session.metadata,
        "_execution_task": task,
        "task_id": outer_task_id,
    }
    stack_journal = child_meta.get("journal") or getattr(stack, "journal", None)
    if stack_journal is not None:
        child_meta["journal"] = stack_journal
    if context.get("requested_agent_id") and not child_meta.get("subagent_agent_id"):
        child_meta["subagent_agent_id"] = str(context["requested_agent_id"])
    if context.get("parent_tool_use_id") and not child_meta.get("_active_parent_tool_use_id"):
        child_meta["_active_parent_tool_use_id"] = str(context["parent_tool_use_id"])
    child = replace(
        session,
        thread_id=task.thread_id,
        turn_id=task.task_id,
        agent=agent,
        metadata=child_meta,
    )
    request = ExecutionRequest(task, goal)
    capabilities = getattr(agent, "capabilities", None)
    role_model = (
        capabilities.get("antigravity_model") if isinstance(capabilities, dict) else None
    ) or getattr(agent, "model", None)
    if role_model == "echo-ai":
        role_model = None
    model = backend.resolve_model(
        context.get("model_name") or session.metadata.get("model_name") or role_model
    )
    effort = str(context.get("reasoning_effort") or "").strip() or None

    async def run() -> str:
        from runtime.execution.suckers._ephemeral_events import _emit_sub_tool_event

        output: list[str] = []
        tool_inputs: dict[str, dict[str, Any]] = {}
        tool_started_at: dict[str, float] = {}
        tool_iteration = 0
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
                    tool_name = str(event.get("tool_name") or "tool")
                    starting = event["type"] == "tool_start"
                    if starting:
                        tool_iteration += 1
                        tool_started_at[call_id] = time.monotonic()
                        tool_inputs[call_id] = event.get("input_preview") or {}
                        duration_ms: int | None = None
                    else:
                        started_t = tool_started_at.pop(call_id, None)
                        duration_ms = (
                            max(0, int((time.monotonic() - started_t) * 1000))
                            if started_t is not None
                            else None
                        )
                    args_snapshot = tool_inputs.get(call_id, {})
                    with session_scope(child):
                        _emit_sub_tool_event(
                            "sub_tool_start" if starting else "sub_tool_end",
                            role_id=str(getattr(agent, "agent_id", "") or "agent"),
                            tool_call=SimpleNamespace(
                                id=call_id,
                                name=tool_name,
                                input=args_snapshot,
                            ),
                            iteration=tool_iteration,
                            output=event.get("output_preview"),
                            is_error=not bool(event.get("success", True)),
                            duration_ms=duration_ms,
                        )
                    emit = context.get("event_emitter")
                    if callable(emit):
                        emit(
                            {
                                "type": "sub_tool_start" if starting else "sub_tool_end",
                                "name": tool_name,
                                "skill": tool_name,
                                "tool_call_id": call_id,
                                "status": (
                                    "started"
                                    if starting
                                    else ("success" if event.get("success") else "error")
                                ),
                                "args": args_snapshot,
                                "output_preview": event.get("output_preview"),
                            }
                        )
                    if not starting:
                        tool_inputs.pop(call_id, None)
        if not completed or not "".join(output).strip():
            raise AntigravityError("Antigravity CLI 成员任务没有完成回答。")
        return "".join(output).strip()

    try:
        return asyncio.run(run())
    except asyncio.CancelledError as exc:
        from runtime.safety.approval.cancellation import OperationCancelled

        raise OperationCancelled("Antigravity member execution cancelled") from exc
