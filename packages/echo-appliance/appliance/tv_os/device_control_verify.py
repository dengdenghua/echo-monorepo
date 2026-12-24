"""Device control execution with real state readback verification and retry recovery."""

from __future__ import annotations

import asyncio
import subprocess
import time
from collections.abc import Callable
from typing import Any
from urllib.parse import quote

import httpx

from .security import _HA_SERVICE_RE, _SAFE_HA_DOMAINS

_EXPECTED_STATES: dict[str, str] = {
    "turn_on": "on",
    "turn_off": "off",
    "open_cover": "open",
    "close_cover": "closed",
    "lock": "locked",
    "unlock": "unlocked",
    "media_play": "playing",
    "media_pause": "paused",
    "media_stop": "idle",
}

_ALLOWED_CEC_ACTIONS = frozenset(
    {"power_on", "standby", "active_source", "volume_up", "volume_down", "mute"}
)
_CEC_CMDS: dict[str, str] = {
    "power_on": "on 0",
    "standby": "standby 0",
    "active_source": "as",
    "volume_up": "volup",
    "volume_down": "voldown",
    "mute": "mute",
}
_CEC_EXPECTED_POWER: dict[str, str] = {
    "power_on": "on",
    "standby": "standby",
}


def expected_ha_state_for_action(
    domain: str,
    service: str,
    data: dict[str, Any] | None = None,
) -> tuple[str | None, dict[str, Any]]:
    """Return ``(expected_state, expected_attrs)`` for common Home Assistant service calls."""
    _ = domain
    expected_state = _EXPECTED_STATES.get(service)
    expected_attrs: dict[str, Any] = {}
    if isinstance(data, dict) and expected_state == "on" and isinstance(data.get("brightness"), (int, float)):
        expected_attrs["brightness"] = int(data["brightness"])
    return expected_state, expected_attrs


def _matches_expected(
    *,
    service: str,
    domain: str,
    expected_state: str | None,
    expected_attrs: dict[str, Any],
    before_state: str | None,
    observed_state: str,
    observed_attrs: dict[str, Any],
) -> bool:
    if observed_state in {"unavailable"}:
        return False
    if domain in {"scene", "script"}:
        return observed_state != "unknown"
    if service == "toggle":
        return bool(before_state is None or observed_state != before_state)
    if expected_state is None:
        return True
    if observed_state != expected_state:
        return False
    return not (
        "brightness" in expected_attrs
        and isinstance(observed_attrs.get("brightness"), (int, float))
        and abs(int(observed_attrs["brightness"]) - int(expected_attrs["brightness"])) > 12
    )


async def _read_ha_entity_state(
    client: httpx.AsyncClient,
    *,
    ha_url: str,
    ha_headers: dict[str, str],
    entity_id: str,
) -> tuple[int, str | None, dict[str, Any]]:
    url = f"{ha_url}/api/states/{quote(entity_id, safe='')}"
    try:
        resp = await client.get(url, headers=ha_headers)
    except httpx.HTTPError:
        return 0, None, {}
    if not resp.is_success:
        return resp.status_code, None, {}
    try:
        payload = resp.json()
    except ValueError:
        return resp.status_code, None, {}
    if not isinstance(payload, dict):
        return resp.status_code, None, {}
    state = str(payload.get("state") or "").strip().lower() or None
    attrs = payload.get("attributes") if isinstance(payload.get("attributes"), dict) else {}
    return resp.status_code, state, attrs


