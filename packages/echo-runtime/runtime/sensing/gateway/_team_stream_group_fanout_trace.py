"""Trace, persistent run/collector, and summary mixin for cowork group fan-out."""

from __future__ import annotations

import contextlib
import hashlib
import logging
import threading
import time
from typing import TYPE_CHECKING, Any

from runtime.memory.cowork.collaboration_collectors import (
    CollaborationSteeringConflictError,
)
from runtime.memory.threads.event_log import EventLog
from runtime.protocol import (
    AgentMessageItem,
    ItemStatus,
    McpToolCallItem,
    ServerMethod,
    SubagentItem,
    Turn,
)
from runtime.sensing.gateway.realtime_gateway import EventEmitter

_logger = logging.getLogger("runtime.sensing.gateway._team_stream_group_fanout")


def _capacity_tier(requested: int, dispatched: int) -> str:
    if requested >= 300:
        return "kimi_scale"
    if dispatched >= 64:
        return "large"
    if dispatched >= 16:
        return "team_scale"
    if dispatched >= 2:
        return "room_scale"
    return "single"


def _group_next_action_label(action: str) -> str:
    labels = {
        "use_primary_response": "采纳主视角继续",
        "use_primary_and_retry_failed_members": "采纳主视角，同时补看失败成员",
        "ask_members_to_expand": "请成员补充展开",
        "retry_or_fallback_to_single_agent": "重试成员或回退单 Agent",
        "fallback_to_single_agent": "回退单 Agent",
    }
    return labels.get(action, action.replace("_", " "))


