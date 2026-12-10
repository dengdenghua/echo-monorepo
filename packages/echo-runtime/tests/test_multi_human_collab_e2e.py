"""End-to-end regressions for multi-human collaboration across auth, WS, tasks, and realtime streams."""

from __future__ import annotations

import asyncio
from pathlib import Path
from threading import Thread
from types import SimpleNamespace
from typing import Any

import pytest

fastapi = pytest.importorskip("fastapi")
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from starlette.websockets import WebSocketDisconnect  # noqa: E402

from runtime.adapters.integrations.local_auth.config import LocalAuthConfig  # noqa: E402
from runtime.adapters.integrations.local_auth.router import create_local_auth_router  # noqa: E402
from runtime.memory.cowork.collaboration_store import CollaborationStore  # noqa: E402
from runtime.memory.cowork.group import ContextGrant, MemberEvent  # noqa: E402
from runtime.memory.cowork.group_store import GroupStore  # noqa: E402
from runtime.memory.threads.store import ThreadStateStore  # noqa: E402
from runtime.protocol import Turn, TurnParams, UserMessageItem  # noqa: E402
from runtime.safety.auth.identity import Identity, IdentityStore  # noqa: E402
from runtime.safety.organization.team_runner import RoleOutput, TeamRunResult  # noqa: E402
from runtime.sensing.gateway._realtime_cerebrum_thread import (  # noqa: E402
    _snapshot_to_thread_store,
)
from runtime.sensing.gateway._realtime_detached_turn import _DetachedTurnEmitter  # noqa: E402
from runtime.sensing.gateway._realtime_turn_start_phases import _anchor_user_message  # noqa: E402
from runtime.sensing.gateway.cowork_group_router import create_cowork_group_router  # noqa: E402
from runtime.sensing.gateway.realtime_cerebrum import CerebrumRuntime  # noqa: E402
from runtime.sensing.gateway.realtime_gateway import RealtimeGateway  # noqa: E402
from runtime.sensing.gateway.team_rooms_router import create_team_rooms_router  # noqa: E402
from runtime.sensing.gateway.team_tasks_router import create_team_tasks_router  # noqa: E402


class _NoopRunner:
    def __init__(self, *, timeout_seconds: int | None = None, event_emitter=None) -> None:
        del timeout_seconds, event_emitter

    def run(self, topology, task: str, *, context: dict[str, Any] | None = None):
        role, spec = next(iter(topology.agents.items()))
        return TeamRunResult(
            topology_name=topology.name,
            topology_fingerprint=topology.fingerprint,
            task_bucket=topology.task_bucket,
            success=True,
            final_output=f"done: {task}",
            role_outputs=[
                RoleOutput(role=role, agent_id=spec.agent_id, status="success", output="ok")
            ],
        )


def _build_multi_human_app(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "local")
    monkeypatch.setenv("ECHO_ENV", "development")
    jwt_secret = "Test-Multi-Human-Collab-JWT-Secret-123456!"
    config = LocalAuthConfig(
        enabled=True,
        allow_any_username=True,
        admin_usernames=["alice"],
        default_tenant_id="local",
        jwt_secret=jwt_secret,
    )
    identities = IdentityStore()
    identities.add(
        Identity(
            actor_id="local:legacy_bob", roles=("user", "local"), metadata={"provider": "local"}
        )
    )
    group_store = GroupStore(base_dir=tmp_path / "groups")
    collab_store = CollaborationStore(base_dir=tmp_path / "collab")
    thread_store = ThreadStateStore(path=tmp_path / "threads.json")

    rooms_router = create_team_rooms_router(
        state_path=tmp_path / "team_rooms.json",
        identity_store=identities,
        require_auth=True,
        jwt_secret=jwt_secret,
        jwt_issuer=config.jwt_issuer,
        collaboration_store=collab_store,
        group_store=group_store,
    )
    rooms_router.bind_group_store(group_store)
    tasks_router = create_team_tasks_router(
        state_path=tmp_path / "team_tasks.json",
        collaboration_store=collab_store,
        identity_store=identities,
        require_auth=True,
        jwt_secret=jwt_secret,
        jwt_issuer=config.jwt_issuer,
        team_event_broadcaster=rooms_router.broadcast,
        runner_factory=_NoopRunner,
        room_membership_resolver=rooms_router.list_room_members,
        room_participant_resolver=rooms_router.get_room_participant,
    )
    runtime_stub = SimpleNamespace(thread_store=thread_store)
    cowork_router = create_cowork_group_router(
        store=group_store,
        collaboration_store=collab_store,
        team_rooms_router=rooms_router,
        team_tasks_router=tasks_router,
        runtime=runtime_stub,
        identity_store=identities,
        require_auth=True,
        jwt_secret=jwt_secret,
        jwt_issuer=config.jwt_issuer,
    )
    app = FastAPI()
    app.include_router(create_local_auth_router(config=config, identity_store=identities))
    app.include_router(rooms_router)
    app.include_router(tasks_router)
    app.include_router(cowork_router)
    return {
        "app": app,
        "client": TestClient(app, client=("127.0.0.1", 50001)),
        "identities": identities,
        "group_store": group_store,
        "collab_store": collab_store,
        "thread_store": thread_store,
    }


