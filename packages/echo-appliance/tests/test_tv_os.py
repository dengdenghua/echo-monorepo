"""Unit & FastAPI integration tests for ECHO TV OS profiles, smart scenes, ASS JSON subtitles, and X-Ray snapshots."""

from __future__ import annotations

import asyncio
import base64
import socket
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from appliance.capabilities import build_builtin_registry
from appliance.cinema import CinemaLibraryService, CinemaStateStore, create_cinema_router
from appliance.cinema.parser import parse_ass_styled_events
from appliance.data_access import DataAccessScope
from appliance.security import ApplianceAuthenticator
from appliance.tv_os import TVOSService, create_tv_os_router
from fastapi import FastAPI
from fastapi.testclient import TestClient
from runtime.safety.auth.identity import encode_jwt_hs256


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


_TV = "/api/appliance/tv-os"
_HANDOFF = {"handoffId": "handoff-1", "title": "Review", "threadId": "thread-1"}
_JWT_SECRET = "test-tv-handoff-" * 4


def _tv_headers(actor: str) -> dict[str, str]:
    token = encode_jwt_hs256({"sub": actor, "exp": 9_999_999_999, "iat": 0}, secret=_JWT_SECRET)
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def handoff_app(tmp_path: Path) -> tuple[FastAPI, TVOSService]:
    service = TVOSService(tmp_path)
    app = FastAPI()
    app.include_router(
        create_tv_os_router(service=service, authenticator=ApplianceAuthenticator(_JWT_SECRET))
    )
    return app, service


def test_handoff_delivered_between_clients_and_acknowledged_once(handoff_app):
    app, _ = handoff_app
    with (
        TestClient(app, headers=_tv_headers("alice")) as desktop,
        TestClient(app, headers=_tv_headers("alice")) as tv,
        TestClient(app, headers=_tv_headers("bob")) as other,
    ):
        queued = desktop.post(f"{_TV}/handoffs", json={**_HANDOFF, "title": "  Review  "})
        assert queued.status_code == 200, queued.text
        command = queued.json()["command"]
        assert command["type"] == "workspace.handoff"
        assert command["payload"] == _HANDOFF
        receipt = f"{_TV}/commands/{command['id']}/receipt"
        pending = f"{_TV}/commands/pending"
        assert other.get(pending).json()["commands"] == []
        for response in (other.get(receipt), other.post(receipt)):
            assert response.status_code == 404
            assert response.json() == {"detail": "handoff not found"}
        assert desktop.get(receipt).json() == {"ok": True, "received": False}
        assert tv.get(pending).json() == {"commands": [command], "latest_seq": command["seq"]}
        for response in (tv.post(receipt), tv.post(receipt), desktop.get(receipt)):
            assert response.json() == {"ok": True, "received": True}
            assert response.headers["cache-control"] == "no-store"
        assert tv.get(pending).json() == {"commands": [], "latest_seq": command["seq"]}
        assert other.get(receipt).status_code == 404


def test_handoff_publishes_prompt_only_to_subscribers_of_same_actor(handoff_app):
    app, service = handoff_app
    payload = {**_HANDOFF, "threadId": None, "prompt": "  继续整理\n第二部分"}

    async def observe() -> None:
        loop = asyncio.get_running_loop()
        alice = service.subscribe_events(actor="alice", loop=loop)
        bob = service.subscribe_events(actor="bob", loop=loop)
        try:
            with TestClient(app, headers=_tv_headers("alice")) as desktop:
                command = desktop.post(f"{_TV}/handoffs", json=payload).json()["command"]
            assert command["payload"] == payload
            assert await asyncio.wait_for(alice.get(), timeout=2) == {
                "event": "command",
                "data": {"command": command, "latest_seq": command["seq"]},
            }
            assert bob.empty()
        finally:
            service.unsubscribe_events(alice)
            service.unsubscribe_events(bob)

    asyncio.run(observe())


def test_handoff_is_unavailable_to_generic_remote_and_unauthenticated_callers(handoff_app):
    app, service = handoff_app
    command = {"type": "workspace.handoff", "payload": _HANDOFF}
    session = service.create_remote_session(actor="alice", port=13000)
    with TestClient(app) as client:
        client.headers["X-TV-Remote-Token"] = session["token"]
        assert client.post(f"{_TV}/remote/dispatch", json=command).status_code == 400
        assert client.post(f"{_TV}/handoffs", json=_HANDOFF).status_code == 401
        assert client.get(f"{_TV}/commands/id/receipt").status_code == 401
        assert client.post(f"{_TV}/commands/id/receipt").status_code == 401
        client.headers.update(_tv_headers("alice"))
        assert client.post(f"{_TV}/command", json=command).status_code == 400
        with pytest.raises(ValueError):
            service.dispatch_paired_device_cast(
                device_id="phone", action_type="workspace.handoff", payload=_HANDOFF
            )
        client.headers.update(_tv_headers("*"))
        assert client.post(f"{_TV}/handoffs", json=_HANDOFF).status_code == 400
        assert service.poll_commands(actor="alice") == {"commands": [], "latest_seq": 0}


