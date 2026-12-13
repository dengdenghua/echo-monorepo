from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.memory.journal import InMemoryJournal
from runtime.memory.journal._journal_models import TokenUsageEvent
from runtime.platform.models import CostEntry
from runtime.safety.auth.scope import TenantScope
from runtime.sensing.gateway._realtime_react_stream_apply import (
    _record_external_engine_usage,
)
from runtime.sensing.gateway.account_usage_router import (
    _build_trend_buckets,
    _UsageRow,
    create_account_usage_router,
)


def test_trend_includes_the_first_partial_hour_or_day_of_each_rolling_window() -> None:
    now = datetime(2026, 12, 12, 14, 35).astimezone()
    for period, count, step in (
        ("5h", 5, timedelta(hours=1)),
        ("7d", 7, timedelta(days=1)),
        ("30d", 30, timedelta(days=1)),
    ):
        start = now.astimezone(UTC) - count * step
        rows = [
            _UsageRow(str(i), "token_usage", 0.01, 10, 2, ts)
            for i, ts in enumerate((start, start + step, now - timedelta(seconds=1)))
        ]
        trend = _build_trend_buckets(rows, period=period, now_local=now)
        assert len(trend) == count
        assert [trend[i]["requests"] for i in (0, 1, -1)] == [1, 1, 1]
        assert sum(bucket["total_tokens"] for bucket in trend) == 36


def _client_with_usage_events() -> TestClient:
    journal = InMemoryJournal()
    chat_task_id = str(uuid4())
    tool_task_id = str(uuid4())
    journal.write_token_usage(
        chat_task_id,
        iteration=1,
        input_tokens=100,
        output_tokens=40,
        cost_usd=0.0123,
        model="kimi-k2.5",
    )
    journal.write_budget(
        "budget_commit",
        tool_task_id,
        cost=CostEntry(tokens_in=25, tokens_out=15, usd=0.004),
        reason="tool_run",
        actor="arms/general",
    )

    app = FastAPI()
    app.include_router(create_account_usage_router(journal=journal))
    return TestClient(app)


def test_account_usage_is_backed_by_journal_without_stub_tag() -> None:
    client = _client_with_usage_events()

    response = client.get("/api/account/usage")

    assert response.status_code == 200
    body = response.json()
    assert "_stub" not in body
    assert body["success"] is True
    usage = body["data"]
    assert usage["user_id"] == "local"
    assert usage["requests_used"] == 2
    assert usage["tokens_used"] == 180
    assert usage["cost_incurred"] == "0.0163"


def test_engine_summary_distinguishes_unreadable_and_empty_journals(monkeypatch) -> None:
    journal = InMemoryJournal()
    app = FastAPI()
    app.include_router(create_account_usage_router(journal=journal))
    client = TestClient(app)
    url = "/api/account/usage/engine-summary?engine=codebuddy"
    assert client.get(url).json()["data"]["last_5h"]["requests"] == 0

    def unreadable(*args, **kwargs):
        raise OSError("journal unavailable")

    monkeypatch.setattr(journal, "read_by_type", unreadable)
    assert client.get(url).status_code == 503


def test_account_usage_summary_groups_real_events() -> None:
    client = _client_with_usage_events()

    response = client.get("/api/account/usage/summary")

    assert response.status_code == 200
    body = response.json()
    assert "_stub" not in body
    summary = body["data"]
    assert summary["total_requests"] == 2
    assert summary["total_tokens"] == 180
    assert summary["total_cost"] == "0.0163"
    assert summary["by_event_type"] == {
        "completion": 1,
        "agent_run": 1,
    }
    assert summary["by_model"]["kimi-k2.5"] == {
        "count": 1,
        "cost": "0.0123",
    }
    assert summary["most_used_model"] == "kimi-k2.5"


