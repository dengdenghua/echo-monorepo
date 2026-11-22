"""HTTP adapter; authentication is inherited from the owning router."""

import json
from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, HTTPException, Request

from .task_workspace import get_task_workspace


def create_task_workspace_router(provider: Callable[[], Any]) -> APIRouter:
    router = APIRouter()

    @router.post("/task-workspace/{command}")
    async def invoke(command: str, request: Request) -> dict[str, Any]:
        raw = bytearray()
        async for chunk in request.stream():
            raw.extend(chunk)
            if len(raw) > 64000:
                raise HTTPException(413, "任务请求过大")
        coordinator = provider()
        if coordinator is None:
            raise HTTPException(409, "设备服务未连接")
        try:
            args = json.loads(raw or b"{}")
            if not isinstance(args, dict):
                raise ValueError("任务请求应为对象")
            actor = getattr(request.state, "appliance_actor", None) or getattr(
                request.state, "device_workspace_actor", "authenticated-operator"
            )
            return await get_task_workspace(coordinator).dispatch(command, args, actor=actor)
        except PermissionError as exc:
            raise HTTPException(403, str(exc)) from exc
        except (ValueError, TypeError) as exc:
            raise HTTPException(409, str(exc)) from exc

    def _dispatch_continuity(command: str, args: dict[str, Any], request: Request) -> Any:
        coordinator = provider()
        if coordinator is None:
            raise HTTPException(409, "设备服务未连接")
        actor = getattr(request.state, "appliance_actor", None) or getattr(
            request.state, "device_workspace_actor", "authenticated-operator"
        )
        return get_task_workspace(coordinator).dispatch(command, args, actor=actor)

    @router.get("/task-workspace/continuity/snapshot")
    async def continuity_snapshot(request: Request) -> dict[str, Any]:
        return await _dispatch_continuity("continuity_snapshot", {}, request)

    @router.post("/task-workspace/continuity/approvals/{approval_id}/decision")
    async def continuity_decide(approval_id: str, request: Request) -> dict[str, Any]:
        raw = await request.body()
        try:
            body = json.loads(raw or b"{}")
            if not isinstance(body, dict):
                raise ValueError("审批请求体应为对象")
            return await _dispatch_continuity(
                "continuity_decide",
                {
                    "approval_id": approval_id,
                    "approved": body.get("approved"),
                    "reason": body.get("reason", ""),
                },
                request,
            )
        except PermissionError as exc:
            raise HTTPException(403, str(exc)) from exc
        except (ValueError, TypeError) as exc:
            raise HTTPException(409, str(exc)) from exc

    @router.post("/task-workspace/continuity/handoff")
    async def continuity_handoff(request: Request) -> dict[str, Any]:
        raw = await request.body()
        try:
            body = json.loads(raw or b"{}")
            if not isinstance(body, dict):
                raise ValueError("接力请求体应为对象")
            return await _dispatch_continuity("continuity_handoff", body, request)
        except PermissionError as exc:
            raise HTTPException(403, str(exc)) from exc
        except (ValueError, TypeError) as exc:
            raise HTTPException(409, str(exc)) from exc

    return router
