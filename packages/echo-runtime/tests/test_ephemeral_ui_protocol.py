"""Unit tests for the end-to-end desktop ephemeral echo-ui protocol."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.core.cerebrum._react_prompt_assembly_guidance import _assemble_core_guidance
from runtime.core.cerebrum._react_prompt_assembly_state import _AssemblyState
from runtime.execution.tool_engine.session_metadata import project_tool_session_metadata
from runtime.platform.models import ParsedIntent
from runtime.platform.process.task_supervisor import TaskSupervisor, TaskSupervisorStore
from runtime.protocol import AgentMessageItem, Turn, TurnParams, TurnStatus, UserMessageItem
from runtime.sensing.gateway.realtime_turn_outcome import (
    _record_task_run_finished,
    _turn_final_answer,
)
from runtime.sensing.gateway.task_runs_router import create_task_runs_router


def test_turn_final_answer_and_record_finished_persist_result_summary(tmp_path) -> None:
    supervisor = TaskSupervisor(
        TaskSupervisorStore(tmp_path / "task_runs.json"), holder_id="worker-a"
    )
    answer_text = (
        "已完成核心指标分析：\n\n"
        "```echo-ui\n"
        '{"kind":"metrics","title":"构建状态","items":[{"label":"通过率","value":"100%","numeric":100,"unit":"%"}]}\n'
        "```"
    )
    turn = Turn(
        id="turn_echo_ui_1",
        thread_id="thread_echo_ui_1",
        task_id="task_echo_ui_1",
        status=TurnStatus.COMPLETED,
        outcome_reason="completed",
        params=TurnParams(thread_id="thread_echo_ui_1", cwd=str(tmp_path)),
        items=[
            UserMessageItem(text="帮我总结今天构建指标"),
            AgentMessageItem(text="正在统计测试报告…", message_kind="commentary"),
            AgentMessageItem(text=answer_text, message_kind="answer"),
            AgentMessageItem(text="收尾检查中…", message_kind="commentary"),
        ],
    )
    assert _turn_final_answer(turn) == answer_text

    runtime = SimpleNamespace(_task_supervisor=supervisor, _trace_store=None)
    _record_task_run_finished(runtime, turn)
    recorded = supervisor.store.get("task_echo_ui_1")
    assert recorded is not None
    assert recorded.metadata["result_summary"] == answer_text

    failed_turn = Turn(
        id="turn_echo_ui_failed",
        thread_id="thread_echo_ui_failed",
        task_id="task_echo_ui_failed",
        status=TurnStatus.FAILED,
        error={"message": "boom"},
        params=TurnParams(thread_id="thread_echo_ui_failed", cwd=str(tmp_path)),
        items=[
            UserMessageItem(text="失败的任务"),
            AgentMessageItem(text="不该保存成已完成 result_summary", message_kind="answer"),
        ],
    )
    _record_task_run_finished(runtime, failed_turn)
    failed_record = supervisor.store.get("task_echo_ui_failed")
    assert failed_record is not None
    assert "result_summary" not in failed_record.metadata


def _make_assembly_state(
    *, user_context: dict[str, Any], metadata: dict[str, Any] | None = None
) -> _AssemblyState:
    return _AssemblyState(
        intent=ParsedIntent(
            raw="汇总测试",
            intent_type="task",
            normalized_goal="汇总测试",
            user_context=user_context,
        ),
        agent=None,
        stack=None,
        executor=None,
        approval_provider=None,
        resume_task_id=None,
        planning_mode=False,
        tools_active=True,
        native_mode=True,
        no_tool_turn=False,
        strict_explicit_reads=False,
        camouflage_suffix="",
        max_iterations=10,
        max_tokens_budget=None,
        max_usd_budget=None,
        user_context=user_context,
        metadata=metadata or {},
    )


def test_core_guidance_injects_desktop_ephemeral_ui_only_when_supported() -> None:
    plain_state = _make_assembly_state(user_context={"mode": "chat"})
    _assemble_core_guidance(plain_state)
    assert all("<desktop-ephemeral-ui>" not in part for part in plain_state.system_parts)

    desktop_state = _make_assembly_state(
        user_context={"mode": "code", "ephemeral_ui_supported": True}
    )
    _assemble_core_guidance(desktop_state)
    joined = "\n".join(desktop_state.system_parts)
    assert "<desktop-ephemeral-ui>" in joined
    assert "```echo-ui" in joined

    nested_state = _make_assembly_state(user_context={}, metadata={"ephemeral_ui_supported": True})
    _assemble_core_guidance(nested_state)
    assert any("<desktop-ephemeral-ui>" in part for part in nested_state.system_parts)


def test_session_metadata_and_task_runs_router_propagate_ephemeral_ui_flag(tmp_path) -> None:
    projected = project_tool_session_metadata(
        {
            "mode": "code",
            "ephemeral_ui_supported": True,
            "metadata": {"ephemeral_ui_supported": True},
        }
    )
    assert projected["ephemeral_ui_supported"] is True

    captured_params: list[dict[str, Any]] = []

    class _FakeGateway:
        _connections: tuple[Any, ...] = ()
        _active_turn_threads: set[str] = set()

        async def _invoke_turn_start(
            self, params: dict[str, Any], connection: Any
        ) -> dict[str, Any]:
            captured_params.append(params)
            await connection.notify("turn/started", {"turn": {"id": "turn_ui_1"}})
            return {"turn": {"id": "turn_ui_1"}}

    app = FastAPI()
    app.state.realtime_gateway = _FakeGateway()
    supervisor = TaskSupervisor(TaskSupervisorStore(tmp_path / "task_runs_ui.json"))
    app.include_router(create_task_runs_router(supervisor=supervisor, require_auth=False))

    res = TestClient(app).post("/api/task-runs/start", json={"prompt": "帮我对比两个方案"})
    assert res.status_code == 202
    ctx = captured_params[0]["input"][0]["metadata"]["context"]
    assert ctx["ephemeral_ui_supported"] is True
