"""Safe projection of Echo's optional private-network gateway.

The appliance process never receives a host network-management capability or
an arbitrary command surface.  Production remote access is provided by the
official Tailscale container in ``docker-compose.remote-access.yml``.  This
module only monitors that sidecar's fixed health endpoint and publishes a
credential-free product status to authenticated Echo clients.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

REMOTE_ACCESS_SCHEMA = "echo.remote-access.v1"
REMOTE_ACCESS_PROVIDER_ENV = "ECHO_REMOTE_ACCESS_PROVIDER"
REMOTE_ACCESS_URL_ENV = "ECHO_REMOTE_ACCESS_URL"
TAILSCALE_SIDECAR_PROVIDER = "tailscale-sidecar"
NATIVE_WIREGUARD_PROVIDER = "native-wireguard"
NATIVE_TAILSCALE_PROVIDER = "native-tailscale"
NATIVE_REMOTE_STATUS_FILE = "/run/echo-os/remote-access.json"
TAILSCALE_HEALTH_URL = "http://tailscale:9002/healthz"
DEFAULT_MONITOR_SECONDS = 5.0
_DNS_LABEL = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")


def _tailscale_endpoint(value: str) -> str:
    parsed = urlsplit(value.strip())
    try:
        port = parsed.port
    except ValueError as exc:
        raise ValueError("invalid Tailscale remote-access URL port") from exc
    hostname = (parsed.hostname or "").rstrip(".").casefold()
    if (
        parsed.scheme.casefold() != "https"
        or not hostname
        or not hostname.endswith(".ts.net")
        or hostname == "ts.net"
        or len(hostname) > 253
        or any(_DNS_LABEL.fullmatch(label) is None for label in hostname.split("."))
        or parsed.username is not None
        or parsed.password is not None
        or port not in {None, 443}
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("ECHO_REMOTE_ACCESS_URL must be one HTTPS *.ts.net origin")
    return f"https://{hostname}"


def _wireguard_endpoint(value: str) -> str:
    parsed = urlsplit(value.strip())
    try:
        port = parsed.port
    except ValueError as exc:
        raise ValueError("invalid WireGuard remote-access URL port") from exc
    scheme = parsed.scheme.casefold()
    hostname = (parsed.hostname or "").rstrip(".").casefold()
    if (
        scheme not in {"http", "https"}
        or not hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("ECHO_REMOTE_ACCESS_URL for WireGuard must be an http/https origin")
    host_fmt = f"[{hostname}]" if ":" in hostname else hostname
    port_suffix = f":{port}" if port is not None else ""
    return f"{scheme}://{host_fmt}{port_suffix}"


def _read_native_remote_status(status_file: str | Path, expected_provider: str) -> bool:
    try:
        payload = json.loads(Path(status_file).read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return False
    return (
        isinstance(payload, dict)
        and payload.get("provider") == expected_provider
        and payload.get("available") is True
    )


def _probe_native_wireguard(
    status_file: str | Path = NATIVE_REMOTE_STATUS_FILE,
    iface: str = "wg0",
) -> bool:
    operstate = Path("/sys/class/net") / iface / "operstate"
    try:
        if operstate.is_file():
            state = operstate.read_text(encoding="utf-8", errors="replace").strip().casefold()
            if state in {"up", "unknown"}:
                return True
    except OSError:
        pass
    return _read_native_remote_status(status_file, "wireguard")


def _probe_native_tailscale(status_file: str | Path = NATIVE_REMOTE_STATUS_FILE) -> bool:
    return _read_native_remote_status(status_file, "tailscale")


def _probe_tailscale_sidecar() -> bool:
    request = urllib.request.Request(
        TAILSCALE_HEALTH_URL,
        headers={"User-Agent": "Echo-Remote-Access-Monitor/1"},
        method="GET",
    )
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(request, timeout=2.0) as response:  # nosec B310 - fixed URL
            response.read(64)
            return response.status == 200
    except (OSError, TimeoutError, urllib.error.HTTPError, urllib.error.URLError):
        return False


def unavailable_remote_access_status() -> dict[str, Any]:
    return {
        "schema": REMOTE_ACCESS_SCHEMA,
        "provider": "none",
        "mode": "not-configured",
        "configured": False,
        "available": False,
        "state": "not-configured",
        "scope": "none",
        "endpoint": None,
        "lastCheckedAt": None,
        "transport": {
            "protocol": "none",
            "encrypted": False,
            "tailnetOnly": False,
        },
        "features": {
            "desktopWeb": False,
            "deviceLink": False,
            "fileSync": False,
            "photoSync": False,
        },
        "reason": "private network or relay is not configured",
    }


class RemoteAccessService:
    """Monitor one fixed Tailscale Serve sidecar without handling its secret."""

    def __init__(
        self,
        *,
        provider: str = "",
        endpoint: str = "",
        probe: Callable[[], bool] | None = None,
        clock: Callable[[], float] = time.time,
        monitor_seconds: float = DEFAULT_MONITOR_SECONDS,
    ) -> None:
        normalized_provider = provider.strip().casefold()
        supported = {
            "",
            TAILSCALE_SIDECAR_PROVIDER,
            NATIVE_WIREGUARD_PROVIDER,
            NATIVE_TAILSCALE_PROVIDER,
        }
        if normalized_provider not in supported:
            raise ValueError("unsupported Echo remote-access provider")
        if normalized_provider and not endpoint.strip():
            raise ValueError(f"ECHO_REMOTE_ACCESS_URL is required for {normalized_provider}")
        if not normalized_provider and endpoint.strip():
            raise ValueError("ECHO_REMOTE_ACCESS_PROVIDER is required with a remote-access URL")
        self._provider = normalized_provider
        if normalized_provider == NATIVE_WIREGUARD_PROVIDER:
            self._endpoint = _wireguard_endpoint(endpoint)
            default_probe: Callable[[], bool] = _probe_native_wireguard
        elif normalized_provider == NATIVE_TAILSCALE_PROVIDER:
            self._endpoint = _tailscale_endpoint(endpoint)
            default_probe = _probe_native_tailscale
        elif normalized_provider == TAILSCALE_SIDECAR_PROVIDER:
            self._endpoint = _tailscale_endpoint(endpoint)
            default_probe = _probe_tailscale_sidecar
        else:
            self._endpoint = None
            default_probe = _probe_tailscale_sidecar
        self._probe = probe if probe is not None else default_probe
        self._clock = clock
        self._monitor_seconds = max(1.0, float(monitor_seconds))
        self._lock = threading.RLock()
        self._connected = False
        self._sync_available = False
        self._device_link_available = False
        self._checked_at: int | None = None
        self._monitor_task: asyncio.Task[None] | None = None

    @classmethod
    def from_environment(cls) -> RemoteAccessService:
        return cls(
            provider=os.environ.get(REMOTE_ACCESS_PROVIDER_ENV, ""),
            endpoint=os.environ.get(REMOTE_ACCESS_URL_ENV, ""),
        )

    @property
    def configured(self) -> bool:
        return self._provider in {
            TAILSCALE_SIDECAR_PROVIDER,
            NATIVE_WIREGUARD_PROVIDER,
            NATIVE_TAILSCALE_PROVIDER,
        }

    def set_sync_available(self, available: bool) -> None:
        """Publish whether the authenticated device-sync API mounted safely."""

        with self._lock:
            self._sync_available = bool(available)

    def set_device_link_available(self, available: bool) -> None:
        """Device Link publishes readiness independently of gateway health."""
        with self._lock:
            self._device_link_available = bool(available)

    def status(self) -> dict[str, Any]:
        if not self.configured:
            return unavailable_remote_access_status()
        with self._lock:
            connected = self._connected
            checked_at = self._checked_at
            sync_available = self._sync_available
            device_link_available = self._device_link_available
        is_wireguard = self._provider == NATIVE_WIREGUARD_PROVIDER
        is_native = self._provider in {NATIVE_WIREGUARD_PROVIDER, NATIVE_TAILSCALE_PROVIDER}
        provider_label = "wireguard" if is_wireguard else "tailscale"
        protocol = "wireguard" if is_wireguard else "wireguard+https"
        tailnet_only = not is_wireguard
        gateway_name = "WireGuard" if is_wireguard else "Tailscale"
        return {
            "schema": REMOTE_ACCESS_SCHEMA,
            "provider": provider_label,
            "mode": "native" if is_native else "sidecar",
            "configured": True,
            "available": connected,
            "state": "connected" if connected else "connecting",
            "scope": "private-network",
            "endpoint": self._endpoint,
            "lastCheckedAt": checked_at,
            "transport": {
                "protocol": protocol,
                "encrypted": True,
                "tailnetOnly": tailnet_only,
            },
            "features": {
                "desktopWeb": connected,
                "deviceLink": connected and device_link_available,
                "fileSync": connected and sync_available,
                "photoSync": connected and sync_available,
            },
            "reason": (
                f"{gateway_name} private-network gateway is connected"
                if connected
                else f"{gateway_name} is waiting for authorization or network connectivity"
            ),
        }

    async def refresh(self) -> dict[str, Any]:
        if not self.configured:
            return self.status()
        connected = False
        with contextlib.suppress(Exception):
            connected = bool(await asyncio.to_thread(self._probe))
        with self._lock:
            self._connected = connected
            self._checked_at = max(0, int(self._clock()))
        return self.status()

    async def _monitor(self) -> None:
        while True:
            await asyncio.sleep(self._monitor_seconds)
            await self.refresh()

    async def start(self) -> None:
        if not self.configured or (
            self._monitor_task is not None and not self._monitor_task.done()
        ):
            return
        await self.refresh()
        self._monitor_task = asyncio.create_task(
            self._monitor(),
            name="echo-remote-access-monitor",
        )

    async def stop(self) -> None:
        task = self._monitor_task
        self._monitor_task = None
        if task is None:
            return
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task


__all__ = [
    "NATIVE_REMOTE_STATUS_FILE",
    "NATIVE_TAILSCALE_PROVIDER",
    "NATIVE_WIREGUARD_PROVIDER",
    "REMOTE_ACCESS_PROVIDER_ENV",
    "REMOTE_ACCESS_SCHEMA",
    "REMOTE_ACCESS_URL_ENV",
    "RemoteAccessService",
    "TAILSCALE_HEALTH_URL",
    "TAILSCALE_SIDECAR_PROVIDER",
    "_probe_native_tailscale",
    "_probe_native_wireguard",
    "unavailable_remote_access_status",
]
