"""Thin Android TV client pairing & bootstrap bridge (safe, non-destructive).

Lets existing Android TV / Google TV sets connect to Echo Station over LAN
using a 6-digit pairing code — without rooting, uninstalling vendor system
components, or risking unrecoverable launcher locks.
"""

from __future__ import annotations

import json
import os
import secrets
import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import quote
from uuid import uuid4

ANDROID_TV_CLIENT_SCHEMA = "echo.android_tv_client.v1"
_PAIR_CODE_TTL_SECONDS = 600.0
_MAX_CLIENTS = 64

VENDOR_COMPAT_HINTS: dict[str, str] = {
    "xiaomi": "建议仅将 Echo TV 客户端设为默认桌面或从快捷栏启动，不要卸载 PatchWall/MIUI 核心组件；随时可一键切回原桌面。",
    "tcl": "部分 TCL 固件限制第三方 Home 键接管，建议启用无障碍快捷切换并保留原桌面恢复入口。",
    "hisense": "建议通过无线 ADB 安装并使用应用抽屉启动，避免停用聚好看/系统蓝牙与 HDMI 信号源服务。",
    "sony": "索尼 Android TV / Google TV 可直接使用标准 Home 切换，推荐保留 Google TV 启动器以便随时回退。",
    "google": "Google TV 推荐配合标准无线调试配对，无需 Root 或精简系统组件。",
    "nvidia": "NVIDIA Shield 可直接作为客厅瘦客户端运行，建议开启 MPV 硬解与 HDMI-CEC。",
    "generic": "采用无损共存模式：不 Root、不卸载厂商系统组件、支持一键还原原厂桌面。",
}


def _now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f"{path.suffix}.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def _safe_policy() -> dict[str, bool]:
    return {
        "no_root_required": True,
        "no_system_uninstall": True,
        "revert_to_stock_supported": True,
    }


def _build_bootstrap(client: dict[str, Any]) -> dict[str, Any]:
    return {
        "schema": ANDROID_TV_CLIENT_SCHEMA,
        "client_id": client["client_id"],
        "space_id": client.get("space_id") or "space_home",
        "profile_id": client.get("profile_id") or "owner",
        "vendor": client.get("vendor") or "generic",
        "vendor_hint": client.get("vendor_hint") or VENDOR_COMPAT_HINTS["generic"],
        "safe_policy": _safe_policy(),
        "endpoints": {
            "events_url": "/api/appliance/tv-os/events",
            "living_room_showcase_url": "/api/appliance/family/memories/living-room",
            "movie_nights_url": "/api/appliance/cinema/movie-nights",
            "dispatch_url": "/api/assistant/dispatch",
            "quick_control_scenes_url": "/api/appliance/tv-os/scenes",
        },
    }