async def execute_ha_action_with_readback(
    client: httpx.AsyncClient,
    *,
    ha_url: str,
    ha_headers: dict[str, str],
    action: dict[str, Any],
    max_retries: int = 2,
    readback_timeout_s: float = 1.2,
    poll_interval_s: float = 0.15,
) -> dict[str, Any]:
    """Execute one HA service call, verify real state via readback, and retry on transient mismatch."""
    domain = str(action.get("domain") or "")
    service_name = str(action.get("service") or "")
    entity_id = str(action.get("entity_id") or "")
    raw_data = action.get("data") if isinstance(action.get("data"), dict) else {}

    if domain not in _SAFE_HA_DOMAINS or not _HA_SERVICE_RE.fullmatch(service_name) or not entity_id:
        return {
            "entity_id": entity_id,
            "domain": domain,
            "service": service_name,
            "ok": False,
            "verified": False,
            "sent": False,
            "status": "invalid_action",
            "expected_state": None,
            "observed_state": None,
            "attempts": 0,
            "recoverable": False,
            "error": f"{entity_id or 'unknown'}: 不支持的 Home Assistant 操作",
        }

    expected_state, expected_attrs = expected_ha_state_for_action(domain, service_name, raw_data)
    _, before_state, _ = await _read_ha_entity_state(
        client, ha_url=ha_url, ha_headers=ha_headers, entity_id=entity_id
    )
    payload = {"entity_id": entity_id, **raw_data}

    sent = False
    observed_state: str | None = None
    last_error: str | None = None
    last_status = "unverified_timeout"
    attempts = 0
    total_attempts = max(1, int(max_retries) + 1)

    for attempt in range(1, total_attempts + 1):
        attempts = attempt
        try:
            resp = await client.post(
                f"{ha_url}/api/services/{domain}/{service_name}",
                json=payload,
                headers=ha_headers,
            )
        except httpx.HTTPError as exc:
            last_status = "network_error"
            last_error = f"{entity_id}: {exc}"
            continue

        if not resp.is_success:
            last_status = f"http_{resp.status_code}"
            last_error = f"{entity_id}: HTTP {resp.status_code}"
            continue

        sent = True
        deadline = time.monotonic() + max(0.0, readback_timeout_s)
        while True:
            code, cur_state, cur_attrs = await _read_ha_entity_state(
                client, ha_url=ha_url, ha_headers=ha_headers, entity_id=entity_id
            )
            observed_state = cur_state
            if code == 404:
                return {
                    "entity_id": entity_id,
                    "domain": domain,
                    "service": service_name,
                    "ok": False,
                    "verified": False,
                    "sent": True,
                    "status": "entity_not_found",
                    "expected_state": expected_state,
                    "observed_state": None,
                    "attempts": attempts,
                    "recoverable": False,
                    "error": f"{entity_id}: 未找到实体状态，无法校验命令是否生效",
                }
            if cur_state is not None:
                if cur_state == "unavailable":
                    last_status = "device_unavailable"
                    last_error = f"{entity_id}: 设备离线不可用"
                    break
                if _matches_expected(
                    service=service_name,
                    domain=domain,
                    expected_state=expected_state,
                    expected_attrs=expected_attrs,
                    before_state=before_state,
                    observed_state=cur_state,
                    observed_attrs=cur_attrs,
                ):
                    return {
                        "entity_id": entity_id,
                        "domain": domain,
                        "service": service_name,
                        "ok": True,
                        "verified": True,
                        "sent": True,
                        "status": "verified",
                        "expected_state": expected_state,
                        "observed_state": cur_state,
                        "attempts": attempts,
                        "recoverable": False,
                        "error": None,
                    }
            if time.monotonic() >= deadline:
                last_status = "unverified_timeout"
                last_error = (
                    f"{entity_id}: 状态未收敛（预期 {expected_state or 'updated'}，"
                    f"实际 {observed_state or 'unknown'}）"
                )
                break
            await asyncio.sleep(max(0.01, poll_interval_s))

    return {
        "entity_id": entity_id,
        "domain": domain,
        "service": service_name,
        "ok": False,
        "verified": False,
        "sent": sent,
        "status": last_status,
        "expected_state": expected_state,
        "observed_state": observed_state,
        "attempts": attempts,
        "recoverable": True,
        "error": last_error or f"{entity_id}: 设备控制未通过状态回读校验",
    }


def _parse_cec_power_status(output: str) -> str | None:
    low = (output or "").lower()
    if "power status: on" in low:
        return "on"
    if "power status: standby" in low:
        return "standby"
    return None


def verify_cec_action_with_readback(
    action: str,
    *,
    cec_client_path: str | None,
    run_fn: Callable[..., subprocess.CompletedProcess[str]] = subprocess.run,
    max_retries: int = 1,
) -> dict[str, Any]:
    """Send an allowlisted HDMI-CEC command and verify power state via ``pow 0`` readback."""
    normalized = (action or "").strip().lower()
    if normalized not in _ALLOWED_CEC_ACTIONS:
        return {
            "ok": False,
            "verified": False,
            "action": normalized,
            "expected_state": None,
            "observed_state": None,
            "attempts": 0,
            "error": f"不支持的 CEC 指令: {normalized}",
        }
    if not cec_client_path:
        return {
            "ok": False,
            "verified": False,
            "action": normalized,
            "expected_state": _CEC_EXPECTED_POWER.get(normalized),
            "observed_state": None,
            "attempts": 0,
            "error": "本机未检测到 cec-client，无法执行 HDMI-CEC 控制",
        }

    cec_cmd = _CEC_CMDS[normalized]
    expected = _CEC_EXPECTED_POWER.get(normalized)
    observed: str | None = None
    last_error: str | None = None

    for attempt in range(1, max(1, max_retries + 1) + 1):
        try:
            proc = run_fn(
                [cec_client_path, "-s", "-d", "1"],
                input=f"{cec_cmd}\n",
                capture_output=True,
                text=True,
                timeout=4,
                check=False,
            )
            if proc.returncode != 0:
                last_error = f"cec-client 返回退出码 {proc.returncode}"
                continue
            if expected is None:
                return {
                    "ok": True,
                    "verified": False,
                    "action": normalized,
                    "expected_state": None,
                    "observed_state": None,
                    "attempts": attempt,
                    "error": None,
                }
            probe = run_fn(
                [cec_client_path, "-s", "-d", "1"],
                input="pow 0\n",
                capture_output=True,
                text=True,
                timeout=4,
                check=False,
            )
            observed = _parse_cec_power_status((probe.stdout or "") + "\n" + (probe.stderr or ""))
            if observed == expected:
                return {
                    "ok": True,
                    "verified": True,
                    "action": normalized,
                    "expected_state": expected,
                    "observed_state": observed,
                    "attempts": attempt,
                    "error": None,
                }
            last_error = f"CEC 状态未收敛（预期 {expected}，实际 {observed or 'unknown'}）"
        except Exception as exc:  # noqa: BLE001
            last_error = str(exc)

    return {
        "ok": False,
        "verified": False,
        "action": normalized,
        "expected_state": expected,
        "observed_state": observed,
        "attempts": max(1, max_retries + 1),
        "error": last_error or "HDMI-CEC 控制校验失败",
    }


__all__ = [
    "execute_ha_action_with_readback",
    "expected_ha_state_for_action",
    "verify_cec_action_with_readback",
]
