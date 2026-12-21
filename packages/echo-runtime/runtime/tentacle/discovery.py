"""Passive, bidirectional discovery of Echo Mobile & ECHO OS UDP beacons.

Discovery is an untrusted LAN hint, never a pairing or execution credential.
"""

from __future__ import annotations

import asyncio
import contextlib
import ipaddress
import json
import os
import re
import socket
import time
from typing import Any
from urllib.parse import urlsplit

BEACON_TYPES = frozenset({"octopus-beacon", "echo-beacon"})
HOST_BEACON_TYPE = "echo-host-beacon"


def _sanitize_remote_url(raw: str | None) -> str:
    text = str(raw or "").strip()
    if not text:
        return ""
    parsed = urlsplit(text)
    if parsed.scheme.lower() not in {"https", "wss"}:
        return ""
    if not parsed.netloc or parsed.username or parsed.password:
        return ""
    return text.rstrip("/")


class DeviceDiscovery(asyncio.DatagramProtocol):
    def __init__(self) -> None:
        self.transport: asyncio.DatagramTransport | None = None
        self.devices: dict[str, dict[str, Any]] = {}
        self.error = ""
        self._port = 9528
        self._ws_port = 8765
        self._http_port: int | None = None
        self._host_name = "ECHO OS"
        self._role = "echo-os"
        self._remote_url = ""
        self._host_id = ""
        self._broadcast_host = True
        self._broadcast_task: asyncio.Task[None] | None = None
        self._last_reply_at: dict[str, float] = {}

    async def start(
        self,
        host: str,
        port: int = 9528,
        *,
        ws_port: int = 8765,
        http_port: int | None = None,
        host_name: str = "ECHO OS",
        role: str = "echo-os",
        remote_url: str | None = None,
        host_id: str | None = None,
        broadcast_host: bool = True,
    ) -> None:
        if self.transport:
            return
        self._port = int(port)
        self._ws_port = int(ws_port)
        self._http_port = int(http_port) if http_port is not None and int(http_port) > 0 else None
        env_host = os.environ.get("ECHO_HOST_NAME", "").strip()
        resolved_name = (host_name or "").strip()
        if resolved_name in {"", "ECHO OS"} and env_host:
            resolved_name = env_host
        self._host_name = str(resolved_name or socket.gethostname() or "ECHO OS")[:64]
        clean_role = str(role or "echo-os").strip().lower()
        self._role = clean_role if clean_role in {"echo-ai", "echo-os"} else "echo-os"
        self._remote_url = _sanitize_remote_url(
            remote_url if remote_url is not None else os.environ.get("ECHO_REMOTE_ACCESS_URL")
        )
        self._host_id = str(host_id or os.environ.get("ECHO_HOST_ID") or "").strip()[:64]
        self._broadcast_host = bool(broadcast_host)
        try:
            transport, _ = await asyncio.get_running_loop().create_datagram_endpoint(
                lambda: self, local_addr=(host, self._port), allow_broadcast=True
            )
            self.transport = transport
            if self._broadcast_host:
                self._broadcast_task = asyncio.create_task(self._host_beacon_loop())
        except OSError:
            self.error = "局域网发现端口不可用，可继续使用配对链接"

    def stop(self) -> None:
        if self._broadcast_task is not None:
            self._broadcast_task.cancel()
            self._broadcast_task = None
        if self.transport:
            self.transport.close()
            self.transport = None
        self._last_reply_at.clear()
        self.devices.clear()

    def set_remote_url(self, remote_url: str | None) -> None:
        """Update the advertised HTTPS remote origin for subsequent UDP beacons."""
        self._remote_url = _sanitize_remote_url(remote_url)

    def _build_host_beacon(self) -> bytes:
        os_label = "ECHO AI" if self._role == "echo-ai" else "ECHO OS"
        payload: dict[str, Any] = {
            "type": HOST_BEACON_TYPE,
            "hostName": self._host_name,
            "wsPort": self._ws_port,
            "os": os_label,
            "role": self._role,
            "protocolVersion": 2,
        }
        if self._http_port is not None:
            payload["httpPort"] = self._http_port
        if self._remote_url:
            payload["remoteUrl"] = self._remote_url
        if self._host_id:
            payload["hostId"] = self._host_id
        return json.dumps(payload, ensure_ascii=False).encode("utf-8")

    def _send_host_beacon(self, addr: tuple[str, int]) -> None:
        if self.transport is None:
            return
        with contextlib.suppress(OSError, RuntimeError):
            self.transport.sendto(self._build_host_beacon(), addr)

    async def _host_beacon_loop(self) -> None:
        while self.transport is not None:
            self._send_host_beacon(("255.255.255.255", self._port))
            try:
                await asyncio.sleep(5.0)
            except asyncio.CancelledError:
                break

    def datagram_received(self, data: bytes, addr: tuple[str, int]) -> None:
        if len(data) > 2048:
            return
        try:
            source = ipaddress.ip_address(addr[0])
            if not source.is_private or source.is_multicast or source.is_unspecified:
                return
            beacon = json.loads(data)
            if not isinstance(beacon, dict) or beacon.get("type") not in BEACON_TYPES:
                return
            device_id = beacon.get("deviceId")
            if not isinstance(device_id, str) or not re.fullmatch(
                r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", device_id
            ):
                return
            self.snapshot()
            if device_id not in self.devices and len(self.devices) >= 128:
                return
            name = beacon.get("deviceName")
            brand = beacon.get("brand")
            model = beacon.get("model")
            app_version = beacon.get("appVersion")
            self.devices[device_id] = {
                "id": device_id,
                "name": "".join(c for c in name[:96] if c.isprintable())
                if isinstance(name, str) and name.strip()
                else device_id,
                "platform": "android",
                "address": str(source),
                "brand": "".join(c for c in brand[:48] if c.isprintable())
                if isinstance(brand, str)
                else "",
                "model": "".join(c for c in model[:64] if c.isprintable())
                if isinstance(model, str)
                else "",
                "appVersion": "".join(c for c in app_version[:32] if c.isprintable())
                if isinstance(app_version, str)
                else "",
                "seen": time.monotonic(),
            }
            if self._broadcast_host:
                now = time.monotonic()
                source_key = str(source)
                if now - self._last_reply_at.get(source_key, 0.0) >= 2.0:
                    self._last_reply_at[source_key] = now
                    self._send_host_beacon((source_key, self._port))
        except (ValueError, UnicodeError, TypeError):
            return

    def snapshot(self) -> dict[str, Any]:
        now = time.monotonic()
        self.devices = {
            key: value for key, value in self.devices.items() if now - value["seen"] < 20
        }
        sorted_devices = sorted(
            self.devices.values(), key=lambda item: float(item["seen"]), reverse=True
        )
        return {
            "available": self.transport is not None,
            "scanning": self.transport is not None,
            "hostBroadcasting": bool(
                self.transport is not None
                and self._broadcast_host
                and self._broadcast_task is not None
                and not self._broadcast_task.done()
            ),
            "error": self.error,
            "devices": [
                {key: value for key, value in device.items() if key != "seen"}
                for device in sorted_devices
            ],
        }
