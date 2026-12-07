"""Plan-before-execute drafting, batch DAG dispatch, and shared Canvas routes."""

from __future__ import annotations

import json
import time
from collections import deque
from typing import Any, Literal
from uuid import uuid4

from fastapi import HTTPException, Request
from pydantic import BaseModel, Field

from runtime.memory.cowork.async_work import AsyncWorkQueueFullError

CANVAS_BOARD_KEY = "_shared_canvas_v1"
_MAX_CANVAS_HISTORY = 15

_SUBTASK_LENSES: tuple[tuple[str, str], ...] = (
    ("关键指标与硬数据梳理", "聚焦关键指标对比、核心参数清单与可量化结论"),
    ("场景适配与选型建议", "聚焦真实使用场景、体验取舍与适用人群建议"),
    ("常见误区与风险核查", "聚焦宣传话术盲区、潜在成本与落地风险点"),
)


class PlanDraftBody(BaseModel):
    goal: str = Field(min_length=1, max_length=6000)


class PlanDraftItem(BaseModel):
    temp_id: str = Field(min_length=1, max_length=64)
    assignee: str = Field(min_length=1, max_length=160)
    prompt: str = Field(min_length=1, max_length=12000)
    depends_on: list[str] = Field(default_factory=list, max_length=16)


class PlanDispatchBody(BaseModel):
    request_id: str = Field(min_length=1, max_length=120)
    items: list[PlanDraftItem] = Field(min_length=1, max_length=12)


class CanvasActionBody(BaseModel):
    action: Literal["save", "merge_delivered", "revise"]
    title: str = Field(default="协作共享画布", max_length=200)
    content: str = Field(default="", max_length=100_000)
    member_id: str = Field(default="", max_length=160)
    selection: str = Field(default="", max_length=12000)
    instruction: str = Field(default="", max_length=4000)


def _read_canvas(service: Any, thread_id: str) -> dict[str, Any]:
    snap = service.groups.blackboard_snapshot(thread_id)
    raw = snap.get(CANVAS_BOARD_KEY) if isinstance(snap, dict) else None
    if isinstance(raw, dict) and "value" in raw and "version" not in raw:
        raw = raw.get("value")
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except ValueError:
            raw = None
    canvas = dict(raw) if isinstance(raw, dict) else {}
    history = canvas.get("history")
    return {
        "title": str(canvas.get("title") or "协作共享画布"),
        "content": str(canvas.get("content") or ""),
        "version": int(canvas.get("version") or 0),
        "updated_by": str(canvas.get("updated_by") or ""),
        "updated_at": float(canvas.get("updated_at") or 0),
        "history": list(history) if isinstance(history, list) else [],
    }


def _write_canvas(
    service: Any,
    thread_id: str,
    *,
    title: str,
    content: str,
    actor: str,
    note: str,
) -> dict[str, Any]:
    current = _read_canvas(service, thread_id)
    next_version = int(current["version"]) + 1
    history = list(current["history"])
    if current["version"] > 0 or current["content"]:
        history.append(
            {
                "version": int(current["version"]),
                "title": current["title"],
                "content": current["content"],
                "updated_by": current["updated_by"],
                "updated_at": current["updated_at"],
                "note": note,
            }
        )
        history = history[-_MAX_CANVAS_HISTORY:]
    payload = {
        "title": title.strip() or "协作共享画布",
        "content": content,
        "version": next_version,
        "updated_by": actor,
        "updated_at": time.time(),
        "history": history,
    }
    service.groups.blackboard(thread_id).write(CANVAS_BOARD_KEY, payload, writer=actor)
    service.emit_live(
        thread_id,
        {
            "event": "canvas_updated",
            "task_id": "canvas",
            "version": next_version,
            "updated_by": actor,
        },
    )
    return payload


def _toposort_plan(items: list[PlanDraftItem]) -> list[PlanDraftItem]:
    by_id = {item.temp_id: item for item in items}
    if len(by_id) != len(items):
        raise ValueError("plan contains duplicate step ids")
    indegree = {item.temp_id: 0 for item in items}
    children: dict[str, list[str]] = {item.temp_id: [] for item in items}
    for item in items:
        for dep in item.depends_on:
            if dep == item.temp_id or dep not in by_id:
                raise ValueError(f"invalid dependency: {dep}")
            indegree[item.temp_id] += 1
            children[dep].append(item.temp_id)
    queue: deque[str] = deque(tid for tid, deg in indegree.items() if deg == 0)
    ordered: list[PlanDraftItem] = []
    while queue:
        tid = queue.popleft()
        ordered.append(by_id[tid])
        for child_id in children[tid]:
            indegree[child_id] -= 1
            if indegree[child_id] == 0:
                queue.append(child_id)
    if len(ordered) != len(items):
        raise ValueError("plan dependencies contain a cycle")
    return ordered


