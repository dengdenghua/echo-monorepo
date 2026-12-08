"""Shared constants, errors, schemas, and network/OTP helpers for Device Link."""

from __future__ import annotations

import ipaddress
import re
import socket
from typing import Any

from pydantic import BaseModel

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
_OTP_CONTEXT_RE = re.compile(
    r"(?:验证码|校验码|动态码|安全码|口令|verification\s*code|one-time\s*(?:code|password)|otp)",
    re.IGNORECASE,
)
_OTP_DIGITS_RE = re.compile(r"(?<!\d)(\d{4,8})(?!\d)")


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


def _extract_otp_code(text: str) -> str:
    match = _OTP_CONTEXT_RE.search(text)
    if not match:
        return ""
    after = _OTP_DIGITS_RE.search(text, match.end())
    if after:
        return after.group(1)
    anywhere = _OTP_DIGITS_RE.search(text)
    return anywhere.group(1) if anywhere else ""
