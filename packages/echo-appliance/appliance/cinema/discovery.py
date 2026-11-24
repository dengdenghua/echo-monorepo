"""Bounded LAN/host auto-discovery for Emby, Jellyfin, Alist/WebDAV, Plex, and local video folders."""

from __future__ import annotations

import asyncio
import contextlib
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import socket
from typing import Any

import httpx

from .parser import VIDEO_EXTENSIONS

_IGNORED_DIRS = frozenset({"@eadir", "#recycle", ".trashes", ".git", "__pycache__"})


def _detect_host_candidates() -> list[str]:
    hosts: list[str] = ["127.0.0.1"]
    with contextlib.suppress(OSError):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.connect(("192.168.1.1", 80))
            local_ip = sock.getsockname()[0]
            if local_ip and local_ip not in hosts and not local_ip.startswith("127."):
                hosts.append(local_ip)
        finally:
            sock.close()
    return hosts


def _udp_probe_emby_jellyfin_sync(timeout: float = 0.45) -> list[dict[str, Any]]:
    discovered: list[dict[str, Any]] = []
    probes = (
        ("jellyfin", b"who is JellyfinServer?"),
        ("emby", b"who is EmbyServer?"),
    )
    for expected_kind, msg in probes:
        with contextlib.suppress(OSError):
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            try:
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
                sock.settimeout(timeout)
                sock.sendto(msg, ("255.255.255.255", 7359))
                while True:
                    try:
                        data, addr = sock.recvfrom(2048)
                    except (TimeoutError, socket.timeout):
                        break
                    with contextlib.suppress(UnicodeDecodeError, json.JSONDecodeError):
                        info = json.loads(data.decode("utf-8"))
                        raw_addr = str(info.get("Address") or f"http://{addr[0]}:8096").rstrip("/")
                        name = str(info.get("Name") or f"LAN {expected_kind.title()}")
                        discovered.append(
                            {
                                "id": f"disc:{expected_kind}:{raw_addr}",
                                "plugin_id": expected_kind,
                                "kind": expected_kind,
                                "name": name,
                                "url": raw_addr,
                                "base_path": "/",
                                "supports_quick_connect": expected_kind == "jellyfin",
                                "requires_auth": True,
                                "mounts": [],
                                "via": "udp-7359",
                            }
                        )
            finally:
                sock.close()
    return discovered


async def _probe_jellyfin_or_emby(host: str, port: int, client: httpx.AsyncClient) -> dict[str, Any] | None:
    base = f"http://{host}:{port}"
    try:
        resp = await asyncio.wait_for(
            client.get(f"{base}/System/Info/Public"),
            timeout=0.5,
        )
    except Exception:  # noqa: BLE001
        return None
    if not resp.is_success:
        return None
    try:
        info = resp.json() or {}
    except Exception:  # noqa: BLE001
        return None
    if not isinstance(info, dict) or not (info.get("ServerName") or info.get("Id") or info.get("Version")):
        return None
    product = str(info.get("ProductName") or "").lower()
    kind = "emby" if "emby" in product else "jellyfin"
    return {
        "id": f"disc:{kind}:{base}",
        "plugin_id": kind,
        "kind": kind,
        "name": str(info.get("ServerName") or f"{kind.title()} ({host})"),
        "url": base,
        "base_path": "/",
        "supports_quick_connect": kind == "jellyfin",
        "requires_auth": True,
        "version": str(info.get("Version") or ""),
        "mounts": [],
        "via": f"http-:{port}",
    }


async def _probe_alist(host: str, port: int, client: httpx.AsyncClient) -> dict[str, Any] | None:
    base = f"http://{host}:{port}"
    try:
        resp = await asyncio.wait_for(
            client.get(f"{base}/api/public/settings"),
            timeout=0.5,
        )
    except Exception:  # noqa: BLE001
        return None
    if not resp.is_success:
        return None
    try:
        payload = resp.json() or {}
    except Exception:  # noqa: BLE001
        return None
    if not isinstance(payload, dict) or payload.get("code") != 200:
        return None

    mounts: list[str] = []
    with contextlib.suppress(Exception):
        ls_resp = await asyncio.wait_for(
            client.post(f"{base}/api/fs/list", json={"path": "/"}),
            timeout=0.5,
        )
        if ls_resp.is_success:
            ls_data = ls_resp.json() or {}
            content = ((ls_data.get("data") or {}).get("content")) or []
            for entry in content[:8]:
                if isinstance(entry, dict) and entry.get("is_dir") and entry.get("name"):
                    mounts.append(f"/dav/{entry['name']}")

    site_title = str(((payload.get("data") or {}).get("site_title")) or "Alist / OpenList")
    return {
        "id": f"disc:alist:{base}",
        "plugin_id": "alist",
        "kind": "webdav",
        "name": site_title,
        "url": base,
        "base_path": "/dav",
        "supports_quick_connect": False,
        "requires_auth": False,
        "mounts": mounts,
        "via": f"http-:{port}",
    }


