"""Swarm Control Tower FastAPI router (``/api/swarm/*``)."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Callable
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

try:
    from fastapi import APIRouter, HTTPException, Request
    from fastapi.responses import StreamingResponse

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    APIRouter = None  # type: ignore[assignment,misc]
    HTTPException = None  # type: ignore[assignment,misc]
    Request = None  # type: ignore[assignment,misc]
    StreamingResponse = None  # type: ignore[assignment,misc]

from runtime.execution.swarm.session_board import MessageKind, SwarmSessionManager
from runtime.sensing._fastapi_guard import require_fastapi


class AddSwarmWorkerRequest(BaseModel):
    model_config = ConfigDict(extra="ignore", protected_namespaces=())

    name: str
    role: str = "general"
    brief: str
    model: str = ""
    workspace_mode: Literal["inherit", "worktree"] = "inherit"
    fallback_model: str = ""
    auto_start: bool = True
    fork_from: str | None = None
    tasks: list[str] | None = None
    count: int = Field(default=1, ge=1, le=16)


class CreateSwarmSessionRequest(BaseModel):
    model_config = ConfigDict(extra="ignore", protected_namespaces=())

    title: str = ""
    goal: str
    thread_id: str | None = None
    watchdog_timeout_s: float = Field(default=120.0, ge=1.0)
    fallback_models: list[str] = Field(default_factory=list)
    workers: list[AddSwarmWorkerRequest] = Field(default_factory=list)


class KillSwarmWorkerRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    force: bool = False


class PostSwarmMessageRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    sender: str = "user"
    content: str
    kind: MessageKind = "message"
    wake_mentioned: bool = True


class SteerSwarmWorkerRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    instruction: str
    interrupt: bool = False


class SwitchWorkerModelRequest(BaseModel):
    model_config = ConfigDict(extra="ignore", protected_namespaces=())

    model: str
    reason: str = ""
    retry: bool = False


class RetrySwarmWorkerRequest(BaseModel):
    model_config = ConfigDict(extra="ignore", protected_namespaces=())

    model_override: str | None = None


class SwarmPatchActionRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    patch_hash: str = ""
    inspection_id: str | None = None
    operation_id: str | None = None
    allow_invalid_contract: bool = False
    workspace_path: str | None = None


def _map_session_error(exc: Exception) -> HTTPException:
    if isinstance(exc, KeyError):
        return HTTPException(404, str(exc))
    return HTTPException(400, str(exc))


def _check_patch_ok(result: dict[str, Any]) -> dict[str, Any]:
    if not result.get("ok"):
        raise HTTPException(400, result.get("error") or "candidate patch operation failed")
    return result


def _register_session_routes(
    router: Any,
    session_manager: SwarmSessionManager,
    orchestrator: Any,
    actor_fn: Callable[[Request], str | None],
    require_session_fn: Callable[[Request, str], Any],
    require_auth: bool,
) -> None:
    @router.get("/sessions")
    def list_sessions(request: Request, thread_id: str | None = None) -> dict[str, Any]:
        actor = actor_fn(request)
        sessions = session_manager.list_sessions(
            owner_id=actor if require_auth else None,
            thread_id=thread_id,
        )
        orch_status = orchestrator.status().model_dump() if orchestrator is not None else None
        return {
            "sessions": [s.model_dump(mode="json") for s in sessions],
            "orchestrator": orch_status,
        }

    @router.post("/sessions")
    def create_session(request: Request, body: CreateSwarmSessionRequest) -> dict[str, Any]:
        actor = actor_fn(request)
        try:
            session = session_manager.create_session(
                body.title,
                body.goal,
                owner_id=actor,
                thread_id=body.thread_id,
                watchdog_timeout_s=body.watchdog_timeout_s,
                fallback_models=body.fallback_models,
                workers=[w.model_dump() for w in body.workers],
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        return session.model_dump(mode="json")

    @router.get("/sessions/{session_id}")
    def get_session(request: Request, session_id: str) -> dict[str, Any]:
        return require_session_fn(request, session_id).model_dump(mode="json")

    @router.post("/sessions/{session_id}/messages")
    def post_message(
        request: Request, session_id: str, body: PostSwarmMessageRequest
    ) -> dict[str, Any]:
        require_session_fn(request, session_id)
        try:
            msg = session_manager.post_message(
                session_id,
                sender=body.sender,
                content=body.content,
                kind=body.kind,
                wake_mentioned=body.wake_mentioned,
            )
        except (KeyError, ValueError) as exc:
            raise _map_session_error(exc) from exc
        return msg.model_dump(mode="json")

    @router.post("/sessions/{session_id}/watchdog")
    def trigger_watchdog(request: Request, session_id: str) -> dict[str, Any]:
        require_session_fn(request, session_id)
        alerts = session_manager.check_watchdogs(session_id)
        updated = session_manager.get_session(session_id)
        return {
            "alerts": alerts,
            "session": updated.model_dump(mode="json") if updated is not None else None,
        }

    @router.get("/sessions/{session_id}/stream")
    async def stream_session(request: Request, session_id: str) -> Any:
        require_session_fn(request, session_id)

        async def event_stream() -> Any:
            try:
                async for item in session_manager.subscribe(session_id):
                    payload = json.dumps(item, ensure_ascii=False)
                    event_name = item.get("event", "message")
                    yield f"event: {event_name}\ndata: {payload}\n\n"
            except (asyncio.CancelledError, KeyError):
                return

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )


def _register_worker_routes(
    router: Any,
    session_manager: SwarmSessionManager,
    require_session_fn: Callable[[Request, str], Any],
) -> None:
    @router.post("/sessions/{session_id}/workers")
    def add_worker(
        request: Request, session_id: str, body: AddSwarmWorkerRequest
    ) -> dict[str, Any]:
        require_session_fn(request, session_id)
        try:
            if body.tasks or body.count > 1:
                workers = session_manager.add_workers_batch(
                    session_id,
                    name=body.name,
                    role=body.role,
                    brief=body.brief,
                    model=body.model,
                    workspace_mode=body.workspace_mode,
                    fallback_model=body.fallback_model,
                    auto_start=body.auto_start,
                    fork_from=body.fork_from,
                    tasks=body.tasks,
                    count=body.count,
                )
                return {"workers": [w.model_dump(mode="json") for w in workers]}
            worker = session_manager.add_worker(
                session_id,
                name=body.name,
                role=body.role,
                brief=body.brief,
                model=body.model,
                workspace_mode=body.workspace_mode,
                fallback_model=body.fallback_model,
                auto_start=body.auto_start,
                fork_from=body.fork_from,
            )
        except (KeyError, ValueError) as exc:
            raise _map_session_error(exc) from exc
        return worker.model_dump(mode="json")

    @router.post("/sessions/{session_id}/workers/{worker_name}/steer")
    def steer_worker(
        request: Request,
        session_id: str,
        worker_name: str,
        body: SteerSwarmWorkerRequest,
    ) -> dict[str, Any]:
        require_session_fn(request, session_id)
        try:
            worker = session_manager.steer_worker(
                session_id, worker_name, body.instruction, interrupt=body.interrupt
            )
        except (KeyError, ValueError) as exc:
            raise _map_session_error(exc) from exc
        return worker.model_dump(mode="json")

    @router.post("/sessions/{session_id}/workers/{worker_name}/model")
    def switch_worker_model(
        request: Request,
        session_id: str,
        worker_name: str,
        body: SwitchWorkerModelRequest,
    ) -> dict[str, Any]:
        require_session_fn(request, session_id)
        try:
            worker = session_manager.switch_worker_model(
                session_id, worker_name, body.model, reason=body.reason, retry=body.retry
            )
        except (KeyError, ValueError) as exc:
            raise _map_session_error(exc) from exc
        return worker.model_dump(mode="json")

    @router.post("/sessions/{session_id}/workers/{worker_name}/retry")
    def retry_worker(
        request: Request,
        session_id: str,
        worker_name: str,
        body: RetrySwarmWorkerRequest,
    ) -> dict[str, Any]:
        require_session_fn(request, session_id)
        try:
            worker = session_manager.retry_worker(
                session_id, worker_name, model_override=body.model_override
            )
        except (KeyError, ValueError) as exc:
            raise _map_session_error(exc) from exc
        return worker.model_dump(mode="json")

    @router.post("/sessions/{session_id}/workers/{worker_name}/kill")
    def kill_worker(
        request: Request,
        session_id: str,
        worker_name: str,
        body: KillSwarmWorkerRequest | None = None,
    ) -> dict[str, Any]:
        require_session_fn(request, session_id)
        force = body.force if body is not None else False
        try:
            worker = session_manager.kill_worker(session_id, worker_name, force=force)
        except KeyError as exc:
            raise _map_session_error(exc) from exc
        except ValueError as exc:
            msg = str(exc)
            if msg.startswith("unapplied_candidate_patch:"):
                digest = msg.split(":", 1)[1]
                raise HTTPException(
                    status_code=409,
                    detail={
                        "code": "unapplied_candidate_patch",
                        "candidate_patch_hash": digest,
                        "requires_patch_ack": True,
                        "message": "该 Worktree Worker 存在尚未合入的候选补丁，请先预览应用或确认强制丢弃。",
                    },
                ) from exc
            raise HTTPException(400, msg) from exc
        return worker.model_dump(mode="json")


def _register_patch_routes(
    router: Any,
    session_manager: SwarmSessionManager,
    actor_fn: Callable[[Request], str | None],
    require_session_fn: Callable[[Request, str], Any],
) -> None:
    @router.post("/sessions/{session_id}/patches/preflight")
    def preflight_patches(request: Request, session_id: str) -> dict[str, Any]:
        from runtime.execution.subagents.candidate_patch import inspect_candidate_patch

        session = require_session_fn(request, session_id)
        pending_workers = [
            worker
            for worker in session.workers.values()
            if getattr(worker, "candidate_patch_hash", None)
            and not getattr(worker, "patch_applied", False)
        ]

        file_owners: dict[str, list[str]] = {}
        workers_out: list[dict[str, Any]] = []
        for worker in pending_workers:
            digest = str(worker.candidate_patch_hash or "").strip()
            inspected = inspect_candidate_patch(digest)
            ok = bool(inspected.get("ok"))
            contract_valid = bool(inspected.get("contract_valid", True))
            files = [str(f) for f in (inspected.get("files") or []) if f]
            for file_path in files:
                owners = file_owners.setdefault(file_path, [])
                if worker.name not in owners:
                    owners.append(worker.name)
            workers_out.append(
                {
                    "worker": worker.name,
                    "patch_hash": digest,
                    "inspection_id": inspected.get("inspection_id"),
                    "ok": ok,
                    "contract_valid": contract_valid,
                    "files": files,
                    "error": inspected.get("error"),
                }
            )

        conflicts = [
            {"file": file_path, "workers": owners}
            for file_path, owners in sorted(file_owners.items())
            if len(owners) > 1
        ]
        conflict_workers = {w for item in conflicts for w in item["workers"]}
        clean_workers = sorted(
            [w for w in workers_out if w["worker"] not in conflict_workers and w["ok"]],
            key=lambda w: (len(w["files"]), w["worker"]),
        )
        other_workers = sorted(
            [w for w in workers_out if w["worker"] in conflict_workers or not w["ok"]],
            key=lambda w: (len(w["files"]), w["worker"]),
        )
        recommended_order = [w["worker"] for w in clean_workers] + [
            w["worker"] for w in other_workers
        ]
        safe_to_batch = len(conflicts) == 0 and all(
            w["ok"] and w["contract_valid"] for w in workers_out
        )
        return {
            "ok": True,
            "session_id": session_id,
            "total_pending": len(workers_out),
            "safe_to_batch_apply": safe_to_batch,
            "conflicts": conflicts,
            "workers": workers_out,
            "recommended_order": recommended_order,
        }

    @router.post("/patches/inspect")
    def inspect_patch(request: Request, body: SwarmPatchActionRequest) -> dict[str, Any]:
        actor_fn(request)
        from runtime.execution.subagents.candidate_patch import inspect_candidate_patch

        digest = (body.patch_hash or "").strip()
        if not digest:
            raise HTTPException(400, "patch_hash is required")
        return _check_patch_ok(inspect_candidate_patch(digest))

    @router.post("/patches/apply")
    def apply_patch(request: Request, body: SwarmPatchActionRequest) -> dict[str, Any]:
        actor_fn(request)
        from runtime.execution.subagents.candidate_patch import (
            apply_candidate_patch,
            inspect_candidate_patch,
        )

        target_id = (body.inspection_id or body.patch_hash or "").strip()
        if not target_id:
            raise HTTPException(400, "inspection_id or patch_hash is required")
        applied_hash = body.patch_hash.strip()
        if not target_id.startswith("inspection-"):
            inspected = _check_patch_ok(inspect_candidate_patch(target_id))
            target_id = str(inspected["inspection_id"])
            applied_hash = str(inspected.get("candidate_sha256") or applied_hash)
        applied = _check_patch_ok(
            apply_candidate_patch(target_id, allow_invalid_contract=body.allow_invalid_contract)
        )
        applied_hash = str(applied.get("candidate_sha256") or applied_hash)
        if applied_hash:
            session_manager.mark_patch_applied(applied_hash)
        return applied

    @router.post("/patches/reconcile")
    def reconcile_patch(request: Request, body: SwarmPatchActionRequest) -> dict[str, Any]:
        actor_fn(request)
        from runtime.execution.subagents.candidate_patch import reconcile_candidate_patch

        op_id = (body.operation_id or body.patch_hash or "").strip()
        if not op_id:
            raise HTTPException(400, "operation_id is required")
        return _check_patch_ok(reconcile_candidate_patch(op_id))


def create_swarm_router(
    *,
    session_manager: SwarmSessionManager,
    orchestrator: Any = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> Any:
    """Create the interactive ``/api/swarm/*`` Control Tower router."""
    require_fastapi(__name__)
    router = APIRouter(prefix="/api/swarm", tags=["swarm"])

    def _actor(request: Request) -> str | None:
        from runtime.safety.auth.principal import resolve_principal

        principal = resolve_principal(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )
        return principal.actor_id if principal is not None else None

    def _require_session(request: Request, session_id: str) -> Any:
        actor = _actor(request)
        if require_auth and not actor:
            raise HTTPException(401, "authentication required")
        session = session_manager.get_session(session_id)
        if session is None:
            raise HTTPException(404, f"swarm session not found: {session_id}")
        if require_auth and session.owner_id not in (None, actor):
            raise HTTPException(403, "not the owner of this swarm session")
        return session

    _register_session_routes(
        router, session_manager, orchestrator, _actor, _require_session, require_auth
    )
    _register_worker_routes(router, session_manager, _require_session)
    _register_patch_routes(router, session_manager, _actor, _require_session)
    return router
