"""SSRF guards, remote-action payload sanitization, LAN detection, PIN hashing, and atomic JSON helpers for TV OS."""

from __future__ import annotations

from copy import deepcopy
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import socket
import tempfile
from typing import Any
from urllib.parse import urlparse

_MAX_HA_ACTIONS_PER_SCENE = 8
_MAX_HA_ENTITIES = 120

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

_BLOCKED_WEBHOOK_NETS: tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...] = (
    ipaddress.ip_network("169.254.0.0/16"),
    ipaddress.ip_network("fe80::/10"),
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("100.64.0.0/10"),
    ipaddress.ip_network("::/128"),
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

    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
    except socket.gaierror as exc:
        raise ValueError(f"无法解析目标主机名: {host}") from exc

    for _, _, _, _, sockaddr in infos:
        addr_str = str(sockaddr[0]).split("%")[0]
        try:
            resolved_ip = ipaddress.ip_address(addr_str)
        except ValueError:
            continue
        if _is_blocked_webhook_ip(resolved_ip):
            raise ValueError(f"出于安全限制，目标主机解析到受限网段: {addr_str}")

    return cleaned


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
