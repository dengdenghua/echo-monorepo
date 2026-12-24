"""Scenario 05: AI Spatial Intelligence (environment sensing, verified control, safety override).

Tracks per-room sensor telemetry, evaluates autonomy-scoped policies (A0-A4),
enforces quiet-mode suppression while always allowing safety-critical alerts
(e.g. projector overheating / degraded storage), and requires real device
readback verification before reporting an actuation as completed.
"""

from __future__ import annotations

import json
import os
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

SPATIAL_INTELLIGENCE_SCHEMA = "echo.spatial_intelligence.v1"
SENSOR_KINDS: frozenset[str] = frozenset(
    {
        "ambient_lux",
        "occupancy",
        "projector_temp_c",
        "avr_power",
        "storage_health",
        "room_noise_db",
    }
)
OPERATORS: frozenset[str] = frozenset({"lt", "lte", "gt", "gte", "eq"})
AUTONOMY_LEVELS: tuple[str, ...] = ("A0", "A1", "A2", "A3", "A4")
_MAX_EXECUTIONS = 100


def _now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f"{path.suffix}.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def _eval_condition(value: Any, operator: str, threshold: Any) -> bool:
    if operator == "eq":
        return str(value).strip().casefold() == str(threshold).strip().casefold()
    try:
        v = float(value)
        t = float(threshold)
    except (TypeError, ValueError):
        return False
    if operator == "lt":
        return v < t
    if operator == "lte":
        return v <= t
    if operator == "gt":
        return v > t
    if operator == "gte":
        return v >= t
    return False


