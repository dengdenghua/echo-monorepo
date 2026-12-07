"""Passive, bidirectional discovery of Echo Mobile & ECHO OS UDP beacons.

Discovery is an untrusted LAN hint, never a pairing or execution credential.
"""

from __future__ import annotations

import asyncio
import contextlib
import ipaddress
import json
import re
import time
from typing import Any

BEACON_TYPES = frozenset({"octopus-beacon", "echo-beacon"})
HOST_BEACON_TYPE = "echo-host-beacon"


class DeviceDiscovery(asyncio.DatagramProtocol):
    def __init__(self) -> None:
        self.transport: asyncio.DatagramTransport | None = None
        self.devices: dict[str, dict[str, Any]] = {}
        self.error = ""
        self._port = 9528
        self._ws_port = 8765
        self._host_name = "ECHO OS"
        self._broadcast_host = True
        self._broadcast_task: asyncio.Task[None] | None = None
        self._last_reply_at: dict[str, float] = {}

    async def start(
        self,
        host: str,
        port: int = 9528,
        *,
        ws_port: int = 8765,
        host_name: str = "ECHO OS",
        broadcast_host: bool = True,
    ) -> None:
        if self.transport:
            return
        self._port = int(port)
        self._ws_port = int(ws_port)
        self._host_name = str(host_name or "ECHO OS")[:64]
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

    def _build_host_beacon(self) -> bytes:
        payload = {
            "type": HOST_BEACON_TYPE,
            "hostName": self._host_name,
            "wsPort": self._ws_port,
            "os": "ECHO OS",
            "protocolVersion": 2,
        }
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
