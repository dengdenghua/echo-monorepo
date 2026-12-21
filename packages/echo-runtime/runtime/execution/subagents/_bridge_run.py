"""Admission and supervision of a ``call_subagent`` dispatch.

Spawn announcement, parent-cancellation linking, the cost ceiling, the
in-process and durable concurrency caps, the governance lease, and the
monitored worker (timeout / redirect fencing).
"""

from __future__ import annotations

import concurrent.futures
import logging
import os
import threading
import time
import uuid
from typing import Any

from runtime.protocol.text_limits import MAX_SUBAGENT_MISSION_CHARS

from ._bridge_result import _SubagentResult
from ._bridge_trace import (
    _attach_trace_fields,
    _publish_bus_lifecycle,
    _safe_emit,
    _safe_journal_emit,
)
from .execution_context import child_timeout_seconds

_log = logging.getLogger("runtime.execution.subagents")


class _SubagentCall(_SubagentResult):
    """Supervise a worker and deliver its result within one dispatch."""

    def _announce_spawn(self) -> None:
        """Emit the ``subagent_spawned`` lifecycle event and the start hook."""
        # Emit lifecycle: spawn. Caller's emitter (typically the realtime
        # gateway) forwards this onto the WS so the frontend sees a new
        # sub-agent card the moment we start. Best-effort — emitter
        # exceptions never block the run.
        _spawn_event = {
            "type": "subagent_spawned",
            "session_id": self._active_session.get("session_id"),
            "agent_id": self.agent_id,
            "requested_agent_id": self._requested_agent_id,
            "parent_tool_use_id": self._parent_tool_use_id or None,
            "role": self._role_label,
            "codename": self._codename,
            "avatar": self._avatar,
            "role_display_name": self._role_display_name,
            "role_description": self._role_description,
            "avatar_url": self._market_avatar_url,
            "identity_source": self._identity_source,
            "prompt_preview": (
                self.prompt[:MAX_SUBAGENT_MISSION_CHARS] if isinstance(self.prompt, str) else ""
            ),
            "use_cheap_model": bool(self.use_cheap_model),
            "started_at": self._spawn_started_at,
        }
        _attach_trace_fields(_spawn_event, self._trace_context)
        _safe_emit(self.event_emitter, _spawn_event)
        # Mirror onto the genome journal so frontend timeline can render
        # a sub-agent tile from the spawn moment, independent of the
        # in-memory emitter being wired through to the realtime gateway.
        _safe_journal_emit(_spawn_event)
        _publish_bus_lifecycle("subagent_spawned", _spawn_event, self.session)
        try:
            from runtime.safety.hooks import dispatch_subagent_start

            dispatch_subagent_start(
                thread_id=self._memory_thread_id,
                agent_id=self.agent_id,
                subagent_type=self._role_label or self.agent_id,
                prompt_preview=(self.prompt[:500] if isinstance(self.prompt, str) else ""),
                session_id=str(self._active_session.get("session_id") or ""),
            )
        except Exception:  # noqa: BLE001 — hooks are best-effort, never break the call
            pass

    def _cost_ceiling_rejection(self) -> dict[str, Any] | None:
        # Cost ceiling gate: when ECHO_MAX_COST_USD is set, refuse to spawn once
        # the process-level ledger (UsagePricing) reports the ceiling is breached.
        # Import failure is non-fatal — missing budget module never blocks spawning.
        try:
            from runtime.platform.budget import UsagePricing

            _pricing = UsagePricing.get()
            if _pricing.is_over_budget():
                _cost_reject: dict[str, Any] = {
                    "status": "rejected",
                    "error": (
                        f"subagent spawn refused: cumulative cost ceiling reached "
                        f"(${_pricing.total_cost_usd:.4f} ≥ "
                        f"${_pricing.config.budget_usd:.2f}) — "
                        "raise ECHO_MAX_COST_USD or unset to disable"
                    ),
                    "agent_id": self.agent_id,
                    "role": self._role_label,
                    "codename": self._codename,
                    "avatar": self._avatar,
                    "output": "",
                    "success": False,
                    "rounds_completed": 0,
                    "iteration_count": 0,
                    "files_touched": [],
                }
                _log.warning(
                    "subagent spawn refused (cost ceiling $%.2f reached, spent $%.4f) · agent_id=%s",
                    _pricing.config.budget_usd or 0,
                    _pricing.total_cost_usd,
                    self.agent_id,
                )
                return self._augment(_cost_reject)
        except Exception:  # noqa: BLE001
            pass  # budget check failure is non-fatal
        return None

    def _acquire_governance_capacity(self, bridge: Any) -> tuple[str | None, dict[str, Any] | None]:
        if not bridge._acquire_subagent_slot(self._subagent_root_id):
            _reject = {
                "status": "rejected",
                "error": (
                    f"subagent concurrency cap reached "
                    f"(global {bridge.MAX_ACTIVE_SUBAGENTS}, subtree "
                    f"{bridge.MAX_ACTIVE_SUBAGENTS_PER_ROOT}) — refused to spawn '{self.agent_id}'"
                ),
                "agent_id": self.agent_id,
                "role": self._role_label,
                "codename": self._codename,
                "avatar": self._avatar,
                "output": "",
                "success": False,
                "rounds_completed": 0,
                "iteration_count": 0,
                "files_touched": [],
                "governance_error": "concurrency_exhausted",
                "subagent_depth": self._child_depth,
                "subagent_root_id": self._subagent_root_id,
            }
            _log.warning(
                "subagent spawn refused (cap %d reached) · agent_id=%s role=%s",
                bridge.MAX_ACTIVE_SUBAGENTS,
                self.agent_id,
                self._role_label,
            )
            return None, self._augment(_reject)

        try:
            from runtime.execution.subagents.governance import governance_store

            lease = governance_store().acquire(
                self._subagent_root_id,
                depth=self._child_depth,
                global_limit=bridge.MAX_ACTIVE_SUBAGENTS,
                root_limit=bridge.MAX_ACTIVE_SUBAGENTS_PER_ROOT,
                owner_id=f"{os.getpid()}:{uuid.uuid4().hex}",
            )
        except Exception as exc:  # noqa: BLE001 — governance failure must not widen access
            bridge._release_subagent_slot(self._subagent_root_id)
            return None, self._augment(
                {
                    "status": "rejected",
                    "error": f"durable subagent governance unavailable: {type(exc).__name__}",
                    "agent_id": self.agent_id,
                    "role": self._role_label,
                    "codename": self._codename,
                    "avatar": self._avatar,
                    "output": "",
                    "success": False,
                    "rounds_completed": 0,
                    "iteration_count": 0,
                    "files_touched": [],
                    "governance_error": "governance_unavailable",
                }
            )
        if lease is None:
            bridge._release_subagent_slot(self._subagent_root_id)
            try:
                snapshot = governance_store().snapshot(self._subagent_root_id)
            except Exception:  # noqa: BLE001
                snapshot = {}
            reason = str(snapshot.get("trip_reason") or "concurrency_exhausted")
            return None, self._augment(
                {
                    "status": "rejected",
                    "error": f"durable subagent governance refused spawn: {reason}",
                    "agent_id": self.agent_id,
                    "role": self._role_label,
                    "codename": self._codename,
                    "avatar": self._avatar,
                    "output": "",
                    "success": False,
                    "rounds_completed": 0,
                    "iteration_count": 0,
                    "files_touched": [],
                    "governance_error": reason,
                    "governance": snapshot,
                }
            )
        lease_id = str(lease["lease_id"])
        try:
            self._gov_tokens_before = int(
                governance_store().snapshot(self._subagent_root_id).get("tokens_used", 0)
            )
        except Exception:  # noqa: BLE001
            self._gov_tokens_before = None
        return lease_id, None

    def _emit_terminal_event_and_payload(
        self,
        *,
        status: str,
        error: str,
        rounds: int,
        extra: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        elapsed = max(0.0, time.time() - self._spawn_started_at)
        event = {
            "type": "subagent_finished",
            "agent_id": self.agent_id,
            "requested_agent_id": self._requested_agent_id,
            "parent_tool_use_id": self._parent_tool_use_id or None,
            "role": self._role_label,
            "codename": self._codename,
            "avatar": self._avatar,
            **(
                {"avatar_url": self._market_avatar_url, "identity_source": self._identity_source}
                if extra and extra.get("cancelled")
                else {}
            ),
            "ok": False,
            "duration_s": round(elapsed, 2),
            "iteration_count": rounds,
            "files_touched": list(self._files_touched),
            "error": error,
            "status": status,
            **(extra or {}),
        }
        _attach_trace_fields(event, self._trace_context)
        _safe_emit(self.event_emitter, event)
        _safe_journal_emit(event)
        _publish_bus_lifecycle("subagent_finished", event, self.session)
        return _attach_trace_fields(
            {
                "status": status,
                **({"retry_allowed": False} if self.isolate or self.handoff is not None else {}),
                "error": error,
                **(extra or {}),
                "agent_id": self.agent_id,
                "role": self._role_label,
                "codename": self._codename,
                "avatar": self._avatar,
                "output": "",
                "success": False,
                "rounds_completed": rounds,
                "iteration_count": rounds,
                "files_touched": list(self._files_touched),
            },
            self._trace_context,
        )

    def _run_monitored_worker(self, release_capacity: Any) -> tuple[dict[str, Any], bool]:
        slot_release_deferred = False
        executor = concurrent.futures.ThreadPoolExecutor(max_workers=1)
        future = executor.submit(self._execute_worker)

        def _defer_slot_until_worker_finishes() -> None:
            nonlocal slot_release_deferred
            if self.handoff is not None:
                future.add_done_callback(lambda _future: self._reconcile_handoff())
            if slot_release_deferred or future.done():
                return
            slot_release_deferred = True
            future.add_done_callback(lambda _future: release_capacity())

        deadline = (
            time.monotonic() + self.timeout_seconds if self.timeout_seconds is not None else None
        )
        try:
            while True:
                if self._child_source.is_cancelled:
                    future.cancel()
                    _defer_slot_until_worker_finishes()
                    reason = self._child_source.token.reason or "parent cancelled"
                    return (
                        self._emit_terminal_event_and_payload(
                            status="cancelled",
                            error=f"subagent cancelled: {reason}",
                            rounds=self._rounds_state["max_round"],
                            extra={"cancelled": True, "cancellation_reason": reason},
                        ),
                        slot_release_deferred,
                    )
                remaining = None if deadline is None else deadline - time.monotonic()
                if remaining is not None and remaining <= 0:
                    raise concurrent.futures.TimeoutError
                wait_for = 0.05 if remaining is None else min(0.05, remaining)
                try:
                    result = future.result(timeout=wait_for)
                except concurrent.futures.TimeoutError:
                    continue
                if self._child_source.is_cancelled:
                    continue
                return self._augment(result), slot_release_deferred
        except concurrent.futures.TimeoutError:
            self._child_source.cancel(reason="subagent timeout")
            future.cancel()
            _defer_slot_until_worker_finishes()
            rounds = self._rounds_state["max_round"]
            _log.warning(
                "subagent %s timed out after %ss (rounds_completed=%d)",
                self.agent_id,
                self.timeout_seconds,
                rounds,
            )
            return (
                self._emit_terminal_event_and_payload(
                    status="timeout",
                    error=f"subagent timed out after {self.timeout_seconds}s",
                    rounds=rounds,
                ),
                slot_release_deferred,
            )
        finally:
            executor.shutdown(wait=False)

    def run(self) -> dict[str, Any]:
        """Announce the child, admit it under the caps, run it and finish it."""
        from . import bridge as _bridge

        self._announce_spawn()
        from runtime.safety.approval.cancellation import (
            CancellationSource,
            CancellationToken,
            current_cancellation_token,
            scoped_cancellation,
        )

        self.scoped_cancellation = scoped_cancellation
        _parent_token = current_cancellation_token()
        self._child_source = CancellationSource()
        self.timeout_seconds = child_timeout_seconds(self.session, self.timeout_seconds)
        self._retry_disabled = (
            self.isolate
            or self.handoff is not None
            or bool((self.context or {}).get("disable_auto_retry", False))
        )
        if (cost_rejection := self._cost_ceiling_rejection()) is not None:
            return cost_rejection
        lease_id, rejection = self._acquire_governance_capacity(_bridge)
        if rejection is not None or lease_id is None:
            return rejection or {}

        _lease_stop = threading.Event()
        _capacity_release_lock = threading.Lock()
        _capacity_released = False

        def _release_subagent_capacity() -> None:
            nonlocal _capacity_released
            with _capacity_release_lock:
                if _capacity_released:
                    return
                _capacity_released = True
            _lease_stop.set()
            _bridge._release_subagent_slot(self._subagent_root_id)
            try:
                from runtime.execution.subagents.governance import governance_store

                governance_store().release(lease_id)
            except Exception as exc:  # noqa: BLE001
                _log.error("subagent governance lease release failed: %s", exc)

        def _renew_governance_lease() -> None:
            try:
                from runtime.execution.subagents.governance import governance_store, lease_seconds

                interval = max(0.25, min(30.0, float(lease_seconds()) / 3.0))
                while not _lease_stop.wait(interval):
                    if not governance_store().renew(lease_id):
                        _log.error("subagent governance lease expired · lease_id=%s", lease_id)
                        self._child_source.cancel(reason="subagent governance lease expired")
                        return
            except Exception as exc:  # noqa: BLE001
                _log.error("subagent governance lease renewal failed: %s", exc)
                self._child_source.cancel(reason="subagent governance unavailable")

        threading.Thread(
            target=_renew_governance_lease,
            name=f"subagent-governance-{lease_id[:8]}",
            daemon=True,
        ).start()
        _unlink_parent = _parent_token.on_cancelled(self._cancel_child)
        slot_release_deferred = False
        try:
            monitor_parent = _parent_token is not CancellationToken.none()
            if self.timeout_seconds is None and not monitor_parent:
                return self._augment(self._execute_worker())
            result, slot_release_deferred = self._run_monitored_worker(_release_subagent_capacity)
            return result
        finally:
            _unlink_parent()
            self._reconcile_handoff()
            if not slot_release_deferred:
                _release_subagent_capacity()

    def _cancel_child(self, reason: str) -> None:
        self._child_source.cancel(reason=reason or "parent cancelled")