def test_account_usage_events_returns_real_rows_and_pagination() -> None:
    client = _client_with_usage_events()

    response = client.get("/api/account/usage/events?limit=1")

    assert response.status_code == 200
    body = response.json()
    assert "_stub" not in body
    payload = body["data"]
    assert len(payload["data"]) == 1
    assert payload["pagination"] == {
        "total": 2,
        "page": 1,
        "page_size": 1,
        "total_pages": 2,
    }
    event = payload["data"][0]
    assert event["event_type"] in {"completion", "agent_run"}
    assert event["user_id"] == "local"
    assert int(event["tokens_input"]) >= 0
    assert int(event["tokens_output"]) >= 0


def test_engine_usage_summary_separates_engines_and_today_vs_thread() -> None:
    journal = InMemoryJournal()
    now = datetime.now(UTC)
    old_ts = now - timedelta(days=2)

    # Yesterday's turn in thread-a (counted in thread total, NOT today)
    journal.write(
        TokenUsageEvent(
            task_id=uuid4(),
            session_id="thread-a",
            iteration=1,
            input_tokens=300,
            output_tokens=100,
            cost_usd=0.0,
            model="antigravity/gemini-4-neon",
            ts=old_ts,
        )
    )
    # Today's turn in thread-a (matched via conversation_id)
    journal.write(
        TokenUsageEvent(
            task_id=uuid4(),
            conversation_id="thread-a",
            iteration=1,
            input_tokens=500,
            output_tokens=200,
            cost_usd=0.0,
            model="antigravity/gemini-4-neon",
            ts=now,
        )
    )
    # Today's turn (2h ago, clamped to local midnight so 00:00-02:00 runs stay in today)
    local_midnight = (
        now.astimezone().replace(hour=0, minute=0, second=0, microsecond=0).astimezone(UTC)
    )
    journal.write(
        TokenUsageEvent(
            task_id=uuid4(),
            session_id="thread-b",
            iteration=1,
            input_tokens=150,
            output_tokens=50,
            cost_usd=0.0,
            model="antigravity/gemini-4-carbon",
            ts=max(now - timedelta(hours=2), local_midnight),
        )
    )
    # 9 days ago turn (outside today, 5h, and 7d; only in thread-old)
    journal.write(
        TokenUsageEvent(
            task_id=uuid4(),
            session_id="thread-old",
            iteration=1,
            input_tokens=700,
            output_tokens=300,
            cost_usd=0.0,
            model="antigravity/gemini-4-neon",
            ts=now - timedelta(days=9),
        )
    )
    # Other engines today (must NOT pollute antigravity summary)
    journal.write_token_usage(
        str(uuid4()),
        iteration=1,
        input_tokens=900,
        output_tokens=100,
        cost_usd=0.025,
        model="opencode/gpt-5",
        session_id="thread-a",
    )
    journal.write_token_usage(
        str(uuid4()),
        iteration=1,
        input_tokens=400,
        output_tokens=100,
        cost_usd=0.01,
        model="kimi-k2.5",
        session_id="thread-a",
    )

    app = FastAPI()
    app.include_router(create_account_usage_router(journal=journal))
    client = TestClient(app)

    agy_res = client.get("/api/account/usage/engine-summary?engine=antigravity&thread_id=thread-a")
    assert agy_res.status_code == 200
    agy = agy_res.json()["data"]
    assert agy["engine"] == "antigravity"
    assert agy["today"] == {
        "input_tokens": 650,
        "output_tokens": 250,
        "total_tokens": 900,
        "requests": 2,
        "cost_usd": "0",
    }
    assert agy["last_5h"] == {
        "input_tokens": 650,
        "output_tokens": 250,
        "total_tokens": 900,
        "requests": 2,
        "cost_usd": "0",
    }
    assert agy["last_7d"] == {
        "input_tokens": 950,
        "output_tokens": 350,
        "total_tokens": 1300,
        "requests": 3,
        "cost_usd": "0",
    }
    assert agy["thread"] == {
        "input_tokens": 800,
        "output_tokens": 300,
        "total_tokens": 1100,
        "requests": 2,
        "cost_usd": "0",
    }

    opencode_res = client.get(
        "/api/account/usage/engine-summary?engine=opencode&thread_id=thread-a"
    )
    assert opencode_res.status_code == 200
    oc = opencode_res.json()["data"]
    assert oc["today"]["total_tokens"] == 1000
    assert oc["today"]["cost_usd"] == "0.025"
    assert oc["thread"]["total_tokens"] == 1000

    echo_res = client.get("/api/account/usage/engine-summary?engine=echo&thread_id=thread-a")
    assert echo_res.status_code == 200
    assert echo_res.json()["data"]["today"]["total_tokens"] == 500

    bad_res = client.get("/api/account/usage/engine-summary?engine=unknown")
    assert bad_res.status_code == 400