class _GroupFanoutTraceMixin:
    """Group trace, persistent run ledger, and context lifecycle hooks."""

    if TYPE_CHECKING:
        runtime: Any
        turn: Turn
        log: EventLog
        emitter: EventEmitter
        text: str
        ctx: dict[str, Any]
        team_pattern: dict[str, Any]
        pattern_id: str
        fanout_routing: dict[str, Any]
        context_engine_host: Any
        context_engine_events: list[dict[str, Any]]
        context_engine_events_lock: threading.Lock
        context_plan: Any
        team_trace_item: McpToolCallItem | None
        member_trace_items: dict[str, SubagentItem]
        team_trace_started: float
        planned_group_capacity: dict[str, Any]
        collaboration_run_id: str | None
        context_lifecycle_admitted: bool
        collaboration_run_worker: str

    def _run_store(self) -> Any:
        store = getattr(self.runtime, "_collaboration_store", None)
        if store is not None:
            return store
        return getattr(getattr(self.runtime, "_app_state", None), "collaboration_store", None)

    def _record_context_engine_hook(self, hook: str, **kwargs: Any) -> dict[str, Any] | None:
        if self.context_engine_host is None:
            return None
        report = (
            self.context_engine_host.bootstrap_session(self.turn.thread_id)
            if hook == "bootstrap"
            else self.context_engine_host.invoke_hook(hook, **kwargs)
        )
        safe_report = {
            key: value
            for key, value in report.items()
            if key in {"hook", "status", "duration_ms", "error_type"}
        }
        with self.context_engine_events_lock:
            self.context_engine_events.append(safe_report)
        return safe_report

    async def _emit(
        self,
        body: str,
        *,
        display_name: str | None = None,
        agent_id: str | None = None,
        icon: str | None = None,
        reply_to: str | None = None,
    ) -> None:
        in_flight = None
        streaming_items = getattr(self, "_streaming_items", None)
        streaming_lock = getattr(self, "_streaming_lock", None)
        if agent_id and streaming_items is not None and streaming_lock is not None:
            with streaming_lock:
                in_flight = streaming_items.pop(agent_id, None)
        avatar_url: str | None = None
        if agent_id:
            try:
                from runtime.sensing.gateway.agents_router import _avatar_url_for

                avatar_url = _avatar_url_for(agent_id)
            except Exception:  # noqa: BLE001 — avatar is decoration; never break the turn
                avatar_url = None
            avatar_url = avatar_url or f"/api/agents/{agent_id}/avatar"
        item_kwargs: dict[str, Any] = {
            "text": body,
            "status": ItemStatus.COMPLETED,
            "agent_id": agent_id or None,
            "agent_display_name": display_name,
            "agent_avatar_url": avatar_url,
            "agent_icon": icon,
            "reply_to": reply_to,
        }
        if in_flight is not None:
            item_kwargs["id"] = in_flight.id
        item = AgentMessageItem(**item_kwargs)
        store = self._run_store()
        enqueue = getattr(store, "enqueue_collaboration_delivery", None)
        if self.collaboration_run_id and callable(enqueue):
            delivery_id = f"cowork-delivery:{item.id}"
            try:
                from runtime.sensing.gateway.collaboration_delivery_outbox import (
                    persist_collaboration_delivery,
                )

                delivery = enqueue(
                    delivery_id=delivery_id,
                    run_id=str(self.collaboration_run_id or ""),
                    session_id=self.turn.thread_id,
                    turn_id=self.turn.id,
                    payload={
                        "schema": "echo.collaboration_delivery_payload.v1",
                        "item": item.model_dump(by_alias=True, mode="json"),
                    },
                )
                persist_collaboration_delivery(
                    store,
                    delivery,
                    log=self.log,
                    worker_id=self.collaboration_run_worker,
                )
            except Exception as exc:  # noqa: BLE001 — retained for automatic/manual retry
                _logger.warning(
                    "cowork reply delivery queued for retry (%s): %s",
                    delivery_id,
                    exc,
                    exc_info=True,
                )
                return
        else:
            try:
                self.log.item_started(self.turn.thread_id, self.turn.id, item, durable=True)
                self.log.item_completed(self.turn.thread_id, self.turn.id, item, durable=True)
            except Exception as exc:  # noqa: BLE001 — do not announce non-durable output
                _logger.warning("cowork reply event-log write failed: %s", exc, exc_info=True)
                return
        self.turn.items.append(item)
        payload = {
            "threadId": self.turn.thread_id,
            "turnId": self.turn.id,
            "item": item.model_dump(by_alias=True, mode="json"),
        }
        with contextlib.suppress(Exception):
            if in_flight is None:
                await self.emitter.notify(ServerMethod.ITEM_STARTED, payload)
            await self.emitter.notify(ServerMethod.ITEM_COMPLETED, payload)

    async def _notify_started(self, item: Any) -> None:
        self.turn.items.append(item)
        with contextlib.suppress(Exception):
            self.log.item_started(self.turn.thread_id, self.turn.id, item)
        payload = {
            "threadId": self.turn.thread_id,
            "turnId": self.turn.id,
            "item": item.model_dump(by_alias=True, mode="json"),
        }
        with contextlib.suppress(Exception):
            await self.emitter.notify(ServerMethod.ITEM_STARTED, payload)

    async def _notify_completed(self, item: Any) -> None:
        with contextlib.suppress(Exception):
            self.log.item_completed(self.turn.thread_id, self.turn.id, item)
        payload = {
            "threadId": self.turn.thread_id,
            "turnId": self.turn.id,
            "item": item.model_dump(by_alias=True, mode="json"),
        }
        with contextlib.suppress(Exception):
            await self.emitter.notify(ServerMethod.ITEM_COMPLETED, payload)

    async def _drain_pending_deliveries(self) -> None:
        """Replay due results from interrupted prior turns before new work starts."""

        store = self._run_store()
        due = getattr(store, "due_collaboration_deliveries", None)
        if not callable(due):
            return
        try:
            from runtime.sensing.gateway.collaboration_delivery_outbox import (
                persist_collaboration_delivery,
            )

            for delivery in due(session_id=self.turn.thread_id, limit=100):
                item = persist_collaboration_delivery(
                    store,
                    delivery,
                    log=self.log,
                    worker_id=self.collaboration_run_worker,
                )
                payload = {
                    "threadId": str(delivery.get("session_id") or self.turn.thread_id),
                    "turnId": str(delivery.get("turn_id") or self.turn.id),
                    "item": item.model_dump(by_alias=True, mode="json"),
                }
                with contextlib.suppress(Exception):
                    await self.emitter.notify(ServerMethod.ITEM_STARTED, payload)
                    await self.emitter.notify(ServerMethod.ITEM_COMPLETED, payload)
        except Exception as exc:  # noqa: BLE001 — remaining rows stay queued
            _logger.warning("cowork delivery replay deferred: %s", exc, exc_info=True)

    def _finish_persistent_run(
        self,
        status: str,
        *,
        result: dict[str, Any] | None = None,
        error: str | None = None,
    ) -> None:
        """Close the durable run without making observability a failure source."""

        if not self.collaboration_run_id:
            return
        store = self._run_store()
        transition = getattr(store, "transition_collaboration_run", None)
        if not callable(transition):
            return
        try:
            read_collector = getattr(store, "collaboration_collector", None)
            close_collector = getattr(store, "close_collaboration_collector", None)
            collector = (
                read_collector(self.collaboration_run_id) if callable(read_collector) else None
            )
            if (
                isinstance(collector, dict)
                and collector.get("status") == "collecting"
                and callable(close_collector)
            ):
                close_collector(
                    self.collaboration_run_id,
                    status="cancelled" if status == "cancelled" else "failed",
                    reason=(
                        "collaboration cancelled by user"
                        if status == "cancelled"
                        else "parent fanout terminated before every registered member result arrived"
                    ),
                )
            transition(
                self.collaboration_run_id,
                status=status,
                result=result,
                error=error,
                worker_id=self.collaboration_run_worker,
                payload={"turn_id": self.turn.id},
            )
        except Exception as exc:  # noqa: BLE001 — trace persistence is best effort
            _logger.warning("cowork collaboration run finalization failed: %s", exc, exc_info=True)

    def _start_persistent_collector(self, group_members: list[dict[str, Any]]) -> None:
        """Register first-round member lanes before any worker can finish."""

        if not self.collaboration_run_id:
            return
        store = self._run_store()
        create_collector = getattr(store, "create_collaboration_collector", None)
        if not callable(create_collector):
            return
        child_ids = [str(member.get("name") or "") for member in group_members]
        child_ids = [child_id for child_id in child_ids if child_id]
        if not child_ids:
            return
        try:
            create_collector(
                run_id=self.collaboration_run_id,
                child_ids=child_ids,
                completion_policy="all",
            )
        except Exception as exc:  # noqa: BLE001 - execution remains authoritative
            _logger.warning("cowork collaboration collector setup failed: %s", exc, exc_info=True)

    def _record_persistent_reply(self, reply: dict[str, Any]) -> bool:
        """Atomically persist a lane unless a newer correction superseded it."""

        if (
            not self.collaboration_run_id
            or int(reply.get("round") or 1) != 1
            or bool(reply.get("cancelled"))
        ):
            return True
        store = self._run_store()
        record = getattr(store, "record_collaboration_collector_result", None)
        if not callable(record):
            return True
        child_id = str(reply.get("agent_id") or "")
        if not child_id:
            return True
        try:
            record(
                self.collaboration_run_id,
                child_id=child_id,
                status=(
                    "cancelled"
                    if bool(reply.get("cancelled"))
                    else "success"
                    if bool(reply.get("ok"))
                    else "failed"
                ),
                result={
                    "response_id": reply.get("response_id"),
                    "agent_id": child_id,
                    "display_name": reply.get("display_name"),
                    "reply": str(reply.get("reply") or "")[:16_000],
                    "error": str(reply.get("error") or "")[:4_000] or None,
                    "validation": reply.get("validation"),
                    "pattern_role": reply.get("pattern_role"),
                    "round": 1,
                    "context_delivery": reply.get("context_delivery"),
                    "session_compaction": reply.get("session_compaction"),
                    "steering_count": reply.get("steering_count", 0),
                    "steering_generation": reply.get("steering_generation"),
                    "steering_seq": reply.get("steering_seq", 0),
                },
                expected_generation=reply.get("steering_generation"),
                expected_steering_seq=reply.get("steering_seq", 0),
            )
        except CollaborationSteeringConflictError:
            return False
        except Exception as exc:  # noqa: BLE001 - execution remains authoritative
            _logger.warning(
                "cowork collaboration result persistence failed: %s",
                exc,
                exc_info=True,
            )
        return True

    async def _start_group_trace(
        self,
        group_members: list[dict[str, Any]],
        *,
        max_members: int,
        max_concurrency: int,
        scale_mode: str,
    ) -> None:
        """Expose lightweight cowork fanout as a first-class team run."""
        if not group_members:
            return
        from runtime.execution.agents.team_patterns import pattern_member_role

        self.team_trace_started = time.monotonic()
        dispatched_members = group_members[:max_members]
        self.planned_group_capacity = {
            "schema": "echo.group_fanout_capacity.v1",
            "requested_members": len(group_members),
            "dispatched_members": len(dispatched_members),
            "dropped_members": max(0, len(group_members) - len(dispatched_members)),
            "max_members": max_members,
            "max_concurrency": max_concurrency,
            "concurrency": max(1, min(len(dispatched_members), max_concurrency)),
            "scale_mode": scale_mode,
            "capacity_tier": _capacity_tier(len(group_members), len(dispatched_members)),
        }
        specs = []
        for index, member in enumerate(dispatched_members):
            planned_member = (
                self.context_plan.for_agent(member["name"])
                if self.context_plan is not None
                else None
            )
            specs.append(
                {
                    "agent_id": member["name"],
                    "display_name": member["display_name"],
                    "role": "cowork",
                    "pattern_role": pattern_member_role(self.pattern_id, index),
                    "task": self.text[:500],
                    "context": planned_member.audit_dict() if planned_member is not None else None,
                }
            )
        self.team_trace_item = McpToolCallItem(
            server="team",
            tool="team_swarm",
            arguments={
                "schema": "echo.group_fanout_run.v1",
                "mode": "cowork_swarm",
                "message": self.text[:1000],
                "specs": specs,
                "capacity": self.planned_group_capacity,
                "pattern": self.team_pattern or None,
                "routing": self.fanout_routing,
                "context_plan": (
                    self.context_plan.audit_dict() if self.context_plan is not None else None
                ),
                "context_engine": (
                    self.context_engine_host.describe()
                    if self.context_engine_host is not None
                    else None
                ),
                "context_engine_lifecycle": list(self.context_engine_events),
            },
            status=ItemStatus.IN_PROGRESS,
        )
        store = self._run_store()
        self._open_persistent_trace_run(store, dispatched_members)
        if self.collaboration_run_id:
            self.team_trace_item.arguments["collaboration_run_id"] = self.collaboration_run_id
        self._admit_context_lifecycle(store, dispatched_members)
        await self._notify_started(self.team_trace_item)
        for member in dispatched_members:
            agent_id = member["name"]
            display = member["display_name"]
            item = SubagentItem(
                subagent_id=agent_id,
                role="cowork",
                name=display,
                codename=display,
                parent_item_id=self.team_trace_item.id,
                summary="waiting for cowork fanout reply",
                status=ItemStatus.IN_PROGRESS,
            )
            self.member_trace_items[agent_id] = item
            await self._notify_started(item)

    def _open_persistent_trace_run(
        self, store: Any, dispatched_members: list[dict[str, Any]]
    ) -> None:
        create_run = getattr(store, "create_collaboration_run", None)
        claim_run = getattr(store, "claim_collaboration_run", None)
        if not (callable(create_run) and callable(claim_run)):
            return
        candidate_run_id = f"cowork-fanout:{self.turn.id}"
        try:
            create_run(
                run_id=candidate_run_id,
                session_id=self.turn.thread_id,
                room_id=str(self.ctx.get("cowork_room_id") or ""),
                turn_id=self.turn.id,
                kind="group_fanout",
                input={
                    "schema": "echo.group_fanout_run_input.v1",
                    "message": self.text[:1000],
                    "selected_agent_ids": [
                        str(member.get("name") or "") for member in dispatched_members
                    ],
                    "capacity": self.planned_group_capacity,
                    "pattern": self.team_pattern or None,
                    "routing": self.fanout_routing,
                    "context_plan": (
                        self.context_plan.audit_dict() if self.context_plan is not None else None
                    ),
                },
            )
            claim_run(
                candidate_run_id,
                worker_id=self.collaboration_run_worker,
                lease_seconds=360,
            )
            self.collaboration_run_id = candidate_run_id
        except Exception as exc:  # noqa: BLE001 — event log/UI still proceed
            _logger.warning("cowork collaboration run persistence failed: %s", exc, exc_info=True)

    def _admit_context_lifecycle(
        self, store: Any, dispatched_members: list[dict[str, Any]]
    ) -> None:
        admit_context = getattr(store, "admit_context_turn", None)
        if self.context_plan is None or not callable(admit_context) or self.team_trace_item is None:
            return
        try:
            lifecycle = admit_context(
                session_id=self.turn.thread_id,
                turn_id=self.turn.id,
                run_id=self.collaboration_run_id or "",
                message=self.text,
                receipt=self.context_plan.lifecycle_receipt(
                    [str(member.get("name") or "") for member in dispatched_members]
                ),
            )
            self.context_lifecycle_admitted = True
            self.team_trace_item.arguments["context_lifecycle"] = {
                "schema": lifecycle.get("schema"),
                "status": lifecycle.get("status"),
                "expected_members": lifecycle.get("expected_members"),
                "selected_tokens": lifecycle.get("selected_tokens"),
                "full_tokens": lifecycle.get("full_tokens"),
                "deep_recall": lifecycle.get("deep_recall"),
            }
        except Exception as exc:  # noqa: BLE001 — execution remains available
            _logger.warning(
                "cowork context lifecycle admission failed: %s",
                type(exc).__name__,
                exc_info=True,
            )

    def _settle_group_context_lifecycle(
        self, by_agent: dict[str, dict[str, Any]]
    ) -> dict[str, Any] | None:
        if not self.context_lifecycle_admitted:
            return None
        settle_context = getattr(self._run_store(), "settle_context_turn", None)
        if not callable(settle_context):
            return None
        try:
            outcomes = []
            for agent_id in self.member_trace_items:
                reply = by_agent.get(agent_id, {})
                body = str(reply.get("reply") or "").strip()
                error_code = str(reply.get("error") or "empty-or-cancelled").strip()
                committed = bool(reply.get("ok")) and bool(body)
                outcomes.append(
                    {
                        "agent_id": agent_id,
                        "status": "committed" if committed else "aborted",
                        "result_sha256": hashlib.sha256(
                            (body if committed else error_code).encode("utf-8")
                        ).hexdigest(),
                    }
                )
            settled = settle_context(self.turn.thread_id, self.turn.id, outcomes)
            context_lifecycle = {
                "schema": settled.get("schema"),
                "status": settled.get("status"),
                "expected_members": settled.get("expected_members"),
                "committed_members": settled.get("committed_members"),
                "aborted_members": settled.get("aborted_members"),
                "selected_tokens": settled.get("selected_tokens"),
                "full_tokens": settled.get("full_tokens"),
                "deep_recall": settled.get("deep_recall"),
            }
            if self.context_plan is not None:
                self._record_context_engine_hook(
                    "commit_turn",
                    session_id=self.turn.thread_id,
                    turn_id=self.turn.id,
                    advancement_key=f"{self.turn.thread_id}:{self.turn.id}",
                    receipt=self.context_plan.lifecycle_receipt(list(self.member_trace_items)),
                    outcomes=outcomes,
                )
                self._record_context_engine_hook(
                    "maintain",
                    session_id=self.turn.thread_id,
                    turn_id=self.turn.id,
                    outcome={
                        "status": settled.get("status"),
                        "committed_members": settled.get("committed_members"),
                        "aborted_members": settled.get("aborted_members"),
                    },
                )
            return context_lifecycle
        except Exception as exc:  # noqa: BLE001 — trace delivery must continue
            _logger.warning(
                "cowork context lifecycle settlement failed: %s",
                type(exc).__name__,
                exc_info=True,
            )
            return None

    async def _complete_group_trace(self, result: dict[str, Any]) -> None:
        cancelled = bool(result.get("cancelled"))
        replies = [reply for reply in result.get("replies", []) if isinstance(reply, dict)]
        by_agent = {str(reply.get("agent_id") or ""): reply for reply in replies}
        context_lifecycle = self._settle_group_context_lifecycle(by_agent)
        for agent_id, item in self.member_trace_items.items():
            reply = by_agent.get(agent_id, {})
            body = str(reply.get("reply") or "").strip()
            err = str(reply.get("error") or "").strip()
            ok = bool(reply.get("ok")) and bool(body)
            item.status = (
                ItemStatus.INTERRUPTED
                if bool(reply.get("cancelled"))
                else ItemStatus.COMPLETED
                if ok
                else ItemStatus.FAILED
            )
            item.summary = body[:2000] if body else None
            item.error = None if ok else (err or "empty cowork fanout reply")
            validation = reply.get("validation")
            item.iteration_count = max(
                1,
                int(validation.get("attempt_count") or 1) if isinstance(validation, dict) else 1,
            )
            await self._notify_completed(item)
        if self.team_trace_item is not None:
            ok = bool(result.get("ok"))
            self.team_trace_item.status = (
                ItemStatus.INTERRUPTED
                if cancelled
                else ItemStatus.COMPLETED
                if ok
                else ItemStatus.FAILED
            )
            self.team_trace_item.result = {
                "schema": "echo.group_fanout_result.v1",
                "collaboration_run_id": self.collaboration_run_id,
                "cancelled": cancelled,
                "count": result.get("count"),
                "spoke": result.get("spoke"),
                "attempt_count": result.get("attempt_count"),
                "quality_retry_count": result.get("quality_retry_count", 0),
                "recovered_after_retry_count": result.get("recovered_after_retry_count", 0),
                "dropped": result.get("dropped", 0),
                "capacity": result.get("capacity") or self.planned_group_capacity,
                "arbitration": result.get("arbitration"),
                "synthesis": result.get("synthesis"),
                "quality": result.get("quality"),
                "delivery": result.get("delivery"),
                "pattern": result.get("pattern") or self.team_pattern or None,
                "routing": result.get("routing") or self.fanout_routing,
                "context_plan": result.get("context_plan"),
                "context_lifecycle": context_lifecycle,
                "context_engine": (
                    self.context_engine_host.describe()
                    if self.context_engine_host is not None
                    else None
                ),
                "context_engine_lifecycle": list(self.context_engine_events),
                "replies": replies,
            }
            self.team_trace_item.error = (
                None if ok else str(result.get("error") or "no member replied")
            )
            self.team_trace_item.duration_ms = max(
                0,
                int((time.monotonic() - self.team_trace_started) * 1000),
            )
            await self._notify_completed(self.team_trace_item)
        compact_result = self._build_compact_result(result, replies, cancelled, context_lifecycle)
        self._finish_persistent_run(
            "cancelled" if cancelled else "completed" if bool(result.get("ok")) else "failed",
            result=compact_result if bool(result.get("ok")) else None,
            error=(
                "collaboration cancelled by user"
                if cancelled
                else None
                if bool(result.get("ok"))
                else str(result.get("error") or "no reply")
            ),
        )

    def _build_compact_result(
        self,
        result: dict[str, Any],
        replies: list[dict[str, Any]],
        cancelled: bool,
        context_lifecycle: dict[str, Any] | None,
    ) -> dict[str, Any]:
        return {
            "schema": "echo.group_fanout_durable_result.v1",
            "collaboration_run_id": self.collaboration_run_id,
            "ok": bool(result.get("ok")),
            "cancelled": cancelled,
            "count": result.get("count"),
            "spoke": result.get("spoke"),
            "attempt_count": result.get("attempt_count"),
            "quality_retry_count": result.get("quality_retry_count", 0),
            "recovered_after_retry_count": result.get("recovered_after_retry_count", 0),
            "dropped": result.get("dropped", 0),
            "capacity": result.get("capacity") or self.planned_group_capacity,
            "arbitration": result.get("arbitration"),
            "synthesis": result.get("synthesis"),
            "quality": result.get("quality"),
            "delivery": result.get("delivery"),
            "pattern": result.get("pattern") or self.team_pattern or None,
            "routing": result.get("routing") or self.fanout_routing,
            "context_plan": result.get("context_plan"),
            "context_lifecycle": context_lifecycle,
            "context_engine": (
                self.context_engine_host.describe()
                if self.context_engine_host is not None
                else None
            ),
            "context_engine_lifecycle": list(self.context_engine_events),
            "outcomes": [
                {
                    "response_id": reply.get("response_id"),
                    "agent_id": reply.get("agent_id"),
                    "display_name": reply.get("display_name"),
                    "ok": bool(reply.get("ok")),
                    "round": reply.get("round"),
                    "pattern_role": reply.get("pattern_role"),
                    "validation": reply.get("validation"),
                    "context_delivery": reply.get("context_delivery"),
                    "context_engine_lifecycle": reply.get("context_engine_lifecycle"),
                    "session_compaction": reply.get("session_compaction"),
                    "error": reply.get("error"),
                }
                for reply in replies
            ],
        }

    async def _fail_group_trace(self, exc: BaseException) -> None:
        if self.context_lifecycle_admitted and self.member_trace_items:
            settle_context = getattr(self._run_store(), "settle_context_turn", None)
            if callable(settle_context):
                failure_digest = hashlib.sha256(type(exc).__name__.encode("utf-8")).hexdigest()
                with contextlib.suppress(Exception):
                    settle_context(
                        self.turn.thread_id,
                        self.turn.id,
                        [
                            {
                                "agent_id": agent_id,
                                "status": "aborted",
                                "result_sha256": failure_digest,
                            }
                            for agent_id in self.member_trace_items
                        ],
                    )
        self._record_context_engine_hook(
            "maintain",
            session_id=self.turn.thread_id,
            turn_id=self.turn.id,
            outcome={"status": "aborted", "error_type": type(exc).__name__},
        )
        for item in self.member_trace_items.values():
            if item.status == ItemStatus.IN_PROGRESS:
                item.status = ItemStatus.FAILED
                item.error = f"{type(exc).__name__}: {exc}"
                await self._notify_completed(item)
        if (
            self.team_trace_item is not None
            and self.team_trace_item.status == ItemStatus.IN_PROGRESS
        ):
            self.team_trace_item.status = ItemStatus.FAILED
            self.team_trace_item.error = f"{type(exc).__name__}: {exc}"
            self.team_trace_item.duration_ms = max(
                0,
                int((time.monotonic() - self.team_trace_started) * 1000),
            )
            await self._notify_completed(self.team_trace_item)
        self._finish_persistent_run("failed", error=f"{type(exc).__name__}: {exc}")

    def _group_summary(self, result: dict[str, Any]) -> str | None:
        arbitration = result.get("arbitration")
        if not isinstance(arbitration, dict):
            return None
        synthesis = result.get("synthesis")
        answered = arbitration.get("answered_agent_ids")
        failed = arbitration.get("failed_agent_ids")
        empty = arbitration.get("empty_agent_ids")
        if isinstance(synthesis, dict):
            recommended = str(synthesis.get("recommended_next_action") or "").strip()
        else:
            recommended = str(arbitration.get("recommended_next_action") or "").strip()
        if not isinstance(answered, list):
            answered = []
        if not isinstance(failed, list):
            failed = []
        if not isinstance(empty, list):
            empty = []
        if len(answered) < 2 and not failed and not empty:
            return None
        distinct_answered = list(dict.fromkeys(answered))
        parts = [f"协作汇总: {len(distinct_answered)} 位成员已回应"]
        pattern = result.get("pattern")
        pattern_label = str(pattern.get("label") or "").strip() if isinstance(pattern, dict) else ""
        if pattern_label:
            parts.append(f"采用{pattern_label}")
        debate = result.get("debate")
        debate_rounds = debate.get("rounds") if isinstance(debate, dict) else None
        rounds = int(debate_rounds or arbitration.get("rounds") or 1)
        if rounds > 1:
            parts.append(f"共 {rounds} 轮成员互见辩论")
        delivery = result.get("delivery")
        if isinstance(delivery, dict):
            semantic_review = delivery.get("semantic_review")
            verdict = (
                str(semantic_review.get("verdict") or "").strip()
                if isinstance(semantic_review, dict)
                else ""
            )
            if verdict == "pass":
                parts.append("独立语义验证已通过")
            elif delivery.get("semantic_review_required"):
                parts.append("仍需语义或事实复核")
        recovered = int(result.get("recovered_after_retry_count") or 0)
        if recovered:
            parts.append(f"{recovered} 位成员经自动返工后通过验收")
        if recommended and recommended != "use_primary_response":
            parts.append(f"下一步建议: {_group_next_action_label(recommended)}")
        blocked = [str(x) for x in [*failed, *empty] if x]
        if blocked:
            parts.append(f"{len(blocked)} 位成员需要补看")
        headline = "；".join(parts) + "。"
        if len(distinct_answered) < 2:
            return headline
        replies = result.get("replies")
        if not isinstance(replies, list):
            return headline
        digest_lines: list[str] = []
        seen_members: set[str] = set()
        primary_id = (
            str(synthesis.get("primary_agent_id") or "").strip()
            if isinstance(synthesis, dict)
            else str(arbitration.get("primary_agent_id") or "").strip()
        )
        primary_line = ""
        for item in replies:
            if not isinstance(item, dict) or not item.get("ok"):
                continue
            aid = str(item.get("agent_id") or "").strip()
            body = " ".join(str(item.get("reply") or "").split())
            if not aid or not body or aid in seen_members:
                continue
            seen_members.add(aid)
            name = str(item.get("display_name") or aid).strip()
            short = body if len(body) <= 84 else body[:83].rstrip() + "…"
            digest_lines.append(f"- **{name}**：{short}")
            if aid == primary_id and not primary_line:
                primary_line = f"**主推结论（{name}）**：{short}"
        if len(digest_lines) < 2:
            return headline
        sections = [headline, "", "**观点速览**", *digest_lines[:6]]
        if primary_line:
            sections.extend(["", primary_line])
        return "\n".join(sections)
