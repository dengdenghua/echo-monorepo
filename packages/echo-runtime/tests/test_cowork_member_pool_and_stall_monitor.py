from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

import pytest

from runtime.memory.cowork.async_runner import AsyncWorkRunner
from runtime.memory.cowork.async_work import AsyncWorkStore
from runtime.memory.cowork.collaboration_store import CollaborationStore
from runtime.memory.cowork.coordination import CoordinationStore
from runtime.memory.cowork.group import MemberEvent
from runtime.memory.cowork.group_store import GroupStore
from runtime.memory.cowork.member_runtime import MemberSessionPool, extract_mentions
from runtime.memory.cowork.runtime import create_cowork_runtime
from runtime.memory.cowork.stall_monitor import GroupStallMonitor


def test_extract_mentions_deduplicates_in_order_with_boundary_safety() -> None:
    roster = ["coder", "coder-2", "qa", "architect"]
    text = "请 @coder-2 和 @qa 先审阅，然后由 @coder 跟进，忽略 @unknown 和 email@coder.dev，再次 @coder-2。"
    assert extract_mentions(text, roster) == ["coder-2", "qa", "coder"]
    assert extract_mentions("", roster) == []
    assert extract_mentions("no mentions", []) == []


def test_member_session_pool_lifecycle_memory_and_fork(tmp_path: Path) -> None:
    collab = CollaborationStore(base_dir=tmp_path)
    pool = MemberSessionPool(collab)

    initial = pool.get_or_create("th-1", "coder")
    assert initial.state == "waiting"
    assert initial.turn_count == 0

    woken = pool.wake("th-1", "coder", task_id="task-1", woken_by="async_task")
    assert woken.state == "working"
    assert woken.last_task_id == "task-1"
    assert woken.woken_by == "async_task"

    slept = pool.sleep("th-1", "coder", prompt="Build module A", output="Built module A with tests")
    assert slept.state == "waiting"
    assert slept.turn_count == 1
    assert "Build module A" in slept.summary_memory
    assert "Built module A with tests" in slept.summary_memory
    assert len(slept.recent_turns) == 1

    forked = pool.fork(
        "th-1",
        source_member_id="coder",
        target_member_id="reviewer",
        brief="Review module A edge cases",
    )
    assert forked.state == "waiting"
    assert forked.forked_from == "coder"
    assert forked.turn_count == 1
    assert "Review module A edge cases" in forked.summary_memory
    assert len(forked.recent_turns) == 1

    with pytest.raises(ValueError, match="itself"):
        pool.fork("th-1", source_member_id="coder", target_member_id="coder")

    stopped = pool.stop("th-1", "coder")
    assert stopped.state == "stopped"

    members = {rec.member_id: rec for rec in pool.list_members("th-1")}
    assert set(members) == {"coder", "reviewer"}
    assert members["coder"].state == "stopped"
    assert members["reviewer"].forked_from == "coder"


def test_stall_monitor_detects_cycle_stale_working_and_unacked_handoff(tmp_path: Path) -> None:
    collab = CollaborationStore(base_dir=tmp_path)
    groups = GroupStore(base_dir=tmp_path)
    async_store = AsyncWorkStore(base_dir=tmp_path, group_store=groups)
    ledger = CoordinationStore(collab)
    monitor = GroupStallMonitor(
        ledger,
        async_store,
        stall_threshold_seconds=60.0,
        handoff_ack_timeout_seconds=45.0,
        nudge_cooldown_seconds=120.0,
    )

    # 1. Dependency cycle (ct-1 -> ct-2 -> ct-1)
    ledger.create(
        task_id="ct-1",
        thread_id="th-cycle",
        member_id="alice",
        actor_id="user",
        title="Task 1",
    )
    ledger.create(
        task_id="ct-2",
        thread_id="th-cycle",
        member_id="bob",
        actor_id="user",
        title="Task 2",
        dependencies=["ct-1"],
    )
    with collab._lock, collab._connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute(
            "UPDATE coordination_tasks SET dependencies=? WHERE id='ct-1'",
            (json.dumps(["ct-2"]),),
        )

    cycle_report = monitor.inspect_thread("th-cycle")
    assert cycle_report.stalled is True
    assert cycle_report.kind == "dependency_cycle"
    assert cycle_report.blocker_task_id == "ct-1"
    assert cycle_report.blocker_member_id == "alice"
    assert cycle_report.cycle_task_ids[0] == cycle_report.cycle_task_ids[-1]

    # 2. Stale working task
    ledger.create(
        task_id="ct-stale",
        thread_id="th-stale",
        member_id="worker-a",
        actor_id="user",
        title="Long step",
    )
    ledger.transition("ct-stale", "working")
    future_now = time.time() + 120.0
    stale_report = monitor.inspect_thread("th-stale", now=future_now)
    assert stale_report.stalled is True
    assert stale_report.kind == "stale_working"
    assert stale_report.blocker_member_id == "worker-a"
    assert stale_report.blocker_task_id == "ct-stale"

    # 3. Unacknowledged handoff delivery
    ledger.create(
        task_id="ct-from",
        thread_id="th-handoff",
        member_id="coder",
        actor_id="user",
        title="Produce patch",
    )
    ledger.transition("ct-from", "done", "patch ready")
    ledger.create(
        task_id="ct-to",
        thread_id="th-handoff",
        member_id="qa",
        actor_id="user",
        title="Verify patch",
    )
    ledger.send(
        message_id="msg-h1",
        source_id="ct-from",
        target_id="ct-to",
        kind="handoff",
        body="Please review diff",
        artifacts=[{"path": "a.py", "version": "v1", "verification": "pytest"}],
    )
    handoff_report = monitor.inspect_thread("th-handoff", now=time.time() + 90.0)
    assert handoff_report.stalled is True
    assert handoff_report.kind == "unacked_handoff"
    assert handoff_report.blocker_member_id == "qa"
    assert handoff_report.blocker_task_id == "ct-to"
    assert handoff_report.source_task_id == "ct-from"


