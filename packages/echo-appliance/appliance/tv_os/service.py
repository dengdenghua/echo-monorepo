"""TV OS persistent state service for family profiles, parental PIN, smart-home scenes, HA integration, SSE bus, LAN remote, voice bridge, and frame snapshots."""

from __future__ import annotations

import asyncio
import base64
from copy import deepcopy
import hashlib
import importlib.util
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
_REMOTE_SESSION_TTL_SECONDS = 1800.0
_MAX_REMOTE_SESSIONS_PER_ACTOR = 4
_MAX_SSE_SUBSCRIBERS = 16
_MAX_HA_ACTIONS_PER_SCENE = 8
_MAX_HA_ENTITIES = 120
_MAX_VOICE_AUDIO_BYTES = 10 * 1024 * 1024

_SNAPSHOT_ID_RE = re.compile(r"^[a-f0-9]{12,32}$")
_DATA_URL_RE = re.compile(r"^data:image/(jpeg|jpg|png);base64,([A-Za-z0-9+/=\s]+)$", re.IGNORECASE)
_PIN_RE = re.compile(r"^\d{4,6}$")
_HA_SERVICE_RE = re.compile(r"^[a-z0-9_]{1,40}$")
_HA_ENTITY_ID_RE = re.compile(r"^[a-z0-9_]{1,32}\.[a-z0-9_]{1,80}$")

_SAFE_HA_DOMAINS = frozenset(
    {"light", "scene", "switch", "cover", "climate", "media_player", "fan", "script", "automation"}
)

_REMOTE_ACTION_ALLOWLIST = frozenset(
    {
        "remote.key",
        "remote.text",
        "remote.agent_prompt",
        "player.pause",
        "player.resume",
        "player.seek_by",
        "player.next_episode",
        "player.mute",
        "player.cycle_subtitle",
        "player.xray",
        "player.close",
        "scene.trigger",
        "navigate.section",
        "hardware.volume_delta",
        "cast.media_url",
        "cast.phone_mirror",
        "cast.privacy",
        "cast.notice",
    }
)
_REMOTE_KEYS_ALLOWLIST = frozenset({"ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Escape", "Home"})
_REMOTE_SECTIONS_ALLOWLIST = frozenset({"home", "library", "apps", "search"})
_PAIRED_DEVICE_TV_ACTIONS = frozenset(
    {
        "cast.media_url",
        "cast.phone_mirror",
        "cast.privacy",
        "cast.notice",
        "remote.key",
        "player.pause",
        "player.resume",
        "player.mute",
        "player.seek_by",
        "scene.trigger",
    }
)


