"""Tests for continuous personalization engine, proactive suppression hook, and HTTP API."""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution.durable_task_pipeline import DurableTaskPipeline
from runtime.memory.users.personalization_engine import (
    MUTE_DISMISS_THRESHOLD,
    PERSONALIZATION_SCHEMA,
    PersonalizationEngine,
)
from runtime.platform.assistant_duties import AssistantDutyStore
from runtime.platform.proactive_events import ProactiveEventEngine
from runtime.platform.process.task_supervisor import TaskSupervisor, TaskSupervisorStore
from runtime.sensing.gateway.personalization_router import create_personalization_router


def test_affinity_auto_mute_quiet_hours_and_reset(tmp_path: Path) -> None:
    eng = PersonalizationEngine(tmp_path / "pers.json")

    eng.record_feedback(person_id="denghua", signal="accepted", topic="高端投影", hour=10)
    eng.record_feedback(person_id="denghua", signal="preferred_style", category="回复风格", value="简洁直接")
    prof = eng.get_profile("denghua")
    assert prof["schema"] == PERSONALIZATION_SCHEMA
    assert prof["top_affinities"][0]["topic"] == "高端投影"
    assert prof["top_affinities"][0]["score"] == 1.0
    assert prof["style_preferences"]["回复风格"] == "简洁直接"
    assert any("简洁直接" in h for h in prof["prompt_hints"])

    # Dismissing the same topic MUTE_DISMISS_THRESHOLD times auto-mutes it and learns quiet hour.
    for _ in range(MUTE_DISMISS_THRESHOLD):
        eng.record_feedback(person_id="denghua", signal="dismissed", topic="广告促销", hour=23)

    d_topic = eng.should_interrupt("denghua", topic="广告促销 推送", hour=10)
    assert d_topic["allow"] is False
    assert d_topic["reason"] == "muted_topic"

    d_hour = eng.should_interrupt("denghua", topic="高端投影", hour=23)
    assert d_hour["allow"] is False
    assert d_hour["reason"] == "learned_quiet_hour"

    # Unmuting restores the topic cleanly.
    unmuted = eng.unmute_topic("denghua", "广告促销")
    assert "广告促销" not in unmuted["muted_topics"]
    assert eng.should_interrupt("denghua", topic="广告促销", hour=10)["allow"] is True

    # Reset clears all learned weights reversibly.
    reset = eng.reset_profile("denghua")
    assert reset["feedback_count"] == 0
    assert reset["top_affinities"] == []
    assert reset["muted_topics"] == []


def test_proactive_event_engine_respects_personalization_mute(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))
    pers = PersonalizationEngine(tmp_path / "pers.json")
    pers.record_feedback(person_id="alice", signal="muted_topic", topic="促销")

    duty_store = AssistantDutyStore(path=tmp_path / "duties.json")
    sup = TaskSupervisor(TaskSupervisorStore(tmp_path / "tasks.json"), holder_id="p-node")
    pipe = DurableTaskPipeline(supervisor=sup)
    proactive = ProactiveEventEngine(
        tmp_path / "proactive.json",
        duty_store=duty_store,
        pipeline=pipe,
        personalization_engine=pers,
    )
    proactive.upsert_rule(
        rule_id="r_mail",
        title="邮件提醒",
        source="mail",
        autonomy_level="A1",
        owner_id="alice",
        cooldown_seconds=0,
    )
    res = proactive.emit_event(source="mail", title="周末促销折扣邮件", topic="促销", person_id="alice")
    assert res["actions"] == []
    assert res["suppressed"][0]["reason"] == "personalization_muted_topic"


def test_personalization_router_endpoints(tmp_path: Path) -> None:
    eng = PersonalizationEngine(tmp_path / "pers_api.json")
    app = FastAPI()
    app.include_router(create_personalization_router(engine=eng))
    client = TestClient(app)

    fb = client.post(
        "/api/personalization/feedback",
        json={"person_id": "denghua", "signal": "muted_topic", "topic": "八卦"},
    )
    assert fb.status_code == 200
    assert "八卦" in fb.json()["muted_topics"]

    check = client.get(
        "/api/personalization/should-interrupt",
        params={"person_id": "denghua", "topic": "八卦"},
    )
    assert check.status_code == 200
    assert check.json()["allow"] is False

    unm = client.post("/api/personalization/unmute", json={"person_id": "denghua", "topic": "八卦"})
    assert unm.status_code == 200
    assert "八卦" not in unm.json()["muted_topics"]

    prof = client.get("/api/personalization/profile", params={"person_id": "denghua"})
    assert prof.status_code == 200
    assert prof.json()["person_id"] == "denghua"

    rst = client.post("/api/personalization/reset", json={"person_id": "denghua"})
    assert rst.status_code == 200
    assert rst.json()["feedback_count"] == 0
