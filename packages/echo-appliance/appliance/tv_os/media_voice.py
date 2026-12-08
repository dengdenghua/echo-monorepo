"""Frame snapshot storage/extraction and Edge-TTS / Whisper voice helpers for TV OS."""

from __future__ import annotations

import asyncio
import base64
import importlib.util
import os
from pathlib import Path
import re
import secrets
import tempfile
import threading
from typing import Any, Callable

from .security import validate_smart_home_webhook_url

_MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024
_MAX_SNAPSHOT_FILES = 20
_MAX_VOICE_AUDIO_BYTES = 10 * 1024 * 1024

_SNAPSHOT_ID_RE = re.compile(r"^[a-f0-9]{12,32}$")
_DATA_URL_RE = re.compile(r"^data:image/(jpeg|jpg|png);base64,([A-Za-z0-9+/=\s]+)$", re.IGNORECASE)


def save_frame_snapshot_file(
    *,
    snapshots_dir: Path,
    lock: threading.RLock,
    data_url: str,
    media_title: str = "",
    position_seconds: float = 0.0,
    subtitle_cue: str = "",
) -> dict[str, Any]:
    """Validate and persist a base64 JPEG/PNG frame snapshot with bounded LRU cleanup."""
    match = _DATA_URL_RE.match((data_url or "").strip())
    if not match:
        raise ValueError("仅支持 JPEG 或 PNG 的 Base64 截图数据")
    fmt_raw = match.group(1).lower()
    b64_data = re.sub(r"\s+", "", match.group(2))
    if len(b64_data) > 2_900_000:
        raise ValueError("截图体积超出 2MB 上限")
    try:
        raw_bytes = base64.b64decode(b64_data, validate=True)
    except ValueError as exc:
        raise ValueError("截图 Base64 编码无效") from exc
    if not raw_bytes or len(raw_bytes) > _MAX_SNAPSHOT_BYTES:
        raise ValueError("截图体积超出 2MB 上限")

    if fmt_raw in {"jpeg", "jpg"}:
        if not raw_bytes.startswith(b"\xff\xd8\xff"):
            raise ValueError("JPEG 文件头校验失败")
        ext = "jpg"
        mime_type = "image/jpeg"
    else:
        if not raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValueError("PNG 文件头校验失败")
        ext = "png"
        mime_type = "image/png"

    snap_id = secrets.token_hex(8)
    with lock:
        snapshots_dir.mkdir(parents=True, exist_ok=True)
        target = snapshots_dir / f"{snap_id}.{ext}"
        target.write_bytes(raw_bytes)

        existing = sorted(
            [p for p in snapshots_dir.iterdir() if p.is_file()],
            key=lambda p: p.stat().st_mtime,
        )
        while len(existing) > _MAX_SNAPSHOT_FILES:
            oldest = existing.pop(0)
            if oldest != target:
                try:
                    oldest.unlink()
                except OSError:
                    pass

    return {
        "id": snap_id,
        "path": str(target),
        "preview_url": f"/api/appliance/tv-os/frame-snapshot/{snap_id}",
        "mime_type": mime_type,
        "size_bytes": len(raw_bytes),
        "media_title": media_title.strip()[:200],
        "position_seconds": max(0.0, float(position_seconds or 0.0)),
        "subtitle_cue": subtitle_cue.strip()[:400],
    }


def resolve_snapshot_path(snapshots_dir: Path, snapshot_id: str) -> tuple[Path, str]:
    """Safely resolve a stored snapshot image path and MIME type by ID."""
    if _SNAPSHOT_ID_RE.fullmatch(snapshot_id or "") is None:
        raise ValueError("无效截图 ID")
    root = snapshots_dir.resolve()
    for ext, mime in (("jpg", "image/jpeg"), ("png", "image/png")):
        candidate = (snapshots_dir / f"{snapshot_id}.{ext}").resolve()
        if not candidate.is_relative_to(root):
            raise ValueError("非法截图路径")
        if candidate.is_file():
            return candidate, mime
    raise FileNotFoundError("截图不存在或已过期")