def _sanitize_remote_action_payload(action_type: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
    raw = dict(payload or {})
    clean_payload: dict[str, Any] = {}
    if action_type == "remote.key":
        key = str(raw.get("key") or "")
        if key not in _REMOTE_KEYS_ALLOWLIST:
            raise ValueError(f"无效遥控按键: {key}")
        clean_payload["key"] = key
    elif action_type in {"remote.text", "remote.agent_prompt"}:
        text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", str(raw.get("text") or "")).strip()[:500]
        if not text:
            raise ValueError("输入文本不能为空")
        clean_payload["text"] = text
    elif action_type == "player.seek_by":
        delta = float(raw.get("deltaSeconds", 15))
        clean_payload["deltaSeconds"] = max(-300.0, min(300.0, delta))
    elif action_type == "player.mute":
        clean_payload["muted"] = bool(raw.get("muted", True))
    elif action_type == "scene.trigger":
        scene_id = str(raw.get("sceneId") or "cinema")
        if scene_id not in {"cinema", "bright", "night"}:
            raise ValueError("无效场景 ID")
        clean_payload["sceneId"] = scene_id
    elif action_type == "navigate.section":
        section = str(raw.get("section") or "home")
        if section not in _REMOTE_SECTIONS_ALLOWLIST:
            raise ValueError("无效页面标识")
        clean_payload["section"] = section
    elif action_type == "hardware.volume_delta":
        delta_int = int(raw.get("delta", 5))
        clean_payload["delta"] = max(-30, min(30, delta_int))
    elif action_type == "cast.media_url":
        raw_url = re.sub(r"[\x00-\x1f\x7f\s]+", "", str(raw.get("url") or "")).strip()
        if not raw_url or len(raw_url) > 2048 or not re.match(r"^https?://", raw_url, re.IGNORECASE):
            raise ValueError("甩屏播放仅支持有效的 http/https 链接")
        title = re.sub(r"[\x00-\x1f\x7f]", "", str(raw.get("title") or "")).strip()[:160]
        clean_payload["url"] = raw_url
        clean_payload["title"] = title or "来自跨端甩屏"
    elif action_type == "cast.phone_mirror":
        mode = str(raw.get("mode") or "pip").strip().lower()
        if mode not in {"pip", "full", "close"}:
            raise ValueError("无效投屏模式")
        device_id = re.sub(r"[^A-Za-z0-9._:-]", "", str(raw.get("deviceId") or ""))[:128]
        if mode != "close" and not device_id:
            raise ValueError("投屏手机设备 ID 不能为空")
        device_name = re.sub(r"[\x00-\x1f\x7f]", "", str(raw.get("deviceName") or "")).strip()[:80]
        clean_payload["mode"] = mode
        clean_payload["deviceId"] = device_id
        if device_name:
            clean_payload["deviceName"] = device_name
    elif action_type == "cast.privacy":
        clean_payload["active"] = bool(raw.get("active", False))
        package_name = re.sub(r"[^A-Za-z0-9._-]", "", str(raw.get("packageName") or ""))[:128]
        app_label = re.sub(r"[\x00-\x1f\x7f]", "", str(raw.get("appLabel") or "")).strip()[:60]
        device_id = re.sub(r"[^A-Za-z0-9._:-]", "", str(raw.get("deviceId") or ""))[:128]
        if package_name:
            clean_payload["packageName"] = package_name
        if app_label:
            clean_payload["appLabel"] = app_label
        if device_id:
            clean_payload["deviceId"] = device_id
    elif action_type == "cast.notice":
        title = re.sub(r"[\x00-\x1f\x7f]", "", str(raw.get("title") or "")).strip()[:80]
        if not title:
            raise ValueError("跨端提醒标题不能为空")
        body = re.sub(r"[\x00-\x1f\x7f]", "", str(raw.get("body") or "")).strip()[:240]
        source_device = re.sub(r"[\x00-\x1f\x7f]", "", str(raw.get("sourceDevice") or "")).strip()[:60]
        clean_payload["title"] = title
        if body:
            clean_payload["body"] = body
        if source_device:
            clean_payload["sourceDevice"] = source_device
    return clean_payload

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
        "description": "影院暗场氛围并可联动客厅灯光、窗帘与 Home Assistant 实体",
        "ambience": "cinema",
        "display_brightness": 45,
        "auto_on_play": False,
        "webhook_url": "",
        "webhook_method": "POST",
        "webhook_token": "",
        "webhook_body": {"scene": "cinema", "mode": "movie"},
        "ha_actions": [],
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
        "ha_actions": [],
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
        "ha_actions": [],
    },
}

_DEFAULT_AUTOMATIONS: dict[str, Any] = {
    "night_guard_enabled": False,
    "night_guard_hour": 23,
    "kids_watch_limit_minutes": 40,
    "pause_half_light_enabled": True,
    "screensaver_minutes": 5,
}


def _is_blocked_webhook_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
        ip_obj = ip_obj.ipv4_mapped
    if ip_obj.is_multicast or ip_obj.is_unspecified:
        return True
    return any(ip_obj in net for net in _BLOCKED_WEBHOOK_NETS)


def validate_smart_home_webhook_url(raw_url: str) -> str:
    """Validate smart-home webhook / HA hub URLs (allows LAN hubs, blocks metadata/CGNAT/credentials)."""
    cleaned = (raw_url or "").strip()
    if not cleaned:
        return ""
    if any(ch in cleaned for ch in "\r\n\t\x00"):
        raise ValueError("URL 不可包含控制字符")
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in {"http", "https"}:
        raise ValueError("仅支持 http:// 或 https:// 协议")
    if parsed.username or parsed.password:
        raise ValueError("URL 不可包含用户名或密码凭据")
    host = (parsed.hostname or "").strip().rstrip(".")
    if not host:
        raise ValueError("URL 缺少主机名")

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


def _is_loopback_url(url: str) -> bool:
    parsed = urlparse(url)
    host = (parsed.hostname or "").strip().lower()
    return host in {"localhost", "127.0.0.1", "::1"}


def _sanitize_ha_actions(raw_actions: Any) -> list[dict[str, Any]]:
    if not isinstance(raw_actions, list):
        return []
    cleaned: list[dict[str, Any]] = []
    for item in raw_actions[:_MAX_HA_ACTIONS_PER_SCENE]:
        if not isinstance(item, dict):
            continue
        domain = str(item.get("domain") or "").strip().lower()
        service = str(item.get("service") or "").strip().lower()
        entity_id = str(item.get("entity_id") or "").strip().lower()
        if domain not in _SAFE_HA_DOMAINS:
            raise ValueError(f"不支持的 Home Assistant 实体域: {domain}")
        if not _HA_SERVICE_RE.fullmatch(service):
            raise ValueError(f"无效 Home Assistant 服务名: {service}")
        if not _HA_ENTITY_ID_RE.fullmatch(entity_id) or not entity_id.startswith(f"{domain}."):
            raise ValueError(f"无效 Home Assistant 实体 ID: {entity_id}")
        entry: dict[str, Any] = {
            "domain": domain,
            "service": service,
            "entity_id": entity_id,
        }
        data = item.get("data")
        if isinstance(data, dict) and data:
            entry["data"] = {
                str(k)[:48]: v
                for k, v in list(data.items())[:8]
                if isinstance(k, str) and isinstance(v, (str, int, float, bool))
            }
        cleaned.append(entry)
    return cleaned


