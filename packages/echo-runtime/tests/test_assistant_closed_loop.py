"""Tests for closed-loop assistant execution: email send, duty cron sync, skill materialization & replay."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution.cron_store import _read_cron_jobs
from runtime.execution.suckers.teach_replay import replay_taught_skill
from runtime.execution.suckers.teach_task import TaughtSkillStore, compile_demonstration
from runtime.platform.assistant_actions import (
    approve_and_execute_briefing,
    run_duty_now,
    sync_duty_to_cron,
)
from runtime.platform.assistant_duties import AssistantDutyStore
from runtime.sensing.gateway.assistant_control_router import create_assistant_control_router


class _FakeMailbox:
    def __init__(self, owner: str) -> None:
        self.owner = owner
        self.sent_calls: list[tuple[dict[str, Any], str]] = []

    def send(self, draft: dict[str, Any], request_id: str) -> dict[str, Any]:
        self.sent_calls.append((dict(draft), request_id))
        return {"ok": True, "request_id": request_id, "to": draft["to"]}


def test_approve_email_draft_sends_idempotently_with_override(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    duty_store = AssistantDutyStore()
    fake = _FakeMailbox("local")

    item = duty_store.add_briefing_item(
        kind="email_draft",
        title="回复客户报价",
        summary="紧急",
        action_payload={
            "account_id": "acc_1",
            "to": "alice@client.com",
            "subject": "Re: Quote",
            "body": "原草稿正文",
            "reply_message_id": "<msg-1>",
        },
    )

    first = approve_and_execute_briefing(
        item["id"],
        "approved",
        duty_store=duty_store,
        draft_override={"body": "修改后确认发送正文"},
        mailbox_factory=lambda _owner: fake,
    )
    assert first["already_sent"] is False
    assert first["item"]["status"] == "approved"
    assert first["item"]["execution_result"]["sent"] is True
    assert len(fake.sent_calls) == 1
    assert fake.sent_calls[0][0]["body"] == "修改后确认发送正文"
    assert fake.sent_calls[0][1] == f"briefing-{item['id']}"

    # Second approval must remain idempotent without calling SMTP again.
    second = approve_and_execute_briefing(
        item["id"],
        "approved",
        duty_store=duty_store,
        mailbox_factory=lambda _owner: fake,
    )
    assert second["already_sent"] is True
    assert len(fake.sent_calls) == 1

    # Draft without bound account_id degrades gracefully instead of failing.
    no_acc = duty_store.add_briefing_item(
        kind="email_draft",
        title="无账户草稿",
        summary="wait",
        action_payload={"account_id": "", "to": "x@y.com", "subject": "hi", "body": "b"},
    )
    skipped = approve_and_execute_briefing(
        no_acc["id"],
        "approved",
        duty_store=duty_store,
        mailbox_factory=lambda _owner: fake,
    )
    assert skipped["item"]["execution_result"]["skipped"] == "no_mailbox_account"


def test_sync_duty_to_cron_and_run_duty_now(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    duty_store = AssistantDutyStore()
    jobs_file = tmp_path / "cron_jobs.json"

    duty = duty_store.upsert_duty(
        title="每日站会纪要",
        instruction="整理昨日 Git 提交并生成早报草稿",
        schedule="0 9 * * 1-5",
        approval_policy="draft_for_approval",
    )
    synced = sync_duty_to_cron(duty, jobs_path=jobs_file)
    assert synced["action"] == "synced"
    jobs = _read_cron_jobs(jobs_file)
    assert len(jobs) == 1
    assert jobs[0]["name"] == f"assistant_duty:{duty['id']}"
    assert "每日站会纪要" in jobs[0]["prompt"]

    # Pausing a duty removes it from cron_jobs.json cleanly.
    paused = duty_store.patch_duty(duty["id"], paused=True)
    assert paused is not None
    removed = sync_duty_to_cron(paused, jobs_path=jobs_file)
    assert removed["action"] == "removed"
    assert _read_cron_jobs(jobs_file) == []

    # Immediate run appends briefing and updates last_run_at.
    run_res = run_duty_now(duty["id"], duty_store=duty_store)
    assert run_res["briefing"]["source_duty_id"] == duty["id"]
    assert run_res["duty"]["last_run_at"]


def test_approve_materializes_skill_and_replay_enforces_quarantine(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    store = TaughtSkillStore()
    compiled = compile_demonstration(
        title="Expense Claim",
        steps=[
            {"action": "navigate", "url": "https://erp.example.com/{{dept}}"},
            {"action": "type", "selector": "#note", "param_name": "memo", "value": "lunch"},
            {"action": "type", "selector": "#password", "secret_handle": "vault://erp.password"},
        ],
        parameters=["dept", "memo"],
    )
    saved = store.save_compiled(compiled)

    # Quarantined skill refuses replay.
    with pytest.raises(PermissionError, match="approved"):
        replay_taught_skill(saved, params={"dept": "eng", "memo": "team lunch"})

    approved = store.approve_skill(saved["id"])
    assert approved is not None
    mat_path = Path(approved["materialized_path"])
    assert mat_path.is_file()
    content = mat_path.read_text(encoding="utf-8")
    assert "status: approved" in content
    assert "status: quarantined" not in content

    # Missing parameter rejected when dry_run=False.
    with pytest.raises(ValueError, match="memo"):
        replay_taught_skill(approved, params={"dept": "eng"}, dry_run=False)

    seen: list[tuple[str, dict[str, Any]]] = []

    def _fake_browser(action: str, step: dict[str, Any]) -> dict[str, Any]:
        seen.append((action, step))
        return {"ok": True}

    out = replay_taught_skill(
        approved,
        params={"dept": "eng", "memo": "team lunch"},
        dry_run=False,
        browser_call_fn=_fake_browser,
    )
    assert out["ok"] is True
    assert out["steps_executed"] == 3
    assert seen[0][1]["url"] == "https://erp.example.com/eng"
    assert seen[1][1]["value"] == "team lunch"
    # Vault placeholder remains intact for browser_type's domain-scoped resolver & trace stays masked.
    assert seen[2][1]["value"] == "{{vault:erp.password}}"
    assert out["trace"][2]["value_preview"] == "••••••"

    assert store.delete_skill(saved["id"]) is True
    assert not mat_path.exists()


def test_control_router_closed_loop_endpoints(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    app = FastAPI()
    app.include_router(create_assistant_control_router(require_auth=False))
    client = TestClient(app)

    d = client.post(
        "/api/assistant/duties",
        json={
            "title": "PR 巡检",
            "instruction": "每天上午总结待合并 PR",
            "schedule": "30 9 * * *",
        },
    )
    assert d.status_code == 200
    duty_id = d.json()["duty"]["id"]

    rn = client.post(f"/api/assistant/duties/{duty_id}/run-now")
    assert rn.status_code == 200
    briefing_id = rn.json()["briefing"]["id"]

    res_brf = client.post(
        f"/api/assistant/briefings/{briefing_id}/resolve",
        json={"status": "approved"},
    )
    assert res_brf.status_code == 200
    assert res_brf.json()["item"]["status"] == "approved"

    # Import relay -> stop -> quarantined 403 -> approve -> dry_run 200.
    imp = client.post(
        "/api/assistant/teach/recorder/import-relay",
        json={
            "activities": [
                {"kind": "pointerdown", "url": "https://portal.example.com", "target": {"id": "go"}}
            ],
            "active_tab": {"url": "https://portal.example.com", "title": "Relay Portal"},
        },
    )
    assert imp.status_code == 200
    assert len(imp.json()["steps"]) >= 2

    stopped = client.post("/api/assistant/teach/recorder/stop", json={"title": "Relay Skill"})
    assert stopped.status_code == 200
    skill_id = stopped.json()["skill"]["id"]

    blocked = client.post(f"/api/assistant/teach/skills/{skill_id}/replay", json={"dry_run": True})
    assert blocked.status_code == 403

    assert client.post(f"/api/assistant/teach/skills/{skill_id}/approve").status_code == 200
    replayed = client.post(
        f"/api/assistant/teach/skills/{skill_id}/replay", json={"dry_run": True}
    )
    assert replayed.status_code == 200
    assert replayed.json()["ok"] is True
    assert json.loads(replayed.text)["dry_run"] is True
