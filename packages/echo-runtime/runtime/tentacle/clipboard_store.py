"""Persistent cross-device clipboard, OTP extraction, blob storage, and SSE pub/sub for standalone Tentacle hubs."""

from __future__ import annotations

import asyncio
import contextlib
import json
import mimetypes
import re
import secrets
import threading
import time
from pathlib import Path
from typing import Any

MAX_CLIPBOARD_BLOB_BYTES = 10 * 1024 * 1024
CLIPBOARD_STATE_FILENAME = "clipboard-state.json"
_BLOB_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
_OTP_CONTEXT_RE = re.compile(
    r"(?:验证码|校验码|动态码|安全码|口令|verification\s*code|one-time\s*(?:code|password)|otp)",
    re.IGNORECASE,
)
_OTP_DIGITS_RE = re.compile(r"(?<!\d)(\d{4,8})(?!\d)")


def _extract_otp_code(text: str) -> str:
    match = _OTP_CONTEXT_RE.search(text)
    if not match:
        return ""
    after = _OTP_DIGITS_RE.search(text, match.end())
    if after:
        return after.group(1)
    anywhere = _OTP_DIGITS_RE.search(text)
    return anywhere.group(1) if anywhere else ""


def _safe_text(value: Any, maximum: int) -> str:
    return str(value or "").strip()[:maximum]