def _sanitize_scene(raw: dict[str, Any]) -> dict[str, Any]:
    raw_actions = raw.get("ha_actions") if isinstance(raw.get("ha_actions"), list) else []
    safe_actions: list[dict[str, Any]] = []
    for item in raw_actions[:_MAX_HA_ACTIONS_PER_SCENE]:
        if isinstance(item, dict) and item.get("domain") and item.get("service") and item.get("entity_id"):
            safe_actions.append(deepcopy(item))
    return {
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
        "ha_actions": safe_actions,
    }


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


def _is_rfc1918_lan(ip_str: str) -> int | None:
    """Return priority score (higher = stronger LAN preference) for RFC1918 LAN IPv4s."""
    try:
        ip_obj = ipaddress.IPv4Address(ip_str)
    except ValueError:
        return None
    if ip_obj.is_loopback or ip_obj.is_link_local or ip_obj in ipaddress.ip_network("198.18.0.0/15"):
        return None
    if ip_obj in ipaddress.ip_network("192.168.0.0/16"):
        return 3
    if ip_obj in ipaddress.ip_network("10.0.0.0/8"):
        return 2
    if ip_obj in ipaddress.ip_network("172.16.0.0/12"):
        return 1
    return 0


def _detect_lan_ipv4() -> str:
    """Detect preferred local LAN IPv4 address without transmitting packets."""
    candidates: list[str] = []
    try:
        for _, _, _, _, sockaddr in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            candidates.append(str(sockaddr[0]))
    except OSError:
        pass
    for probe_target in ("192.168.1.254", "10.255.255.255"):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
                sock.settimeout(0.2)
                sock.connect((probe_target, 1))
                candidates.append(str(sock.getsockname()[0]))
        except OSError:
            pass

    best_ip: str | None = None
    best_score = -1
    for ip_str in candidates:
        score = _is_rfc1918_lan(ip_str)
        if score is not None and score > best_score:
            best_score = score
            best_ip = ip_str
    return best_ip or "127.0.0.1"


