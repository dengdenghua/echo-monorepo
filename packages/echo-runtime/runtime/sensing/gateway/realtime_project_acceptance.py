"""Review actual deliverables before advancing an owner-gated milestone."""

from runtime.projectos.acceptance import (
    DeliveryChangedError,
    delivery_accepted,
    delivery_fingerprint,
    has_delivery_content,
    record_delivery_acceptance,
)
from runtime.projectos.store import ProjectBindingChangedError
from runtime.protocol import ServerMethod


async def accept_delivery(
    runtime, turn, log, emitter, *, project_store, thread_id, milestone_id, owner_id, tenant_id
):
    async def emit(text):
        await runtime._emit_agent_message(turn, log, emitter, text)

    def check_access():
        if owner_id:
            from runtime.sensing.gateway.thread_access import ThreadAccessResolver

            access = ThreadAccessResolver(
                thread_store=runtime._thread_store,
                group_store=runtime._cowork_group_store,
                collaboration_store=runtime._collaboration_store,
            ).resolve(thread_id, owner_id, tenant_id)
            if not access.can_manage:
                raise PermissionError("project acceptance access changed")

    binding = {}
    snapshot = getattr(project_store, "binding_snapshot", None)
    if callable(snapshot):
        project, generation = snapshot(thread_id)
        binding = {"expected_thread_id": thread_id, "expected_binding_generation": generation}
    else:
        project = project_store.project_for_thread(thread_id)
    if project is None:
        await emit("当前对话尚未建立项目计划。")
        return
    milestone_id = milestone_id or project.current_ms
    milestone = (
        project_store.get_milestone(milestone_id) if milestone_id in project.milestone_ids else None
    )
    if milestone is None:
        # An unknown milestone id has no deliverables to review, so it lands on
        # the same message the empty-task branch below emits.
        await emit("当前阶段尚未完成交付，请先完成任务后再申请验收。")
        return
    tasks = project_store.tasks_for_milestone(milestone.id)
    if not tasks or any(t.status != "done" for t in tasks):
        await emit("当前阶段尚未完成交付，请先完成任务后再申请验收。")
        return
    if any(not has_delivery_content(t.output) for t in tasks):
        await emit(
            "当前阶段有任务未提供交付内容，不能只凭完成状态验收。请先补充交付物后重新申请验收。"
        )
        return
    fingerprint = delivery_fingerprint(milestone, tasks)
    if delivery_accepted(project_store, project.id, milestone, tasks):
        check_access()
        await emit("本阶段交付已通过验收，无需重复确认。")
        return
    preview = "\n".join(
        [
            f"阶段验收：{milestone.name}",
            "验收标准：",
            *milestone.success_criteria,
            "交付记录：",
            *[
                f"{t.goal}\n任务验收标准：{'；'.join(t.acceptance_criteria) or '按阶段标准验收'}\n交付：{t.output}"
                for t in tasks
            ],
        ]
    )
    await emit(preview)
    try:
        result = await emitter.request_approval(
            ServerMethod.REQ_COMMAND_APPROVAL,
            {
                "threadId": thread_id,
                "turnId": turn.id,
                "itemId": fingerprint,
                "tool": "project_acceptance",
                "argsPreview": preview,
                "detail": "确认本阶段交付符合标准。此操作记录验收，不自动启动下一阶段。",
                "timeoutMs": 120000,
            },
            timeout=120.0,
        )
    except Exception:
        await emit("验收未完成，项目保持待验收。")
        return
    if (result or {}).get("action") != "accept" or emitter.is_turn_interrupted(turn.id):
        await emit("本阶段尚未通过验收，可以提出修改要求后重新交付。")
        return
    check_access()
    current = project_store.project_for_thread(thread_id)
    fresh = project_store.get_milestone(milestone.id)
    if (
        current is None
        or current.id != project.id
        or milestone.id not in current.milestone_ids
        or fresh is None
        or fingerprint
        != delivery_fingerprint(fresh, project_store.tasks_for_milestone(milestone.id))
    ):
        await emit("交付内容或项目已变化，请重新验收最新版本。")
        return
    try:
        record_delivery_acceptance(
            project_store,
            project.id,
            {"milestone_id": milestone.id, "fingerprint": fingerprint, "actor": owner_id},
            **binding,
        )
    except (DeliveryChangedError, ProjectBindingChangedError):
        await emit("交付内容或项目已变化，请重新验收最新版本。")
        return
    await emit("阶段验收已记录。发送 /project run 可继续推进项目；未自动启动下一阶段。")
