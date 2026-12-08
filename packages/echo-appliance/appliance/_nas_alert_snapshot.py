"""Shared timestamp, identifier, and NAS hardware alert snapshot collection."""

from __future__ import annotations

import copy
import hashlib
import threading
import time
from collections.abc import Callable, Mapping
from datetime import UTC, datetime
from typing import Any

from appliance import native_storage
from appliance.native_service_health import service_health
from appliance.native_ups import ups_status

MAX_ALERTS = 128


def _timestamp(value: datetime | None = None) -> str:
    return (
        (value or datetime.now(UTC))
        .astimezone(UTC)
        .isoformat(timespec="seconds")
        .replace("+00:00", "Z")
    )


def _valid_optional_timestamp(value: Any) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str) or len(value) > 32:
        raise ValueError("invalid alert delivery timestamp")
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("alert delivery timestamp lacks a timezone")
    return _timestamp(parsed)


def _safe_identifier(value: Any, *, maximum: int = 128) -> str:
    if (
        not isinstance(value, str)
        or not value
        or len(value) > maximum
        or any(character < " " for character in value)
    ):
        raise ValueError("invalid alert identifier")
    return value


def _alert(source: str, value: Mapping[str, Any]) -> dict[str, str] | None:
    severity = value.get("severity")
    if severity not in {"warning", "critical"}:
        return None
    raw_id = _safe_identifier(value.get("id"), maximum=256)
    message = value.get("message")
    resource = value.get("resource", "unknown")
    code = value.get("code", "unknown")
    if not isinstance(message, str) or not message or len(message) > 512:
        raise ValueError("invalid NAS alert message")
    if not isinstance(resource, str) or not resource or len(resource) > 256:
        raise ValueError("invalid NAS alert resource")
    if not isinstance(code, str) or not code or len(code) > 64:
        raise ValueError("invalid NAS alert code")
    return {
        "id": hashlib.sha256(f"{source}\0{raw_id}".encode()).hexdigest()[:32],
        "source": source,
        "code": code,
        "severity": severity,
        "resource": resource,
        "message": message,
    }


def _ups_alerts(snapshot: Mapping[str, Any]) -> list[dict[str, str]]:
    if snapshot.get("configured") is not True:
        return []
    results: list[dict[str, str]] = []
    labels = {
        "onBattery": ("warning", "UPS 已切换到电池供电"),
        "lowBattery": ("critical", "UPS 电量低"),
        "replaceBattery": ("critical", "UPS 报告需要更换电池"),
        "shutdownPending": ("critical", "UPS 已发出强制关机信号"),
        "offline": ("warning", "UPS 离线"),
        "unknown": ("warning", "UPS 状态未知"),
    }
    devices = snapshot.get("devices")
    if not isinstance(devices, list) or len(devices) > 16:
        raise ValueError("invalid UPS snapshot")
    for device in devices:
        if not isinstance(device, dict):
            raise ValueError("invalid UPS device")
        state = device.get("state")
        if state not in labels:
            continue
        name = _safe_identifier(device.get("name"), maximum=64)
        severity, message = labels[state]
        results.append(
            {
                "id": hashlib.sha256(f"ups\0{name}\0{state}".encode()).hexdigest()[:32],
                "source": "ups",
                "code": f"ups.{state}",
                "severity": severity,
                "resource": name,
                "message": f"UPS {name}：{message}",
            }
        )
    return results


def _service_alerts(snapshot: Mapping[str, Any]) -> list[dict[str, str]]:
    raw_alerts = snapshot.get("activeAlerts", [])
    if not isinstance(raw_alerts, list) or len(raw_alerts) > MAX_ALERTS:
        raise ValueError("invalid system service health snapshot")
    return [item for value in raw_alerts if (item := _alert("service", value))]


def collect_nas_alerts(
    storage_snapshot: Mapping[str, Any],
    ups_snapshot: Mapping[str, Any],
    service_snapshot: Mapping[str, Any] | None = None,
) -> list[dict[str, str]]:
    """Return one bounded, stable warning/critical alert snapshot."""

    raw_alerts = storage_snapshot.get("activeAlerts")
    if not isinstance(raw_alerts, list) or len(raw_alerts) > MAX_ALERTS:
        raise ValueError("invalid storage health snapshot")
    alerts = [item for value in raw_alerts if (item := _alert("storage", value))]
    alerts.extend(_ups_alerts(ups_snapshot))
    if service_snapshot is not None:
        alerts.extend(_service_alerts(service_snapshot))
    if len(alerts) > MAX_ALERTS or len({item["id"] for item in alerts}) != len(alerts):
        raise ValueError("invalid or duplicate NAS alerts")
    return sorted(alerts, key=lambda item: (item["severity"] != "critical", item["id"]))


class NasAlertSnapshotSource:
    """Share one short-lived hardware probe across independent delivery channels."""

    def __init__(
        self,
        *,
        storage_reader: Callable[[], Mapping[str, Any]] = native_storage.storage_health,
        ups_reader: Callable[[], Mapping[str, Any]] = ups_status,
        service_reader: Callable[[], Mapping[str, Any]] = service_health,
        cache_seconds: float = 30.0,
        monotonic: Callable[[], float] = time.monotonic,
    ) -> None:
        if cache_seconds < 0:
            raise ValueError("NAS alert snapshot cache must not be negative")
        self._storage_reader = storage_reader
        self._ups_reader = ups_reader
        self._service_reader = service_reader
        self._cache_seconds = cache_seconds
        self._monotonic = monotonic
        self._lock = threading.Lock()
        self._cached_at: float | None = None
        self._cached: list[dict[str, str]] | None = None

    def read(self) -> list[dict[str, str]]:
        with self._lock:
            now = self._monotonic()
            if (
                self._cached is not None
                and self._cached_at is not None
                and self._cache_seconds > 0
                and now - self._cached_at <= self._cache_seconds
            ):
                return copy.deepcopy(self._cached)
            alerts = collect_nas_alerts(
                self._storage_reader(),
                self._ups_reader(),
                self._service_reader(),
            )
            self._cached = copy.deepcopy(alerts)
            self._cached_at = now
            return alerts
