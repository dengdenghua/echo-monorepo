"""Explicit Project OS command bridge for the realtime runtime.

Split out of ``realtime_cerebrum.py``: the Project OS control-command
parser, the milestone/todo mapping helpers and the ``_drive_project_os``
driver that runs Project OS directly from a cowork thread after an explicit
``/project`` command. Project binding is independent from the group's response
mode; ordinary chat messages never enter this driver.

Every function takes the owning ``CerebrumRuntime`` as its first
argument; cross-method calls go through the runtime so subclass
overrides keep working.
"""

from __future__ import annotations

import asyncio
import re
import shlex
from typing import TYPE_CHECKING, Any

from runtime.platform.models import ParsedIntent
from runtime.protocol import TodoEntry, TodoListItem

if TYPE_CHECKING:
    from runtime.memory.threads.event_log import EventLog
    from runtime.protocol import Turn
    from runtime.sensing.gateway.realtime_cerebrum import CerebrumRuntime
    from runtime.sensing.gateway.realtime_gateway import EventEmitter


_PROJECT_OS_HELP = """Project OS 控制命令（在工作群中显式调用）：

- /project run <目标>（或 /project start <目标>）—— 显式创建或继续推进项目
- /project review <方案编号> —— 重新提交保留的立项方案，由用户审批，不启动执行
- /project refine <方案编号> <补充意见> —— 多轮修订需求草案，不批准或启动项目
- /project tick —— 审批当前阶段后只推进一个周期
- /project report（或 /project pm）—— PM 驾驶舱：里程碑健康度 / 风险 / 下一步动作 / 指派
- /project retro —— 项目复盘：交付、失败、重试、耗时、建议
- /project accept [阶段ID] —— 审阅交付物并提交本阶段人工验收
- /project budget <美元上限|off> —— 审批调整 AI 子任务预算，off 关闭上限
- /project recover [tasks=T1,T2] [run] —— 恢复被阻塞的项目（可指定重跑任务）
- /project task <task_id> <reassign|reset|complete|skip> [agent=agent-id] [reason=...] [run]
    - reassign agent=xxx —— 换人重派
    - reset —— 重置重跑
    - complete output="<结果>" —— 人工验收通过
    - skip reason="<原因>" —— 跳过该节点

只有显式输入 /project run <目标> 才会进入里程碑驱动的 Project OS 执行。"""


def _add_project_planning_hooks(
    runtime: Any,
    turn: Any,
    project_hooks: dict[str, Any],
) -> None:
    """Materialize native planning hooks when app wiring omitted them."""

    if "prepare_initiation" in project_hooks:
        return
    from functools import partial

    from runtime.execution.model_services import native_model_services
    from runtime.projectos.initiation import prepare_proposal
    from runtime.projectos.llm_hooks import create_llm_hooks

    router, planning_model = native_model_services(runtime._stack)
    selected_model = (turn.params.model if turn.params else None) or planning_model
    if router is not None and not selected_model:
        default_model = getattr(router, "default_model", None)
        selected_model = default_model() if callable(default_model) else default_model
    if router is None or not selected_model:
        return
    selected_hooks = create_llm_hooks(
        router,
        model=str(selected_model),
        subagent_runner=runtime._subagent_runner,
    )
    project_hooks.update(
        {key: value for key, value in selected_hooks.items() if key not in project_hooks}
    )
    project_hooks["prepare_initiation"] = partial(
        prepare_proposal,
        router,
        model=str(selected_model),
    )


def _is_project_os_command(text: str) -> bool:
    """Return whether ``text`` explicitly addresses the Project OS command."""

    raw = str(text or "").strip()
    return raw == "/project" or (
        raw.startswith("/project") and raw[len("/project") : len("/project") + 1].isspace()
    )


