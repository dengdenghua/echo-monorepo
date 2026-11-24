"""Unit & FastAPI integration tests for ECHO TV OS profiles, smart scenes, ASS JSON subtitles, and X-Ray snapshots."""

from __future__ import annotations

import asyncio
import base64
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient
import httpx
import pytest

from appliance.capabilities import build_builtin_registry
from appliance.cinema import CinemaLibraryService, CinemaStateStore, create_cinema_router
from appliance.cinema.parser import parse_ass_styled_events
from appliance.data_access import DataAccessScope
from appliance.tv_os import TVOSService, create_tv_os_router


class _StubAuth:
    def __init__(self, actor: str = "local:admin") -> None:
        self.actor = actor

    def dependency(self):
        actor = self.actor

        async def _dep() -> str:
            return actor

        return _dep

    def operator_dependency(self):
        actor = self.actor

        async def _dep() -> str:
            return actor

        return _dep


def test_parse_ass_styled_events_extracts_styles_colors_and_positioning() -> None:
    sample_ass = """[Script Info]
Title: Echo Test
PlayResX: 1280
PlayResY: 720

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Noto Sans CJK SC,48,&H0000FF00,&H000000FF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,2,0,2,20,20,30,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:04.50,Default,,0,0,0,,{\\an8\\pos(640,120)\\c&H000000FF&\\fs56}第一行\\N{\\i1}斜体特写{\\i0}
"""
    parsed = parse_ass_styled_events(sample_ass.encode("utf-8"))
    assert parsed["play_res_x"] == 1280
    assert parsed["play_res_y"] == 720
    assert parsed["styles"]["Default"]["primary_color"] == "#00ff00"
    assert len(parsed["events"]) == 1
    ev = parsed["events"][0]
    assert ev["start"] == 1.0
    assert ev["end"] == 4.5
    assert ev["alignment"] == 8
    assert ev["pos"] == [640.0, 120.0]
    # BGR &H000000FF& -> RGB #ff0000
    assert ev["color"] == "#ff0000"
    assert ev["fontsize"] == 56
    assert "{" not in ev["text"]
    assert "第一行\n斜体特写" == ev["text"]


def test_cinema_subtitle_ass_json_endpoint_and_rejects_non_ass(tmp_path: Path) -> None:
    media_root = tmp_path / "nas"
    media_root.mkdir()
    (media_root / "demo.mp4").write_bytes(b"\x00\x00\x00\x18ftypmp42")
    (media_root / "demo.zh.ass").write_text(
        """[Script Info]
PlayResX: 1920
PlayResY: 1080
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.50,0:00:02.50,Default,,0,0,0,,你好世界
""",
        encoding="utf-8",
    )
    (media_root / "demo.en.srt").write_text("1\n00:00:00,500 --> 00:00:02,000\nHello\n", encoding="utf-8")

    store = CinemaStateStore(tmp_path / "cinema_state.json")
    service = CinemaLibraryService(store=store, nas_root=media_root)
    catalog = asyncio.run(service.build_catalog(actor_id="test-actor", auto_scrape=False))
    ass_subs = [
        s
        for item in catalog["items"]
        for s in item.get("subtitles", [])
        if s.get("format") == "ass"
    ]
    assert len(ass_subs) == 1
    assert ass_subs[0]["styled_url"].endswith("&format=ass-json")

    class _AllowPolicy:
        def scope_for_actor(self, actor: str) -> DataAccessScope:
            return DataAccessScope.unrestricted(actor)

    app = FastAPI()
    app.include_router(
        create_cinema_router(
            service=service,
            authenticator=_StubAuth(),  # type: ignore[arg-type]
            data_access=_AllowPolicy(),  # type: ignore[arg-type]
        )
    )
    client = TestClient(app)

    res = client.get("/api/appliance/cinema/subtitles", params={"path": "demo.zh.ass", "format": "ass-json"})
    assert res.status_code == 200
    body = res.json()
    assert body["format"] == "ass-json"
    assert body["events"][0]["text"] == "你好世界"

    bad = client.get("/api/appliance/cinema/subtitles", params={"path": "demo.en.srt", "format": "ass-json"})
    assert bad.status_code == 400


