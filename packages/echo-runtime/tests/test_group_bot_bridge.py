"""Tests for PaChat-style External Bot Bridge store, SSRF checks, router, and dispatch."""

from __future__ import annotations

import json
import sqlite3
from types import SimpleNamespace

import httpx
import pytest

fastapi = pytest.importorskip("fastapi")
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import runtime.sensing.gateway.bot_bridge_dispatch as bot_bridge_dispatch  # noqa: E402
from runtime.memory.cowork.bot_bridge_store import (  # noqa: E402
    BotBridgeStore,
    validate_webhook_url,
)
from runtime.memory.cowork.collaboration_store import CollaborationStore  # noqa: E402
from runtime.memory.cowork.group import ContextGrant, GroupState, Member, MemberEvent  # noqa: E402
from runtime.memory.cowork.group_store import GroupStore  # noqa: E402
from runtime.memory.cowork.turn_plan import plan_turn  # noqa: E402
from runtime.protocol import Turn, TurnParams  # noqa: E402
from runtime.sensing.gateway.bot_bridge_dispatch import (  # noqa: E402
    call_webhook_bot_member,
    resolve_bot_bridge_mentions,
    sign_webhook_payload,
)
from runtime.sensing.gateway.group_bot_bridge_router import (  # noqa: E402
    create_group_bot_bridge_router,
)


def test_bot_bridge_store_lifecycle(tmp_path) -> None:
    store = BotBridgeStore(tmp_path / "bot_bridges.db")
    bridge, pair_token = store.create_bridge(
        "thread-alpha",
        tenant_id="local",
        name="Grok Bot",
        created_by="alice",
        grant_scope="from_join",
    )
    assert bridge["status"] == "pending"
    assert bridge["member_id"].startswith("bot_")
    assert pair_token.startswith("echo_pair_")

    listed = store.list_for_thread("thread-alpha", tenant_id="local")
    assert [item["id"] for item in listed] == [bridge["id"]]

    paired, bot_token, webhook_secret = store.pair_bridge(
        pair_token,
        webhook_url="https://bot.example/echo-webhook",
    )
    assert paired["status"] == "active"
    assert paired["has_webhook"] is True
    assert paired["webhook_host"] == "bot.example"
    assert bot_token.startswith("echo_bot_")
    assert len(webhook_secret) > 10

    with pytest.raises(ValueError):
        store.pair_bridge(pair_token)

    authed = store.authenticate_bot(bot_token)
    assert authed is not None
    assert authed["id"] == bridge["id"]

    mention_id = store.record_mention(
        bridge["id"],
        thread_id="thread-alpha",
        member_id=bridge["member_id"],
        sender_name="alice",
        text="@Grok Bot review this",
        authorized_history=[],
    )
    pending = store.list_pending_mentions(bridge["id"])
    assert [m["id"] for m in pending] == [mention_id]
    store.mark_mentions_delivered([mention_id])
    assert store.list_pending_mentions(bridge["id"]) == []

    revoked = store.revoke_bridge(bridge["id"], thread_id="thread-alpha", tenant_id="local")
    assert revoked is not None
    assert revoked["status"] == "revoked"
    assert store.authenticate_bot(bot_token) is None


@pytest.mark.parametrize(
    "bad_url",
    [
        "http://evil.example/hook",
        "https://169.254.169.254/latest/meta-data",
        "https://0.0.0.0/hook",
        "ftp://bot.example/hook",
        "https://bot.example/bad\nurl",
    ],
)
def test_validate_webhook_url_blocks_ssrf_vectors(bad_url: str) -> None:
    with pytest.raises(ValueError):
        validate_webhook_url(bad_url)