def _hash_pin(pin: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac(
        "sha256",
        pin.encode("utf-8"),
        salt.encode("utf-8"),
        120_000,
    ).hex()


class TVOSService:
    """Manages TV OS profiles, parental PIN, smart scenes, HA integration, SSE command bus, LAN remote, voice bridge, and frame snapshots."""

    def __init__(self, data_dir: str | Path) -> None:
        self.data_dir = Path(data_dir)
        self.state_path = self.data_dir / "tv_os_state.json"
        self.snapshots_dir = self.data_dir / "tv_snapshots"
        self.snapshots_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._commands: list[dict[str, Any]] = []
        self._command_seq = 0
        self._remote_sessions: dict[str, dict[str, Any]] = {}
        self._sse_subscribers: list[tuple[str, asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]] = []
        self._whisper_model: Any = None
        self._state = self._load_or_init_state()

    def _default_state(self) -> dict[str, Any]:
        return {
            "schema": "echo.tv_os.v1",
            "active_profile": "owner",
            "active_scene": "bright",
            "parent_pin_hash": "",
            "parent_pin_salt": "",
            "automations": deepcopy(_DEFAULT_AUTOMATIONS),
            "smart_home": {"ha_url": "", "ha_token": ""},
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
        if isinstance(loaded.get("parent_pin_hash"), str) and isinstance(loaded.get("parent_pin_salt"), str):
            base["parent_pin_hash"] = loaded["parent_pin_hash"]
            base["parent_pin_salt"] = loaded["parent_pin_salt"]
        if isinstance(loaded.get("automations"), dict):
            auto = loaded["automations"]
            if "night_guard_enabled" in auto:
                base["automations"]["night_guard_enabled"] = bool(auto["night_guard_enabled"])
            if isinstance(auto.get("night_guard_hour"), int):
                base["automations"]["night_guard_hour"] = max(0, min(23, int(auto["night_guard_hour"])))
            if isinstance(auto.get("kids_watch_limit_minutes"), int):
                base["automations"]["kids_watch_limit_minutes"] = max(0, min(240, int(auto["kids_watch_limit_minutes"])))
            if "pause_half_light_enabled" in auto:
                base["automations"]["pause_half_light_enabled"] = bool(auto["pause_half_light_enabled"])
            if isinstance(auto.get("screensaver_minutes"), int):
                base["automations"]["screensaver_minutes"] = max(0, min(60, int(auto["screensaver_minutes"])))
        if isinstance(loaded.get("smart_home"), dict):
            sh = loaded["smart_home"]
            if isinstance(sh.get("ha_url"), str):
                base["smart_home"]["ha_url"] = sh["ha_url"]
            if isinstance(sh.get("ha_token"), str):
                base["smart_home"]["ha_token"] = sh["ha_token"]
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
                        "ha_actions",
                    ):
                        if key in sval and sval[key] is not None:
                            merged[key] = sval[key]
                    base["scenes"][sid] = merged
        return base

    def _save_state(self) -> None:
        with self._lock:
            _atomic_write_json(self.state_path, self._state)

    def _publish_event(self, actor: str | None, event_type: str, data: dict[str, Any]) -> None:
        payload = {"event": event_type, "data": deepcopy(data)}
        with self._lock:
            subscribers = list(self._sse_subscribers)
        for sub_actor, loop, queue in subscribers:
            if actor is not None and sub_actor != actor:
                continue
            if loop.is_closed():
                continue

            def _push(q: asyncio.Queue[dict[str, Any]] = queue, item: dict[str, Any] = payload) -> None:
                if q.full():
                    try:
                        q.get_nowait()
                    except asyncio.QueueEmpty:
                        pass
                try:
                    q.put_nowait(item)
                except asyncio.QueueFull:
                    pass

            try:
                loop.call_soon_threadsafe(_push)
            except RuntimeError:
                pass

    def subscribe_events(self, *, actor: str, loop: asyncio.AbstractEventLoop) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=64)
        with self._lock:
            if len(self._sse_subscribers) >= _MAX_SSE_SUBSCRIBERS:
                self._sse_subscribers.pop(0)
            self._sse_subscribers.append((actor, loop, queue))
        return queue

    def unsubscribe_events(self, queue: asyncio.Queue[dict[str, Any]]) -> None:
        with self._lock:
            self._sse_subscribers = [entry for entry in self._sse_subscribers if entry[2] is not queue]

    def probe_voice_runtime(self) -> dict[str, Any]:
        whisper_ready = importlib.util.find_spec("faster_whisper") is not None
        edge_tts_ready = importlib.util.find_spec("edge_tts") is not None
        piper_path = shutil.which("piper")
        return {
            "asr_backend": "faster-whisper" if whisper_ready else "browser-webspeech",
            "tts_backend": "edge-tts" if edge_tts_ready else ("piper" if piper_path else "browser-webspeech"),
            "backend_asr_available": whisper_ready,
            "backend_tts_available": bool(edge_tts_ready or piper_path),
            "edge_tts_available": edge_tts_ready,
            "piper_path": piper_path,
        }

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
            "voice": self.probe_voice_runtime(),
        }

    def get_state(self) -> dict[str, Any]:
        with self._lock:
            sh = self._state.get("smart_home") or {}
            return {
                "schema": "echo.tv_os.v1",
                "active_profile": self._state["active_profile"],
                "active_scene": self._state["active_scene"],
                "has_parent_pin": bool(self._state.get("parent_pin_hash")),
                "automations": deepcopy(self._state.get("automations") or _DEFAULT_AUTOMATIONS),
                "smart_home": {
                    "ha_url": str(sh.get("ha_url") or ""),
                    "has_ha_token": bool(str(sh.get("ha_token") or "").strip()),
                },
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
            state = self.get_state()
        self._publish_event(None, "profile.updated", {"active_profile": profile_id})
        return state

    def set_parent_pin(self, pin: str | None) -> dict[str, Any]:
        with self._lock:
            cleaned = (pin or "").strip()
            if not cleaned:
                self._state["parent_pin_hash"] = ""
                self._state["parent_pin_salt"] = ""
            else:
                if not _PIN_RE.fullmatch(cleaned):
                    raise ValueError("家长 PIN 码需为 4 至 6 位数字")
                salt = secrets.token_hex(16)
                self._state["parent_pin_salt"] = salt
                self._state["parent_pin_hash"] = _hash_pin(cleaned, salt)
            self._save_state()
            return self.get_state()

    def verify_parent_pin(self, pin: str) -> bool:
        with self._lock:
            stored_hash = str(self._state.get("parent_pin_hash") or "")
            stored_salt = str(self._state.get("parent_pin_salt") or "")
        if not stored_hash or not stored_salt:
            return False
        candidate_hash = _hash_pin((pin or "").strip(), stored_salt)
        return secrets.compare_digest(stored_hash, candidate_hash)

    def update_automations(
        self,
        *,
        night_guard_enabled: bool | None = None,
        night_guard_hour: int | None = None,
        kids_watch_limit_minutes: int | None = None,
        pause_half_light_enabled: bool | None = None,
        screensaver_minutes: int | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            auto = self._state.setdefault("automations", deepcopy(_DEFAULT_AUTOMATIONS))
            if night_guard_enabled is not None:
                auto["night_guard_enabled"] = bool(night_guard_enabled)
            if night_guard_hour is not None:
                auto["night_guard_hour"] = max(0, min(23, int(night_guard_hour)))
            if kids_watch_limit_minutes is not None:
                auto["kids_watch_limit_minutes"] = max(0, min(240, int(kids_watch_limit_minutes)))
            if pause_half_light_enabled is not None:
                auto["pause_half_light_enabled"] = bool(pause_half_light_enabled)
            if screensaver_minutes is not None:
                auto["screensaver_minutes"] = max(0, min(60, int(screensaver_minutes)))
            self._save_state()
            state = self.get_state()
        self._publish_event(None, "automations.updated", {"automations": state["automations"]})
        return state

    def update_ha_config(
        self,
        *,
        ha_url: str | None = None,
        ha_token: str | None = None,
        clear_token: bool = False,
    ) -> dict[str, Any]:
        with self._lock:
            sh = self._state.setdefault("smart_home", {"ha_url": "", "ha_token": ""})
            if ha_url is not None:
                cleaned = validate_smart_home_webhook_url(ha_url)
                sh["ha_url"] = cleaned.rstrip("/") if cleaned else ""
            if clear_token:
                sh["ha_token"] = ""
            elif ha_token is not None and ha_token.strip():
                sh["ha_token"] = ha_token.strip()[:512]
            self._save_state()
            return self.get_state()

    async def discover_home_assistant(
        self,
        *,
        candidates: list[str] | None = None,
        client: httpx.AsyncClient | None = None,
    ) -> list[dict[str, Any]]:
        with self._lock:
            configured = str((self._state.get("smart_home") or {}).get("ha_url") or "").strip()
            token = str((self._state.get("smart_home") or {}).get("ha_token") or "").strip()

        raw_urls: list[str] = []
        if configured:
            raw_urls.append(configured)
        for url in (candidates or [])[:4]:
            if isinstance(url, str) and url.strip():
                raw_urls.append(url.strip())
        for default_url in ("http://homeassistant.local:8123", "http://127.0.0.1:8123"):
            raw_urls.append(default_url)

        seen: set[str] = set()
        validated_urls: list[str] = []
        for raw in raw_urls:
            try:
                checked = validate_smart_home_webhook_url(raw).rstrip("/")
            except ValueError:
                continue
            if checked and checked not in seen:
                seen.add(checked)
                validated_urls.append(checked)

        owns_client = client is None
        http_client = client or httpx.AsyncClient(timeout=2.0, follow_redirects=False)
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        found: list[dict[str, Any]] = []
        try:
            for base in validated_urls[:6]:
                try:
                    resp = await http_client.get(f"{base}/api/", headers=headers)
                except httpx.HTTPError:
                    continue
                if resp.status_code in {200, 401}:
                    message = "API running"
                    try:
                        payload = resp.json()
                        if isinstance(payload, dict) and payload.get("message"):
                            message = str(payload["message"])[:120]
                    except ValueError:
                        pass
                    found.append(
                        {
                            "url": base,
                            "reachable": True,
                            "requires_token": resp.status_code == 401,
                            "message": message,
                        }
                    )
        finally:
            if owns_client:
                await http_client.aclose()
        return found

    async def list_home_assistant_entities(
        self,
        *,
        ha_url: str | None = None,
        ha_token: str | None = None,
        client: httpx.AsyncClient | None = None,
    ) -> list[dict[str, Any]]:
        with self._lock:
            sh = self._state.get("smart_home") or {}
            target_url = (ha_url or sh.get("ha_url") or "").strip().rstrip("/")
            target_token = (ha_token or sh.get("ha_token") or "").strip()

        if not target_url:
            raise ValueError("请先填写或探测 Home Assistant 地址")
        validated = validate_smart_home_webhook_url(target_url).rstrip("/")
        if not target_token:
            raise ValueError("请先填写 Home Assistant Long-Lived Access Token")

        owns_client = client is None
        http_client = client or httpx.AsyncClient(timeout=5.0, follow_redirects=False)
        try:
            resp = await http_client.get(
                f"{validated}/api/states",
                headers={
                    "Authorization": f"Bearer {target_token}",
                    "Content-Type": "application/json",
                },
            )
            if resp.status_code == 401:
                raise ValueError("Home Assistant Token 无效或已过期")
            if not resp.is_success:
                raise ValueError(f"读取 Home Assistant 实体失败: HTTP {resp.status_code}")
            states = resp.json()
        except httpx.HTTPError as exc:
            raise ValueError(f"无法连接 Home Assistant: {exc}") from exc
        finally:
            if owns_client:
                await http_client.aclose()

        if not isinstance(states, list):
            return []

        entities: list[dict[str, Any]] = []
        for item in states:
            if not isinstance(item, dict):
                continue
            entity_id = str(item.get("entity_id") or "").strip().lower()
            if "." not in entity_id:
                continue
            domain = entity_id.split(".", 1)[0]
            if domain not in _SAFE_HA_DOMAINS:
                continue
            attrs = item.get("attributes") if isinstance(item.get("attributes"), dict) else {}
            friendly_name = str(attrs.get("friendly_name") or entity_id).strip()[:80]
            entities.append(
                {
                    "entity_id": entity_id,
                    "domain": domain,
                    "name": friendly_name,
                    "state": str(item.get("state") or "unknown")[:32],
                }
            )
            if len(entities) >= _MAX_HA_ENTITIES:
                break
        return entities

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
        ha_actions: list[dict[str, Any]] | None = None,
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
            if ha_actions is not None:
                scene["ha_actions"] = _sanitize_ha_actions(ha_actions)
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
            ha_actions = deepcopy(scene.get("ha_actions") if isinstance(scene.get("ha_actions"), list) else [])
            sh = self._state.get("smart_home") or {}
            ha_url = str(sh.get("ha_url") or "").strip().rstrip("/")
            ha_token = str(sh.get("ha_token") or "").strip()
            sanitized = _sanitize_scene(scene)

        self._publish_event(None, "scene.triggered", {"scene": sanitized})

        webhook_result: dict[str, Any] = {"configured": False, "ok": True}
        owns_client = client is None
        http_client = client or httpx.AsyncClient(timeout=6.0, follow_redirects=False)
        try:
            if raw_url:
                try:
                    validated_url = validate_smart_home_webhook_url(raw_url)
                except ValueError as exc:
                    webhook_result = {"configured": True, "ok": False, "error": str(exc)}
                else:
                    headers = {"Content-Type": "application/json"}
                    if token:
                        headers["Authorization"] = f"Bearer {token}"
                    try:
                        resp = await http_client.request(method, validated_url, json=body, headers=headers)
                        webhook_result = {
                            "configured": True,
                            "ok": bool(resp.is_success),
                            "status_code": resp.status_code,
                            "error": None if resp.is_success else f"HTTP {resp.status_code}",
                        }
                    except httpx.HTTPError as exc:
                        webhook_result = {"configured": True, "ok": False, "error": str(exc)}

            ha_result: dict[str, Any] = {"configured": False, "executed": 0, "ok": True, "errors": []}
            if ha_actions and ha_url and ha_token:
                try:
                    validated_ha = validate_smart_home_webhook_url(ha_url).rstrip("/")
                except ValueError as exc:
                    ha_result = {"configured": True, "executed": 0, "ok": False, "errors": [str(exc)]}
                else:
                    ha_result["configured"] = True
                    ha_headers = {
                        "Authorization": f"Bearer {ha_token}",
                        "Content-Type": "application/json",
                    }
                    for action in ha_actions[:_MAX_HA_ACTIONS_PER_SCENE]:
                        domain = str(action.get("domain") or "")
                        service_name = str(action.get("service") or "")
                        entity_id = str(action.get("entity_id") or "")
                        if domain not in _SAFE_HA_DOMAINS or not _HA_SERVICE_RE.fullmatch(service_name):
                            continue
                        payload = {"entity_id": entity_id, **(action.get("data") or {})}
                        try:
                            resp = await http_client.post(
                                f"{validated_ha}/api/services/{domain}/{service_name}",
                                json=payload,
                                headers=ha_headers,
                            )
                            if resp.is_success:
                                ha_result["executed"] += 1
                            else:
                                ha_result["ok"] = False
                                ha_result["errors"].append(f"{entity_id}: HTTP {resp.status_code}")
                        except httpx.HTTPError as exc:
                            ha_result["ok"] = False
                            ha_result["errors"].append(f"{entity_id}: {exc}")
        finally:
            if owns_client:
                await http_client.aclose()

        return {
            "ok": True,
            "scene": sanitized,
            "webhook": webhook_result,
            "home_assistant": ha_result,
        }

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
            result = deepcopy(entry)
        target_actor = None if actor == "*" else actor
        self._publish_event(target_actor, "command", {"command": result, "latest_seq": result["seq"]})
        return result

    def poll_commands(self, *, actor: str, since_seq: int = 0) -> dict[str, Any]:
        now = time.time()
        with self._lock:
            self._prune_commands_locked(now)
            matched = [
                deepcopy(cmd)
                for cmd in self._commands
                if cmd["actor"] in {actor, "*"} and int(cmd["seq"]) > since_seq
            ]
            latest_seq = self._command_seq
            return {"commands": matched, "latest_seq": latest_seq}

    def _prune_remote_sessions_locked(self, now: float) -> None:
        self._remote_sessions = {
            tok: sess
            for tok, sess in self._remote_sessions.items()
            if float(sess["expires_at"]) > now
        }

    def create_remote_session(
        self,
        *,
        actor: str,
        port: int = 13000,
        scheme: str = "http",
    ) -> dict[str, Any]:
        now = time.time()
        safe_scheme = "https" if scheme.lower() == "https" else "http"
        safe_port = max(1, min(65535, int(port)))
        lan_ip = _detect_lan_ipv4()
        token = secrets.token_urlsafe(24)
        expires_at = now + _REMOTE_SESSION_TTL_SECONDS
        with self._lock:
            self._prune_remote_sessions_locked(now)
            actor_tokens = [
                (tok, sess["created_at"])
                for tok, sess in self._remote_sessions.items()
                if sess["actor"] == actor
            ]
            actor_tokens.sort(key=lambda item: float(item[1]))
            while len(actor_tokens) >= _MAX_REMOTE_SESSIONS_PER_ACTOR:
                oldest_tok, _ = actor_tokens.pop(0)
                self._remote_sessions.pop(oldest_tok, None)
            self._remote_sessions[token] = {
                "actor": actor,
                "created_at": now,
                "expires_at": expires_at,
            }
        remote_path = f"/api/appliance/tv-os/remote/app?token={token}"
        lan_url = f"{safe_scheme}://{lan_ip}:{safe_port}{remote_path}"
        return {
            "token": token,
            "lan_ip": lan_ip,
            "port": safe_port,
            "remote_path": remote_path,
            "lan_url": lan_url,
            "expires_in_seconds": int(_REMOTE_SESSION_TTL_SECONDS),
            "expires_at": expires_at,
        }

    def validate_remote_token(self, token: str) -> str | None:
        cleaned = (token or "").strip()
        if not cleaned:
            return None
        now = time.time()
        with self._lock:
            self._prune_remote_sessions_locked(now)
            for candidate, sess in self._remote_sessions.items():
                if secrets.compare_digest(candidate, cleaned):
                    return str(sess["actor"])
        return None

    def revoke_remote_sessions(self, *, actor: str) -> int:
        with self._lock:
            to_delete = [tok for tok, sess in self._remote_sessions.items() if sess["actor"] == actor]
            for tok in to_delete:
                del self._remote_sessions[tok]
            return len(to_delete)

    def dispatch_remote_action(
        self,
        *,
        token: str,
        action_type: str,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        actor = self.validate_remote_token(token)
        if not actor:
            raise PermissionError("遥控会话无效或已过期，请在电视端重新扫码配对")
        if action_type not in _REMOTE_ACTION_ALLOWLIST:
            raise ValueError(f"不支持的手机遥控指令: {action_type}")

        clean_payload = _sanitize_remote_action_payload(action_type, payload)
        return self.enqueue_command(actor=actor, action_type=action_type, payload=clean_payload)

    def dispatch_paired_device_cast(
        self,
        *,
        device_id: str,
        device_name: str = "",
        action_type: str,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Dispatch a TV cast/remote action from an authenticated paired mobile device."""
        if action_type not in _PAIRED_DEVICE_TV_ACTIONS:
            raise ValueError(f"不支持的跨端投屏指令: {action_type}")
        raw = dict(payload or {})
        if action_type == "cast.phone_mirror":
            mode = str(raw.get("mode") or "pip").strip().lower()
            if mode != "close":
                # Force caller device ID so a paired phone cannot cast another device's stream.
                raw["deviceId"] = device_id
                if not str(raw.get("deviceName") or "").strip():
                    raw["deviceName"] = device_name or device_id
        elif action_type == "cast.notice" and not str(raw.get("sourceDevice") or "").strip():
            raw["sourceDevice"] = device_name or device_id or "Echo Phone"
        clean_payload = _sanitize_remote_action_payload(action_type, raw)
        return self.enqueue_command(actor="*", action_type=action_type, payload=clean_payload)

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

    async def extract_frame_snapshot_ffmpeg(
        self,
        *,
        actor: str,
        media_url: str,
        media_title: str = "",
        position_seconds: float = 0.0,
        subtitle_cue: str = "",
        auth_header: str | None = None,
    ) -> dict[str, Any]:
        ffmpeg_path = shutil.which("ffmpeg")
        if not ffmpeg_path:
            return {"ok": False, "available": False, "error": "本机未检测到 ffmpeg，无法服务端抽帧"}

        validated_url = validate_smart_home_webhook_url(media_url)
        if not validated_url:
            raise ValueError("缺少有效的视频流地址")

        pos = max(0.0, float(position_seconds or 0.0))
        args = [ffmpeg_path, "-hide_banner", "-loglevel", "error", "-ss", f"{pos:.3f}"]
        if auth_header and _is_loopback_url(validated_url) and not any(ch in auth_header for ch in "\r\n\x00"):
            args.extend(["-headers", f"Authorization: {auth_header}\r\n"])
        args.extend(
            [
                "-i",
                validated_url,
                "-frames:v",
                "1",
                "-vf",
                "scale='min(1280,iw)':-2",
                "-q:v",
                "4",
                "-f",
                "image2pipe",
                "-vcodec",
                "mjpeg",
                "pipe:1",
            ]
        )

        proc = await asyncio.create_subprocess_exec(
            *args,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        try:
            stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=8.0)
        except TimeoutError:
            proc.kill()
            await proc.communicate()
            return {"ok": False, "available": True, "error": "ffmpeg 抽帧超时"}

        if proc.returncode != 0 or not stdout or len(stdout) > _MAX_SNAPSHOT_BYTES:
            err_text = (stderr or b"").decode("utf-8", errors="replace").strip()[:200]
            return {"ok": False, "available": True, "error": err_text or "ffmpeg 未能解析出视频帧"}

        b64 = base64.b64encode(stdout).decode("ascii")
        data_url = f"data:image/jpeg;base64,{b64}"
        snapshot = self.save_frame_snapshot(
            actor=actor,
            data_url=data_url,
            media_title=media_title,
            position_seconds=pos,
            subtitle_cue=subtitle_cue,
        )
        return {"ok": True, "available": True, "snapshot": {**snapshot, "data_url": data_url}}

    async def synthesize_tts_audio(self, text: str, *, voice: str = "zh-CN-XiaoxiaoNeural") -> bytes | None:
        cleaned = (text or "").strip()[:320]
        if not cleaned or importlib.util.find_spec("edge_tts") is None:
            return None
        try:
            import edge_tts  # type: ignore[import-not-found]
        except ImportError:
            return None
        safe_voice = re.sub(r"[^A-Za-z0-9_-]", "", voice) or "zh-CN-XiaoxiaoNeural"
        communicate = edge_tts.Communicate(cleaned, safe_voice)
        chunks: list[bytes] = []
        try:
            async for item in communicate.stream():
                if item.get("type") == "audio" and isinstance(item.get("data"), (bytes, bytearray)):
                    chunks.append(bytes(item["data"]))
        except Exception:
            return None
        audio = b"".join(chunks)
        return audio or None

    async def transcribe_audio_bytes(self, raw_bytes: bytes) -> dict[str, Any]:
        if not raw_bytes or len(raw_bytes) > _MAX_VOICE_AUDIO_BYTES:
            raise ValueError("语音音频体积无效或超出 10MB 上限")
        if importlib.util.find_spec("faster_whisper") is None:
            return {
                "ok": False,
                "available": False,
                "text": "",
                "error": "未安装后端 faster-whisper 识别引擎，继续使用浏览器语音识别",
            }
        try:
            from faster_whisper import WhisperModel  # type: ignore[import-not-found]
        except ImportError:
            return {
                "ok": False,
                "available": False,
                "text": "",
                "error": "无法加载 faster-whisper",
            }

        def _run() -> str:
            if self._whisper_model is None:
                model_size = (os.environ.get("ECHO_WHISPER_MODEL") or "small").strip()
                self._whisper_model = WhisperModel(model_size, device="cpu", compute_type="int8")
            with tempfile.NamedTemporaryFile(suffix=".webm", delete=True) as tmp:
                tmp.write(raw_bytes)
                tmp.flush()
                segments, _ = self._whisper_model.transcribe(tmp.name, language="zh")
                return "".join(seg.text for seg in segments).strip()

        try:
            transcript = await asyncio.to_thread(_run)
            return {"ok": True, "available": True, "text": transcript}
        except Exception as exc:
            return {"ok": False, "available": True, "text": "", "error": str(exc)[:200]}
