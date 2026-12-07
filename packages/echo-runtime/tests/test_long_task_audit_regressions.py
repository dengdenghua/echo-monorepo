"""Regression tests for long-task (Goal / Pause / Checkpoint / Resume) audit fixes."""

from __future__ import annotations

import asyncio
import logging
import time
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest

from runtime.core.cerebrum._react_approval_pause import _pause_for_unavailable_approval
from runtime.core.cerebrum._react_execution_phase6g import _phase_6g_housekeeping
from runtime.core.cerebrum.pause_control import PauseController
from runtime.core.cerebrum.react_loop_controls import _cancel_pause_guard
from runtime.core.cerebrum.react_loop_state import _LoopState
from runtime.core.cerebrum.react_resume import (
    _load_resume_checkpoint_snapshot,
    _resume_or_register_turn,
)
from runtime.core.cerebrum.react_types import ReActStep
from runtime.core.cerebrum.work_mode import resolve_work_mode
from runtime.platform.models import ParsedIntent, TaskId
from runtime.protocol.items import TurnParams
from runtime.sensing.gateway._realtime_react_stream_helpers import (
    _should_use_direct_text_path,
)
from runtime.sensing.gateway._realtime_turn_lifecycle_resume import (
    _consume_paused_task_resume_intent,
)
from runtime.sensing.gateway.realtime_turn_input import _build_intent


def test_build_intent_preserves_goal_and_budget_flags_and_blocks_chat_leak() -> None:
    class _Store:
        def get(self, _thread_id: str) -> dict[str, object]:
            return {
                "metadata": {
                    "mode": "code",
                    "goal_mode": True,
                    "workflow_mode": "goal",
                    "completion_policy": "goal",
                    "budget_auto_pause": True,
                    "pause_on_unavailable_review": True,
                }
            }

    goal_params = TurnParams.model_validate(
        {
            "threadId": "th-goal-keep",
            "input": [
                {
                    "type": "text",
                    "text": "完成整个重构直到全部测试通过",
                    "metadata": {
                        "context": {
                            "mode": "code",
                            "workflow_mode": "goal",
                            "completion_policy": "goal",
                            "goal_mode": True,
                            "mode_preset": "goal.mode",
                            "workflow_preset": "goal.mode",
                            "budget_auto_pause": True,
                            "pause_on_unavailable_review": True,
                        }
                    },
                }
            ],
        }
    )
    goal_intent = _build_intent(
        "完成整个重构直到全部测试通过",
        goal_params,
        thread_store=_Store(),
    )
    assert goal_intent.user_context["goal_mode"] is True
    assert goal_intent.user_context["workflow_mode"] == "goal"
    assert goal_intent.user_context["completion_policy"] == "goal"
    assert goal_intent.user_context["budget_auto_pause"] is True
    assert goal_intent.user_context["pause_on_unavailable_review"] is True
    assert resolve_work_mode(goal_intent.user_context).is_goal is True
    assert resolve_work_mode({"mode_preset": "goal.mode"}).is_goal is True

    chat_params = TurnParams.model_validate(
        {
            "threadId": "th-goal-keep",
            "input": [
                {
                    "type": "text",
                    "text": "聊一下架构",
                    "metadata": {"context": {"mode": "chat"}},
                }
            ],
        }
    )
    chat_intent = _build_intent("聊一下架构", chat_params, thread_store=_Store())
    for key in (
        "goal_mode",
        "workflow_mode",
        "completion_policy",
        "budget_auto_pause",
        "pause_on_unavailable_review",
    ):
        assert key not in chat_intent.user_context