def _format_project_os_result(state: dict[str, Any]) -> str:
    """Human-readable Project OS result for the realtime chat surface."""
    raw_project = state.get("project")
    project: dict[str, Any] = raw_project if isinstance(raw_project, dict) else {}
    raw_result = state.get("result")
    result: dict[str, Any] = raw_result if isinstance(raw_result, dict) else {}
    raw_milestones = state.get("milestones")
    milestones: list[Any] = raw_milestones if isinstance(raw_milestones, list) else []
    raw_tasks = state.get("tasks")
    tasks_by_ms: dict[str, Any] = raw_tasks if isinstance(raw_tasks, dict) else {}
    roster = [str(member) for member in (state.get("roster") or []) if str(member).strip()]

    project_name = str(project.get("name") or "当前项目")
    project_id = str(project.get("id") or "")
    status = str(result.get("final_status") or project.get("status") or "running")
    ticks = result.get("ticks")

    reused = bool(state.get("reused"))
    control = state.get("control") if isinstance(state.get("control"), dict) else None
    if control:
        headline = "Project OS 已执行控制命令。"
    else:
        headline = (
            "立项已通过，项目计划已建立，等待启动。"
            if state.get("initiated_only")
            else "Project OS 已继续推进项目。"
            if reused
            else "Project OS 已接管并运行项目。"
        )
    lines = [
        headline,
        "",
    ]
    if project_id:
        lines.append(f"项目：{project_name}（{project_id}）")
    else:
        lines.append(f"项目：{project_name}")
    lines.append(f"状态：{status}" + (f" · ticks {ticks}" if ticks is not None else ""))
    if roster:
        lines.append(f"成员：{', '.join(roster)}")
    lines.append("")
    lines.append("里程碑进展：")

    for milestone in milestones[:6]:
        if not isinstance(milestone, dict):
            continue
        ms_id = str(milestone.get("id") or "")
        ms_name = str(milestone.get("name") or ms_id or "milestone")
        ms_status = str(milestone.get("status") or "pending")
        tasks = tasks_by_ms.get(ms_id) if isinstance(tasks_by_ms, dict) else []
        tasks = tasks if isinstance(tasks, list) else []
        done = sum(1 for task in tasks if isinstance(task, dict) and task.get("status") == "done")
        lines.append(f"- {ms_name}：{ms_status} · {done}/{len(tasks)} 任务完成")
        assignments: list[str] = []
        for task in tasks[:4]:
            if not isinstance(task, dict):
                continue
            task_id = str(task.get("id") or "")
            assignee = str(task.get("assigned_agent") or task.get("assigned_role") or "")
            task_status = str(task.get("status") or "")
            if task_id and assignee:
                assignments.append(f"{task_id}->{assignee}({task_status})")
        if assignments:
            lines.append(f"  派发：{', '.join(assignments)}")
    if len(milestones) > 6:
        lines.append(f"- 其余 {len(milestones) - 6} 个里程碑已省略，可在 Project OS 视图继续查看。")
    # 现实 PM 摘要：健康度、风险、下一步、复盘。
    pm = state.get("pm") if isinstance(state.get("pm"), dict) else None
    if pm:
        lines.append("")
        lines.append("PM 驾驶舱：")
        health_label = {
            "on_track": "正常",
            "at_risk": "有风险",
            "overdue": "已逾期",
            "blocked": "阻塞",
            "completed": "完成",
        }
        for m in (pm.get("milestones") or [])[:8]:
            if not isinstance(m, dict):
                continue
            h = health_label.get(str(m.get("health")), str(m.get("health") or ""))
            tag = f" · {h}"
            if m.get("overdue_tasks"):
                tag += f" · 逾期{len(m['overdue_tasks'])}"
            lines.append(
                f"- {m.get('name')}：{m.get('done')}/{m.get('total')} · {int((m.get('progress') or 0) * 100)}%{tag}"
            )
        risks = pm.get("risks") or []
        if risks:
            lines.append(f"风险/阻塞（{len(risks)}）：")
            for r in risks[:5]:
                if isinstance(r, dict):
                    lines.append(
                        f"  - [{r.get('health')}] {r.get('milestone') or r.get('task')}：{r.get('detail')}"
                    )
        actions = pm.get("next_actions") or []
        if actions:
            lines.append("下一步：")
            for a in actions[:5]:
                if isinstance(a, dict):
                    lines.append(f"  - {a.get('priority')} {a.get('task')} · {a.get('milestone')}")
        retro = state.get("retro") if isinstance(state.get("retro"), dict) else None
        if retro:
            lines.append("复盘：")
            lines.append(
                f"  - {retro.get('done_tasks')}/{retro.get('task_count')} 任务完成"
                + (f" · 失败 {retro.get('failed_tasks')}" if retro.get("failed_tasks") else "")
                + (
                    f" · 重试 {retro.get('attempts_total')} 次"
                    if (retro.get("attempts_total") or 0) > (retro.get("task_count") or 0)
                    else ""
                )
                + (f" · 耗时 {retro.get('duration_days')} 天" if retro.get("duration_days") else "")
            )
            for rec in (retro.get("recommendations") or [])[:3]:
                lines.append(f"  - 💡 {rec}")
    waiting = [
        event.split(":", 1)[1]
        for tick in result.get("history", [])
        for event in tick.get("events", [])
        if event.startswith("awaiting_owner_acceptance:")
    ]
    phase_wait = [
        event.split(":", 1)[1]
        for tick in result.get("history", [])
        for event in tick.get("events", [])
        if event.startswith("awaiting_phase_authorization:")
    ]
    budget_wait = any(
        event.startswith("project_budget_paused:")
        for tick in result.get("history", [])
        for event in tick.get("events", [])
    )
    if budget_wait:
        explanation = next(
            (
                a.get("task")
                for a in (pm or {}).get("next_actions", [])
                if a.get("type") == "budget_review"
            ),
            None,
        )
        lines.extend(["", explanation or "预算检查未通过，后续任务已暂停，请检查费用回报与上限。"])
    elif phase_wait:
        lines.extend(
            ["", "下一阶段尚未授权。发送 /project run 审阅该阶段成员与预算，通过审批后才启动。"]
        )
    elif waiting:
        lines.extend(
            [
                "",
                f"本阶段交付已准备好，等待你的验收。输入 /project accept {waiting[-1]} 审阅成果；验收前不进入下一阶段。",
            ]
        )
    elif status == "blocked":
        lines.append("")
        lines.append("项目已阻塞；请处理失败任务、验收条件或依赖后再继续推进。")
    elif status not in {"done", "failed"}:
        lines.append("")
        lines.append("项目还未结束；后续回合会继续从当前 Project OS 状态推进。")
    # 对话框交互引导：告诉用户接下来可以用什么命令继续推进 / 查看管理视图。
    lines.append("")
    lines.append(
        "下一步可输入：/project report（PM 驾驶舱）· /project retro（复盘）"
        + (
            " · /project recover（恢复项目）"
            if status == "blocked"
            else " · /project help（全部命令）"
        )
    )
    return "\n".join(lines)


