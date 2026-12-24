"""Tests for Family Hub: Household Butler & 3-layer privacy Family Memory Curator."""

from __future__ import annotations

from pathlib import Path

import pytest
from appliance.family_hub import FAMILY_HUB_SCHEMA, FamilyHubService
from appliance.family_hub_router import create_family_hub_router
from appliance.security import ApplianceAuthenticator
from fastapi import FastAPI
from fastapi.testclient import TestClient
from runtime.identity import EchoIdentityStore
from runtime.safety.auth.identity import encode_jwt_hs256

_JWT_SECRET = "test-family-hub-" * 4


def _setup_family(tmp_path: Path) -> EchoIdentityStore:
    store = EchoIdentityStore(tmp_path / "identity.db")
    store.upsert_person(person_id="alice", display_name="Alice", role_type="adult")
    store.upsert_person(person_id="bob", display_name="Bob", role_type="adult")
    store.upsert_person(person_id="kid", display_name="Kid", role_type="child")
    store.upsert_person(person_id="stranger", display_name="Stranger", role_type="guest")
    store.create_space(space_id="space_home", name="Home", kind="household", owner_person_id="alice")
    store.set_membership(space_id="space_home", person_id="bob", role="member")
    store.set_membership(space_id="space_home", person_id="kid", role="child", guardian_person_id="alice")
    return store


def test_household_butler_collaboration_and_verification_gate(tmp_path: Path) -> None:
    id_store = _setup_family(tmp_path)
    svc = FamilyHubService(tmp_path / "family_hub.json", identity_store=id_store)

    with pytest.raises(PermissionError):
        svc.create_household_task(
            space_id="space_home",
            creator_person_id="stranger",
            title="不应允许创建",
        )

    task = svc.create_household_task(
        space_id="space_home",
        creator_person_id="alice",
        title="周末整理家庭投影仪镜头",
        due_at="2026-12-26T10:00:00+08:00",
        participant_person_ids=["bob"],
    )
    assert task["status"] == "pending_confirmation"
    tid = task["task_id"]

    with pytest.raises(PermissionError):
        svc.respond_household_task(tid, person_id="stranger", action="confirm")

    # Reschedule resets other participant confirmation.
    resched = svc.respond_household_task(
        tid, person_id="bob", action="reschedule", due_at="2026-12-27T15:00:00+08:00"
    )
    assert resched["status"] == "pending_confirmation"
    assert resched["participants"]["alice"]["status"] == "pending"
    assert resched["participants"]["bob"]["status"] == "confirmed"

    confirmed = svc.respond_household_task(tid, person_id="alice", action="confirm")
    assert confirmed["status"] == "confirmed"

    # Reject completion without verification.
    with pytest.raises(ValueError):
        svc.respond_household_task(tid, person_id="alice", action="complete", verified=False)

    done = svc.respond_household_task(
        tid, person_id="alice", action="complete", verified=True, evidence="已清洁镜头并校准"
    )
    assert done["status"] == "completed"
    assert done["verified"] is True

    # Reload from disk confirms persistence.
    reloaded = FamilyHubService(tmp_path / "family_hub.json", identity_store=id_store)
    assert reloaded.get_household_task(tid)["status"] == "completed"  # type: ignore[index]


def test_family_memory_three_layer_privacy_and_living_room_gate(tmp_path: Path) -> None:
    id_store = _setup_family(tmp_path)
    svc = FamilyHubService(tmp_path / "family_hub.json", identity_store=id_store)

    album = svc.curate_family_memories(
        space_id="space_home",
        curator_person_id="alice",
        album_title="2026 冬日家庭记忆",
        items=[
            {"id": "p_priv", "title": "私人日记照片", "visibility": "private", "captured_at": "2026-12-01"},
            {
                "id": "p_couple",
                "title": "夫妻旅行计划",
                "visibility": "shared_members",
                "allowed_person_ids": ["alice", "bob"],
                "allow_big_screen": True,
                "captured_at": "2026-12-05",
            },
            {
                "id": "p_pub_no_tv",
                "title": "家庭餐桌合照",
                "visibility": "family_public",
                "allow_big_screen": False,
                "captured_at": "2026-12-10",
            },
            {
                "id": "p_pub_tv",
                "title": "跨年客厅全家福",
                "visibility": "family_public",
                "allow_big_screen": True,
                "captured_at": "2026-12-20",
            },
        ],
    )
    assert album["excluded_private"] == 1
    assert album["chapters"] == {"2026-12": 3}

    # Bob sees shared_members + family_public (never private).
    bob_view = svc.list_albums(space_id="space_home", viewer_person_id="bob", surface="personal")
    bob_ids = {it["id"] for it in bob_view["albums"][0]["items"]}
    assert bob_ids == {"p_couple", "p_pub_no_tv", "p_pub_tv"}

    # Kid cannot see shared_members (Alice+Bob only).
    kid_view = svc.list_albums(space_id="space_home", viewer_person_id="kid", surface="personal")
    kid_ids = {it["id"] for it in kid_view["albums"][0]["items"]}
    assert kid_ids == {"p_pub_no_tv", "p_pub_tv"}

    # Living-room big screen ONLY shows family_public AND allow_big_screen=True.
    tv_showcase = svc.get_living_room_showcase("space_home")
    assert [it["id"] for it in tv_showcase["items"]] == ["p_pub_tv"]
    assert tv_showcase["hidden_items"] == 2


def test_family_hub_router_end_to_end(tmp_path: Path) -> None:
    id_store = _setup_family(tmp_path)
    svc = FamilyHubService(tmp_path / "fh_api.json", identity_store=id_store)
    app = FastAPI()
    app.include_router(create_family_hub_router(service=svc, authenticator=ApplianceAuthenticator(_JWT_SECRET)))
    client = TestClient(app)
    token = encode_jwt_hs256({"sub": "alice", "exp": 9_999_999_999, "iat": 0}, secret=_JWT_SECRET)
    headers = {"Authorization": f"Bearer {token}"}

    created = client.post(
        "/api/appliance/family/tasks",
        headers=headers,
        json={
            "space_id": "space_home",
            "creator_person_id": "alice",
            "title": "准备圣诞晚餐",
            "participant_person_ids": ["bob"],
        },
    )
    assert created.status_code == 200
    assert created.json()["schema"] == FAMILY_HUB_SCHEMA
    tid = created.json()["task"]["task_id"]

    assert client.get("/api/appliance/family/tasks", headers=headers).json()["count"] == 1
    bad_resp = client.post(
        f"/api/appliance/family/tasks/{tid}/respond",
        headers=headers,
        json={"person_id": "stranger", "action": "confirm"},
    )
    assert bad_resp.status_code == 403

    cur = client.post(
        "/api/appliance/family/memories/curate",
        headers=headers,
        json={
            "space_id": "space_home",
            "curator_person_id": "alice",
            "items": [{"id": "tv1", "title": "海边合影", "visibility": "family_public", "allow_big_screen": True}],
        },
    )
    assert cur.status_code == 200
    tv = client.get("/api/appliance/family/memories/living-room", headers=headers, params={"space_id": "space_home"})
    assert tv.status_code == 200
    assert tv.json()["count"] == 1