def _login(client: TestClient, username: str, display_name: str | None = None) -> dict[str, str]:
    payload: dict[str, Any] = {"username": username}
    if display_name:
        payload["display_name"] = display_name
    resp = client.post("/api/auth/local/login", json=payload)
    assert resp.status_code == 200, resp.text
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_local_users_share_tenant_invite_approve_tasks_and_ws_controls(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    env = _build_multi_human_app(tmp_path, monkeypatch)
    client: TestClient = env["client"]
    group_store: GroupStore = env["group_store"]
    thread_store: ThreadStateStore = env["thread_store"]
    identities: IdentityStore = env["identities"]

    alice_headers = _login(client, "alice", "Alice")
    bob_headers = _login(client, "bob", "Bob")
    legacy_headers = _login(client, "legacy_bob", "Legacy Bob")
    carol_headers = _login(client, "carol", "Carol")

    assert identities.get("local:alice").metadata["tenant_id"] == "local"
    assert identities.get("local:bob").metadata["tenant_id"] == "local"
    assert identities.get("local:legacy_bob").metadata["tenant_id"] == "local"

    thread_id = "thread-multi-1"
    thread_store.ensure_thread(
        thread_id,
        metadata={"owner_actor_id": "local:alice", "tenant_id": "local", "agent": "general"},
        values={"title": "Collab Room"},
    )
    group_store.ensure_member(
        thread_id,
        MemberEvent(
            action="invite",
            actor="local:alice",
            target_id="general",
            target_kind="agent",
            grant=ContextGrant(scope="all"),
        ),
    )

    created = client.post(
        f"/api/collab/{thread_id}/room",
        headers=alice_headers,
        json={"name": "Alpha Room", "members": [{"name": "general"}], "leaderId": "general"},
    )
    assert created.status_code == 200, created.text
    room = created.json()["room"]
    room_id = room["id"]
    assert room["participants"][0]["display_name"] == "Alice"
    owner_pid = room["participants"][0]["id"]

    # Bob creates an invite token via Alice, connects Alice to WS, Bob joins directly -> live team:update
    invite_resp = client.post(
        f"/api/teams/{room_id}/invite", headers=alice_headers, json={"role": "member"}
    )
    assert invite_resp.status_code == 200, invite_resp.text
    token = invite_resp.json()["invite_token"]

    with client.websocket_connect(
        f"/api/teams/{room_id}/ws?participant_id={owner_pid}&display_name=Alice&thread_id={thread_id}",
        headers=alice_headers,
    ) as alice_ws:
        assert alice_ws.receive_json()["type"] == "ready"
        assert alice_ws.receive_json()["type"] == "presence"

        joined = client.post(
            f"/api/team-invites/{token}/join",
            headers=bob_headers,
            json={"display_name": "Bob"},
        )
        assert joined.status_code == 200, joined.text
        assert joined.json()["outcome"] == "joined"

        # Alice receives live team:update broadcast when Bob joins
        update_frame = alice_ws.receive_json()
        assert update_frame["type"] == "team:update"
        assert any(p.get("actor_id") == "local:bob" for p in update_frame["team"]["participants"])

    # Bob is enrolled as a human member in GroupStore
    roster_ids = {(m.id, m.kind) for m in group_store.state(thread_id).roster}
    assert ("local:bob", "human") in roster_ids

    # Non-owner member Bob can create both /api/collab/{thread_id}/tasks and canonical /api/team-tasks
    collab_task = client.post(
        f"/api/collab/{thread_id}/tasks",
        headers=bob_headers,
        json={"title": "Review architecture", "description": "Non-owner member task"},
    )
    assert collab_task.status_code == 200, collab_task.text

    team_task = client.post(
        "/api/team-tasks",
        headers=bob_headers,
        json={
            "room_id": thread_id,
            "title": "Canonical Task",
            "description": "Sync via canonical room id",
        },
    )
    assert team_task.status_code == 200, team_task.text
    assert team_task.json()["room_id"] == room_id

    # Carol joins under apply_then_join and gets approved -> enrolled in GroupStore
    policy_resp = client.patch(
        f"/api/teams/{room_id}/join-policy",
        headers=alice_headers,
        json={"join_policy": "apply_then_join"},
    )
    assert policy_resp.status_code == 200, policy_resp.text
    pending_resp = client.post(
        f"/api/team-invites/{token}/join",
        headers=carol_headers,
        json={"display_name": "Carol"},
    )
    assert pending_resp.status_code == 202, pending_resp.text
    req_id = pending_resp.json()["join_request"]["id"]
    own_req = client.get(f"/api/team-invites/{token}/join-request", headers=carol_headers)
    assert own_req.status_code == 200 and own_req.json()["outcome"] == "pending"

    approved = client.post(
        f"/api/teams/{room_id}/join-requests/{req_id}/approve", headers=alice_headers
    )
    assert approved.status_code == 200, approved.text
    assert ("local:carol", "human") in {(m.id, m.kind) for m in group_store.state(thread_id).roster}

    # Switch back to direct_join; explicit viewer cannot speak; replaced tab supersedes old WS (4001); PATCH removed closes WS (4403)
    client.patch(
        f"/api/teams/{room_id}/join-policy",
        headers=alice_headers,
        json={"join_policy": "direct_join"},
    )
    viewer_invite = client.post(
        f"/api/teams/{room_id}/invite", headers=alice_headers, json={"role": "viewer"}
    ).json()
    legacy_join = client.post(
        f"/api/team-invites/{viewer_invite['invite_token']}/join",
        headers=legacy_headers,
        json={"display_name": "Legacy Viewer"},
    ).json()
    viewer_pid = legacy_join["participant"]["id"]

    with client.websocket_connect(
        f"/api/teams/{room_id}/ws?participant_id={viewer_pid}&display_name=Legacy+Viewer&thread_id={thread_id}",
        headers=legacy_headers,
    ) as viewer_ws_1:
        assert viewer_ws_1.receive_json()["type"] == "ready"
        assert viewer_ws_1.receive_json()["type"] == "presence"

        viewer_ws_1.send_json({"type": "message", "text": "Should fail"})
        err = viewer_ws_1.receive_json()
        assert err["type"] == "error" and err["code"] == "speech_denied"
        assert "viewer" in err["message"].lower()

        # Second tab supersedes first with code 4001
        with client.websocket_connect(
            f"/api/teams/{room_id}/ws?participant_id={viewer_pid}&display_name=Legacy+Viewer&thread_id={thread_id}",
            headers=legacy_headers,
        ) as viewer_ws_2:
            assert viewer_ws_2.receive_json()["type"] == "ready"
            assert viewer_ws_2.receive_json()["type"] == "presence"
            with pytest.raises(WebSocketDisconnect) as exc_superseded:
                while True:
                    viewer_ws_1.receive_json()
            assert exc_superseded.value.code == 4001

            # PATCH status=removed closes viewer_ws_2 cleanly with 4403
            def _remove_in_bg() -> None:
                resp = client.patch(
                    f"/api/teams/{room_id}/participants/{viewer_pid}",
                    headers=alice_headers,
                    json={"status": "removed"},
                )
                assert resp.status_code == 200, resp.text

            t = Thread(target=_remove_in_bg)
            t.start()
            t.join(timeout=5)
            with pytest.raises(WebSocketDisconnect) as exc_removed:
                while True:
                    viewer_ws_2.receive_json()
            assert exc_removed.value.code == 4403


def test_realtime_cursor_zero_dual_watchers_sender_attribution_and_owner_preserved(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from runtime.execution.subagents import sessions

    monkeypatch.setattr(sessions, "get_subagent_session_store", lambda: None)
    thread_store = ThreadStateStore(path=tmp_path / "rt_threads.json")
    thread_id = "thread-fresh-group"
    thread_store.ensure_thread(
        thread_id,
        metadata={"owner_actor_id": "local:alice", "tenant_id": "local", "agent": "general"},
        values={"title": "Fresh Group"},
    )

    class _ParticipantLookup:
        @staticmethod
        def get_room_participant(room_id: str, actor_id: str, tenant_id: str | None = None):
            del room_id, tenant_id
            if actor_id == "local:bob":
                return {
                    "id": "actor-local:bob",
                    "display_name": "Bob Display",
                    "actor_id": "local:bob",
                }
            return None

    runtime = CerebrumRuntime(
        stack=object(),
        agent=object(),
        thread_store=thread_store,
        logs_root=str(tmp_path / "threads"),
        team_rooms_router=_ParticipantLookup(),
    )
    gateway = RealtimeGateway(runtime=runtime)

    class _Conn:
        def __init__(self, actor_id: str) -> None:
            self.actor_id = actor_id
            self.tenant_id = "local"
            self.last_resumed_thread_id: str | None = None
            self.watched_threads: set[str] = set()
            self._closed = False
            self.notifications: list[tuple[str, dict[str, Any]]] = []

        def watch_thread(self, tid: str) -> None:
            gateway._watch_thread(tid, self)  # type: ignore[arg-type]  # noqa: SLF001

        async def notify(self, method: Any, params: dict[str, Any]) -> None:
            key = getattr(method, "value", method)
            self.notifications.append((str(key), params))

    alice_conn = _Conn("local:alice")
    bob_conn = _Conn("local:bob")
    gateway._connections.update({alice_conn, bob_conn})  # type: ignore[arg-type]  # noqa: SLF001

    # Both Alice and Bob resume a fresh cursor==0 known thread and subscribe live
    res_a = asyncio.run(gateway._invoke("thread/resume", {"threadId": thread_id}, alice_conn))  # type: ignore[arg-type]  # noqa: SLF001
    res_b = asyncio.run(gateway._invoke("thread/resume", {"threadId": thread_id}, bob_conn))  # type: ignore[arg-type]  # noqa: SLF001
    assert res_a["nextEventSequence"] == 0 and res_b["nextEventSequence"] == 0
    assert thread_id in alice_conn.watched_threads
    assert thread_id in bob_conn.watched_threads

    # Detached emitter created by Bob fans live item notifications to BOTH Bob and Alice
    emitter = _DetachedTurnEmitter(gateway, thread_id, bob_conn)  # type: ignore[arg-type]
    log = runtime._log_for(thread_id)  # noqa: SLF001
    turn = Turn(
        threadId=thread_id,
        params=TurnParams(threadId=thread_id, input=[{"type": "text", "text": "hi"}]),
    )
    log.thread_started(thread_id)
    log.turn_started(thread_id, turn)
    validated = SimpleNamespace(
        input=[{"type": "text", "text": "Hi from Bob"}],
        user_item_id="item-bob-1",
        context={"cowork_room_id": "collab-room-1", "cowork_persistent_group": True},
    )
    asyncio.run(
        _anchor_user_message(
            text="Hi from Bob",
            thread_id=thread_id,
            validated=validated,
            delivery=None,
            turn=turn,
            runtime=runtime,
            log=log,
            emitter=emitter,
            turn_started_visible_at=0.0,
            turn_created_at=0.0,
            _resolve_session_reference_mentions=lambda txt, _tid: (txt, None),
            _logger=SimpleNamespace(info=lambda *a, **kw: None),
        )
    )
    user_items = [item for item in turn.items if isinstance(item, UserMessageItem)]
    assert len(user_items) == 1
    assert user_items[0].sender_actor_id == "local:bob"
    assert user_items[0].sender_display_name == "Bob Display"
    assert user_items[0].sender_participant_id == "actor-local:bob"
    assert any(m == "item/completed" for m, _ in alice_conn.notifications)
    assert any(m == "item/completed" for m, _ in bob_conn.notifications)

    # _snapshot_to_thread_store must preserve Alice as owner even when Bob initiated the turn
    intent = SimpleNamespace(
        user_context={"actor_id": "local:bob", "tenant_id": "local", "agent": "general"},
    )
    _snapshot_to_thread_store(runtime, thread_id, log, intent, preloaded_turns=[turn])  # type: ignore[arg-type]
    stored = thread_store.get(thread_id)
    assert stored is not None
    assert stored["metadata"]["owner_actor_id"] == "local:alice"
    assert stored["metadata"]["tenant_id"] == "local"

    # Real TurnParams strips `.context`; _anchor_user_message must still resolve room display_name via raw_params/collab store
    class _CollabRoomStore:
        @staticmethod
        def room_for_session(sid: str):
            return {"id": "collab-room-1"} if sid == thread_id else None

    runtime._collaboration_store = _CollabRoomStore()  # type: ignore[attr-defined]  # noqa: SLF001
    turn_real_params = TurnParams(
        threadId=thread_id, input=[{"type": "text", "text": "Real TurnParams"}]
    )
    turn_2 = Turn(threadId=thread_id, params=turn_real_params)
    log.turn_started(thread_id, turn_2)
    asyncio.run(
        _anchor_user_message(
            text="Real TurnParams",
            thread_id=thread_id,
            validated=turn_real_params,
            raw_params={
                "threadId": thread_id,
                "input": [{"type": "text", "text": "Real TurnParams"}],
                "metadata": {"speaker_display_name": "Fallback Name"},
            },
            delivery=None,
            turn=turn_2,
            runtime=runtime,
            log=log,
            emitter=emitter,
            turn_started_visible_at=0.0,
            turn_created_at=0.0,
            _resolve_session_reference_mentions=lambda txt, _tid: (txt, None),
            _logger=SimpleNamespace(info=lambda *a, **kw: None),
        )
    )
    real_user_items = [item for item in turn_2.items if isinstance(item, UserMessageItem)]
    assert len(real_user_items) == 1
    assert real_user_items[0].sender_actor_id == "local:bob"
    assert real_user_items[0].sender_display_name == "Bob Display"
    assert real_user_items[0].sender_participant_id == "actor-local:bob"
