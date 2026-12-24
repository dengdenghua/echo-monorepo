"""Tests for the unified A0-A4 Proactive Event Engine and HTTP router."""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution.action_verifier import ActionVerificationResult
from runtime.execution.durable_task_pipeline import DurableTaskPipeline
from runtime.platform.assistant_duties import AssistantDutyStore
from runtime.platform.proactive_events import (
    AUTONOMY_LEVELS,
    EVENT_SOURCES,
    PROACTIVE_EVENTS_SCHEMA,
    ProactiveEventEngine,
)
from runtime.platform.process.task_supervisor import TaskSupervisor, TaskSupervisorStore
from runtime.sensing.gateway.proactive_events_router import create_proactive_events_router


def _make_engine(tmp_path: Path) -> tuple[ProactiveEventEngine, AssistantDutyStore]:
    duty_store = AssistantDutyStore(path=tmp_path / "duties.json")
    sup = TaskSupervisor(TaskSupervisorStore(tmp_path / "task_runs.json"), holder_id="evt-node")
    pipe = DurableTaskPipeline(supervisor=sup)
    engine = ProactiveEventEngine(
        tmp_path / "proactive_events.json",
        duty_store=duty_store,
        pipeline=pipe,
    )
    return engine, duty_store


def test_all_autonomy_levels_a0_through_a4(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))
    engine, duty_store = _make_engine(tmp_path)
    assert AUTONOMY_LEVELS == ("A0", "A1", "A2", "A3", "A4")
    assert len(EVENT_SOURCES) == 7

    # A0: passive — suppressed.
    engine.upsert_rule(
        rule_id="r_a0",
        title="仅询问时回答",
        source="time",
        autonomy_level="A0",
        cooldown_seconds=0,
    )
    res_a0 = engine.emit_event(source="time", title="早晨 8 点", fingerprint="fp-a0")
    assert res_a0["actions"] == []
    assert res_a0["suppressed"][0]["reason"] == "autonomy_A0_passive"

    # A1: notify via briefing/watch_alert.
    engine.upsert_rule(
        rule_id="r_a1",
        title="投影异常提醒",
        source="device",
        autonomy_level="A1",
        cooldown_seconds=0,
    )
    res_a1 = engine.emit_event(source="device", title="投影光机温度偏高", fingerprint="fp-a1")
    assert res_a1["actions"][0]["action"] == "notified"
    assert any("投影光机温度偏高" in b["title"] for b in duty_store.get_state()["briefing_items"])

    # A2: prepare plan, wait for approval.
    engine.upsert_rule(
        rule_id="r_a2",
        title="重要邮件起草回复",
        source="mail",
        autonomy_level="A2",
        cooldown_seconds=0,
    )
    res_a2 = engine.emit_event(source="mail", title="海外渠道合作邮件", fingerprint="fp-a2")
    assert res_a2["actions"][0]["action"] == "prepared_for_approval"
    assert res_a2["actions"][0]["status"] == "waiting_approval"

    # A3: execute and verify real artifact.
    engine.upsert_rule(
        rule_id="r_a3",
        title="NAS 新资料自动归档",
        source="file",
        autonomy_level="A3",
        cooldown_seconds=0,
    )
    res_a3 = engine.emit_event(source="file", title="新增光机光学报告.pdf", fingerprint="fp-a3")
    assert res_a3["actions"][0]["action"] == "executed_verified"
    assert res_a3["actions"][0]["verified"] is True

    # A4: standing duty tracks handled_history and escalates when verification fails.
    engine.upsert_rule(
        rule_id="r_a4",
        title="高端投影行业周报",
        source="project",
        autonomy_level="A4",
        cooldown_seconds=0,
    )
    res_a4_ok = engine.emit_event(
        source="project",
        title="竞品发布激光微投",
        topic="projector_intel",
        fingerprint="fp-a4-1",
    )
    assert res_a4_ok["actions"][0]["verified"] is True
    assert len(engine.get_rule("r_a4")["handled_history"]) == 1  # type: ignore[index]

    res_a4_fail = engine.emit_event(
        source="project",
        title="竞品供应链异动",
        topic="projector_intel",
        fingerprint="fp-a4-2",
        executor=lambda _rec: {"summary": "silent noop"},
        verifier=lambda _res: ActionVerificationResult(
            status="not_verified",
            verifier="intel_check",
            expected="digest persisted",
            observed="missing",
            tool_reported_ok=True,
        ),
    )
    assert res_a4_fail["actions"][0]["verified"] is False
    assert res_a4_fail["actions"][0]["escalated"] is True
    assert any("异常请求协助" in b["title"] for b in duty_store.get_state()["briefing_items"])


def test_dedup_cooldown_pause_and_global_kill_switch(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))
    engine, duty_store = _make_engine(tmp_path)
    engine.upsert_rule(
        rule_id="r_cool",
        title="日程提醒",
        source="schedule",
        autonomy_level="A1",
        cooldown_seconds=600,
    )

    first = engine.emit_event(source="schedule", title="今晚观影", fingerprint="fp-1")
    assert len(first["actions"]) == 1

    dup = engine.emit_event(source="schedule", title="今晚观影", fingerprint="fp-1")
    assert dup["actions"] == []
    assert dup["suppressed"][0]["reason"] == "duplicate_fingerprint"

    cool = engine.emit_event(source="schedule", title="明天会议", fingerprint="fp-2")
    assert cool["actions"] == []
    assert cool["suppressed"][0]["reason"] == "cooldown_active"

    # Global pause blocks all rules immediately.
    duty_store.set_global_paused(True)
    paused_evt = engine.emit_event(source="environment", title="客厅光线变暗", fingerprint="fp-3")
    assert paused_evt["actions"] == []
    assert paused_evt["suppressed"][0]["reason"] == "global_pause"

    # Per-rule pause skips rule cleanly.
    duty_store.set_global_paused(False)
    engine.patch_rule("r_cool", paused=True, cooldown_seconds=0)
    assert engine.emit_event(source="schedule", title="新日程", fingerprint="fp-4")["matched_rules"] == 0


def test_proactive_events_router_crud_and_emit(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))
    engine, _ = _make_engine(tmp_path)
    app = FastAPI()
    app.include_router(create_proactive_events_router(engine=engine))
    client = TestClient(app)

    create = client.post(
        "/api/proactive/rules",
        json={
            "rule_id": "r_env",
            "title": "环境亮度主动调整",
            "source": "environment",
            "autonomy_level": "A1",
            "topic_pattern": "光线",
            "cooldown_seconds": 0,
        },
    )
    assert create.status_code == 200
    assert create.json()["schema"] == PROACTIVE_EVENTS_SCHEMA

    emit = client.post(
        "/api/proactive/events",
        json={"source": "environment", "title": "客厅光线变暗", "topic": "光线"},
    )
    assert emit.status_code == 200
    assert len(emit.json()["actions"]) == 1

    patched = client.patch("/api/proactive/rules/r_env", json={"paused": True})
    assert patched.status_code == 200
    assert patched.json()["rule"]["paused"] is True

    assert client.get("/api/proactive/rules").json()["count"] == 1
    assert client.get("/api/proactive/events").json()["count"] == 1
    assert client.delete("/api/proactive/rules/r_env").status_code == 200
    assert client.get("/api/proactive/rules").json()["count"] == 0