def test_tv_os_profiles_scenes_ssrf_commands_and_frame_snapshots(tmp_path: Path) -> None:
    service = TVOSService(tmp_path)
    app = FastAPI()
    app.include_router(
        create_tv_os_router(service=service, authenticator=_StubAuth())  # type: ignore[arg-type]
    )
    client = TestClient(app)

    state_res = client.get("/api/appliance/tv-os/state")
    assert state_res.status_code == 200
    state = state_res.json()
    assert state["active_profile"] == "owner"
    assert {p["id"] for p in state["profiles"]} == {"owner", "elder", "kids"}
    assert {s["id"] for s in state["scenes"]} == {"cinema", "bright", "night"}

    # Switch profile & persist across reload
    prof_res = client.put(
        "/api/appliance/tv-os/profile",
        json={"profile_id": "elder", "large_text": True, "voice_tts": True},
    )
    assert prof_res.status_code == 200
    assert prof_res.json()["active_profile"] == "elder"
    reloaded = TVOSService(tmp_path)
    assert reloaded.get_state()["active_profile"] == "elder"

    # SSRF guard blocks metadata IP & credentials, allows LAN smart-home hub
    blocked = client.put(
        "/api/appliance/tv-os/scenes/cinema",
        json={"webhook_url": "http://169.254.169.254/latest/meta-data"},
    )
    assert blocked.status_code == 400

    blocked_cred = client.put(
        "/api/appliance/tv-os/scenes/cinema",
        json={"webhook_url": "http://user:pass@192.168.1.20:8123/api/webhook/cinema"},
    )
    assert blocked_cred.status_code == 400

    saved = client.put(
        "/api/appliance/tv-os/scenes/cinema",
        json={
            "webhook_url": "http://192.168.1.20:8123/api/webhook/cinema",
            "webhook_token": "secret-ha-token",
            "display_brightness": 35,
            "auto_on_play": True,
        },
    )
    assert saved.status_code == 200
    scene_json = saved.json()["scene"]
    assert scene_json["has_webhook_token"] is True
    assert "webhook_token" not in scene_json

    captured_requests: list[tuple[str, str, str | None]] = []

    def _handler(req: httpx.Request) -> httpx.Response:
        captured_requests.append((req.method, str(req.url), req.headers.get("authorization")))
        return httpx.Response(200, json={"ok": True})

    mock_client = httpx.AsyncClient(transport=httpx.MockTransport(_handler))
    try:
        trig = asyncio.run(service.trigger_scene("cinema", client=mock_client))
    finally:
        asyncio.run(mock_client.aclose())
    assert trig["ok"] is True
    assert trig["webhook"] == {"configured": True, "ok": True, "status_code": 200, "error": None}
    assert captured_requests == [
        ("POST", "http://192.168.1.20:8123/api/webhook/cinema", "Bearer secret-ha-token")
    ]

    # Command bus enqueue & poll
    cmd_res = client.post(
        "/api/appliance/tv-os/command",
        json={"type": "player.seek_by", "payload": {"deltaSeconds": 30}},
    )
    assert cmd_res.status_code == 200
    seq = cmd_res.json()["command"]["seq"]

    pending = client.get("/api/appliance/tv-os/commands/pending", params={"since_seq": 0})
    assert pending.status_code == 200
    assert pending.json()["commands"][0]["type"] == "player.seek_by"
    assert pending.json()["latest_seq"] == seq

    empty_pending = client.get("/api/appliance/tv-os/commands/pending", params={"since_seq": seq})
    assert empty_pending.json()["commands"] == []

    # Frame snapshot validation & LRU cap
    bad_snap = client.post(
        "/api/appliance/tv-os/frame-snapshot",
        json={"data_url": "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="},
    )
    assert bad_snap.status_code == 400

    fake_jpeg = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"
    jpeg_b64 = base64.b64encode(fake_jpeg).decode("ascii")
    ok_snap = client.post(
        "/api/appliance/tv-os/frame-snapshot",
        json={
            "data_url": f"data:image/jpeg;base64,{jpeg_b64}",
            "media_title": "Sintel",
            "position_seconds": 124.5,
            "subtitle_cue": "Where are you?",
        },
    )
    assert ok_snap.status_code == 200
    snap = ok_snap.json()["snapshot"]
    assert Path(snap["path"]).is_file()

    fetch_snap = client.get(snap["preview_url"])
    assert fetch_snap.status_code == 200
    assert fetch_snap.content == fake_jpeg

    # Builtin registry preserves 27-item default while exposing TV capabilities when enabled
    assert len(build_builtin_registry()) == 27
    with_tv = build_builtin_registry(include_tv=True)
    tv_ids = {cap.id for cap in with_tv.list() if cap.id.startswith("tv.")}
    assert tv_ids == {"tv.state.read", "tv.command.dispatch", "tv.scene.trigger", "tv.profile.switch"}
