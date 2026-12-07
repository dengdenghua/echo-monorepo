"""System-owned mobile device linking built on Agent Tentacle.

The native Echo image deliberately disables Agent's convenience LAN listener.
This module exposes that capability through an authenticated appliance surface:

* listening is opt-in and persisted only after a successful administrator step-up;
* pairing invitations are short lived and bind to the first device id that uses them;
* only keyed token digests are stored, so a copied state file cannot reconnect;
* paired devices can be revoked individually;
* the public status response never contains a token, host filesystem path or UDID.

When a development/NAS Agent already owns a Tentacle coordinator, Echo reuses it
without attempting to replace its listener.  That compatibility mode is clearly
reported as ``agent-shared`` and cannot claim per-device revocation.
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import hmac
import ipaddress
import json
import mimetypes
import re
import secrets
import socket
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel

from appliance.agent_api.auth import session_cookie_names
from appliance.approval import HighRiskApprovalService, consume_request_approval
from appliance.audit import ApplianceAudit, AuditIntegrityError
from appliance.auth import write_auth_store
from appliance.remote_access import unavailable_remote_access_status
from appliance.security import (
    ApplianceAuthenticator,
    resolve_authenticator,
)

DEVICE_LINK_SCHEMA = "echo.device-link.v1"
DEVICE_LINK_STATE_FILENAME = "device-link.json"
DEVICE_LINK_ENABLE_ACTION = "device-link.enable"
DEVICE_LINK_DISABLE_ACTION = "device-link.disable"
DEVICE_LINK_PAIR_ACTION = "device-link.pair"
DEVICE_LINK_REVOKE_ACTION = "device-link.device.revoke"
DEVICE_LINK_LAN_TARGET = "lan"
DEFAULT_TENTACLE_PORT = 8765
DEFAULT_DEVICE_SYNC_PORT = 8000
PAIRING_INVITATION_SECONDS = 5 * 60
MAX_PAIRED_DEVICES = 64
MAX_CLIPBOARD_BLOB_BYTES = 10 * 1024 * 1024
CLIPBOARD_STATE_FILENAME = "clipboard-state.json"
DEFAULT_LIVE_BITRATE = 2_400_000
MIN_LIVE_BITRATE = 800_000
MAX_LIVE_BITRATE = 6_000_000
_BLOB_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
_DEVICE_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$")
_LAN_HOSTNAME = re.compile(
    r"^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.local)?$",
    re.IGNORECASE,
)
_RFC1918_NETWORKS = tuple(
    ipaddress.ip_network(value) for value in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
)


class DeviceLinkError(RuntimeError):
    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def _safe_text(value: Any, maximum: int) -> str:
    text = str(value or "").strip()
    return text[:maximum]


def _lan_ip() -> str:
    """Best-effort LAN address without sending traffic."""

    client = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        client.connect(("8.8.8.8", 80))
        return str(client.getsockname()[0])
    except OSError:
        return "127.0.0.1"
    finally:
        client.close()


def _safe_lan_host(value: Any) -> str | None:
    """Accept only a reachable RFC1918 IPv4 or local hostname for pairing."""

    host = str(value or "").strip().rstrip(".")
    if not host or host.casefold() in {"localhost", "localhost.localdomain"}:
        return None
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return host.casefold() if _LAN_HOSTNAME.fullmatch(host) else None
    if isinstance(address, ipaddress.IPv4Address) and any(
        address in network for network in _RFC1918_NETWORKS
    ):
        return str(address)
    return None


def _empty_state() -> dict[str, Any]:
    return {"schema": DEVICE_LINK_SCHEMA, "enabled": False, "devices": []}


class ClipboardPushPayload(BaseModel):
    text: str
    sourceDevice: str = "ECHO OS"
    sourcePlatform: str = "desktop"
    kind: str | None = None
    otpCode: str | None = None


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


class DeviceLinkService:
    """Own or project one Agent Tentacle coordinator for Echo OS."""

    def __init__(
        self,
        *,
        data_dir: str | Path,
        jwt_secret: str,
        coordinator: Any | None = None,
        coordinator_factory: Callable[[], Any] | None = None,
        ws_port: int = DEFAULT_TENTACLE_PORT,
        device_sync_port: int | None = None,
        public_host: str = "",
        allow_host_resolver_fallback: bool = True,
        clock: Callable[[], float] = time.time,
        lan_ip_resolver: Callable[[], str] = _lan_ip,
        remote_access: Any | None = None,
    ) -> None:
        if not jwt_secret:
            raise ValueError("device link requires a JWT secret")
        if not 1 <= int(ws_port) <= 65535:
            raise ValueError("device link port must be between 1 and 65535")
        if device_sync_port is not None and not 1 <= int(device_sync_port) <= 65535:
            raise ValueError("device sync port must be between 1 and 65535")
        normalized_public_host = _safe_lan_host(public_host)
        if public_host.strip() and normalized_public_host is None:
            raise ValueError("device link public host must be an RFC1918 IPv4 or local hostname")
        self._path = Path(data_dir) / DEVICE_LINK_STATE_FILENAME
        self._credential_key = hmac.new(
            jwt_secret.encode("utf-8"),
            b"echo-os/device-link/credential/v1",
            hashlib.sha256,
        ).digest()
        self._coordinator = coordinator
        self._coordinator_factory = coordinator_factory
        self._external = coordinator is not None
        self._ws_port = int(
            getattr(getattr(coordinator, "ws_server", None), "port", ws_port)
            if coordinator is not None
            else ws_port
        )
        self._device_sync_port = int(device_sync_port) if device_sync_port is not None else None
        self._public_host = normalized_public_host
        self._allow_host_resolver_fallback = bool(allow_host_resolver_fallback)
        self._clock = clock
        self._lan_ip_resolver = lan_ip_resolver
        self._remote_access = remote_access
        self._state_lock = threading.RLock()
        self._clipboard_lock = threading.Lock()
        self._clipboard_entries: list[dict[str, Any]] = []
        self._clipboard_blobs_dir = Path(data_dir) / "clipboard-blobs"
        self._clipboard_state_path = Path(data_dir) / CLIPBOARD_STATE_FILENAME
        self._clipboard_blobs: dict[str, tuple[str, str]] = {}
        self._load_clipboard_state()
        self._clipboard_sub_lock = threading.Lock()
        self._clipboard_subscribers: set[tuple[asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]] = set()
        self._tv_os_service: Any | None = None
        self._super_device_bridge = _SuperDeviceBridge(self)
        self._lifecycle_lock = asyncio.Lock()
        self._invitations: dict[str, float] = {}
        self._startup_error = ""
        self._revocation_listeners: list[Callable[[str], None]] = []
        self._state = self._read_state()
        self._bind_super_device_bridge(self._coordinator)

    def _bind_super_device_bridge(self, coordinator: Any | None) -> None:
        if coordinator is not None:
            coordinator.super_device_bridge = self._super_device_bridge

    def attach_tv_os_service(self, tv_os_service: Any | None) -> None:
        self._tv_os_service = tv_os_service
        self._bind_super_device_bridge(self._coordinator)

    def get_clipboard(self, actor: str = "") -> dict[str, Any]:
        _ = actor
        with self._clipboard_lock:
            items = [dict(entry) for entry in self._clipboard_entries]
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
        now = int(self._clock())
        extra_otp = {"otpCode": detected_otp} if detected_otp else {}
        with self._clipboard_lock:
            entries = list(self._clipboard_entries)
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
            self._clipboard_entries = entries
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
        safe_name = re.sub(r"[\x00-\x1f\x7f/\\]+", "_", Path(filename or "clip-file").name).strip()[:120] or "clip-file"
        guessed_mime, _ = mimetypes.guess_type(safe_name)
        raw_mime = str(content_type or guessed_mime or "application/octet-stream").split(";")[0].strip().lower()
        if not re.fullmatch(r"[a-z0-9.+-]+/[a-z0-9.+-]+", raw_mime):
            raw_mime = "application/octet-stream"
        resolved_kind = "image" if raw_mime.startswith("image/") else "file"
        now = int(self._clock())
        blob_id = f"blob-{now}-{secrets.token_hex(6)}"
        self._clipboard_blobs_dir.mkdir(parents=True, exist_ok=True)
        (self._clipboard_blobs_dir / blob_id).write_bytes(data)
        src_device = _safe_text(source_device, 80) or "ECHO OS"
        src_platform = _safe_text(source_platform, 32) or "desktop"
        cleaned_note = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", str(note or "")).strip()[:240]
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
        with self._clipboard_lock:
            self._clipboard_blobs[blob_id] = (raw_mime, safe_name)
            self._clipboard_entries = [new_entry, *self._clipboard_entries][:10]
            self._cleanup_orphaned_blobs_locked()
            self._persist_clipboard_state_locked()
            snapshot = [dict(entry) for entry in self._clipboard_entries]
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
        with self._clipboard_lock:
            meta = self._clipboard_blobs.get(blob_id)
        if meta is None:
            raise DeviceLinkError(404, "暂存文件不存在或已过期")
        path = self._clipboard_blobs_dir / blob_id
        if not path.is_file():
            raise DeviceLinkError(404, "暂存文件不存在或已清理")
        return path.read_bytes(), meta[0], meta[1]

    def _cleanup_orphaned_blobs_locked(self) -> None:
        active_ids = {str(item.get("blobId") or "") for item in self._clipboard_entries if item.get("blobId")}
        for blob_id in list(self._clipboard_blobs):
            if blob_id not in active_ids:
                self._clipboard_blobs.pop(blob_id, None)
                with contextlib.suppress(OSError):
                    (self._clipboard_blobs_dir / blob_id).unlink(missing_ok=True)

    def _load_clipboard_state(self) -> None:
        if not self._clipboard_state_path.is_file():
            return
        try:
            payload = json.loads(self._clipboard_state_path.read_text(encoding="utf-8"))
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
                if _BLOB_ID_RE.fullmatch(blob_id) is None or not (self._clipboard_blobs_dir / blob_id).is_file():
                    continue
                mime = str(item.get("mimeType") or "application/octet-stream")
                fname = str(item.get("fileName") or "clip-file")
                blobs[blob_id] = (mime, fname)
            valid_entries.append(dict(item))
        with self._clipboard_lock:
            self._clipboard_entries = valid_entries
            self._clipboard_blobs = blobs
            self._cleanup_orphaned_blobs_locked()

    def _persist_clipboard_state_locked(self) -> None:
        payload = {
            "schema": "echo.clipboard.v1",
            "entries": self._clipboard_entries[:10],
        }
        with contextlib.suppress(OSError):
            self._clipboard_state_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self._clipboard_state_path.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self._clipboard_state_path)

    def subscribe_clipboard_events(
        self, *, loop: asyncio.AbstractEventLoop
    ) -> tuple[asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=32)
        entry = (loop, queue)
        with self._clipboard_sub_lock:
            self._clipboard_subscribers.add(entry)
        return entry

    def unsubscribe_clipboard_events(
        self, entry: tuple[asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]
    ) -> None:
        with self._clipboard_sub_lock:
            self._clipboard_subscribers.discard(entry)

    def _publish_clipboard_event(self, snapshot: dict[str, Any]) -> None:
        with self._clipboard_sub_lock:
            subscribers = list(self._clipboard_subscribers)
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
        with self._clipboard_lock:
            if cleaned_id:
                self._clipboard_entries = [
                    item for item in self._clipboard_entries if item.get("id") != cleaned_id
                ]
            self._cleanup_orphaned_blobs_locked()
            self._persist_clipboard_state_locked()
            snapshot = [dict(entry) for entry in self._clipboard_entries]
        result = {
            "schema": "echo.clipboard.v1",
            "latest": snapshot[0] if snapshot else None,
            "items": snapshot,
        }
        self._publish_clipboard_event(result)
        return result

    def clear_clipboard(self, actor: str = "") -> dict[str, Any]:
        _ = actor
        with self._clipboard_lock:
            self._clipboard_entries.clear()
            self._cleanup_orphaned_blobs_locked()
            self._persist_clipboard_state_locked()
        result = {"schema": "echo.clipboard.v1", "latest": None, "items": []}
        self._publish_clipboard_event(result)
        return result

    @property
    def managed(self) -> bool:
        return not self._external

    def _read_state(self) -> dict[str, Any]:
        if not self._path.exists():
            return _empty_state()
        try:
            payload = json.loads(self._path.read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ValueError("invalid device link state") from exc
        if not isinstance(payload, dict) or payload.get("schema") != DEVICE_LINK_SCHEMA:
            raise ValueError("invalid device link state schema")
        if not isinstance(payload.get("enabled"), bool):
            raise ValueError("invalid device link enabled state")
        raw_devices = payload.get("devices")
        if not isinstance(raw_devices, list) or len(raw_devices) > MAX_PAIRED_DEVICES:
            raise ValueError("invalid device link device registry")
        seen: set[str] = set()
        devices: list[dict[str, Any]] = []
        for raw in raw_devices:
            if not isinstance(raw, dict):
                raise ValueError("invalid device link device record")
            device_id = raw.get("id")
            digest = raw.get("credentialDigest")
            if (
                not isinstance(device_id, str)
                or _DEVICE_ID.fullmatch(device_id) is None
                or device_id in seen
                or not isinstance(digest, str)
                or re.fullmatch(r"[0-9a-f]{64}", digest) is None
            ):
                raise ValueError("invalid device link device record")
            seen.add(device_id)
            devices.append(
                {
                    "id": device_id,
                    "credentialDigest": digest,
                    "pairedAt": max(0, int(raw.get("pairedAt") or 0)),
                    "lastSeenAt": max(0, int(raw.get("lastSeenAt") or 0)),
                    "platform": _safe_text(raw.get("platform"), 32) or "unknown",
                    "brand": _safe_text(raw.get("brand"), 64),
                    "model": _safe_text(raw.get("model"), 96),
                    "version": _safe_text(raw.get("version"), 32),
                }
            )
        return {
            "schema": DEVICE_LINK_SCHEMA,
            "enabled": bool(payload["enabled"]),
            "devices": devices,
        }

    def _write_state_locked(self) -> None:
        write_auth_store(self._state, self._path)

    def _credential_digest(self, token: str) -> str:
        return hmac.new(
            self._credential_key,
            token.encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()

    def _prune_invitations_locked(self, now: float) -> None:
        self._invitations = {
            digest: expires_at
            for digest, expires_at in self._invitations.items()
            if expires_at > now
        }

    def _install_managed_auth(self, coordinator: Any) -> None:
        server = getattr(coordinator, "ws_server", None)
        if server is None or not hasattr(server, "_check_auth"):
            raise DeviceLinkError(503, "Agent device transport is incompatible")
        # A non-empty unpredictable fallback keeps the upstream transport in
        # authenticated mode. The actual decision is the keyed, per-device
        # validator below; random fallback still fails closed if hook semantics
        # change in a future Agent release.
        server.auth_token = secrets.token_urlsafe(32)
        server._check_auth = self._check_hello_auth
        server.is_per_device_auth = True

    def _check_hello_auth(self, message: dict[str, Any]) -> bool:
        params = message.get("params")
        if not isinstance(params, dict):
            return False
        from appliance.agent_api.devices import normalize_device_hello

        try:
            params = normalize_device_hello(params)
        except (ValueError, TypeError):
            return False
        device_id = params.get("tentacle_id")
        token = params.get("auth_token") or params.get("token")
        if (
            not isinstance(device_id, str)
            or _DEVICE_ID.fullmatch(device_id) is None
            or not isinstance(token, str)
            or not 16 <= len(token) <= 512
        ):
            return False

        digest = self._credential_digest(token)
        now = self._clock()
        with self._state_lock:
            for device in self._state["devices"]:
                if device["id"] != device_id:
                    continue
                if not hmac.compare_digest(device["credentialDigest"], digest):
                    return False
                device["lastSeenAt"] = int(now)
                device["platform"] = _safe_text(params.get("platform"), 32) or "unknown"
                device["brand"] = _safe_text(params.get("brand"), 64)
                device["model"] = _safe_text(params.get("model"), 96)
                device["version"] = _safe_text(params.get("version"), 32)
                self._write_state_locked()
                return True

            self._prune_invitations_locked(now)
            expires_at = self._invitations.get(digest)
            if expires_at is None or expires_at <= now:
                return False
            if len(self._state["devices"]) >= MAX_PAIRED_DEVICES:
                return False
            self._invitations.pop(digest, None)
            self._state["devices"].append(
                {
                    "id": device_id,
                    "credentialDigest": digest,
                    "pairedAt": int(now),
                    "lastSeenAt": int(now),
                    "platform": _safe_text(params.get("platform"), 32) or "unknown",
                    "brand": _safe_text(params.get("brand"), 64),
                    "model": _safe_text(params.get("model"), 96),
                    "version": _safe_text(params.get("version"), 32),
                }
            )
            self._write_state_locked()
            return True

    def authenticate_device(self, device_id: str, token: str) -> bool:
        """Validate one managed per-device credential for non-WebSocket APIs.

        Agent compatibility mode intentionally returns ``False``: its shared
        credential cannot identify or revoke one phone safely.  Pairing also
        has to be enabled, so disabling Device Link closes both transports.
        """

        if (
            self._external
            or not self._state["enabled"]
            or _DEVICE_ID.fullmatch(device_id) is None
            or not isinstance(token, str)
            or not 16 <= len(token) <= 512
        ):
            return False
        digest = self._credential_digest(token)
        with self._state_lock:
            for device in self._state["devices"]:
                if device["id"] != device_id:
                    continue
                if not hmac.compare_digest(device["credentialDigest"], digest):
                    return False
                now = int(self._clock())
                if now - int(device.get("lastSeenAt") or 0) >= 15:
                    device["lastSeenAt"] = now
                    self._write_state_locked()
                return True
        return False

    def add_revocation_listener(self, listener: Callable[[str], None]) -> None:
        """Run *listener(device_id)* after a managed device is revoked."""

        self._revocation_listeners.append(listener)

    def pairing_generation(self, device_id: str) -> str | None:
        """Return an opaque id for the device's *current* pairing, if any.

        A device id is client supplied, so re-pairing can reuse it.  Every
        pairing mints a fresh credential, so a hash of that credential digest
        distinguishes generations without exposing the digest itself.
        Dependent grants must be bound to this value, not the bare device id.
        """

        if self._external or _DEVICE_ID.fullmatch(device_id) is None:
            return None
        with self._state_lock:
            for device in self._state["devices"]:
                if device["id"] == device_id:
                    return hashlib.sha256(
                        b"echo-os/device-link/pairing/v1:"
                        + device["credentialDigest"].encode("ascii")
                    ).hexdigest()[:32]
        return None

    def managed_device(self, device_id: str) -> dict[str, Any] | None:
        """Return a bounded public managed-device record, never its digest."""

        if self._external or _DEVICE_ID.fullmatch(device_id) is None:
            return None
        live = self._live_devices()
        with self._state_lock:
            record = next(
                (dict(item) for item in self._state["devices"] if item["id"] == device_id),
                None,
            )
        if record is None:
            return None
        return self._public_device(record, live.get(device_id))

    def _listener_active(self) -> bool:
        server = getattr(getattr(self._coordinator, "ws_server", None), "_server", None)
        return server is not None

    async def startup(self) -> None:
        if self._external or not self._state["enabled"]:
            return
        try:
            await self._start_managed()
        except Exception as exc:  # noqa: BLE001 - report unavailable, don't break OS boot
            self._startup_error = _safe_text(exc, 256) or "device listener failed to start"

    async def shutdown(self) -> None:
        if self._external or self._coordinator is None or not self._listener_active():
            return
        with contextlib.suppress(Exception):
            await self._coordinator.stop()

    async def _start_managed(self) -> None:
        if self._listener_active():
            return
        if self._coordinator is None:
            if self._coordinator_factory is None:
                raise DeviceLinkError(503, "Agent device transport is unavailable")
            self._coordinator = self._coordinator_factory()
        self._bind_super_device_bridge(self._coordinator)
        self._install_managed_auth(self._coordinator)
        await self._coordinator.start()
        self._startup_error = ""
        with contextlib.suppress(Exception):
            from appliance.agent_api.devices import set_active_device_coordinator

            set_active_device_coordinator(self._coordinator)

    async def enable(self) -> dict[str, Any]:
        if self._external:
            return self.status()
        async with self._lifecycle_lock:
            try:
                await self._start_managed()
            except DeviceLinkError:
                raise
            except OSError as exc:
                raise DeviceLinkError(503, "LAN device listener could not start") from exc
            except Exception as exc:  # noqa: BLE001 - dependency boundary
                raise DeviceLinkError(503, "Agent device transport could not start") from exc
            with self._state_lock:
                self._state["enabled"] = True
                self._write_state_locked()
        return self.status()

    async def disable(self) -> dict[str, Any]:
        if self._external:
            raise DeviceLinkError(409, "Agent owns this development device listener")
        async with self._lifecycle_lock:
            if self._coordinator is not None and self._listener_active():
                try:
                    await self._coordinator.stop()
                except Exception as exc:  # noqa: BLE001 - dependency boundary
                    raise DeviceLinkError(503, "LAN device listener could not stop") from exc
            with contextlib.suppress(Exception):
                from appliance.agent_api.devices import set_active_device_coordinator

                set_active_device_coordinator(None)
            with self._state_lock:
                self._invitations.clear()
                self._state["enabled"] = False
                self._write_state_locked()
        return self.status()

    def create_pairing_invitation(self, *, request_host: str = "") -> dict[str, Any]:
        if (not self._external and not self._state["enabled"]) or not self._listener_active():
            raise DeviceLinkError(409, "LAN device connection is not enabled")
        lan_host = (
            self._public_host
            or _safe_lan_host(request_host)
            or (
                _safe_lan_host(self._lan_ip_resolver())
                if self._allow_host_resolver_fallback
                else None
            )
        )
        remote_status = self._remote_status()
        remote_device_link = bool(remote_status.get("features", {}).get("deviceLink"))
        if lan_host is None and not remote_device_link:
            raise DeviceLinkError(503, "a reachable LAN device host is not configured")
        ws_url = (
            str(remote_status["endpoint"]).replace("https://", "wss://", 1)
            + "/api/appliance/device-link/ws"
            if remote_device_link
            else f"ws://{lan_host}:{self._ws_port}"
        )
        if self._external:
            token = _safe_text(
                getattr(getattr(self._coordinator, "ws_server", None), "auth_token", ""),
                512,
            )
            if not token:
                raise DeviceLinkError(503, "Agent pairing credential is unavailable")
            expires_at: int | None = None
            credential_mode = "shared"
        else:
            token = secrets.token_urlsafe(24)
            expires_at = int(self._clock()) + PAIRING_INVITATION_SECONDS
            with self._state_lock:
                self._prune_invitations_locked(self._clock())
                self._invitations[self._credential_digest(token)] = expires_at
            credential_mode = "per-device"
        sync_base_url: str | None = None
        sync_transport: str | None = None
        if not self._external:
            remote_features = remote_status.get("features")
            if (
                isinstance(remote_features, dict)
                and bool(remote_features.get("fileSync"))
                and isinstance(remote_status.get("endpoint"), str)
            ):
                sync_base_url = str(remote_status["endpoint"])
                sync_transport = "tailnet-https"
            elif self._device_sync_port is not None and lan_host is not None:
                sync_base_url = f"http://{lan_host}:{self._device_sync_port}"
                sync_transport = "lan-http"
        connect_string = f"echo://join?ws={quote(ws_url, safe='')}&token={quote(token, safe='')}"
        if sync_base_url is not None:
            connect_string += f"&sync={quote(sync_base_url, safe='')}"
        invitation: dict[str, Any] = {
            "schema": "echo.device-link.invitation.v1",
            "scope": "private-network" if remote_device_link else "lan",
            "wsUrl": ws_url,
            "connectString": connect_string,
            "expiresAt": expires_at,
            "credentialMode": credential_mode,
        }
        if sync_base_url is not None:
            invitation["deviceSync"] = {
                "baseUrl": sync_base_url,
                "protocolVersion": 1,
                "transport": sync_transport,
            }
        return invitation

    def _live_devices(self) -> dict[str, Any]:
        pool = getattr(self._coordinator, "pool", None)
        if pool is None:
            return {}
        try:
            return {str(device.tentacle_id): device for device in pool.all()}
        except Exception:  # noqa: BLE001 - Agent compatibility boundary
            return {}

    @staticmethod
    def _public_device(record: dict[str, Any], live: Any | None) -> dict[str, Any]:
        meta = getattr(live, "meta", {}) if live is not None else {}
        if not isinstance(meta, dict):
            meta = {}
        capabilities = getattr(live, "capabilities", ()) if live is not None else ()
        safe_capabilities = [
            _safe_text(item, 96) for item in list(capabilities)[:8] if _safe_text(item, 96)
        ]
        status = _safe_text(getattr(getattr(live, "status", None), "value", ""), 24)
        return {
            "id": record["id"],
            "type": _safe_text(getattr(getattr(live, "tentacle_type", None), "value", "mobile"), 24)
            or "mobile",
            "platform": _safe_text(getattr(live, "platform", ""), 32)
            or record.get("platform")
            or "unknown",
            "brand": _safe_text(meta.get("brand"), 64) or record.get("brand", ""),
            "model": _safe_text(meta.get("model"), 96) or record.get("model", ""),
            "version": _safe_text(meta.get("version"), 32) or record.get("version", ""),
            "status": status or ("online" if live is not None else "offline"),
            "online": bool(live is not None and getattr(live, "is_online", False)),
            "busy": bool(live is not None and getattr(live, "is_busy", False)),
            "battery": (
                int(meta["battery"])
                if isinstance(meta.get("battery"), (int, float))
                and not isinstance(meta.get("battery"), bool)
                and 0 <= int(meta["battery"]) <= 100
                else None
            ),
            "charging": bool(meta.get("is_charging", False)),
            "currentApp": _safe_text(meta.get("current_app"), 128),
            "pairedAt": record.get("pairedAt"),
            "lastSeenAt": record.get("lastSeenAt"),
            "capabilities": safe_capabilities,
            "totalCapabilities": len(capabilities),
            "individuallyRevocable": "credentialDigest" in record,
        }

    def _remote_status(self) -> dict[str, Any]:
        if self._remote_access is None:
            return unavailable_remote_access_status()
        self._remote_access.set_device_link_available(
            self.managed and bool(self._state["enabled"]) and self._listener_active()
        )
        return self._remote_access.status()

    async def serve_socket(self, websocket: WebSocket) -> None:
        if not self.managed or not self._state["enabled"] or not self._listener_active():
            await websocket.close(code=1008, reason="device link is disabled")
            return
        from appliance.agent_api.devices import serve_device_socket

        await serve_device_socket(websocket, self._coordinator)

    def status(self) -> dict[str, Any]:
        live = self._live_devices()
        if self._external:
            # The upstream compatibility listener retains online devices only;
            # synthesize bounded public records without inventing persistence.
            records = [
                {
                    "id": device_id,
                    "pairedAt": None,
                    "lastSeenAt": None,
                    "platform": "unknown",
                    "brand": "",
                    "model": "",
                    "version": "",
                }
                for device_id in sorted(live)[:MAX_PAIRED_DEVICES]
            ]
        else:
            with self._state_lock:
                records = [dict(item) for item in self._state["devices"]]
        devices = [self._public_device(record, live.get(record["id"])) for record in records]
        enabled = self._external or bool(self._state["enabled"])
        listener_active = self._listener_active()
        return {
            "schema": DEVICE_LINK_SCHEMA,
            "enabled": enabled,
            "listenerActive": listener_active,
            "mode": "agent-shared" if self._external else "echo-managed",
            "scope": "lan",
            "wsPort": self._ws_port,
            "canManageListener": not self._external,
            "canPair": enabled and listener_active,
            "pairedDeviceCount": len(devices),
            "onlineDeviceCount": sum(1 for device in devices if device["online"]),
            "devices": devices,
            "startupError": self._startup_error,
            "transport": {
                "protocol": "websocket",
                "encrypted": False,
                "authenticated": True,
            },
            "remoteAccess": self._remote_status(),
        }

    async def revoke_device(self, device_id: str) -> dict[str, Any]:
        if _DEVICE_ID.fullmatch(device_id) is None:
            raise DeviceLinkError(422, "invalid device id")
        if self._external:
            raise DeviceLinkError(409, "shared Agent credentials cannot revoke one device")
        with self._state_lock:
            remaining = [item for item in self._state["devices"] if item["id"] != device_id]
            if len(remaining) == len(self._state["devices"]):
                raise DeviceLinkError(404, "paired device not found")
            self._state["devices"] = remaining
            self._write_state_locked()
        for listener in list(self._revocation_listeners):
            # Dependent state (sync grants, upload sessions) is also bound to
            # the pairing generation, so a failing listener cannot re-grant.
            with contextlib.suppress(Exception):
                listener(device_id)
        connection = getattr(getattr(self._coordinator, "ws_server", None), "_connections", {}).get(
            device_id
        )
        if connection is not None:
            with contextlib.suppress(Exception):
                await connection.close(code=1008, reason="device link revoked")
        return self.status()


def create_device_link_router(
    service: DeviceLinkService,
    *,
    jwt_secret: str | None = None,
    approval: HighRiskApprovalService,
    audit: ApplianceAudit,
    authenticator: ApplianceAuthenticator | None = None,
) -> APIRouter:
    router = APIRouter(prefix="/api/appliance/device-link", tags=["appliance", "device-link"])

    @router.websocket("/ws")
    async def device_socket(websocket: WebSocket) -> None:
        # Device credentials are verified by device/hello, not administrator JWTs.
        await service.serve_socket(websocket)

    resolved_auth = resolve_authenticator(
        jwt_secret=jwt_secret, authenticator=authenticator
    )
    require_operator = resolved_auth.operator_dependency()

    from appliance.agent_api.devices import (
        create_device_mirror_router,
        create_device_remote_desktop_router,
        create_device_task_workspace_router,
    )

    router.include_router(
        create_device_task_workspace_router(lambda: service._coordinator),
        dependencies=[Depends(require_operator)],
    )

    router.include_router(
        create_device_mirror_router(lambda: service._coordinator),
        dependencies=[Depends(require_operator)],
    )

    router.include_router(
        create_device_remote_desktop_router(lambda: service._coordinator),
        dependencies=[Depends(require_operator)],
    )

    def _record(*, actor: str, action: str, target: str, outcome: str) -> None:
        try:
            audit.record(actor=actor, action=action, target=target, outcome=outcome)
        except (OSError, AuditIntegrityError) as exc:
            raise HTTPException(
                status_code=503, detail="appliance audit integrity check failed"
            ) from exc

    def _authorize(
        request: Request,
        *,
        actor: str,
        action: str,
        target: str,
    ) -> None:
        consume_request_approval(
            request,
            approval,
            actor=actor,
            action=action,
            target=target,
        )
        _record(actor=actor, action=action, target=target, outcome="attempted")

    @router.get("")
    def status(_actor: str = Depends(require_operator)) -> dict[str, Any]:
        return service.status()

    @router.get("/discovery")
    def discovery_status(_actor: str = Depends(require_operator)) -> dict[str, Any]:
        active = getattr(service._coordinator, "discovery", None)
        return active.snapshot() if active else {"available": False, "error": "", "devices": []}

    @router.post("/enable")
    async def enable(
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        action = DEVICE_LINK_ENABLE_ACTION
        target = DEVICE_LINK_LAN_TARGET
        _authorize(request, actor=actor, action=action, target=target)
        try:
            result = await service.enable()
        except DeviceLinkError as exc:
            _record(actor=actor, action=action, target=target, outcome="failed")
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
        _record(actor=actor, action=action, target=target, outcome="succeeded")
        return result

    @router.post("/disable")
    async def disable(
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        action = DEVICE_LINK_DISABLE_ACTION
        target = DEVICE_LINK_LAN_TARGET
        _authorize(request, actor=actor, action=action, target=target)
        try:
            result = await service.disable()
        except DeviceLinkError as exc:
            _record(actor=actor, action=action, target=target, outcome="failed")
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
        _record(actor=actor, action=action, target=target, outcome="succeeded")
        return result

    @router.post("/pairing-invitations")
    def create_invitation(
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        action = DEVICE_LINK_PAIR_ACTION
        target = DEVICE_LINK_LAN_TARGET
        _authorize(request, actor=actor, action=action, target=target)
        try:
            result = service.create_pairing_invitation(request_host=request.url.hostname or "")
        except DeviceLinkError as exc:
            _record(actor=actor, action=action, target=target, outcome="failed")
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
        _record(actor=actor, action=action, target=target, outcome="succeeded")
        return result

    @router.delete("/devices/{device_id}")
    async def revoke_device(
        device_id: str,
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        if _DEVICE_ID.fullmatch(device_id) is None:
            raise HTTPException(status_code=422, detail="invalid device id")
        action = DEVICE_LINK_REVOKE_ACTION
        _authorize(request, actor=actor, action=action, target=device_id)
        try:
            result = await service.revoke_device(device_id)
        except DeviceLinkError as exc:
            _record(actor=actor, action=action, target=device_id, outcome="failed")
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
        _record(actor=actor, action=action, target=device_id, outcome="succeeded")
        return result

    @router.get("/clipboard")
    def read_clipboard(actor: str = Depends(require_operator)) -> dict[str, Any]:
        return service.get_clipboard(actor)

    @router.get("/clipboard/events")
    async def stream_clipboard_events(
        request: Request,
        once: bool = Query(False),
        actor: str = Depends(require_operator),
    ) -> StreamingResponse:
        loop = asyncio.get_running_loop()
        subscription = service.subscribe_clipboard_events(loop=loop)
        queue = subscription[1]

        async def _generate():
            try:
                initial = {
                    "schema": "echo.clipboard.events.v1",
                    "actor": actor,
                    "snapshot": service.get_clipboard(actor),
                }
                yield f"event: ready\ndata: {json.dumps(initial, ensure_ascii=False)}\n\n"
                if once:
                    return
                while True:
                    if await request.is_disconnected():
                        break
                    try:
                        msg = await asyncio.wait_for(queue.get(), timeout=20.0)
                        encoded = json.dumps(msg["data"], ensure_ascii=False)
                        yield f"event: {msg['event']}\ndata: {encoded}\n\n"
                    except TimeoutError:
                        yield ": keepalive\n\n"
            finally:
                service.unsubscribe_clipboard_events(subscription)

        return StreamingResponse(
            _generate(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    @router.post("/clipboard")
    def write_clipboard(
        body: ClipboardPushPayload,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        try:
            return service.push_clipboard(
                actor,
                text=body.text,
                source_device=body.sourceDevice,
                source_platform=body.sourcePlatform,
                kind=body.kind,
                otp_code=body.otpCode,
            )
        except DeviceLinkError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    @router.post("/clipboard/file")
    async def write_clipboard_file(
        file: UploadFile = File(...),
        sourceDevice: str = Form("ECHO OS"),
        sourcePlatform: str = Form("desktop"),
        note: str = Form(""),
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        raw = await file.read(MAX_CLIPBOARD_BLOB_BYTES + 1)
        try:
            return service.push_clipboard_file(
                actor,
                filename=file.filename or "clip-file",
                content_type=file.content_type or "",
                data=raw,
                source_device=sourceDevice,
                source_platform=sourcePlatform,
                note=note,
            )
        except DeviceLinkError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    @router.get("/clipboard/blobs/{blob_id}")
    def download_clipboard_blob(
        blob_id: str,
        download: bool = Query(False),
        actor: str = Depends(require_operator),
    ) -> Response:
        _ = actor
        try:
            data, mime_type, filename = service.read_clipboard_blob(blob_id)
        except DeviceLinkError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
        disposition = "attachment" if download else "inline"
        encoded_name = quote(filename)
        return Response(
            content=data,
            media_type=mime_type,
            headers={
                "Content-Disposition": f"{disposition}; filename*=UTF-8''{encoded_name}",
                "Cache-Control": "private, max-age=300",
            },
        )

    @router.delete("/clipboard/{entry_id}")
    def delete_clipboard_item(
        entry_id: str, actor: str = Depends(require_operator)
    ) -> dict[str, Any]:
        return service.remove_clipboard_item(actor, entry_id)

    @router.delete("/clipboard")
    def erase_clipboard(actor: str = Depends(require_operator)) -> dict[str, Any]:
        return service.clear_clipboard(actor)

    @router.websocket("/devices/{device_id}/mirror/live-ws")
    async def mirror_live_socket(websocket: WebSocket, device_id: str) -> None:
        cookie_token = next(
            (
                str(websocket.cookies.get(name) or "").strip()
                for name in session_cookie_names()
                if str(websocket.cookies.get(name) or "").strip()
            ),
            "",
        )
        token = (
            str(websocket.query_params.get("token") or "").strip()
            or resolved_auth.bearer_token(websocket.headers.get("authorization"))
            or cookie_token
        )
        if resolved_auth.required and resolved_auth.verified_claims(token) is None:
            await websocket.close(code=1008, reason="unauthorized")
            return
        if _DEVICE_ID.fullmatch(device_id) is None:
            await websocket.close(code=1008, reason="invalid device id")
            return
        coordinator = service._coordinator
        relay = getattr(coordinator, "screen_relay", None) if coordinator is not None else None
        device = coordinator.pool.get(device_id) if coordinator is not None and getattr(coordinator, "pool", None) is not None else None
        if relay is None or device is None or not getattr(device, "is_online", False):
            await websocket.close(code=1008, reason="device offline")
            return
        await websocket.accept()
        await relay.add_subscriber(device_id, websocket)
        raw_bitrate = websocket.query_params.get("bitrate")
        try:
            initial_bitrate = max(MIN_LIVE_BITRATE, min(MAX_LIVE_BITRATE, int(raw_bitrate))) if raw_bitrate else DEFAULT_LIVE_BITRATE
        except ValueError:
            initial_bitrate = DEFAULT_LIVE_BITRATE
        ws_server = getattr(coordinator, "ws_server", None)
        if ws_server is not None and hasattr(ws_server, "send_json"):
            with contextlib.suppress(Exception):
                await ws_server.send_json(
                    device_id,
                    {"method": "mirror_live/start", "payload": {"fps": 60, "audio": True, "maxWidth": 720, "bitrate": initial_bitrate}},
                )
        try:
            while True:
                msg = await websocket.receive()
                if msg.get("type") == "websocket.disconnect":
                    break
                text = msg.get("text")
                if not isinstance(text, str):
                    continue
                trimmed = text.strip()
                if trimmed == "stop":
                    break
                if trimmed.startswith("{"):
                    with contextlib.suppress(Exception):
                        action_obj = json.loads(trimmed)
                        action = str(action_obj.get("action") or "").strip().lower()
                        if action == "stop":
                            break
                        if action == "keyframe" and ws_server is not None and hasattr(ws_server, "send_json"):
                            await ws_server.send_json(
                                device_id,
                                {"method": "mirror_live/keyframe", "payload": {}},
                            )
                        elif action == "bitrate" and ws_server is not None and hasattr(ws_server, "send_json"):
                            req_br = max(
                                MIN_LIVE_BITRATE,
                                min(MAX_LIVE_BITRATE, int(action_obj.get("bitrate", DEFAULT_LIVE_BITRATE))),
                            )
                            await ws_server.send_json(
                                device_id,
                                {"method": "mirror_live/bitrate", "payload": {"bitrate": req_br}},
                            )
        except WebSocketDisconnect:
            pass
        finally:
            await relay.remove_subscriber(websocket)
            remaining = relay._subscribers.get(device_id, []) if hasattr(relay, "_subscribers") else []
            if not remaining and ws_server is not None and hasattr(ws_server, "send_json"):
                with contextlib.suppress(Exception):
                    await ws_server.send_json(device_id, {"method": "mirror_live/stop", "payload": {}})

    return router


__all__ = [
    "DEFAULT_DEVICE_SYNC_PORT",
    "DEFAULT_TENTACLE_PORT",
    "DEVICE_LINK_DISABLE_ACTION",
    "DEVICE_LINK_ENABLE_ACTION",
    "DEVICE_LINK_LAN_TARGET",
    "DEVICE_LINK_PAIR_ACTION",
    "DEVICE_LINK_REVOKE_ACTION",
    "DEVICE_LINK_SCHEMA",
    "DeviceLinkError",
    "DeviceLinkService",
    "PAIRING_INVITATION_SECONDS",
    "create_device_link_router",
]
