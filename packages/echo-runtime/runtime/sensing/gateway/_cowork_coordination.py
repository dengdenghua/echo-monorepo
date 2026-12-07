"""Group-scoped coordination HTTP API; identity comes only from request ACLs."""

from typing import Literal
from uuid import uuid4

from fastapi import HTTPException, Request
from pydantic import BaseModel, Field

from runtime.memory.cowork.async_work import AsyncWorkQueueFullError
from runtime.memory.cowork.coordination import TERMINAL


class TaskBody(BaseModel):
    assignee: str = Field(min_length=1, max_length=160)
    prompt: str = Field(min_length=1, max_length=12000)
    request_id: str = Field(min_length=1, max_length=160)
    dependencies: list[str] = Field(default_factory=list, max_length=32)


class ReceiptBody(BaseModel):
    task_id: str = Field(min_length=1, max_length=160)
    action: Literal["acknowledge", "cancel", "retry", "steer", "clarify_reply", "dismiss"]
    message_id: str = Field(default="", max_length=160)
    message: str = Field(default="", max_length=4000)


class RecruitmentDecision(BaseModel):
    accept: bool


def mount_coordination_routes(router, service, access, runtime, invite=None):
    def owned_task(thread_id, task_id, request):
        task = service.ledger.get(task_id)
        if task is None or task["thread_id"] != thread_id:
            raise HTTPException(404, "task not found")
        actor = access.actor(request)
        member = service.groups.state(thread_id).member(task["member_id"])
        if actor != task["actor_id"] and (member is None or member.accountable_owner != actor):
            raise HTTPException(403, "only the task initiator or accountable owner may act")
        return task

    @router.get("/api/collab/{thread_id}/coordination")
    def snapshot(thread_id: str, request: Request):
        access.require_collaborative_thread(thread_id, request)
        data = service.snapshot(thread_id)
        data["runner_enabled"] = bool(getattr(runtime, "runner_enabled", False))
        data["actor_id"] = access.actor(request)
        decision = getattr(request.state, "cowork_thread_access", None)
        data["can_write"] = decision.can_write if decision is not None else True
        data["can_manage"] = decision.can_manage if decision is not None else True
        return data

    @router.post("/api/collab/{thread_id}/coordination/recruitment/{proposal_id}")
    def review_recruitment(
        thread_id: str, proposal_id: str, body: RecruitmentDecision, request: Request
    ):
        access.require_owned_thread(thread_id, request)
        if invite is None:
            raise HTTPException(503, "邀请入口暂不可用")
        from runtime.memory.cowork.recruitment import review

        try:
            return review(
                service,
                thread_id,
                proposal_id,
                access.actor(request),
                body.accept,
                lambda member: invite(thread_id, member, request),
            )
        except KeyError as exc:
            raise HTTPException(404, "proposal not found") from exc
        except (ValueError, PermissionError, RuntimeError) as exc:
            raise HTTPException(409, str(exc)) from exc

    @router.post("/api/collab/{thread_id}/coordination/tasks")
    def create_task(thread_id: str, body: TaskBody, request: Request):
        access.require_collaborative_thread(thread_id, request, write=True)
        if not getattr(runtime, "runner_enabled", False):
            raise HTTPException(503, "后台任务执行器暂不可用，请恢复服务后重试")
        try:
            task = service.create_task(
                thread_id,
                access.actor(request),
                body.assignee,
                body.prompt,
                body.request_id,
                body.dependencies,
            )
            service.emit_live(
                thread_id,
                {
                    "event": "created",
                    "task_id": task["id"],
                    "member_id": task["member_id"],
                    "status": task["status"],
                },
            )
            return {"task": task}
        except PermissionError as exc:
            raise HTTPException(403, str(exc)) from exc
        except AsyncWorkQueueFullError as exc:
            raise HTTPException(429, "后台任务队列已满，请等待现有工作完成") from exc
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    @router.post("/api/collab/{thread_id}/coordination/receipt")
    def receipt(thread_id: str, body: ReceiptBody, request: Request):
        access.require_collaborative_thread(thread_id, request, write=True)
        task = owned_task(thread_id, body.task_id, request)
        actor = access.actor(request)
        try:
            if body.action == "cancel":
                if service.queue.get(task["id"]) is None:
                    raise HTTPException(409, "请使用对话中的停止按钮结束当前回复")
                service.queue.cancel_batch([task["id"]], reason=f"cancelled by {actor}")
                service.sync(thread_id)
                service.emit_live(
                    thread_id,
                    {
                        "event": "cancelled",
                        "task_id": task["id"],
                        "member_id": task["member_id"],
                        "status": "cancelled",
                    },
                )
                return {"cancelled": True}
            if body.action == "retry":
                if task["status"] not in {"failed", "cancelled"}:
                    raise HTTPException(409, "仅失败或已取消的任务支持重试")
                if not getattr(runtime, "runner_enabled", False):
                    raise HTTPException(503, "后台任务执行器暂不可用，请恢复服务后重试")
                prior_policy = dict(service.ledger.context(task["id"]) or {})
                prior_policy.pop("dismissed", None)
                prior_policy.pop("expires_at", None)
                new_task = service.create_task(
                    thread_id,
                    actor,
                    task["member_id"],
                    task["title"],
                    f"retry:{task['id']}:{uuid4().hex[:8]}",
                    list(task.get("dependencies") or []),
                    policy=prior_policy or None,
                )
                service.ledger.update_context(task["id"], {"dismissed": True})
                service.emit_live(
                    thread_id,
                    {
                        "event": "dismissed",
                        "task_id": task["id"],
                        "member_id": task["member_id"],
                        "status": task["status"],
                    },
                )
                service.emit_live(
                    thread_id,
                    {
                        "event": "created",
                        "task_id": new_task["id"],
                        "member_id": new_task["member_id"],
                        "status": new_task["status"],
                    },
                )
                return {"task": new_task, "retried_from": task["id"]}
            if body.action in {"steer", "clarify_reply"}:
                if task["status"] in TERMINAL:
                    raise HTTPException(409, "任务已结束，无法继续纠偏")
                note = body.message.strip()
                if not note:
                    raise HTTPException(409, "纠偏内容不能为空")
                enqueued = f"用户澄清选择：{note}" if body.action == "clarify_reply" else note
                service.ledger.steer(
                    message_id=f"{body.action}:{uuid4().hex}",
                    actor_id=actor,
                    target_id=task["id"],
                    body=enqueued,
                )
                service.emit_live(
                    thread_id,
                    {
                        "event": "steered",
                        "task_id": task["id"],
                        "member_id": task["member_id"],
                        "message": enqueued,
                    },
                )
                return {"steered": True}
            if body.action == "dismiss":
                if task["status"] not in TERMINAL:
                    raise HTTPException(409, "仅已结束的任务支持归档清除")
                service.ledger.update_context(task["id"], {"dismissed": True})
                service.emit_live(
                    thread_id,
                    {
                        "event": "dismissed",
                        "task_id": task["id"],
                        "member_id": task["member_id"],
                        "status": task["status"],
                    },
                )
                return {"dismissed": True}
            return {
                "acknowledged": service.ledger.acknowledge(task["id"], body.message_id, actor=actor)
            }
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    from ._cowork_coordination_extras import mount_coordination_extra_routes

    mount_coordination_extra_routes(router, service, access, runtime)
