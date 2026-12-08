"""Group fan-out stream driver — 蜂群 / 冒泡 cowork dispatch.

Extracted from ``realtime_team_stream.py``. Fans a message out to every
member agent in parallel and emits each persona reply as its own
group-chat bubble. Falls back to single-agent ReAct when the room has
<2 member agents or nobody answers, so the turn never stalls.

Public API (re-exported by ``realtime_team_stream``):

* ``_drive_group_fanout`` — fan the message out to every member agent.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import threading
from dataclasses import replace
from typing import Any

from runtime.memory.threads.event_log import EventLog
from runtime.platform.models import ParsedIntent
from runtime.protocol import (
    ItemStatus,
    McpToolCallItem,
    ReasoningItem,
    ServerMethod,
    SubagentItem,
    Turn,
    TurnStatus,
)
from runtime.sensing.gateway._team_stream_group_fanout_member import _GroupFanoutMemberMixin
from runtime.sensing.gateway._team_stream_group_fanout_trace import _GroupFanoutTraceMixin
from runtime.sensing.gateway.group_reply_stream import FanoutReplyEmitter, stream_worker_replies
from runtime.sensing.gateway.realtime_approval import GatewayApprovalProvider
from runtime.sensing.gateway.realtime_gateway import EventEmitter

_logger = logging.getLogger(__name__)


def _extract_mention_target(body: str, roster_members: list[dict[str, Any]]) -> str | None:
    """③ 从回复正文里解析 @ 到的成员名，用于气泡"回应 @谁"标注。"""
    if not body or not roster_members:
        return None
    for m in roster_members:
        display = str(m.get("display_name") or m.get("name") or "")
        parts = display.split()
        cands = {
            display,
            parts[0] if parts else display,
            display.replace(" ", ""),
        }
        if any(c and ("@" + c) in body for c in cands):
            return display
    return None


# ── 成员失败的错误净化 ──────────────────────────────────────────────
# 蜂群把成员异常(ConnectError/超时/429/权限)原样打进聊天气泡会让用户看到
# 一堆 SSL/traceback 噪音(thread t0Wn5Zhvh3VUFwoAR2uP4M: "⚠️ 钊审财 · 财报
# 研究员 未能回应 · ConnectError: [SSL: UNEXPECTED_EOF_WHILE_READING] …")。
# 用户需要知道"谁没答上、要不要紧",不需要底层异常串。这里把常见异常归类成
# 一句友好话术;原始细节只进日志/审计,不进聊天。
_SANITIZED_ERROR_HINTS: tuple[tuple[str, str], ...] = (
    ("codexsecurityerror", "Codex 安全配置校验未通过(请检查引擎配置)"),
    ("unsafe effective codex configuration", "Codex 安全配置校验未通过(请检查引擎配置)"),
    ("先在设置里连接 opencode zen", "OpenCode 未配置 API Key 或可用模型"),
    ("opencode zen", "OpenCode 未配置 API Key 或可用模型"),
    ("opencodeerror", "OpenCode 引擎未就绪(请检查模型与连接)"),
    ("codebuddy 官方账号登录已失效", "CodeBuddy 登录已失效，请重新登录"),
    ("codebuddy 官方账号验证失败", "CodeBuddy 登录已失效，请重新登录"),
    ("antigravity cli 没有返回回答", "Antigravity CLI 未返回回答"),
    ("deepseek harness (dsh) 没有返回回答", "DSH 引擎未返回回答"),
    ("ssl", "网络连接中断"),
    ("unexpected_eof", "网络连接中断"),
    ("timeout", "响应超时"),
    ("timed out", "响应超时"),
    ("connection refused", "服务未启动或拒绝连接"),
    ("connection reset", "连接被重置"),
    ("rate limit", "触发限流(稍后自动重试)"),
    ("429", "触发限流(稍后自动重试)"),
    ("quota", "额度不足"),
    ("auth", "鉴权失败"),
    ("permission denied", "权限不足"),
    ("permissionerror", "权限不足"),
    ("eacces", "权限不足"),
    ("eperm", "权限不足"),
    ("权限不足", "权限不足"),
    ("无权限", "权限不足"),
    ("403 forbidden", "权限不足"),
    ("model not found", "模型不可用"),
    ("model not found or", "模型不可用"),
    ("no model", "模型未配置"),
    ("context length", "上下文超长"),
    ("exceeds", "上下文超长"),
)


def _friendly_member_error(error: Any) -> str:
    raw = str(error or "").strip()
    if not raw:
        return "未能产生回复"
    lower = raw.lower()
    for hint, label in _SANITIZED_ERROR_HINTS:
        if hint in lower:
            return label
    # 兜底:绝不在气泡里展示原始异常堆栈/长串,只给类型名的简短形式。
    name = raw.splitlines()[0].strip()
    if len(name) <= 60:
        return f"异常({name})"
    return "未知异常(详见审计日志)"


def _fanout_member_context(ctx: dict[str, Any]) -> tuple[dict[str, Any], str]:
    """Clone the parent turn contract for every fan-out member.

    Group fan-out previously forwarded only the generated chat prompt.  That
    made a member silently fall back to its default mode even when the user had
    selected research/build/audit for this turn.  Keep the structured context
    for runtimes that consume it and a compact prompt addendum for lightweight
    persona lanes that only consume text.
    """

    member_context = dict(ctx)
    # Fanout lanes produce short conversational bubbles. The stack runner uses
    # this trusted internal flag to bypass JSON task planning and tool setup.
    member_context["direct_conversation_reply"] = True
    # These are group-driver implementation details, not child work policy.
    member_context.pop("agent_roster", None)
    member_context.pop("conversation_messages", None)
    member_context.pop("cowork_member_context_messages", None)
    member_context.pop("cowork_member_context_authorizations", None)
    member_context.pop("cowork_durable_context", None)
    # The context steward supplies an explicit, bounded history slice below.
    # Disable every implicit parent/per-role memory injection so it cannot
    # silently exceed that budget or bypass a cowork ContextGrant.
    member_context["context_steward_managed"] = True
    member_context["share_history"] = False

    from runtime.core.cerebrum._react_context_code import (
        _build_code_agent_mode_prompt,
        _build_personal_agent_mode_prompt,
        _build_workflow_preset_prompt,
    )
    from runtime.execution.misc.skill_policy import is_enforced_read_only_context

    sections: list[str] = []
    workflow_preset = str(member_context.get("workflow_preset") or "").strip()
    if workflow_preset:
        rendered = _build_workflow_preset_prompt(workflow_preset)
        if rendered:
            sections.append(rendered)
    agent_mode = str(member_context.get("agent_mode") or "").strip()
    if agent_mode:
        sections.append(_build_code_agent_mode_prompt(agent_mode))
    personal_mode = str(member_context.get("personal_mode") or "").strip().lower()
    if personal_mode:
        rendered = _build_personal_agent_mode_prompt(personal_mode)
        if rendered:
            sections.append(rendered)
        elif personal_mode == "research":
            sections.append(
                "<personal-mode>当前任务类型: research。先搜索、读取并交叉核对证据;"
                "优先一手来源,不要把未经验证的印象写成结论。</personal-mode>"
            )
    personal_instructions = str(member_context.get("personal_instructions") or "").strip()
    if personal_instructions:
        sections.append(
            "<inherited-personal-instructions>"
            + personal_instructions[:2000]
            + "</inherited-personal-instructions>"
        )
    mode_contract = str(member_context.get("mode_contract") or "").strip()
    if mode_contract:
        sections.append(
            "<inherited-mode-contract>" + mode_contract[:2000] + "</inherited-mode-contract>"
        )

    if is_enforced_read_only_context(member_context):
        member_context["tool_allowlist_read_only"] = True
    policy_prompt = "\n".join(sections)
    existing_addendum = str(member_context.get("system_addendum") or "").strip()
    if policy_prompt:
        member_context["system_addendum"] = "\n\n".join(
            part for part in (existing_addendum, policy_prompt) if part
        )
    return member_context, policy_prompt


def _select_fanout_members(
    ctx: dict[str, Any],
    members: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Apply the server-owned addressing plan before any model is launched.

    Explicit ``@agent`` mentions and multi-responder (swarm) plans run exactly
    the validated responders. A natural-language group request has none and
    uses the active roster, already limited to members the AI may answer for.
    The lifecycle rebuilds ``cowork_plan``/``cowork_responders`` from durable
    membership, so this function never trusts a client-provided roster expansion.
    """

    available = [member for member in members if isinstance(member, dict)]
    plan = ctx.get("cowork_plan")
    addressed = plan.get("addressed") if isinstance(plan, dict) else None
    raw_responders = ctx.get("cowork_responders")
    responders = (
        [str(value).strip() for value in raw_responders if str(value or "").strip()]
        if isinstance(raw_responders, list)
        else []
    )
    has_explicit_targets = isinstance(addressed, list) and bool(addressed)
    if has_explicit_targets or (isinstance(plan, dict) and plan.get("is_multi") and responders):
        allowed = set(responders)
        selected = [member for member in available if str(member.get("name") or "") in allowed]
        reason = "explicit_mentions" if has_explicit_targets else "planned_responders"
    else:
        selected = [
            m for m in available if not str(m.get("name") or "").startswith(("a2a_", "bot_"))
        ]
        reason = "group_request_or_mode"
    selected_ids = [str(member.get("name") or "") for member in selected]
    selected_set = set(selected_ids)
    excluded_ids = [
        str(member.get("name") or "")
        for member in available
        if str(member.get("name") or "") not in selected_set
    ]
    return selected, {
        "schema": "echo.cowork_member_routing.v1",
        "reason": reason,
        "available_member_count": len(available),
        "selected_member_count": len(selected),
        "selected_agent_ids": selected_ids,
        "excluded_agent_ids": excluded_ids,
    }


