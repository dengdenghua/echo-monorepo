from __future__ import annotations

import asyncio
import hashlib
import logging
from contextlib import suppress
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

try:
    from fastapi import APIRouter, HTTPException, Query, Request

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    APIRouter = None  # type: ignore[assignment, misc]
    HTTPException = None  # type: ignore[assignment, misc]
    Query = None  # type: ignore[assignment, misc]
    Request = None  # type: ignore[assignment, misc]

from runtime.platform.process.paths import app_paths
from runtime.platform.process.task_supervisor import (
    LostTaskLease,
    TaskLeaseConflict,
    TaskRunStatus,
    TaskSupervisor,
    TaskSupervisorStore,
    build_task_runs_overview,
    task_lease_health,
)
from runtime.sensing._fastapi_guard import require_fastapi
from runtime.sensing.gateway._task_approval_router import (
    TaskApprovalDecisionRequest as TaskApprovalDecisionRequest,
)
from runtime.sensing.gateway._task_approval_router import (
    register_task_approval_route,
)
from runtime.sensing.gateway._task_runs_models import (
    TaskResumeExecutionRequest as TaskResumeExecutionRequest,
)
from runtime.sensing.gateway._task_runs_models import (
    TaskStartRequest as TaskStartRequest,
)
from runtime.sensing.gateway._task_runs_models import (
    TaskTakeoverRequest as TaskTakeoverRequest,
)
from runtime.sensing.gateway._task_runs_models import (
    _RecoveryTurnConnection as _RecoveryTurnConnection,
)

_logger = logging.getLogger(__name__)
_RESUME_START_TIMEOUT_SECONDS = 5.0
_RESUME_QUEUE_STALE_SECONDS = 300.0
_DEFAULT_RESUME_ITERATION_GRANT = 15
_DEFAULT_RESUME_TOKEN_GRANT = 100_000


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _is_recent_iso(value: Any, *, max_age_seconds: float) -> bool:
    try:
        parsed = datetime.fromisoformat(str(value or ""))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=UTC)
        age = (datetime.now(UTC) - parsed.astimezone(UTC)).total_seconds()
        return 0 <= age <= max_age_seconds
    except (TypeError, ValueError):
        return False


def _resume_user_item_id(task_id: str, checkpoint_id: Any, request_id: str) -> str:
    coordinate = f"{task_id}\x00{checkpoint_id}\x00{request_id}".encode()
    return f"itm_resume_{hashlib.sha256(coordinate).hexdigest()[:32]}"


def _task_started_turn_id(payload: dict[str, Any]) -> str | None:
    turn = payload.get("turn")
    if not isinstance(turn, dict):
        return None
    value = str(turn.get("id") or "").strip()
    return value or None


def _track_resume_job(app: Any, job: asyncio.Task[Any]) -> None:
    jobs = getattr(app.state, "task_run_resume_jobs", None)
    if not isinstance(jobs, set):
        jobs = set()
        app.state.task_run_resume_jobs = jobs
    jobs.add(job)

    def _finished(done: asyncio.Task[Any]) -> None:
        jobs.discard(done)
        if done.cancelled():
            return
        with suppress(Exception):
            error = done.exception()
            if error is not None:
                _logger.warning(
                    "task recovery turn failed after HTTP handoff: %s",
                    error,
                )

    job.add_done_callback(_finished)


def _default_supervisor() -> TaskSupervisor:
    return TaskSupervisor(TaskSupervisorStore(app_paths().task_runs_path))