def test_stall_monitor_nudge_cooldown_events_blocker_and_wake(tmp_path: Path) -> None:
    collab = CollaborationStore(base_dir=tmp_path)
    groups = GroupStore(base_dir=tmp_path)
    async_store = AsyncWorkStore(base_dir=tmp_path, group_store=groups)
    ledger = CoordinationStore(collab)
    wakes: list[int] = []

    monitor = GroupStallMonitor(
        ledger,
        async_store,
        stall_threshold_seconds=30.0,
        handoff_ack_timeout_seconds=30.0,
        nudge_cooldown_seconds=120.0,
        wake_callback=lambda: wakes.append(1),
    )

    ledger.create(
        task_id="peer-1",
        thread_id="th-nudge",
        member_id="coder",
        actor_id="user",
        title="Done setup",
    )
    ledger.transition("peer-1", "done")
    ledger.create(
        task_id="stuck-1",
        thread_id="th-nudge",
        member_id="reviewer",
        actor_id="user",
        title="Stuck review",
    )
    ledger.transition("stuck-1", "working")

    base_now = time.time() + 60.0
    report = monitor.inspect_thread("th-nudge", now=base_now)
    assert report.stalled is True

    # First nudge succeeds and delivers event + blocker inbox message + wake.
    assert monitor.nudge(report, now=base_now) is True
    # Duplicate inside cooldown is suppressed.
    assert monitor.nudge(report, now=base_now + 30.0) is False
    # After cooldown expires, nudge fires again.
    assert monitor.nudge(report, now=base_now + 130.0) is True
    assert len(wakes) == 2

    inbox = ledger.inbox("stuck-1")
    assert len(inbox) >= 1
    assert inbox[0]["kind"] == "blocker"
    assert "[stall-monitor]" in inbox[0]["body"]

    snap = ledger.snapshot("th-nudge")
    nudge_events = [ev for ev in snap["events"] if ev["kind"] == "stall_nudge"]
    assert len(nudge_events) == 2


def test_async_runner_and_cowork_runtime_integrate_member_pool_and_stall_monitor(
    tmp_path: Path,
) -> None:
    collab = CollaborationStore(base_dir=tmp_path)
    groups = GroupStore(base_dir=tmp_path)
    async_store = AsyncWorkStore(base_dir=tmp_path, group_store=groups)
    ledger = CoordinationStore(collab)
    pool = MemberSessionPool(collab)
    stall = GroupStallMonitor(ledger, async_store, member_pool=pool, stall_threshold_seconds=10.0)

    thread_id = "th-group"
    groups.ensure_member(
        thread_id,
        MemberEvent(action="invite", actor="user", target_id="coder", target_kind="agent"),
    )
    groups.ensure_member(
        thread_id,
        MemberEvent(action="invite", actor="user", target_id="qa", target_kind="agent"),
    )

    seen_contexts: list[dict[str, Any]] = []
    states_during_run: list[str] = []

    def execute(task: Any, context: dict[str, Any]) -> str:
        states_during_run.append(pool.get_or_create(task.thread_id, task.assignee).state)
        seen_contexts.append(context)
        return f"completed:{task.task_id}"

    runner = AsyncWorkRunner(
        async_store,
        groups,
        execute,
        member_pool=pool,
        stall_monitor=stall,
        stall_check_interval_seconds=0.0,
    )

    async_store.assign(
        thread_id,
        "coder",
        "First ask @qa about schema",
        actor="user",
        task_id="t-1",
    )
    assert runner.tick_once() == 1
    assert states_during_run == ["working"]
    assert seen_contexts[0]["mentions"] == ["qa"]
    assert seen_contexts[0]["member_session"]["turn_count"] == 0

    after_first = pool.get_or_create(thread_id, "coder")
    assert after_first.state == "waiting"
    assert after_first.turn_count == 1
    assert "completed:t-1" in after_first.summary_memory

    # Second dispatch wakes coder with persistent memory from first turn.
    async_store.assign(
        thread_id,
        "coder",
        "Now finish patch",
        actor="user",
        task_id="t-2",
    )
    assert runner.drain(thread_id) == 1
    assert seen_contexts[1]["member_session"]["turn_count"] == 1
    assert "completed:t-1" in seen_contexts[1]["member_session"]["summary_memory"]

    runner_status = runner.status()
    assert runner_status["stall_monitor"] is not None
    assert "last_stalls" in runner_status

    runtime = create_cowork_runtime(
        base_dir=tmp_path,
        enable_runner=False,
    )
    assert runtime.member_pool is not None
    assert runtime.stall_monitor is not None
    rt_status = runtime.status(thread_id)
    assert rt_status["stall_monitor"] is not None
    assert isinstance(rt_status["member_sessions"], list)
    assert len(rt_status["member_sessions"]) >= 1