def test_consume_paused_task_resume_intent_accepts_ui_resume_prompts_and_ids(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    controller = PauseController(store_path=tmp_path / "pause.json", autoload=False)
    task_id = str(uuid4())
    controller.request_pause(
        task_id=task_id,
        reason="iteration_near_limit",
        requested_by="system",
        thread_id="th-ui-resume",
        agent_id="coder",
    )
    controller.mark_paused(task_id)
    monkeypatch.setattr(
        "runtime.core.cerebrum.pause_control.get_pause_controller",
        lambda: controller,
    )

    class _FakeTraceStore:
        def latest_checkpoint(self, *, task_id: str, checkpoint_type: str):
            return {
                "id": 7,
                "task_id": task_id,
                "checkpoint_type": checkpoint_type,
                "iteration": 28,
                "state": {
                    "iteration_completed": 28,
                    "max_iterations": 30,
                    "current_phase": "implement",
                    "working_set_snapshot": [{"path": "a.py"}],
                },
            }

    runtime = SimpleNamespace(_trace_store=_FakeTraceStore(), _stack=SimpleNamespace(journal=None))
    ui_prompts = (
        "继续当前任务：保留此前完成的工作，先检查中断位置和现有结果，从未完成部分继续，不要重复已成功的操作。",
        "Continue the current task: keep the work already done, check where it stopped and what it produced, continue from the unfinished part, and do not repeat steps that already succeeded.",
        "現在のタスクを続けてください。これまでの作業は残したまま、中断した位置と既存の結果を確認し、未完了の部分から続行し、成功した操作は繰り返さないでください。",
        "현재 작업을 이어서 하세요. 이미 끝난 작업은 그대로 두고, 멈춘 위치와 기존 결과를 먼저 확인한 뒤 끝나지 않은 부분부터 계속하고, 이미 성공한 단계는 반복하지 마세요.",
    )
    for prompt in ui_prompts:
        resumed = asyncio.run(
            _consume_paused_task_resume_intent(
                runtime,
                "th-ui-resume",
                prompt,
                user_item_id="itm_ui_resume_1234",
            )
        )
        assert resumed is not None
        assert resumed["task_id"] == task_id
        assert resumed["confirmed"] is True
        grant = controller.consume_grant(task_id)
        assert grant["extra_iterations"] == 15


def test_wall_time_auto_pause_preserves_thread_id_and_survives_gc(tmp_path: Path) -> None:
    controller = PauseController(store_path=tmp_path / "pause.json", autoload=False)
    controller.register_active(
        "task-wall-1",
        thread_id="th-wall-1",
        agent_id="coder",
        max_iterations=30,
        max_wall_time_seconds=0.001,
    )
    time.sleep(0.01)

    gen = _cancel_pause_guard(
        iteration=5,
        react_task_id="task-wall-1",
        max_iterations=30,
        stack=SimpleNamespace(journal=None),
        messages=[],
        steps=[],
        working_set={},
        progress_summary="",
        current_phase="implement",
        pause_controller=controller,
        append_pending_live_steering=lambda: 0,
    )
    with pytest.raises(StopIteration) as exc_info:
        while True:
            next(gen)
    assert exc_info.value.value == "paused"

    paused = controller.list_paused()
    assert len(paused) == 1
    assert paused[0].task_id == "task-wall-1"
    assert paused[0].thread_id == "th-wall-1"
    assert paused[0].agent_id == "coder"


def test_journal_recovery_covers_mid_flight_and_resumed_crashes_and_gateway_sees_them(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    controller = PauseController(store_path=tmp_path / "pause.json", autoload=False)
    task_mid = str(uuid4())
    task_resumed_crash = str(uuid4())

    class _Journal:
        def read_by_type(self, event_type: str):
            now = time.time()
            if event_type == "react_checkpoint":
                return [
                    SimpleNamespace(
                        task_id=task_mid,
                        conversation_id="th-mid",
                        agent_id="coder",
                        iteration_completed=10,
                        max_iterations=30,
                        has_final_answer=False,
                        working_set_snapshot=[],
                        current_phase="implement",
                        timestamp=now,
                    ),
                    SimpleNamespace(
                        task_id=task_resumed_crash,
                        conversation_id="th-resumed-crash",
                        agent_id="coder",
                        iteration_completed=20,
                        max_iterations=30,
                        has_final_answer=False,
                        working_set_snapshot=[],
                        current_phase="verify",
                        timestamp=now,
                    ),
                ]
            if event_type == "task_paused":
                return [SimpleNamespace(task_id=task_resumed_crash, timestamp=now - 100)]
            if event_type == "task_resumed":
                return [SimpleNamespace(task_id=task_resumed_crash, timestamp=now - 50)]
            return []

    recovered = controller.recover_from_journal(_Journal())
    assert recovered == 2
    resumable_ids = {req.task_id for req in controller.list_resumable()}
    assert resumable_ids == {task_mid, task_resumed_crash}

    monkeypatch.setattr(
        "runtime.core.cerebrum.pause_control.get_pause_controller",
        lambda: controller,
    )
    params = TurnParams.model_validate(
        {
            "threadId": "th-resumed-crash",
            "input": [{"type": "text", "text": "?"}],
        }
    )
    assert _should_use_direct_text_path("?", params, thread_id="th-resumed-crash") is False

    runtime = SimpleNamespace(_trace_store=None, _stack=SimpleNamespace(journal=_Journal()))
    resumed = asyncio.run(_consume_paused_task_resume_intent(runtime, "th-resumed-crash", "继续"))
    assert resumed is not None
    assert resumed["task_id"] == task_resumed_crash
    assert resumed["iteration"] == 20


def test_mark_paused_is_idempotent_and_preserves_metadata(tmp_path: Path) -> None:
    controller = PauseController(store_path=tmp_path / "pause.json", autoload=False)
    controller.request_pause(
        "t-dup",
        reason="user_request",
        requested_by="alice",
        note="save here",
        thread_id="th-dup",
        agent_id="coder",
    )
    first = controller.mark_paused("t-dup")
    second = controller.mark_paused("t-dup")
    assert first is second
    paused = controller.list_paused()
    assert len(paused) == 1
    assert paused[0].thread_id == "th-dup"
    assert paused[0].reason == "user_request"
    assert paused[0].note == "save here"


def test_resume_after_auto_extension_preserves_iteration_floor_and_adds_grant(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    controller = PauseController(store_path=tmp_path / "pause.json", autoload=False)
    task_id = uuid4()
    controller.set_grant(str(task_id), extra_iterations=15)
    monkeypatch.setattr(
        "runtime.core.cerebrum.pause_control.get_pause_controller",
        lambda: controller,
    )

    class _Journal:
        def read_by_type(self, event_type: str):
            if event_type == "react_checkpoint":
                return [
                    SimpleNamespace(
                        task_id=str(task_id),
                        iteration_completed=57,
                        max_iterations=60,
                        messages_snapshot=[{"role": "user", "content": "go"}],
                        steps_snapshot=[],
                        has_final_answer=False,
                        final_answer="",
                        working_set_snapshot=[],
                        progress_summary="step 57",
                        current_phase="implement",
                    )
                ]
            return []

        def read_by_task(self, _task_id: str):
            return []

    rboot = _resume_or_register_turn(
        SimpleNamespace(journal=_Journal(), config=None),
        ParsedIntent(raw="继续", intent_type="task", normalized_goal="继续", user_context={}),
        None,
        resume_task_id=TaskId(task_id),
        react_task_id=TaskId(task_id),
        thread_id="th-ext",
        max_iterations=30,
        active_max_tokens_budget=200_000,
        active_max_usd_budget=2.0,
        messages=[],
    )
    assert rboot.resume_from_iter == 57
    assert rboot.max_iterations == 75


def test_pause_for_unavailable_approval_on_final_iteration_and_pause_persistence(
    tmp_path: Path,
) -> None:
    store_path = tmp_path / "pause_state.json"
    controller = PauseController(store_path=store_path, autoload=False)
    controller.request_pause("t-persist", reason="budget_near_limit", thread_id="th-p")
    controller.mark_paused("t-persist")
    controller.set_grant("t-persist", extra_tokens=50_000, extra_usd=1.5)
    controller.set_pending_resume("th-p", "t-persist")

    reloaded = PauseController(store_path=store_path, autoload=True)
    assert reloaded.consume_pending_resume("th-p") == "t-persist"
    grant = reloaded.consume_grant("t-persist")
    assert grant["extra_tokens"] == 50_000
    assert grant["extra_usd"] == 1.5

    # Explicit checkpoint_id in trace_store wins over journal[-1]
    class _TraceStore:
        def checkpoint_by_id(self, checkpoint_id: int):
            if checkpoint_id == 42:
                return {
                    "id": 42,
                    "task_id": "t-ckpt",
                    "checkpoint_type": "react",
                    "iteration": 12,
                    "state": {"iteration_completed": 12, "max_iterations": 30},
                }
            return None

    class _Journal:
        def read_by_type(self, _event_type: str):
            return [
                SimpleNamespace(
                    task_id="t-ckpt",
                    iteration_completed=25,
                    max_iterations=30,
                    messages_snapshot=[],
                    steps_snapshot=[],
                    has_final_answer=False,
                    final_answer="",
                    working_set_snapshot=[],
                    progress_summary="",
                    current_phase="",
                )
            ]

    from runtime.platform.process.session import Session, session_scope

    intent = ParsedIntent(
        raw="确认恢复 checkpoint #42",
        intent_type="task",
        normalized_goal="确认恢复 checkpoint #42",
        user_context={"resume_intent": {"checkpoint_id": 42}},
    )
    with session_scope(Session(metadata={"_trace_store": _TraceStore()})):
        snap = _load_resume_checkpoint_snapshot(
            SimpleNamespace(journal=_Journal()),
            intent,
            "t-ckpt",
        )
    assert snap is not None
    assert snap["source"] == "trace_store"
    assert snap["iteration_completed"] == 12

    # Final-iteration unavailable approval extends iteration_limit past iteration+1
    state = _LoopState(
        react_task_id="t-final-pause",
        pause_controller=controller,
        thread_id="th-final",
        agent_id_for_pause="coder",
        intent=intent,
        iteration_limit=30,
    )
    decision = SimpleNamespace(approved=False, reason="no interactive approval ui")
    msg = _pause_for_unavailable_approval(
        state,
        decision,
        iteration=29,
        tool_name="exec_shell",
        detail="no ui",
    )
    assert "暂停" in msg
    assert state.iteration.iteration_limit >= 31


def test_spin_guard_logs_actual_blank_step_count(
    caplog: pytest.LogCaptureFixture,
    tmp_path: Path,
) -> None:
    controller = PauseController(store_path=tmp_path / "pause.json", autoload=False)
    state = _LoopState(
        react_task_id="t-spin",
        pause_controller=controller,
        thread_id="th-spin",
        agent_id_for_pause="coder",
        consecutive_spin_iterations=2,
        spin_escalation_stage=0,
        step=ReActStep(iteration=3, thought="", action="", observation="N/A"),
        text="",
    )
    with caplog.at_level(logging.WARNING, logger="runtime.core.cerebrum._react_execution_phase6g"):
        _phase_6g_housekeeping(state, i=2, max_iterations=30)

    assert state.iteration.consecutive_spin_iterations == 0
    assert any("3 consecutive blank steps" in rec.getMessage() for rec in caplog.records)
