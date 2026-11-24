"""TV OS persistent state service for family profiles, smart-home scenes, command bus, and frame snapshots."""

from __future__ import annotations

import base64
from copy import deepcopy
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import tempfile
import threading
import time
from typing import Any
from urllib.parse import urlparse

import httpx

_MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024
_MAX_SNAPSHOT_FILES = 20
_MAX_COMMANDS = 50
_COMMAND_TTL_SECONDS = 60.0
_SNAPSHOT_ID_RE = re.compile(r"^[a-f0-9]{12,32}$")
_DATA_URL_RE = re.compile(r"^data:image/(jpeg|jpg|png);base64,([A-Za-z0-9+/=\s]+)$", re.IGNORECASE)

_BLOCKED_WEBHOOK_NETS: tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...] = (
    ipaddress.ip_network("169.254.0.0/16"),
    ipaddress.ip_network("fe80::/10"),
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("100.64.0.0/10"),
    ipaddress.ip_network("::/128"),
)

_DEFAULT_PROFILES: dict[str, dict[str, Any]] = {
    "owner": {
        "id": "owner",
        "label": "标准模式",
        "description": "完整家庭影院、开放插件中心与 Echo 桌面联动体验",
        "large_text": False,
        "voice_tts": True,
        "voice_wake": False,
        "kids_filter": False,
        "parent_lock_enabled": False,
    },
    "elder": {
        "id": "elder",
        "label": "长辈关怀",
        "description": "加大字号、高亮焦点并开启语音播报回馈",
        "large_text": True,
        "voice_tts": True,
        "voice_wake": True,
        "kids_filter": False,
        "parent_lock_enabled": False,
    },
    "kids": {
        "id": "kids",
        "label": "儿童守护",
        "description": "过滤成人分级与外部自由浏览器，退出需家长验证",
        "large_text": False,
        "voice_tts": True,
        "voice_wake": False,
        "kids_filter": True,
        "parent_lock_enabled": True,
    },
}

_DEFAULT_SCENES: dict[str, dict[str, Any]] = {
    "cinema": {
        "id": "cinema",
        "name": "观影模式",
        "description": "影院暗场氛围并可联动客厅灯光与窗帘 Webhook",
        "ambience": "cinema",
        "display_brightness": 45,
        "auto_on_play": False,
        "webhook_url": "",
        "webhook_method": "POST",
        "webhook_token": "",
        "webhook_body": {"scene": "cinema", "mode": "movie"},
    },
    "bright": {
        "id": "bright",
        "name": "明亮会客",
        "description": "恢复客厅日常亮度与标准画面色彩",
        "ambience": "normal",
        "display_brightness": 85,
        "auto_on_play": False,
        "webhook_url": "",
        "webhook_method": "POST",
        "webhook_token": "",
        "webhook_body": {"scene": "bright", "mode": "living_room"},
    },
    "night": {
        "id": "night",
        "name": "深夜护眼",
        "description": "低蓝光暖色调屏幕氛围，保护夜间观影视力",
        "ambience": "night",
        "display_brightness": 25,
        "auto_on_play": False,
        "webhook_url": "",
        "webhook_method": "POST",
        "webhook_token": "",
        "webhook_body": {"scene": "night", "mode": "sleep"},
    },
}


def _is_blocked_webhook_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
        ip_obj = ip_obj.ipv4_mapped
    if ip_obj.is_multicast or ip_obj.is_unspecified:
        return True
    return any(ip_obj in net for net in _BLOCKED_WEBHOOK_NETS)