def _project_os_todo_item(state: dict[str, Any]) -> TodoListItem | None:
    """Map Project OS milestones to the existing realtime todo-list item."""
    raw_project = state.get("project")
    project: dict[str, Any] = raw_project if isinstance(raw_project, dict) else {}
    raw_milestones = state.get("milestones")
    milestones: list[Any] = raw_milestones if isinstance(raw_milestones, list) else []
    raw_tasks = state.get("tasks")
    tasks_by_ms: dict[str, Any] = raw_tasks if isinstance(raw_tasks, dict) else {}
    if not milestones:
        return None

    def _status(raw: Any) -> str:
        value = str(raw or "").strip()
        if value == "done":
            return "completed"
        if value in {"active", "in_progress", "running"}:
            return "in_progress"
        if value in {"blocked", "failed"}:
            return "blocked"
        return "pending"

    entries: list[TodoEntry] = []
    for milestone in milestones:
        if not isinstance(milestone, dict):
            continue
        ms_id = str(milestone.get("id") or "").strip()
        name = str(milestone.get("name") or ms_id or "milestone").strip()
        status = _status(milestone.get("status"))
        tasks = tasks_by_ms.get(ms_id) if isinstance(tasks_by_ms, dict) else []
        tasks = tasks if isinstance(tasks, list) else []
        done = sum(1 for task in tasks if isinstance(task, dict) and task.get("status") == "done")
        suffix = f" · {done}/{len(tasks)} tasks" if tasks else ""
        entries.append(TodoEntry(title=f"{name}{suffix}", status=status))
    if not entries:
        return None

    project_name = str(project.get("name") or "Project OS").strip()
    project_id = str(project.get("id") or "").strip()
    explanation = f"Project OS · {project_name}" + (f" ({project_id})" if project_id else "")
    return TodoListItem(explanation=explanation, plan=entries)


