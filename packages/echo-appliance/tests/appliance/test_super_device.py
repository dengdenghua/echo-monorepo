"""Tests for ECHO Super Device clipboard bus and TV OS cast/PiP/notice dispatch."""

from __future__ import annotations

import hashlib
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from appliance.approval import HighRiskApprovalService
from appliance.audit import ApplianceAudit
from appliance.device_link import DeviceLinkService, create_device_link_router
from appliance.tv_os.remote_html import render_mobile_remote_html
from appliance.tv_os.service import TVOSService
from runtime.safety.auth.identity import encode_jwt_hs256


def _build_device_link_client(tmp_path: Path) -> TestClient:
    secret = "super-device-test-secret-0123456789abcdef"
    service = DeviceLinkService(data_dir=tmp_path, jwt_secret=secret)
    audit = ApplianceAudit.from_data_dir(tmp_path / "audit", jwt_secret=secret)
    approval = HighRiskApprovalService(
        password_hash=hashlib.sha256(b"super-device-pass").hexdigest(),
        jwt_secret=secret,
        audit=audit,
        boot_nonce=b"d" * 32,
    )
    router = create_device_link_router(
        service,
        jwt_secret=secret,
        approval=approval,
        audit=audit,
    )
    app = FastAPI()
    app.include_router(router)
    token = encode_jwt_hs256(
        {"sub": "local:admin", "iat": 0, "exp": 9_999_999_999},
        secret=secret,
    )
    client = TestClient(app)
    client.headers.update({"Authorization": f"Bearer {token}"})
    return client


def test_cross_device_clipboard_lifecycle(tmp_path: Path) -> None:
    client = _build_device_link_client(tmp_path)

    empty = client.get("/api/appliance/device-link/clipboard")
    assert empty.status_code == 200
    assert empty.json()["latest"] is None
    assert empty.json()["items"] == []

    bad = client.post("/api/appliance/device-link/clipboard", json={"text": "   "})
    assert bad.status_code == 400

    res_url = client.post(
        "/api/appliance/device-link/clipboard",
        json={
            "text": "https://example.com/live/stream.m3u8",
            "sourceDevice": "Find X8",
            "sourcePlatform": "android",
        },
    )
    assert res_url.status_code == 200
    body = res_url.json()
    assert body["latest"]["kind"] == "url"
    assert body["latest"]["sourceDevice"] == "Find X8"
    assert len(body["items"]) == 1

    # Pushing the exact same content updates in place instead of duplicating.
    res_dup = client.post(
        "/api/appliance/device-link/clipboard",
        json={
            "text": "https://example.com/live/stream.m3u8",
            "sourceDevice": "ECHO OS",
            "sourcePlatform": "desktop",
        },
    )
    assert res_dup.status_code == 200
    assert len(res_dup.json()["items"]) == 1
    assert res_dup.json()["latest"]["sourceDevice"] == "ECHO OS"

    res_txt = client.post(
        "/api/appliance/device-link/clipboard",
        json={"text": "核对本月发票报销明细"},
    )
    assert res_txt.status_code == 200
    assert res_txt.json()["latest"]["kind"] == "text"
    assert len(res_txt.json()["items"]) == 2

    cleared = client.delete("/api/appliance/device-link/clipboard")
    assert cleared.status_code == 200
    assert cleared.json()["latest"] is None
    assert cleared.json()["items"] == []


