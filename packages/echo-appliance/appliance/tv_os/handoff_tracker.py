"""Durable cross-screen task lifecycle tracker for TV OS handoffs and commands."""

from __future__ import annotations

import json
import os
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

TV_HANDOFF_STATES = ("queued", "accepted", "executing", "verifying", "completed", "failed")
_IN_FLIGHT_STATES = frozenset({"accepted", "executing", "verifying"})
_TERMINAL_STATES = frozenset({"completed", "failed"})
_MAX_TRACKED_TASKS = 500


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f"{path.suffix}.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


class TVHandoffTracker:
    """Persists TV cross-screen command lifecycles across restarts with truthful verification."""

    def __init__(self, state_path: Path | str) -> None:
        self.state_path = Path(state_path)
        self._lock = threading.RLock()
        self._tasks: dict[str, dict[str, Any]] = {}
        self._idempotency_index: dict[str, str] = {}
        self._load()

    def _load(self) -> None:
        try:
            if not self.state_path.is_file():
                return
            raw = json.loads(self.state_path.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                return
            tasks = raw.get("tasks")
            if isinstance(tasks, dict):
                self._tasks = {str(k): dict(v) for k, v in tasks.items() if isinstance(v, dict)}
                for cmd_id, task in self._tasks.items():
                    idem = str(task.get("idempotency_key") or "").strip()
                    actor = str(task.get("actor") or "").strip()
                    if idem:
                        self._idempotency_index[self._idem_key(actor, idem)] = cmd_id
        except (OSError, json.JSONDecodeError, TypeError, ValueError):
            self._tasks = {}
            self._idempotency_index = {}

    def _save_locked(self) -> None:
        if len(self._tasks) > _MAX_TRACKED_TASKS:
            ordered = sorted(
                self._tasks.items(),
                key=lambda item: str(item[1].get("updated_at") or ""),
            )
            drop_ids = [cid for cid, _ in ordered[: len(self._tasks) - _MAX_TRACKED_TASKS]]
            for cid in drop_ids:
                dropped = self._tasks.pop(cid, None)
                if dropped:
                    idem = str(dropped.get("idempotency_key") or "").strip()
                    actor = str(dropped.get("actor") or "").strip()
                    if idem:
                        self._idempotency_index.pop(self._idem_key(actor, idem), None)
        _atomic_write_json(self.state_path, {"schema": "echo.tv_handoff_tasks.v1", "tasks": self._tasks})

    @staticmethod
    def _idem_key(actor: str, idempotency_key: str) -> str:
        return f"{actor}\x00{idempotency_key}"

    def find_by_idempotency_key(self, actor: str, idempotency_key: str) -> dict[str, Any] | None:
        clean_key = str(idempotency_key or "").strip()
        if not clean_key:
            return None
        with self._lock:
            cmd_id = self._idempotency_index.get(self._idem_key(actor, clean_key))
            if not cmd_id:
                return None
            task = self._tasks.get(cmd_id)
            return dict(task) if task is not None else None

    def register_command(
        self,
        entry: dict[str, Any],
        *,
        idempotency_key: str = "",
        person_id: str = "",
        deadline_at: str = "",
    ) -> tuple[dict[str, Any], bool]:
        """Register a newly queued command; returns ``(task, deduplicated)``."""
        actor = str(entry.get("actor") or "").strip()
        command_id = str(entry.get("id") or "").strip()
        clean_idem = str(idempotency_key or "").strip()
        if not command_id:
            raise ValueError("command id is required")
        with self._lock:
            if clean_idem:
                existing_id = self._idempotency_index.get(self._idem_key(actor, clean_idem))
                if existing_id and existing_id in self._tasks:
                    return dict(self._tasks[existing_id]), True
            now = _now_iso()
            payload = entry.get("payload") if isinstance(entry.get("payload"), dict) else {}
            payload_summary = {
                k: payload[k]
                for k in ("handoffId", "title", "threadId")
                if k in payload
            }
            record: dict[str, Any] = {
                "command_id": command_id,
                "seq": int(entry.get("seq") or 0),
                "actor": actor,
                "person_id": str(person_id or "").strip(),
                "type": str(entry.get("type") or ""),
                "status": "queued",
                "progress": 0.0,
                "verified": False,
                "recovery_needed": False,
                "idempotency_key": clean_idem,
                "deadline_at": str(deadline_at or "").strip(),
                "payload_summary": payload_summary,
                "result": None,
                "error": "",
                "created_at": now,
                "updated_at": now,
                "history": [{"status": "queued", "at": now, "note": "command queued"}],
            }
            self._tasks[command_id] = record
            if clean_idem:
                self._idempotency_index[self._idem_key(actor, clean_idem)] = command_id
            self._save_locked()
            return dict(record), False

    def acknowledge(self, actor: str, command_id: str) -> dict[str, Any] | None:
        """Transition ``queued`` -> ``accepted`` while preserving traceability."""
        with self._lock:
            task = self._tasks.get(command_id)
            if task is None or task.get("actor") != actor:
                return None
            if task.get("status") == "queued":
                now = _now_iso()
                task["status"] = "accepted"
                task["progress"] = max(float(task.get("progress") or 0.0), 0.2)
                task["updated_at"] = now
                history = list(task.get("history") or [])
                history.append({"status": "accepted", "at": now, "note": "acknowledged by target"})
                task["history"] = history
                self._save_locked()
            return dict(task)

    def update_status(
        self,
        actor: str,
        command_id: str,
        *,
        status: str,
        progress: float | None = None,
        verified: bool | None = None,
        result: dict[str, Any] | None = None,
        error: str = "",
        note: str = "",
    ) -> dict[str, Any] | None:
        clean_status = str(status or "").strip().lower()
        if clean_status not in TV_HANDOFF_STATES:
            raise ValueError(f"unsupported cross-screen task status: {status!r}")
        if clean_status == "completed" and verified is False:
            raise ValueError("cannot mark cross-screen task completed when verified is False")
        with self._lock:
            task = self._tasks.get(command_id)
            if task is None or task.get("actor") != actor:
                return None
            now = _now_iso()
            task["status"] = clean_status
            if progress is not None:
                task["progress"] = max(0.0, min(1.0, float(progress)))
            elif clean_status == "completed":
                task["progress"] = 1.0
            elif clean_status == "accepted":
                task["progress"] = max(float(task.get("progress") or 0.0), 0.2)
            elif clean_status == "executing":
                task["progress"] = max(float(task.get("progress") or 0.0), 0.5)
            elif clean_status == "verifying":
                task["progress"] = max(float(task.get("progress") or 0.0), 0.85)
            if verified is not None:
                task["verified"] = bool(verified)
            elif clean_status == "failed":
                task["verified"] = False
            if result is not None:
                task["result"] = dict(result)
            if error:
                task["error"] = str(error)[:400]
            if clean_status in _TERMINAL_STATES:
                task["recovery_needed"] = clean_status == "failed"
            task["updated_at"] = now
            history = list(task.get("history") or [])
            entry: dict[str, Any] = {"status": clean_status, "at": now}
            if note or error:
                entry["note"] = str(note or error)[:240]
            history.append(entry)
            task["history"] = history
            self._save_locked()
            return dict(task)

    def recover_interrupted(self) -> dict[str, Any]:
        """Flag any in-flight tasks interrupted by a restart as failed with recovery_needed."""
        recovered: list[dict[str, Any]] = []
        skipped_completed = 0
        with self._lock:
            now = _now_iso()
            for task in self._tasks.values():
                status = str(task.get("status") or "")
                if status == "completed":
                    skipped_completed += 1
                    continue
                if status in _IN_FLIGHT_STATES:
                    prev = status
                    task["status"] = "failed"
                    task["verified"] = False
                    task["recovery_needed"] = True
                    task["error"] = "interrupted_by_restart"
                    task["updated_at"] = now
                    history = list(task.get("history") or [])
                    history.append(
                        {"status": "failed", "at": now, "note": f"interrupted while {prev}"}
                    )
                    task["history"] = history
                    recovered.append(dict(task))
            if recovered:
                self._save_locked()
        return {
            "recovered": recovered,
            "count": len(recovered),
            "skipped_completed": skipped_completed,
        }

    def get_task(self, actor: str, command_id: str) -> dict[str, Any] | None:
        with self._lock:
            task = self._tasks.get(command_id)
            if task is None or task.get("actor") != actor:
                return None
            return dict(task)

    def list_tasks(self, actor: str, *, limit: int = 50) -> list[dict[str, Any]]:
        with self._lock:
            matched = [dict(t) for t in self._tasks.values() if t.get("actor") == actor]
        matched.sort(key=lambda t: str(t.get("updated_at") or ""), reverse=True)
        return matched[: max(1, min(200, int(limit or 50)))]


__all__ = ["TV_HANDOFF_STATES", "TVHandoffTracker"]
