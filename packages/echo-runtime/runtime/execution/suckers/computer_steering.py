"""Thread-safe mid-run live steering (barge-in) and takeover hub."""

from __future__ import annotations

import re
import threading
import time
from typing import Any

_STOP_PHRASE_RE = re.compile(
    r"^(?:停|停下|停止|别动|暂停|取消|退出|交给我|我自己来|stop|halt|abort|pause|cancel|takeover)[\s。.!！]*$",
    re.IGNORECASE,
)


class SteeringHub:
    """In-memory live steering queue and telemetry registry for active desktop runs."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._runs: dict[str, dict[str, Any]] = {}
        self._active_run_id: str | None = None

    def register_run(self, run_id: str, *, goal: str, guide_only: bool = False) -> None:
        with self._lock:
            self._runs[run_id] = {
                "run_id": run_id,
                "goal": str(goal)[:240],
                "guide_only": bool(guide_only),
                "started_at": time.time(),
                "iteration": 0,
                "uia_fast_steps": 0,
                "vision_steps": 0,
                "redacted_regions": 0,
                "last_intent": "",
                "steering_queue": [],
                "takeover_requested": False,
                "takeover_reason": "",
            }
            self._active_run_id = run_id

    def unregister_run(self, run_id: str, *, status: str = "") -> None:
        del status
        with self._lock:
            self._runs.pop(run_id, None)
            if self._active_run_id == run_id:
                self._active_run_id = next(reversed(self._runs), None)

    def update_run(self, run_id: str, **metrics: Any) -> None:
        with self._lock:
            entry = self._runs.get(run_id)
            if entry is None:
                return
            for key in (
                "iteration",
                "uia_fast_steps",
                "vision_steps",
                "redacted_regions",
                "last_intent",
            ):
                if key in metrics and metrics[key] is not None:
                    entry[key] = metrics[key]

    def _resolve_target_id(self, run_id: str | None) -> str | None:
        # Only a caller that deliberately omits the ID means "the current run".
        target = self._active_run_id if run_id is None else run_id
        return target if target is not None and target in self._runs else None

    @staticmethod
    def _take_over(entry: dict[str, Any], reason: str) -> None:
        if not entry["takeover_requested"]:
            entry["takeover_requested"] = True
            entry["takeover_reason"] = reason[:80]
            entry["steering_queue"].clear()

    def push_steering(
        self,
        instruction: str,
        *,
        run_id: str | None = None,
        source: str = "text",
    ) -> dict[str, Any]:
        cleaned = " ".join(str(instruction or "").strip().split())[:500]
        if not cleaned:
            return {"ok": False, "accepted": False, "reason": "empty_instruction"}
        is_stop = bool(_STOP_PHRASE_RE.match(cleaned))
        with self._lock:
            target = self._resolve_target_id(run_id)
            if target is None:
                reason = "no_active_run" if run_id is None else "stale_run"
                return {"ok": False, "accepted": False, "reason": reason}
            entry = self._runs[target]
            if is_stop:
                self._take_over(entry, f"live_stop:{source}")
                return {
                    "ok": True,
                    "accepted": True,
                    "run_id": target,
                    "takeover_triggered": True,
                    "reason": entry["takeover_reason"],
                }
            if entry["takeover_requested"]:
                return {"ok": False, "accepted": False, "run_id": target, "reason": "stopping"}
            entry["steering_queue"].append(cleaned)
            return {
                "ok": True,
                "accepted": True,
                "run_id": target,
                "queued": len(entry["steering_queue"]),
                "takeover_triggered": False,
            }

    def request_takeover(
        self,
        reason: str = "user_requested",
        *,
        run_id: str | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            target = self._resolve_target_id(run_id)
            if target is None:
                if run_id is not None:
                    return {"ok": False, "active": False, "reason": "stale_run"}
                return {"ok": True, "active": False, "reason": "no_active_run"}
            entry = self._runs[target]
            self._take_over(entry, str(reason or "user_requested"))
            return {
                "ok": True,
                "active": True,
                "run_id": target,
                "reason": entry["takeover_reason"],
            }

    def is_takeover_requested(self, run_id: str) -> tuple[bool, str]:
        with self._lock:
            entry = self._runs.get(run_id)
            if entry is None:
                return False, ""
            return bool(entry["takeover_requested"]), str(entry["takeover_reason"])

    def drain_steering(self, run_id: str) -> list[str]:
        with self._lock:
            entry = self._runs.get(run_id)
            if entry is None or not entry["steering_queue"]:
                return []
            drained = list(entry["steering_queue"])
            entry["steering_queue"].clear()
            return drained

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            active_id = self._active_run_id
            active = self._runs.get(active_id) if active_id else None
            active_view = None
            if active is not None:
                active_view = {
                    "run_id": active["run_id"],
                    "goal": active["goal"],
                    "guide_only": active["guide_only"],
                    "iteration": active["iteration"],
                    "uia_fast_steps": active["uia_fast_steps"],
                    "vision_steps": active["vision_steps"],
                    "redacted_regions": active["redacted_regions"],
                    "last_intent": active["last_intent"],
                    "queued_steering": len(active["steering_queue"]),
                    "takeover_requested": active["takeover_requested"],
                }
            return {
                "active_run": active_view,
                "active_count": len(self._runs),
            }


_DEFAULT_HUB = SteeringHub()


def get_steering_hub() -> SteeringHub:
    return _DEFAULT_HUB


__all__ = ["SteeringHub", "get_steering_hub"]
