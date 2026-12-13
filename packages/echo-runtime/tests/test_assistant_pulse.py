"""Tests for Echo Pulse synthesis engine and /api/assistant/pulse endpoints."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from threading import Barrier

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution.cron_store import _read_cron_jobs
from runtime.memory.semantics import MemoryAuthor, fact_origin
from runtime.memory.users.user_store import write_config, write_memory
from runtime.platform.assistant_duties import AssistantDutyStore
from runtime.platform.assistant_pulse import (
    PULSE_CRON_JOB_NAME,
    PulseTopicStore,
    build_assistant_pulse,
    generate_pulse_snapshot,
    run_pulse_web_research,
    sync_pulse_schedule_to_cron,
)
from runtime.platform.assistant_push import AssistantPushStore
from runtime.platform.capabilities.tenant_context import use_capability_scope
from runtime.safety.auth.scope import TenantScope
from runtime.sensing.gateway.assistant_control_router import create_assistant_control_router


def _build_client() -> TestClient:
    app = FastAPI()
    app.include_router(create_assistant_control_router())
    return TestClient(app)


def test_get_assistant_pulse_aggregates_live_signals(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))

    duty_store = AssistantDutyStore()
    duty = duty_store.upsert_duty(
        title="晨间邮箱巡检",
        instruction="每天汇总重点邮件",
        schedule="0 9 * * *",
    )
    duty_store.mark_duty_run(duty["id"], summary="已识别 2 封客户急件")
    other_duty = duty_store.upsert_duty(
        title="Git 每日提交汇总",
        instruction="梳理昨天提交记录",
        schedule="0 10 * * 1-5",
    )
    duty_store.mark_duty_run(other_duty["id"], summary="昨日共有 4 次合并提交")

    draft_item = duty_store.add_briefing_item(
        kind="email_draft",
        title="回复客户报价草稿",
        summary="需要确认外发折扣",
        source_duty_id=duty["id"],
    )

    created_at = datetime.now(UTC).isoformat()
    write_memory(
        {
            "version": "1",
            "lastUpdated": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
            "user": {
                "workContext": {"summary": "", "updatedAt": ""},
                "personalContext": {"summary": "", "updatedAt": ""},
                "topOfMind": {"summary": "准备周五版本发布评审", "updatedAt": ""},
            },
            "history": {},
            "facts": [
                {
                    "id": "fact-goal-1",
                    "content": "完成 Echo Pulse 能力上线（目标）",
                    "category": "goal",
                    "confidence": 0.9,
                    "createdAt": created_at,
                    "source": "manual",
                },
                {
                    "id": "fact-pref-1",
                    "content": "喜欢深色主题",
                    "category": "preference",
                    "confidence": 0.8,
                    "createdAt": created_at,
                    "source": "manual",
                },
            ],
        }
    )

    AssistantPushStore().upsert_target(
        kind="ntfy",
        label="手机提醒",
        config={"topic": "echo-pulse-test"},
        enabled=True,
    )

    client = _build_client()
    resp = client.get("/api/assistant/pulse")
    assert resp.status_code == 200
    payload = resp.json()
    assert payload["schema"] == "echo.assistant_pulse.v1"
    assert payload["period"] in {"morning", "afternoon", "evening"}
    assert payload["stats"] == {
        "unread_briefings": 1,
        "enabled_duties": 2,
        "active_goals": 1,
        "connected_channels": 1,
    }

    cards = payload["cards"]
    assert any(
        c["source_item_id"] == draft_item["id"]
        and c["can_resolve"] is True
        and c["category"] == "attention"
        for c in cards
    )
    assert any(c["category"] == "goal" and "Echo Pulse" in c["summary"] for c in cards)
    assert any(c["category"] == "context" and "周五版本发布评审" in c["summary"] for c in cards)
    # duty already covered by unread briefing should not duplicate, while uncovered duty surfaces
    assert not any(c.get("kind") == "duty_digest" and c.get("duty_id") == duty["id"] for c in cards)
    assert any(
        c.get("kind") == "duty_digest" and c.get("duty_id") == other_duty["id"] for c in cards
    )


def test_generate_pulse_snapshot_idempotent_and_empty_safe(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    client = _build_client()

    # Empty store should still succeed cleanly with refreshed=True and 0 briefings created.
    empty_resp = client.post("/api/assistant/pulse/generate")
    assert empty_resp.status_code == 200
    empty_data = empty_resp.json()
    assert empty_data["refreshed"] is True
    assert empty_data["stats"]["unread_briefings"] == 0
    assert empty_data["cards"] == []

    # Populate a duty and generate pulse twice rapidly; duplicate digest is suppressed.
    duty_store = AssistantDutyStore()
    duty_store.upsert_duty(
        title="日程冲突检查",
        instruction="每日检查重点会议冲突",
        schedule="0 8 * * *",
    )
    first = client.post("/api/assistant/pulse/generate")
    assert first.status_code == 200
    first_data = first.json()
    assert first_data["refreshed"] is True
    assert first_data["stats"]["unread_briefings"] == 1
    assert any(
        c["can_resolve"] is True and "日程冲突检查" in c["summary"] for c in first_data["cards"]
    )

    second = client.post("/api/assistant/pulse/generate")
    assert second.status_code == 200
    assert second.json()["stats"]["unread_briefings"] == 1


def test_attention_survives_a_burst_of_routine_briefings(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    store = AssistantDutyStore()
    draft = store.add_briefing_item(kind="email_draft", title="Review", summary="Quote")
    alert = store.add_briefing_item(kind="watch_alert", title="Check", summary="Shipping")
    for i in range(7):
        store.add_briefing_item(kind="briefing", title=str(i), summary="Daily")
    pulse = _build_client().get("/api/assistant/pulse").json()
    assert pulse["stats"]["unread_briefings"] == 9
    cards = pulse["cards"]
    assert [card["source_item_id"] for card in cards[:2]] == [alert["id"], draft["id"]]
    assert [card["title"] for card in cards[2:]] == ["6", "5", "4", "3"]
    store.resolve_briefing_item(alert["id"], "dismissed")
    assert build_assistant_pulse()["cards"][0]["source_item_id"] == draft["id"]


def test_pulse_filters_memory_before_ranking_and_honors_injection_settings(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    now = datetime(2026, 6, 4, 11, tzinfo=UTC)
    earlier = (now - timedelta(days=1)).isoformat()
    hidden: list[dict[str, object]] = [
        {"status": "archived"},
        {"status": "superseded"},
        {"status": "draft"},
        {"status": "rejected"},
        {"valid_until": now.isoformat()},
        {"valid_until": "malformed"},
        {"valid_from": (now + timedelta(seconds=1)).isoformat()},
        {"superseded_by": "other"},
        {"scope": "project", "project": "restricted"},
        {"scope": "agent", "agent_id": "eve"},
        {"confidence": 0.2},
        {"owner": "other-user"},
    ]
    write_memory(
        {
            "lastUpdated": earlier,
            "facts": [
                *[{"content": f"goal {i}", **fields} for i, fields in enumerate(hidden)],
                {"content": "Goal: ship", "pinned": True},
                {"content": "goal: ship"},
                {"content": "Review terms", "category": "goal", "updatedAt": now.isoformat()},
                {"content": "I use a projector and git commit", "category": "preference"},
            ],
            "user": {
                "topOfMind": {
                    "summary": "goal 0；Goal: ship",
                    "updatedAt": earlier,
                    "origin": fact_origin(MemoryAuthor.DERIVED),
                }
            },
        }
    )
    pulse = generate_pulse_snapshot(now=now)
    assert pulse["stats"]["active_goals"] == 2
    goals = [c["summary"] for c in pulse["cards"] if c["category"] == "goal"]
    assert goals == ["Goal: ship", "Review terms"]
    assert "goal 0" not in str(pulse)
    assert "Goal: ship" not in str(AssistantDutyStore().get_state())
    write_config({"injection_enabled": False})
    assert "Goal: ship" not in str(build_assistant_pulse(now=now))
    assert generate_pulse_snapshot(now=now)["stats"]["active_goals"] == 0


def test_pulse_uses_trusted_current_actor_for_memory_and_duties(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    owner = TenantScope("alpha", "owner")
    member = TenantScope("alpha", "member")
    write_memory({"facts": [{"content": "legacy goal"}]})
    write_memory({"facts": [{"content": "private goal"}]}, scope=owner)
    write_memory({"user": {"topOfMind": {"summary": "Member priorities"}}}, scope=member)
    with use_capability_scope(member):
        pulse = generate_pulse_snapshot()
        assert "Member priorities" in str(pulse)
        assert pulse["stats"]["active_goals"] == 0
        assert "legacy goal" not in str(pulse)
        assert "private goal" not in str(pulse)
        assert "private goal" in str(build_assistant_pulse(scope=owner))
    assert not AssistantDutyStore(scope=owner).get_state()["briefing_items"]
    assert not AssistantDutyStore().get_state()["briefing_items"]


def test_refresh_races_and_recent_dismissal_do_not_duplicate_digest(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    store = AssistantDutyStore()
    store.upsert_duty(title="Check", instruction="Review")
    now = datetime(2026, 6, 4, 11, tzinfo=UTC)
    barrier = Barrier(4)

    def refresh() -> None:
        barrier.wait(timeout=10)
        generate_pulse_snapshot(now=now)

    with ThreadPoolExecutor(max_workers=4) as workers:
        futures = [workers.submit(refresh) for _ in range(4)]
        for future in futures:
            future.result(timeout=15)
    (digest,) = store.get_state()["briefing_items"]
    store.resolve_briefing_item(digest["id"], "dismissed")
    assert generate_pulse_snapshot(now=now)["stats"]["unread_briefings"] == 0
    later = generate_pulse_snapshot(now=now + timedelta(minutes=11))
    assert later["stats"]["unread_briefings"] == 1
    assert later["cards"][0]["source_item_id"] != digest["id"]


def test_pause_and_legacy_digest_never_resurface_private_memory(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    store = AssistantDutyStore()
    store.upsert_duty(title="Check", instruction="Review")
    previous = store.add_briefing_item(
        kind="briefing",
        title="晨间主动简报",
        summary="1 个目标待跟进：如「Old project」；当前关注：Old focus",
        action_payload={"source": "echo_pulse", "period": "morning"},
    )
    store.set_global_paused(True)
    write_config({"enabled": False})
    client = _build_client()
    for response in (
        client.get("/api/assistant/pulse"),
        client.post("/api/assistant/pulse/generate"),
    ):
        assert response.status_code == 200
        pulse = response.json()
        assert pulse["global_paused"] is True
        assert pulse["stats"]["unread_briefings"] == 1
        assert pulse["cards"][0]["source_item_id"] == previous["id"]
        assert "Old project" not in str(pulse)
        assert "Old focus" not in str(pulse)
    assert store.get_briefing_item(previous["id"]) == previous


def test_pulse_keeps_supported_context_and_excludes_secrets(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    write_memory(
        {
            "facts": [
                {"content": "发布清单"},
                {"content": "目标登录验证码 123456"},
            ],
            "user": {
                "topOfMind": {
                    "summary": "发布清单",
                    "origin": fact_origin(MemoryAuthor.DERIVED),
                }
            },
        }
    )
    pulse = generate_pulse_snapshot()
    assert any(c["summary"] == "发布清单" for c in pulse["cards"] if c["category"] == "context")
    assert pulse["stats"]["active_goals"] == 0
    assert "123456" not in str(pulse)
    assert "发布清单" not in str(AssistantDutyStore().get_state())
    write_config({"injection_enabled": False})
    assert "发布清单" not in str(build_assistant_pulse())


def test_one_actors_briefing_transaction_does_not_block_another(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    first = AssistantDutyStore(scope=TenantScope("same-org", "first"))
    second = AssistantDutyStore(scope=TenantScope("same-org", "second"))
    with ThreadPoolExecutor(max_workers=1) as pool, first.transaction():
        future = pool.submit(second.set_global_paused, True)
        assert future.result(timeout=5)["global_paused"] is True
    assert not first.is_globally_paused()


def test_pulse_topics_schedule_and_web_research_citations(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    client = _build_client()

    add_resp = client.post(
        "/api/assistant/pulse/topics",
        json={"label": "AI Agent 行业动态", "query": "AI Agent 2026 release"},
    )
    assert add_resp.status_code == 200
    topic_id = add_resp.json()["topic"]["id"]

    topics_resp = client.get("/api/assistant/pulse/topics")
    assert topics_resp.status_code == 200
    assert len(topics_resp.json()["topics"]) == 1

    sched_resp = client.post(
        "/api/assistant/pulse/schedule",
        json={"enabled": True, "schedule": "0 7 * * *"},
    )
    assert sched_resp.status_code == 200
    assert sched_resp.json()["state"]["nightly_research_enabled"] is True

    jobs_file = tmp_path / "cron_jobs.json"
    synced = sync_pulse_schedule_to_cron(PulseTopicStore().get_state(), jobs_path=jobs_file)
    assert synced["action"] == "synced"
    jobs = _read_cron_jobs(jobs_file)
    assert any(j["name"] == PULSE_CRON_JOB_NAME for j in jobs)

    def _fake_search(query: str, max_results: int) -> list[dict[str, str]]:
        assert "AI Agent" in query
        return [
            {
                "title": "Echo Agent Benchmark 2026",
                "url": "https://example.com/echo-2026",
                "snippet": "Proactive briefing & multi-agent workflows lead productivity.",
            }
        ][:max_results]

    res = run_pulse_web_research(search_fn=_fake_search)
    assert res["researched_topics"] == 1
    assert res["created_cards"] == 1
    cited_cards = [c for c in res["cards"] if c.get("citations")]
    assert len(cited_cards) == 1
    assert "联网研报" in cited_cards[0]["title"]
    assert cited_cards[0]["citations"][0]["url"] == "https://example.com/echo-2026"

    # Repeating identical results within 10 minutes deduplicates instead of spamming cards.
    monkeypatch.setattr(
        "runtime.platform.assistant_pulse._default_web_search",
        _fake_search,
    )
    repeat_res = client.post("/api/assistant/pulse/research", json={})
    assert repeat_res.status_code == 200
    assert repeat_res.json()["created_cards"] == 0
    assert repeat_res.json()["deduped_cards"] == 1

    # Fresh citations for the same topic create a new card cleanly.
    def _fresh_search(query: str, max_results: int) -> list[dict[str, str]]:
        return [
            {
                "title": "Echo Agent Benchmark Follow-up",
                "url": "https://example.com/echo-2026-v2",
                "snippet": "Fresh update with new benchmark numbers.",
            }
        ][:max_results]

    monkeypatch.setattr(
        "runtime.platform.assistant_pulse._default_web_search",
        _fresh_search,
    )
    api_res = client.post("/api/assistant/pulse/research", json={})
    assert api_res.status_code == 200
    assert api_res.json()["created_cards"] == 1
    assert api_res.json()["deduped_cards"] == 0

    del_resp = client.delete(f"/api/assistant/pulse/topics/{topic_id}")
    assert del_resp.status_code == 200
    assert del_resp.json()["ok"] is True

    sched_off = client.post("/api/assistant/pulse/schedule", json={"enabled": False})
    assert sched_off.status_code == 200
    removed = sync_pulse_schedule_to_cron(PulseTopicStore().get_state(), jobs_path=jobs_file)
    assert removed["action"] == "removed"
    assert _read_cron_jobs(jobs_file) == []


def test_nightly_pulse_cron_job_creates_cited_cards_in_process(tmp_path: Path, monkeypatch) -> None:
    """The synced nightly job must write Pulse cards, push briefing, and never spawn an agent."""
    from runtime.execution.cron_executor import run_due_cron_jobs

    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    store = PulseTopicStore()
    store.add_topic(label="AI Agent", query="AI Agent release")
    state = store.set_nightly_schedule(enabled=True, schedule="* * * * *")
    jobs_file = tmp_path / "cron_jobs.json"
    assert sync_pulse_schedule_to_cron(state, jobs_path=jobs_file)["action"] == "synced"

    searched: list[str] = []
    pushes: list[tuple[str, str, str]] = []

    def _fake_search(query: str, max_results: int) -> list[dict[str, str]]:
        searched.append(query)
        return [{"title": "Agent news", "url": "https://example.com/a", "snippet": "update"}]

    def _fake_push(event_kind: str, title: str, body: str, **kwargs):
        pushes.append((event_kind, title, body))
        return {"ok": True, "sent": 1, "results": []}

    monkeypatch.setattr("runtime.platform.assistant_pulse._default_web_search", _fake_search)
    monkeypatch.setattr("runtime.platform.assistant_push.dispatch_assistant_push", _fake_push)

    def _no_agent(prompt: str, job: dict) -> tuple[str, str]:
        raise AssertionError("pulse research must not spawn an agent turn")

    result = run_due_cron_jobs(
        cron_path=jobs_file,
        now=datetime(2026, 7, 28, 7, 0).astimezone(),
        prompt_runner=_no_agent,
        shell_runner=_no_agent,
    )

    assert result["results"] == [{"name": PULSE_CRON_JOB_NAME, "status": "ok"}]
    assert searched == ["AI Agent release"]
    assert len(pushes) == 1
    assert pushes[0][0] == "briefing"
    assert "1 条联网研报" in pushes[0][1]
    assert "联网研报 · AI Agent" in pushes[0][2]
    items = AssistantDutyStore().get_state()["briefing_items"]
    assert len(items) == 1
    assert items[0]["action_payload"]["source"] == "echo_pulse_research"
    assert items[0]["action_payload"]["citations"][0]["url"] == "https://example.com/a"
    assert "created 1 cited cards" in _read_cron_jobs(jobs_file)[0]["last_output"]