def _register_task_queries(
    router: APIRouter,
    require_auth: bool,
    _store: Any,
    _auth: Any,
    _is_admin: Any,
    _require_task_access: Any,
) -> None:
    @router.get("/api/task-runs")
    def api_task_runs(
        request: Request,
        status: str | None = Query(default=None),
        kind: str | None = Query(default=None),
        owner_id: str | None = Query(default=None),
        thread_id: str | None = Query(default=None),
        limit: int = Query(default=100, ge=1, le=500),
        offset: int = Query(default=0, ge=0),
    ) -> dict[str, Any]:
        actor = _auth(request)
        effective_owner = actor if require_auth else owner_id
        page = _store().list_page(
            status=status,
            kind=kind,
            owner_id=effective_owner,
            thread_id=thread_id,
            limit=limit,
            offset=offset,
            include_unowned=not require_auth or _is_admin(actor),
        )
        tasks = page["items"]
        return {
            "schema": "echo.task_runs.v1",
            "tasks": [task.model_dump(mode="json") for task in tasks],
            "items": [_task_run_payload(task) for task in tasks],
            "total": page["total"],
            "count": len(tasks),
            "limit": page["limit"],
            "offset": page["offset"],
            "filters": {
                "status": status,
                "kind": kind,
                "owner_id": effective_owner,
                "thread_id": thread_id,
            },
        }

    @router.get("/api/task-runs/overview")
    def api_task_runs_overview(
        request: Request,
        owner_id: str | None = Query(default=None),
    ) -> dict[str, Any]:
        actor = _auth(request)
        effective_owner = actor if require_auth else owner_id
        if effective_owner:
            tasks = _store().list(
                owner_id=effective_owner,
                limit=1_000_000,
                include_unowned=not require_auth or _is_admin(actor),
            )
            overview = build_task_runs_overview(tasks)
        else:
            overview = _store().overview()
        return {
            **overview,
            "filters": {
                "owner_id": effective_owner,
            },
        }

    @router.get("/api/task-runs/recovery-queue")
    def api_task_runs_recovery_queue(
        request: Request,
        status: str | None = Query(default=None),
        kind: str | None = Query(default=None),
        owner_id: str | None = Query(default=None),
        thread_id: str | None = Query(default=None),
        include_monitor: bool = Query(default=False),
        limit: int = Query(default=100, ge=1, le=500),
    ) -> dict[str, Any]:
        actor = _auth(request)
        effective_owner = actor if require_auth else owner_id
        queue = _store().recovery_queue(
            status=status,
            kind=kind,
            owner_id=effective_owner,
            thread_id=thread_id,
            include_monitor=include_monitor,
            limit=limit,
            include_unowned=not require_auth or _is_admin(actor),
        )
        return {
            **queue,
            "filters": {
                "status": status,
                "kind": kind,
                "owner_id": effective_owner,
                "thread_id": thread_id,
                "include_monitor": include_monitor,
            },
        }

    @router.get("/api/task-runs/{task_id}")
    def api_task_run(task_id: str, request: Request) -> dict[str, Any]:
        actor = _auth(request)
        task = _store().get(task_id)
        if task is None:
            raise HTTPException(404, "task run not found")
        _require_task_access(task, actor)
        return {
            "schema": "echo.task_run.v1",
            "task_run": task.model_dump(mode="json"),
            "lease_health": task_lease_health(task),
        }