def test_record_external_engine_usage_persists_supported_cli_receipts() -> None:
    journal = InMemoryJournal()
    runtime = SimpleNamespace(_stack=SimpleNamespace(journal=journal))
    scope = TenantScope(tenant_id="tenant-a", actor_id="user-a")
    turn = SimpleNamespace(
        task_id="task-1",
        id="turn-1",
        thread_id="thread-xyz",
        params=SimpleNamespace(tenant_id=scope.tenant_id, owner_actor_id=scope.actor_id),
    )

    _record_external_engine_usage(
        runtime,  # type: ignore[arg-type]
        turn,  # type: ignore[arg-type]
        {
            "engine": "antigravity",
            "model": "gemini-4-neon",
            "tokens": {"input": 120, "output": 45},
        },
    )
    _record_external_engine_usage(
        runtime,  # type: ignore[arg-type]
        turn,  # type: ignore[arg-type]
        {
            "engine": "codebuddy",
            "model": "codebuddy/glm-5.3",
            "tokens": {"input_tokens": 80, "output_tokens": 20},
        },
    )
    _record_external_engine_usage(
        runtime,  # type: ignore[arg-type]
        turn,  # type: ignore[arg-type]
        {
            "engine": "opencode",
            "model": "zai/glm-5",
            "cost": 0.015,
            "tokens": {"input": 200, "output": 50},
        },
    )
    # Ignored cases: native echo and zero-token receipt
    _record_external_engine_usage(
        runtime,  # type: ignore[arg-type]
        turn,  # type: ignore[arg-type]
        {"engine": "echo", "model": "kimi-k2.5", "tokens": {"input": 99, "output": 1}},
    )
    _record_external_engine_usage(
        runtime,  # type: ignore[arg-type]
        turn,  # type: ignore[arg-type]
        {"engine": "antigravity", "model": "gemini-4-neon", "tokens": {"input": 0, "output": 0}},
    )

    events = list(journal.read_by_type("token_usage", scope=scope))
    other = TenantScope(tenant_id="tenant-a", actor_id="user-b")
    assert not list(journal.read_by_type("token_usage", scope=other))
    assert [
        (e.model, e.input_tokens, e.output_tokens, e.cost_usd, e.session_id) for e in events
    ] == [
        ("antigravity/gemini-4-neon", 120, 45, 0.0, "thread-xyz"),
        ("codebuddy/glm-5.3", 80, 20, 0.0, "thread-xyz"),
        ("opencode/zai/glm-5", 200, 50, 0.015, "thread-xyz"),
    ]