class AndroidTVClientBridge:
    """Manages 6-digit pairing codes and thin-client registrations for Android TV sets."""

    def __init__(self, state_path: Path | str) -> None:
        self.state_path = Path(state_path)
        self._lock = threading.RLock()
        self._clients: dict[str, dict[str, Any]] = {}
        self._pending_codes: dict[str, dict[str, Any]] = {}
        self._load()

    def _load(self) -> None:
        try:
            if not self.state_path.is_file():
                return
            raw = json.loads(self.state_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                if isinstance(raw.get("clients"), dict):
                    self._clients = {
                        str(k): dict(v) for k, v in raw["clients"].items() if isinstance(v, dict)
                    }
                if isinstance(raw.get("pending_codes"), dict):
                    self._pending_codes = {
                        str(k): dict(v)
                        for k, v in raw["pending_codes"].items()
                        if isinstance(v, dict)
                    }
        except (OSError, json.JSONDecodeError, TypeError, ValueError):
            self._clients = {}
            self._pending_codes = {}

    def _save_locked(self) -> None:
        now = time.time()
        self._pending_codes = {
            k: v
            for k, v in self._pending_codes.items()
            if float(v.get("expires_epoch") or 0.0) > now
        }
        if len(self._clients) > _MAX_CLIENTS:
            ordered = sorted(
                self._clients.items(),
                key=lambda pair: str(pair[1].get("updated_at") or ""),
            )
            for drop_id, _ in ordered[: len(self._clients) - _MAX_CLIENTS]:
                self._clients.pop(drop_id, None)
        _atomic_write_json(
            self.state_path,
            {
                "schema": ANDROID_TV_CLIENT_SCHEMA,
                "clients": self._clients,
                "pending_codes": self._pending_codes,
            },
        )

    def create_pairing_code(
        self,
        *,
        host_url: str = "",
        space_id: str = "space_home",
        profile_id: str = "owner",
        actor: str = "local-user",
        ttl_seconds: float = _PAIR_CODE_TTL_SECONDS,
    ) -> dict[str, Any]:
        clean_profile = str(profile_id or "owner").strip().lower()
        if clean_profile not in {"owner", "elder", "kids"}:
            clean_profile = "owner"
        with self._lock:
            now_epoch = time.time()
            expires_epoch = now_epoch + max(30.0, float(ttl_seconds))
            code = f"{secrets.randbelow(900000) + 100000}"
            while code in self._pending_codes:
                code = f"{secrets.randbelow(900000) + 100000}"
            record = {
                "code": code,
                "host_url": str(host_url or "").strip(),
                "space_id": str(space_id or "space_home").strip() or "space_home",
                "profile_id": clean_profile,
                "actor": str(actor or "local-user").strip(),
                "created_at": _now_iso(),
                "expires_epoch": expires_epoch,
                "expires_at": datetime.fromtimestamp(expires_epoch, UTC)
                .isoformat()
                .replace("+00:00", "Z"),
            }
            self._pending_codes[code] = record
            self._save_locked()
        encoded_host = quote(record["host_url"], safe="")
        pair_uri = f"echo-tv://pair?code={code}"
        if encoded_host:
            pair_uri += f"&host={encoded_host}"
        return {
            "schema": ANDROID_TV_CLIENT_SCHEMA,
            "code": code,
            "pair_uri": pair_uri,
            "space_id": record["space_id"],
            "profile_id": record["profile_id"],
            "expires_at": record["expires_at"],
            "safe_policy": _safe_policy(),
        }

    def register_client(
        self,
        *,
        code: str,
        device_name: str,
        model: str = "",
        vendor: str = "generic",
        android_version: str = "",
        capabilities: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        clean_code = str(code or "").strip()
        clean_name = str(device_name or "").strip()[:120]
        if not clean_code or not clean_name:
            raise ValueError("code and device_name are required")
        clean_vendor = str(vendor or "generic").strip().lower()
        vendor_key = clean_vendor if clean_vendor in VENDOR_COMPAT_HINTS else "generic"

        with self._lock:
            pending = self._pending_codes.pop(clean_code, None)
            if pending is None:
                raise ValueError("invalid or already used pairing code")
            if float(pending.get("expires_epoch") or 0.0) <= time.time():
                self._save_locked()
                raise ValueError("pairing code expired")

            now = _now_iso()
            client_id = f"atv_{uuid4().hex[:12]}"
            client = {
                "client_id": client_id,
                "device_name": clean_name,
                "model": str(model or "").strip()[:80],
                "vendor": vendor_key,
                "vendor_hint": VENDOR_COMPAT_HINTS[vendor_key],
                "android_version": str(android_version or "").strip()[:32],
                "space_id": pending["space_id"],
                "profile_id": pending["profile_id"],
                "owner_actor": pending["actor"],
                "capabilities": dict(capabilities or {}),
                "safe_policy": _safe_policy(),
                "status": "paired",
                "created_at": now,
                "updated_at": now,
            }
            self._clients[client_id] = client
            self._save_locked()
            return {"client": dict(client), "bootstrap": _build_bootstrap(client)}

    def list_clients(self) -> list[dict[str, Any]]:
        with self._lock:
            items = [dict(c) for c in self._clients.values()]
        items.sort(key=lambda c: str(c.get("updated_at") or ""), reverse=True)
        return items

    def get_client_bootstrap(self, client_id: str) -> dict[str, Any] | None:
        with self._lock:
            client = self._clients.get(client_id)
            if client is None:
                return None
            return _build_bootstrap(client)

    def revoke_client(self, client_id: str) -> bool:
        with self._lock:
            removed = self._clients.pop(client_id, None) is not None
            if removed:
                self._save_locked()
            return removed


__all__ = [
    "ANDROID_TV_CLIENT_SCHEMA",
    "VENDOR_COMPAT_HINTS",
    "AndroidTVClientBridge",
]