def mount_coordination_extra_routes(router: Any, service: Any, access: Any, runtime: Any) -> None:
    """Mount drafting, batch DAG dispatch, and shared canvas routes."""

    @router.post("/api/collab/{thread_id}/coordination/plan/draft")
    def draft_plan(thread_id: str, body: PlanDraftBody, request: Request):
        access.require_collaborative_thread(thread_id, request, write=True)
        goal = body.goal.strip()
        if not goal:
            raise HTTPException(409, "请先输入需要拆解的目标")
        executable = [m["id"] for m in service.members(thread_id) if m.get("executable")]
        if not executable:
            raise HTTPException(409, "当前没有可执行 AI 成员")
        workers = executable[:3]
        draft_items: list[dict[str, Any]] = []
        parallel_ids: list[str] = []
        for idx, member_id in enumerate(workers):
            lens_title, lens_guide = _SUBTASK_LENSES[idx % len(_SUBTASK_LENSES)]
            temp_id = f"step-{idx + 1}"
            parallel_ids.append(temp_id)
            draft_items.append(
                {
                    "temp_id": temp_id,
                    "assignee": member_id,
                    "prompt": f"围绕目标「{goal}」，从【{lens_title}】视角展开：{lens_guide}。请直接输出结构化 Markdown 结论。",
                    "depends_on": [],
                }
            )
        if len(executable) >= 2:
            draft_items.append(
                {
                    "temp_id": f"step-{len(parallel_ids) + 1}",
                    "assignee": executable[0],
                    "prompt": f"汇总前置子任务产出，围绕「{goal}」整合出一份最终结论对比表与可执行建议。",
                    "depends_on": parallel_ids,
                }
            )
        return {"goal": goal, "items": draft_items}

    @router.post("/api/collab/{thread_id}/coordination/plan/dispatch")
    def dispatch_plan(thread_id: str, body: PlanDispatchBody, request: Request):
        access.require_collaborative_thread(thread_id, request, write=True)
        if not getattr(runtime, "runner_enabled", False):
            raise HTTPException(503, "后台任务执行器暂不可用，请恢复服务后重试")
        try:
            ordered = _toposort_plan(body.items)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        actor = access.actor(request)
        id_map: dict[str, str] = {}
        created: list[dict[str, Any]] = []
        try:
            for item in ordered:
                deps = [id_map[dep] for dep in item.depends_on]
                task = service.create_task(
                    thread_id,
                    actor,
                    item.assignee,
                    item.prompt,
                    f"plan:{body.request_id}:{item.temp_id}",
                    deps,
                )
                id_map[item.temp_id] = task["id"]
                created.append(task)
                service.emit_live(
                    thread_id,
                    {
                        "event": "created",
                        "task_id": task["id"],
                        "member_id": task["member_id"],
                        "status": task["status"],
                    },
                )
        except PermissionError as exc:
            raise HTTPException(403, str(exc)) from exc
        except AsyncWorkQueueFullError as exc:
            raise HTTPException(429, "后台任务队列已满，请等待现有工作完成") from exc
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        return {"tasks": created}

    @router.get("/api/collab/{thread_id}/coordination/canvas")
    def get_canvas(thread_id: str, request: Request):
        access.require_collaborative_thread(thread_id, request)
        canvas = _read_canvas(service, thread_id)
        tasks = service.snapshot(thread_id)["tasks"]
        delivered = [t for t in tasks if t.get("background") and t.get("status") == "done"]
        return {**canvas, "delivered_count": len(delivered)}

    @router.post("/api/collab/{thread_id}/coordination/canvas")
    def update_canvas(thread_id: str, body: CanvasActionBody, request: Request):
        access.require_collaborative_thread(thread_id, request, write=True)
        actor = access.actor(request)
        if body.action == "revise":
            if not getattr(runtime, "runner_enabled", False):
                raise HTTPException(503, "后台任务执行器暂不可用，请恢复服务后重试")
            if not body.member_id.strip() or not body.instruction.strip():
                raise HTTPException(409, "请指定修订成员和修订要求")
            canvas = _read_canvas(service, thread_id)
            excerpt = body.selection.strip() or canvas["content"][:1500]
            prompt = (
                f"请仅针对共享画布「{canvas['title']}」的以下选定片段进行局部修订，保留原格式并直接给出修订后正文：\n\n"
                f"<excerpt>\n{excerpt}\n</excerpt>\n\n"
                f"修订要求：{body.instruction.strip()}"
            )
            try:
                task = service.create_task(
                    thread_id,
                    actor,
                    body.member_id.strip(),
                    prompt,
                    f"canvas-revise:{uuid4().hex[:12]}",
                    [],
                )
            except PermissionError as exc:
                raise HTTPException(403, str(exc)) from exc
            except ValueError as exc:
                raise HTTPException(409, str(exc)) from exc
            service.emit_live(
                thread_id,
                {
                    "event": "created",
                    "task_id": task["id"],
                    "member_id": task["member_id"],
                    "status": task["status"],
                },
            )
            return {"task": task, "canvas": canvas}

        if body.action == "merge_delivered":
            tasks = service.snapshot(thread_id)["tasks"]
            delivered = [
                t
                for t in tasks
                if t.get("background")
                and t.get("status") == "done"
                and str(t.get("result") or "").strip()
            ]
            if not delivered:
                raise HTTPException(409, "暂无可汇总的已完成交付成果")
            blocks = [
                f"## {t['member_id']} · {str(t['title'])[:48]}\n\n{str(t['result']).strip()}"
                for t in delivered[:12]
            ]
            content = "\n\n---\n\n".join(blocks)
            saved = _write_canvas(
                service,
                thread_id,
                title=body.title,
                content=content,
                actor=actor,
                note="汇总已交付成果",
            )
            return {**saved, "delivered_count": len(delivered)}

        return _write_canvas(
            service,
            thread_id,
            title=body.title,
            content=body.content,
            actor=actor,
            note="人工编辑保存",
        )