def test_handoff_receipt_expires_with_original_command_without_affecting_other_commands(
    handoff_app, monkeypatch
):
    app, _ = handoff_app
    now = 1000.0
    monkeypatch.setattr("appliance.tv_os.service.time", SimpleNamespace(time=lambda: now))
    with TestClient(app, headers=_tv_headers("alice")) as client:
        ordinary = client.post(f"{_TV}/command", json={"type": "player.pause"}).json()["command"]
        old_path = f"{_TV}/commands/{ordinary['id']}/receipt"
        assert client.get(old_path).status_code == 404
        assert client.post(old_path).status_code == 404
        handoff = client.post(f"{_TV}/handoffs", json=_HANDOFF).json()["command"]
        receipt = f"{_TV}/commands/{handoff['id']}/receipt"
        now += 59
        assert client.post(receipt).status_code == 200
        assert client.get(f"{_TV}/commands/pending").json()["commands"] == [ordinary]
        now += 1
        assert client.get(receipt).status_code == 404
        assert client.post(receipt).status_code == 404
        assert client.get(f"{_TV}/commands/pending").json()["commands"] == []


def test_handoff_capacity_eviction_removes_receipt_and_payload(handoff_app):
    app, service = handoff_app
    with TestClient(app, headers=_tv_headers("alice")) as client:
        payload = {
            "handoffId": "h" * 128,
            "threadId": "t" * 256,
            "title": "题" * 160,
            "prompt": "p" * 2000,
        }
        command = client.post(f"{_TV}/handoffs", json=payload).json()["command"]
        assert command["payload"] == payload
        receipt = f"{_TV}/commands/{command['id']}/receipt"
        assert client.post(receipt).status_code == 200
        for _ in range(50):
            service.enqueue_command(actor="alice", action_type="player.pause")
        assert client.get(receipt).status_code == 404
        assert len(client.get(f"{_TV}/commands/pending").json()["commands"]) == 50


@pytest.mark.parametrize(
    "patch",
    [
        {"handoffId": ""},
        {"handoffId": "h" * 129},
        {"handoffId": 42},
        {"title": "  "},
        {"title": "t" * 161},
        {"threadId": ""},
        {"threadId": "  ", "prompt": "continue"},
        {"threadId": "t" * 257},
        {"threadId": None},
        {"threadId": None, "prompt": " \n"},
        {"prompt": "p" * 2001},
        {"prompt": None},
        {"prompt": ["unexpected"]},
        {"actor": "bob"},
    ],
)
def test_invalid_handoff_payload_never_enters_queue(handoff_app, patch):
    app, service = handoff_app
    with TestClient(app, headers=_tv_headers("alice")) as client:
        response = client.post(f"{_TV}/handoffs", json={**_HANDOFF, **patch})
        assert response.status_code == 422
    assert service.poll_commands(actor="alice") == {"commands": [], "latest_seq": 0}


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
Dialogue: 0,0:00:01.00,0:00:04.50,Default,,0,0,0,,{\\an8\\pos(640,120)\\c&H000000FF&\\3c&H00FFFFFF&\\bord3\\shad2\\frz-12\\fad(200,300)\\fs56}第一行\\N{\\i1}斜体特写{\\i0}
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
    assert ev["outline_color"] == "#ffffff"
    assert ev["outline"] == 3.0
    assert ev["shadow"] == 2.0
    assert ev["rotate_z"] == -12.0
    assert ev["fade_in_ms"] == 200
    assert ev["fade_out_ms"] == 300
    assert ev["fontsize"] == 56
    assert "{" not in ev["text"]
    assert ev["text"] == "第一行\n斜体特写"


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
    (media_root / "demo.en.srt").write_text(
        "1\n00:00:00,500 --> 00:00:02,000\nHello\n", encoding="utf-8"
    )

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

    res = client.get(
        "/api/appliance/cinema/subtitles", params={"path": "demo.zh.ass", "format": "ass-json"}
    )
    assert res.status_code == 200
    body = res.json()
    assert body["format"] == "ass-json"
    assert body["events"][0]["text"] == "你好世界"

    bad = client.get(
        "/api/appliance/cinema/subtitles", params={"path": "demo.en.srt", "format": "ass-json"}
    )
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
    assert tv_ids == {
        "tv.state.read",
        "tv.command.dispatch",
        "tv.scene.trigger",
        "tv.profile.switch",
    }


