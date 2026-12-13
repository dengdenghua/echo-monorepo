"""The opt-in local duty must never consult a model, send, or approve."""

from __future__ import annotations

import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from unittest.mock import Mock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution.cron_executor import (
    _cron_execution_lock,
    recover_interrupted_cron_jobs,
    run_due_cron_jobs,
)
from runtime.execution.cron_store import _mutate_cron_jobs, _read_cron_jobs
from runtime.memory.users.user_store import write_config, write_memory
from runtime.platform.assistant_actions import sync_duty_to_cron
from runtime.platform.assistant_duties import AssistantDutyStore
from runtime.platform.assistant_patrol import PATROL_ID, PATROL_INSTRUCTION, latest_patrol_slot
from runtime.platform.assistant_pulse import (
    build_assistant_pulse,
    generate_pulse_snapshot,
    run_pulse_web_research,
    sync_pulse_schedule_to_cron,
)
from runtime.platform.io import atomic_write_json
from runtime.platform.process._task_supervisor_models import TaskLease, TaskRunRecord, TaskRunStatus
from runtime.platform.process._task_supervisor_store import TaskSupervisorStore
from runtime.platform.process.paths import app_paths
from runtime.safety.auth.scope import TenantScope
from runtime.sensing.gateway.assistant_control_router import create_assistant_control_router

DUTIES = "/api/assistant/duties"
DUTY = f"{DUTIES}/{PATROL_ID}"
RUN_NOW = f"{DUTY}/run-now"
PULSE = "/api/assistant/pulse"
TEMPLATE = {
    "id": PATROL_ID,
    "title": "目标与待办巡检",
    "instruction": PATROL_INSTRUCTION,
    "approval_policy": "auto_readonly",
    "schedule": "* * * * *",
}


@pytest.fixture(autouse=True)
def isolated(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))


@pytest.fixture
def client() -> TestClient:
    app = FastAPI()
    app.include_router(create_assistant_control_router())
    return TestClient(app)


def _install(scope: TenantScope | None = None) -> AssistantDutyStore:
    store = AssistantDutyStore(scope=scope)
    duty = store.upsert_duty(
        duty_id=PATROL_ID,
        title=TEMPLATE["title"],
        instruction=PATROL_INSTRUCTION,
        approval_policy="auto_readonly",
        schedule=TEMPLATE["schedule"],
    )
    sync_duty_to_cron(duty, scope=scope)
    return store


def _run(now: datetime) -> dict[str, Any]:
    unexpected = Mock(side_effect=AssertionError("unexpected external action"))
    outcome = run_due_cron_jobs(
        now=now,
        allow_cross_tenant=True,
        shell_runner=unexpected,
        prompt_runner=unexpected,
        deliver=unexpected,
    )
    unexpected.assert_not_called()
    return outcome


def _approval(task_id: str, owner: str | None = None, **metadata: Any) -> TaskRunRecord:
    return TaskRunRecord(
        task_id=task_id,
        owner_id=owner,
        status=TaskRunStatus.WAITING_APPROVAL,
        metadata=metadata,
        lease=TaskLease(holder_id="test", token=1, expires_at=datetime.now(UTC).timestamp() + 3600),
    )


