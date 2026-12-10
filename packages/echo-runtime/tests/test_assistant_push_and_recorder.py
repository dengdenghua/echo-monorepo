"""Tests for multi-channel proactive push, signed remote actions, and live teach recorder."""

from __future__ import annotations

import hashlib
import hmac
import json
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution.suckers.teach_recorder import TeachRecorderStore
from runtime.execution.suckers.teach_task import TaughtSkillStore
from runtime.platform.assistant_duties import AssistantDutyStore
from runtime.platform.assistant_push import (
    AssistantPushStore,
    dispatch_assistant_push,
    execute_remote_action_token,
    mint_remote_action_token,
)
from runtime.sensing.gateway.assistant_control_router import create_assistant_control_router


class _FakeHttpResponse:
    def __init__(self, status_code: int = 200) -> None:
        self.status_code = status_code


class _FakeHttpClient:
    def __init__(self, status_code: int = 200) -> None:
        self.status_code = status_code
        self.calls: list[tuple[str, dict[str, Any]]] = []

    def post(self, url: str, **kwargs: Any) -> _FakeHttpResponse:
        self.calls.append((url, kwargs))
        return _FakeHttpResponse(self.status_code)


def test_push_store_redacts_secrets_and_dispatches_channels(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    push_store = AssistantPushStore()

    ntfy = push_store.upsert_target(
        kind="ntfy",
        label="iPhone ntfy",
        config={"url": "https://ntfy.sh", "topic": "echo-alice", "auth_token": "sec_12345"},
    )
    assert ntfy["config"]["auth_token"] == "••••••"
    assert ntfy["config"]["topic"] == "echo-alice"

    bark = push_store.upsert_target(
        kind="bark",
        label="iPhone Bark",
        config={"device_key": "bark_secret_key"},
    )
    assert bark["config"]["device_key"] == "••••••"

    hook = push_store.upsert_target(
        kind="webhook",
        label="Custom Hook",
        config={"url": "https://hooks.example.com/echo", "secret": "whsec_999"},
        quiet_hours={"start_hour": 23, "end_hour": 7},
    )
    assert hook["config"]["secret"] == "••••••"

    # Quiet hours skip webhook at 02:00 for normal briefing.
    client = _FakeHttpClient(200)
    quiet_res = dispatch_assistant_push(
        "briefing",
        "晨间邮件",
        "共有 2 封未读",
        item_id="brf_1",
        public_base_url="https://echo.example.com",
        store=push_store,
        http_client=client,
        now_hour=2,
    )
    assert quiet_res["sent"] == 2
    assert len(client.calls) == 2

    ntfy_url, ntfy_kw = client.calls[0]
    assert ntfy_url == "https://ntfy.sh/echo-alice"
    assert "/api/assistant/remote-action/" in ntfy_kw["headers"]["Actions"]

    # Outside quiet hours, webhook dispatches with HMAC signature.
    client.calls.clear()
    active_res = dispatch_assistant_push(
        "email_draft",
        "紧急邮件",
        "请批复草稿",
        item_id="brf_2",
        public_base_url="https://echo.example.com",
        store=push_store,
        http_client=client,
        now_hour=10,
    )
    assert active_res["sent"] == 3
    wh_url, wh_kw = client.calls[2]
    assert wh_url == "https://hooks.example.com/echo"
    sig_header = wh_kw["headers"]["X-Echo-Signature"]
    raw_body = json.dumps(wh_kw["json"], separators=(",", ":"), sort_keys=True).encode("utf-8")
    expected_sig = "sha256=" + hmac.new(b"whsec_999", raw_body, hashlib.sha256).hexdigest()
    assert sig_header == expected_sig

    # Global pause blocks proactive pushes except pause_change / test.
    AssistantDutyStore().set_global_paused(True)
    client.calls.clear()
    paused_res = dispatch_assistant_push(
        "briefing",
        "静默",
        "不应推送",
        store=push_store,
        http_client=client,
        now_hour=10,
    )
    assert paused_res["skipped"] == "assistant_paused"
    assert client.calls == []


def test_remote_action_token_verifies_consumes_and_blocks_replay(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    duty_store = AssistantDutyStore()
    push_store = AssistantPushStore()

    briefing = duty_store.add_briefing_item(
        kind="email_draft",
        title="回复供应商报价",
        summary="等待确认",
    )
    token = mint_remote_action_token(
        "approve_briefing",
        item_id=briefing["id"],
        store=push_store,
    )

    with pytest.raises(ValueError, match="signature"):
        execute_remote_action_token(token + "tamper", duty_store=duty_store, store=push_store)

    res = execute_remote_action_token(token, duty_store=duty_store, store=push_store)
    assert res["ok"] is True
    assert res["item"]["status"] == "approved"

    with pytest.raises(ValueError, match="already used"):
        execute_remote_action_token(token, duty_store=duty_store, store=push_store)


def test_teach_recorder_coalesces_typing_scrubs_passwords_and_compiles(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    recorder = TeachRecorderStore()

    started = recorder.start_session(
        title="报销单提交",
        start_url="https://erp.example.com/expense",
    )
    assert started["status"] == "recording"
    assert len(started["steps"]) == 1

    # Consecutive typing in the same input coalesces into a single step.
    recorder.append_step({"action": "type", "selector": "#amount", "value": "12"})
    after_coalesce = recorder.append_step(
        {"action": "type", "selector": "#amount", "value": "1250"}
    )
    assert len(after_coalesce["steps"]) == 2
    assert after_coalesce["steps"][1]["value"] == "1250"

    # Password field is automatically scrubbed and bound to vault handle.
    after_pwd = recorder.append_step(
        {"action": "type", "selector": "#password", "value": "PlainTextSecret!"}
    )
    assert after_pwd["steps"][2]["is_secret"] is True
    assert after_pwd["steps"][2]["value"] == ""
    assert after_pwd["steps"][2]["secret_handle"] == "vault://site.password"

    # Import relay human activity converts pointerdown -> click.
    after_relay = recorder.import_relay_activity(
        [
            {
                "kind": "pointerdown",
                "url": "https://erp.example.com/expense",
                "target": {"id": "submit"},
            }
        ],
    )
    assert after_relay["steps"][3]["action"] == "click"
    assert after_relay["steps"][3]["selector"] == "#submit"

    # Parameterize amount step and compile into quarantined skill.
    recorder.update_step(1, {"parameterize": True, "param_name": "expense_amount"})
    out = recorder.stop_and_compile(description="ERP expense submission")
    assert out["session"]["status"] == "idle"
    skill = out["skill"]
    assert skill["status"] == "quarantined"
    assert "expense_amount" in skill["parameters"]
    assert "{{vault:site.password}}" in skill["vault_handles"]
    assert "PlainTextSecret!" not in json.dumps(skill)
    assert len(TaughtSkillStore().list_skills()) == 1


def test_control_router_push_remote_action_and_recorder_endpoints(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    app = FastAPI()
    app.include_router(create_assistant_control_router(require_auth=False))
    client = TestClient(app)

    t = client.post(
        "/api/assistant/push/targets",
        json={
            "kind": "webhook",
            "label": "Ops Hook",
            "config": {"url": "https://hooks.example.com/ops", "secret": "mysec"},
        },
    )
    assert t.status_code == 200
    assert t.json()["target"]["config"]["secret"] == "••••••"

    listed = client.get("/api/assistant/push/targets")
    assert listed.status_code == 200
    assert len(listed.json()["targets"]) == 1

    dry = client.post("/api/assistant/push/test", json={"dry_run": True})
    assert dry.status_code == 200
    assert dry.json()["sent"] == 1
    assert dry.json()["results"][0]["status"] == "dry_run_ok"

    # Remote quick-action pauses assistant via single-use signed token.
    pause_tok = mint_remote_action_token("pause_assistant")
    ra = client.post(f"/api/assistant/remote-action/{pause_tok}")
    assert ra.status_code == 200
    assert ra.json()["global_paused"] is True

    replay = client.post(f"/api/assistant/remote-action/{pause_tok}")
    assert replay.status_code == 400

    # Recorder start -> step -> patch -> stop HTTP lifecycle.
    s1 = client.post(
        "/api/assistant/teach/recorder/start",
        json={"title": "Portal Login", "start_url": "https://portal.example.com"},
    )
    assert s1.status_code == 200
    assert s1.json()["status"] == "recording"

    s2 = client.post(
        "/api/assistant/teach/recorder/step",
        json={"action": "click", "selector": "#login-btn"},
    )
    assert s2.status_code == 200
    assert len(s2.json()["steps"]) == 2

    s3 = client.post("/api/assistant/teach/recorder/stop", json={"title": "Portal Login"})
    assert s3.status_code == 200
    assert s3.json()["skill"]["status"] == "quarantined"
