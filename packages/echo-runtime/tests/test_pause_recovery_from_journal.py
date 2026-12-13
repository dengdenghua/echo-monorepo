"""Journal-based pause recovery tests.

Covers the terminal-trajectory filter in ``recover_from_journal``: a task
whose journal carries a terminal ``trajectory`` (completed / failed /
cancelled) must NOT be resurrected as paused/pending on restart - only
genuinely in-flight tasks (checkpoint, no terminal trajectory) recover.
"""

from __future__ import annotations

import json
import multiprocessing
import os
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

import pytest

from runtime.core.cerebrum import pause_control
from runtime.core.cerebrum.pause_control import PauseController
from runtime.core.cerebrum.react_resume import (
    _load_trace_resume_checkpoint_snapshot,
    _resume_or_register_turn,
)
from runtime.memory.diagnostics.trace_store import AgentTraceStore
from runtime.memory.journal import JSONLJournal, journal_context
from runtime.memory.journal.journal import ReactCheckpointEvent, TaskPausedEvent, TaskResumedEvent
from runtime.platform.models import ArmId, ParsedIntent, TaskId, Trajectory, TrajectoryOutcome
from runtime.platform.process.session import Session, session_scope


@dataclass
class _FakeCheckpoint:
    task_id: str = ""
    has_final_answer: bool = False
    iteration_completed: int = 3
    conversation_id: str = ""
    agent_id: str = ""


@dataclass
class _FakeTrajectory:
    task_id: str = ""
    success: bool = True
    disposition: str = "completed"


@dataclass
class _FakeJournal:
    events: list[tuple[str, Any]] = field(default_factory=list)

    def read_by_type(self, event_type: str) -> list[Any]:
        return [payload for kind, payload in self.events if kind == event_type]


def _make_controller(tmp_path: Any) -> PauseController:
    return PauseController(store_path=tmp_path / "pause.json", autoload=False)


def test_mid_flight_task_recovers_as_pending(tmp_path: Any) -> None:
    """Checkpoint with no terminal trajectory and no pause events -> the
    restart surfaces a Continue entry for the interrupted task."""
    ctrl = _make_controller(tmp_path)
    journal = _FakeJournal(
        events=[("react_checkpoint", _FakeCheckpoint(task_id="t1", conversation_id="thr-1"))]
    )
    assert ctrl.recover_from_journal(journal) == 1
    pending = ctrl.list_pending()
    assert any(str(p.task_id) == "t1" for p in pending)


def test_completed_task_with_trajectory_is_not_resurrected(tmp_path: Any) -> None:
    """A terminal trajectory written after the last checkpoint means the
    task finished; the stale checkpoint must not become a phantom
    'waiting to continue' entry after restart."""
    ctrl = _make_controller(tmp_path)
    journal = _FakeJournal(
        events=[
            ("react_checkpoint", _FakeCheckpoint(task_id="t2")),
            ("trajectory", _FakeTrajectory(task_id="t2", success=True)),
        ]
    )
    assert ctrl.recover_from_journal(journal) == 0
    assert not any(str(p.task_id) == "t2" for p in ctrl.list_pending())


def test_cancelled_trajectory_blocks_recovery(tmp_path: Any) -> None:
    """A cancelled task's trajectory (written at Stop since the cancelled
    branch persists one) is terminal - it must not be resumable."""
    ctrl = _make_controller(tmp_path)
    journal = _FakeJournal(
        events=[
            ("react_checkpoint", _FakeCheckpoint(task_id="t3")),
            (
                "trajectory",
                _FakeTrajectory(task_id="t3", success=False, disposition="cancelled"),
            ),
        ]
    )
    assert ctrl.recover_from_journal(journal) == 0


def test_trajectory_for_other_task_does_not_block(tmp_path: Any) -> None:
    """The filter is per task_id - a trajectory for a different task must
    not suppress an unrelated in-flight checkpoint."""
    ctrl = _make_controller(tmp_path)
    journal = _FakeJournal(
        events=[
            ("react_checkpoint", _FakeCheckpoint(task_id="t4", conversation_id="thr-4")),
            ("trajectory", _FakeTrajectory(task_id="other")),
        ]
    )
    assert ctrl.recover_from_journal(journal) == 1
    assert any(str(p.task_id) == "t4" for p in ctrl.list_pending())