def _resolve_parent_session(turn: Turn, ctx: dict[str, Any]) -> Any:
    turn_engine = (
        str(getattr(getattr(turn, "execution", None), "engine", None) or "").strip().lower()
    )
    try:
        from runtime.platform.process.session import Session, current_session

        parent_session = current_session()
        if parent_session is None:
            params = getattr(turn, "params", None)
            actor = str(getattr(params, "owner_actor_id", None) or "").strip()
            tenant = str(getattr(params, "tenant_id", None) or "").strip()
            if actor and tenant:
                metadata = dict(ctx)
                metadata["tenant_id"] = tenant
                parent_session = Session(
                    actor=actor,
                    thread_id=turn.thread_id,
                    conversation_id=turn.thread_id,
                    turn_id=turn.id,
                    metadata=metadata,
                )
        if (
            parent_session is not None
            and turn_engine
            in {"codex", "opencode", "codebuddy", "antigravity", "dsh", "acp", "echo"}
            and not parent_session.metadata.get("_parent_execution_engine")
        ):
            parent_session = replace(
                parent_session,
                metadata={**parent_session.metadata, "_parent_execution_engine": turn_engine},
            )
        return parent_session
    except (ImportError, LookupError):
        return None


def _resolve_fanout_budget(ctx: dict[str, Any], member_count: int) -> tuple[str, int, int]:
    """Compute bounded ``swarm_scale_mode`` / ``fanout_scale_mode`` dispatch budget.

    Carries the capacity settings for ``team_swarm`` (``swarm_max_members``,
    ``swarm_max_concurrency``, ``echo.group_fanout_capacity.v1``).
    """
    scale_mode = (
        str(ctx.get("swarm_scale_mode") or ctx.get("fanout_scale_mode") or "safe").strip().lower()
    )
    if scale_mode not in {"safe", "full"}:
        scale_mode = "safe"
    requested_limit = ctx.get("swarm_max_members") or ctx.get("max_members")
    try:
        requested_limit_int = int(requested_limit) if requested_limit is not None else 0
    except (TypeError, ValueError):
        requested_limit_int = 0
    fanout_limit = (
        min(512, max(2, requested_limit_int or member_count))
        if scale_mode == "full"
        else min(32, max(2, requested_limit_int or member_count))
    )
    try:
        fanout_concurrency = int(ctx.get("swarm_max_concurrency") or 32)
    except (TypeError, ValueError):
        fanout_concurrency = 32
    return scale_mode, fanout_limit, max(1, min(64, fanout_concurrency))