def test_manual_run_is_read_only_and_refreshes_counts(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    push = Mock()
    monkeypatch.setattr("runtime.platform.assistant_push.dispatch_assistant_push", push)
    assert client.get(DUTIES).json()["supports_local_patrol"] is True
    assert client.post(DUTIES, json=TEMPLATE).status_code == 200
    store = AssistantDutyStore()
    draft = store.add_briefing_item(kind="email_draft", title="Review", summary="Private draft")
    alert = store.add_briefing_item(kind="watch_alert", title="Watch", summary="Inbox")
    store.add_briefing_item(kind="briefing", title="Digest", summary="Not actionable")
    write_memory(
        {
            "facts": [
                {"category": "goal", "content": "private launch target"},
                {"category": "goal", "content": "old target", "status": "archived"},
                {
                    "category": "goal",
                    "content": "expired target",
                    "valid_until": "2020-01-01T00:00:00Z",
                },
            ]
        }
    )
    ledger = TaskSupervisorStore(app_paths().task_runs_path)
    waiting = _approval("waiting")
    ledger.upsert(waiting)
    ledger.upsert(_approval("foreign", "other"))
    ledger.upsert(_approval("denied", capability_denied=True))
    ledger.upsert(_approval("expired", approval_hold={"expires_at": "2020-01-01T00:00:00Z"}))
    expired = _approval("lost")
    assert expired.lease is not None
    expired.lease.expires_at = 1
    ledger.upsert(expired)
    original = app_paths().task_runs_path.read_bytes()
    response = client.post(RUN_NOW)
    assert response.status_code == 200, response.text
    result = response.json()
    assert "private launch target" not in json.dumps(store.get_state())
    assert "Private draft" not in result["briefing"]["summary"]
    assert result["duty"]["last_status"] == "ok"
    assert result["duty"]["last_scheduled_for"] is None
    (card,) = [c for c in client.get(PULSE).json()["cards"] if c["duty_id"] == PATROL_ID]
    assert card["kind"] == "briefing" and card["can_resolve"]
    assert card["patrol"] == {
        "counts": {"pending": 3, "goals": 1},
        "scheduled_for": None,
        "catch_up": False,
    }
    resolved = client.post(
        f"/api/assistant/briefings/{card['source_item_id']}/resolve", json={"status": "dismissed"}
    )
    assert resolved.status_code == 200
    assert not any(c["duty_id"] == PATROL_ID for c in client.get(PULSE).json()["cards"])
    assert store.get_briefing_item(draft["id"]) == draft
    assert app_paths().task_runs_path.read_bytes() == original
    store.resolve_briefing_item(alert["id"], "dismissed")
    store.resolve_briefing_item(draft["id"], "dismissed")
    waiting.status = TaskRunStatus.COMPLETED
    ledger.upsert(waiting)
    write_config({"injection_enabled": False})
    assert client.post(RUN_NOW).json()["briefing"]["action_payload"]["counts"] == {
        "pending": 0,
        "goals": 0,
    }
    assert (
        len([it for it in store.get_state()["briefing_items"] if it["source_duty_id"] == PATROL_ID])
        == 1
    )
    push.assert_not_called()


def test_api_validates_template_disables_schedule_and_honors_pause(client: TestClient) -> None:
    for field, value in [
        ("instruction", "arbitrary command"),
        ("approval_policy", "ask_before_action"),
        ("id", "other"),
        ("schedule", "invalid"),
    ]:
        assert client.post(DUTIES, json={**TEMPLATE, field: value}).status_code == 400
    assert not _read_cron_jobs(app_paths().cron_jobs_path)
    assert client.post(DUTIES, json=TEMPLATE).status_code == 200
    assert client.patch(DUTY, json={"instruction": "write"}).status_code == 400
    assert client.patch(DUTY, json={"paused": True}).status_code == 200
    assert not _read_cron_jobs(app_paths().cron_jobs_path)
    assert client.post(RUN_NOW).status_code == 409
    assert client.patch(DUTY, json={"paused": False}).status_code == 200
    AssistantDutyStore().set_global_paused(True)
    assert _run(datetime.now(UTC))["fired"] == 0
    assert client.post(RUN_NOW).status_code == 409
    AssistantDutyStore().set_global_paused(False)
    assert client.post(RUN_NOW).status_code == 200
    assert client.delete(DUTY).status_code == 200
    assert not _read_cron_jobs(app_paths().cron_jobs_path)
    assert client.post(RUN_NOW).status_code == 404
    assert not AssistantDutyStore().get_state()["briefing_items"]


def test_cron_failure_does_not_leave_phantom_schedule(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Creation and the failed scheduler sync can occur within one clock tick.
    monkeypatch.setattr(
        "runtime.platform.assistant_duties._now_iso", lambda: "2026-12-10T10:30:11Z"
    )
    monkeypatch.setattr(
        "runtime.sensing.gateway.assistant_control_router.sync_duty_to_cron",
        Mock(side_effect=OSError("disk")),
    )
    assert client.post(DUTIES, json=TEMPLATE).status_code == 503
    assert not client.get(DUTIES).json()["duties"]


def test_cron_coalesces_backlog_and_preserves_ack_after_interruption() -> None:
    store = _install()
    path = app_paths().cron_jobs_path
    (job,) = _read_cron_jobs(path)
    assert not job.get("prompt")
    activated = datetime.fromisoformat(job["patrol_since"])
    now = activated + timedelta(days=7)
    # Simulate a crash before storing anything, even before the first ever run.
    _mutate_cron_jobs(path, lambda rows: rows[0].update(started_at=activated.isoformat()))
    assert recover_interrupted_cron_jobs(path, allow_cross_tenant=True)["interrupted"] == 1
    with ThreadPoolExecutor(max_workers=3) as workers:
        outcomes = list(workers.map(_run, [now] * 3))
    assert sum(o["fired"] for o in outcomes) == 1
    (card,) = build_assistant_pulse()["cards"]
    assert card["patrol"]["catch_up"] is True
    assert datetime.fromisoformat(card["patrol"]["scheduled_for"]) == now.replace(
        second=0, microsecond=0
    )
    store.resolve_briefing_item(card["source_item_id"], "dismissed")
    # A crash between duty commit and cron settlement must not resurrect it.
    _mutate_cron_jobs(path, lambda rows: rows[0].update(started_at=now.isoformat(), last_run=None))
    assert recover_interrupted_cron_jobs(path, allow_cross_tenant=True)["interrupted"] == 1
    assert _run(now)["results"][0]["status"] == "ok"
    assert _run(now)["fired"] == 0
    assert not build_assistant_pulse()["cards"]
    assert _run(now + timedelta(minutes=1))["fired"] == 1
    (fresh,) = build_assistant_pulse()["cards"]
    assert fresh["patrol"]["catch_up"] is False
    assert fresh["source_item_id"] != card["source_item_id"]
    assert len(store.get_state()["briefing_items"]) == 1


def test_scoped_pause_and_schedules_are_isolated() -> None:
    a = TenantScope("a", "same")
    b = TenantScope("b", "same")
    c = TenantScope("b", "other")
    first, second, third = [_install(scope) for scope in (a, b, c)]
    sync_duty_to_cron(duty_id=PATROL_ID, remove=True, scope=c)
    assert len(_read_cron_jobs(app_paths().cron_jobs_path)) == 2
    first.set_global_paused(True)
    AssistantDutyStore().set_global_paused(True)
    ledger = TaskSupervisorStore(app_paths().task_runs_path)
    ledger.upsert(_approval("correct", "same", tenant_id="b"))
    ledger.upsert(_approval("wrong-tenant", "same", tenant_id="a"))
    ledger.upsert(_approval("wrong-owner", "other", tenant_id="b"))
    ledger.upsert(_approval("unknown-tenant", "same"))
    now = datetime.now(UTC)
    assert _run(now)["fired"] == 1
    assert not first.get_state()["briefing_items"]
    assert not third.get_state()["briefing_items"]
    (item,) = second.get_state()["briefing_items"]
    assert item["action_payload"]["counts"]["pending"] == 1
    first.set_global_paused(False)
    assert _run(now)["fired"] == 1
    assert first.get_state()["briefing_items"]


def test_slots_use_local_wall_time_and_never_precede_activation() -> None:
    before = datetime(2026, 1, 2, 8, 59).astimezone()
    slot = before + timedelta(minutes=1)
    job = {"cron_expression": "0 9 * * *", "patrol_since": before.astimezone(UTC).isoformat()}
    assert latest_patrol_slot(job, before) is None
    assert latest_patrol_slot(job, slot) == (slot, False)
    assert latest_patrol_slot(job, slot + timedelta(hours=4)) == (slot, True)
    job["last_run"] = slot.isoformat()
    assert latest_patrol_slot(job, slot + timedelta(hours=4)) is None
    assert latest_patrol_slot(job, slot + timedelta(days=1)) == (slot + timedelta(days=1), False)


def test_backlog_keeps_approved_boundary_and_bounded_card_history() -> None:
    store = _install()
    for i in range(100):
        store.add_briefing_item(kind="email_draft", title=f"Draft {i}", summary="Review")
    drafts = store.get_state()["briefing_items"]
    ledger = app_paths().task_runs_path
    atomic_write_json(
        ledger, {"tasks": [_approval(str(i)).model_dump(mode="json") for i in range(123)]}
    )
    before = ledger.read_bytes()
    now = datetime.now(UTC)
    for offset in [0, 1, 2]:
        assert _run(now + timedelta(minutes=offset))["results"][0]["status"] == "ok"
    snapshots = store.get_state()["briefing_items"]
    assert len(snapshots) == 101
    assert snapshots[1:] == drafts
    assert ledger.read_bytes() == before
    cards = generate_pulse_snapshot()["cards"]
    assert [c["priority"] for c in cards[:6]] == ["high"] * 6
    assert cards[6]["patrol"]["counts"] == {"pending": 223, "goals": 0}


def test_local_goals_are_never_implicit_search_queries() -> None:
    store = _install()
    write_memory(
        {
            "user": {"topOfMind": {"summary": "private priority"}},
            "facts": [
                {"content": "private launch goal"},
                {"content": "wrong tenant goal", "tenant_id": "other"},
            ],
        }
    )
    search = Mock(return_value=[])
    result = run_pulse_web_research(search_fn=search)
    assert result["researched_topics"] == 0
    assert result["stats"]["active_goals"] == 1
    assert "wrong tenant goal" not in str(result)
    store.set_global_paused(True)
    run_pulse_web_research(topics=["explicit"], search_fn=search)
    search.assert_not_called()


def test_topic_schedule_sync_is_scoped_and_removes_last_unsubscribed_job() -> None:
    state = {"nightly_research_enabled": True, "topics": [{"label": "explicit"}]}
    scopes = (TenantScope("a", "same"), TenantScope("b", "same"))
    for owner in scopes:
        sync_pulse_schedule_to_cron(state, scope=owner)
    assert len(_read_cron_jobs(app_paths().cron_jobs_path)) == 2
    sync_pulse_schedule_to_cron({**state, "topics": []}, scope=scopes[1])
    (job,) = _read_cron_jobs(app_paths().cron_jobs_path)
    assert job["tenant_id"] == "a"


def test_second_service_cannot_recover_a_live_scheduler() -> None:
    _install()
    path = app_paths().cron_jobs_path
    started_at = datetime.now(UTC).isoformat()
    _mutate_cron_jobs(path, lambda jobs: jobs[0].update(started_at=started_at))
    with _cron_execution_lock(path) as acquired:
        assert acquired
        probe = subprocess.run(
            [
                sys.executable,
                "-c",
                (
                    "from runtime.execution.cron_executor import recover_interrupted_cron_jobs, run_due_cron_jobs\n"
                    "assert recover_interrupted_cron_jobs()['skipped'] == 'lock_held'\n"
                    "assert run_due_cron_jobs()['skipped'] == 'lock_held'\n"
                ),
            ],
            cwd=Path(__file__).resolve().parents[1],
            timeout=20,
            capture_output=True,
            text=True,
        )
        assert probe.returncode == 0, probe.stderr
        assert _read_cron_jobs(path)[0]["started_at"] == started_at
    assert recover_interrupted_cron_jobs()["interrupted"] == 1
    assert _run(datetime.now(UTC))["results"][0]["status"] == "ok"