def test_restart_keeps_latest_approval_pause_from_real_journal(tmp_path: Path) -> None:
    path = tmp_path / "events.jsonl"
    journal = JSONLJournal(path)
    task_id = TaskId(uuid4())
    now = datetime.now(UTC) - timedelta(minutes=5)
    journal.write(ReactCheckpointEvent(task_id=task_id, conversation_id="thread", ts=now))
    # A resume followed by a second pause can share a clock tick.
    journal.write(TaskResumedEvent(task_id=task_id, ts=now))
    journal.write(TaskPausedEvent(task_id=task_id, reason="approval_required", ts=now))

    ctrl = _make_controller(tmp_path)
    assert ctrl.recover_from_journal(JSONLJournal(path)) == 1
    (req,) = ctrl.list_paused()
    assert req.task_id == str(task_id)
    assert req.reason == "approval_required"
    assert req.requested_at == now.timestamp()
    assert ctrl.list_pending() == []
    assert ctrl.recover_from_journal(JSONLJournal(path)) == 0
    assert ctrl.list_resumable() == [req]
    assert not any(ctrl.consume_grant(str(task_id)).values())


def test_restart_expires_old_checkpoints_but_keeps_recent_resume(tmp_path: Path) -> None:
    path = tmp_path / "events.jsonl"
    journal = JSONLJournal(path)
    old = datetime.now(UTC) - timedelta(days=8)
    recent = datetime.now(UTC) - timedelta(minutes=5)
    abandoned, active = TaskId(uuid4()), TaskId(uuid4())
    for task_id in (abandoned, active):
        journal.write(ReactCheckpointEvent(task_id=task_id, conversation_id="thread", ts=old))
    journal.write(TaskResumedEvent(task_id=active, ts=recent))
    ctrl = _make_controller(tmp_path)
    assert ctrl.recover_from_journal(JSONLJournal(path)) == 1
    (req,) = ctrl.list_pending()
    assert req.task_id == str(active)
    assert req.requested_at == recent.timestamp()
    assert ctrl.recover_from_journal(JSONLJournal(path)) == 0


def _exit_before_pause_ack(root: Path, paused: TaskId, interrupted: TaskId) -> None:
    controller = PauseController(store_path=root / "pause.json")
    journal = JSONLJournal(root / "events.jsonl")
    for index, task in enumerate((paused, interrupted)):
        thread = f"thread-{index}"
        controller.request_pause(
            str(task), reason="approval_required", thread_id=thread, note="review"
        )
        journal.write(
            ReactCheckpointEvent(
                task_id=task,
                conversation_id=thread,
                iteration_completed=7,
                current_phase="verify",
                progress_summary="report prepared",
            )
        )
        journal.write(TaskPausedEvent(task_id=task, reason="approval_required", iteration=7))
        if task == interrupted:
            os._exit(17)
        controller.mark_paused(str(task))
        # Tool execution succeeded, yet the task's disposition is still paused.
        journal.write_trajectory(
            Trajectory(
                task_id=task,
                arm_id=ArmId("react_arm"),
                outcome=TrajectoryOutcome(success=True, disposition="paused"),
            )
        )


