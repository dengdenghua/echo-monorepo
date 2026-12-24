"""Tests for Workstreams 3 & 4: real HW/HDR/passthrough probing & original vs compatible playback."""

from __future__ import annotations

import json
from pathlib import Path
import subprocess

from fastapi import FastAPI
from fastapi.testclient import TestClient

from appliance.cinema import CinemaLibraryService, CinemaStateStore, create_cinema_router
from appliance.cinema.media_capabilities import (
    probe_audio_passthrough,
    probe_full_media_pipeline,
    probe_hdr_output,
    probe_hw_decode,
    select_transcode_video_encoder,
)
from appliance.cinema.playback_plan import (
    build_ffmpeg_stream_args,
    plan_playback_strategy,
    probe_media_streams,
)


class _StubAuth:
    def dependency(self):
        async def _dep() -> str:
            return "local:admin"

        return _dep

    def operator_dependency(self):
        async def _dep() -> str:
            return "local:admin"

        return _dep


def _build_hdr10_edid() -> bytes:
    """Create minimal 256-byte EDID with CTA-861 HDR Static Metadata block signaling HDR10 + HLG."""
    base = bytearray(128)
    ext = bytearray(128)
    ext[0] = 0x02  # CTA-861 tag
    ext[1] = 0x03
    ext[2] = 0x09  # DTD starts right after our 5-byte extended data block (bytes 4..8)
    ext[4] = (7 << 5) | 3  # extended tag, length 3
    ext[5] = 0x06  # HDR Static Metadata Data Block
    ext[6] = 0x0C  # EOTF bits: HDR10 (0x04) + HLG (0x08)
    ext[7] = 0x01
    return bytes(base + ext)


def test_mpv_alone_does_not_claim_hw_decode_hdr_or_passthrough(tmp_path: Path) -> None:
    report = probe_full_media_pipeline(
        which_fn=lambda name: "/usr/bin/mpv" if name == "mpv" else None,
        run_fn=lambda *_a, **_kw: subprocess.CompletedProcess([], 0, stdout="", stderr=""),
        platform_name="linux",
        dev_root=tmp_path / "empty_dev",
        sysfs_root=tmp_path / "empty_sys",
        proc_root=tmp_path / "empty_proc",
    )
    assert report["mpv_available"] is True
    assert report["hw_decode"]["supported"] is False
    assert report["hdr_output"]["supported"] is False
    assert report["audio_passthrough"]["supported"] is False
    assert report["hdr_passthrough_supported"] is False
    assert report["audio_passthrough_supported"] is False
    assert report["recommended_mode"] == "mpv_software"


def test_real_linux_hdr_edid_alsa_eld_and_rkmpp_detection(tmp_path: Path) -> None:
    dev = tmp_path / "dev"
    dev.mkdir()
    (dev / "mpp_service").write_text("", encoding="utf-8")

    conn = tmp_path / "sys/class/drm/card0-HDMI-A-1"
    conn.mkdir(parents=True)
    (conn / "status").write_text("connected\n", encoding="utf-8")
    (conn / "edid").write_bytes(_build_hdr10_edid())

    asound = tmp_path / "proc/asound/card0"
    asound.mkdir(parents=True)
    (asound / "eld#0.0").write_text(
        "monitor_present\t\t1\ncoding_type\t\t= AC-3\ncoding_type\t\t= E-AC-3\ncoding_type\t\t= MLP\n",
        encoding="utf-8",
    )

    hw = probe_hw_decode(platform_name="linux", dev_root=dev)
    hdr = probe_hdr_output(platform_name="linux", sysfs_root=tmp_path / "sys")
    aud = probe_audio_passthrough(platform_name="linux", proc_root=tmp_path / "proc")

    assert hw["supported"] is True
    assert "rkmpp" in hw["backends"]
    assert hdr["supported"] is True
    assert "HDR10" in hdr["formats"]
    assert "HLG" in hdr["formats"]
    assert aud["supported"] is True
    assert aud["codecs"] == ["AC-3", "E-AC-3", "TrueHD"]
    assert select_transcode_video_encoder(["h264_vaapi", "h264_rkmpp"]) == "h264_rkmpp"