def _register_task_start(router: APIRouter, _auth: Any, _tenant_id: Any) -> None:
    @router.post("/api/task-runs/start", status_code=202)
    async def api_task_run_start(request: Request, body: TaskStartRequest) -> dict[str, Any]:
        """Start an agent task on a new thread with nobody watching it.

        This is the same server-resident ``turn/start`` a workbench sends,
        reusing the recovery bridge above, with one difference: the turn opts
        into ``approval_delivery: server_hold``. Its ask/confirm approvals then
        park the task as ``waiting_approval`` for the Task Space instead of
        timing out on a socket nobody watches. Auth, ownership, the risk matrix
        and auto-approve/bypass rules are exactly those of a workbench turn.
        """

        actor = _auth(request)
        gateway = getattr(request.app.state, "realtime_gateway", None)
        invoke_turn_start = getattr(gateway, "_invoke_turn_start", None)
        if gateway is None or not callable(invoke_turn_start):
            raise HTTPException(503, "Agent realtime runtime is unavailable")

        thread_id = f"t{uuid4().hex[:24]}"
        user_item_id = f"itm_user_{uuid4().hex}"
        if body.computer:
            from runtime.platform.work_computer import ComputerError, work_computer

            try:
                work_computer().bind(actor or "local", thread_id)
                work_computer().thread_active = lambda tid: tid in gateway._active_turn_threads
            except ComputerError as exc:
                raise HTTPException(409, str(exc)) from exc

        # Carry the caller's visible permission selection into the same
        # turn/start authorization path as the workbench. The gateway still
        # enforces allow_client_auto_approve and derives the reviewer itself.
        full_access = body.permission_mode == "bypassPermissions"
        context: dict[str, Any] = {
            "mode": "code",
            "capability_mode": "code",
            "code_mode": "solo",
            "approval_delivery": "server_hold",
            "ephemeral_ui_supported": True,
            "permission_mode": body.permission_mode,
            "network_access": body.network_access,
            "execution_environment": "local" if full_access else "sandbox",
            "sandbox_mode": "full" if full_access else "sandbox",
        }
        if body.agent_id:
            context["agent_name"] = body.agent_id
        if body.automation_target:
            context["automation_target"] = body.automation_target

        loop = asyncio.get_running_loop()
        started: asyncio.Future[dict[str, Any]] = loop.create_future()
        connection = _RecoveryTurnConnection(
            gateway=gateway,
            thread_id=thread_id,
            actor_id=actor,
            tenant_id=_tenant_id(actor),
            started=started,
        )
        user_input_block: dict[str, Any] = {
            "type": "text",
            "text": body.prompt,
            "metadata": {"context": context},
        }
        if body.attachments:
            user_input_block["attachments"] = body.attachments
        params = {
            "threadId": thread_id,
            "executionEngine": body.execution_engine,
            **({"model": body.model} if body.model else {}),
            "userItemId": user_item_id,
            "input": [user_input_block],
            "approvalPolicy": "never" if full_access else "on-request",
            "sandboxPolicy": {
                "type": "dangerFullAccess" if full_access else "workspaceWrite",
                "networkAccess": body.network_access == "full",
                **({"egressAllowCommon": True} if body.network_access == "common" else {}),
            },
            "planningMode": body.permission_mode == "plan",
        }

        def _detach_trigger() -> None:
            connection._closed = True
            if gateway is not None and thread_id in connection.watched_threads:
                with suppress(Exception):
                    gateway._unwatch_thread(thread_id)
                connection.watched_threads.discard(thread_id)

        job = asyncio.create_task(
            invoke_turn_start(params, connection),
            name=f"task-start:{thread_id}",
        )
        job.add_done_callback(lambda _done: _detach_trigger())
        _track_resume_job(request.app, job)

        done, _pending = await asyncio.wait(
            {job, started},
            timeout=_RESUME_START_TIMEOUT_SECONDS,
            return_when=asyncio.FIRST_COMPLETED,
        )
        turn_id: str | None = None
        state = "queued"
        if started in done:
            turn_id = _task_started_turn_id(started.result())
            state = "turn_started"
        elif job in done:
            try:
                result = job.result()
            except Exception as exc:  # noqa: BLE001
                _detach_trigger()
                from runtime.protocol import JsonRpcErrorCode
                from runtime.sensing.gateway._realtime_gateway_types import _RpcError

                if isinstance(exc, _RpcError) and exc.code not in {
                    JsonRpcErrorCode.SERVER_BUSY,
                    JsonRpcErrorCode.INTERNAL_ERROR,
                }:
                    raise HTTPException(409, exc.message) from exc
                raise HTTPException(503, "Agent could not start the task") from exc
            turn = result.get("turn") if isinstance(result, dict) else None
            turn_id = str(turn.get("id") or "").strip() or None if isinstance(turn, dict) else None
            state = "finished"

        _detach_trigger()
        return {
            "schema": "echo.task_run_start.v1",
            "accepted": True,
            "state": state,
            "thread_id": thread_id,
            "turn_id": turn_id,
            "user_item_id": user_item_id,
            "approval_delivery": "server_hold",
        }