@pytest.mark.parametrize(
    ("raw_url", "expected"),
    [
        (None, ""),
        ("", ""),
        ("https://bot.example/echo-webhook", "https://bot.example/echo-webhook"),
    ],
)
def test_validate_webhook_url_accepts_safe_targets(
    raw_url: str | None, expected: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("ECHO_BOT_BRIDGE_ALLOW_LOCALHOST", raising=False)
    assert validate_webhook_url(raw_url) == expected


@pytest.mark.parametrize(
    "local_url",
    [
        "http://127.0.0.1:9001/hook",
        "http://localhost:8080/hook",
    ],
)
def test_validate_webhook_url_requires_localhost_opt_in(
    local_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("ECHO_BOT_BRIDGE_ALLOW_LOCALHOST", raising=False)
    with pytest.raises(ValueError):
        validate_webhook_url(local_url)

    monkeypatch.setenv("ECHO_BOT_BRIDGE_ALLOW_LOCALHOST", "1")
    assert validate_webhook_url(local_url) == local_url


def test_bot_bridge_router_pair_context_grant_and_reply(tmp_path) -> None:
    group_store = GroupStore(base_dir=tmp_path / "group")
    collab_store = CollaborationStore(base_dir=tmp_path / "collab")
    bridge_store = BotBridgeStore(tmp_path / "bot_bridges.db")

    collab_store.upsert_room(
        "thread-bridge",
        {"id": "thread-bridge", "name": "Bridge Room"},
    )
    collab_store.append_message(
        "thread-bridge",
        room_id="thread-bridge",
        text="PREJOIN_SECRET_1",
        participant_id="alice",
        display_name="Alice",
    )
    collab_store.append_message(
        "thread-bridge",
        room_id="thread-bridge",
        text="PREJOIN_SECRET_2",
        participant_id="alice",
        display_name="Alice",
    )

    app = FastAPI()
    app.include_router(
        create_group_bot_bridge_router(
            store=group_store,
            collaboration_store=collab_store,
            bridge_store=bridge_store,
            require_auth=False,
        )
    )
    client = TestClient(app)

    doc = client.get("/api/bot-bridge/install.md")
    assert doc.status_code == 200
    assert "/api/bot-bridge/pair" in doc.text

    created = client.post(
        "/api/cowork/thread-bridge/bot-bridges",
        json={"name": "Grok Bot", "grant_scope": "from_join"},
    )
    assert created.status_code == 200, created.text
    payload = created.json()
    bridge_id = payload["bridge"]["id"]
    pair_token = payload["pair_token"]
    assert "Grok Bot" in payload["prompt_snippet"]

    listed = client.get("/api/cowork/thread-bridge/bot-bridges")
    assert listed.status_code == 200
    assert len(listed.json()["bridges"]) == 1

    paired = client.post("/api/bot-bridge/pair", json={"code": pair_token})
    assert paired.status_code == 200, paired.text
    paired_data = paired.json()
    bot_token = paired_data["bot_token"]
    member_id = paired_data["member_id"]

    member = group_store.state("thread-bridge").member(member_id)
    assert member is not None
    assert member.grant.scope == "from_join"
    assert member.joined_at_message == 2

    collab_store.append_message(
        "thread-bridge",
        room_id="thread-bridge",
        text="POSTJOIN_VISIBLE @Grok Bot check this",
        participant_id="alice",
        display_name="Alice",
    )

    pulled = client.get(
        "/api/bot-bridge/messages",
        headers={"Authorization": f"Bearer {bot_token}"},
    )
    assert pulled.status_code == 200, pulled.text
    texts = [msg["text"] for msg in pulled.json()["messages"]]
    assert texts == ["POSTJOIN_VISIBLE @Grok Bot check this"]

    replied = client.post(
        "/api/bot-bridge/reply",
        headers={"Authorization": f"Bearer {bot_token}"},
        json={"text": "Grok inspected the post-join item."},
    )
    assert replied.status_code == 200, replied.text
    reply_msg = replied.json()["message"]
    assert reply_msg["metadata"]["sender_kind"] == "agent"
    assert reply_msg["metadata"]["sender_driver"] == "ai"

    revoked = client.delete(f"/api/cowork/thread-bridge/bot-bridges/{bridge_id}")
    assert revoked.status_code == 200
    assert revoked.json()["bridge"]["status"] == "revoked"
    assert group_store.state("thread-bridge").member(member_id) is None

    blocked = client.get(
        "/api/bot-bridge/messages",
        headers={"Authorization": f"Bearer {bot_token}"},
    )
    assert blocked.status_code == 401


@pytest.mark.parametrize("mode", ["chat", "cluster", "swarm"])
def test_bot_member_requires_explicit_mention_in_turn_plan(mode: str) -> None:
    bot_id = "bot_grok1234"
    state = GroupState(
        mode=mode,
        roster=[
            Member(bot_id, "agent", "participant", 0, ContextGrant()),
            Member("local", "agent", "participant", 0, ContextGrant()),
        ],
    )
    assert bot_id not in plan_turn(state, "hello team").responders
    assert bot_id not in plan_turn(state, "@all please weigh in").responders
    assert plan_turn(state, f"@agent:{bot_id} check this").responders == [bot_id]


@pytest.mark.asyncio
async def test_resolve_mentions_and_webhook_signature_dispatch(tmp_path, monkeypatch) -> None:
    bridge_store = BotBridgeStore(tmp_path / "bot_bridges.db")
    group_store = GroupStore(base_dir=tmp_path / "group")

    _pull_br, pull_code = bridge_store.create_bridge(
        "room-disp", tenant_id="local", name="Claude", created_by="alice"
    )
    pull_paired, _tok1, _sec1 = bridge_store.pair_bridge(pull_code)
    pull_id = pull_paired["member_id"]

    _wh_br, wh_code = bridge_store.create_bridge(
        "room-disp",
        tenant_id="local",
        name="Grok Bot",
        created_by="alice",
        webhook_url="https://bot.example/echo",
    )
    wh_paired, _tok2, wh_secret = bridge_store.pair_bridge(wh_code)
    wh_id = wh_paired["member_id"]

    for mid in (pull_id, wh_id):
        group_store.ensure_member(
            "room-disp",
            MemberEvent(
                action="invite",
                actor="alice",
                target_id=mid,
                target_kind="agent",
                role="participant",
                grant=ContextGrant(scope="from_join"),
                at_message=0,
            ),
        )

    addressed = resolve_bot_bridge_mentions(
        "@Grok Bot verify", ["local", wh_id, pull_id], store=bridge_store
    )
    assert f"@agent:{wh_id}" in addressed

    runtime = SimpleNamespace(_cowork_group_store=group_store)
    turn = Turn(threadId="room-disp", params=TurnParams(threadId="room-disp"))
    auth = {"scope": "from_join", "from_msg": None, "to_msg": None, "joined_at_message": 0}

    pull_res = await call_webhook_bot_member(
        runtime,
        turn,
        pull_id,
        "@Claude please review",
        authorization=auth,
        store=bridge_store,
    )
    assert pull_res["success"] is True
    assert len(bridge_store.list_pending_mentions(pull_paired["id"])) == 1

    captured: dict[str, object] = {}

    def fake_safe_request(method, url, *, headers=None, data=None, **kwargs):
        captured["method"] = method
        captured["url"] = url
        captured["content"] = data
        captured["headers"] = headers
        captured["kwargs"] = kwargs
        return httpx.Response(200, json={"reply": "webhook-reply-ok"})

    monkeypatch.delenv("ECHO_BOT_BRIDGE_ALLOW_LOCALHOST", raising=False)
    monkeypatch.setattr(bot_bridge_dispatch, "safe_httpx_request", fake_safe_request)
    wh_res = await call_webhook_bot_member(
        runtime,
        turn,
        wh_id,
        "@Grok Bot please respond",
        history=[{"role": "user", "content": "POST_JOIN"}],
        authorization=auth,
        store=bridge_store,
    )
    assert wh_res == {"success": True, "output": "webhook-reply-ok"}
    assert captured["method"] == "POST"
    assert captured["url"] == "https://bot.example/echo"
    assert captured["kwargs"]["allow_private"] is False
    assert captured["kwargs"]["follow_redirects"] is False
    assert captured["kwargs"]["read_cap_bytes"] == 65536
    raw_content = captured["content"]
    assert isinstance(raw_content, bytes)
    headers = captured["headers"]
    assert isinstance(headers, dict)
    assert headers["X-Echo-Event"] == "mention"
    assert headers["X-Echo-Signature"] == sign_webhook_payload(wh_secret, raw_content)
    parsed_body = json.loads(raw_content.decode("utf-8"))
    assert parsed_body["authorized_history"] == [{"role": "user", "content": "POST_JOIN"}]
    assert bridge_store.list_pending_mentions(wh_paired["id"]) == []


def test_bot_bridge_bounded_history_pair_race_and_rate_limit(tmp_path) -> None:
    db_path = tmp_path / "bot_bridges_sec.db"
    store = BotBridgeStore(db_path)
    bridge, pair_code = store.create_bridge(
        "room-sec", tenant_id="local", name="SecBot", created_by="alice"
    )
    paired, _tok, _sec = store.pair_bridge(pair_code)

    store.record_mention(
        paired["id"],
        thread_id="room-sec",
        member_id=paired["member_id"],
        sender_name="alice",
        text="@SecBot check huge history",
        authorized_history=[{"role": "user", "content": "A" * 40000}],
    )
    with sqlite3.connect(db_path) as conn:
        raw_hist = conn.execute(
            "SELECT authorized_history_json FROM bot_bridge_mentions WHERE bridge_id = ?",
            (paired["id"],),
        ).fetchone()[0]
    assert len(raw_hist.encode("utf-8")) <= 32000
    parsed = json.loads(raw_hist)
    assert isinstance(parsed, list)

    _, race_code = store.create_bridge(
        "room-sec", tenant_id="local", name="RaceBot", created_by="alice"
    )
    orig_connect = store._connect

    class _ZeroRowCursor:
        rowcount = 0

    class _RaceConn:
        def __init__(self, inner: sqlite3.Connection) -> None:
            self._inner = inner

        def __enter__(self):
            self._inner.__enter__()
            return self

        def __exit__(self, *args):
            return self._inner.__exit__(*args)

        def execute(self, sql: str, params=()):
            if "UPDATE bot_bridges SET" in sql:
                return _ZeroRowCursor()
            return self._inner.execute(sql, params)

    store._connect = lambda: _RaceConn(orig_connect())  # type: ignore[method-assign]
    with pytest.raises(ValueError, match="no longer active"):
        store.pair_bridge(race_code)
    store._connect = orig_connect  # type: ignore[method-assign]

    app = FastAPI()
    app.include_router(
        create_group_bot_bridge_router(
            store=GroupStore(base_dir=tmp_path / "group"),
            collaboration_store=CollaborationStore(base_dir=tmp_path / "collab"),
            bridge_store=store,
            require_auth=False,
        )
    )
    client = TestClient(app)
    for _ in range(20):
        r = client.post("/api/bot-bridge/pair", json={"code": "nonexistent-code"})
        assert r.status_code in {400, 404}
    blocked = client.post("/api/bot-bridge/pair", json={"code": "nonexistent-code"})
    assert blocked.status_code == 429