def test_tv_remote_cast_actions_and_mobile_html(tmp_path: Path) -> None:
    tv = TVOSService(data_dir=tmp_path)
    session = tv.create_remote_session(actor="admin", port=13000)
    token = session["token"]

    with pytest.raises(ValueError):
        tv.dispatch_remote_action(
            token=token,
            action_type="cast.media_url",
            payload={"url": "javascript:alert(1)"},
        )

    cmd_media = tv.dispatch_remote_action(
        token=token,
        action_type="cast.media_url",
        payload={"url": "https://video.example.com/movie.mp4", "title": "测试电影"},
    )
    assert cmd_media["type"] == "cast.media_url"
    assert cmd_media["payload"]["url"] == "https://video.example.com/movie.mp4"
    assert cmd_media["payload"]["title"] == "测试电影"

    cmd_pip = tv.dispatch_remote_action(
        token=token,
        action_type="cast.phone_mirror",
        payload={"deviceId": "phone-01", "deviceName": "Echo Phone", "mode": "pip"},
    )
    assert cmd_pip["type"] == "cast.phone_mirror"
    assert cmd_pip["payload"] == {
        "mode": "pip",
        "deviceId": "phone-01",
        "deviceName": "Echo Phone",
    }

    cmd_notice = tv.dispatch_remote_action(
        token=token,
        action_type="cast.notice",
        payload={"title": "来自手机提醒", "body": "快递已到驿站", "sourceDevice": "手机伴侣"},
    )
    assert cmd_notice["type"] == "cast.notice"
    assert cmd_notice["payload"]["body"] == "快递已到驿站"

    html = render_mobile_remote_html(token)
    assert "cast.media_url" in html
    assert "cast.notice" in html
    assert "超级流转" in html


class _DummyDevice:
    def __init__(self, device_id: str, *, brand: str = "OPPO", model: str = "Find X8") -> None:
        self.tentacle_id = device_id
        self.platform = "android"
        self.is_online = True
        self.is_busy = False
        self.meta = {"brand": brand, "model": model}
        self.capabilities = ()


class _DummyPool:
    def __init__(self, device: _DummyDevice) -> None:
        self._devices = {device.tentacle_id: device}

    def get(self, device_id: str) -> _DummyDevice | None:
        return self._devices.get(device_id)

    def all(self) -> list[_DummyDevice]:
        return list(self._devices.values())


class _DummyCoordinator:
    def __init__(self, device: _DummyDevice, root: Path) -> None:
        self.pool = _DummyPool(device)
        self.ws_server = type("_WsServer", (), {"auth_token": "shared-test-token"})()
        self.task_workspace_path = root / "task-workspace"
        self.procedures: dict[str, object] = {}


@pytest.mark.asyncio
async def test_mobile_ws_rpc_and_desktop_http_share_clipboard(tmp_path: Path) -> None:
    from runtime.tentacle.task_workspace import get_task_workspace

    secret = "super-device-test-secret-0123456789abcdef"
    device = _DummyDevice("phone-01", brand="OPPO", model="Find X8")
    coord = _DummyCoordinator(device, tmp_path)
    service = DeviceLinkService(data_dir=tmp_path, jwt_secret=secret, coordinator=coord)
    audit = ApplianceAudit.from_data_dir(tmp_path / "audit", jwt_secret=secret)
    approval = HighRiskApprovalService(
        password_hash=hashlib.sha256(b"super-device-pass").hexdigest(),
        jwt_secret=secret,
        audit=audit,
        boot_nonce=b"d" * 32,
    )
    router = create_device_link_router(
        service,
        jwt_secret=secret,
        approval=approval,
        audit=audit,
    )
    app = FastAPI()
    app.include_router(router)
    token = encode_jwt_hs256(
        {"sub": "local:admin", "iat": 0, "exp": 9_999_999_999},
        secret=secret,
    )
    client = TestClient(app)
    client.headers.update({"Authorization": f"Bearer {token}"})

    pushed = client.post(
        "/api/appliance/device-link/clipboard",
        json={"text": "电脑复制的一段话", "sourceDevice": "ECHO OS", "sourcePlatform": "desktop"},
    )
    assert pushed.status_code == 200

    workspace = get_task_workspace(coord)
    mobile_read = await workspace.dispatch(
        "clipboard_get", {}, actor="device:phone-01", source="phone-01"
    )
    assert mobile_read["latest"]["text"] == "电脑复制的一段话"

    mobile_push = await workspace.dispatch(
        "clipboard_push",
        {"text": "https://example.com/a.mp4"},
        actor="device:phone-01",
        source="phone-01",
    )
    assert mobile_push["latest"]["kind"] == "url"
    assert mobile_push["latest"]["sourceDevice"] == "OPPO Find X8"
    assert mobile_push["latest"]["sourcePlatform"] == "android"

    desktop_read = client.get("/api/appliance/device-link/clipboard")
    assert desktop_read.status_code == 200
    assert desktop_read.json()["latest"]["text"] == "https://example.com/a.mp4"

    await workspace.dispatch("clipboard_clear", {}, actor="device:phone-01", source="phone-01")
    desktop_after_clear = client.get("/api/appliance/device-link/clipboard")
    assert desktop_after_clear.status_code == 200
    assert desktop_after_clear.json()["latest"] is None