class SpatialIntelligenceService:
    """Evaluates room sensor telemetry and actuates verified smart-home controls."""

    def __init__(
        self,
        state_path: Path | str,
        *,
        tv_os_service: Any = None,
        identity_store: Any = None,
    ) -> None:
        self.state_path = Path(state_path)
        self.tv_os_service = tv_os_service
        self.identity_store = identity_store
        self._lock = threading.RLock()
        self._rooms: dict[str, dict[str, Any]] = {}
        self._policies: dict[str, dict[str, Any]] = {}
        self._executions: list[dict[str, Any]] = []
        self._load()

    def _load(self) -> None:
        try:
            if not self.state_path.is_file():
                return
            raw = json.loads(self.state_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                if isinstance(raw.get("rooms"), dict):
                    self._rooms = {str(k): dict(v) for k, v in raw["rooms"].items() if isinstance(v, dict)}
                if isinstance(raw.get("policies"), dict):
                    self._policies = {str(k): dict(v) for k, v in raw["policies"].items() if isinstance(v, dict)}
                if isinstance(raw.get("executions"), list):
                    self._executions = [dict(e) for e in raw["executions"] if isinstance(e, dict)][-_MAX_EXECUTIONS:]
        except (OSError, json.JSONDecodeError, TypeError, ValueError):
            self._rooms = {}
            self._policies = {}
            self._executions = []

    def _save_locked(self) -> None:
        _atomic_write_json(
            self.state_path,
            {
                "schema": SPATIAL_INTELLIGENCE_SCHEMA,
                "rooms": self._rooms,
                "policies": self._policies,
                "executions": self._executions[-_MAX_EXECUTIONS:],
            },
        )

    # ── Policies ─────────────────────────────────────────────────────────────

    def upsert_policy(
        self,
        *,
        room_id: str,
        sensor_kind: str,
        operator: str,
        threshold: Any,
        title: str = "",
        space_id: str = "",
        autonomy_level: str = "A1",
        target_scene_id: str = "",
        cec_action: str = "",
        safety_critical: bool = False,
        paused: bool = False,
        cooldown_seconds: int = 0,
        policy_id: str | None = None,
    ) -> dict[str, Any]:
        clean_room = str(room_id or "").strip()
        if not clean_room:
            raise ValueError("room_id is required")
        clean_sensor = str(sensor_kind or "").strip().lower()
        if clean_sensor not in SENSOR_KINDS:
            raise ValueError(f"unsupported sensor_kind: {sensor_kind!r}")
        clean_op = str(operator or "").strip().lower()
        if clean_op not in OPERATORS:
            raise ValueError(f"unsupported operator: {operator!r}")
        clean_level = str(autonomy_level or "A1").strip().upper()
        if clean_level not in AUTONOMY_LEVELS:
            raise ValueError(f"unsupported autonomy_level: {autonomy_level!r}")

        pid = str(policy_id or f"spol_{uuid4().hex[:12]}").strip()
        now = _now_iso()
        with self._lock:
            existing = self._policies.get(pid)
            record = {
                "policy_id": pid,
                "title": str(title or f"{clean_room} {clean_sensor} {clean_op} {threshold}").strip()[:120],
                "room_id": clean_room,
                "space_id": str(space_id or "").strip(),
                "sensor_kind": clean_sensor,
                "operator": clean_op,
                "threshold": threshold,
                "autonomy_level": clean_level,
                "target_scene_id": str(target_scene_id or "").strip(),
                "cec_action": str(cec_action or "").strip(),
                "safety_critical": bool(safety_critical),
                "paused": bool(paused),
                "cooldown_seconds": max(0, int(cooldown_seconds)),
                "created_at": str(existing.get("created_at") or now) if existing else now,
                "updated_at": now,
            }
            self._policies[pid] = record
            self._save_locked()
            return dict(record)

    def list_policies(self, *, room_id: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            items = [
                dict(p)
                for p in self._policies.values()
                if not room_id or p.get("room_id") == room_id
            ]
        items.sort(key=lambda p: str(p.get("updated_at") or ""), reverse=True)
        return items

    def patch_policy(self, policy_id: str, **updates: Any) -> dict[str, Any] | None:
        with self._lock:
            policy = self._policies.get(policy_id)
            if policy is None:
                return None
            if "autonomy_level" in updates and updates["autonomy_level"] is not None:
                lvl = str(updates["autonomy_level"]).strip().upper()
                if lvl not in AUTONOMY_LEVELS:
                    raise ValueError(f"unsupported autonomy_level: {lvl!r}")
                policy["autonomy_level"] = lvl
            for key in ("paused", "safety_critical"):
                if key in updates and updates[key] is not None:
                    policy[key] = bool(updates[key])
            for key in ("title", "target_scene_id", "cec_action"):
                if key in updates and updates[key] is not None:
                    policy[key] = str(updates[key]).strip()
            if "threshold" in updates and updates["threshold"] is not None:
                policy["threshold"] = updates["threshold"]
            if "cooldown_seconds" in updates and updates["cooldown_seconds"] is not None:
                policy["cooldown_seconds"] = max(0, int(updates["cooldown_seconds"]))
            policy["updated_at"] = _now_iso()
            self._save_locked()
            return dict(policy)

    def delete_policy(self, policy_id: str) -> bool:
        with self._lock:
            removed = self._policies.pop(policy_id, None) is not None
            if removed:
                self._save_locked()
            return removed

    # ── Telemetry Ingestion & Verified Actuation ─────────────────────────────

    async def ingest_telemetry(
        self,
        *,
        room_id: str,
        sensor_kind: str,
        value: Any,
        unit: str = "",
        space_id: str = "",
        quiet_mode: bool = False,
        scene_executor: Any = None,
        cec_executor: Any = None,
    ) -> dict[str, Any]:
        clean_room = str(room_id or "").strip()
        if not clean_room:
            raise ValueError("room_id is required")
        clean_sensor = str(sensor_kind or "").strip().lower()
        if clean_sensor not in SENSOR_KINDS:
            raise ValueError(f"unsupported sensor_kind: {sensor_kind!r}")

        now = _now_iso()
        with self._lock:
            room = self._rooms.setdefault(clean_room, {"room_id": clean_room, "sensors": {}})
            room["sensors"][clean_sensor] = {"value": value, "unit": str(unit or ""), "at": now}
            room["updated_at"] = now
            matching = [
                dict(p)
                for p in self._policies.values()
                if not p.get("paused")
                and p.get("room_id") == clean_room
                and p.get("sensor_kind") == clean_sensor
                and _eval_condition(value, str(p.get("operator") or ""), p.get("threshold"))
            ]
            self._save_locked()

        actions: list[dict[str, Any]] = []
        suppressed: list[dict[str, Any]] = []

        for policy in matching:
            level = str(policy.get("autonomy_level") or "A1").upper()
            is_safety = bool(policy.get("safety_critical"))

            if level == "A0":
                suppressed.append({"policy_id": policy["policy_id"], "reason": "autonomy_A0_passive"})
                continue
            if quiet_mode and not is_safety:
                suppressed.append({"policy_id": policy["policy_id"], "reason": "quiet_mode_active"})
                continue
            if level == "A1":
                actions.append(
                    {
                        "policy_id": policy["policy_id"],
                        "autonomy_level": "A1",
                        "action": "alert_only",
                        "verified": False,
                        "escalated": is_safety,
                        "recovery_needed": False,
                    }
                )
                continue
            if level == "A2":
                actions.append(
                    {
                        "policy_id": policy["policy_id"],
                        "autonomy_level": "A2",
                        "action": "awaiting_confirmation",
                        "target_scene_id": policy.get("target_scene_id") or "",
                        "verified": False,
                        "escalated": False,
                        "recovery_needed": False,
                    }
                )
                continue

            # A3 / A4 verified actuation
            scene_ok = True
            cec_ok = True
            details: dict[str, Any] = {}
            scene_id = str(policy.get("target_scene_id") or "").strip()
            cec_action = str(policy.get("cec_action") or "").strip()

            if scene_id:
                if scene_executor is not None:
                    res = dict(await scene_executor(scene_id))
                elif self.tv_os_service is not None:
                    try:
                        res = await self.tv_os_service.trigger_scene(scene_id)
                    except KeyError:
                        res = {"ok": False, "verified": False, "error": f"scene not found: {scene_id}"}
                else:
                    res = {"ok": False, "verified": False, "error": "no_tv_os_service"}
                details["scene"] = res
                scene_ok = bool(res.get("ok") and res.get("verified"))

            if cec_action:
                if cec_executor is not None:
                    cres = dict(cec_executor(cec_action))
                elif self.tv_os_service is not None:
                    cres = dict(self.tv_os_service.execute_cec_action(cec_action))
                else:
                    cres = {"ok": False, "verified": False, "error": "no_tv_os_service"}
                details["cec"] = cres
                cec_ok = bool(cres.get("ok") and cres.get("verified"))

            all_verified = bool((scene_id or cec_action) and scene_ok and cec_ok)
            actions.append(
                {
                    "policy_id": policy["policy_id"],
                    "autonomy_level": level,
                    "action": "executed_verified" if all_verified else "verification_failed",
                    "verified": all_verified,
                    "escalated": bool(is_safety or (level == "A4" and not all_verified)),
                    "recovery_needed": not all_verified,
                    "details": details,
                }
            )

        with self._lock:
            self._executions.append(
                {
                    "room_id": clean_room,
                    "space_id": str(space_id or ""),
                    "sensor_kind": clean_sensor,
                    "value": value,
                    "actions": actions,
                    "suppressed": suppressed,
                    "at": now,
                }
            )
            self._executions = self._executions[-_MAX_EXECUTIONS:]
            self._save_locked()

        return {
            "schema": SPATIAL_INTELLIGENCE_SCHEMA,
            "room_id": clean_room,
            "sensor_kind": clean_sensor,
            "value": value,
            "matched_policies": len(matching),
            "actions": actions,
            "suppressed": suppressed,
        }

    def get_room_state(self, room_id: str) -> dict[str, Any] | None:
        with self._lock:
            room = self._rooms.get(room_id)
            return json.loads(json.dumps(room)) if room is not None else None

    def list_rooms(self) -> list[dict[str, Any]]:
        with self._lock:
            return [json.loads(json.dumps(r)) for r in self._rooms.values()]


__all__ = [
    "AUTONOMY_LEVELS",
    "OPERATORS",
    "SENSOR_KINDS",
    "SPATIAL_INTELLIGENCE_SCHEMA",
    "SpatialIntelligenceService",
]
