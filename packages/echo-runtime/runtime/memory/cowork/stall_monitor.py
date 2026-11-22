"""Swarm/group deadlock & stall monitor for Echo cowork threads.

Detects stalled collaborations across ``CoordinationStore`` and ``AsyncWorkStore``
(dependency cycles, stale ``working`` tasks, unacknowledged ``handoff`` artifacts)
and issues cooldown-throttled targeted nudges naming the single blocker member or
task so multi-agent groups do not hang indefinitely.
"""

from __future__ import annotations

import json
import threading
import time
from collections.abc import Callable
from contextlib import suppress
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, Literal

from runtime.memory.cowork.async_work import AsyncWorkStore
from runtime.memory.cowork.coordination import TERMINAL, CoordinationStore

StallKind = Literal[
    "none",
    "dependency_cycle",
    "stale_working",
    "unacked_handoff",
    "idle_waiting",
]


@dataclass
class StallReport:
    thread_id: str
    stalled: bool
    kind: StallKind = "none"
    blocker_member_id: str | None = None
    blocker_task_id: str | None = None
    source_task_id: str | None = None
    cycle_task_ids: list[str] = field(default_factory=list)
    detail: str = ""
    recommended_action: str = ""
    detected_at: float = field(default_factory=time.time)

    def to_dict(self) -> dict[str, Any]:
        return {
            "thread_id": self.thread_id,
            "stalled": self.stalled,
            "kind": self.kind,
            "blocker_member_id": self.blocker_member_id,
            "blocker_task_id": self.blocker_task_id,
            "source_task_id": self.source_task_id,
            "cycle_task_ids": list(self.cycle_task_ids),
            "detail": self.detail,
            "recommended_action": self.recommended_action,
            "detected_at": self.detected_at,
        }


def _parse_iso_epoch(raw: str | None) -> float | None:
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        return dt.timestamp()
    except (TypeError, ValueError):
        return None


def _find_dependency_cycle(tasks: list[dict[str, Any]]) -> list[str]:
    """Return ordered task ids forming a dependency cycle among non-terminal tasks."""
    active_by_id = {t["id"]: t for t in tasks if t.get("status") not in TERMINAL}
    state: dict[str, int] = {}  # 0=unvisited, 1=visiting, 2=done
    stack: list[str] = []

    def dfs(node: str) -> list[str]:
        state[node] = 1
        stack.append(node)
        for dep in active_by_id[node].get("dependencies") or []:
            if dep not in active_by_id:
                continue
            dep_state = state.get(dep, 0)
            if dep_state == 1:
                idx = stack.index(dep)
                return [*stack[idx:], dep]
            if dep_state == 0:
                cycle = dfs(dep)
                if cycle:
                    return cycle
        stack.pop()
        state[node] = 2
        return []

    for tid in sorted(active_by_id):
        if state.get(tid, 0) == 0:
            cycle = dfs(tid)
            if cycle:
                return cycle
    return []


