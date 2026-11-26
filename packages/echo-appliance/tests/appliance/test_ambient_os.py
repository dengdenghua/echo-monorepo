"""Tests for Ambient OS durable storage and FastAPI endpoints."""

from __future__ import annotations

import json
import time
from pathlib import Path

from appliance.ambient_os import (
    HANDOFF_TTL_MS,
    AmbientOSStore,
    classify_execution_track,
    create_ambient_os_router,
    normalize_surrogate_handle,
)
from appliance.security import ApplianceAuthenticator
from fastapi import FastAPI
from fastapi.testclient import TestClient


class _StubAuth:
    def __init__(self, actor: str = "local:admin") -> None:
        self.actor = actor

    def dependency(self):
        async def _dep() -> str:
            return self.actor

        return _dep


def test_ambient_os_store_persists_per_actor_and_auto_registers_tv_thread(tmp_path: Path) -> None:
    store = AmbientOSStore(tmp_path)

    handoff, state = store.push_handoff(
        "alice",
        direction="desktop-to-tv",
        thread_id="thread-42",
        title="客厅电影推荐",
        summary="3 部 4K 纪录片",
    )
    assert handoff["direction"] == "desktop-to-tv"
    assert handoff["threadId"] == "thread-42"
    assert "thread-42" in state["tvVisibleThreads"]

    # Other actor must remain isolated
    bob_state = store.get_state("bob")
    assert bob_state == {"tvVisibleThreads": [], "handoffs": [], "surrogateHandles": []}

    # Reload from disk and verify durable state
    reloaded = AmbientOSStore(tmp_path).get_state("alice")
    assert reloaded["tvVisibleThreads"] == ["thread-42"]
    assert len(reloaded["handoffs"]) == 1
    assert reloaded["handoffs"][0]["id"] == handoff["id"]

    removed, after_dismiss = store.dismiss_handoff("alice", handoff["id"])
    assert removed is True
    assert after_dismiss == []


def test_ambient_os_store_prunes_expired_handoffs_and_validates_surrogates(tmp_path: Path) -> None:
    expired_ts = int(time.time() * 1000) - HANDOFF_TTL_MS - 10_000
    (tmp_path / "ambient_os_state.json").write_text(
        json.dumps(
            {
                "version": 1,
                "actors": {
                    "alice": {
                        "tv_visible_threads": ["t1"],
                        "handoffs": [
                            {
                                "id": "old-1",
                                "direction": "desktop-to-tv",
                                "threadId": "t1",
                                "title": "expired",
                                "createdAt": expired_ts,
                            }
                        ],
                        "surrogate_handles": [],
                    }
                },
            }
        ),
        encoding="utf-8",
    )
    store = AmbientOSStore(tmp_path)
    assert store.get_state("alice")["handoffs"] == []

    assert normalize_surrogate_handle("cred://NAS_Media.01") == "cred://nas_media.01"
    assert normalize_surrogate_handle("admin:secret123") is None

    created, handles = store.register_surrogate_handle(
        "alice",
        slug_or_handle="nas_media",
        label="家庭 NAS 只读凭据",
        domain_scope="192.168.1.10 / SMB",
    )
    assert created["handle"] == "cred://nas_media"
    assert len(handles) == 1

    removed, remaining = store.remove_surrogate_handle("alice", created["id"])
    assert removed is True
    assert remaining == []


def test_ambient_os_router_enforces_auth_broadcasts_handoff_and_routes_track(tmp_path: Path) -> None:
    store = AmbientOSStore(tmp_path)
    auth = _StubAuth("local:admin")
    published: list[tuple[str | None, str, dict[str, object]]] = []

    app = FastAPI()
    app.include_router(
        create_ambient_os_router(
            store=store,
            authenticator=auth,  # type: ignore[arg-type]
            publish_tv_event=lambda actor, event_type, data: published.append(
                (actor, event_type, data)
            ),
        )
    )
    client = TestClient(app)

    assert client.put("/api/appliance/ambient/tv-threads/thr-1").status_code == 200
    assert client.get("/api/appliance/ambient/state").json()["tvVisibleThreads"] == ["thr-1"]

    res = client.post(
        "/api/appliance/ambient/handoffs",
        json={
            "direction": "desktop-to-tv",
            "threadId": "thr-2",
            "title": "旅行照片接力",
        },
    )
    assert res.status_code == 200
    payload = res.json()
    assert payload["ok"] is True
    assert "thr-2" in payload["tvVisibleThreads"]
    assert len(published) == 1
    assert published[0][0] == "local:admin"
    assert published[0][1] == "ambient_handoff"

    bad = client.post(
        "/api/appliance/ambient/surrogate-handles",
        json={"slugOrHandle": "raw:password", "label": "bad", "domainScope": "x"},
    )
    assert bad.status_code == 400

    track_res = client.post(
        "/api/appliance/ambient/execution-track",
        json={"prompt": "在手机微信里查看取件码", "onlineAndroidDeviceCount": 1},
    )
    assert track_res.status_code == 200
    assert track_res.json()["track"] == "device-gui"
    assert classify_execution_track("整理文档", trusted_mcp_count=2)["track"] == "protocol"


def test_ambient_os_router_rejects_unauthenticated_requests_with_401(tmp_path: Path) -> None:
    app = FastAPI()
    app.include_router(
        create_ambient_os_router(
            store=AmbientOSStore(tmp_path),
            authenticator=ApplianceAuthenticator("test-jwt-secret"),
        )
    )
    client = TestClient(app)
    assert client.get("/api/appliance/ambient/state").status_code == 401
    assert client.post("/api/appliance/ambient/handoffs", json={"direction": "desktop-to-tv"}).status_code == 401