def _parse_project_os_control(text: str) -> dict[str, Any] | None:
    """Parse an explicit Project OS command independently of response mode."""
    raw = str(text or "").strip()
    if not _is_project_os_command(raw):
        return None
    refine = re.match(r"^/project\s+refine\s+([a-zA-Z0-9_-]+)\s+([\s\S]+)$", raw)
    if refine:
        return {"type": "refine", "proposal_id": refine[1], "feedback": refine[2].strip()}
    try:
        parts = shlex.split(raw)
    except ValueError:
        return {"type": "help"}
    if len(parts) < 2:
        return {"type": "help"}
    command = parts[1].lower()
    rest = parts[2:]

    if command == "tick":
        return {"type": "run", "goal": "", "max_ticks": 1} if not rest else {"type": "help"}

    if command == "review":
        return {"type": "review", "proposal_id": rest[0]} if len(rest) == 1 else {"type": "help"}

    if command in {"run", "start"}:
        while (
            len(rest) >= 2 and rest[0].lower() == "/project" and rest[1].lower() in {"run", "start"}
        ):
            rest = rest[2:]
        return {"type": "run", "goal": " ".join(rest).strip()}

    def _kv(tokens: list[str]) -> dict[str, str]:
        out: dict[str, str] = {}
        for token in tokens:
            if "=" not in token:
                continue
            key, value = token.split("=", 1)
            key = key.strip().lower()
            if key:
                out[key] = value.strip()
        return out

    if command == "recover":
        opts = _kv(rest)
        task_ids = [
            item.strip()
            for item in opts.get("tasks", opts.get("task_ids", "")).split(",")
            if item.strip()
        ]
        return {
            "type": "recover",
            "task_ids": task_ids,
            "run": "run" in rest or opts.get("run", "").lower() in {"1", "true", "yes"},
        }
    if command == "task" and len(rest) >= 2:
        task_id = rest[0]
        action = rest[1].lower()
        tail = rest[2:]
        opts = _kv(tail)
        return {
            "type": "task",
            "task_id": task_id,
            "action": action,
            "assigned_agent": opts.get("agent") or opts.get("assigned_agent"),
            "assigned_role": opts.get("role") or opts.get("assigned_role"),
            "reason": opts.get("reason", ""),
            "output": opts.get("output"),
            "run": "run" in tail or opts.get("run", "").lower() in {"1", "true", "yes"},
            "cascade": opts.get("cascade", "true").lower() not in {"0", "false", "no"},
        }
    if command in {"report", "pm"}:
        return {"type": "report"}
    if command == "accept":
        return {"type": "accept", "milestone_id": rest[0] if rest else ""}
    if command == "budget":
        return {"type": "budget", "value": rest[0] if len(rest) == 1 else ""}
    if command in {"retro", "retrospective"}:
        return {"type": "retro"}
    return {"type": "help"}