@pytest.mark.asyncio
async def test_mobile_ws_rpc_tv_cast_reaches_tv_sse_and_polling(tmp_path: Path) -> None:
    import asyncio
    from runtime.tentacle.task_workspace import get_task_workspace

    secret = "super-device-test-secret-0123456789abcdef"
    device = _DummyDevice("phone-01", brand="OPPO", model="Find X8")
    coord = _DummyCoordinator(device, tmp_path)
    tv = TVOSService(data_dir=tmp_path)
    device_link = DeviceLinkService(data_dir=tmp_path, jwt_secret=secret, coordinator=coord)
    device_link.attach_tv_os_service(tv)

    loop = asyncio.get_running_loop()
    queue = tv.subscribe_events(actor="local:admin", loop=loop)
    try:
        workspace = get_task_workspace(coord)
        mirror_res = await workspace.dispatch(
            "tv_cast",
            {
                "type": "cast.phone_mirror",
                "payload": {"mode": "pip", "deviceId": "spoofed-other"},
            },
            actor="device:phone-01",
            source="phone-01",
        )
        assert mirror_res["ok"] is True
        assert mirror_res["command"]["payload"]["deviceId"] == "phone-01"
        assert mirror_res["command"]["payload"]["deviceName"] == "OPPO Find X8"

        sse_event = await asyncio.wait_for(queue.get(), timeout=1.0)
        assert sse_event["event"] == "command"
        assert sse_event["data"]["command"]["type"] == "cast.phone_mirror"
        assert sse_event["data"]["command"]["payload"]["deviceId"] == "phone-01"

        media_res = await workspace.dispatch(
            "tv_cast",
            {
                "type": "cast.media_url",
                "payload": {"url": "https://example.com/live.m3u8", "title": "手机甩屏"},
            },
            actor="device:phone-01",
            source="phone-01",
        )
        assert media_res["command"]["payload"]["url"] == "https://example.com/live.m3u8"

        with pytest.raises(ValueError):
            await workspace.dispatch(
                "tv_cast",
                {
                    "type": "cast.media_url",
                    "payload": {"url": "javascript:alert(1)"},
                },
                actor="device:phone-01",
                source="phone-01",
            )

        notice_res = await workspace.dispatch(
            "tv_cast",
            {
                "type": "cast.notice",
                "payload": {"title": "手机提醒", "body": "开会了"},
            },
            actor="device:phone-01",
            source="phone-01",
        )
        assert notice_res["command"]["payload"]["sourceDevice"] == "OPPO Find X8"

        polled = tv.poll_commands(actor="local:admin")
        polled_types = [cmd["type"] for cmd in polled["commands"]]
        assert polled_types == ["cast.phone_mirror", "cast.media_url", "cast.notice"]
    finally:
        tv.unsubscribe_events(queue)