class _GroupFanoutController(_GroupFanoutTraceMixin, _GroupFanoutMemberMixin):
    """Coordinates parallel cowork fan-out execution for a single realtime turn."""

    def __init__(
        self,
        runtime: Any,
        turn: Turn,
        log: EventLog,
        emitter: EventEmitter,
        intent: ParsedIntent,
        *,
        text: str,
    ) -> None:
        self.runtime = runtime
        self.turn = turn
        self.log = log
        self.emitter = emitter
        self.intent = intent
        self.text = text
        self.ctx: dict[str, Any] = getattr(intent, "user_context", None) or {}
        raw_team_pattern = self.ctx.get("team_pattern")
        self.team_pattern: dict[str, Any] = (
            dict(raw_team_pattern) if isinstance(raw_team_pattern, dict) else {}
        )
        self.parent_session = _resolve_parent_session(turn, self.ctx)
        self.member_context, _member_policy_prompt = _fanout_member_context(self.ctx)
        group_gateway_provider = GatewayApprovalProvider(
            emitter,
            asyncio.get_running_loop(),
            thread_id=str(self.ctx.get("thread_id") or turn.thread_id),
            turn_id=turn.id,
            trace_store=runtime._trace_store,
        )
        self.member_context["_codex_approval_provider"] = runtime._wrap_with_policy(
            group_gateway_provider
        )
        roster = self.ctx.get("agent_roster") or []
        raw_authorizations = self.ctx.get("cowork_member_context_authorizations")
        self.member_authorizations: dict[str, dict[str, Any]] = (
            raw_authorizations if isinstance(raw_authorizations, dict) else {}
        )
        members = [
            {
                "name": str(r.get("agent_id")),
                "display_name": str(r.get("display_name") or r.get("agent_id")),
                "description": str(r.get("description") or ""),
                "affinity": list(r.get("affinity") or [])
                if isinstance(r.get("affinity"), list)
                else [],
                "authorization": dict(self.member_authorizations.get(str(r.get("agent_id"))) or {}),
            }
            for r in roster
            if isinstance(r, dict) and r.get("agent_id")
        ]
        self.members, self.fanout_routing = _select_fanout_members(self.ctx, members)
        self.members.sort(
            key=lambda m: 0 if self._mentioned(str(m.get("display_name") or "")) else 1
        )
        self.has_remote_members = any(
            str(m.get("name") or "").startswith(("a2a_", "bot_")) for m in self.members
        )
        if self.has_remote_members:
            self.team_pattern["debate_rounds"] = 1
        from runtime.execution.agents.team_patterns import (
            pattern_member_context_mode,
            pattern_member_role,
        )

        self.pattern_id = str(self.team_pattern.get("id") or "parallel_roundtable")
        for index, member in enumerate(self.members):
            member["context_mode"] = pattern_member_context_mode(
                pattern_member_role(self.pattern_id, index)
            )
        self.context_engine_host = getattr(runtime, "_cowork_context_engine_host", None)
        self.context_engine_events: list[dict[str, Any]] = []
        self.context_engine_events_lock = threading.Lock()
        self.context_plan: Any = None
        self.team_trace_item: McpToolCallItem | None = None
        self.member_trace_items: dict[str, SubagentItem] = {}
        self.team_trace_started = 0.0
        self.planned_group_capacity: dict[str, Any] = {}
        self.collaboration_run_id: str | None = None
        self.context_lifecycle_admitted = False
        self.collaboration_run_worker = f"realtime:{os.getpid()}:{turn.id}"
        self.steering_cursors: dict[tuple[str, int], int] = {}
        self.steering_cursor_lock = threading.Lock()
        self._ambient_cancellation: Any = None
        self._event_loop: asyncio.AbstractEventLoop | None = None
        self._streaming_items: dict[str, Any] = {}
        self._streaming_lock = threading.Lock()

    def _plan_context(self) -> None:
        self._record_context_engine_hook("bootstrap")
        self._record_context_engine_hook(
            "ingest",
            session_id=self.turn.thread_id,
            turn_id=self.turn.id,
            message=self.text,
            is_heartbeat=False,
        )
        try:
            from runtime.memory.cowork.context_steward import plan_group_context

            raw_messages = self.ctx.get("conversation_messages")
            raw_histories = self.ctx.get("cowork_member_context_messages")
            durable_context = self.ctx.get("cowork_durable_context")
            self.context_plan = plan_group_context(
                self.text,
                self.members,
                list(raw_messages) if isinstance(raw_messages, list) else [],
                member_histories=(
                    {
                        str(agent_id): list(history)
                        for agent_id, history in raw_histories.items()
                        if isinstance(history, list)
                    }
                    if isinstance(raw_histories, dict)
                    else None
                ),
                durable_context=(
                    dict(durable_context) if isinstance(durable_context, dict) else None
                ),
                selection_engine=(
                    self.context_engine_host
                    or getattr(self.runtime, "_cowork_context_engine", None)
                ),
                session_id=self.turn.thread_id,
                turn_id=self.turn.id,
            )
            if self.context_plan.budget_tier == "long_project":
                self._record_context_engine_hook(
                    "compact",
                    session_id=self.turn.thread_id,
                    turn_id=self.turn.id,
                    reason="long_project_budget",
                    statistics={
                        "history_messages": self.context_plan.history_message_count,
                        "full_tokens": self.context_plan.full_context_estimated_tokens,
                        "selected_tokens": self.context_plan.selected_estimated_tokens,
                    },
                )
        except Exception as exc:  # noqa: BLE001 — current-message-only is the safe fallback
            _logger.warning("cowork context planning failed: %s", exc, exc_info=True)

    def _emit_fanout_audit(self, result: dict[str, Any]) -> None:
        arbitration = result.get("arbitration")
        if not isinstance(arbitration, dict):
            return
        with contextlib.suppress(Exception):
            audit_item = ReasoningItem(
                content=json.dumps(
                    {
                        "schema": "echo.group_fanout_audit.v1",
                        "arbitration": arbitration,
                        "quality": result.get("quality"),
                        "delivery": result.get("delivery"),
                        "capacity": result.get("capacity") or self.planned_group_capacity,
                        "pattern": result.get("pattern") or self.team_pattern or None,
                        "routing": result.get("routing") or self.fanout_routing,
                        "context_plan": result.get("context_plan"),
                    },
                    ensure_ascii=False,
                    sort_keys=True,
                ),
                status=ItemStatus.COMPLETED,
            )
            self.turn.items.append(audit_item)
            self.log.item_started(self.turn.thread_id, self.turn.id, audit_item)
            self.log.item_completed(self.turn.thread_id, self.turn.id, audit_item)

    async def _flush_cancelled_streaming_items(self) -> None:
        with self._streaming_lock:
            pending = list(self._streaming_items.values())
            self._streaming_items.clear()
        for item in pending:
            item.status = ItemStatus.INTERRUPTED
            payload = {
                "threadId": self.turn.thread_id,
                "turnId": self.turn.id,
                "item": item.model_dump(by_alias=True, mode="json"),
            }
            with contextlib.suppress(Exception):
                self.log.item_completed(self.turn.thread_id, self.turn.id, item)
                await self.emitter.notify(ServerMethod.ITEM_COMPLETED, payload)

    async def run(self) -> None:
        from runtime.execution.agents.group_fanout import (
            format_group_presence_reply,
            is_group_presence_query,
            run_group_fanout,
        )
        from runtime.execution.agents.team_patterns import pattern_member_role
        from runtime.safety.approval.cancellation import (
            CancellationSource,
            current_cancellation_token,
            scoped_cancellation,
        )

        self._event_loop = asyncio.get_running_loop()
        self._plan_context()
        if is_group_presence_query(self.text):
            await self._emit(
                format_group_presence_reply(self.members),
                display_name="协作状态",
                icon="●",
            )
            return
        if len(self.members) < 2 and not self.has_remote_members:
            self._record_fallback_audit("insufficient_members")
            await self._fallback_to_bound_model()
            return
        cancel_source = CancellationSource(parent=current_cancellation_token())

        async def _watch_interrupt() -> None:
            is_interrupted = getattr(self.emitter, "is_turn_interrupted", None)
            if not callable(is_interrupted):
                return
            try:
                while not cancel_source.is_cancelled:
                    if is_interrupted(self.turn.id):
                        cancel_source.cancel(reason="user interrupted turn")
                        return
                    await asyncio.sleep(0.1)
            except asyncio.CancelledError:
                return

        watcher = asyncio.create_task(_watch_interrupt())
        try:
            chat_members = list(self.members)
            verifier_agent_id = next(
                (
                    str(member.get("name") or "")
                    for index, member in enumerate(chat_members)
                    if pattern_member_role(str(self.team_pattern.get("id") or ""), index)
                    == "verifier"
                ),
                "",
            )
            spoke = 0
            fanout_cancelled = False
            if chat_members:
                await self._drain_pending_deliveries()
                scale_mode, fanout_limit, fanout_concurrency = _resolve_fanout_budget(
                    self.ctx, len(chat_members)
                )
                await self._start_group_trace(
                    chat_members,
                    max_members=fanout_limit,
                    max_concurrency=fanout_concurrency,
                    scale_mode=scale_mode,
                )
                self._start_persistent_collector(chat_members[:fanout_limit])
                self._ambient_cancellation = cancel_source.token
                debate_rounds = 1 if self.has_remote_members else self._wants_debate()
                reply_emitter = FanoutReplyEmitter(
                    self._emit,
                    mention_target=lambda body: _extract_mention_target(body, chat_members),
                    friendly_error=_friendly_member_error,
                    should_cancel=self._group_fanout_cancelled,
                )
                with scoped_cancellation(cancel_source.token):
                    result = await stream_worker_replies(
                        run_group_fanout,
                        self.text,
                        chat_members,
                        emit_reply=reply_emitter.reply,
                        max_pending=fanout_limit * 3,
                        agent_caller=self._member_caller,
                        max_members=fanout_limit,
                        max_concurrency=fanout_concurrency,
                        scale_mode=scale_mode,
                        turn_id=self.turn.id,
                        debate_rounds=debate_rounds,
                        mentioned=self._mentioned_names(),
                        speaker=str(
                            self.ctx.get("speaker_display_name")
                            or self.ctx.get("human_display_name")
                            or "用户"
                        ),
                        pattern=self.team_pattern or None,
                        semantic_reviewer=(
                            (
                                lambda prompt, timeout_s=120: self._semantic_reviewer(
                                    verifier_agent_id, prompt, timeout_s
                                )
                            )
                            if verifier_agent_id
                            and not self.has_remote_members
                            and str(self.team_pattern.get("id") or "") == "adversarial_review"
                            else None
                        ),
                        semantic_reviewer_agent_id=verifier_agent_id or None,
                        result_committer=self._record_persistent_reply,
                        should_cancel=self._group_fanout_cancelled,
                        should_cancel_member=self._group_fanout_member_cancelled,
                    )
                fanout_cancelled = bool(result.get("cancelled")) or self._group_fanout_cancelled()
                if fanout_cancelled:
                    self.turn.status = TurnStatus.CANCELLED
                    self.turn.outcome_reason = "user_cancelled"
                    await self._flush_cancelled_streaming_items()
                if self.context_plan is not None:
                    result["context_plan"] = self.context_plan.audit_dict()
                result["routing"] = self.fanout_routing
                self._emit_fanout_audit(result)
                for reply in result.get("replies", []):
                    await reply_emitter.reply(reply)
                spoke = reply_emitter.spoke
                summary = None if fanout_cancelled else self._group_summary(result)
                if summary:
                    await self._emit(summary)
                await self._complete_group_trace(result)
            if spoke == 0 and not fanout_cancelled and not self.has_remote_members:
                self._record_fallback_audit("no_member_response")
                await self._fallback_to_bound_model()
        except Exception as exc:  # noqa: BLE001 — never break the turn on a fan-out fault
            if self._group_fanout_cancelled():
                self.turn.status = TurnStatus.CANCELLED
                self.turn.outcome_reason = "user_cancelled"
                await self._flush_cancelled_streaming_items()
                return
            _logger.warning(
                "group fan-out failed (%s: %s) — falling back to react",
                type(exc).__name__,
                exc,
            )
            await self._fail_group_trace(exc)
            if self.has_remote_members:
                await self._emit("远程成员调用失败，请检查远程角色连接后重试。")
                return
            self._record_fallback_audit("exception", exc)
            await self._fallback_to_bound_model()
        finally:
            cancel_source.cancel(reason="fanout teardown")
            watcher.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await watcher


async def _drive_group_fanout(
    runtime: Any,
    turn: Turn,
    log: EventLog,
    emitter: EventEmitter,
    intent: ParsedIntent,
    *,
    text: str,
) -> None:
    """蜂群 / 冒泡: fan the message out to every member agent in parallel and
    emit each persona reply as its own group-chat bubble — the "boss speaks,
    everyone chimes in" experience. Falls back to the bound single-agent engine when the
    room has <2 member agents or nobody answers, so the turn never stalls.
    """
    controller = _GroupFanoutController(
        runtime,
        turn,
        log,
        emitter,
        intent,
        text=text,
    )
    await controller.run()