def test_playback_plan_distinguishes_direct_remux_and_compat_transcode(tmp_path: Path) -> None:
    # 1. MP4 H.264 8-bit AAC 2ch -> direct_play (original)
    direct = plan_playback_strategy(
        {
            "probed": True,
            "container": "mp4",
            "video_codec": "h264",
            "pix_fmt": "yuv420p",
            "is_hdr": False,
            "audio_codec": "aac",
            "audio_channels": 2,
        },
        client="browser",
        pipeline_caps={"hw_encoders": ["h264_rkmpp"]},
    )
    assert direct["mode"] == "direct_play"
    assert direct["quality_tier"] == "original"
    assert direct["label"] == "原画直出"

    # 2. MKV H.264 8-bit AAC 2ch -> remux (-c:v copy, original)
    remux = plan_playback_strategy(
        {
            "probed": True,
            "container": "mkv",
            "video_codec": "h264",
            "pix_fmt": "yuv420p",
            "is_hdr": False,
            "audio_codec": "aac",
            "audio_channels": 2,
        },
        client="browser",
        pipeline_caps={"hw_encoders": ["h264_rkmpp"]},
    )
    assert remux["mode"] == "remux"
    assert remux["quality_tier"] == "original"
    remux_args = build_ffmpeg_stream_args(
        ffmpeg_bin="ffmpeg", input_target="in.mkv", start=0.0, stdin_mode=False, plan=remux
    )
    assert remux_args[remux_args.index("-c:v") + 1] == "copy"
    assert remux_args[remux_args.index("-c:a") + 1] == "copy"

    # 3. MKV HEVC 10-bit HDR TrueHD 7.1 -> compat_transcode using HW encoder h264_rkmpp
    compat = plan_playback_strategy(
        {
            "probed": True,
            "container": "mkv",
            "video_codec": "hevc",
            "pix_fmt": "yuv420p10le",
            "is_hdr": True,
            "audio_codec": "truehd",
            "audio_channels": 8,
        },
        client="browser",
        pipeline_caps={"hw_encoders": ["h264_rkmpp"]},
    )
    assert compat["mode"] == "compat_transcode"
    assert compat["quality_tier"] == "compatible"
    assert compat["video_encoder"] == "h264_rkmpp"
    assert compat["hdr_preserved"] is False
    assert compat["surround_preserved"] is False
    compat_args = build_ffmpeg_stream_args(
        ffmpeg_bin="ffmpeg", input_target="in.mkv", start=0.0, stdin_mode=False, plan=compat
    )
    assert compat_args[compat_args.index("-c:v") + 1] == "h264_rkmpp"
    assert compat_args[compat_args.index("-ac") + 1] == "2"

    # Verify probe_media_streams & /playback-plan endpoint
    media_root = tmp_path / "nas"
    media_root.mkdir()
    sample = media_root / "dune.mkv"
    sample.write_bytes(b"FAKE")

    probe_json = json.dumps(
        {
            "format": {"format_name": "matroska,webm"},
            "streams": [
                {"codec_type": "video", "codec_name": "hevc", "pix_fmt": "yuv420p10le", "color_transfer": "smpte2084", "width": 3840, "height": 2160},
                {"codec_type": "audio", "codec_name": "truehd", "channels": 8},
            ],
        }
    )
    parsed = probe_media_streams(
        str(sample),
        ffprobe_bin="ffprobe",
        run_fn=lambda *_a, **_kw: subprocess.CompletedProcess([], 0, stdout=probe_json, stderr=""),
    )
    assert parsed["probed"] is True
    assert parsed["is_hdr"] is True
    assert parsed["audio_channels"] == 8

    store = CinemaStateStore(tmp_path / "cinema.json")
    service = CinemaLibraryService(store=store, nas_root=media_root)
    app = FastAPI()
    app.include_router(create_cinema_router(service=service, authenticator=_StubAuth()))
    client = TestClient(app)
    res = client.get("/api/appliance/cinema/playback-plan", params={"path": "dune.mkv"})
    assert res.status_code == 200
    assert res.json()["mode"] in {"direct_play", "remux", "compat_transcode"}
    assert res.json()["quality_tier"] in {"original", "compatible"}
