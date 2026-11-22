"""Event-sourced execution trajectory with SHA-256 chain digests, fork, and replay.

Records structured events per ``run_id`` with origin metadata (``plugin_source``)
and cryptographic continuity digests so any long-running turn or orchestration flow
can be inspected, filtered, forked from any step, and deterministically replayed.
"""

from __future__ import annotations

import hashlib
import json
import re
import threading
import time
from collections.abc import Iterable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request

from runtime.platform.process import paths as _paths

SCHEMA_TRAJECTORY = "echo.trajectory.v1"
TrajectoryKind = Literal[
    "turn_start",
    "reasoning",
    "tool_call",
    "tool_result",
    "verification",
    "subagent_dispatch",
    "plugin_hook",
    "turn_end",
]

_SAFE_RUN_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")
_GENESIS_DIGEST = "0" * 64
_GLOBAL_LOCK = threading.RLock()
_GLOBAL_LOG: TrajectoryLog | None = None


def _validate_run_id(run_id: str) -> str:
    clean = (run_id or "").strip()
    if not clean or ".." in clean or not _SAFE_RUN_ID_RE.fullmatch(clean):
        raise ValueError(f"invalid run_id for trajectory: {run_id!r}")
    return clean


def _compute_digest(
    prev_digest: str,
    *,
    seq: int,
    kind: str,
    plugin_source: str,
    payload: dict[str, Any],
) -> str:
    canonical = json.dumps(
        {
            "prev": prev_digest,
            "seq": seq,
            "kind": kind,
            "plugin_source": plugin_source,
            "payload": payload,
        },
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


@dataclass
class TrajectoryEvent:
    event_id: str
    run_id: str
    seq: int
    kind: TrajectoryKind
    plugin_source: str = "echo.core"
    parent_event_id: str | None = None
    payload: dict[str, Any] = field(default_factory=dict)
    state_digest: str = ""
    created_at: float = field(default_factory=time.time)
    schema: str = SCHEMA_TRAJECTORY

    def to_dict(self) -> dict[str, Any]:
        return {
            "schema": self.schema,
            "event_id": self.event_id,
            "run_id": self.run_id,
            "seq": self.seq,
            "kind": self.kind,
            "plugin_source": self.plugin_source,
            "parent_event_id": self.parent_event_id,
            "payload": dict(self.payload),
            "state_digest": self.state_digest,
            "created_at": self.created_at,
        }

    @classmethod
    def from_dict(cls, raw: dict[str, Any]) -> TrajectoryEvent:
        return cls(
            event_id=str(raw.get("event_id") or ""),
            run_id=str(raw.get("run_id") or ""),
            seq=int(raw.get("seq") or 0),
            kind=raw.get("kind") or "turn_start",
            plugin_source=str(raw.get("plugin_source") or "echo.core"),
            parent_event_id=raw.get("parent_event_id"),
            payload=dict(raw.get("payload") or {}),
            state_digest=str(raw.get("state_digest") or ""),
            created_at=float(raw.get("created_at") or time.time()),
            schema=str(raw.get("schema") or SCHEMA_TRAJECTORY),
        )


class TrajectoryLog:
    """Thread-safe append-only trajectory store with optional JSONL persistence."""

    schema = SCHEMA_TRAJECTORY

    def __init__(self, storage_dir: Path | None = None) -> None:
        self._lock = threading.RLock()
        self._storage_dir = storage_dir
        self._runs: dict[str, list[TrajectoryEvent]] = {}
        self._forks: dict[str, dict[str, Any]] = {}

    def _run_file(self, run_id: str) -> Path | None:
        if self._storage_dir is None:
            return None
        safe_id = _validate_run_id(run_id)
        return self._storage_dir / f"{safe_id}.jsonl"

    def _ensure_loaded(self, run_id: str) -> list[TrajectoryEvent]:
        clean = _validate_run_id(run_id)
        if clean in self._runs:
            return self._runs[clean]
        path = self._run_file(clean)
        loaded: list[TrajectoryEvent] = []
        if path is not None and path.is_file():
            for line in path.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if not line:
                    continue
                try:
                    raw = json.loads(line)
                    if isinstance(raw, dict):
                        loaded.append(TrajectoryEvent.from_dict(raw))
                except json.JSONDecodeError:
                    continue
        self._runs[clean] = loaded
        return loaded

    def _append_file(self, run_id: str, items: Iterable[TrajectoryEvent]) -> None:
        path = self._run_file(run_id)
        if path is None:
            return
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a", encoding="utf-8") as fh:
            for item in items:
                fh.write(json.dumps(item.to_dict(), ensure_ascii=False) + "\n")

    def append(
        self,
        run_id: str,
        kind: TrajectoryKind,
        payload: dict[str, Any],
        *,
        plugin_source: str = "echo.core",
        parent_event_id: str | None = None,
    ) -> TrajectoryEvent:
        clean_run_id = _validate_run_id(run_id)
        source = (plugin_source or "echo.core").strip() or "echo.core"
        safe_payload = dict(payload or {})
        with self._lock:
            chain = self._ensure_loaded(clean_run_id)
            seq = len(chain) + 1
            prev_digest = chain[-1].state_digest if chain else _GENESIS_DIGEST
            resolved_parent = parent_event_id or (chain[-1].event_id if chain else None)
            digest = _compute_digest(
                prev_digest,
                seq=seq,
                kind=kind,
                plugin_source=source,
                payload=safe_payload,
            )
            event = TrajectoryEvent(
                event_id=f"evt_{uuid4().hex[:12]}",
                run_id=clean_run_id,
                seq=seq,
                kind=kind,
                plugin_source=source,
                parent_event_id=resolved_parent,
                payload=safe_payload,
                state_digest=digest,
            )
            chain.append(event)
            self._append_file(clean_run_id, (event,))
            return event

    def events(
        self,
        run_id: str,
        *,
        plugin_source: str | None = None,
        kind: str | None = None,
    ) -> list[TrajectoryEvent]:
        clean_run_id = _validate_run_id(run_id)
        with self._lock:
            chain = list(self._ensure_loaded(clean_run_id))
        if plugin_source:
            chain = [ev for ev in chain if ev.plugin_source == plugin_source]
        if kind:
            chain = [ev for ev in chain if ev.kind == kind]
        return chain

    def fork_metadata(self, run_id: str) -> dict[str, Any] | None:
        clean_run_id = _validate_run_id(run_id)
        with self._lock:
            meta = self._forks.get(clean_run_id)
            return dict(meta) if meta else None

    def fork(
        self,
        source_run_id: str,
        from_event_id: str,
        *,
        new_run_id: str | None = None,
    ) -> tuple[str, list[TrajectoryEvent]]:
        src = _validate_run_id(source_run_id)
        target = _validate_run_id(new_run_id or f"{src}_fork_{uuid4().hex[:6]}")
        if target == src:
            raise ValueError("fork target run_id must differ from source_run_id")

        with self._lock:
            src_chain = self._ensure_loaded(src)
            if not src_chain:
                raise KeyError(f"trajectory {src!r} has no events")
            cutoff_index = next(
                (idx for idx, ev in enumerate(src_chain) if ev.event_id == from_event_id),
                None,
            )
            if cutoff_index is None:
                raise KeyError(f"event {from_event_id!r} not found in trajectory {src!r}")
            if self._ensure_loaded(target):
                raise ValueError(f"target trajectory {target!r} already exists")

            copied: list[TrajectoryEvent] = []
            prev_digest = _GENESIS_DIGEST
            prev_event_id: str | None = None
            for seq_idx, orig in enumerate(src_chain[: cutoff_index + 1], start=1):
                payload = dict(orig.payload)
                digest = _compute_digest(
                    prev_digest,
                    seq=seq_idx,
                    kind=orig.kind,
                    plugin_source=orig.plugin_source,
                    payload=payload,
                )
                cloned = TrajectoryEvent(
                    event_id=orig.event_id,
                    run_id=target,
                    seq=seq_idx,
                    kind=orig.kind,
                    plugin_source=orig.plugin_source,
                    parent_event_id=prev_event_id,
                    payload=payload,
                    state_digest=digest,
                    created_at=orig.created_at,
                )
                copied.append(cloned)
                prev_digest = digest
                prev_event_id = cloned.event_id

            self._runs[target] = copied
            self._forks[target] = {
                "source_run_id": src,
                "from_event_id": from_event_id,
                "copied_events": len(copied),
                "forked_at": time.time(),
            }
            self._append_file(target, copied)
            return target, list(copied)

    def replay_plan(
        self,
        run_id: str,
        *,
        from_event_id: str | None = None,
    ) -> list[dict[str, Any]]:
        clean_run_id = _validate_run_id(run_id)
        with self._lock:
            chain = list(self._ensure_loaded(clean_run_id))

        if from_event_id is not None:
            start_idx = next(
                (idx for idx, ev in enumerate(chain) if ev.event_id == from_event_id),
                None,
            )
            if start_idx is None:
                raise KeyError(f"event {from_event_id!r} not found in trajectory {clean_run_id!r}")
            chain = chain[start_idx:]

        steps: list[dict[str, Any]] = []
        by_call_id: dict[str, dict[str, Any]] = {}
        for ev in chain:
            if ev.kind in {"tool_call", "subagent_dispatch"}:
                call_id = str(ev.payload.get("call_id") or ev.event_id)
                step = {
                    "event_id": ev.event_id,
                    "seq": ev.seq,
                    "kind": ev.kind,
                    "plugin_source": ev.plugin_source,
                    "call_id": call_id,
                    "tool": str(ev.payload.get("tool") or ev.payload.get("target") or ""),
                    "arguments": dict(ev.payload.get("arguments") or {}),
                    "result_status": "pending",
                    "verified": None,
                }
                steps.append(step)
                by_call_id[call_id] = step
            elif ev.kind == "tool_result":
                call_id = str(ev.payload.get("call_id") or "")
                target_step = by_call_id.get(call_id)
                if target_step is not None:
                    target_step["result_status"] = (
                        "error" if ev.payload.get("error") else "ok"
                    )
            elif ev.kind == "verification":
                call_id = str(ev.payload.get("call_id") or "")
                target_step = by_call_id.get(call_id)
                if target_step is not None:
                    target_step["verified"] = ev.payload.get("status")
        return steps


def get_trajectory_log(root: Path | None = None) -> TrajectoryLog:
    global _GLOBAL_LOG
    with _GLOBAL_LOCK:
        if _GLOBAL_LOG is None:
            storage_dir = root or (_paths.app_paths().data_dir / "trajectories")
            _GLOBAL_LOG = TrajectoryLog(storage_dir=storage_dir)
        return _GLOBAL_LOG


def reset_trajectory_log() -> None:
    global _GLOBAL_LOG
    with _GLOBAL_LOCK:
        _GLOBAL_LOG = None


def create_trajectory_router(
    *,
    log_provider: Any = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> APIRouter:
    router = APIRouter(tags=["trajectories"])

    def _log() -> TrajectoryLog:
        return log_provider() if callable(log_provider) else get_trajectory_log()

    def _auth(request: Request) -> None:
        from runtime.safety.auth.principal import resolve_principal

        resolve_principal(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    @router.get("/api/trajectories/{run_id}")
    def get_trajectory(
        run_id: str,
        request: Request,
        plugin_source: str | None = None,
        kind: str | None = None,
    ) -> dict[str, Any]:
        _auth(request)
        try:
            events = _log().events(run_id, plugin_source=plugin_source, kind=kind)
            fork_meta = _log().fork_metadata(run_id)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        return {
            "schema": SCHEMA_TRAJECTORY,
            "run_id": run_id,
            "forked_from": fork_meta,
            "events": [ev.to_dict() for ev in events],
        }

    @router.post("/api/trajectories/{run_id}/fork")
    async def fork_trajectory(run_id: str, request: Request) -> dict[str, Any]:
        _auth(request)
        body = await request.json()
        if not isinstance(body, dict) or not isinstance(body.get("from_event_id"), str):
            raise HTTPException(400, "from_event_id is required")
        try:
            new_run_id, events = _log().fork(
                run_id,
                body["from_event_id"],
                new_run_id=body.get("new_run_id"),
            )
        except KeyError as exc:
            raise HTTPException(404, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        return {
            "schema": SCHEMA_TRAJECTORY,
            "run_id": new_run_id,
            "forked_from": _log().fork_metadata(new_run_id),
            "events": [ev.to_dict() for ev in events],
        }

    @router.get("/api/trajectories/{run_id}/replay-plan")
    def trajectory_replay_plan(
        run_id: str,
        request: Request,
        from_event_id: str | None = None,
    ) -> dict[str, Any]:
        _auth(request)
        try:
            steps = _log().replay_plan(run_id, from_event_id=from_event_id)
        except KeyError as exc:
            raise HTTPException(404, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        return {
            "schema": SCHEMA_TRAJECTORY,
            "run_id": run_id,
            "steps": steps,
        }

    return router


__all__ = [
    "SCHEMA_TRAJECTORY",
    "TrajectoryEvent",
    "TrajectoryKind",
    "TrajectoryLog",
    "create_trajectory_router",
    "get_trajectory_log",
    "reset_trajectory_log",
]