def test_clipboard_otp_detection_and_single_item_delete(tmp_path: Path) -> None:
    client = _build_device_link_client(tmp_path)

    first = client.post(
        "/api/appliance/device-link/clipboard",
        json={"text": "普通会议备忘录", "sourceDevice": "ECHO OS", "sourcePlatform": "desktop"},
    )
    assert first.status_code == 200
    first_id = first.json()["latest"]["id"]

    otp = client.post(
        "/api/appliance/device-link/clipboard",
        json={
            "text": "【招商银行】您的登录验证码为 482910，5分钟内有效",
            "sourceDevice": "Find X8",
            "sourcePlatform": "android-otp",
        },
    )
    assert otp.status_code == 200
    otp_body = otp.json()
    assert otp_body["latest"]["kind"] == "otp"
    assert otp_body["latest"]["otpCode"] == "482910"
    assert len(otp_body["items"]) == 2
    otp_id = otp_body["latest"]["id"]

    removed = client.delete(f"/api/appliance/device-link/clipboard/{otp_id}")
    assert removed.status_code == 200
    assert len(removed.json()["items"]) == 1
    assert removed.json()["latest"]["id"] == first_id


@pytest.mark.asyncio
async def test_mirror_frames_fast_min_interval() -> None:
    import time
    from runtime.tentacle.base import ToolResult
    from runtime.tentacle.mirror_frames import MirrorFrames

    frames = MirrorFrames()
    calls = 0

    async def fake_request():
        nonlocal calls
        calls += 1
        return ToolResult(call_id=f"c-{calls}", success=True, data='{"jpeg":"abc"}')

    sock = object()
    r1 = await frames.capture("phone-1", sock, {"fast": True}, fake_request, min_interval=0.075)
    assert r1.success
    assert calls == 1

    # Immediate call within 75ms reuses the cached fast frame.
    r2 = await frames.capture("phone-1", sock, {"fast": True}, fake_request, min_interval=0.075)
    assert r2 is r1
    assert calls == 1

    # Wait 90ms and confirm a fresh frame can be captured without waiting 600ms.
    time.sleep(0.095)
    r3 = await frames.capture("phone-1", sock, {"fast": True}, fake_request, min_interval=0.075)
    assert r3.success
    assert calls == 2


def test_superhub_file_and_image_upload_and_cleanup(tmp_path: Path) -> None:
    client = _build_device_link_client(tmp_path)

    img_res = client.post(
        "/api/appliance/device-link/clipboard/file",
        files={"file": ("screenshot.png", b"\x89PNG\r\n\x1a\nFAKEPNG", "image/png")},
        data={"sourceDevice": "ECHO OS", "sourcePlatform": "desktop", "note": "产品原型截图"},
    )
    assert img_res.status_code == 200
    latest = img_res.json()["latest"]
    assert latest["kind"] == "image"
    assert latest["fileName"] == "screenshot.png"
    assert latest["mimeType"] == "image/png"
    blob_id = latest["blobId"]
    blob_url = latest["blobUrl"]

    blob_get = client.get(blob_url)
    assert blob_get.status_code == 200
    assert blob_get.content == b"\x89PNG\r\n\x1a\nFAKEPNG"
    assert blob_get.headers["content-type"].startswith("image/png")

    doc_res = client.post(
        "/api/appliance/device-link/clipboard/file",
        files={"file": ("notes.txt", b"hello superhub", "text/plain")},
        data={"sourceDevice": "Find X8", "sourcePlatform": "android"},
    )
    assert doc_res.status_code == 200
    assert doc_res.json()["latest"]["kind"] == "file"

    deleted = client.delete(f"/api/appliance/device-link/clipboard/{latest['id']}")
    assert deleted.status_code == 200
    assert client.get(blob_url).status_code == 404
    assert not (tmp_path / "clipboard-blobs" / blob_id).exists()

    cleared = client.delete("/api/appliance/device-link/clipboard")
    assert cleared.status_code == 200
    assert client.get(doc_res.json()["latest"]["blobUrl"]).status_code == 404