def test_tv_os_pin_automations_ha_remote_voice_and_sse(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    service = TVOSService(tmp_path)
    app = FastAPI()
    app.include_router(
        create_tv_os_router(service=service, authenticator=_StubAuth())  # type: ignore[arg-type]
    )
    client = TestClient(app)

    # 1. Parental PIN hash/verify/clear & state redaction
    bad_pin = client.put("/api/appliance/tv-os/profile/pin", json={"pin": "abc"})
    assert bad_pin.status_code == 400

    set_pin = client.put("/api/appliance/tv-os/profile/pin", json={"pin": "2580"})
    assert set_pin.status_code == 200
    assert set_pin.json()["has_parent_pin"] is True
    assert "parent_pin_hash" not in set_pin.json()

    ok_verify = client.post("/api/appliance/tv-os/profile/verify-parent", json={"pin": "2580"})
    assert ok_verify.json() == {"ok": True, "verified": True}
    bad_verify = client.post("/api/appliance/tv-os/profile/verify-parent", json={"pin": "0000"})
    assert bad_verify.json() == {"ok": False, "verified": False}

    cleared_pin = client.put("/api/appliance/tv-os/profile/pin", json={"pin": None})
    assert cleared_pin.json()["has_parent_pin"] is False

    # 2. Proactive living-room automations
    auto_res = client.put(
        "/api/appliance/tv-os/automations",
        json={
            "night_guard_enabled": True,
            "night_guard_hour": 22,
            "kids_watch_limit_minutes": 30,
            "screensaver_minutes": 3,
        },
    )
    assert auto_res.status_code == 200
    assert TVOSService(tmp_path).get_state()["automations"]["kids_watch_limit_minutes"] == 30

    # 3. LAN Companion Remote session, self-contained HTML, whitelisted dispatch & revocation
    sess_res = client.post("/api/appliance/tv-os/remote/session", json={"port": 13000})
    assert sess_res.status_code == 200
    session = sess_res.json()["session"]
    token = session["token"]

    bad_html = client.get(
        "/api/appliance/tv-os/remote/app", params={"token": "invalid-token-value-xx"}
    )
    assert bad_html.status_code == 401

    ok_html = client.get(session["remote_path"])
    assert ok_html.status_code == 200
    assert ok_html.headers.get("x-frame-options") == "DENY"
    assert "ECHO TV 伴侣遥控" in ok_html.text

    dispatched = client.post(
        "/api/appliance/tv-os/remote/dispatch",
        headers={"X-TV-Remote-Token": token},
        json={"type": "remote.text", "payload": {"text": "沙丘"}},
    )
    assert dispatched.status_code == 200
    assert dispatched.json()["command"]["type"] == "remote.text"

    forbidden_cmd = client.post(
        "/api/appliance/tv-os/remote/dispatch",
        headers={"X-TV-Remote-Token": token},
        json={"type": "profile.switch", "payload": {"profileId": "owner"}},
    )
    assert forbidden_cmd.status_code == 400

    revoked = client.delete("/api/appliance/tv-os/remote/session")
    assert revoked.json()["revoked"] == 1
    after_revoke = client.post(
        "/api/appliance/tv-os/remote/dispatch",
        headers={"X-TV-Remote-Token": token},
        json={"type": "player.pause", "payload": {}},
    )
    assert after_revoke.status_code == 401

    # 4. Home Assistant discovery, entity listing, scene binding & execution
    service.update_ha_config(ha_url="http://192.168.1.50:8123", ha_token="ha-secret")
    assert service.get_state()["smart_home"] == {
        "ha_url": "http://192.168.1.50:8123",
        "has_ha_token": True,
    }
    service.update_scene(
        "cinema",
        ha_actions=[{"domain": "light", "service": "turn_off", "entity_id": "light.living_room"}],
    )

    ha_calls: list[tuple[str, str]] = []
    discovery_auth: dict[str, str | None] = {}

    def _resolve_hub(host, port):
        assert host == "homeassistant.local"
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("192.168.1.51", port))]

    def _ha_handler(req: httpx.Request) -> httpx.Response:
        ha_calls.append((req.method, str(req.url)))
        if req.url.path == "/api/":
            discovery_auth[req.url.host] = req.headers.get("authorization")
            return httpx.Response(200, json={"message": "API running."})
        if req.url.path == "/api/states":
            return httpx.Response(
                200,
                json=[
                    {
                        "entity_id": "light.living_room",
                        "state": "on",
                        "attributes": {"friendly_name": "客厅主灯"},
                    },
                    {"entity_id": "sun.sun", "state": "below_horizon", "attributes": {}},
                ],
            )
        if req.url.path == "/api/services/light/turn_off":
            return httpx.Response(200, json=[])
        return httpx.Response(404)

    ha_client = httpx.AsyncClient(transport=httpx.MockTransport(_ha_handler))
    try:
        with monkeypatch.context() as discovery:
            discovery.setattr(socket, "getaddrinfo", _resolve_hub)
            discovered = asyncio.run(
                service.discover_home_assistant(
                    candidates=["http://192.168.1.50:8123", "http://192.168.1.52:8123"],
                    client=ha_client,
                )
            )
        assert any(hub["url"] == "http://192.168.1.50:8123" for hub in discovered)
        assert discovery_auth["192.168.1.50"] == "Bearer ha-secret"
        assert discovery_auth["homeassistant.local"] is None
        assert discovery_auth["192.168.1.52"] is None

        entities = asyncio.run(service.list_home_assistant_entities(client=ha_client))
        assert entities == [
            {"entity_id": "light.living_room", "domain": "light", "name": "客厅主灯", "state": "on"}
        ]

        trig = asyncio.run(service.trigger_scene("cinema", client=ha_client))
        assert trig["home_assistant"]["executed"] == 1
        assert ("POST", "http://192.168.1.50:8123/api/services/light/turn_off") in ha_calls
    finally:
        asyncio.run(ha_client.aclose())

    # 5. Voice runtime status, SSE one-shot event stream & ffmpeg extract fallback
    voice_res = client.get("/api/appliance/tv-os/voice/status")
    assert voice_res.status_code == 200
    assert "asr_backend" in voice_res.json()

    sse_res = client.get("/api/appliance/tv-os/events", params={"once": "true"})
    assert sse_res.status_code == 200
    assert "event: ready" in sse_res.text

    monkeypatch.setattr("appliance.tv_os.service.shutil.which", lambda _name: None)
    extract_res = client.post(
        "/api/appliance/tv-os/frame-snapshot/extract",
        json={"media_url": "http://127.0.0.1:8000/demo.mp4", "position_seconds": 12.0},
    )
    assert extract_res.status_code == 200
    assert extract_res.json()["ok"] is False
    assert extract_res.json()["available"] is False


