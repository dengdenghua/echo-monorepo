"""Shared host binding, broker setup, and prompt assembly for external engine role runners."""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from runtime.execution.request import ExecutionRequest, current_execution_request
from runtime.execution.tool_engine.role_instructions import compose_role_instructions
from runtime.platform.context.stable_prompt import StablePromptBuilder
from runtime.platform.process.session import Session, current_session


def append_turn_artifact_note(prompt: str, session: Session) -> str:
    """Append the turn artifact output directory hint when configured."""
    output_root = session.metadata.get("_artifact_output_root")
    if not output_root or not prompt:
        return prompt
    return f"{prompt}\n\n[本轮文件产物输出目录：{output_root}]"


def validate_role_task_binding(
    request: ExecutionRequest,
    session: Session,
    *,
    engine_id: str,
    error_cls: type[Exception],
    identity_message: str,
    workspace_message: str,
) -> Path:
    """Verify engine/actor/tenant/thread/turn binding and read-authorized workspace."""
    task = request.task
    if (
        task.execution_engine != engine_id
        or task.actor_id != session.actor
        or task.tenant_id != session.metadata.get("tenant_id")
        or task.thread_id != session.thread_id
        or task.task_id != session.turn_id
    ):
        raise error_cls(identity_message)
    workspace = Path(str(session.metadata.get("workspace_path") or ""))
    if not workspace.is_absolute() or not task.permissions.allows_read(workspace):
        raise error_cls(workspace_message)
    return workspace


def prepare_external_broker(
    stack: Any,
    agent: Any,
    *,
    request: ExecutionRequest,
    session: Session,
    effective_context: dict[str, Any],
    workspace: Path,
    tool_ceiling: frozenset[str] | None,
    interrupted: Callable[[], bool],
    error_cls: type[Exception],
    max_tools: int = 128,
) -> tuple[Any, Any]:
    """Construct the host tool broker and MCP bridge for an external engine turn."""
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
            raise error_cls("自动审批缺少审核模型，请选择其他权限模式。")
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
        max_tools=max_tools,
        tool_ceiling=tool_ceiling,
    )
    return broker, HostMCPBridge(broker, request, session)


def build_external_role_system(
    agent: Any,
    *,
    context: dict[str, Any],
    goal: str,
    registry: Any,
    extra_stable: Sequence[tuple[str, str]] = (),
    volatile_sections: Sequence[tuple[str, str]] = (),
) -> str:
    """Assemble an external-engine system prompt with cache-stable section ordering."""
    base = compose_role_instructions(
        agent,
        context=context,
        goal=goal,
        registry=registry,
    )
    builder = StablePromptBuilder()
    builder.add_stable("role_instructions", base)
    for label, text in extra_stable:
        builder.add_stable(label, text)
    for label, text in volatile_sections:
        builder.add_volatile(label, text)
    stable_text, volatile_text = builder.compose()
    if volatile_text:
        return f"{stable_text}\n\n{volatile_text}" if stable_text else volatile_text
    return stable_text


def enrich_tool_end_event(
    event: dict[str, Any],
    *,
    broker: Any | None,
    call_inputs: dict[str, dict[str, Any]],
    preview_fn: Callable[[Any], Any],
) -> dict[str, Any]:
    """Track tool inputs and attach authoritative broker output receipts on tool_end."""
    call_id = str(event.get("tool_call_id") or "")
    event_type = event.get("type")
    if event_type == "tool_start":
        call_inputs[call_id] = event.get("input_preview") or {}
        return event
    if event_type == "tool_end" and broker is not None:
        receipt = broker.completed_result(
            str(event.get("tool_name") or ""),
            call_inputs.pop(call_id, {}),
        )
        if receipt is not None:
            return {
                **event,
                "success": receipt["success"],
                "status": "success" if receipt["success"] else "error",
                "output_preview": preview_fn(receipt["contentItems"]),
            }
    return event


def validate_sync_role_context(
    *,
    error_cls: type[Exception],
    no_loop_error_msg: str,
    missing_context_msg: str,
    identity_mismatch_msg: str,
) -> tuple[ExecutionRequest, Session]:
    """Validate that a synchronous delegated role call is inside an active host scope."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:  # noqa: BLE001 — expected when no event loop is running in sync worker
        pass
    else:
        raise RuntimeError(no_loop_error_msg)
    parent = current_execution_request()
    session = current_session()
    if parent is None or session is None:
        raise error_cls(missing_context_msg)
    if parent.task.actor_id != session.actor or parent.task.tenant_id != session.metadata.get(
        "tenant_id"
    ):
        raise error_cls(identity_mismatch_msg)
    return parent, session


__all__ = [
    "append_turn_artifact_note",
    "build_external_role_system",
    "enrich_tool_end_event",
    "prepare_external_broker",
    "validate_role_task_binding",
    "validate_sync_role_context",
]