class GroupStallMonitor:
    """Periodic watchdog scanning active cowork threads for stalls and deadlocks."""

    def __init__(
        self,
        ledger: CoordinationStore,
        async_store: AsyncWorkStore,
        *,
        member_pool: Any = None,
        stall_threshold_seconds: float = 300.0,
        handoff_ack_timeout_seconds: float = 180.0,
        nudge_cooldown_seconds: float = 300.0,
        wake_callback: Callable[[], None] | None = None,
    ) -> None:
        self._ledger = ledger
        self._async_store = async_store
        self._member_pool = member_pool
        self._stall_threshold = max(1.0, float(stall_threshold_seconds))
        self._handoff_timeout = max(1.0, float(handoff_ack_timeout_seconds))
        self._nudge_cooldown = max(1.0, float(nudge_cooldown_seconds))
        self._wake_callback = wake_callback
        self._lock = threading.Lock()
        self._last_nudge_at: dict[tuple[str, str, str], float] = {}
        self._total_nudges = 0
        self._last_scan_at: float | None = None

    def active_threads(self) -> list[str]:
        with self._ledger.store._lock, self._ledger.store._connect() as conn:
            rows = conn.execute(
                "SELECT DISTINCT thread_id FROM coordination_tasks "
                "WHERE status NOT IN ('done', 'failed', 'cancelled') "
                "UNION "
                "SELECT DISTINCT thread_id FROM coordination_messages "
                "WHERE state='pending'"
            ).fetchall()
        async_pending = self._async_store.threads_with_pending()
        seen: dict[str, None] = {}
        for (tid,) in rows:
            if tid:
                seen[str(tid)] = None
        for tid in async_pending:
            seen[str(tid)] = None
        return list(seen)

    def inspect_thread(self, thread_id: str, *, now: float | None = None) -> StallReport:
        cur = time.time() if now is None else float(now)
        snap = self._ledger.snapshot(thread_id)
        coord_tasks: list[dict[str, Any]] = snap["tasks"]
        messages: list[dict[str, Any]] = snap["messages"]
        async_tasks = self._async_store.list(thread_id)
        tasks_by_id = {t["id"]: t for t in coord_tasks}

        # 1. Dependency deadlock cycle among active coordination tasks.
        cycle = _find_dependency_cycle(coord_tasks)
        if cycle:
            head_id = cycle[0]
            head_task = tasks_by_id.get(head_id, {})
            return StallReport(
                thread_id=thread_id,
                stalled=True,
                kind="dependency_cycle",
                blocker_member_id=str(head_task.get("member_id") or "") or None,
                blocker_task_id=head_id,
                cycle_task_ids=cycle,
                detail=f"Dependency cycle detected among active tasks: {' -> '.join(cycle)}",
                recommended_action=(
                    f"Break cyclic dependency on task {head_id} "
                    f"(owner @{head_task.get('member_id') or 'coordinator'})."
                ),
                detected_at=cur,
            )

        # 2. Stale working/waiting task across coordination ledger or async queue.
        for task in coord_tasks:
            if task.get("status") not in ("working", "waiting"):
                continue
            updated = float(task.get("updated_at") or task.get("created_at") or cur)
            age = cur - updated
            if age >= self._stall_threshold:
                member = str(task.get("member_id") or "") or None
                return StallReport(
                    thread_id=thread_id,
                    stalled=True,
                    kind="stale_working",
                    blocker_member_id=member,
                    blocker_task_id=str(task["id"]),
                    detail=(
                        f"Task {task['id']} assigned to @{member or 'unknown'} "
                        f"has been {task['status']} for {int(age)}s without progress."
                    ),
                    recommended_action=(
                        f"Nudge @{member or 'unknown'} on task {task['id']} "
                        "to report status or complete/fail cleanly."
                    ),
                    detected_at=cur,
                )

        for atask in async_tasks:
            if atask.status != "working":
                continue
            updated_ep = _parse_iso_epoch(atask.updated_at or atask.created_at)
            if updated_ep is not None and (cur - updated_ep) >= self._stall_threshold:
                return StallReport(
                    thread_id=thread_id,
                    stalled=True,
                    kind="stale_working",
                    blocker_member_id=atask.assignee or None,
                    blocker_task_id=atask.task_id,
                    detail=(
                        f"Async task {atask.task_id} assigned to @{atask.assignee} "
                        f"has stayed working for {int(cur - updated_ep)}s."
                    ),
                    recommended_action=f"Check worker @{atask.assignee} on task {atask.task_id}.",
                    detected_at=cur,
                )

        # 3. Unacknowledged handoff delivery blocking a recipient task.
        for msg in messages:
            if msg.get("kind") != "handoff" or msg.get("state") != "pending":
                continue
            age = cur - float(msg.get("created_at") or cur)
            if age >= self._handoff_timeout:
                target_id = str(msg.get("target_id") or "")
                source_id = str(msg.get("source_id") or "") or None
                target_task = tasks_by_id.get(target_id, {})
                member = str(target_task.get("member_id") or "") or None
                return StallReport(
                    thread_id=thread_id,
                    stalled=True,
                    kind="unacked_handoff",
                    blocker_member_id=member,
                    blocker_task_id=target_id or None,
                    source_task_id=source_id,
                    detail=(
                        f"Handoff from {source_id or 'peer'} to {target_id} "
                        f"(@{member or 'recipient'}) unacknowledged for {int(age)}s."
                    ),
                    recommended_action=(
                        f"Wake @{member or 'recipient'} to ack handoff and resume task {target_id}."
                    ),
                    detected_at=cur,
                )

        return StallReport(thread_id=thread_id, stalled=False, kind="none", detected_at=cur)

    def nudge(self, report: StallReport, *, now: float | None = None) -> bool:
        """Issue one cooldown-gated stall event/blocker message and wake runner."""
        if not report.stalled:
            return False
        cur = time.time() if now is None else float(now)
        key = (
            report.thread_id,
            report.kind,
            report.blocker_task_id or report.blocker_member_id or "",
        )
        with self._lock:
            last = self._last_nudge_at.get(key)
            if last is not None and (cur - last) < self._nudge_cooldown:
                return False
            self._last_nudge_at[key] = cur
            self._total_nudges += 1

        detail = json.dumps(
            {
                "kind": report.kind,
                "blocker_member_id": report.blocker_member_id,
                "blocker_task_id": report.blocker_task_id,
                "detail": report.detail,
                "recommended_action": report.recommended_action,
            },
            ensure_ascii=False,
        )
        with self._ledger.store._lock, self._ledger.store._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            self._ledger._event(
                conn,
                report.thread_id,
                report.blocker_task_id or "stall-monitor",
                "stall_nudge",
                detail,
            )

        # If a distinct peer task exists on the same thread, deliver a durable blocker message
        # into the stalled target task's coordination inbox (CoordinationStore allows
        # message|handoff|blocker between distinct tasks in the same group).
        target_id = report.blocker_task_id
        if target_id:
            source_id = report.source_task_id
            if not source_id or source_id == target_id:
                snap = self._ledger.snapshot(report.thread_id)
                source_id = next(
                    (str(t["id"]) for t in snap["tasks"] if str(t["id"]) != target_id),
                    None,
                )
            if source_id and source_id != target_id:
                bucket = int(cur // max(1, int(self._nudge_cooldown)))
                msg_id = f"stall:{report.kind}:{target_id}:{bucket}"
                with suppress(ValueError):
                    self._ledger.send(
                        message_id=msg_id,
                        source_id=source_id,
                        target_id=target_id,
                        kind="blocker",
                        body=f"[stall-monitor] {report.detail} {report.recommended_action}",
                    )

        if self._wake_callback is not None:
            self._wake_callback()
        return True

    def scan_active_threads(self, *, now: float | None = None) -> list[StallReport]:
        cur = time.time() if now is None else float(now)
        reports: list[StallReport] = []
        for thread_id in self.active_threads():
            report = self.inspect_thread(thread_id, now=cur)
            if report.stalled:
                self.nudge(report, now=cur)
                reports.append(report)
        with self._lock:
            self._last_scan_at = cur
        return reports

    def status(self) -> dict[str, Any]:
        with self._lock:
            return {
                "total_nudges": self._total_nudges,
                "last_scan_at": self._last_scan_at,
                "stall_threshold_seconds": self._stall_threshold,
                "handoff_ack_timeout_seconds": self._handoff_timeout,
                "nudge_cooldown_seconds": self._nudge_cooldown,
            }
