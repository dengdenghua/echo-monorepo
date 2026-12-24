"""Playback mode planning distinguishing original direct/remux play vs compatible transcode."""

from __future__ import annotations

import json
import shutil
import subprocess
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

from .media_capabilities import select_transcode_video_encoder

_BROWSER_SAFE_CONTAINERS = frozenset({"mp4", "mov", "m4v", "webm"})
_BROWSER_SAFE_VIDEO_CODECS = frozenset({"h264"})
_BROWSER_SAFE_PIX_FMTS = frozenset({"yuv420p", "yuvj420p"})
_BROWSER_SAFE_AUDIO_CODECS = frozenset({"aac", "mp3", "opus"})
_MP4_COPY_AUDIO_CODECS = frozenset({"aac", "mp3"})
_HDR_TRANSFERS = frozenset({"smpte2084", "arib-std-b67"})

_PROBE_CACHE: dict[tuple[str, int], dict[str, Any]] = {}
_PROBE_CACHE_LOCK = threading.Lock()


def probe_media_streams(
    target: str,
    *,
    ffprobe_bin: str | None = None,
    run_fn: Callable[..., subprocess.CompletedProcess[str]] = subprocess.run,
) -> dict[str, Any]:
    """Inspect video/audio streams via ffprobe with mtime caching for local files."""
    resolved_bin = ffprobe_bin if ffprobe_bin is not None else shutil.which("ffprobe")
    cache_key: tuple[str, int] | None = None
    target_path = Path(target)
    if target and not target.startswith(("http://", "https://")) and target_path.is_file():
        try:
            cache_key = (str(target_path.resolve()), int(target_path.stat().st_mtime_ns))
        except OSError:
            cache_key = None

    if cache_key is not None:
        with _PROBE_CACHE_LOCK:
            cached = _PROBE_CACHE.get(cache_key)
            if cached is not None:
                return dict(cached)

    empty: dict[str, Any] = {
        "probed": False,
        "container": target_path.suffix.lstrip(".").lower() if target else "",
        "video_codec": "",
        "pix_fmt": "",
        "bit_depth": 8,
        "color_transfer": "",
        "is_hdr": False,
        "width": 0,
        "height": 0,
        "audio_codec": "",
        "audio_channels": 0,
    }
    if not resolved_bin:
        return empty

    try:
        proc = run_fn(
            [
                resolved_bin,
                "-v",
                "quiet",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                target,
            ],
            capture_output=True,
            text=True,
            timeout=4,
            check=False,
        )
        if proc.returncode != 0 or not proc.stdout:
            return empty
        data = json.loads(proc.stdout)
    except Exception:  # noqa: BLE001
        return empty

    fmt_name = str((data.get("format") or {}).get("format_name") or "").lower()
    container = target_path.suffix.lstrip(".").lower() or (fmt_name.split(",")[0] if fmt_name else "")
    video_stream = next(
        (s for s in (data.get("streams") or []) if str(s.get("codec_type") or "").lower() == "video"),
        None,
    )
    audio_stream = next(
        (s for s in (data.get("streams") or []) if str(s.get("codec_type") or "").lower() == "audio"),
        None,
    )
    pix_fmt = str((video_stream or {}).get("pix_fmt") or "").lower()
    transfer = str((video_stream or {}).get("color_transfer") or "").lower()
    bit_depth = 10 if any(tag in pix_fmt for tag in ("10", "p010")) else (12 if "12" in pix_fmt else 8)
    result = {
        "probed": True,
        "container": container,
        "video_codec": str((video_stream or {}).get("codec_name") or "").lower(),
        "pix_fmt": pix_fmt,
        "bit_depth": bit_depth,
        "color_transfer": transfer,
        "is_hdr": transfer in _HDR_TRANSFERS or bit_depth > 8 and "bt2020" in str((video_stream or {}).get("color_primaries") or "").lower(),
        "width": int((video_stream or {}).get("width") or 0),
        "height": int((video_stream or {}).get("height") or 0),
        "audio_codec": str((audio_stream or {}).get("codec_name") or "").lower(),
        "audio_channels": int((audio_stream or {}).get("channels") or 0),
    }
    if cache_key is not None:
        with _PROBE_CACHE_LOCK:
            if len(_PROBE_CACHE) > 2048:
                _PROBE_CACHE.clear()
            _PROBE_CACHE[cache_key] = dict(result)
    return result