class StandaloneClipboardStore:
    """Durable disk-backed SuperHub clipboard & blob store used when no appliance bridge is attached."""

    def __init__(self, root: Path) -> None:
        self._lock = threading.Lock()
        self._sub_lock = threading.Lock()
        self._entries: list[dict[str, Any]] = []
        self._blobs_dir = root / "clipboard-blobs"
        self._state_path = root / CLIPBOARD_STATE_FILENAME
        self._blobs: dict[str, tuple[str, str]] = {}
        self._subscribers: set[tuple[asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]] = (
            set()
        )
        self._load_state()

    def get_clipboard(self, actor: str = "") -> dict[str, Any]:
        _ = actor
        with self._lock:
            items = [dict(item) for item in self._entries]
        return {
            "schema": "echo.clipboard.v1",
            "latest": items[0] if items else None,
            "items": items,
        }

    def push_clipboard(
        self,
        actor: str = "",
        *,
        text: str,
        source_device: str = "ECHO AI",
        source_platform: str = "desktop",
        kind: str | None = None,
        otp_code: str | None = None,
    ) -> dict[str, Any]:
        _ = actor
        cleaned = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", str(text or "")).strip()
        if not cleaned:
            raise ValueError("剪贴板内容不能为空")
        if len(cleaned) > 20_000:
            cleaned = cleaned[:20_000]
        is_url = bool(re.match(r"^https?://\S+$", cleaned, re.IGNORECASE))
        raw_otp = re.sub(r"\D", "", str(otp_code or ""))[:12]
        detected_otp = raw_otp if 4 <= len(raw_otp) <= 8 else _extract_otp_code(cleaned)
        resolved_kind = kind if kind in {"url", "text", "otp"} else None
        if resolved_kind is None:
            resolved_kind = "url" if is_url else ("otp" if detected_otp else "text")
        elif resolved_kind == "text" and detected_otp:
            resolved_kind = "otp"
        src_device = _safe_text(source_device, 80) or "ECHO AI"
        src_platform = _safe_text(source_platform, 32) or "desktop"
        now = int(time.time())
        extra_otp = {"otpCode": detected_otp} if detected_otp else {}
        with self._lock:
            entries = list(self._entries)
            if entries and entries[0].get("text") == cleaned and not entries[0].get("blobId"):
                updated = {
                    **entries[0],
                    "kind": resolved_kind,
                    "sourceDevice": src_device,
                    "sourcePlatform": src_platform,
                    "updatedAt": now,
                    **extra_otp,
                }
                if not detected_otp:
                    updated.pop("otpCode", None)
                entries[0] = updated
            else:
                entry = {
                    "id": f"clip-{now}-{secrets.token_hex(4)}",
                    "text": cleaned,
                    "kind": resolved_kind,
                    "sourceDevice": src_device,
                    "sourcePlatform": src_platform,
                    "updatedAt": now,
                    **extra_otp,
                }
                entries = [
                    entry,
                    *[e for e in entries if e.get("blobId") or e.get("text") != cleaned],
                ][:10]
            self._entries = entries
            self._cleanup_orphaned_blobs_locked()
            self._persist_state_locked()
            snapshot = [dict(e) for e in entries]
        result = {
            "schema": "echo.clipboard.v1",
            "latest": snapshot[0] if snapshot else None,
            "items": snapshot,
        }
        self._publish_event(result)
        return result

    def push_clipboard_file(
        self,
        actor: str = "",
        *,
        filename: str,
        content_type: str,
        data: bytes,
        source_device: str = "Echo Phone",
        source_platform: str = "android",
        note: str = "",
    ) -> dict[str, Any]:
        _ = actor
        if not data:
            raise ValueError("上传文件内容不能为空")
        if len(data) > MAX_CLIPBOARD_BLOB_BYTES:
            raise ValueError("超级中转站单文件上限为 10 MiB")
        safe_name = (
            re.sub(r"[\x00-\x1f\x7f/\\]+", "_", Path(filename or "clip-file").name).strip()[:120]
            or "clip-file"
        )
        guessed_mime, _ = mimetypes.guess_type(safe_name)
        raw_mime = (
            str(content_type or guessed_mime or "application/octet-stream")
            .split(";")[0]
            .strip()
            .lower()
        )
        if not re.fullmatch(r"[a-z0-9.+-]+/[a-z0-9.+-]+", raw_mime):
            raw_mime = "application/octet-stream"
        resolved_kind = "image" if raw_mime.startswith("image/") else "file"
        now = int(time.time())
        blob_id = f"blob-{now}-{secrets.token_hex(6)}"
        self._blobs_dir.mkdir(parents=True, exist_ok=True)
        (self._blobs_dir / blob_id).write_bytes(data)
        src_device = _safe_text(source_device, 80) or "Echo Phone"
        src_platform = _safe_text(source_platform, 32) or "android"
        cleaned_note = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", str(note or "")).strip()[
            :240
        ]
        entry = {
            "id": f"clip-{now}-{secrets.token_hex(4)}",
            "text": cleaned_note or safe_name,
            "kind": resolved_kind,
            "blobId": blob_id,
            "fileName": safe_name,
            "mimeType": raw_mime,
            "sizeBytes": len(data),
            "blobUrl": f"/api/tentacle/clipboard/blobs/{blob_id}",
            "sourceDevice": src_device,
            "sourcePlatform": src_platform,
            "updatedAt": now,
        }
        with self._lock:
            self._blobs[blob_id] = (raw_mime, safe_name)
            self._entries = [entry, *self._entries][:10]
            self._cleanup_orphaned_blobs_locked()
            self._persist_state_locked()
            snapshot = [dict(e) for e in self._entries]
        result = {
            "schema": "echo.clipboard.v1",
            "latest": snapshot[0] if snapshot else None,
            "items": snapshot,
        }
        self._publish_event(result)
        return result

    def read_clipboard_blob(self, blob_id: str) -> tuple[bytes, str, str]:
        if _BLOB_ID_RE.fullmatch(blob_id) is None:
            raise ValueError("invalid blob id")
        with self._lock:
            meta = self._blobs.get(blob_id)
        if meta is None:
            raise FileNotFoundError("暂存文件不存在或已过期")
        path = self._blobs_dir / blob_id
        if not path.is_file():
            raise FileNotFoundError("暂存文件不存在或已清理")
        return path.read_bytes(), meta[0], meta[1]

    def remove_clipboard_item(self, actor: str = "", entry_id: str = "") -> dict[str, Any]:
        _ = actor
        cleaned_id = _safe_text(entry_id, 80)
        with self._lock:
            if cleaned_id:
                self._entries = [item for item in self._entries if item.get("id") != cleaned_id]
            self._cleanup_orphaned_blobs_locked()
            self._persist_state_locked()
            snapshot = [dict(item) for item in self._entries]
        result = {
            "schema": "echo.clipboard.v1",
            "latest": snapshot[0] if snapshot else None,
            "items": snapshot,
        }
        self._publish_event(result)
        return result

    def clear_clipboard(self, actor: str = "") -> dict[str, Any]:
        _ = actor
        with self._lock:
            self._entries.clear()
            self._cleanup_orphaned_blobs_locked()
            self._persist_state_locked()
        result = {"schema": "echo.clipboard.v1", "latest": None, "items": []}
        self._publish_event(result)
        return result

    def subscribe_events(
        self, *, loop: asyncio.AbstractEventLoop
    ) -> tuple[asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=32)
        entry = (loop, queue)
        with self._sub_lock:
            self._subscribers.add(entry)
        return entry

    def unsubscribe_events(
        self, entry: tuple[asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]
    ) -> None:
        with self._sub_lock:
            self._subscribers.discard(entry)

    def _publish_event(self, snapshot: dict[str, Any]) -> None:
        with self._sub_lock:
            subscribers = list(self._subscribers)
        payload = {"event": "clipboard.updated", "data": snapshot}
        for loop, queue in subscribers:

            def _put(q: asyncio.Queue[dict[str, Any]] = queue) -> None:
                if q.full():
                    with contextlib.suppress(asyncio.QueueEmpty):
                        q.get_nowait()
                with contextlib.suppress(asyncio.QueueFull):
                    q.put_nowait(payload)

            with contextlib.suppress(RuntimeError):
                if not loop.is_closed():
                    loop.call_soon_threadsafe(_put)

    def _cleanup_orphaned_blobs_locked(self) -> None:
        active_ids = {str(item.get("blobId") or "") for item in self._entries if item.get("blobId")}
        for blob_id in list(self._blobs):
            if blob_id not in active_ids:
                self._blobs.pop(blob_id, None)
                with contextlib.suppress(OSError):
                    (self._blobs_dir / blob_id).unlink(missing_ok=True)

    def _load_state(self) -> None:
        if not self._state_path.is_file():
            return
        try:
            payload = json.loads(self._state_path.read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError, json.JSONDecodeError):
            return
        raw_entries = payload.get("entries") if isinstance(payload, dict) else None
        if not isinstance(raw_entries, list):
            return
        valid_entries: list[dict[str, Any]] = []
        blobs: dict[str, tuple[str, str]] = {}
        for item in raw_entries[:10]:
            if not isinstance(item, dict) or not isinstance(item.get("id"), str):
                continue
            blob_id = str(item.get("blobId") or "").strip()
            if blob_id:
                if (
                    _BLOB_ID_RE.fullmatch(blob_id) is None
                    or not (self._blobs_dir / blob_id).is_file()
                ):
                    continue
                blobs[blob_id] = (
                    str(item.get("mimeType") or "application/octet-stream"),
                    str(item.get("fileName") or "clip-file"),
                )
            valid_entries.append(dict(item))
        with self._lock:
            self._entries = valid_entries
            self._blobs = blobs
            self._cleanup_orphaned_blobs_locked()

    def _persist_state_locked(self) -> None:
        payload = {"schema": "echo.clipboard.v1", "entries": self._entries[:10]}
        with contextlib.suppress(OSError):
            self._state_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self._state_path.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self._state_path)