async def extract_frame_snapshot_with_ffmpeg(
    *,
    ffmpeg_path: str | None,
    create_subprocess_exec: Callable[..., Any],
    save_snapshot: Callable[..., dict[str, Any]],
    actor: str,
    media_url: str,
    media_title: str = "",
    position_seconds: float = 0.0,
    subtitle_cue: str = "",
) -> dict[str, Any]:
    """Extract a single JPEG video frame via ffmpeg with strict protocol whitelist."""
    if not ffmpeg_path:
        return {"ok": False, "available": False, "error": "本机未检测到 ffmpeg，无法服务端抽帧"}

    validated_url = validate_smart_home_webhook_url(media_url)
    if not validated_url:
        raise ValueError("缺少有效的视频流地址")

    pos = max(0.0, float(position_seconds or 0.0))
    args = [
        ffmpeg_path,
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        f"{pos:.3f}",
        "-protocol_whitelist",
        "http,https,tcp,tls",
        "-i",
        validated_url,
        "-frames:v",
        "1",
        "-vf",
        "scale='min(1280,iw)':-2",
        "-q:v",
        "4",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "pipe:1",
    ]

    proc = await create_subprocess_exec(
        *args,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=8.0)
    except TimeoutError:
        proc.kill()
        await proc.communicate()
        return {"ok": False, "available": True, "error": "ffmpeg 抽帧超时"}

    if proc.returncode != 0 or not stdout or len(stdout) > _MAX_SNAPSHOT_BYTES:
        err_text = (stderr or b"").decode("utf-8", errors="replace").strip()[:200]
        return {"ok": False, "available": True, "error": err_text or "ffmpeg 未能解析出视频帧"}

    b64 = base64.b64encode(stdout).decode("ascii")
    data_url = f"data:image/jpeg;base64,{b64}"
    snapshot = save_snapshot(
        actor=actor,
        data_url=data_url,
        media_title=media_title,
        position_seconds=pos,
        subtitle_cue=subtitle_cue,
    )
    return {"ok": True, "available": True, "snapshot": {**snapshot, "data_url": data_url}}


async def synthesize_tts_audio_bytes(text: str, *, voice: str = "zh-CN-XiaoxiaoNeural") -> bytes | None:
    """Synthesize speech bytes via optional ``edge_tts`` dependency."""
    cleaned = (text or "").strip()[:320]
    if not cleaned or importlib.util.find_spec("edge_tts") is None:
        return None
    try:
        import edge_tts  # type: ignore[import-not-found]
    except ImportError:
        return None
    safe_voice = re.sub(r"[^A-Za-z0-9_-]", "", voice) or "zh-CN-XiaoxiaoNeural"
    communicate = edge_tts.Communicate(cleaned, safe_voice)
    chunks: list[bytes] = []
    try:
        async for item in communicate.stream():
            if item.get("type") == "audio" and isinstance(item.get("data"), (bytes, bytearray)):
                chunks.append(bytes(item["data"]))
    except Exception:
        return None
    audio = b"".join(chunks)
    return audio or None


async def transcribe_audio_bytes_with_whisper(
    raw_bytes: bytes,
    *,
    cached_model: Any,
) -> tuple[dict[str, Any], Any]:
    """Transcribe uploaded audio bytes using optional ``faster_whisper`` backend."""
    if not raw_bytes or len(raw_bytes) > _MAX_VOICE_AUDIO_BYTES:
        raise ValueError("语音音频体积无效或超出 10MB 上限")
    if importlib.util.find_spec("faster_whisper") is None:
        return (
            {
                "ok": False,
                "available": False,
                "text": "",
                "error": "未安装后端 faster-whisper 识别引擎，继续使用浏览器语音识别",
            },
            cached_model,
        )
    try:
        from faster_whisper import WhisperModel  # type: ignore[import-not-found]
    except ImportError:
        return (
            {
                "ok": False,
                "available": False,
                "text": "",
                "error": "无法加载 faster-whisper",
            },
            cached_model,
        )

    model_ref = cached_model

    def _run() -> str:
        nonlocal model_ref
        if model_ref is None:
            model_size = (os.environ.get("ECHO_WHISPER_MODEL") or "small").strip()
            model_ref = WhisperModel(model_size, device="cpu", compute_type="int8")
        with tempfile.NamedTemporaryFile(suffix=".webm", delete=True) as tmp:
            tmp.write(raw_bytes)
            tmp.flush()
            segments, _ = model_ref.transcribe(tmp.name, language="zh")
            return "".join(seg.text for seg in segments).strip()

    try:
        transcript = await asyncio.to_thread(_run)
        return {"ok": True, "available": True, "text": transcript}, model_ref
    except Exception as exc:
        return {"ok": False, "available": True, "text": "", "error": str(exc)[:200]}, model_ref
