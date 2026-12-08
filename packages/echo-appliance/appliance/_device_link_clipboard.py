"""Clipboard transfer bus and Super Device bridge for Device Link."""

from __future__ import annotations

import asyncio
import contextlib
import json
import mimetypes
import re
import secrets
from pathlib import Path
from typing import TYPE_CHECKING, Any

from appliance._device_link_common import (
    _BLOB_ID_RE,
    MAX_CLIPBOARD_BLOB_BYTES,
    DeviceLinkError,
    _extract_otp_code,
    _safe_text,
)

if TYPE_CHECKING:
    from appliance.device_link import DeviceLinkService


class _SuperDeviceBridge:
    """Expose appliance clipboard and TV cast surfaces to runtime Tentacle RPC."""

    def __init__(self, device_link: DeviceLinkService) -> None:
        self._device_link = device_link

    def get_clipboard(self, actor: str = "") -> dict[str, Any]:
        return self._device_link.get_clipboard(actor)

    def push_clipboard(
        self,
        actor: str = "",
        *,
        text: str,
        source_device: str = "Echo Phone",
        source_platform: str = "android",
        kind: str | None = None,
        otp_code: str | None = None,
    ) -> dict[str, Any]:
        try:
            return self._device_link.push_clipboard(
                actor,
                text=text,
                source_device=source_device,
                source_platform=source_platform,
                kind=kind,
                otp_code=otp_code,
            )
        except DeviceLinkError as exc:
            raise ValueError(exc.detail) from exc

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
        try:
            return self._device_link.push_clipboard_file(
                actor,
                filename=filename,
                content_type=content_type,
                data=data,
                source_device=source_device,
                source_platform=source_platform,
                note=note,
            )
        except DeviceLinkError as exc:
            raise ValueError(exc.detail) from exc

    def clear_clipboard(self, actor: str = "") -> dict[str, Any]:
        return self._device_link.clear_clipboard(actor)

    def remove_clipboard_item(self, actor: str = "", entry_id: str = "") -> dict[str, Any]:
        return self._device_link.remove_clipboard_item(actor, entry_id)

    def dispatch_tv_cast(
        self,
        *,
        device_id: str,
        device_name: str = "",
        action_type: str,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        tv_os = self._device_link._tv_os_service
        if tv_os is None:
            raise ValueError("ECHO TV 服务未启用或未连接")
        return tv_os.dispatch_paired_device_cast(
            device_id=device_id,
            device_name=device_name,
            action_type=action_type,
            payload=payload,
        )


class _DeviceLinkClipboardMixin:
    """Clipboard state, blob storage, and SSE subscriber management."""

    def get_clipboard(self, actor: str = "") -> dict[str, Any]:
        _ = actor
        with self._clipboard_lock:  # type: ignore[attr-defined]
            items = [dict(entry) for entry in self._clipboard_entries]  # type: ignore[attr-defined]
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
        source_device: str = "ECHO OS",
        source_platform: str = "desktop",
        kind: str | None = None,
        otp_code: str | None = None,
    ) -> dict[str, Any]:
        _ = actor
        cleaned = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", str(text or "")).strip()
        if not cleaned:
            raise DeviceLinkError(400, "剪贴板内容不能为空")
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
        src_device = _safe_text(source_device, 80) or "ECHO OS"
        src_platform = _safe_text(source_platform, 32) or "desktop"
        now = int(self._clock())  # type: ignore[attr-defined]
        extra_otp = {"otpCode": detected_otp} if detected_otp else {}
        with self._clipboard_lock:  # type: ignore[attr-defined]
            entries = list(self._clipboard_entries)  # type: ignore[attr-defined]
            if entries and entries[0]["text"] == cleaned:
                updated_entry = {
                    **entries[0],
                    "kind": resolved_kind,
                    "sourceDevice": src_device,
                    "sourcePlatform": src_platform,
                    "updatedAt": now,
                    **extra_otp,
                }
                if not detected_otp:
                    updated_entry.pop("otpCode", None)
                entries[0] = updated_entry
            else:
                new_entry: dict[str, Any] = {
                    "id": f"clip-{now}-{secrets.token_hex(4)}",
                    "text": cleaned,
                    "kind": resolved_kind,
                    "sourceDevice": src_device,
                    "sourcePlatform": src_platform,
                    "updatedAt": now,
                    **extra_otp,
                }
                entries = [
                    new_entry,
                    *[item for item in entries if item.get("blobId") or item["text"] != cleaned],
                ][:10]
            self._clipboard_entries = entries  # type: ignore[attr-defined]
            self._cleanup_orphaned_blobs_locked()
            self._persist_clipboard_state_locked()
            snapshot = [dict(entry) for entry in entries]
        result = {
            "schema": "echo.clipboard.v1",
            "latest": snapshot[0] if snapshot else None,
            "items": snapshot,
        }
        self._publish_clipboard_event(result)
        return result

    def push_clipboard_file(
        self,
        actor: str = "",
        *,
        filename: str,
        content_type: str,
        data: bytes,
        source_device: str = "ECHO OS",
        source_platform: str = "desktop",
        note: str = "",
    ) -> dict[str, Any]:
        _ = actor
        if not data:
            raise DeviceLinkError(400, "上传文件内容不能为空")
        if len(data) > MAX_CLIPBOARD_BLOB_BYTES:
            raise DeviceLinkError(413, "超级中转站单文件上限为 10 MiB")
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
        now = int(self._clock())  # type: ignore[attr-defined]
        blob_id = f"blob-{now}-{secrets.token_hex(6)}"
        self._clipboard_blobs_dir.mkdir(parents=True, exist_ok=True)  # type: ignore[attr-defined]
        (self._clipboard_blobs_dir / blob_id).write_bytes(data)  # type: ignore[attr-defined]
        src_device = _safe_text(source_device, 80) or "ECHO OS"
        src_platform = _safe_text(source_platform, 32) or "desktop"
        cleaned_note = re.sub(
            r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", str(note or "")
        ).strip()[:240]
        new_entry: dict[str, Any] = {
            "id": f"clip-{now}-{secrets.token_hex(4)}",
            "text": cleaned_note or safe_name,
            "kind": resolved_kind,
            "blobId": blob_id,
            "fileName": safe_name,
            "mimeType": raw_mime,
            "sizeBytes": len(data),
            "blobUrl": f"/api/appliance/device-link/clipboard/blobs/{blob_id}",
            "sourceDevice": src_device,
            "sourcePlatform": src_platform,
            "updatedAt": now,
        }
        with self._clipboard_lock:  # type: ignore[attr-defined]
            self._clipboard_blobs[blob_id] = (raw_mime, safe_name)  # type: ignore[attr-defined]
            self._clipboard_entries = [new_entry, *self._clipboard_entries][:10]  # type: ignore[attr-defined]
            self._cleanup_orphaned_blobs_locked()
            self._persist_clipboard_state_locked()
            snapshot = [dict(entry) for entry in self._clipboard_entries]  # type: ignore[attr-defined]
        result = {
            "schema": "echo.clipboard.v1",
            "latest": snapshot[0] if snapshot else None,
            "items": snapshot,
        }
        self._publish_clipboard_event(result)
        return result

    def read_clipboard_blob(self, blob_id: str) -> tuple[bytes, str, str]:
        if _BLOB_ID_RE.fullmatch(blob_id) is None:
            raise DeviceLinkError(422, "invalid blob id")
        with self._clipboard_lock:  # type: ignore[attr-defined]
            meta = self._clipboard_blobs.get(blob_id)  # type: ignore[attr-defined]
        if meta is None:
            raise DeviceLinkError(404, "暂存文件不存在或已过期")
        path = self._clipboard_blobs_dir / blob_id  # type: ignore[attr-defined]
        if not path.is_file():
            raise DeviceLinkError(404, "暂存文件不存在或已清理")
        return path.read_bytes(), meta[0], meta[1]

    def _cleanup_orphaned_blobs_locked(self) -> None:
        active_ids = {
            str(item.get("blobId") or "")
            for item in self._clipboard_entries  # type: ignore[attr-defined]
            if item.get("blobId")
        }
        for blob_id in list(self._clipboard_blobs):  # type: ignore[attr-defined]
            if blob_id not in active_ids:
                self._clipboard_blobs.pop(blob_id, None)  # type: ignore[attr-defined]
                with contextlib.suppress(OSError):
                    (self._clipboard_blobs_dir / blob_id).unlink(missing_ok=True)  # type: ignore[attr-defined]

    def _load_clipboard_state(self) -> None:
        if not self._clipboard_state_path.is_file():  # type: ignore[attr-defined]
            return
        try:
            payload = json.loads(
                self._clipboard_state_path.read_text(encoding="utf-8")  # type: ignore[attr-defined]
            )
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
                    or not (self._clipboard_blobs_dir / blob_id).is_file()  # type: ignore[attr-defined]
                ):
                    continue
                mime = str(item.get("mimeType") or "application/octet-stream")
                fname = str(item.get("fileName") or "clip-file")
                blobs[blob_id] = (mime, fname)
            valid_entries.append(dict(item))
        with self._clipboard_lock:  # type: ignore[attr-defined]
            self._clipboard_entries = valid_entries
            self._clipboard_blobs = blobs
            self._cleanup_orphaned_blobs_locked()

    def _persist_clipboard_state_locked(self) -> None:
        payload = {
            "schema": "echo.clipboard.v1",
            "entries": self._clipboard_entries[:10],  # type: ignore[attr-defined]
        }
        with contextlib.suppress(OSError):
            self._clipboard_state_path.parent.mkdir(parents=True, exist_ok=True)  # type: ignore[attr-defined]
            tmp = self._clipboard_state_path.with_suffix(".json.tmp")  # type: ignore[attr-defined]
            tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self._clipboard_state_path)  # type: ignore[attr-defined]

    def subscribe_clipboard_events(
        self, *, loop: asyncio.AbstractEventLoop
    ) -> tuple[asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=32)
        entry = (loop, queue)
        with self._clipboard_sub_lock:  # type: ignore[attr-defined]
            self._clipboard_subscribers.add(entry)  # type: ignore[attr-defined]
        return entry

    def unsubscribe_clipboard_events(
        self, entry: tuple[asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]
    ) -> None:
        with self._clipboard_sub_lock:  # type: ignore[attr-defined]
            self._clipboard_subscribers.discard(entry)  # type: ignore[attr-defined]

    def _publish_clipboard_event(self, snapshot: dict[str, Any]) -> None:
        with self._clipboard_sub_lock:  # type: ignore[attr-defined]
            subscribers = list(self._clipboard_subscribers)  # type: ignore[attr-defined]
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

    def remove_clipboard_item(self, actor: str = "", entry_id: str = "") -> dict[str, Any]:
        _ = actor
        cleaned_id = _safe_text(entry_id, 80)
        with self._clipboard_lock:  # type: ignore[attr-defined]
            if cleaned_id:
                self._clipboard_entries = [
                    item
                    for item in self._clipboard_entries  # type: ignore[attr-defined]
                    if item.get("id") != cleaned_id
                ]
            self._cleanup_orphaned_blobs_locked()
            self._persist_clipboard_state_locked()
            snapshot = [dict(entry) for entry in self._clipboard_entries]  # type: ignore[attr-defined]
        result = {
            "schema": "echo.clipboard.v1",
            "latest": snapshot[0] if snapshot else None,
            "items": snapshot,
        }
        self._publish_clipboard_event(result)
        return result

    def clear_clipboard(self, actor: str = "") -> dict[str, Any]:
        _ = actor
        with self._clipboard_lock:  # type: ignore[attr-defined]
            self._clipboard_entries.clear()  # type: ignore[attr-defined]
            self._cleanup_orphaned_blobs_locked()
            self._persist_clipboard_state_locked()
        result = {"schema": "echo.clipboard.v1", "latest": None, "items": []}
        self._publish_clipboard_event(result)
        return result