def plan_playback_strategy(
    media_info: dict[str, Any],
    *,
    client: str = "browser",
    requested_mode: str = "auto",
    pipeline_caps: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Produce a clear original-vs-compatible playback plan grounded in probed streams & hardware."""
    caps = pipeline_caps or {}
    hw_encoders = list(caps.get("hw_encoders") or [])
    selected_encoder = select_transcode_video_encoder(hw_encoders)
    container = str(media_info.get("container") or "").lower()
    vcodec = str(media_info.get("video_codec") or "").lower()
    pix_fmt = str(media_info.get("pix_fmt") or "").lower()
    acodec = str(media_info.get("audio_codec") or "").lower()
    achannels = int(media_info.get("audio_channels") or 0)
    is_hdr = bool(media_info.get("is_hdr"))
    probed = bool(media_info.get("probed"))

    summary = {
        "container": container,
        "video_codec": vcodec,
        "audio_codec": acodec,
        "audio_channels": achannels,
        "is_hdr": is_hdr,
        "width": int(media_info.get("width") or 0),
        "height": int(media_info.get("height") or 0),
    }

    if client == "mpv" and caps.get("mpv_available"):
        hdr_ok = bool(caps.get("hdr_passthrough_supported"))
        audio_ok = bool(caps.get("audio_passthrough_supported"))
        reasons = ["mpv_direct_play"]
        if is_hdr and not hdr_ok:
            reasons.append("hdr_tone_mapped_to_sdr")
        if achannels > 2 and not audio_ok:
            reasons.append("surround_downmixed_by_sink")
        return {
            "mode": "direct_play",
            "quality_tier": "original",
            "label": "原画直出",
            "video_action": "direct",
            "audio_action": "direct",
            "video_encoder": "none",
            "hdr_preserved": bool(is_hdr and hdr_ok),
            "surround_preserved": bool(achannels > 2 and audio_ok),
            "reasons": reasons,
            "stream_summary": summary,
        }

    if requested_mode == "compat":
        return {
            "mode": "compat_transcode",
            "quality_tier": "compatible",
            "label": "兼容转码 (H.264 · 双声道)",
            "video_action": "transcode",
            "audio_action": "transcode_aac_2ch",
            "video_encoder": selected_encoder,
            "hdr_preserved": False,
            "surround_preserved": False,
            "reasons": ["forced_compatible_transcode"],
            "stream_summary": summary,
        }

    v_safe = (
        vcodec in _BROWSER_SAFE_VIDEO_CODECS
        and (not pix_fmt or pix_fmt in _BROWSER_SAFE_PIX_FMTS)
        and not is_hdr
    )
    a_safe = (not acodec or acodec in _BROWSER_SAFE_AUDIO_CODECS) and achannels <= 2
    container_safe = container in _BROWSER_SAFE_CONTAINERS

    if probed and requested_mode == "auto" and v_safe and a_safe and container_safe:
        return {
            "mode": "direct_play",
            "quality_tier": "original",
            "label": "原画直出",
            "video_action": "direct",
            "audio_action": "direct",
            "video_encoder": "none",
            "hdr_preserved": False,
            "surround_preserved": False,
            "reasons": ["browser_native_direct_play"],
            "stream_summary": summary,
        }

    if (requested_mode == "remux" and (not probed or v_safe)) or (probed and v_safe):
        audio_can_copy = acodec in _MP4_COPY_AUDIO_CODECS and achannels <= 2
        reasons = ["lossless_video_remux"]
        if not audio_can_copy and acodec:
            reasons.append("audio_transcoded_to_aac_2ch")
        return {
            "mode": "remux",
            "quality_tier": "original",
            "label": "原画重封装",
            "video_action": "copy",
            "audio_action": "copy" if audio_can_copy else "transcode_aac_2ch",
            "video_encoder": "copy",
            "hdr_preserved": False,
            "surround_preserved": False,
            "reasons": reasons,
            "stream_summary": summary,
        }

    reasons = []
    if not probed:
        reasons.append("stream_unprobed_compat_fallback")
    else:
        if vcodec not in _BROWSER_SAFE_VIDEO_CODECS:
            reasons.append(f"video_codec_{vcodec or 'unknown'}_requires_h264")
        if is_hdr or (pix_fmt and pix_fmt not in _BROWSER_SAFE_PIX_FMTS):
            reasons.append("hdr_or_high_bit_depth_requires_8bit_yuv420p")
        if achannels > 2 or (acodec and acodec not in _BROWSER_SAFE_AUDIO_CODECS):
            reasons.append("audio_requires_aac_2ch")

    return {
        "mode": "compat_transcode",
        "quality_tier": "compatible",
        "label": "兼容转码 (H.264 · 双声道)",
        "video_action": "transcode",
        "audio_action": "transcode_aac_2ch",
        "video_encoder": selected_encoder,
        "hdr_preserved": False,
        "surround_preserved": False,
        "reasons": reasons,
        "stream_summary": summary,
    }


def build_ffmpeg_stream_args(
    *,
    ffmpeg_bin: str,
    input_target: str,
    start: float,
    stdin_mode: bool,
    plan: dict[str, Any],
) -> list[str]:
    """Build ffmpeg command honoring remux (``-c:v copy``) or selected HW/SW H.264 encoder."""
    cmd = [ffmpeg_bin, "-hide_banner", "-loglevel", "error"]
    if start > 0 and not stdin_mode:
        cmd.extend(["-ss", f"{start:.2f}"])
    cmd.extend(["-i", "pipe:0" if stdin_mode else input_target])

    if plan.get("video_action") == "copy":
        cmd.extend(["-c:v", "copy"])
    else:
        encoder = str(plan.get("video_encoder") or "libx264")
        cmd.extend(["-c:v", encoder])
        if encoder == "libx264":
            cmd.extend(["-preset", "veryfast", "-pix_fmt", "yuv420p"])
        elif encoder == "h264_nvenc":
            cmd.extend(["-preset", "p4", "-pix_fmt", "yuv420p"])
        elif encoder == "h264_rkmpp":
            cmd.extend(["-qp_init", "23", "-pix_fmt", "yuv420p"])
        elif encoder == "h264_vaapi":
            cmd.extend(["-vf", "format=nv12,hwupload"])
        else:
            cmd.extend(["-pix_fmt", "yuv420p"])

    if plan.get("audio_action") == "copy":
        cmd.extend(["-c:a", "copy"])
    else:
        cmd.extend(["-c:a", "aac", "-b:a", "192k", "-ac", "2"])

    cmd.extend(
        [
            "-movflags",
            "frag_keyframe+empty_moov+default_base_moof",
            "-f",
            "mp4",
            "pipe:1",
        ]
    )
    return cmd


__all__ = [
    "build_ffmpeg_stream_args",
    "plan_playback_strategy",
    "probe_media_streams",
]
