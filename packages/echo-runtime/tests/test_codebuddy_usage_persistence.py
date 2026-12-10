import json
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

from runtime.execution.codebuddy_usage_recovery import recover, recover_on_upgrade
from runtime.memory.journal import InMemoryJournal
from runtime.memory.journal._journal_models import TokenUsageEvent
from runtime.memory.journal.codebuddy_usage import CodeBuddyUsageStore
from runtime.safety.auth.scope import TenantScope
from runtime.sensing.gateway._realtime_react_stream_apply import _record_external_engine_usage
from runtime.sensing.gateway.account_usage_router import _aggregate_engine_buckets
from runtime.sensing.gateway.streaming_journal import StreamingJournal


def test_live_replay_concurrent_writes_scope_and_restart(tmp_path):
    owner = TenantScope("tenant", "member")
    journal = StreamingJournal(InMemoryJournal())
    journal.codebuddy_usage = CodeBuddyUsageStore(tmp_path)
    runtime = SimpleNamespace(_stack=SimpleNamespace(journal=journal))
    turn = SimpleNamespace(
        id="turn-1",
        thread_id="a",
        started_at=datetime.now(UTC),
        params=SimpleNamespace(tenant_id="tenant", owner_actor_id="member"),
    )
    receipt = {
        "engine": "codebuddy",
        "model": "model",
        "tokens": {"input": 80, "output": 20},
        "request_id": "official-1",
    }
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(lambda _: _record_external_engine_usage(runtime, turn, receipt), range(8)))
    assert len(journal.read_by_type("token_usage")) == 1

    def summary(journal, scope):
        return _aggregate_engine_buckets(journal, engine="codebuddy", thread_id="a", scope=scope)

    assert summary(journal, owner)["thread"]["total_tokens"] == 100

    fresh = StreamingJournal(InMemoryJournal())
    fresh.codebuddy_usage = CodeBuddyUsageStore(tmp_path)
    for days, hours, thread, req in [(0, 6, "b", "older"), (8, 0, "a", "oldest")]:
        when = datetime.now(UTC) - timedelta(days=days, hours=hours)
        fresh.codebuddy_usage.record(
            TokenUsageEvent(
                ts=when,
                session_id=thread,
                model="codebuddy/model",
                input_tokens=10,
                tenant_id="tenant",
                owner_actor_id="member",
            ),
            turn_id=req,
            request_id=req,
            started=when,
        )
    buckets = summary(fresh, owner)
    assert [buckets[k]["total_tokens"] for k in ("thread", "last_5h", "last_7d")] == [110, 100, 110]
    for other in (TenantScope("tenant", "other"), TenantScope("other", "member")):
        assert summary(fresh, other)["last_7d"]["requests"] == 0


def test_recovery_reconciles_cli_and_old_journal_without_rebilling(tmp_path, monkeypatch):
    data = tmp_path / "data"
    (data / "threads").mkdir(parents=True)
    start = datetime.now(UTC) - timedelta(minutes=1)

    def evt(kind, offset=0, **payload):
        return json.dumps(
            dict(
                event=kind,
                eventId=str(uuid4()),
                threadId="a",
                turnId="turn",
                ts=(start + timedelta(seconds=offset)).isoformat(),
                payload=payload,
            )
        )

    meta = {"tenant_id": "t", "owner_actor_id": "o"}
    import_text = "check stock"
    task = str(uuid4())
    events = [
        evt(
            "turn_started",
            params={
                "threadId": "a",
                "input": [{"type": "text", "text": import_text, "metadata": meta}],
                "model": "codebuddy/model",
            },
            taskId=task,
        ),
        evt(
            "turn_updated",
            execution={
                "engine": "codebuddy",
                "driver": "codebuddy_cli",
                "reason": "explicit_engine",
                "phase": "primary",
                "invocation": 1,
            },
        ),
        evt(
            "item_completed",
            4,
            item={"id": "itm_reply", "type": "agentMessage", "text": "Done", "status": "completed"},
        ),
        evt("turn_completed", 5, status="completed"),
    ]
    (data / "threads/a.jsonl").write_text("\n".join(events) + "\n", encoding="utf-8")
    projects = tmp_path / "projects"
    project = projects / "test-echo-codebuddy-acp-local"
    project.mkdir(parents=True)
    dest = data / "workspaces/a/output/final"

    def row(role, offset, content, provider, **extra):
        return dict(
            type="message",
            role=role,
            sessionId="session",
            timestamp=int((start + timedelta(seconds=offset)).timestamp() * 1000),
            content=content,
            providerData={"conversationRequestId": "req", **provider},
            **extra,
        )

    user = row(
        "user",
        1,
        [{"type": "input_text", "text": f"{import_text}\n\n[本轮文件产物输出目录：{dest}]"}],
        {"startsNewUserRequest": True},
    )
    assistant = row(
        "assistant",
        4,
        [{"type": "output_text", "text": "Done"}],
        {"messageId": "official"},
        message={"usage": {"input_tokens": 11, "output_tokens": 3}},
    )
    file = project / "session.jsonl"

    def save(rows):
        file.write_text("\n".join(json.dumps(r) for r in rows), encoding="utf-8")

    save([user, {**assistant, "content": [{"type": "output_text", "text": "different reply"}]}])
    assert recover(data, projects)["inserted"] == 0
    save([user, assistant, assistant])
    assert recover(data, projects)["inserted_tokens"] == 14
    assert recover(data, projects)["existing"] == 1
    store = CodeBuddyUsageStore(data)
    assert store.merge([], TenantScope("t", "o"))[0].charged_credits is None
    assistant["providerData"]["rawUsage"] = {"credit": 0, "original_credit": 5}
    save([user, assistant, assistant])
    assert recover(data, projects)["inserted_tokens"] == 0
    [recovered] = store.merge([], TenantScope("t", "o"))
    assert recovered.charged_credits == 0
    old = TokenUsageEvent(
        ts=start + timedelta(seconds=4),
        task_id=task,
        session_id="a",
        tenant_id="t",
        owner_actor_id="o",
        model="codebuddy/model",
        input_tokens=11,
        output_tokens=3,
    )
    assert len(store.merge([old], TenantScope("t", "o"))) == 1
    monkeypatch.setenv("CODEBUDDY_CONFIG_DIR", str(projects.parent))
    recover_on_upgrade(data)
    assert store.recovered_legacy_receipts()
    # Even if the source file disappears, another startup keeps all measured usage.
    file.unlink()
    recover_on_upgrade(data)
    assert len(store.merge([], TenantScope("t", "o"))) == 1