def test_clipboard_sse_ready_and_live_updates(tmp_path: Path) -> None:
    import asyncio
    from appliance.device_link import DeviceLinkService

    secret = "super-device-test-secret-0123456789abcdef"
    client = _build_device_link_client(tmp_path)
    client.post(
        "/api/appliance/device-link/clipboard",
        json={"text": "SSE 初始内容", "sourceDevice": "ECHO OS", "sourcePlatform": "desktop"},
    )
    sse_once = client.get("/api/appliance/device-link/clipboard/events?once=1")
    assert sse_once.status_code == 200
    assert "event: ready" in sse_once.text
    assert "SSE 初始内容" in sse_once.text

    async def _verify_live_pubsub() -> None:
        service = DeviceLinkService(data_dir=tmp_path / "live-sse", jwt_secret=secret)
        loop = asyncio.get_running_loop()
        sub = service.subscribe_clipboard_events(loop=loop)
        try:
            service.push_clipboard(
                "local:admin",
                text="实时推送文本",
                source_device="OPPO Find X8",
                source_platform="android",
            )
            msg = await asyncio.wait_for(sub[1].get(), timeout=1.0)
            assert msg["event"] == "clipboard.updated"
            assert msg["data"]["latest"]["text"] == "实时推送文本"
        finally:
            service.unsubscribe_clipboard_events(sub)

    asyncio.run(_verify_live_pubsub())


@pytest.mark.asyncio
async def test_mobile_ws_rpc_cast_privacy_reaches_tv(tmp_path: Path) -> None:
    import asyncio
    from runtime.tentacle.task_workspace import get_task_workspace

    secret = "super-device-test-secret-0123456789abcdef"
    device = _DummyDevice("phone-01", brand="OPPO", model="Find X8")
    coord = _DummyCoordinator(device, tmp_path)
    tv = TVOSService(data_dir=tmp_path)
    device_link = DeviceLinkService(data_dir=tmp_path, jwt_secret=secret, coordinator=coord)
    device_link.attach_tv_os_service(tv)

    loop = asyncio.get_running_loop()
    queue = tv.subscribe_events(actor="local:admin", loop=loop)
    try:
        workspace = get_task_workspace(coord)
        res = await workspace.dispatch(
            "tv_cast",
            {
                "type": "cast.privacy",
                "payload": {
                    "active": True,
                    "packageName": "com.eg.android.AlipayGphone",
                    "appLabel": "支付宝",
                },
            },
            actor="device:phone-01",
            source="phone-01",
        )
        assert res["ok"] is True
        assert res["command"]["payload"]["active"] is True
        assert res["command"]["payload"]["packageName"] == "com.eg.android.AlipayGphone"
        sse_event = await asyncio.wait_for(queue.get(), timeout=1.0)
        assert sse_event["event"] == "command"
        assert sse_event["data"]["command"]["type"] == "cast.privacy"
        assert sse_event["data"]["command"]["payload"]["active"] is True
    finally:
        tv.unsubscribe_events(queue)


@pytest.mark.asyncio
async def test_screen_relay_pcm_audio_bypasses_fps_throttle() -> None:
    from runtime.tentacle.mobile.screen_relay import FrameType, ScreenRelay, encode_frame_header

    relay = ScreenRelay(max_fps=1)
    received: list[bytes] = []

    class _FakeWs:
        async def send_bytes(self, data: bytes) -> None:
            received.append(data)

    ws = _FakeWs()
    await relay.add_subscriber("phone-01", ws)
    video_frame = encode_frame_header("phone-01", FrameType.JPEG, 0) + b"jpeg"
    audio_frame = encode_frame_header("phone-01", FrameType.PCM_AUDIO, 0) + b"\x01\x00\x02\x00"
    await relay.relay_frame("phone-01", video_frame)
    await relay.relay_frame("phone-01", video_frame)  # throttled at 1fps
    await relay.relay_frame("phone-01", audio_frame)  # PCM_AUDIO must pass!
    assert len(received) == 2
    assert received[1] == audio_frame