async def _probe_plex(host: str, port: int, client: httpx.AsyncClient) -> dict[str, Any] | None:
    base = f"http://{host}:{port}"
    try:
        resp = await asyncio.wait_for(client.get(f"{base}/identity"), timeout=0.5)
    except Exception:  # noqa: BLE001
        return None
    if not resp.is_success:
        return None
    body = resp.text or ""
    if "MediaContainer" not in body and "machineIdentifier" not in body:
        return None
    return {
        "id": f"disc:plex:{base}",
        "plugin_id": "plex",
        "kind": "webdav",
        "name": f"Plex Media Server ({host})",
        "url": base,
        "base_path": "/",
        "supports_quick_connect": False,
        "requires_auth": True,
        "mounts": [],
        "via": f"http-:{port}",
    }


def scan_local_video_folders(nas_root: Path | None) -> list[dict[str, Any]]:
    """Find existing NAS and local user video folders with video file counts."""
    candidates: list[tuple[Path, str]] = []
    if nas_root is not None and nas_root.exists():
        candidates.append((nas_root, "NAS 根目录"))
        with contextlib.suppress(OSError):
            for entry in sorted(nas_root.iterdir(), key=lambda p: p.name.lower()):
                if entry.is_dir() and not entry.name.startswith(".") and entry.name.lower() not in _IGNORED_DIRS:
                    candidates.append((entry, f"NAS · {entry.name}"))

    for folder, label in (
        (Path.home() / "Videos", "本机 · 我的视频"),
        (Path("C:/Users/Public/Videos"), "本机 · 公共视频"),
    ):
        if folder.exists() and folder.is_dir():
            candidates.append((folder, label))

    folders: list[dict[str, Any]] = []
    seen_paths: set[str] = set()
    for path_obj, label in candidates:
        resolved = str(path_obj.resolve())
        if resolved in seen_paths:
            continue
        seen_paths.add(resolved)
        count = 0
        with contextlib.suppress(OSError):
            for _root, _dirs, files in os.walk(path_obj):
                for fname in files:
                    if Path(fname).suffix.lower() in VIDEO_EXTENSIONS:
                        count += 1
                        if count >= 50:
                            break
                if count >= 50:
                    break
        folders.append({"label": label, "path": resolved, "video_count": count})
        if len(folders) >= 12:
            break
    return folders


async def discover_cinema_environment(
    *,
    nas_root: Path | None,
    http_client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    """Run bounded LAN UDP + host port discovery and local video folder scan."""
    owns_client = http_client is None
    client = http_client or httpx.AsyncClient(timeout=0.6, follow_redirects=False)
    try:
        hosts = _detect_host_candidates()
        udp_task = asyncio.to_thread(_udp_probe_emby_jellyfin_sync, 0.45)
        probe_tasks: list[Any] = []
        for host in hosts:
            probe_tasks.append(_probe_jellyfin_or_emby(host, 8096, client))
            probe_tasks.append(_probe_alist(host, 5244, client))
            probe_tasks.append(_probe_plex(host, 32400, client))

        udp_results, probe_results, folders = await asyncio.gather(
            udp_task,
            asyncio.gather(*probe_tasks, return_exceptions=True),
            asyncio.to_thread(scan_local_video_folders, nas_root),
        )
    finally:
        if owns_client:
            await client.aclose()

    by_url: dict[str, dict[str, Any]] = {}
    for entry in [*(udp_results or []), *probe_results]:
        if isinstance(entry, dict) and entry.get("url"):
            by_url[entry["url"].rstrip("/")] = entry

    return {
        "servers": list(by_url.values()),
        "folders": folders,
        "scanned_at": datetime.now(timezone.utc).isoformat(),
    }
