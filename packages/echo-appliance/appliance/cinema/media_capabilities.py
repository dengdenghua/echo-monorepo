"""Truthful hardware decode, HDR display output, and compressed audio passthrough probing."""

from __future__ import annotations

import platform
import re
import shutil
import subprocess
from collections.abc import Callable
from pathlib import Path
from typing import Any

_HW_ENCODER_PRIORITY = (
    "h264_nvenc",
    "h264_rkmpp",
    "h264_qsv",
    "h264_vaapi",
    "h264_videotoolbox",
)
_AUDIO_BITSTREAM_RE = re.compile(
    r"coding_type\s*=\s*(AC-3|E-AC-3|DTS-HD|DTS|MLP|TrueHD)",
    re.IGNORECASE,
)


def select_transcode_video_encoder(hw_encoders: list[str] | tuple[str, ...]) -> str:
    """Choose highest-priority hardware encoder when present, else software libx264."""
    available = {str(enc).strip() for enc in hw_encoders}
    for candidate in _HW_ENCODER_PRIORITY:
        if candidate in available:
            return candidate
    return "libx264"


def _parse_edid_hdr_formats(edid_bytes: bytes) -> list[str]:
    """Scan CTA-861 HDR Static Metadata Data Block (extended tag 0x06) inside raw EDID bytes."""
    formats: list[str] = []
    # Header extensions start at byte 128 in 128-byte blocks.
    offset = 128
    while offset + 128 <= len(edid_bytes):
        block = edid_bytes[offset : offset + 128]
        offset += 128
        if block[0] != 0x02:  # CTA-861 extension tag
            continue
        dtd_start = block[2]
        idx = 4
        while idx < min(dtd_start, 127):
            header = block[idx]
            tag = (header >> 5) & 0x07
            length = header & 0x1F
            payload_start = idx + 1
            payload_end = payload_start + length
            if payload_end > 127:
                break
            if tag == 7 and length >= 2 and block[payload_start] == 0x06:
                eotf_bits = block[payload_start + 1]
                if eotf_bits & 0x04:
                    formats.append("HDR10")
                if eotf_bits & 0x08:
                    formats.append("HLG")
                if not formats and (eotf_bits & 0x03):
                    formats.append("SDR-Extended")
            idx = payload_end
    return list(dict.fromkeys(formats))


def probe_hw_decode(
    *,
    platform_name: str | None = None,
    dev_root: Path = Path("/dev"),
    ffmpeg_bin: str | None = None,
    mpv_bin: str | None = None,
    run_fn: Callable[..., subprocess.CompletedProcess[str]] = subprocess.run,
) -> dict[str, Any]:
    """Detect verified local hardware video decode backends."""
    plat = (platform_name or platform.system()).lower()
    backends: list[str] = []

    if plat == "linux":
        if (dev_root / "mpp_service").exists() or any(dev_root.glob("video-dec*")):
            backends.append("rkmpp")
        if (dev_root / "dri").is_dir() and any((dev_root / "dri").glob("renderD*")):
            backends.append("vaapi")
        if any(dev_root.glob("nvidia*")):
            backends.append("nvdec")
    elif plat == "darwin":
        backends.append("videotoolbox")

    if ffmpeg_bin:
        try:
            proc = run_fn(
                [ffmpeg_bin, "-hide_banner", "-hwaccels"],
                capture_output=True,
                text=True,
                timeout=3,
                check=False,
            )
            out = ((proc.stdout or "") + "\n" + (proc.stderr or "")).lower()
            for candidate in ("rkmpp", "cuda", "nvdec", "qsv", "vaapi", "d3d11va", "dxva2", "videotoolbox"):
                if re.search(rf"\b{candidate}\b", out) and candidate not in backends:
                    backends.append(candidate)
        except Exception:  # noqa: BLE001
            pass

    if mpv_bin and not backends:
        try:
            proc = run_fn(
                [mpv_bin, "--hwdec=help"],
                capture_output=True,
                text=True,
                timeout=3,
                check=False,
            )
            out = ((proc.stdout or "") + "\n" + (proc.stderr or "")).lower()
            for candidate in ("rkmpp", "vaapi", "nvdec", "d3d11va", "videotoolbox"):
                if (
                    re.search(rf"\b{candidate}\b", out)
                    and candidate not in backends
                    and (plat != "linux" or (candidate == "rkmpp" and (dev_root / "mpp_service").exists()))
                ):
                    backends.append(candidate)
        except Exception:  # noqa: BLE001
            pass

    return {
        "supported": bool(backends),
        "backends": backends,
        "verified": bool(backends),
        "reason": "ok" if backends else "no_verified_hw_decoder",
    }


