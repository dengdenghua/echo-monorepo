"""Task recovery and rerun action routes for Echo task projection."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request

from appliance._task_projection_view import (
    _AGENT_ID,
    _AGENT_INTERNAL_BASE_URL,
    _RERUN_MAX_PROMPT_CHARS,
    TaskRerunRequest,
    TaskResumeExecutionRequest,
    TaskTakeoverRequest,
    _audit_activity,
    _can_rerun,
    _execution_recovery,
    _optional_text,
    _project_task,
    _record_task_action,
    _require_task,
    _text,
)
from appliance.agent_api.tasks import TaskLeaseConflict, task_lease_health
from appliance.audit import ApplianceAudit
from appliance.security import request_token


def register_task_action_routes(
    router: APIRouter,
    *,
    require_auth: Callable[..., Any],
    supervisor: Any,
    realtime_gateway: Any,
    audit: ApplianceAudit | None,
) -> None:
    """Register takeover, resume-execution, and rerun action routes."""

    @router.post("/{task_id}/takeover")
    def takeover_task(
        task_id: str,
        request: Request,
        body: TaskTakeoverRequest | None = None,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        task = _require_task(supervisor, task_id, actor=actor)
        health = task_lease_health(task)
        if not bool(health.get("can_takeover")):
            raise HTTPException(
                status_code=409,
                detail="task lease is not available for takeover",
            )

        reason = (
            body.reason if body is not None and body.reason else "Echo Task Space recovery takeover"
        )
        metadata = {
            "previousStatus": _text(getattr(task, "status", ""), limit=32),
            "previousLeaseState": _text(health.get("state"), limit=32),
            "reason": reason,
        }
        _record_task_action(
            audit,
            actor=actor,
            task_id=task_id,
            action="task.takeover",
            outcome="attempted",
            metadata=metadata,
        )
        try:
            updated = supervisor.takeover_task(
                task_id,
                by=actor,
                reason=reason,
            )
            if getattr(updated, "kind", None) == "file_organization":
                updated = supervisor.transition(
                    task_id,
                    updated.status,
                    metadata_patch={"file_operation_takeover_token": updated.lease.token},
                )
        except TaskLeaseConflict as exc:
            _record_task_action(
                audit,
                actor=actor,
                task_id=task_id,
                action="task.takeover",
                outcome="conflict",
                metadata={**metadata, "error": "lease_conflict"},
            )
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except ValueError as exc:
            _record_task_action(
                audit,
                actor=actor,
                task_id=task_id,
                action="task.takeover",
                outcome="denied",
                metadata={**metadata, "error": "invalid_task_state"},
            )
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="task not found") from exc

        _record_task_action(
            audit,
            actor=actor,
            task_id=task_id,
            action="task.takeover",
            outcome="succeeded",
            metadata={
                **metadata,
                "nextStatus": _text(getattr(updated, "status", ""), limit=32),
            },
        )
        activity_by_task, audit_integrity = _audit_activity(audit)
        return {
            "schema": "echo.task_action.v1",
            "action": "takeover",
            "requiresWorkspaceResume": True,
            "auditIntegrity": audit_integrity,
            "task": _project_task(
                updated,
                activity_by_task.get(str(updated.task_id), []),
                realtime_gateway,
            ),
        }

    @router.post("/{task_id}/resume-execution")
    async def resume_task_execution(
        task_id: str,
        request: Request,
        body: TaskResumeExecutionRequest | None = None,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        task = _require_task(supervisor, task_id, actor=actor)
        recovery = _execution_recovery(task, realtime_gateway)
        if not bool(recovery.get("canStart")):
            raise HTTPException(
                status_code=409,
                detail=str(recovery.get("reason") or "task execution cannot be resumed"),
            )

        body = body or TaskResumeExecutionRequest()
        reason = body.reason or "设备管理员从 Echo 任务空间恢复检查点执行"
        request_id = body.request_id
        action_metadata = {
            "previousStatus": _text(getattr(task, "status", ""), limit=32),
            "checkpointId": recovery.get("checkpointId"),
            "threadId": _optional_text(getattr(task, "thread_id", None), limit=128),
            "requestId": request_id,
            "reason": reason,
        }
        _record_task_action(
            audit,
            actor=actor,
            task_id=task_id,
            action="task.resume_execution",
            outcome="attempted",
            metadata=action_metadata,
        )

        # Agent and Echo routes live in the same ASGI process in both the NAS
        # and native images. Re-enter the public Agent action so its auth,
        # owner isolation and lifecycle contract remain the only authority.
        token = request_token(request)
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        payload: dict[str, Any] = {"reason": reason}
        if request_id:
            payload["requestId"] = request_id
        try:
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=request.app),
                base_url=_AGENT_INTERNAL_BASE_URL,
                timeout=10.0,
            ) as client:
                response = await client.post(
                    f"/api/task-runs/{task_id}/resume-execution",
                    json=payload,
                    headers=headers,
                )
        except httpx.HTTPError as exc:
            _record_task_action(
                audit,
                actor=actor,
                task_id=task_id,
                action="task.resume_execution",
                outcome="failed",
                metadata={**action_metadata, "error": "agent_unreachable"},
            )
            raise HTTPException(
                status_code=503,
                detail="Agent recovery endpoint unavailable",
            ) from exc

        try:
            agent_result = response.json()
        except ValueError:
            agent_result = {}
        if response.status_code >= 400:
            detail = (
                _text(agent_result.get("detail"), limit=300)
                if isinstance(agent_result, dict)
                else ""
            )
            _record_task_action(
                audit,
                actor=actor,
                task_id=task_id,
                action="task.resume_execution",
                outcome="rejected" if response.status_code == 409 else "failed",
                metadata={
                    **action_metadata,
                    "agentStatus": response.status_code,
                    "error": detail or "agent_rejected",
                },
            )
            if response.status_code == 401:
                raise HTTPException(status_code=401, detail="authentication required")
            if response.status_code == 409:
                raise HTTPException(
                    status_code=409,
                    detail=detail or "Agent task state changed",
                )
            raise HTTPException(
                status_code=503,
                detail=detail or "Agent recovery endpoint unavailable",
            )
        if not isinstance(agent_result, dict) or agent_result.get("schema") != (
            "echo.task_run_resume_execution.v1"
        ):
            raise HTTPException(status_code=503, detail="Agent returned an incompatible response")

        _record_task_action(
            audit,
            actor=actor,
            task_id=task_id,
            action="task.resume_execution",
            outcome="accepted",
            metadata={
                **action_metadata,
                "turnId": _optional_text(agent_result.get("turn_id"), limit=128),
                "state": _text(agent_result.get("state"), limit=32),
            },
        )
        updated = _require_task(supervisor, task_id, actor=actor)
        activity_by_task, audit_integrity = _audit_activity(audit)
        thread_id = _optional_text(getattr(updated, "thread_id", None), limit=128)
        return {
            "schema": "echo.task_action.v1",
            "action": "resume_execution",
            "state": _text(agent_result.get("state"), limit=32),
            "turnId": _optional_text(agent_result.get("turn_id"), limit=128),
            "requestId": _optional_text(agent_result.get("request_id"), limit=96),
            "threadPath": (f"/workspace/realtime/{thread_id}" if thread_id is not None else None),
            "auditIntegrity": audit_integrity,
            "task": _project_task(
                updated,
                activity_by_task.get(str(updated.task_id), []),
                realtime_gateway,
            ),
        }

    @router.post("/{task_id}/rerun")
    async def rerun_task(
        task_id: str,
        request: Request,
        body: TaskRerunRequest | None = None,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        """Start the same goal again as a new background task.

        Offered when a task ended, typically because its approval ran out
        with the task's time limit. The new run gets a fresh thread and its
        own approval window; the old task and its audit trail stay as they are.
        """

        task = _require_task(supervisor, task_id, actor=actor)
        if actor != "local:admin" and getattr(task, "owner_id", None) != actor:
            raise HTTPException(status_code=404, detail="task not found")
        status = _text(getattr(task, "status", ""), limit=32)
        if not _can_rerun(task, status):
            raise HTTPException(status_code=409, detail="这个任务当前不能重新运行")
        metadata = getattr(task, "metadata", {})
        if not isinstance(metadata, dict):
            metadata = {}
        goal = str(getattr(task, "goal", "") or "").strip()[:_RERUN_MAX_PROMPT_CHARS]
        raw_agent = str(metadata.get("agent_id") or "").strip()
        agent_id = raw_agent if _AGENT_ID.fullmatch(raw_agent) else None
        reason = (body.reason if body else None) or "设备管理员从 Echo 重新运行任务"
        action_metadata = {
            "previousStatus": status,
            "approvalExpired": metadata.get("approval_hold_outcome") == "timeout",
            "agentId": agent_id,
            "reason": reason,
        }
        _record_task_action(
            audit,
            actor=actor,
            task_id=task_id,
            action="task.rerun",
            outcome="attempted",
            metadata=action_metadata,
        )

        token = request_token(request)
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        payload: dict[str, Any] = {"prompt": goal}
        if agent_id:
            payload["agentId"] = agent_id
        try:
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=request.app),
                base_url=_AGENT_INTERNAL_BASE_URL,
                timeout=30.0,
            ) as client:
                response = await client.post("/api/task-runs/start", json=payload, headers=headers)
        except httpx.HTTPError as exc:
            _record_task_action(
                audit,
                actor=actor,
                task_id=task_id,
                action="task.rerun",
                outcome="failed",
                metadata={**action_metadata, "error": "agent_unreachable"},
            )
            raise HTTPException(status_code=503, detail="Agent 暂时不可用，请稍后再试") from exc

        try:
            agent_result = response.json()
        except ValueError:
            agent_result = {}
        if response.status_code >= 400 or not isinstance(agent_result, dict):
            detail = (
                _text(agent_result.get("detail"), limit=300)
                if isinstance(agent_result, dict)
                else ""
            )
            _record_task_action(
                audit,
                actor=actor,
                task_id=task_id,
                action="task.rerun",
                outcome="rejected" if response.status_code == 409 else "failed",
                metadata={
                    **action_metadata,
                    "agentStatus": response.status_code,
                    "error": detail or "agent_rejected",
                },
            )
            if response.status_code == 401:
                raise HTTPException(status_code=401, detail="authentication required")
            if response.status_code == 409:
                raise HTTPException(status_code=409, detail=detail or "Agent 拒绝了这次运行")
            raise HTTPException(status_code=503, detail="Agent 暂时不可用，请稍后再试")
        new_thread_id = _optional_text(agent_result.get("thread_id"), limit=128)
        if agent_result.get("schema") != "echo.task_run_start.v1" or not new_thread_id:
            raise HTTPException(status_code=503, detail="Agent returned an incompatible response")

        _record_task_action(
            audit,
            actor=actor,
            task_id=task_id,
            action="task.rerun",
            outcome="accepted",
            metadata={
                **action_metadata,
                "threadId": new_thread_id,
                "turnId": _optional_text(agent_result.get("turn_id"), limit=128),
            },
        )
        _activity, audit_integrity = _audit_activity(audit)
        return {
            "schema": "echo.task_action.v1",
            "action": "rerun",
            "previousTaskId": task_id,
            "state": _text(agent_result.get("state"), limit=32),
            "threadId": new_thread_id,
            "turnId": _optional_text(agent_result.get("turn_id"), limit=128),
            "threadPath": f"/workspace/realtime/{new_thread_id}",
            "auditIntegrity": audit_integrity,
        }
