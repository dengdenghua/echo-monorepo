"""Echo task projection and bounded recovery over Agent TaskSupervisor.

Echo Agent remains the task lifecycle authority. Echo OS only presents a
bounded, device-owner view and joins system capability activity through the
stable contract ``capability intentId == Agent task_id``.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, Query

from appliance._task_projection_actions import register_task_action_routes
from appliance._task_projection_view import (
    _ACTIVE,
    _AGENT_ID,
    _AGENT_INTERNAL_BASE_URL,
    _FAILED,
    _RERUN_KINDS,
    _RERUN_MAX_PROMPT_CHARS,
    _TERMINAL,
    TASK_PROJECTION_SCHEMA,
    TaskRerunRequest,
    TaskResumeExecutionRequest,
    TaskTakeoverRequest,
    _approval_expired,
    _approval_expiry,
    _audit_activity,
    _can_rerun,
    _counts,
    _execution_recovery,
    _number,
    _optional_text,
    _project_task,
    _record_task_action,
    _require_task,
    _result_artifacts,
    _runtime_groups,
    _status_rank,
    _task_progress,
    _task_visible,
    _text,
)
from appliance.audit import ApplianceAudit
from appliance.security import ApplianceAuthenticator, resolve_authenticator
from appliance.task_changes import register_task_changes_routes
from appliance.task_file_changes import register_task_file_changes_routes


def create_task_projection_router(
    *,
    supervisor: Any = None,
    realtime_gateway: Any = None,
    audit: ApplianceAudit | None = None,
    jwt_secret: str | None = None,
    authenticator: ApplianceAuthenticator | None = None,
    organization_service: Callable[[], Any] | None = None,
) -> APIRouter:
    require_auth = resolve_authenticator(
        jwt_secret=jwt_secret, authenticator=authenticator
    ).dependency()
    router = APIRouter(
        prefix="/api/appliance/tasks",
        tags=["appliance", "tasks"],
        dependencies=[Depends(require_auth)],
    )
    register_task_changes_routes(
        router,
        require_auth=require_auth,
        get_task=lambda task_id, actor: _require_task(supervisor, task_id, actor=actor),
        organization_service=organization_service,
        verify_audit=lambda: _audit_activity(audit),
    )
    register_task_file_changes_routes(
        router,
        require_auth=require_auth,
        get_task=lambda task_id, actor: _require_task(supervisor, task_id, actor=actor),
        realtime_gateway=realtime_gateway,
    )

    @router.get("")
    def list_tasks(
        status: str | None = Query(default=None, max_length=32),
        limit: int = Query(default=100, ge=1, le=200),
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        activity_by_task, audit_integrity = _audit_activity(audit)
        if supervisor is None or getattr(supervisor, "store", None) is None:
            return {
                "schema": TASK_PROJECTION_SCHEMA,
                "available": False,
                "generatedAt": datetime.now(UTC).isoformat(),
                "counts": _counts([]),
                "auditIntegrity": audit_integrity,
                "tasks": [],
            }

        records = supervisor.store.list(limit=1_000, include_unowned=True)
        projected = [
            _project_task(
                record,
                activity_by_task.get(str(record.task_id), []),
                realtime_gateway,
            )
            for record in records
            if _task_visible(record, actor)
        ]
        if status:
            projected = [task for task in projected if task["status"] == status]
        projected.sort(
            key=lambda task: str(task.get("updatedAt") or task.get("startedAt") or ""),
            reverse=True,
        )
        projected.sort(key=_status_rank)
        counts = _counts(projected)
        projected = projected[:limit]
        return {
            "schema": TASK_PROJECTION_SCHEMA,
            "available": True,
            "generatedAt": datetime.now(UTC).isoformat(),
            "counts": counts,
            "auditIntegrity": audit_integrity,
            "tasks": projected,
        }

    @router.get("/{task_id}")
    def task_detail(task_id: str, actor: str = Depends(require_auth)) -> dict[str, Any]:
        task = _require_task(supervisor, task_id, actor=actor)
        activity_by_task, audit_integrity = _audit_activity(audit)
        return {
            "schema": "echo.task_projection.detail.v1",
            "generatedAt": datetime.now(UTC).isoformat(),
            "auditIntegrity": audit_integrity,
            "task": _project_task(
                task,
                activity_by_task.get(str(task.task_id), []),
                realtime_gateway,
            ),
        }

    register_task_action_routes(
        router,
        require_auth=require_auth,
        supervisor=supervisor,
        realtime_gateway=realtime_gateway,
        audit=audit,
    )
    return router


__all__ = [
    "TASK_PROJECTION_SCHEMA",
    "TaskRerunRequest",
    "TaskResumeExecutionRequest",
    "TaskTakeoverRequest",
    "create_task_projection_router",
]