def _resume_turn_params(
    *,
    task_id: str,
    request: Request,
    actor: str | None,
    task: Any,
    thread_id: str,
    runtime: Any,
    recovery_request_id: str,
    checkpoint_id: Any,
    user_item_id: str,
) -> dict[str, Any]:
    persisted_thread: dict[str, Any] = {}
    thread_store = getattr(runtime, "_thread_store", None) or getattr(
        request.app.state, "thread_store", None
    )
    if thread_store is not None and hasattr(thread_store, "get"):
        with suppress(Exception):
            fetched = thread_store.get(thread_id)
            if isinstance(fetched, dict):
                persisted_thread = fetched
    raw_meta = persisted_thread.get("metadata")
    raw_values = persisted_thread.get("values")
    thread_meta: dict[str, Any] = raw_meta if isinstance(raw_meta, dict) else {}
    thread_values: dict[str, Any] = raw_values if isinstance(raw_values, dict) else {}
    task_meta = task.metadata if isinstance(task.metadata, dict) else {}

    def _pick_setting(*candidates: Any) -> str | None:
        for candidate in candidates:
            if isinstance(candidate, str) and candidate.strip():
                return candidate.strip()
        return None

    saved_cwd = _pick_setting(
        thread_meta.get("workspace_path"),
        thread_values.get("workspace_path"),
        task_meta.get("workspace_path"),
    )
    saved_model = _pick_setting(
        thread_meta.get("model"),
        thread_values.get("model"),
        task_meta.get("model"),
    )
    saved_engine = _pick_setting(
        thread_meta.get("execution_engine"),
        thread_values.get("execution_engine"),
        task_meta.get("execution_engine"),
    )
    saved_approval = _pick_setting(
        thread_meta.get("approval_policy"),
        thread_values.get("approval_policy"),
        task_meta.get("approval_policy"),
    )
    saved_permission_mode = _pick_setting(
        thread_meta.get("permission_mode"),
        thread_values.get("permission_mode"),
        task_meta.get("permission_mode"),
    )
    recovery_metadata: dict[str, Any] = {
        "recoveryRequest": {
            "schema": "echo.task_resume_execution.v1",
            "taskId": task_id,
            "checkpointId": checkpoint_id,
            "requestId": recovery_request_id,
            "requestedBy": actor,
        }
    }
    if saved_permission_mode:
        recovery_metadata["permission_mode"] = saved_permission_mode
    params: dict[str, Any] = {
        "threadId": thread_id,
        "userItemId": user_item_id,
        "input": [{"type": "text", "text": "继续"}],
        "approvalPolicy": saved_approval or "on-request",
        "metadata": recovery_metadata,
    }
    if saved_cwd:
        params["cwd"] = saved_cwd
    if saved_model:
        params["model"] = saved_model
    if saved_engine:
        params["executionEngine"] = saved_engine
    return params


def _validate_resume(
    task_id: str, request: Request, task: Any, _supervisor: Any
) -> tuple[str, Any, Any, Any]:
    try:
        UUID(task_id)
    except (TypeError, ValueError) as exc:
        raise HTTPException(409, "task id is not a resumable ReAct objective") from exc

    if task.status == TaskRunStatus.COMPLETED:
        raise HTTPException(409, "completed task cannot be resumed")
    if task.status == TaskRunStatus.WAITING_APPROVAL:
        raise HTTPException(
            409,
            "task is waiting for its original approval decision",
        )
    if task.status == TaskRunStatus.PENDING:
        raise HTTPException(409, "task has not started and has no execution to resume")

    health = task_lease_health(task)
    if bool(health.get("can_takeover")):
        raise HTTPException(409, "task lease must be taken over before execution can resume")
    if (
        task.status
        not in {TaskRunStatus.CANCELLED, TaskRunStatus.DISCONNECTED, TaskRunStatus.FAILED}
        and task.lease is not None
        and task.lease.holder_id != _supervisor().holder_id
    ):
        raise HTTPException(409, "task is actively held by another Agent worker")

    thread_id = str(task.thread_id or "").strip()
    if not thread_id:
        raise HTTPException(409, "task has no original thread to resume")
    gateway = getattr(request.app.state, "realtime_gateway", None)
    runtime = getattr(gateway, "_runtime", None)
    invoke_turn_start = getattr(gateway, "_invoke_turn_start", None)
    if runtime is None or not callable(invoke_turn_start):
        raise HTTPException(503, "Agent realtime recovery is unavailable")

    resume_state = str(task.metadata.get("resume_execution_state") or "")
    active_threads: set[str] = getattr(gateway, "_active_turn_threads", set())
    has_active_turn = thread_id in active_threads
    queued_recently = _is_recent_iso(
        task.metadata.get("resume_execution_requested_at"),
        max_age_seconds=_RESUME_QUEUE_STALE_SECONDS,
    )
    if resume_state == "queued" and (has_active_turn or queued_recently):
        raise HTTPException(409, "task recovery is already queued or running")
    if resume_state == "turn_started" and (has_active_turn or task.status != TaskRunStatus.PAUSED):
        raise HTTPException(409, "task recovery is already queued or running")
    if task.status in {
        TaskRunStatus.RUNNING,
        TaskRunStatus.VERIFYING,
        TaskRunStatus.REPAIRING,
    } and not bool(task.metadata.get("takeover")):
        raise HTTPException(409, "task is already running")
    return thread_id, gateway, runtime, invoke_turn_start


