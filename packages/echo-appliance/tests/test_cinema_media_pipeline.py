"""Tests for Cinema hardware decode pipeline probe & /pipeline/capabilities route."""

from __future__ import annotations

from pathlib import Path
import subprocess

from fastapi import FastAPI
from fastapi.testclient import TestClient

from appliance.cinema import CinemaLibraryService, CinemaStateStore, create_cinema_router
import appliance.cinema.router_media as router_media_mod


class _StubAuth:
    def dependency(self):
        async def _dep() -> str:
            return "local:admin"

        return _dep

    def operator_dependency(self):
        async def _dep() -> str:
            return "local:admin"

        return _dep


def test_select_transcode_video_encoder_priority() -> None:
    assert router_media_mod.select_transcode_video_encoder(["h264_vaapi", "h264_nvenc"]) == "h264_nvenc"
    assert router_media_mod.select_transcode_video_encoder(["h264_qsv"]) == "h264_qsv"
    assert router_media_mod.select_transcode_video_encoder([]) == "libx264"


def test_pipeline_capabilities_endpoint(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(router_media_mod, "_PIPELINE_CACHE", None)
    monkeypatch.setattr(
        router_media_mod.shutil,
        "which",
        lambda name: f"/usr/bin/{name}" if name in {"ffmpeg", "ffprobe"} else None,
    )
    monkeypatch.setattr(
        router_media_mod.subprocess,
        "run",
        lambda *_a, **_kw: subprocess.CompletedProcess(
            args=["ffmpeg", "-encoders"],
            returncode=0,
            stdout=" V..... h264_vaapi           H.264/AVC (VAAPI)\n",
            stderr="",
        ),
    )

    store = CinemaStateStore(tmp_path / "cinema.json")
    service = CinemaLibraryService(store=store, nas_root=None)
    app = FastAPI()
    app.include_router(create_cinema_router(service=service, authenticator=_StubAuth()))
    client = TestClient(app)

    res = client.get("/api/appliance/cinema/pipeline/capabilities")
    assert res.status_code == 200
    body = res.json()
    assert body["mpv_available"] is False
    assert body["ffmpeg_available"] is True
    assert body["ffprobe_available"] is True
    assert body["hw_encoders"] == ["h264_vaapi"]
    assert body["active_encoder"] == "h264_vaapi"
    assert body["recommended_mode"] == "ffmpeg_hw_transcode"
    assert body["webcodecs_supported_hint"] is True
