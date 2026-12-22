"""Regression tests for QA-24 (AppState trace_store) and QA-26 (user-cancelled status)."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

from runtime.memory.journal import JSONLJournal
from runtime.platform.process.task_supervisor import TaskSupervisor, TaskSupervisorStore
from runtime.platform.ui.state import AppState
from runtime.sensing.gateway import StreamingJournal
from runtime.sensing.gateway.realtime_turn_outcome import _record_task_run_finished


def test_app_state_attaches_trace_store_through_streaming_journal(tmp_path: Path) -> None:
    journal_path = tmp_path / "journal.jsonl"
    trace_path = tmp_path / "agent_trace.sqlite"
    inner = JSONLJournal(journal_path)
    wrapped = StreamingJournal(inner)

    state = AppState(journal=wrapped, trace_store_path=trace_path)

    assert state.journal_path == journal_path
    assert state.trace_store is not None
    assert inner._trace_store is state.trace_store


def test_app_state_creates_trace_store_for_in_memory_journal(tmp_path: Path) -> None:
    from runtime.memory.journal import InMemoryJournal

    trace_path = tmp_path / "agent_trace.sqlite"
    state = AppState(journal=InMemoryJournal(), trace_store_path=trace_path)

    assert state.trace_store is not None
    assert trace_path.exists()


def test_record_task_run_finished_marks_user_cancelled_interrupt_as_cancelled(
    tmp_path: Path,
) -> None:
    store = TaskSupervisorStore(tmp_path / "task_runs.json")
    supervisor = TaskSupervisor(store)
    runtime = SimpleNamespace(_task_supervisor=supervisor, _trace_store=None)
    turn = SimpleNamespace(
        id="trn_cancel_1",
        task_id="trn_cancel_1",
        objective_id="trn_cancel_1",
        thread_id="t_cancel_1",
        status="interrupted",
        outcome_reason="user_cancelled",
        interrupt_reason="用户停止了任务",
        error=None,
        execution_engine="antigravity",
        execution=None,
        execution_agent_id="echo",
        execution_workspace_path=None,
        checkpoint_id=None,
        completion_decision=None,
        items=[],
        params=SimpleNamespace(
            owner_actor_id=None,
            agent_id="echo",
            model="auto",
            cwd=None,
            input=[],
            mode="chat",
        ),
    )

    _record_task_run_finished(runtime, turn)

    record = supervisor.store.get("trn_cancel_1")
    assert record is not None
    assert record.status.value == "cancelled"