def test_account_usage_analytics_breaks_down_cache_thinking_engines_and_trends() -> None:
    journal = InMemoryJournal()
    scope = TenantScope(tenant_id="tenant-a", actor_id="user-a")
    now = datetime.now(UTC)
    native_task_id = str(uuid4())
    codex_task_id = str(uuid4())
    journal.write(
        TokenUsageEvent(
            task_id=native_task_id,
            session_id="thread-1",
            conversation_id="thread-1",
            iteration=1,
            input_tokens=15_000,
            output_tokens=2_000,
            cached_tokens=9_000,
            thinking_tokens=600,
            cost_usd=0.06,
            model="deepseek-chat",
            ts=now - timedelta(hours=1),
            tenant_id=scope.tenant_id,
            owner_actor_id=scope.actor_id,
        )
    )
    journal.write(
        TokenUsageEvent(
            task_id=codex_task_id,
            session_id="thread-2",
            conversation_id="thread-2",
            iteration=1,
            input_tokens=6_000,
            output_tokens=1_000,
            cached_tokens=3_000,
            thinking_tokens=400,
            cost_usd=0.01,
            model="codex/gpt-5",
            ts=now - timedelta(days=2),
            tenant_id=scope.tenant_id,
            owner_actor_id=scope.actor_id,
        )
    )

    app = FastAPI()
    app.include_router(create_account_usage_router(journal=journal))
    client = TestClient(app)

    res_7d = client.get(
        "/api/account/usage/analytics?period=7d",
        headers={"X-Echo-Tenant-Id": "tenant-a", "X-Echo-Actor-Id": "user-a"},
    )
    assert res_7d.status_code == 200
    body_7d = res_7d.json()["data"]
    assert body_7d["period"] == "7d"
    assert body_7d["totals"]["input_tokens"] == 21_000
    assert body_7d["totals"]["cached_tokens"] == 12_000
    assert body_7d["totals"]["uncached_input_tokens"] == 9_000
    assert body_7d["totals"]["thinking_tokens"] == 1_000
    assert body_7d["totals"]["output_tokens"] == 3_000
    assert body_7d["totals"]["total_tokens"] == 24_000
    assert body_7d["totals"]["cache_hit_rate"] == round(12_000 / 21_000, 4)
    assert body_7d["totals"]["estimated_cache_savings_usd"] > 0
    assert len(body_7d["trend"]) == 7
    assert [e["engine"] for e in body_7d["by_engine"]] == ["echo", "codex"]
    assert [m["model"] for m in body_7d["by_model"]] == ["deepseek-chat", "codex/gpt-5"]
    assert len(body_7d["by_task"]) == 2
    assert any(item["code"] == "cache_efficient" for item in body_7d["insights"])

    res_5h = client.get(
        "/api/account/usage/analytics?period=5h",
        headers={"X-Echo-Tenant-Id": "tenant-a", "X-Echo-Actor-Id": "user-a"},
    )
    assert res_5h.status_code == 200
    body_5h = res_5h.json()["data"]
    assert body_5h["period"] == "5h"
    assert len(body_5h["trend"]) == 5
    assert body_5h["totals"]["total_tokens"] == 17_000


def test_record_external_engine_usage_preserves_codex_cached_and_thinking_tokens() -> None:
    journal = InMemoryJournal()
    runtime = SimpleNamespace(_stack=SimpleNamespace(journal=journal))
    scope = TenantScope(tenant_id="tenant-c", actor_id="user-c")
    turn = SimpleNamespace(
        task_id="task-codex",
        id="turn-codex",
        thread_id="thread-codex",
        params=SimpleNamespace(tenant_id=scope.tenant_id, owner_actor_id=scope.actor_id),
    )

    _record_external_engine_usage(
        runtime,  # type: ignore[arg-type]
        turn,  # type: ignore[arg-type]
        {
            "engine": "codex",
            "model": "gpt-5.4",
            "cost": 0.02,
            "tokens": {
                "input_tokens": 500,
                "output_tokens": 120,
                "cached_input_tokens": 300,
                "reasoning_tokens": 50,
            },
        },
    )

    events = list(journal.read_by_type("token_usage", scope=scope))
    assert len(events) == 1
    ev = events[0]
    assert ev.model == "codex/gpt-5.4"
    assert ev.cached_tokens == 300
    assert ev.thinking_tokens == 50