def validate_smart_home_webhook_url(raw_url: str) -> str:
    """Validate smart-home scene webhook URLs (allows LAN hubs, blocks metadata/CGNAT/credentials)."""
    cleaned = (raw_url or "").strip()
    if not cleaned:
        return ""
    if any(ch in cleaned for ch in "\r\n\t\x00"):
        raise ValueError("Webhook URL 不可包含控制字符")
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in {"http", "https"}:
        raise ValueError("Webhook 仅支持 http:// 或 https:// 协议")
    if parsed.username or parsed.password:
        raise ValueError("Webhook URL 不可包含用户名或密码凭据")
    host = (parsed.hostname or "").strip().rstrip(".")
    if not host:
        raise ValueError("Webhook URL 缺少主机名")

    try:
        ip_obj = ipaddress.ip_address(host)
    except ValueError:
        ip_obj = None

    if ip_obj is not None:
        if _is_blocked_webhook_ip(ip_obj):
            raise ValueError(f"出于安全限制，禁止访问目标地址: {host}")
        return cleaned

    lower_host = host.lower()
    if lower_host == "localhost" or lower_host.endswith(".local") or lower_host.endswith(".lan"):
        return cleaned

    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
    except socket.gaierror:
        return cleaned

    for _, _, _, _, sockaddr in infos:
        addr_str = str(sockaddr[0]).split("%")[0]
        try:
            resolved_ip = ipaddress.ip_address(addr_str)
        except ValueError:
            continue
        if _is_blocked_webhook_ip(resolved_ip):
            raise ValueError(f"出于安全限制，目标主机解析到受限网段: {addr_str}")

    return cleaned


def _sanitize_scene(raw: dict[str, Any]) -> dict[str, Any]:
    copy = {
        "id": str(raw.get("id") or ""),
        "name": str(raw.get("name") or ""),
        "description": str(raw.get("description") or ""),
        "ambience": str(raw.get("ambience") or "normal"),
        "display_brightness": raw.get("display_brightness"),
        "auto_on_play": bool(raw.get("auto_on_play", False)),
        "webhook_url": str(raw.get("webhook_url") or ""),
        "webhook_method": str(raw.get("webhook_method") or "POST"),
        "has_webhook_token": bool(str(raw.get("webhook_token") or "").strip()),
        "webhook_body": deepcopy(raw.get("webhook_body") if isinstance(raw.get("webhook_body"), dict) else {}),
    }
    return copy


def _atomic_write_json(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".tv-os-", suffix=".tmp", dir=str(path.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, ensure_ascii=False, indent=2)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_path, path)
    finally:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass


