"""Member invocation, continuation, steering, and fallback mixin for cowork fan-out."""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import logging
import os
import threading
import time
from typing import TYPE_CHECKING, Any

from runtime.memory.threads.event_log import EventLog
from runtime.platform.models import ParsedIntent
from runtime.protocol import ItemStatus, ReasoningItem, Turn
from runtime.sensing.gateway.realtime_approval import GatewayApprovalProvider
from runtime.sensing.gateway.realtime_gateway import EventEmitter

_logger = logging.getLogger("runtime.sensing.gateway._team_stream_group_fanout")

_DEBATE_CUES = (
    "辩论",
    "反驳",
    "挑战",
    "谁不同意",
    "谁反对",
    "互怼",
    "打擂台",
    "互驳",
    "观点交锋",
    "交叉核查",
    "交叉验证",
    "复核",
    "评审",
    "审查",
    "红蓝",
    "优缺点",
    "权衡",
    "分歧",
    "不同角度",
    "三个角度",
    "多个角度",
    "边界风险",
    "battle",
    "debate",
    "rebut",
    "cross-check",
    "tradeoff",
    "review",
)


class _GroupFanoutMemberMixin:
    """Member execution, continuation checkpointing, steering, and fallback handling."""

    if TYPE_CHECKING:
        runtime: Any
        turn: Turn
        log: EventLog
        emitter: EventEmitter
        intent: ParsedIntent
        text: str
        ctx: dict[str, Any]
        team_pattern: dict[str, Any]
        parent_session: Any
        member_context: dict[str, Any]
        members: list[dict[str, Any]]
        member_authorizations: dict[str, dict[str, Any]]
        context_plan: Any
        collaboration_run_id: str | None
        steering_cursors: dict[tuple[str, int], int]
        steering_cursor_lock: threading.Lock
        _ambient_cancellation: Any

        def _run_store(self) -> Any: ...

        def _record_context_engine_hook(
            self, hook: str, **kwargs: Any
        ) -> dict[str, Any] | None: ...

    async def _fallback_to_bound_model(self) -> None:
        loop = asyncio.get_running_loop()
        gateway_provider = GatewayApprovalProvider(
            self.emitter,
            loop,
            thread_id=self.intent.user_context.get("thread_id", self.turn.thread_id),
            turn_id=self.turn.id,
            trace_store=self.runtime._trace_store,
        )
        provider = self.runtime._wrap_with_policy(gateway_provider)
        from runtime.protocol.items import TurnParams

        agent = None
        with contextlib.suppress(Exception):
            agent = self.runtime._resolve_agent(
                TurnParams(threadId=self.turn.thread_id, input=[]),  # type: ignore[call-arg]
            )
        engine = getattr(getattr(self.turn, "execution", None), "engine", "echo")
        if engine == "opencode":
            from runtime.sensing.gateway.realtime_opencode_backend import drive_opencode

            await drive_opencode(
                self.runtime,
                self.turn,
                self.log,
                self.emitter,
                self.intent,
                agent,
                provider,
                text=self.text,
            )
        elif engine == "codex":
            await self.runtime._drive_codex_app_server(
                self.turn,
                self.log,
                self.emitter,
                self.intent,
                agent,
                provider,
                text=self.text,
            )
        elif engine == "dsh":
            from runtime.sensing.gateway.realtime_dsh_backend import drive_dsh

            await drive_dsh(
                self.runtime,
                self.turn,
                self.log,
                self.emitter,
                self.intent,
                agent,
                provider,
                text=self.text,
            )
        elif engine == "codebuddy":
            from runtime.sensing.gateway.realtime_codebuddy_backend import drive_codebuddy

            await drive_codebuddy(
                self.runtime,
                self.turn,
                self.log,
                self.emitter,
                self.intent,
                agent,
                provider,
                text=self.text,
            )
        elif engine == "antigravity":
            from runtime.sensing.gateway.realtime_antigravity_backend import drive_antigravity

            await drive_antigravity(
                self.runtime,
                self.turn,
                self.log,
                self.emitter,
                self.intent,
                agent,
                provider,
                text=self.text,
            )
        elif engine == "acp":
            from runtime.sensing.gateway.realtime_acp_backend import drive_acp

            await drive_acp(
                self.runtime,
                self.turn,
                self.log,
                self.emitter,
                self.intent,
                agent,
                provider,
                text=self.text,
            )
        else:
            await self.runtime._drive_react(
                self.turn, self.log, self.emitter, self.intent, provider, agent
            )

    def _record_fallback_audit(self, reason: str, exc: BaseException | None = None) -> None:
        engine = getattr(getattr(self.turn, "execution", None), "engine", "echo")
        payload: dict[str, Any] = {
            "schema": "echo.group_fanout_fallback.v1",
            "reason": reason,
            "fallback": {
                "opencode": "opencode_server",
                "codex": "codex_app_server",
                "dsh": "dsh_acp",
                "codebuddy": "codebuddy_cli",
                "antigravity": "antigravity_cli",
                "acp": "custom_acp",
            }.get(engine, "react"),
        }
        if exc is not None:
            payload.update(
                {
                    "exception_type": type(exc).__name__,
                    "message": str(exc),
                }
            )
        with contextlib.suppress(Exception):
            audit_item = ReasoningItem(
                summary=["Group fanout fallback"],
                content=json.dumps(payload, ensure_ascii=False, sort_keys=True),
                status=ItemStatus.COMPLETED,
            )
            self.turn.items.append(audit_item)
            self.log.item_started(self.turn.thread_id, self.turn.id, audit_item)
            self.log.item_completed(self.turn.thread_id, self.turn.id, audit_item)

    def _mentioned(self, display: str) -> bool:
        parts = display.split()
        cands = {display, parts[0] if parts else display, display.replace(" ", "")}
        return any(c and ("@" + c) in self.text for c in cands)

    def _wants_debate(self) -> int:
        try:
            pattern_rounds = int(self.team_pattern.get("debate_rounds") or 0)
        except (TypeError, ValueError):
            pattern_rounds = 0
        if pattern_rounds >= 2:
            return min(pattern_rounds, 3)
        for key in ("swarm_debate_rounds", "debate_rounds"):
            raw = self.ctx.get(key)
            if raw is not None:
                try:
                    val = int(raw)
                except (TypeError, ValueError):
                    val = 0
                if val >= 2:
                    return min(val, 3)
        low = self.text.lower()
        if any(cue.lower() in low for cue in _DEBATE_CUES):
            return 2
        return 0

    def _mentioned_names(self) -> list[str]:
        """Display names the boss @-mentioned in the message (dedup)."""
        found: list[str] = []
        for m in self.members:
            display = str(m.get("display_name") or m.get("name") or "")
            if self._mentioned(display):
                found.append(display)
        return found

    def _drain_member_steering(self, agent_id: str) -> list[str]:
        """Read this member's durable corrections exactly once per live worker."""

        if not self.collaboration_run_id:
            return []
        store = self._run_store()
        read = getattr(store, "collaboration_collector_steering", None)
        collector = store.collaboration_collector(self.collaboration_run_id)
        if not callable(read) or not isinstance(collector, dict):
            return []
        generation = int(collector.get("generation") or 1)
        key = (agent_id, generation)
        with self.steering_cursor_lock:
            after_seq = self.steering_cursors.get(key, 0)
        try:
            rows = read(
                self.collaboration_run_id,
                child_id=agent_id,
                generation=generation,
                after_seq=after_seq,
            )
        except (KeyError, ValueError):
            return []
        if not rows:
            return []
        newest = max(int(row.get("seq") or 0) for row in rows)
        with self.steering_cursor_lock:
            self.steering_cursors[key] = max(self.steering_cursors.get(key, 0), newest)
        return [str(row.get("text") or "").strip() for row in rows if row.get("text")]

    def _member_steering_position(self, agent_id: str) -> tuple[int, int]:
        """Return the generation and highest correction sequence this lane saw."""

        if not self.collaboration_run_id:
            return (1, 0)
        collector = self._run_store().collaboration_collector(self.collaboration_run_id)
        generation = int(collector.get("generation") or 1) if isinstance(collector, dict) else 1
        with self.steering_cursor_lock:
            return (generation, self.steering_cursors.get((agent_id, generation), 0))

    @staticmethod
    def _steering_addendum(corrections: list[str]) -> str:
        if not corrections:
            return ""
        return (
            "\n\n<user-steering>用户刚刚只对你追加了以下纠偏要求。"
            "它们优先于更早的任务描述；不要复述纠偏过程，直接按新要求完成：\n"
            + "\n".join(f"- {item}" for item in corrections)
            + "\n</user-steering>"
        )

    def _group_fanout_cancelled(self) -> bool:
        is_interrupted = getattr(self.emitter, "is_turn_interrupted", None)
        if callable(is_interrupted) and is_interrupted(self.turn.id):
            return True
        if self._ambient_cancellation is not None and self._ambient_cancellation.is_cancelled:
            return True
        if not self.collaboration_run_id:
            return False
        store = self._run_store()
        if store is None:
            return False
        run = store.collaboration_run(self.collaboration_run_id)
        collector = store.collaboration_collector(self.collaboration_run_id)
        return bool(
            (isinstance(run, dict) and run.get("status") == "cancelled")
            or (isinstance(collector, dict) and collector.get("status") == "cancelled")
        )

    def _group_fanout_member_cancelled(self, agent_id: str) -> bool:
        if not self.collaboration_run_id:
            return False
        collector = self._run_store().collaboration_collector(self.collaboration_run_id)
        if not isinstance(collector, dict):
            return False
        if agent_id in collector.get("cancellation_requested_child_ids", []):
            return True
        return any(
            isinstance(item, dict)
            and item.get("child_id") == agent_id
            and item.get("status") == "cancelled"
            for item in collector.get("results") or []
        )

    def _prepare_member_execution(
        self, agent_id: str
    ) -> tuple[Any, dict[str, str], str, dict[str, Any], str]:
        member_plan = (
            self.context_plan.for_agent(agent_id) if self.context_plan is not None else None
        )
        runtime_checkpoint = None
        checkpoint_reader = getattr(self._run_store(), "collaboration_member_runtime", None)
        if member_plan is not None and callable(checkpoint_reader):
            try:
                runtime_checkpoint = checkpoint_reader(self.turn.thread_id, agent_id)
            except Exception:  # noqa: BLE001 - fall back to a fresh private session
                _logger.warning(
                    "cowork member continuation lookup failed · member=%s",
                    agent_id,
                    exc_info=True,
                )
        current_hashes = member_plan.context_section_hashes() if member_plan is not None else {}
        previous_hashes = (
            dict(runtime_checkpoint.get("context_hashes") or {})
            if isinstance(runtime_checkpoint, dict)
            else {}
        )
        safe_continuation = False
        continuation_reset_reason: str | None = None
        if member_plan is not None and runtime_checkpoint:
            safe_continuation, continuation_reset_reason = member_plan.continuation_safety(
                previous_hashes
            )
        continuation_id = (
            str(runtime_checkpoint.get("subagent_session_id") or "").strip()
            if safe_continuation and isinstance(runtime_checkpoint, dict)
            else ""
        )
        if runtime_checkpoint and not safe_continuation:
            clear_checkpoint = getattr(
                self._run_store(),
                "clear_collaboration_member_runtime",
                None,
            )
            if callable(clear_checkpoint):
                with contextlib.suppress(Exception):
                    clear_checkpoint(self.turn.thread_id, agent_id)
        if member_plan is not None:
            planned_context, current_hashes, context_delivery = (
                member_plan.render_incremental_prompt(previous_hashes if continuation_id else None)
            )
        else:
            planned_context = ""
            context_delivery = {
                "schema": "echo.cowork_context_delivery.v1",
                "mode": "unavailable",
                "included_sections": [],
                "omitted_unchanged_sections": [],
                "full_estimated_tokens": 0,
                "sent_estimated_tokens": 0,
                "avoided_estimated_tokens": 0,
                "context_projection": {
                    "schema": "echo.cowork_context_projection.v1",
                    "mode": "unavailable",
                    "epoch": "",
                    "bootstrap_required": False,
                    "delta_required": False,
                },
            }
        context_delivery["continued_session"] = bool(continuation_id)
        projection = context_delivery.get("context_projection")
        if isinstance(projection, dict):
            projection["backend_thread_reused"] = bool(continuation_id)
        if runtime_checkpoint and not safe_continuation and continuation_reset_reason:
            context_delivery["reset_reason"] = continuation_reset_reason
        return member_plan, current_hashes, continuation_id, context_delivery, planned_context

    def _make_member_stream_callback(self, agent_id: str):
        loop = getattr(self, "_event_loop", None)
        if loop is None:
            return None
        display_name = (
            next(
                (
                    str(m.get("display_name") or "").strip()
                    for m in getattr(self, "members", ())
                    if str(m.get("name") or "") == agent_id
                ),
                "",
            )
            or agent_id
        )
        streaming_lock = getattr(self, "_streaming_lock", None)
        streaming_items = getattr(self, "_streaming_items", None)
        if streaming_lock is None or streaming_items is None:
            return None
        from runtime.protocol import AgentMessageItem, ItemStatus, ServerMethod

        avatar_url = f"/api/agents/{agent_id}/avatar"

        def _on_event(event: dict[str, Any]) -> None:
            if self._group_fanout_cancelled() or self._group_fanout_member_cancelled(agent_id):
                return
            if event.get("type") != "text_delta":
                return
            delta = str(event.get("delta") or "")
            if not delta:
                return
            started_payload: dict[str, Any] | None = None
            with streaming_lock:
                item = streaming_items.get(agent_id)
                if item is None:
                    item = AgentMessageItem(
                        text="",
                        status=ItemStatus.IN_PROGRESS,
                        agent_id=agent_id,
                        agent_display_name=display_name,
                        agent_avatar_url=avatar_url,
                    )
                    streaming_items[agent_id] = item
                    started_payload = {
                        "threadId": self.turn.thread_id,
                        "turnId": self.turn.id,
                        "item": item.model_dump(by_alias=True, mode="json"),
                    }
            try:
                if started_payload is not None:
                    asyncio.run_coroutine_threadsafe(
                        self.emitter.notify(ServerMethod.ITEM_STARTED, started_payload),
                        loop,
                    )
                asyncio.run_coroutine_threadsafe(
                    self.emitter.notify(
                        ServerMethod.ITEM_AGENT_MESSAGE_DELTA,
                        {
                            "threadId": self.turn.thread_id,
                            "turnId": self.turn.id,
                            "itemId": item.id,
                            "delta": delta,
                        },
                    ),
                    loop,
                )
            except RuntimeError:
                return

        return _on_event

    def _member_caller_unlocked(
        self,
        agent_id: str,
        prompt: str,
        timeout_s: int = 90,
    ) -> dict[str, Any]:
        """Run every group member through the in-process agent boundary."""
        if agent_id.startswith(("a2a_", "bot_")):
            from runtime.sensing.gateway.remote_group_member import call_remote_group_member

            return asyncio.run(
                call_remote_group_member(
                    self.runtime,
                    self.turn,
                    agent_id,
                    self.text,
                    timeout_s=300,
                    history=(self.ctx.get("cowork_member_context_messages") or {}).get(
                        agent_id, []
                    ),
                    authorization=self.member_authorizations.get(agent_id),
                    should_cancel=lambda: (
                        self._group_fanout_cancelled()
                        or self._group_fanout_member_cancelled(agent_id)
                    ),
                )
            )
        from runtime.execution.suckers import delegation_skills as _delegation_skills

        member_plan, current_hashes, continuation_id, context_delivery, planned_context = (
            self._prepare_member_execution(agent_id)
        )
        member_engine_start = self._record_context_engine_hook(
            "on_member_start",
            session_id=self.turn.thread_id,
            turn_id=self.turn.id,
            agent_id=agent_id,
            projection_epoch=(member_plan.projection_epoch() if member_plan is not None else ""),
        )
        base_prompt = planned_context + "\n\n" + prompt if planned_context else prompt
        corrections = self._drain_member_steering(agent_id)
        final_prompt = base_prompt + self._steering_addendum(corrections)
        stream_cb = self._make_member_stream_callback(agent_id)
        result: dict[str, Any] = {}
        for restart in range(3):
            scoped_context = dict(self.member_context)
            scoped_context["steering_drain"] = lambda: self._drain_member_steering(agent_id)
            if stream_cb is not None:
                scoped_context["on_member_event"] = stream_cb
            result = _delegation_skills._call_agent(
                agent_id=agent_id,
                prompt=final_prompt,
                timeout_s=timeout_s,
                context=scoped_context,
                session=self.parent_session,
                continue_session_id=continuation_id or None,
            )
            if continuation_id and result.get("session_error") == "unknown_session":
                continuation_id, planned_context, current_hashes, context_delivery = (
                    self._reset_missing_member_session(
                        agent_id,
                        continuation_id,
                        member_plan,
                        planned_context,
                        current_hashes,
                        context_delivery,
                    )
                )
                base_prompt = planned_context + "\n\n" + prompt if planned_context else prompt
                final_prompt = base_prompt + self._steering_addendum(corrections)
                continue
            returned_session_id = str(result.get("session_id") or "").strip()
            if returned_session_id:
                continuation_id = returned_session_id
            arrived_during_call = self._drain_member_steering(agent_id)
            if not arrived_during_call:
                break
            corrections.extend(arrived_during_call)
            final_prompt = base_prompt + self._steering_addendum(corrections)
            if restart == 2:
                return self._exhausted_steering_result(result, agent_id, member_engine_start)
        return self._finalize_member_result(
            agent_id,
            result,
            member_plan,
            current_hashes,
            continuation_id,
            context_delivery,
            member_engine_start,
        )

    def _reset_missing_member_session(
        self,
        agent_id: str,
        continuation_id: str,
        member_plan: Any,
        planned_context: str,
        current_hashes: dict[str, str],
        context_delivery: dict[str, Any],
    ) -> tuple[str, str, dict[str, str], dict[str, Any]]:
        clear_checkpoint = getattr(
            self._run_store(),
            "clear_collaboration_member_runtime",
            None,
        )
        if callable(clear_checkpoint):
            with contextlib.suppress(Exception):
                clear_checkpoint(
                    self.turn.thread_id,
                    agent_id,
                    subagent_session_id=continuation_id,
                )
        if member_plan is not None:
            planned_context, current_hashes, context_delivery = (
                member_plan.render_incremental_prompt(None)
            )
        context_delivery["continued_session"] = False
        context_delivery["reset_reason"] = "subagent_session_missing"
        projection = context_delivery.get("context_projection")
        if isinstance(projection, dict):
            projection["backend_thread_reused"] = False
        return "", planned_context, current_hashes, context_delivery

    def _exhausted_steering_result(
        self,
        result: dict[str, Any],
        agent_id: str,
        member_engine_start: dict[str, Any] | None,
    ) -> dict[str, Any]:
        exhausted = {
            **result,
            "success": False,
            "output": "",
            "error": "member steering restart limit exceeded; retry the member",
        }
        exhausted["context_engine_lifecycle"] = {
            "start": member_engine_start,
            "end": self._record_context_engine_hook(
                "on_member_end",
                session_id=self.turn.thread_id,
                turn_id=self.turn.id,
                agent_id=agent_id,
                status="aborted",
                result_sha256=hashlib.sha256(b"member_steering_restart_limit").hexdigest(),
            ),
        }
        return exhausted

    def _finalize_member_result(
        self,
        agent_id: str,
        result: dict[str, Any],
        member_plan: Any,
        current_hashes: dict[str, str],
        continuation_id: str,
        context_delivery: dict[str, Any],
        member_engine_start: dict[str, Any] | None,
    ) -> dict[str, Any]:
        if result.get("success") and continuation_id and member_plan is not None:
            save_checkpoint = getattr(
                self._run_store(),
                "save_collaboration_member_runtime",
                None,
            )
            if callable(save_checkpoint):
                try:
                    save_checkpoint(
                        self.turn.thread_id,
                        agent_id,
                        subagent_session_id=continuation_id,
                        context_hashes=current_hashes,
                    )
                except Exception:  # noqa: BLE001 - reply remains usable without reuse
                    _logger.warning(
                        "cowork member continuation save failed · member=%s",
                        agent_id,
                        exc_info=True,
                    )
        context_delivery["continued_session"] = bool(
            context_delivery.get("continued_session") and continuation_id
        )
        projection = context_delivery.get("context_projection")
        if isinstance(projection, dict):
            projection["backend_thread_reused"] = bool(context_delivery.get("continued_session"))
        result["context_delivery"] = context_delivery
        successful_body = str(result.get("output") or "").strip()
        result_status = (
            "committed" if bool(result.get("success")) and successful_body else "aborted"
        )
        result_fingerprint = (
            successful_body
            if result_status == "committed"
            else str(result.get("error") or "empty-or-cancelled")
        )
        result["context_engine_lifecycle"] = {
            "start": member_engine_start,
            "end": self._record_context_engine_hook(
                "on_member_end",
                session_id=self.turn.thread_id,
                turn_id=self.turn.id,
                agent_id=agent_id,
                status=result_status,
                result_sha256=hashlib.sha256(result_fingerprint.encode("utf-8")).hexdigest(),
            ),
        }
        steering_generation, steering_seq = self._member_steering_position(agent_id)
        result["steering_generation"] = steering_generation
        result["steering_seq"] = steering_seq
        result["steering_count"] = steering_seq
        return result

    def _member_caller(self, agent_id: str, prompt: str, timeout_s: int = 90) -> dict[str, Any]:
        """Serialize only turns that target the same durable member session."""

        lease_store = self._run_store()
        acquire_lease = getattr(
            lease_store,
            "acquire_collaboration_member_runtime_lease",
            None,
        )
        release_lease = getattr(
            lease_store,
            "release_collaboration_member_runtime_lease",
            None,
        )
        if not callable(acquire_lease) or not callable(release_lease):
            return self._member_caller_unlocked(agent_id, prompt, timeout_s)

        lease_owner = f"member-turn:{os.getpid()}:{threading.get_ident()}:{time.time_ns()}"
        wait_started = time.monotonic()
        wait_deadline = wait_started + min(15.0, max(1.0, timeout_s / 3))
        lease = None
        while lease is None:
            try:
                lease = acquire_lease(
                    self.turn.thread_id,
                    agent_id,
                    owner_id=lease_owner,
                    lease_seconds=min(3600.0, timeout_s * 7 + 120.0),
                )
            except Exception:  # noqa: BLE001 - fail closed for session mutation
                _logger.warning(
                    "cowork member session lease failed · member=%s",
                    agent_id,
                    exc_info=True,
                )
                return {
                    "success": False,
                    "output": "",
                    "error": "member private session could not be locked; retry the member",
                    "error_type": "member_session_lock_error",
                    "retryable": True,
                }
            if lease is not None:
                break
            if time.monotonic() >= wait_deadline:
                return {
                    "success": False,
                    "output": "",
                    "error": "member private session is handling an earlier turn; retry the member",
                    "error_type": "member_session_busy",
                    "retryable": True,
                    "session_serialization_wait_ms": round(
                        (time.monotonic() - wait_started) * 1000,
                        3,
                    ),
                }
            time.sleep(0.05)
        try:
            result = self._member_caller_unlocked(agent_id, prompt, timeout_s)
            result["session_serialization_wait_ms"] = round(
                (time.monotonic() - wait_started) * 1000,
                3,
            )
            return result
        finally:
            with contextlib.suppress(Exception):
                release_lease(
                    self.turn.thread_id,
                    agent_id,
                    owner_id=lease_owner,
                )

    def _semantic_reviewer(
        self, verifier_agent_id: str, prompt: str, timeout_s: int = 120
    ) -> dict[str, Any]:
        from runtime.execution.suckers import delegation_skills as _delegation_skills

        review_context = dict(self.member_context)
        review_context["direct_conversation_reply"] = False
        planned_context = (
            self.context_plan.prompt_for(verifier_agent_id) if self.context_plan is not None else ""
        )
        final_prompt = planned_context + "\n\n" + prompt if planned_context else prompt
        return _delegation_skills._call_agent(
            agent_id=verifier_agent_id,
            prompt=final_prompt,
            timeout_s=timeout_s,
            context=review_context,
            session=self.parent_session,
        )