def test_restart_after_tool_pause_keeps_approval_and_recovers_interrupted_ack(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A real worker exits after writing task_paused but before mark_paused."""
    paused, interrupted = TaskId(uuid4()), TaskId(uuid4())
    worker = multiprocessing.get_context("spawn").Process(
        target=_exit_before_pause_ack, args=(tmp_path, paused, interrupted)
    )
    worker.start()
    try:
        worker.join(timeout=30)
        assert worker.exitcode == 17
    finally:
        if worker.is_alive():
            worker.terminate()
            worker.join(timeout=10)
    journal = JSONLJournal(tmp_path / "events.jsonl")
    controller = PauseController(store_path=tmp_path / "pause.json")
    controller.recover_from_journal(journal)
    assert {req.task_id for req in controller.list_paused()} == {str(paused), str(interrupted)}
    assert controller.recover_from_journal(journal) == 0
    reloaded = PauseController(store_path=tmp_path / "pause.json")
    assert all(
        req.reason == "approval_required" and req.note == "review"
        for req in reloaded.list_resumable()
    )
    monkeypatch.setattr(pause_control, "get_pause_controller", lambda: reloaded)
    for index, task_id in enumerate((paused, interrupted)):
        assert reloaded.is_paused(str(task_id))
        resumed = _resume_or_register_turn(
            SimpleNamespace(journal=journal),
            ParsedIntent(raw="继续", intent_type="task", normalized_goal="继续"),
            None,
            resume_task_id=task_id,
            react_task_id=task_id,
            thread_id=f"thread-{index}",
            max_iterations=30,
            active_max_tokens_budget=200,
            active_max_usd_budget=1.0,
            messages=[],
        )
        assert resumed.resume_from_iter == 7
        assert resumed.current_phase == "verify"
        assert resumed.progress_summary == "report prepared"
        reloaded.unregister_active(str(task_id))
    assert not reloaded.list_resumable()


def test_crash_before_ack_keeps_new_checkpoint_without_acknowledging_an_old_one(
    tmp_path: Path,
) -> None:
    journal = JSONLJournal(tmp_path / "events.jsonl")
    state = tmp_path / "pause.json"
    ctrl = PauseController(store_path=state)
    recent, old = TaskId(uuid4()), TaskId(uuid4())
    for task in (recent, old):
        ctrl.request_pause(str(task), reason="approval_required", thread_id="thread")
    journal.write(ReactCheckpointEvent(task_id=recent, conversation_id="thread"))
    earlier = datetime.now(UTC) - timedelta(hours=1)
    journal.write(ReactCheckpointEvent(task_id=old, conversation_id="thread", ts=earlier))
    journal.write(TaskPausedEvent(task_id=old, reason="approval_required", ts=earlier))
    assert ctrl.recover_from_journal(journal) == 1
    assert ctrl.recover_from_journal(journal) == 0
    restarted = PauseController(store_path=state)
    assert restarted.list_paused() == []
    (request,) = restarted.list_resumable()
    assert request.task_id == str(recent)
    assert request.reason == "approval_required"


def test_final_answer_checkpoint_and_completed_trajectory_cancel_queued_resumes(
    tmp_path: Path,
) -> None:
    state = tmp_path / "pause.json"
    ctrl = PauseController(store_path=state)
    journal = JSONLJournal(tmp_path / "events.jsonl")
    for final_checkpoint in (True, False):
        task_id = TaskId(uuid4())
        key = str(task_id)
        ctrl.request_pause(key, thread_id=key)
        ctrl.mark_paused(key)
        ctrl.set_pending_resume(key, key)
        ctrl.set_grant(key, extra_tokens=100)
        journal.write(
            ReactCheckpointEvent(
                task_id=task_id, conversation_id=key, has_final_answer=final_checkpoint
            )
        )
        if not final_checkpoint:
            for disposition in ("paused", "completed"):
                journal.write_trajectory(
                    Trajectory(
                        task_id=task_id,
                        arm_id=ArmId("react_arm"),
                        outcome=TrajectoryOutcome(success=True, disposition=disposition),
                    )
                )
        assert ctrl.recover_from_journal(journal) == 0
        after = PauseController(store_path=state)
        assert not after.list_resumable()
        assert after.consume_pending_resume(key) is None
        assert not any(after.consume_grant(key).values())


def test_idle_worker_cannot_redeem_expired_handoff_or_budget(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    controller = PauseController(store_path=None)
    controller.request_pause("task", thread_id="thread")
    controller.mark_paused("task")
    controller.set_pending_resume("thread", "task")
    controller.set_grant("task", extra_tokens=10)
    now = time.time()
    monkeypatch.setattr(time, "time", lambda: now + 8 * 86400)
    assert controller.get_request("task") is None
    assert not controller.is_pause_requested("task")
    assert not controller.is_paused("task")
    assert controller.get_task_thread_id("task") is None
    assert controller.consume_pending_resume("thread") is None
    assert not any(controller.consume_grant("task").values())
    fresh = controller.request_pause("task", thread_id="thread")
    assert fresh.requested_at > now
    assert controller.list_pending() == [fresh]


def test_damaged_budget_or_timestamp_cannot_renew_or_hide_unrelated_handoffs(
    tmp_path: Path,
) -> None:
    state = tmp_path / "pause.json"
    state.write_text(
        json.dumps(
            {
                "grants": {
                    "damaged": {"extra_tokens": "broken"},
                    "unknown_age": {"extra_tokens": 500},
                    "valid": {"extra_tokens": 25},
                },
                "grants_ts": {"damaged": time.time(), "valid": time.time()},
                "pending_resumes": {"bad": "unknown_age", "good": "valid"},
                "pending_resumes_ts": {"bad": "invalid", "good": time.time()},
            }
        ),
        encoding="utf-8",
    )
    worker = PauseController(store_path=state)
    assert not any(worker.consume_grant("damaged").values())
    assert not any(worker.consume_grant("unknown_age").values())
    assert worker.consume_pending_resume("bad") is None
    assert worker.consume_pending_resume("good") == "valid"
    assert worker.consume_grant("valid")["extra_tokens"] == 25


def test_worker_does_not_restore_consumed_handoff_or_overwrite_other_tasks(tmp_path: Path) -> None:
    state = tmp_path / "pause.json"
    first = PauseController(store_path=state)
    first.set_pending_resume("thread", "task")
    first.set_grant("task", extra_tokens=10)
    stale = PauseController(store_path=state)
    assert first.consume_pending_resume("thread") == "task"
    assert first.consume_grant("task")["extra_tokens"] == 10
    first.request_pause("a", thread_id="a")
    stale.request_pause("b", thread_id="b")
    assert stale.consume_pending_resume("thread") is None
    assert not any(stale.consume_grant("task").values())
    assert {req.task_id for req in first.list_pending()} == {"a", "b"}
    assert {req.task_id for req in PauseController(store_path=state).list_pending()} == {"a", "b"}


def _compete_for_handoff(state: Path, barrier: Any, results: Any) -> None:
    worker = PauseController(store_path=state)
    barrier.wait(timeout=20)
    task = worker.consume_pending_resume("thread")
    grant = worker.consume_grant("task")["extra_tokens"]
    results.put((task, grant))


def test_two_real_workers_can_consume_each_handoff_and_grant_only_once(tmp_path: Path) -> None:
    state = tmp_path / "pause.json"
    ctrl = PauseController(store_path=state)
    ctrl.set_pending_resume("thread", "task")
    ctrl.set_grant("task", extra_tokens=77)
    ctx = multiprocessing.get_context("spawn")
    barrier, results = ctx.Barrier(2), ctx.Queue()
    workers = [
        ctx.Process(target=_compete_for_handoff, args=(state, barrier, results)) for _ in range(2)
    ]
    try:
        for worker in workers:
            worker.start()
        outcomes = [results.get(timeout=30) for _ in workers]
        for worker in workers:
            worker.join(timeout=10)
            assert worker.exitcode == 0
        assert {task for task, _ in outcomes} == {None, "task"}
        assert sorted(grant for _, grant in outcomes) == [0, 77]
        assert ctrl.consume_pending_resume("thread") is None
        assert not any(ctrl.consume_grant("task").values())
    finally:
        for worker in workers:
            if worker.is_alive():
                worker.terminate()
                worker.join(timeout=10)
        results.close()


def test_grant_cannot_be_consumed_before_the_removal_is_durable(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    state = tmp_path / "pause.json"
    ctrl = PauseController(store_path=state)
    ctrl.set_grant("task", extra_tokens=10)

    def fail_write(*args: Any, **kwargs: Any) -> None:
        raise OSError("disk full")

    with monkeypatch.context() as patch:
        patch.setattr(pause_control, "atomic_write_json", fail_write)
        with pytest.raises(OSError, match="disk full"):
            ctrl.consume_grant("task")
    assert ctrl.consume_grant("task")["extra_tokens"] == 10
    assert not any(PauseController(store_path=state).consume_grant("task").values())


def test_terminal_receipt_clears_stale_handoff_and_grant_after_restart(tmp_path: Path) -> None:
    # The process terminated after persisting completion, before clearing pause.json.
    before = _make_controller(tmp_path)
    for task in ("done", "unrelated"):
        before.request_pause(task, reason="approval_required", thread_id=task)
        before.mark_paused(task)
        before.set_pending_resume(task, task)
        before.set_grant(task, extra_tokens=50)
    journal = _FakeJournal(events=[("trajectory", _FakeTrajectory(task_id="done"))])
    state_path = tmp_path / "pause.json"
    assert PauseController(store_path=state_path).recover_from_journal(journal) == 0
    after = PauseController(store_path=state_path)
    assert [r.task_id for r in after.list_resumable()] == ["unrelated"]
    assert after.consume_pending_resume("done") is None
    assert not any(after.consume_grant("done").values())
    assert after.consume_pending_resume("unrelated") == "unrelated"
    assert after.consume_grant("unrelated")["extra_tokens"] == 50


def test_mirrored_checkpoint_uses_trusted_owner_on_resume(tmp_path: Path) -> None:
    task_id = TaskId(uuid4())
    with AgentTraceStore(tmp_path / "trace.db") as store:
        checkpoint = store.record_checkpoint(
            task_id=str(task_id),
            checkpoint_type="react",
            state={"iteration_completed": 5},
            tenant_id="org",
            owner_actor_id="owner",
        )
        intent = ParsedIntent(
            raw="继续",
            intent_type="task",
            normalized_goal="继续",
            user_context={
                "resume_intent": {"checkpoint_id": checkpoint, "owner_actor_id": "owner"}
            },
        )
        with session_scope(Session(metadata={"_trace_store": store})):
            with journal_context(tenant_id="org", owner_actor_id="other"):
                assert _load_trace_resume_checkpoint_snapshot(intent, task_id) is None
            with journal_context(tenant_id="other", owner_actor_id="owner"):
                assert _load_trace_resume_checkpoint_snapshot(intent, task_id) is None
            with journal_context(tenant_id="org", owner_actor_id="owner"):
                state = _load_trace_resume_checkpoint_snapshot(intent, task_id)
                assert state is not None and state["iteration_completed"] == 5


def test_resume_restores_only_this_owners_task_spend_once(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = tmp_path / "events.jsonl"
    journal = JSONLJournal(path)
    task_id = TaskId(uuid4())
    controller = _make_controller(tmp_path)
    monkeypatch.setattr(pause_control, "get_pause_controller", lambda: controller)
    with journal_context(tenant_id="other", owner_actor_id="owner"):
        journal.write_token_usage(str(task_id), iteration=1, input_tokens=999, output_tokens=1)
    with journal_context(tenant_id="org", owner_actor_id="owner"):
        journal.write(
            ReactCheckpointEvent(
                task_id=task_id,
                conversation_id="thread",
                iteration_completed=2,
                current_phase="verify",
                progress_summary="two steps done",
            )
        )
        journal.write_token_usage(str(uuid4()), iteration=1, input_tokens=999, output_tokens=1)
        journal.write_token_usage(
            str(task_id),
            iteration=1,
            input_tokens=80,
            output_tokens=20,
            cached_tokens=60,
            cost_usd=0.25,
        )
        journal.write_token_usage(
            str(task_id),
            iteration=2,
            input_tokens=85,
            output_tokens=15,
            cached_tokens=65,
            cost_usd=0.5,
        )
    with journal_context(tenant_id="org", owner_actor_id="other"):
        journal.write(ReactCheckpointEvent(task_id=task_id, iteration_completed=17))
        journal.write_token_usage(str(task_id), iteration=3, input_tokens=1, output_tokens=999)
    with journal_context(tenant_id="org", owner_actor_id="owner"):
        for _ in range(2):
            resumed = _resume_or_register_turn(
                SimpleNamespace(journal=JSONLJournal(path)),
                ParsedIntent(raw="继续", intent_type="task", normalized_goal="继续"),
                None,
                resume_task_id=task_id,
                react_task_id=task_id,
                thread_id="thread",
                max_iterations=30,
                active_max_tokens_budget=200,
                active_max_usd_budget=1.0,
                messages=[],
            )
            assert resumed.resume_from_iter == 2
            assert resumed.current_phase == "verify"
            assert resumed.progress_summary == "two steps done"
            active = controller.get_active(str(task_id))
            assert active is not None
            assert active.tokens_spent == 200
            assert active.input_tokens_spent == 165
            assert active.output_tokens_spent == 35
            assert active.cache_read_tokens == 125
            assert active.cost_usd == 0.75
            assert active.current_context_tokens == 0
            assert controller.check_active_task_limits(str(task_id)) == (
                True,
                "token_budget_exceeded",
            )