class TVOSService:
    """Manages TV OS living-room profiles, smart-home scenes, command bus, and vision snapshots."""

    def __init__(self, data_dir: str | Path) -> None:
        self.data_dir = Path(data_dir)
        self.state_path = self.data_dir / "tv_os_state.json"
        self.snapshots_dir = self.data_dir / "tv_snapshots"
        self.snapshots_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._commands: list[dict[str, Any]] = []
        self._command_seq = 0
        self._state = self._load_or_init_state()

    def _default_state(self) -> dict[str, Any]:
        return {
            "schema": "echo.tv_os.v1",
            "active_profile": "owner",
            "active_scene": "bright",
            "profiles": deepcopy(_DEFAULT_PROFILES),
            "scenes": deepcopy(_DEFAULT_SCENES),
        }

    def _load_or_init_state(self) -> dict[str, Any]:
        base = self._default_state()
        if not self.state_path.exists():
            return base
        try:
            loaded = json.loads(self.state_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return base
        if not isinstance(loaded, dict):
            return base
        if loaded.get("active_profile") in base["profiles"]:
            base["active_profile"] = loaded["active_profile"]
        if loaded.get("active_scene") in base["scenes"]:
            base["active_scene"] = loaded["active_scene"]
        if isinstance(loaded.get("profiles"), dict):
            for pid, pval in loaded["profiles"].items():
                if pid in base["profiles"] and isinstance(pval, dict):
                    base["profiles"][pid].update(
                        {
                            k: v
                            for k, v in pval.items()
                            if k in {"large_text", "voice_tts", "voice_wake", "kids_filter", "parent_lock_enabled"}
                        }
                    )
        if isinstance(loaded.get("scenes"), dict):
            for sid, sval in loaded["scenes"].items():
                if sid in base["scenes"] and isinstance(sval, dict):
                    merged = {**base["scenes"][sid]}
                    for key in (
                        "name",
                        "description",
                        "ambience",
                        "display_brightness",
                        "auto_on_play",
                        "webhook_url",
                        "webhook_method",
                        "webhook_token",
                        "webhook_body",
                    ):
                        if key in sval and sval[key] is not None:
                            merged[key] = sval[key]
                    base["scenes"][sid] = merged
        return base

    def _save_state(self) -> None:
        with self._lock:
            _atomic_write_json(self.state_path, self._state)

    def probe_runtime(self) -> dict[str, Any]:
        mpv_override = (os.environ.get("ECHO_MPV_PATH") or "").strip()
        mpv_path: str | None = None
        if mpv_override and Path(mpv_override).is_file():
            mpv_path = mpv_override
        else:
            mpv_path = shutil.which("mpv")
        ffmpeg_path = shutil.which("ffmpeg")
        cec_path = shutil.which("cec-client")
        return {
            "mpv_path": mpv_path,
            "ffmpeg_path": ffmpeg_path,
            "cec_client_path": cec_path,
            "mpv_available": bool(mpv_path),
            "ffmpeg_available": bool(ffmpeg_path),
            "cec_available": bool(cec_path),
        }

    def get_state(self) -> dict[str, Any]:
        with self._lock:
            return {
                "schema": "echo.tv_os.v1",
                "active_profile": self._state["active_profile"],
                "active_scene": self._state["active_scene"],
                "profiles": list(deepcopy(self._state["profiles"]).values()),
                "scenes": [_sanitize_scene(s) for s in self._state["scenes"].values()],
                "runtime": self.probe_runtime(),
            }

    def update_profile(
        self,
        *,
        profile_id: str,
        large_text: bool | None = None,
        voice_tts: bool | None = None,
        voice_wake: bool | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            if profile_id not in self._state["profiles"]:
                raise ValueError(f"未知家庭成员模式: {profile_id}")
            self._state["active_profile"] = profile_id
            profile = self._state["profiles"][profile_id]
            if large_text is not None:
                profile["large_text"] = bool(large_text)
            if voice_tts is not None:
                profile["voice_tts"] = bool(voice_tts)
            if voice_wake is not None:
                profile["voice_wake"] = bool(voice_wake)
            self._save_state()
            return self.get_state()

    def update_scene(
        self,
        scene_id: str,
        *,
        name: str | None = None,
        ambience: str | None = None,
        display_brightness: int | None = None,
        auto_on_play: bool | None = None,
        webhook_url: str | None = None,
        webhook_method: str | None = None,
        webhook_token: str | None = None,
        clear_webhook_token: bool = False,
        webhook_body: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            scene = self._state["scenes"].get(scene_id)
            if not scene:
                raise KeyError(f"未知场景: {scene_id}")
            if name is not None and name.strip():
                scene["name"] = name.strip()[:60]
            if ambience is not None:
                if ambience not in {"normal", "cinema", "night"}:
                    raise ValueError("无效画面氛围模式")
                scene["ambience"] = ambience
            if display_brightness is not None:
                scene["display_brightness"] = max(0, min(100, int(display_brightness)))
            if auto_on_play is not None:
                scene["auto_on_play"] = bool(auto_on_play)
            if webhook_url is not None:
                scene["webhook_url"] = validate_smart_home_webhook_url(webhook_url)
            if webhook_method is not None:
                method_up = webhook_method.strip().upper()
                if method_up not in {"POST", "PUT"}:
                    raise ValueError("Webhook 请求方法仅支持 POST 或 PUT")
                scene["webhook_method"] = method_up
            if clear_webhook_token:
                scene["webhook_token"] = ""
            elif webhook_token is not None and webhook_token.strip():
                scene["webhook_token"] = webhook_token.strip()[:512]
            if webhook_body is not None:
                scene["webhook_body"] = dict(webhook_body)
            self._save_state()
            return _sanitize_scene(scene)

    async def trigger_scene(
        self,
        scene_id: str,
        *,
        client: httpx.AsyncClient | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            scene = self._state["scenes"].get(scene_id)
            if not scene:
                raise KeyError(f"未知场景: {scene_id}")
            self._state["active_scene"] = scene_id
            self._save_state()
            raw_url = str(scene.get("webhook_url") or "").strip()
            method = str(scene.get("webhook_method") or "POST").upper()
            token = str(scene.get("webhook_token") or "").strip()
            body = deepcopy(scene.get("webhook_body") if isinstance(scene.get("webhook_body"), dict) else {})
            sanitized = _sanitize_scene(scene)

        if not raw_url:
            return {
                "ok": True,
                "scene": sanitized,
                "webhook": {"configured": False, "ok": True},
            }

        try:
            validated_url = validate_smart_home_webhook_url(raw_url)
        except ValueError as exc:
            return {
                "ok": True,
                "scene": sanitized,
                "webhook": {"configured": True, "ok": False, "error": str(exc)},
            }

        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"

        owns_client = client is None
        http_client = client or httpx.AsyncClient(timeout=6.0, follow_redirects=False)
        try:
            resp = await http_client.request(method, validated_url, json=body, headers=headers)
            return {
                "ok": True,
                "scene": sanitized,
                "webhook": {
                    "configured": True,
                    "ok": bool(resp.is_success),
                    "status_code": resp.status_code,
                    "error": None if resp.is_success else f"HTTP {resp.status_code}",
                },
            }
        except httpx.HTTPError as exc:
            return {
                "ok": True,
                "scene": sanitized,
                "webhook": {
                    "configured": True,
                    "ok": False,
                    "error": str(exc),
                },
            }
        finally:
            if owns_client:
                await http_client.aclose()

    def _prune_commands_locked(self, now: float) -> None:
        self._commands = [
            cmd for cmd in self._commands if now - float(cmd["created_at"]) <= _COMMAND_TTL_SECONDS
        ][-_MAX_COMMANDS:]

    def enqueue_command(
        self,
        *,
        actor: str,
        action_type: str,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        now = time.time()
        with self._lock:
            self._prune_commands_locked(now)
            self._command_seq += 1
            entry = {
                "seq": self._command_seq,
                "id": f"cmd_{self._command_seq}_{secrets.token_hex(4)}",
                "actor": actor,
                "type": action_type,
                "payload": dict(payload or {}),
                "created_at": now,
            }
            self._commands.append(entry)
            self._commands = self._commands[-_MAX_COMMANDS:]
            return deepcopy(entry)

    def poll_commands(self, *, actor: str, since_seq: int = 0) -> dict[str, Any]:
        now = time.time()
        with self._lock:
            self._prune_commands_locked(now)
            matched = [
                deepcopy(cmd)
                for cmd in self._commands
                if cmd["actor"] == actor and int(cmd["seq"]) > since_seq
            ]
            latest_seq = self._command_seq
            return {"commands": matched, "latest_seq": latest_seq}

    def save_frame_snapshot(
        self,
        *,
        actor: str,
        data_url: str,
        media_title: str = "",
        position_seconds: float = 0.0,
        subtitle_cue: str = "",
    ) -> dict[str, Any]:
        _ = actor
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
        with self._lock:
            self.snapshots_dir.mkdir(parents=True, exist_ok=True)
            target = self.snapshots_dir / f"{snap_id}.{ext}"
            target.write_bytes(raw_bytes)

            existing = sorted(
                [p for p in self.snapshots_dir.iterdir() if p.is_file()],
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

    def get_snapshot_path(self, snapshot_id: str) -> tuple[Path, str]:
        if _SNAPSHOT_ID_RE.fullmatch(snapshot_id or "") is None:
            raise ValueError("无效截图 ID")
        root = self.snapshots_dir.resolve()
        for ext, mime in (("jpg", "image/jpeg"), ("png", "image/png")):
            candidate = (self.snapshots_dir / f"{snapshot_id}.{ext}").resolve()
            if not candidate.is_relative_to(root):
                raise ValueError("非法截图路径")
            if candidate.is_file():
                return candidate, mime
        raise FileNotFoundError("截图不存在或已过期")
