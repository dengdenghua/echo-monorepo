"""Unified cross-device task dispatch, status, approval, and recovery API."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

try:
    from fastapi import APIRouter, Depends, HTTPException, Query, Request
    from pydantic import BaseModel, ConfigDict, Field

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    APIRouter = None  # type: ignore[assignment,misc]
    Depends = None  # type: ignore[assignment,misc]
    HTTPException = None  # type: ignore[assignment,misc]
    Query = None  # type: ignore[assignment,misc]
    Request = None  # type: ignore[assignment,misc]
    BaseModel = object  # type: ignore[assignment,misc]
    ConfigDict = None  # type: ignore[assignment,misc]
    Field = None  # type: ignore[assignment,misc]

from runtime.execution.action_verifier import FileExistsVerifier
from runtime.execution.durable_task_pipeline import DURABLE_TASK_SCHEMA, DurableTaskPipeline
from runtime.platform.process.paths import app_paths
from runtime.sensing._fastapi_guard import require_fastapi


class _DispatchBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    message: str = ""
    goal: str = ""
    title: str = ""
    idempotency_key: str | None = None
    source_device: str = "ios"
    target_device: str = ""
    space_id: str = ""
    deadline_at: str = ""
    approval_policy: Literal["auto_readonly", "draft_for_approval", "ask_before_action"] = (
        "auto_readonly"
    )
    execute_now: bool = True


class _ApproveTaskBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    approved: bool = True


class _RecoverTasksBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    stale_after_seconds: float = 0.0


def _write_dispatch_artifact(record: Any, prompt: str, source_device: str) -> dict[str, Any]:
    out_dir = app_paths().data_dir / "assistant" / "dispatches"
    out_dir.mkdir(parents=True, exist_ok=True)
    artifact_path = out_dir / f"{record.task_id}.md"
    now = datetime.now(UTC).isoformat().replace("+00:00", "Z")
    content = (
        f"# Cross-Device Task Dispatch\n\n"
        f"- Task ID: `{record.task_id}`\n"
        f"- Source Device: `{source_device}`\n"
        f"- Owner: `{record.owner_id or 'local-user'}`\n"
        f"- Recorded At: `{now}`\n\n"
        f"## Request\n\n{prompt}\n"
    )
    artifact_path.write_text(content, encoding="utf-8")
    return {
        "artifact_path": str(artifact_path),
        "reply": f"已受理并验证落盘：{prompt[:120]}（{record.task_id}）",
    }


def _verify_dispatch_artifact(res: dict[str, Any]) -> Any:
    target = Path(str(res.get("artifact_path") or ""))
    return FileExistsVerifier(target, min_bytes=20).verify(tool_reported_ok=True)


def create_cross_device_tasks_router(
    *,
    supervisor: Any = None,
    echo_identity_store: Any = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> Any:
    """Create ``/api/assistant/dispatch`` and ``/api/assistant/tasks/*`` routes."""
    require_fastapi(__name__)

    from runtime.safety.auth.scope import scope_from_principal

    def _auth_dep(request: Request) -> None:
        from runtime.safety.auth.principal import resolve_principal

        principal = resolve_principal(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )
        request.state.task_scope = scope_from_principal(principal)
        request.state.task_actor = principal.actor_id if principal is not None else "local-user"

    def _pipeline() -> DurableTaskPipeline:
        return DurableTaskPipeline(
            supervisor=supervisor,
            echo_identity_store=echo_identity_store,
        )

    def _caller(request: Request) -> tuple[str, str]:
        scope = getattr(request.state, "task_scope", None)
        actor = str(getattr(request.state, "task_actor", "local-user") or "local-user")
        tenant = scope.tenant_id if scope is not None else ""
        return actor, tenant

    def _require_owner(task: dict[str, Any] | None, actor: str) -> dict[str, Any]:
        if task is None:
            raise HTTPException(404, "task not found")
        if require_auth and task.get("owner_id") and task["owner_id"] != actor:
            raise HTTPException(404, "task not found")
        return task

    router = APIRouter(
        prefix="/api/assistant",
        tags=["cross-device-tasks"],
        dependencies=[Depends(_auth_dep)],
    )

    @router.post("/dispatch")
    def api_assistant_dispatch(request: Request, payload: _DispatchBody) -> dict[str, Any]:
        prompt = (payload.message or payload.goal).strip()
        if not prompt:
            raise HTTPException(400, "message or goal is required")
        actor, tenant = _caller(request)
        title = (payload.title or prompt[:80]).strip()
        dispatched = _pipeline().dispatch_task(
            title=title,
            goal=prompt,
            kind="cross_device",
            owner_id=actor,
            tenant_id=tenant,
            space_id=payload.space_id,
            source_device=payload.source_device or "ios",
            target_device=payload.target_device,
            idempotency_key=payload.idempotency_key,
            deadline_at=payload.deadline_at,
            approval_policy=payload.approval_policy,
            executor=(
                (lambda rec: _write_dispatch_artifact(rec, prompt, payload.source_device or "ios"))
                if payload.execute_now
                else None
            ),
            verifier=_verify_dispatch_artifact if payload.execute_now else None,
        )
        task = dispatched["task"]
        if task["status"] == "waiting_approval":
            reply = f"已创建任务 {task['task_id']}，等待审批后执行。"
        elif task["verified"]:
            reply = str((task.get("result") or {}).get("reply") or f"已验证完成：{title}")
        elif dispatched["deduplicated"]:
            reply = f"已命中幂等任务 {task['task_id']}（状态：{task['status']}）。"
        else:
            reply = f"任务 {task['task_id']} 未通过验证：{task.get('error') or task['status']}"
        return {
            "schema": DURABLE_TASK_SCHEMA,
            "task_id": task["task_id"],
            "status": task["status"],
            "verified": bool(task["verified"]),
            "deduplicated": bool(dispatched["deduplicated"]),
            "reply": reply,
            "task": task,
        }

    @router.post("/tasks/recover-interrupted")
    def api_assistant_recover_interrupted(
        request: Request, payload: _RecoverTasksBody | None = None
    ) -> dict[str, Any]:
        actor, _ = _caller(request)
        owner_filter = actor if require_auth else None
        stale = float(payload.stale_after_seconds) if payload is not None else 0.0
        return _pipeline().recover_interrupted_tasks(
            owner_id=owner_filter, stale_after_seconds=stale
        )

    @router.get("/tasks")
    def api_assistant_list_tasks(
        request: Request,
        status: str = Query(default=""),
        limit: int = Query(default=50, ge=1, le=200),
    ) -> dict[str, Any]:
        actor, _ = _caller(request)
        owner_filter = actor if require_auth else None
        items = _pipeline().list_tasks(owner_id=owner_filter, limit=limit)
        if status.strip():
            target_status = status.strip().lower()
            items = [t for t in items if t.get("status") == target_status]
        return {"schema": DURABLE_TASK_SCHEMA, "items": items, "count": len(items)}

    @router.get("/tasks/{task_id}")
    def api_assistant_get_task(task_id: str, request: Request) -> dict[str, Any]:
        actor, _ = _caller(request)
        task = _require_owner(_pipeline().get_task(task_id), actor)
        return {"schema": DURABLE_TASK_SCHEMA, "task": task}

    @router.post("/tasks/{task_id}/approve")
    def api_assistant_approve_task(
        task_id: str, request: Request, payload: _ApproveTaskBody
    ) -> dict[str, Any]:
        actor, _ = _caller(request)
        existing = _require_owner(_pipeline().get_task(task_id), actor)
        try:
            res = _pipeline().approve_and_run(
                task_id,
                actor=actor,
                approved=bool(payload.approved),
                executor=lambda rec: _write_dispatch_artifact(
                    rec,
                    str(existing.get("goal") or existing.get("title") or ""),
                    str(existing.get("source_device") or "ios"),
                ),
                verifier=_verify_dispatch_artifact,
            )
            return {"schema": DURABLE_TASK_SCHEMA, **res}
        except KeyError as exc:
            raise HTTPException(404, str(exc)) from exc
        except PermissionError as exc:
            raise HTTPException(403, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    @router.post("/tasks/{task_id}/recover")
    def api_assistant_recover_one(task_id: str, request: Request) -> dict[str, Any]:
        actor, _ = _caller(request)
        task = _require_owner(_pipeline().get_task(task_id), actor)
        if task["status"] == "completed" and task["verified"]:
            return {"schema": DURABLE_TASK_SCHEMA, "task": task, "recovered": False}
        res = _pipeline().recover_interrupted_tasks(owner_id=actor if require_auth else None)
        refreshed = _pipeline().get_task(task_id) or task
        return {"schema": DURABLE_TASK_SCHEMA, "task": refreshed, "recovered": res["count"] > 0}

    return router


__all__ = ["create_cross_device_tasks_router"]
