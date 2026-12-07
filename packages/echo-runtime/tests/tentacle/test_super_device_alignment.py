from __future__ import annotations

import base64
from pathlib import Path
from types import SimpleNamespace

import pytest

from runtime.tentacle.base import ToolResult
from runtime.tentacle.mirror_frames import MirrorFrames
from runtime.tentacle.mobile.screen_relay import FrameType, ScreenRelay, encode_frame_header
from runtime.tentacle.task_workspace import TaskWorkspace


class _DummyDevice:
    def __init__(self, device_id: str) -> None:
        self.tentacle_id = device_id
        self.platform = "android"
        self.is_online = True
        self.brand = "OPPO"
        self.model = "Find X8"


class _DummyPool:
    def __init__(self, device: _DummyDevice) -> None:
        self._dev = device

    def get(self, device_id: str) -> _DummyDevice | None:
        return self._dev if device_id == self._dev.tentacle_id else None

    def all(self) -> list[_DummyDevice]:
        return [self._dev]


@pytest.mark.asyncio
async def test_pcm_audio_bypasses_fps_throttle_and_fast_mirror_frames() -> None:
    relay = ScreenRelay(max_fps=1)
    received: list[bytes] = []

    class _FakeWs:
        async def send_bytes(self, data: bytes) -> None:
            received.append(data)

    await relay.add_subscriber("phone-01", _FakeWs())
    video_frame = encode_frame_header("phone-01", FrameType.JPEG, 0) + b"jpeg"
    audio_frame = encode_frame_header("phone-01", FrameType.PCM_AUDIO, 0) + b"\x01\x00\x02\x00"
    await relay.relay_frame("phone-01", video_frame)
    await relay.relay_frame("phone-01", video_frame)
    await relay.relay_frame("phone-01", audio_frame)
    assert received == [video_frame, audio_frame]

    frames = MirrorFrames()
    calls = 0

    async def req() -> ToolResult:
        nonlocal calls
        calls += 1
        return ToolResult(call_id=f"c-{calls}", success=True, data='{"jpeg":"ok"}')

    sock = object()
    r1 = await frames.capture("phone-01", sock, {"fast": True}, req, min_interval=0.075)
    r2 = await frames.capture("phone-01", sock, {"fast": True}, req, min_interval=0.075)
    assert r1 is r2
    assert calls == 1


@pytest.mark.asyncio
async def test_task_workspace_superhub_clipboard_and_blob_persistence(tmp_path: Path) -> None:
    coord = SimpleNamespace(pool=_DummyPool(_DummyDevice("phone-01")), device_executor=None)
    ws = TaskWorkspace(coord, tmp_path / "workspace")

    otp_res = await ws.dispatch(
        "clipboard_push",
        {"text": "【招商银行】验证码 619204 切勿泄露"},
        actor="device:phone-01",
        source="phone-01",
    )
    assert otp_res["latest"]["kind"] == "otp"
    assert otp_res["latest"]["otpCode"] == "619204"
    assert otp_res["latest"]["sourceDevice"] == "OPPO Find X8"

    png = b"\x89PNG\r\n\x1a\nAI_HUB_BLOB"
    blob_res = await ws.dispatch(
        "clipboard_push_blob",
        {
            "file_name": "snap.png",
            "mime_type": "image/png",
            "data_base64": base64.b64encode(png).decode("ascii"),
            "note": "手机截图",
        },
        actor="device:phone-01",
        source="phone-01",
    )
    assert blob_res["latest"]["kind"] == "image"
    blob_id = blob_res["latest"]["blobId"]

    ws2 = TaskWorkspace(coord, tmp_path / "workspace")
    snap = await ws2.dispatch("clipboard_get", {}, actor="device:phone-01", source="phone-01")
    assert len(snap["items"]) == 2
    assert snap["latest"]["blobId"] == blob_id
    raw, mime, fname = ws2.clipboard_store.read_clipboard_blob(blob_id)
    assert raw == png
    assert mime == "image/png"
    assert fname == "snap.png"