async def _drive_project_os(
    runtime: CerebrumRuntime,
    turn: Turn,
    log: EventLog,
    emitter: EventEmitter,
    intent: ParsedIntent,
    *,
    thread_id: str,
    text: str,
    leader: Any = None,
) -> None:
    """Handle an explicit Project OS command from a cowork thread."""
    from runtime.projectos.worker import run_project_worker
    from runtime.safety.approval.cancellation import OperationCancelled
    from runtime.sensing.gateway._realtime_cerebrum_project_os_helpers import (
        apply_approved_initiation_milestones,
        configure_project_os_store_and_hooks,
        emit_project_os_outcome,
        execute_project_os_sync,
        handle_project_os_pre_run_actions,
        parse_control_and_prepare_goal,
        resolve_project_os_principal,
    )

    if runtime._cowork_group_store is None:
        await runtime._emit_agent_message(
            turn,
            log,
            emitter,
            "Project OS 需要先绑定协作组；当前线程还没有可用的 cowork group。",
        )
        return

    control = _parse_project_os_control(text)
    if control is not None and control.get("type") == "help":
        await runtime._emit_agent_message(turn, log, emitter, _PROJECT_OS_HELP)
        return

    context = intent.user_context if isinstance(intent.user_context, dict) else {}
    owner_id, tenant_id, authenticated_project = resolve_project_os_principal(
        runtime, emitter, context, thread_id
    )
    project_store, project_hooks = configure_project_os_store_and_hooks(
        runtime,
        turn,
        emitter,
        leader,
        thread_id=thread_id,
        owner_id=owner_id,
        tenant_id=tenant_id,
        authenticated_project=authenticated_project,
        add_planning_hooks_fn=_add_project_planning_hooks,
    )

    early_msg, parsed = parse_control_and_prepare_goal(
        control=control,
        project_store=project_store,
        thread_id=thread_id,
        intent=intent,
        text=text,
        context=context,
        help_text=_PROJECT_OS_HELP,
    )
    if early_msg is not None:
        await runtime._emit_agent_message(turn, log, emitter, early_msg)
        return

    goal = parsed["goal"]
    name = parsed["name"]
    max_ticks = parsed["max_ticks"]
    control = parsed["control"]
    explicit_project_request = _is_project_os_command(text)

    newly_initiated = False
    if control is None and project_store.project_for_thread(thread_id) is None:
        from runtime.sensing.gateway.realtime_project_initiation import initiate_project

        proposal = await initiate_project(
            runtime,
            turn,
            log,
            emitter,
            thread_id=thread_id,
            goal=goal,
            owner_id=owner_id,
            tenant_id=tenant_id,
            leader=leader,
            explicit_project_request=explicit_project_request,
            prepare=project_hooks.get("prepare_initiation"),
            review_id=parsed["review_id"],
            refine_id=parsed["refine_id"],
            feedback=parsed["feedback"],
        )
        if proposal is None:
            return
        newly_initiated = True
        name, goal = apply_approved_initiation_milestones(runtime, leader, proposal, project_hooks)

    if not await handle_project_os_pre_run_actions(
        runtime=runtime,
        turn=turn,
        log=log,
        emitter=emitter,
        project_store=project_store,
        thread_id=thread_id,
        control=control,
        owner_id=owner_id,
        tenant_id=tenant_id,
    ):
        return

    if control and control.get("type") == "recover" and control.get("run"):
        await runtime._emit_agent_message(
            turn,
            log,
            emitter,
            "正在恢复项目并继续推进。我会检查待办、执行任务并核对验收结果；完成或遇到阻塞时会在这里说明。",
        )
    try:
        state = await run_project_worker(
            lambda: execute_project_os_sync(
                runtime=runtime,
                project_store=project_store,
                thread_id=thread_id,
                control=control,
                project_hooks=project_hooks,
                owner_id=owner_id,
                tenant_id=tenant_id,
                max_ticks=max_ticks,
                name=name,
                goal=goal,
                newly_initiated=newly_initiated,
                help_text=_PROJECT_OS_HELP,
            ),
            lambda: emitter.is_turn_interrupted(turn.id),
        )
    except OperationCancelled as exc:
        raise asyncio.CancelledError() from exc
    except ValueError as exc:
        await runtime._emit_agent_message(
            turn,
            log,
            emitter,
            f"项目计划暂未就绪：{exc}。已保留当前方案，请调整后重试。",
        )
        return
    if not state.get("ok", True):
        await runtime._emit_agent_message(
            turn,
            log,
            emitter,
            str(state.get("message") or "Project OS 控制命令无法执行。"),
        )
        return

    await emit_project_os_outcome(
        runtime,
        turn,
        log,
        emitter,
        state=state,
        project_store=project_store,
        thread_id=thread_id,
        newly_initiated=newly_initiated,
        todo_item_fn=_project_os_todo_item,
        format_result_fn=_format_project_os_result,
    )