def probe_hdr_output(
    *,
    platform_name: str | None = None,
    sysfs_root: Path = Path("/sys"),
) -> dict[str, Any]:
    """Probe real HDR display output capability (never inferred solely from MPV presence)."""
    plat = (platform_name or platform.system()).lower()
    if plat != "linux":
        return {
            "supported": False,
            "formats": [],
            "verified": False,
            "reason": "hdr_display_unverified",
        }

    drm_class = sysfs_root / "class/drm"
    if not drm_class.is_dir():
        return {
            "supported": False,
            "formats": [],
            "verified": False,
            "reason": "no_drm_connectors",
        }

    formats: list[str] = []
    connected_found = False
    for conn_dir in sorted(drm_class.glob("card*-*")):
        status_file = conn_dir / "status"
        if not status_file.is_file():
            continue
        try:
            status_text = status_file.read_text(encoding="utf-8", errors="ignore").strip().lower()
        except OSError:
            continue
        if status_text != "connected":
            continue
        connected_found = True
        edid_file = conn_dir / "edid"
        if edid_file.is_file():
            try:
                edid_bytes = edid_file.read_bytes()
                formats.extend(_parse_edid_hdr_formats(edid_bytes))
            except OSError:
                pass
        cs_file = conn_dir / "colorspace"
        if cs_file.is_file():
            try:
                cs_text = cs_file.read_text(encoding="utf-8", errors="ignore").upper()
                if "BT2020" in cs_text and "BT2020" not in formats:
                    formats.append("BT2020")
            except OSError:
                pass

    unique_formats = list(dict.fromkeys(formats))
    hdr_ok = any(fmt in {"HDR10", "HLG"} for fmt in unique_formats)
    if hdr_ok:
        return {
            "supported": True,
            "formats": unique_formats,
            "verified": True,
            "reason": "ok",
        }
    return {
        "supported": False,
        "formats": unique_formats,
        "verified": connected_found,
        "reason": "display_sdr_only" if connected_found else "no_connected_display",
    }


def probe_audio_passthrough(
    *,
    platform_name: str | None = None,
    proc_root: Path = Path("/proc"),
) -> dict[str, Any]:
    """Probe HDMI/ALSA compressed bitstream passthrough codecs from real sink ELD data."""
    plat = (platform_name or platform.system()).lower()
    if plat != "linux":
        return {
            "supported": False,
            "codecs": [],
            "verified": False,
            "reason": "audio_passthrough_unverified",
        }

    asound_root = proc_root / "asound"
    if not asound_root.is_dir():
        return {
            "supported": False,
            "codecs": [],
            "verified": False,
            "reason": "no_alsa_eld",
        }

    codecs: list[str] = []
    eld_seen = False
    for eld_path in sorted(asound_root.glob("card*/eld#*")):
        if not eld_path.is_file():
            continue
        try:
            text = eld_path.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        if not re.search(r"monitor_present\s+1", text):
            continue
        eld_seen = True
        for match in _AUDIO_BITSTREAM_RE.finditer(text):
            codec = match.group(1).upper()
            normalized = "TrueHD" if codec in {"MLP", "TRUEHD"} else codec
            if normalized not in codecs:
                codecs.append(normalized)

    if codecs:
        return {
            "supported": True,
            "codecs": codecs,
            "verified": True,
            "reason": "ok",
        }
    return {
        "supported": False,
        "codecs": [],
        "verified": eld_seen,
        "reason": "sink_pcm_only" if eld_seen else "no_hdmi_audio_sink",
    }


def probe_full_media_pipeline(
    *,
    which_fn: Callable[[str], str | None] = shutil.which,
    run_fn: Callable[..., subprocess.CompletedProcess[str]] = subprocess.run,
    platform_name: str | None = None,
    dev_root: Path = Path("/dev"),
    sysfs_root: Path = Path("/sys"),
    proc_root: Path = Path("/proc"),
) -> dict[str, Any]:
    """Probe local MPV/FFmpeg tooling plus real HW decode, HDR, and audio passthrough readiness."""
    mpv_bin = which_fn("mpv")
    ffmpeg_bin = which_fn("ffmpeg")
    ffprobe_bin = which_fn("ffprobe")
    hw_encoders: list[str] = []
    if ffmpeg_bin:
        try:
            proc = run_fn(
                [ffmpeg_bin, "-hide_banner", "-encoders"],
                capture_output=True,
                text=True,
                timeout=3,
                check=False,
            )
            out = (proc.stdout or "") + "\n" + (proc.stderr or "")
            for enc in _HW_ENCODER_PRIORITY:
                if enc in out:
                    hw_encoders.append(enc)
        except Exception:  # noqa: BLE001
            hw_encoders = []

    hw_decode = probe_hw_decode(
        platform_name=platform_name,
        dev_root=dev_root,
        ffmpeg_bin=ffmpeg_bin,
        mpv_bin=mpv_bin,
        run_fn=run_fn,
    )
    hdr_output = probe_hdr_output(platform_name=platform_name, sysfs_root=sysfs_root)
    audio_passthrough = probe_audio_passthrough(platform_name=platform_name, proc_root=proc_root)
    active_encoder = select_transcode_video_encoder(hw_encoders)

    recommended_mode = (
        "mpv_hardware"
        if mpv_bin and hw_decode["supported"]
        else "mpv_software"
        if mpv_bin
        else "ffmpeg_hw_transcode"
        if hw_encoders
        else "ffmpeg_sw_transcode"
        if ffmpeg_bin
        else "browser_native"
    )
    return {
        "mpv_available": bool(mpv_bin),
        "ffmpeg_available": bool(ffmpeg_bin),
        "ffprobe_available": bool(ffprobe_bin),
        "hw_encoders": hw_encoders,
        "recommended_mode": recommended_mode,
        "active_encoder": active_encoder,
        "hw_decode": hw_decode,
        "hdr_output": hdr_output,
        "audio_passthrough": audio_passthrough,
        "hdr_passthrough_supported": bool(mpv_bin and hdr_output["supported"]),
        "audio_passthrough_supported": bool(mpv_bin and audio_passthrough["supported"]),
        "webcodecs_supported_hint": True,
    }


__all__ = [
    "_HW_ENCODER_PRIORITY",
    "probe_audio_passthrough",
    "probe_full_media_pipeline",
    "probe_hdr_output",
    "probe_hw_decode",
    "select_transcode_video_encoder",
]