def test_tv_os_discover_extract_require_operator_and_ffmpeg_whitelist(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from fastapi import HTTPException

    class _NonOperatorAuth(_StubAuth):
        def operator_dependency(self):
            async def _deny() -> str:
                raise HTTPException(status_code=403, detail="operator required")

            return _deny

    service = TVOSService(tmp_path)
    non_op_app = FastAPI()
    non_op_app.include_router(
        create_tv_os_router(service=service, authenticator=_NonOperatorAuth())  # type: ignore[arg-type]
    )
    non_op_client = TestClient(non_op_app)
    assert (
        non_op_client.post("/api/appliance/tv-os/smart-home/ha/discover", json={}).status_code
        == 403
    )
    assert (
        non_op_client.post(
            "/api/appliance/tv-os/frame-snapshot/extract",
            json={"media_url": "http://127.0.0.1:8000/demo.mp4", "position_seconds": 1.0},
        ).status_code
        == 403
    )

    recorded_args: list[tuple[str, ...]] = []

    class _Proc:
        returncode = 1

        async def communicate(self):
            return b"", b"stub"

    async def _fake_exec(*cmd: str, **_kwargs: object) -> _Proc:
        recorded_args.append(cmd)
        return _Proc()

    monkeypatch.setattr("appliance.tv_os.service.shutil.which", lambda _name: "ffmpeg")
    monkeypatch.setattr("appliance.tv_os.service.asyncio.create_subprocess_exec", _fake_exec)
    res = asyncio.run(
        service.extract_frame_snapshot_ffmpeg(
            actor="local:admin",
            media_url="http://127.0.0.1:8000/demo.mp4",
            auth_header="Bearer secret-should-not-forward",
        )
    )
    assert res["ok"] is False
    assert recorded_args
    cmd = list(recorded_args[0])
    assert "-protocol_whitelist" in cmd
    wl_idx = cmd.index("-protocol_whitelist")
    assert cmd[wl_idx + 1] == "http,https,tcp,tls"
    assert wl_idx < cmd.index("-i")
    assert "-headers" not in cmd
