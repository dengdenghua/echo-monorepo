"""Tests for Flagship Scene 01: Family AI Private Cinema Orchestrator & router."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from appliance.cinema.family_cinema_orchestrator import (
    FAMILY_CINEMA_SCHEMA,
    FamilyCinemaOrchestrator,
)
from appliance.cinema.family_cinema_router import create_family_cinema_router
from appliance.security import ApplianceAuthenticator
from appliance.tv_os.service import TVOSService
from fastapi import FastAPI
from fastapi.testclient import TestClient
from runtime.identity import EchoIdentityStore
from runtime.memory.users.personal_memory_model import normalize_fact_permissions
from runtime.safety.auth.identity import encode_jwt_hs256

_JWT_SECRET = "test-family-cinema-" * 4

_CATALOG = [
    {
        "id": "m_interstellar",
        "title": "星际穿越",
        "year": 2014,
        "genres": ["科幻", "剧情"],
        "rating": "PG-13",
        "score": 9.4,
        "video_path": "/nas/movies/interstellar.4k.hdr.mkv",
        "subtitle_tracks": ["zh", "en"],
        "audio_tracks": ["atmos"],
        "is_hdr": True,
    },
    {
        "id": "m_arrival",
        "title": "降临",
        "year": 2016,
        "genres": ["科幻"],
        "rating": "PG-13",
        "score": 8.6,
        "video_path": "/nas/movies/arrival.4k.hdr.mkv",
        "subtitle_tracks": ["zh"],
        "audio_tracks": ["eac3"],
        "is_hdr": True,
    },
    {
        "id": "m_blade_runner",
        "title": "银翼杀手2049",
        "year": 2017,
        "genres": ["科幻"],
        "rating": "R",
        "score": 8.5,
        "video_path": "/nas/movies/br2049.4k.mkv",
        "subtitle_tracks": ["zh"],
        "audio_tracks": ["truehd"],
        "is_hdr": True,
    },
    {
        "id": "m_wall_e",
        "title": "机器人总动员",
        "year": 2008,
        "genres": ["科幻", "动画"],
        "rating": "G",
        "score": 9.3,
        "video_path": "/nas/movies/walle.1080p.mp4",
        "subtitle_tracks": ["zh"],
        "audio_tracks": ["aac"],
        "is_hdr": False,
    },
]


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


@pytest.mark.asyncio
async def test_privacy_safe_couple_scifi_movie_night_end_to_end(tmp_path: Path) -> None:
    id_store = _setup_family(tmp_path)
    tv = TVOSService(tmp_path)
    orch = FamilyCinemaOrchestrator(
        tmp_path / "family_cinema.json",
        tv_os_service=tv,
        identity_store=id_store,
    )

    # Alice privately watched 星际穿越: AI may use it inside space_home, NOT visible to family/big_screen.
    memories = {
        "alice": [
            {
                "id": "f_watched_secret",
                "content": "我上周独自看过星际穿越，觉得后半段很棒",
                "owner": "alice",
                "owner_person_id": "alice",
                "visibility": "private",
                "permissions": normalize_fact_permissions(
                    {
                        "allow_ai_use": True,
                        "allow_family_view": False,
                        "allow_big_screen": False,
                        "allowed_space_ids": ["space_home"],
                    },
                    visibility="private",
                ),
            },
            {
                "id": "f_denied_ai",
                "content": "完全禁止AI使用的私密备忘 银翼杀手2049",
                "owner": "alice",
                "owner_person_id": "alice",
                "visibility": "private",
                "permissions": normalize_fact_permissions(
                    {"allow_ai_use": False, "allowed_space_ids": ["space_home"]},
                    visibility="private",
                ),
            },
        ]
    }

    session = orch.create_movie_night(
        space_id="space_home",
        host_person_id="alice",
        participant_person_ids=["bob"],
        genre="科幻",
        scheduled_for="2026-12-24T21:00:00+08:00",
        prompt="今晚九点我和家人看电影，准备一部适合我们一起看的科幻片",
        catalog_items=_CATALOG,
        member_memories=memories,
    )
    assert session["schema"] == FAMILY_CINEMA_SCHEMA
    assert session["status"] == "voting"
    titles = [c["title"] for c in session["candidates"]]
    assert "星际穿越" not in titles
    assert "降临" in titles
    assert session["privacy_audit"]["redacted_private_facts"] == 1
    assert session["privacy_audit"]["facts_denied"] == 1
    # Critical privacy assertion: Alice's private text & watched title NEVER appear in serialized session JSON.
    dumped = json.dumps(session, ensure_ascii=False)
    assert "星际穿越" not in dumped
    assert "独自看过" not in dumped
    assert "完全禁止AI使用" not in dumped

    sid = session["session_id"]
    with pytest.raises(PermissionError):
        orch.respond_to_session(sid, person_id="stranger", action="confirm")

    # Reschedule resets other participant confirmation.
    orch.respond_to_session(sid, person_id="alice", action="confirm", candidate_id="m_arrival")
    rescheduled = orch.respond_to_session(
        sid, person_id="bob", action="reschedule", scheduled_for="2026-12-24T21:30:00+08:00"
    )
    assert rescheduled["status"] == "voting"
    assert rescheduled["participants"]["alice"]["status"] == "pending"

    orch.respond_to_session(sid, person_id="alice", action="confirm", candidate_id="m_arrival")
    confirmed = orch.respond_to_session(sid, person_id="bob", action="confirm", candidate_id="m_arrival")
    assert confirmed["status"] == "confirmed"
    assert confirmed["selected_candidate"]["id"] == "m_arrival"

    # Preflight chooses HDR laser profile when hardware supports HDR10.
    ready = orch.run_preflight_check(
        sid,
        capabilities={
            "mpv_available": True,
            "hdr_passthrough_supported": True,
            "audio_passthrough_supported": True,
            "hw_encoders": [],
        },
    )
    assert ready["status"] == "preflight_ready"
    assert ready["preflight_report"]["picture_profile"] == "cinema_hdr_laser"

    # Start showtime refuses to fake playing when HA scene fails verification.
    async def _fail_scene(_scene_id: str) -> dict[str, Any]:
        return {"ok": False, "verified": False, "error": "projector_unreachable"}

    failed_start = await orch.start_showtime(sid, actor="alice", scene_executor=_fail_scene)
    assert failed_start["showtime_result"]["verified"] is False
    assert failed_start["status"] == "preflight_ready"

    # Verified scene + playback succeeds and transitions to playing.
    async def _ok_scene(scene_id: str) -> dict[str, Any]:
        return {"ok": True, "verified": True, "scene_id": scene_id}

    started = await orch.start_showtime(
        sid,
        actor="alice",
        scene_executor=_ok_scene,
        playback_verifier=lambda _s: {"verified": True, "player_state": "playing"},
    )
    assert started["status"] == "playing"
    assert started["showtime_result"]["verified"] is True

    finished = await orch.finish_and_restore(sid, scene_executor=_ok_scene)
    assert finished["status"] == "finished"
    assert finished["restore_result"]["verified"] is True


def test_kids_filter_and_family_cinema_router(tmp_path: Path) -> None:
    id_store = _setup_family(tmp_path)
    orch = FamilyCinemaOrchestrator(tmp_path / "fc.json", identity_store=id_store)
    app = FastAPI()
    app.include_router(
        create_family_cinema_router(orchestrator=orch, authenticator=ApplianceAuthenticator(_JWT_SECRET))
    )
    client = TestClient(app)
    token = encode_jwt_hs256({"sub": "alice", "exp": 9_999_999_999, "iat": 0}, secret=_JWT_SECRET)
    headers = {"Authorization": f"Bearer {token}"}

    created = client.post(
        "/api/appliance/cinema/movie-nights",
        headers=headers,
        json={
            "space_id": "space_home",
            "host_person_id": "alice",
            "participant_person_ids": ["kid"],
            "genre": "科幻",
            "catalog_items": _CATALOG,
        },
    )
    assert created.status_code == 200
    session = created.json()["session"]
    assert session["privacy_audit"]["kids_filter_applied"] is True
    assert all(c["rating"] != "R" for c in session["candidates"])
    assert client.get("/api/appliance/cinema/movie-nights", headers=headers).json()["count"] == 1

    # Non-member rejected with 403.
    bad_resp = client.post(
        f"/api/appliance/cinema/movie-nights/{session['session_id']}/respond",
        headers=headers,
        json={"person_id": "stranger", "action": "confirm"},
    )
    assert bad_resp.status_code == 403

    cancelled = client.post(
        f"/api/appliance/cinema/movie-nights/{session['session_id']}/respond",
        headers=headers,
        json={"person_id": "alice", "action": "cancel", "note": "改天再看"},
    )
    assert cancelled.status_code == 200
    assert cancelled.json()["session"]["status"] == "cancelled"