@pytest.mark.asyncio
async def test_mobile_ws_rpc_clipboard_push_blob_streams_to_desktop_and_sse(tmp_path: Path) -> None:
    import asyncio
    import base64
    from runtime.tentacle.task_workspace import get_task_workspace

    secret = "super-device-test-secret-0123456789abcdef"
    device = _DummyDevice("phone-01", brand="OPPO", model="Find X8")
    coord = _DummyCoordinator(device, tmp_path)
    service = DeviceLinkService(data_dir=tmp_path, jwt_secret=secret, coordinator=coord)
    audit = ApplianceAudit.from_data_dir(tmp_path / "audit", jwt_secret=secret)
    approval = HighRiskApprovalService(
        password_hash=hashlib.sha256(b"super-device-pass").hexdigest(),
        jwt_secret=secret,
        audit=audit,
        boot_nonce=b"e" * 32,
    )
    router = create_device_link_router(
        service,
        jwt_secret=secret,
        approval=approval,
        audit=audit,
    )
    app = FastAPI()
    app.include_router(router)
    token = encode_jwt_hs256(
        {"sub": "local:admin", "iat": 0, "exp": 9_999_999_999},
        secret=secret,
    )
    client = TestClient(app)
    client.headers.update({"Authorization": f"Bearer {token}"})

    loop = asyncio.get_running_loop()
    sub = service.subscribe_clipboard_events(loop=loop)
    try:
        raw_png = b"\x89PNG\r\n\x1a\nMOBILE_PHOTO"
        workspace = get_task_workspace(coord)
        pushed = await workspace.dispatch(
            "clipboard_push_blob",
            {
                "file_name": "snap.png",
                "mime_type": "image/png",
                "data_base64": base64.b64encode(raw_png).decode("ascii"),
                "note": "手机截图",
            },
            actor="device:phone-01",
            source="phone-01",
        )
        latest = pushed["latest"]
        assert latest["kind"] == "image"
        assert latest["sourceDevice"] == "OPPO Find X8"
        assert latest["sourcePlatform"] == "android"

        sse_msg = await asyncio.wait_for(sub[1].get(), timeout=1.0)
        assert sse_msg["event"] == "clipboard.updated"
        assert sse_msg["data"]["latest"]["blobUrl"] == latest["blobUrl"]

        blob_resp = client.get(latest["blobUrl"])
        assert blob_resp.status_code == 200
        assert blob_resp.content == raw_png
    finally:
        service.unsubscribe_clipboard_events(sub)


def test_superhub_persistence_across_restart(tmp_path: Path) -> None:
    secret = "super-device-test-secret-0123456789abcdef"
    svc1 = DeviceLinkService(data_dir=tmp_path, jwt_secret=secret)
    svc1.push_clipboard(
        "local:admin",
        text="重启前保留的一段文本",
        source_device="ECHO OS",
        source_platform="desktop",
    )
    img_res = svc1.push_clipboard_file(
        "local:admin",
        filename="persist.png",
        content_type="image/png",
        data=b"\x89PNG\r\n\x1a\nPERSISTED",
        source_device="OPPO Find X8",
        source_platform="android",
    )
    blob_id = img_res["latest"]["blobId"]

    svc2 = DeviceLinkService(data_dir=tmp_path, jwt_secret=secret)
    snap = svc2.get_clipboard("local:admin")
    assert len(snap["items"]) == 2
    assert snap["latest"]["blobId"] == blob_id
    assert snap["items"][1]["text"] == "重启前保留的一段文本"
    raw, mime, name = svc2.read_clipboard_blob(blob_id)
    assert raw == b"\x89PNG\r\n\x1a\nPERSISTED"
    assert mime == "image/png"
    assert name == "persist.png"
