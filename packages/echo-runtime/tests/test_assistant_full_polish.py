"""End-to-end tests for Echo Personal Assistant P0+P1 polish modules."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution.cron_executor import run_due_cron_jobs
from runtime.execution.suckers.browser_skills import _browser_type
from runtime.execution.suckers.teach_task import TaughtSkillStore, compile_demonstration
from runtime.memory.users.user_store import add_fact
from runtime.platform.assistant_duties import (
    AssistantDutyStore,
    render_job_description_prompt,
)
from runtime.platform.credentials.vault_autofill import (
    redact_vault_output,
    resolve_vault_text,
    run_vault_aware_type,
)
from runtime.platform.credentials.vault_store import CredentialVaultStore
from runtime.platform.mailbox_triage import triage_into_briefings, triage_messages
from runtime.sensing.gateway.assistant_control_router import (
    create_assistant_control_router,
)


def test_duties_job_description_global_pause_and_cron_freeze(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    store = AssistantDutyStore()
    store.update_job_description("每天 9 点汇总未读重要邮件与 PR 状态；外发必须经我批准。")
    duty = store.upsert_duty(
        title="每日早报",
        instruction="扫描收件箱并生成草稿",
        schedule="0 9 * * *",
        approval_policy="draft_for_approval",
    )
    assert duty["title"] == "每日早报"

    prompt_text = render_job_description_prompt()
    assert "<assistant-job-description>" in prompt_text
    assert "每天 9 点汇总" in prompt_text
    assert "每日早报" in prompt_text

    # Global pause freezes cron execution and removes standing prompt injection.
    paused = store.set_global_paused(True)
    assert paused["global_paused"] is True
    assert render_job_description_prompt() == ""
    cron_res = run_due_cron_jobs(cron_path=tmp_path / "cron_jobs.json")
    assert cron_res["skipped"] == "assistant_paused"
    assert cron_res["fired"] == 0

    store.set_global_paused(False)
    assert render_job_description_prompt() != ""


def test_vault_zero_plaintext_autofill_domain_guard_and_browser_type(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    vault = CredentialVaultStore()
    entry = vault.upsert_entry(
        label="Corp Portal",
        secret="S3cr3t!Pass#2026",
        entry_id="corp-portal",
        domain="portal.example.com",
        username="alice@example.com",
    )
    assert entry["secret_preview"] == "••••••"

    # Domain mismatch blocked safely before returning plaintext.
    blocked = run_vault_aware_type(
        "{{vault:corp-portal.password}}",
        target_url="https://evil.attacker.example/login",
        execute_fn=lambda _val: {"ok": True},
        store=vault,
    )
    assert blocked["blocked"] is True
    assert "vault_domain_mismatch" in blocked["error"]
    assert "S3cr3t!Pass#2026" not in str(blocked)

    # Matching domain injects real secret to execute_fn and scrubs return echo.
    seen: list[str] = []
    ok_res = run_vault_aware_type(
        "{{vault:corp-portal.password}}",
        target_url="https://app.portal.example.com/signin",
        execute_fn=lambda val: seen.append(val) or {"ok": True, "typed": val},
        store=vault,
    )
    assert seen == ["S3cr3t!Pass#2026"]
    assert ok_res["vault_redacted"] is True
    assert ok_res["typed"] == "••••••"
    assert "S3cr3t!Pass#2026" not in str(ok_res)

    resolved_user, _sec, _handles = resolve_vault_text(
        "{{vault:corp-portal.username}}",
        target_url="https://portal.example.com",
        store=vault,
    )
    assert resolved_user == "alice@example.com"
    assert redact_vault_output({"nested": ["S3cr3t!Pass#2026"]}, ["S3cr3t!Pass#2026"]) == {
        "nested": ["••••••"]
    }

    # Verify _browser_type wires directly into run_vault_aware_type via fake Playwright page.
    class _FakePage:
        url = "https://portal.example.com/login"

        def __init__(self) -> None:
            self.filled: list[tuple[str, str]] = []

        def goto(self, *_a: Any, **_kw: Any) -> None:
            return None

        def locator(self, _selector: str) -> Any:
            return object()

        def fill(self, selector: str, value: str, timeout: int = 1000) -> None:  # noqa: ARG002
            self.filled.append((selector, value))

        def type(self, selector: str, value: str, timeout: int = 1000) -> None:  # noqa: ARG002
            self.filled.append((selector, value))

    fake_page = _FakePage()
    res = _browser_type(
        selector="input[name='password']",
        text="{{vault:corp-portal.password}}",
        page=fake_page,
    )
    assert res.get("error") is None
    assert res["filled"] == "input[name='password']"
    assert res["vault_redacted"] is True
    assert "S3cr3t!Pass#2026" not in str(res)
    assert fake_page.filled[-1] == ("input[name='password']", "S3cr3t!Pass#2026")


def test_teach_a_task_compiler_redacts_secrets_and_quarantines(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    compiled = compile_demonstration(
        title="Expense Portal Submit",
        steps=[
            {"action": "navigate", "url": "https://expense.example.com/new"},
            {
                "action": "type",
                "selector": "#email",
                "param_name": "employee_email",
                "value": "a@b.com",
            },
            {
                "action": "type",
                "selector": "#password",
                "label": "Password",
                "value": "raw-secret-never-store",
            },
            {"action": "type", "selector": "#api", "secret_handle": "vault://corp-portal"},
            {"action": "click", "selector": "button[type='submit']"},
        ],
    )
    assert compiled["status"] == "quarantined"
    assert "raw-secret-never-store" not in compiled["skill_md"]
    assert "raw-secret-never-store" not in str(compiled["steps"])
    assert "employee_email" in compiled["parameters"]
    assert "{{vault:corp-portal}}" in compiled["vault_handles"]

    store = TaughtSkillStore()
    saved = store.save_compiled(compiled)
    assert saved["status"] == "quarantined"
    approved = store.approve_skill(saved["id"])
    assert approved is not None and approved["status"] == "approved"
    assert store.delete_skill(saved["id"]) is True


def test_mailbox_inbound_triage_creates_drafts_without_sending(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    messages = [
        {
            "id": "m1",
            "message_id": "<urgent-1@example.com>",
            "account_id": "acc1",
            "sender": "Alice <alice@client.com>",
            "reply_to": "alice@client.com",
            "subject": "URGENT: 发票核对与明日截止确认",
            "body": "麻烦今天回复确认发票金额，明日截止。",
        },
        {
            "id": "m2",
            "message_id": "<noreply@newsletter.example>",
            "sender": "no-reply@newsletter.example",
            "subject": "Weekly digest",
            "body": "Click to unsubscribe",
        },
    ]
    triaged = triage_messages(messages, job_description="重点关注发票审批与客户回复")
    assert triaged[0]["priority"] == "urgent"
    assert triaged[0]["needs_reply"] is True
    assert triaged[1]["priority"] == "ignore"

    store = AssistantDutyStore()
    created = triage_into_briefings(messages, duty_store=store, job_description="财务合规")
    assert len(created) == 1
    assert created[0]["kind"] == "email_draft"
    assert created[0]["status"] == "unread"
    assert created[0]["action_payload"]["to"] == "alice@client.com"
    # Second run dedupes cleanly by message_id fingerprint.
    assert triage_into_briefings(messages, duty_store=store) == []


def test_assistant_control_router_endpoints_end_to_end(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    add_fact("我偏好看简洁的中文汇报", category="preference")

    app = FastAPI()
    app.include_router(create_assistant_control_router(require_auth=False))
    client = TestClient(app)

    r_jd = client.put(
        "/api/assistant/job-description", json={"job_description": "优先处理邮件早报"}
    )
    assert r_jd.status_code == 200
    assert r_jd.json()["job_description"] == "优先处理邮件早报"

    r_pause = client.post("/api/assistant/pause", json={"paused": True})
    assert r_pause.status_code == 200 and r_pause.json()["global_paused"] is True

    r_duty = client.post(
        "/api/assistant/duties",
        json={
            "title": "PR 监控",
            "instruction": "检查未合入 PR 并写摘要",
            "approval_policy": "auto_readonly",
        },
    )
    assert r_duty.status_code == 200
    duty_id = r_duty.json()["duty"]["id"]
    assert (
        client.patch(f"/api/assistant/duties/{duty_id}", json={"paused": True}).json()["duty"][
            "paused"
        ]
        is True
    )

    r_triage = client.post(
        "/api/assistant/mailbox/triage",
        json={
            "messages": [
                {
                    "message_id": "<req-1@example.com>",
                    "sender": "boss@corp.com",
                    "reply_to": "boss@corp.com",
                    "subject": "请确认本周计划",
                    "body": "请问能否今天发送？",
                }
            ]
        },
    )
    assert r_triage.status_code == 200 and r_triage.json()["triaged_count"] == 1
    item_id = r_triage.json()["created"][0]["id"]
    assert (
        client.post(
            f"/api/assistant/briefings/{item_id}/resolve", json={"status": "approved"}
        ).json()["item"]["status"]
        == "approved"
    )

    r_preset = client.post(
        "/api/assistant/privacy/sentinel-preset", json={"preset": "strict_sentinel"}
    )
    assert r_preset.status_code == 200 and r_preset.json()["preset"] == "strict_sentinel"

    r_priv = client.get("/api/assistant/privacy").json()
    assert r_priv["sentinel"]["preset"] == "strict_sentinel"
    assert len(r_priv["facts"]) == 1
    fact_id = r_priv["facts"][0]["id"]
    assert client.delete(f"/api/assistant/privacy/memories/{fact_id}").status_code == 200
    assert client.get("/api/assistant/privacy").json()["facts"] == []

    r_compile = client.post(
        "/api/assistant/teach/compile",
        json={
            "title": "Daily Check",
            "steps": [
                {"action": "navigate", "url": "https://example.com"},
                {"action": "click", "selector": "#go"},
            ],
        },
    )
    assert r_compile.status_code == 200
    skill_id = r_compile.json()["skill"]["id"]
    assert (
        client.post(f"/api/assistant/teach/skills/{skill_id}/approve").json()["skill"]["status"]
        == "approved"
    )
    assert client.delete(f"/api/assistant/teach/skills/{skill_id}").status_code == 200
    assert client.delete(f"/api/assistant/duties/{duty_id}").status_code == 200
