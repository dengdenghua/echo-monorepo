"""TV OS default state schemas and Home Assistant discovery/execution helpers."""

from __future__ import annotations

import json
from copy import deepcopy
from pathlib import Path
from typing import Any

import httpx

from .device_control_verify import execute_ha_action_with_readback
from .security import (
    _HA_SERVICE_RE,
    _MAX_HA_ACTIONS_PER_SCENE,
    _MAX_HA_ENTITIES,
    _SAFE_HA_DOMAINS,
    validate_smart_home_webhook_url,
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


def build_default_tv_os_state() -> dict[str, Any]:
    """Return a fresh default TV OS persistent state dictionary."""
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


def load_tv_os_state(state_path: Path) -> dict[str, Any]:
    """Load persisted TV OS JSON state and merge defensively over defaults."""
    base = build_default_tv_os_state()
    if not state_path.exists():
        return base
    try:
        loaded = json.loads(state_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return base
    if not isinstance(loaded, dict):
        return base
    if loaded.get("active_profile") in base["profiles"]:
        base["active_profile"] = loaded["active_profile"]
    if loaded.get("active_scene") in base["scenes"]:
        base["active_scene"] = loaded["active_scene"]
    if isinstance(loaded.get("parent_pin_hash"), str) and isinstance(
        loaded.get("parent_pin_salt"), str
    ):
        base["parent_pin_hash"] = loaded["parent_pin_hash"]
        base["parent_pin_salt"] = loaded["parent_pin_salt"]
    if isinstance(loaded.get("automations"), dict):
        auto = loaded["automations"]
        if "night_guard_enabled" in auto:
            base["automations"]["night_guard_enabled"] = bool(auto["night_guard_enabled"])
        if isinstance(auto.get("night_guard_hour"), int):
            base["automations"]["night_guard_hour"] = max(0, min(23, int(auto["night_guard_hour"])))
        if isinstance(auto.get("kids_watch_limit_minutes"), int):
            base["automations"]["kids_watch_limit_minutes"] = max(
                0, min(240, int(auto["kids_watch_limit_minutes"]))
            )
        if "pause_half_light_enabled" in auto:
            base["automations"]["pause_half_light_enabled"] = bool(auto["pause_half_light_enabled"])
        if isinstance(auto.get("screensaver_minutes"), int):
            base["automations"]["screensaver_minutes"] = max(
                0, min(60, int(auto["screensaver_minutes"]))
            )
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
                        if k
                        in {
                            "large_text",
                            "voice_tts",
                            "voice_wake",
                            "kids_filter",
                            "parent_lock_enabled",
                        }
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


async def discover_home_assistant_hubs(
    *,
    configured_url: str,
    token: str,
    candidates: list[str] | None = None,
    client: httpx.AsyncClient | None = None,
) -> list[dict[str, Any]]:
    """Probe configured, candidate, and local Home Assistant URLs for API reachability."""
    raw_urls: list[str] = []
    if configured_url:
        raw_urls.append(configured_url)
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
    configured_base = configured_url.strip().rstrip("/")
    found: list[dict[str, Any]] = []
    try:
        for base in validated_urls[:6]:
            # Discovery candidates have not been selected as credential recipients.
            headers = (
                {"Authorization": f"Bearer {token}"} if token and base == configured_base else {}
            )
            try:
                resp = await http_client.get(
                    f"{base}/api/", headers=headers, follow_redirects=False
                )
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


async def fetch_home_assistant_entities(
    *,
    target_url: str,
    target_token: str,
    client: httpx.AsyncClient | None = None,
) -> list[dict[str, Any]]:
    """Fetch allowed Home Assistant entity states from ``/api/states``."""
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


async def execute_scene_webhooks_and_ha(
    *,
    raw_url: str,
    method: str,
    token: str,
    body: dict[str, Any],
    ha_actions: list[dict[str, Any]],
    ha_url: str,
    ha_token: str,
    client: httpx.AsyncClient | None = None,
    max_retries: int = 2,
    readback_timeout_s: float = 1.2,
    poll_interval_s: float = 0.15,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Invoke a scene's custom webhook and verify bound Home Assistant actions via state readback."""
    webhook_result: dict[str, Any] = {"configured": False, "ok": True}
    ha_result: dict[str, Any] = {
        "configured": False,
        "executed": 0,
        "verified_count": 0,
        "failed_count": 0,
        "partial_failure": False,
        "ok": True,
        "errors": [],
        "action_results": [],
        "failed_actions": [],
    }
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
                    resp = await http_client.request(
                        method, validated_url, json=body, headers=headers
                    )
                    webhook_result = {
                        "configured": True,
                        "ok": bool(resp.is_success),
                        "status_code": resp.status_code,
                        "error": None if resp.is_success else f"HTTP {resp.status_code}",
                    }
                except httpx.HTTPError as exc:
                    webhook_result = {"configured": True, "ok": False, "error": str(exc)}

        if ha_actions and ha_url and ha_token:
            try:
                validated_ha = validate_smart_home_webhook_url(ha_url).rstrip("/")
            except ValueError as exc:
                ha_result = {
                    "configured": True,
                    "executed": 0,
                    "verified_count": 0,
                    "failed_count": len(ha_actions),
                    "partial_failure": False,
                    "ok": False,
                    "errors": [str(exc)],
                    "action_results": [],
                    "failed_actions": list(ha_actions[:_MAX_HA_ACTIONS_PER_SCENE]),
                }
            else:
                ha_result["configured"] = True
                ha_headers = {
                    "Authorization": f"Bearer {ha_token}",
                    "Content-Type": "application/json",
                }
                for action in ha_actions[:_MAX_HA_ACTIONS_PER_SCENE]:
                    domain = str(action.get("domain") or "")
                    service_name = str(action.get("service") or "")
                    if domain not in _SAFE_HA_DOMAINS or not _HA_SERVICE_RE.fullmatch(service_name):
                        continue
                    outcome = await execute_ha_action_with_readback(
                        http_client,
                        ha_url=validated_ha,
                        ha_headers=ha_headers,
                        action=action,
                        max_retries=max_retries,
                        readback_timeout_s=readback_timeout_s,
                        poll_interval_s=poll_interval_s,
                    )
                    ha_result["action_results"].append(outcome)
                    if outcome.get("sent"):
                        ha_result["executed"] += 1
                    if outcome.get("verified"):
                        ha_result["verified_count"] += 1
                    else:
                        ha_result["ok"] = False
                        ha_result["failed_count"] += 1
                        if outcome.get("error"):
                            ha_result["errors"].append(str(outcome["error"]))
                        ha_result["failed_actions"].append(dict(action))
                ha_result["partial_failure"] = (
                    ha_result["verified_count"] > 0 and ha_result["failed_count"] > 0
                )
    finally:
        if owns_client:
            await http_client.aclose()

    return webhook_result, ha_result
