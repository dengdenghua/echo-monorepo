"""CodeBuddy role execution through the same authenticated host-tool broker as OpenCode."""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import AsyncGenerator, Callable
from dataclasses import replace
from typing import Any
from uuid import uuid4

from runtime.execution import codebuddy_backend as backend
from runtime.execution.acp_session_pool import AcpSessionPool
from runtime.execution.codebuddy_events import tool_result_preview
from runtime.execution.engine_observations import observe_engine_event
from runtime.execution.external_role_host import (
    append_turn_artifact_note as _append_turn_artifact_note,
)
from runtime.execution.external_role_host import (
    build_external_role_system,
    enrich_tool_end_event,
    prepare_external_broker,
    validate_role_task_binding,
)
from runtime.execution.opencode_roles import _task_deadline
from runtime.execution.request import (
    ExecutionRequest,
    current_execution_request,
    execution_request_scope,
)
from runtime.platform.process.session import Session, current_session, session_scope
from runtime.safety.auth.scope import TenantScope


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
        engine_id="codebuddy",
        error_cls=backend.CodeBuddyError,
        identity_message="CodeBuddy 角色任务与宿主身份不一致。",
        workspace_message="当前工作区不在任务授权范围内，请重新选择工作区。",
    )
    task.resources.remaining_seconds()
    if interrupted():
        raise asyncio.CancelledError()
    # Host-resolved model ownership follows tools and nested text helpers.
    session = replace(
        session,
        metadata={
            **session.metadata,
            "model_name": "auto" if model == "auto" else f"codebuddy/{model}",
            "_execution_task": task,
        },
    )
    scope = (
        TenantScope(tenant_id=task.tenant_id, actor_id=task.actor_id) if task.tenant_id else None
    )
    ready = backend.inspect_readiness(scope)
    if not ready["available"]:
        raise backend.CodeBuddyError(ready["reason"])
    # Host metadata wins over all serializable caller inputs.
    effective_context = {k: v for k, v in context.items() if k != "metadata"}
    effective_context.update(session.metadata)
    effective_context["caller_session"] = session
    extra_stable: list[tuple[str, str]] = [
        (
            "engine_directives",
            "你是 Echo 当前选定的角色，由官方 CodeBuddy 引擎执行。"
            "保持角色、记忆和明确选中的技能指令；不要使用 CodeBuddy 内置子代理或额外插件。"
            "需要团队委派时，仅使用宿主实际提供的委派工具，并以工具返回的成员结果为依据。",
        )
    ]
    broker = None
    host_tools = None
    if tool_free:
        extra_stable.append(
            (
                "tool_policy",
                "仅给出当前任务要求的回复，遵循指定的格式、语言和长度，不调用任何工具。",
            )
        )
    else:
        broker, host_tools = prepare_external_broker(
            stack,
            agent,
            request=request,
            session=session,
            effective_context=effective_context,
            workspace=workspace,
            tool_ceiling=tool_ceiling,
            interrupted=interrupted,
            error_cls=backend.CodeBuddyError,
        )
        extra_stable.append(
            (
                "tool_policy",
                "mcp__echo__ 开头的工具来自当前角色的授权目录。文件、终端、浏览器和桌面操作"
                "只能通过实际公布的工具完成。宿主权限、拒绝和审批结论具有最终效力。"
                "技能文档和历史记录可能使用其他客户端的 MCP 名称；只能选本轮工具目录中的完整名称，"
                "不得直接照抄文档中的 mcp__blender_official__ 等名称或编造插件入口。"
                "CodeBuddy 原生 Skill、ToolSearch、Bash 和 Agent 不是 Echo 宿主工具；"
                "读取技能、查找能力和执行命令均应使用本轮实际公布的宿主工具。"
                "某个工具连接失败不代表其他客户端的同名工具可用；无法恢复时应说明缺失的依赖。"
                "调研时使用网页工具并附真实来源；无法验证的内容须标明。直接完成需求，不要只给计划。",
            )
        )
        if "call_agent" in broker.catalog.names:
            extra_stable.append(
                (
                    "delegation_policy",
                    "当前委派工具名是 mcp__echo__call_agent（技能文档中简称 call_agent）。"
                    "必须通过原生工具调用通道调用，并等待实际返回；"
                    "在正文输出 DSML/XML 调用文本不会执行工具，不代表委派成功。",
                )
            )
        extra_stable.append(
            (
                "write_policy",
                "本轮可执行宿主已授权的写入工具，以执行器校验为准。这不是 CodeBuddy Plan Mode。"
                if task.permissions.writable_roots
                else "本轮只读，不得写入。",
            )
        )
    extra_stable.append(
        (
            "artifact_preview",
            "已成功生成的工作区图片可用 Markdown 图片语法展示，例如"
            " ![预览](output/final/preview.png)，路径必须对应实际产物。"
            "展示由 Echo 的当前会话产物接口完成，无需再次直接读取 AppData 文件；"
            "文件读取被拒绝不代表产物预览不可用，也不代表已完成视觉检查。",
        )
    )
    system = build_external_role_system(
        agent,
        context=effective_context,
        goal=request.instruction,
        registry=stack.executor.registry,
        extra_stable=extra_stable,
        volatile_sections=(
            ("workspace", f"当前工作区：{workspace}。历史权限说明不代表当前状态。"),
        ),
    )
    turn_text = _append_turn_artifact_note(text, session)
    turn_fresh_text = (
        _append_turn_artifact_note(fresh_text, session) if fresh_text is not None else None
    )
    prompt_text = (
        turn_text
        if pool is not None
        else (turn_fresh_text if turn_fresh_text is not None else turn_text)
    )
    with execution_request_scope(request), session_scope(session):
        async with _task_deadline(request), contextlib.AsyncExitStack() as lifetime:
            connection = (
                await lifetime.enter_async_context(host_tools.serve()) if host_tools else None
            )
            async with contextlib.aclosing(
                backend.stream_prompt(
                    text=prompt_text,
                    fresh_text=turn_fresh_text,
                    system=system,
                    model=model,
                    cwd=workspace,
                    reasoning_effort=effort or context.get("codebuddy_effort"),
                    autocompact=context.get("codebuddy_autocompact"),
                    interrupted=interrupted,
                    host_mcp=connection,
                    images=images,
                    pool=pool,
                    thread_id=task.thread_id,
                    tool_names={
                        f"mcp__echo__{name}": broker.skill_name(name) or name
                        for name in broker.catalog.names
                    }
                    if broker
                    else {},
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
                    yield observe_engine_event(event, "codebuddy", model)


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
    except RuntimeError:  # intentional: No running loop is the required synchronous dispatch state.
        pass
    else:
        raise RuntimeError("CodeBuddy synchronous roles must be dispatched with asyncio.to_thread")
    parent = current_execution_request()
    session = current_session()
    if parent is None or session is None:
        raise backend.CodeBuddyError("CodeBuddy 成员任务缺少宿主执行上下文。")
    if parent.task.actor_id != session.actor or parent.task.tenant_id != session.metadata.get(
        "tenant_id"
    ):
        raise backend.CodeBuddyError("CodeBuddy 成员任务的宿主身份不一致。")
    # A bridge may already have allocated the child; direct team fanout has
    # not. Never reuse a parent's engine session as a member conversation.
    task = parent.task
    if task.parent_task_id is None or task.execution_engine is not None:
        child_id = f"role_{uuid4().hex}"
        task = replace(task, task_id=child_id, thread_id=child_id, parent_task_id=task.task_id)
    task = replace(task, execution_engine="codebuddy", goal=goal)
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
        capabilities.get("codebuddy_model") if isinstance(capabilities, dict) else None
    ) or getattr(agent, "model", None)
    if role_model == "echo-ai":
        role_model = None
    model = backend.resolve_model(context.get("model_name") or role_model)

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
                    report_usage = context.get("record_project_usage")
                    if callable(report_usage):
                        report_usage(
                            {
                                "governance": {
                                    "root_id": task.task_id,
                                    "cost_usd": (event.get("completion_receipt") or {}).get("cost"),
                                }
                            }
                        )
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
                                "status": "started"
                                if starting
                                else "success"
                                if event.get("success")
                                else "error",
                                "args": tool_inputs.get(call_id, {}),
                                "output_preview": event.get("output_preview"),
                            }
                        )
                    if not starting:
                        tool_inputs.pop(call_id, None)
                    notify = context.get("emit_tool_event")
                    if callable(notify):
                        notify(
                            tool_name=event.get("tool_name", "tool"),
                            status=(
                                "started"
                                if event["type"] == "tool_start"
                                else ("completed" if event.get("success") else "failed")
                            ),
                            input_preview=event.get("input_preview"),
                            output_preview=event.get("output_preview"),
                            payload={
                                "execution_engine": "codebuddy",
                                "tool_call_id": event.get("tool_call_id"),
                            },
                        )
        if not completed or not "".join(output).strip():
            raise backend.CodeBuddyError("CodeBuddy 成员任务没有完成回答。")
        return "".join(output).strip()

    try:
        return asyncio.run(run())
    except asyncio.CancelledError as exc:
        # The worker interface uses ordinary host exceptions; leaking an
        # asyncio BaseException through Future.result would bypass its
        # structured failure/cleanup handlers and cancel a sibling collector.
        from runtime.safety.approval.cancellation import OperationCancelled

        raise OperationCancelled("CodeBuddy member execution cancelled") from exc