def create_task_runs_router(
    *,
    supervisor: TaskSupervisor | None = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> Any:
    require_fastapi(__name__)

    router = APIRouter(tags=["task-runs"])

    def _store() -> TaskSupervisorStore:
        return (supervisor or _default_supervisor()).store

    def _auth(request: Request) -> str | None:
        if require_auth and identity_store is None:
            raise HTTPException(401, "auth required")
        from runtime.sensing.gateway.openai_gateway_router import _resolve_actor

        return _resolve_actor(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    def _supervisor() -> TaskSupervisor:
        return supervisor or _default_supervisor()

    def _tenant_id(actor: str | None) -> str | None:
        if actor is None or identity_store is None:
            return None
        identity = identity_store.get(actor)
        metadata = getattr(identity, "metadata", None) or {}
        return str(metadata.get("tenant_id") or f"legacy:{actor}")

    def _is_admin(actor: str | None) -> bool:
        if actor is None or identity_store is None:
            return False
        identity = identity_store.get(actor)
        roles = getattr(identity, "roles", ()) or ()
        return "admin" in {str(role).strip().lower() for role in roles}

    def _require_task_access(task: Any, actor: str | None) -> None:
        if not require_auth:
            return
        owner = str(task.owner_id or "").strip()
        if not owner:
            if not _is_admin(actor):
                raise HTTPException(404, "task run not found")
            return
        if owner != actor:
            raise HTTPException(404, "task run not found")

    _register_task_queries(router, require_auth, _store, _auth, _is_admin, _require_task_access)

    register_task_approval_route(
        router,
        auth=_auth,
        store=_store,
        supervisor=_supervisor,
        require_access=_require_task_access,
    )

    @router.post("/api/task-runs/{task_id}/takeover")
    def api_task_run_takeover(
        task_id: str,
        request: Request,
        body: TaskTakeoverRequest | None = None,
    ) -> dict[str, Any]:
        actor = _auth(request)
        task = _store().get(task_id)
        if task is None:
            raise HTTPException(404, "task run not found")
        _require_task_access(task, actor)
        try:
            updated = _supervisor().takeover_task(
                task_id,
                by=actor,
                reason=(body.reason if body is not None else None) or "",
            )
        except TaskLeaseConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        except KeyError as exc:
            raise HTTPException(404, "task run not found") from exc
        return {
            "schema": "echo.task_run_takeover.v1",
            "task_run": updated.model_dump(mode="json"),
            "lease_health": task_lease_health(updated),
        }

    @router.post("/api/task-runs/{task_id}/resume-execution", status_code=202)
    async def api_task_run_resume_execution(
        task_id: str,
        request: Request,
        body: TaskResumeExecutionRequest | None = None,
    ) -> dict[str, Any]:
        """Continue one durable ReAct checkpoint on its original thread.

        This is deliberately an adapter into the existing realtime lifecycle,
        not a second executor.  A normal, server-resident ``turn/start`` with
        the strict input ``继续`` consumes the selected PauseController record;
        thread claims, task identity, approvals, interruption, checkpoint
        loading and the TaskSupervisor remain authoritative in their existing
        Agent code paths.
        """

        actor = _auth(request)
        task = _store().get(task_id)
        if task is None:
            raise HTTPException(404, "task run not found")
        _require_task_access(task, actor)

        thread_id, gateway, runtime, invoke_turn_start = _validate_resume(
            task_id, request, task, _supervisor
        )

        from runtime.safety.auth.scope import scope_from_principal
        from runtime.sensing.gateway._realtime_turn_lifecycle_resume import (
            _resume_checkpoint_metadata,
        )

        resume_scope = scope_from_principal(
            getattr(getattr(request, "state", None), "principal", None)
        )
        checkpoint = (
            _resume_checkpoint_metadata(runtime, task_id, scope=resume_scope)
            if resume_scope is not None
            else _resume_checkpoint_metadata(runtime, task_id)
        )
        if checkpoint is None:
            raise HTTPException(409, "no durable ReAct checkpoint is available for this task")

        body = body or TaskResumeExecutionRequest()
        recovery_request_id = body.request_id or uuid4().hex
        checkpoint_id = checkpoint.get("checkpoint_id") or task.latest_checkpoint_id or 0
        user_item_id = _resume_user_item_id(task_id, checkpoint_id, recovery_request_id)
        reason = body.reason or "operator requested checkpoint recovery"

        from runtime.core.cerebrum.pause_control import get_pause_controller

        controller = getattr(request.app.state, "pause_controller", None)
        if controller is None:
            controller = get_pause_controller()
        prior_pause = controller.get_request(task_id)
        prior_reason = str(getattr(prior_pause, "reason", "") or "")

        # A just-taken-over task was provisionally RUNNING only because the
        # new worker owns its lease. Keep it truthfully PAUSED until the ReAct
        # loop emits react_started and starts the same objective id again.
        terminal_recovery_statuses = {
            TaskRunStatus.CANCELLED,
            TaskRunStatus.DISCONNECTED,
            TaskRunStatus.FAILED,
        }
        queued_metadata = {
            "resume_execution_state": "queued",
            "resume_execution_request_id": recovery_request_id,
            "resume_execution_requested_at": _now_iso(),
            "resume_execution_requested_by": actor,
        }
        if task.status not in terminal_recovery_statuses:
            try:
                task = _supervisor().transition(
                    task_id,
                    TaskRunStatus.PAUSED,
                    reason=reason,
                    checkpoint_id=task.latest_checkpoint_id or checkpoint_id,
                    metadata_patch=queued_metadata,
                )
            except LostTaskLease as exc:
                raise HTTPException(409, str(exc)) from exc
            except ValueError as exc:
                raise HTTPException(409, str(exc)) from exc
            except KeyError as exc:
                raise HTTPException(404, "task run not found") from exc
        else:
            # Terminal recovery keeps the old failure/cancellation visible
            # until react_started restarts the same objective. Metadata still
            # records the in-flight handoff so concurrent clicks are deduped.
            try:
                task = _supervisor().transition(
                    task_id,
                    task.status,
                    checkpoint_id=task.latest_checkpoint_id or checkpoint_id,
                    metadata_patch=queued_metadata,
                )
            except KeyError as exc:
                raise HTTPException(404, "task run not found") from exc

        # Register the exact objective only after TaskSupervisor accepted the
        # state transition. A lease race must not leave a hidden pending
        # resume that a later ordinary "继续" message could consume.
        controller.request_pause(
            task_id=task_id,
            reason="external",
            requested_by=f"recovery:{actor or 'local'}",
            note=reason,
            thread_id=thread_id,
            agent_id=str(task.metadata.get("agent_id") or ""),
        )
        if not controller.is_paused(task_id):
            controller.mark_paused(task_id)
        controller.set_pending_resume(thread_id, task_id)
        if prior_reason == "budget_near_limit":
            controller.set_grant(task_id, extra_tokens=_DEFAULT_RESUME_TOKEN_GRANT)
        else:
            controller.set_grant(task_id, extra_iterations=_DEFAULT_RESUME_ITERATION_GRANT)

        def _record_trigger_state(
            state: str,
            *,
            turn_id: str | None = None,
            error: str | None = None,
        ) -> None:
            current = _store().get(task_id)
            if current is None:
                return
            metadata_patch: dict[str, Any] = {
                "resume_execution_state": state,
                "resume_execution_turn_id": turn_id,
                "resume_execution_user_item_id": user_item_id,
            }
            if error:
                metadata_patch["resume_execution_error"] = error[:240]
                metadata_patch["resume_execution_failed_at"] = _now_iso()
            if current.status in terminal_recovery_statuses:
                with suppress(KeyError, ValueError):
                    _supervisor().transition(
                        task_id,
                        current.status,
                        metadata_patch=metadata_patch,
                    )
                return
            if (
                current.status != TaskRunStatus.PAUSED
                or current.lease is None
                or current.lease.holder_id != _supervisor().holder_id
            ):
                return
            with suppress(LostTaskLease, KeyError, ValueError):
                _supervisor().transition(
                    task_id,
                    TaskRunStatus.PAUSED,
                    metadata_patch=metadata_patch,
                )

        loop = asyncio.get_running_loop()
        started: asyncio.Future[dict[str, Any]] = loop.create_future()
        connection = _RecoveryTurnConnection(
            gateway=gateway,
            thread_id=thread_id,
            actor_id=actor,
            tenant_id=_tenant_id(actor),
            started=started,
        )
        params = _resume_turn_params(
            task_id=task_id,
            request=request,
            actor=actor,
            task=task,
            thread_id=thread_id,
            runtime=runtime,
            recovery_request_id=recovery_request_id,
            checkpoint_id=checkpoint_id,
            user_item_id=user_item_id,
        )

        def _detach_trigger() -> None:
            connection._closed = True
            if gateway is not None and thread_id in connection.watched_threads:
                with suppress(Exception):
                    gateway._unwatch_thread(thread_id)
                connection.watched_threads.discard(thread_id)

        job = asyncio.create_task(
            invoke_turn_start(params, connection),
            name=f"task-resume:{task_id}",
        )

        def _trigger_finished(done: asyncio.Task[Any]) -> None:
            _detach_trigger()
            if done.cancelled():
                _record_trigger_state("schedule_failed", error="recovery trigger cancelled")
                return
            with suppress(Exception):
                failure = done.exception()
                if failure is not None:
                    _record_trigger_state("schedule_failed", error=str(failure))

        job.add_done_callback(_trigger_finished)
        _track_resume_job(request.app, job)

        done, _pending = await asyncio.wait(
            {job, started},
            timeout=_RESUME_START_TIMEOUT_SECONDS,
            return_when=asyncio.FIRST_COMPLETED,
        )
        turn_id: str | None = None
        state = "queued"
        replayed = False
        if started in done:
            turn_id = _task_started_turn_id(started.result())
            state = "turn_started"
        elif job in done:
            try:
                result = job.result()
            except Exception as exc:  # noqa: BLE001
                _detach_trigger()
                _record_trigger_state("schedule_failed", error=str(exc))
                from runtime.protocol import JsonRpcErrorCode
                from runtime.sensing.gateway._realtime_gateway_types import _RpcError

                if isinstance(exc, _RpcError):
                    if exc.code in {
                        JsonRpcErrorCode.SERVER_BUSY,
                        JsonRpcErrorCode.INTERNAL_ERROR,
                    }:
                        raise HTTPException(
                            503, "Agent could not schedule the recovery turn"
                        ) from exc
                    if exc.code == JsonRpcErrorCode.THREAD_NOT_FOUND:
                        raise HTTPException(409, "the original task thread is unavailable") from exc
                    raise HTTPException(409, exc.message) from exc
                raise HTTPException(503, "Agent could not schedule the recovery turn") from exc
            turn = result.get("turn") if isinstance(result, dict) else None
            turn_id = str(turn.get("id") or "").strip() or None if isinstance(turn, dict) else None
            state = "replayed"
            replayed = True

        _detach_trigger()
        _record_trigger_state(state, turn_id=turn_id)
        task = _store().get(task_id) or task

        return {
            "schema": "echo.task_run_resume_execution.v1",
            "accepted": True,
            "state": state,
            "replayed": replayed,
            "task_id": task_id,
            "thread_id": thread_id,
            "turn_id": turn_id,
            "checkpoint": checkpoint,
            "request_id": recovery_request_id,
            "user_item_id": user_item_id,
            "task_run": task.model_dump(mode="json"),
            "lease_health": task_lease_health(task),
        }

    _register_task_start(router, _auth, _tenant_id)

    return router


def _task_run_payload(task: Any) -> dict[str, Any]:
    from runtime.platform.process._task_approval_identity import approval_request_version

    payload: dict[str, Any] = {
        "task_run": task.model_dump(mode="json"),
        "lease_health": task_lease_health(task),
    }
    if getattr(task, "status", None) == TaskRunStatus.WAITING_APPROVAL:
        payload["approval_version"] = approval_request_version(task)
    return payload


__all__ = [
    "TaskApprovalDecisionRequest",
    "TaskResumeExecutionRequest",
    "TaskStartRequest",
    "TaskTakeoverRequest",
    "create_task_runs_router",
]
