from __future__ import annotations

import json
import logging
import math
import os
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import asdict, dataclass, field
from pathlib import Path
from threading import RLock
from typing import Literal, TypeGuard, get_args

from runtime.core.cerebrum.checkpoint_integrity import (
    collect_pause_evidence,
)
from runtime.core.cerebrum.checkpoint_integrity import (
    event_time_seconds as _event_time,
)
from runtime.core.cerebrum.checkpoint_integrity import (
    recovery_events as _recovery_events,
)
from runtime.platform.config.schema import (
    BUDGET_DEFAULT_MAX_TOKENS,
    BUDGET_DEFAULT_MAX_USD,
)
from runtime.platform.io import atomic_write_json
from runtime.platform.io.atomic import _cross_process_lock
from runtime.platform.process.paths import app_paths
from runtime.platform.process.service_provider import get_provider

_log = logging.getLogger(__name__)

# Audit T-05: default wall-clock hard cap for a turn, wired into the
# per-iteration cancel/pause guard so a runaway turn auto-pauses even when
# the user never pauses it. Long-horizon modes (goal / research / swarm) get
# 4h, interactive turns 2h. ``ECHO_TURN_WALL_TIME_CAP_S`` overrides
# globally; ``0`` disables.
DEFAULT_TURN_WALL_TIME_CAP_S = 2 * 60 * 60
DEFAULT_TURN_WALL_TIME_CAP_LONG_HORIZON_S = 4 * 60 * 60


def turn_wall_time_cap_s(
    *,
    goal_mode: bool = False,
    research_mode: bool = False,
    swarm_mode: bool = False,
) -> float:
    """Resolve the wall-clock hard cap for a turn (audit T-05).

    Env override wins; otherwise long-horizon modes get 4h and everything
    else 2h. ``0`` disables the cap (auto-pause never trips on time).
    """
    raw = os.environ.get("ECHO_TURN_WALL_TIME_CAP_S", "").strip()
    if raw:
        try:
            return max(0.0, float(raw))
        except ValueError:
            _log.warning("ECHO_TURN_WALL_TIME_CAP_S=%r not a number; ignoring", raw)
    if goal_mode or research_mode or swarm_mode:
        return float(DEFAULT_TURN_WALL_TIME_CAP_LONG_HORIZON_S)
    return float(DEFAULT_TURN_WALL_TIME_CAP_S)


PauseReason = Literal[
    "user_request",  # Implementation note.
    "budget_near_limit",  # Implementation note.
    "iteration_near_limit",  # Implementation note.
    "model_spinning",  # Implementation note.
    "client_disconnect",  # Implementation note.
    "approval_required",  # Tool/sandbox approval could not be answered live.
    "external",  # Implementation note.
]


def _is_pause_reason(value: object) -> TypeGuard[PauseReason]:
    return value in get_args(PauseReason)


@dataclass
class ActiveTask:
    task_id: str
    thread_id: str = ""
    agent_id: str = ""
    started_at: float = field(default_factory=time.time)
    current_iteration: int = 0
    max_iterations: int = 0
    tokens_spent: int = 0
    input_tokens_spent: int = 0
    output_tokens_spent: int = 0
    cache_read_tokens: int = 0
    # ``tokens_spent`` is cumulative accounting across every model call.  It
    # must not be presented as the current prompt/window size: a long ReAct
    # task resends part of its prompt on each iteration, so the two values can
    # differ by an order of magnitude.
    current_context_tokens: int = 0
    context_capacity_tokens: int = 0
    cost_usd: float = 0.0
    max_tokens: int = BUDGET_DEFAULT_MAX_TOKENS  # Implementation note.
    max_usd: float = BUDGET_DEFAULT_MAX_USD
    max_wall_time_seconds: float = 0.0  # 0 = no wall-clock limit

    def to_dict(self) -> dict:
        return {
            "task_id": self.task_id,
            "thread_id": self.thread_id,
            "agent_id": self.agent_id,
            "started_at": self.started_at,
            "current_iteration": self.current_iteration,
            "max_iterations": self.max_iterations,
            "tokens_spent": self.tokens_spent,
            "input_tokens_spent": self.input_tokens_spent,
            "output_tokens_spent": self.output_tokens_spent,
            "cache_read_tokens": self.cache_read_tokens,
            "current_context_tokens": self.current_context_tokens,
            "context_capacity_tokens": self.context_capacity_tokens,
            "context_utilization": (
                min(1.0, self.current_context_tokens / self.context_capacity_tokens)
                if self.context_capacity_tokens > 0
                else 0.0
            ),
            "cost_usd": self.cost_usd,
            "max_tokens": self.max_tokens,
            "max_usd": self.max_usd,
            "max_wall_time_seconds": self.max_wall_time_seconds,
        }

    def is_wall_time_exceeded(self) -> bool:
        """Check if task has exceeded its wall-clock time limit."""
        if self.max_wall_time_seconds <= 0:
            return False
        elapsed = time.time() - self.started_at
        return elapsed >= self.max_wall_time_seconds


@dataclass
class PauseRequest:
    task_id: str
    reason: PauseReason = "user_request"
    requested_at: float = field(default_factory=lambda: time.time())
    requested_by: str = ""  # Implementation note.
    note: str = ""  # Implementation note.
    thread_id: str = ""  # Implementation note.
    agent_id: str = ""  # Implementation note.

    def to_dict(self) -> dict:
        return {
            "task_id": self.task_id,
            "reason": self.reason,
            "requested_at": self.requested_at,
            "requested_by": self.requested_by,
            "note": self.note,
            "thread_id": self.thread_id,
            "agent_id": self.agent_id,
        }


def _automatic_boundary(request: PauseRequest) -> bool:
    """Only system budget and iteration pauses supersede one another."""
    return (
        bool(request.thread_id)
        and request.requested_by == "system"
        and request.reason in {"iteration_near_limit", "budget_near_limit", "model_spinning"}
    )


def _default_store_path() -> Path:
    return app_paths().data_dir / "pause_state.json"


_USE_DEFAULT_STORE = object()


def _store_version(path: Path) -> tuple[int, int, int] | None:
    """Our atomic writes replace the inode, including on Windows."""
    try:
        stat = path.stat()
    except FileNotFoundError:
        return None
    return stat.st_ino, stat.st_mtime_ns, stat.st_size


def _stored_time(value: object) -> float:
    # A missing or invalid grant timestamp must not renew it on each boot.
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return 0.0
    try:
        seconds = float(value)
    except OverflowError:
        return 0.0
    return seconds if math.isfinite(seconds) else 0.0


class PauseController:
    # Expire granted iteration/token/usd extensions and pending resume
    # handoffs after this long, so a crashed task can't leak dicts
    # forever. Observed pause cycles are seconds; 7 days is a generous
    # upper bound that still guarantees a boot-time GC window.
    _GRANT_TTL_SECONDS = 7 * 24 * 3600
    _PENDING_RESUME_TTL_SECONDS = 7 * 24 * 3600
    # Pause records older than this are considered abandoned and GC'd.
    # If a user hasn't clicked Continue in 7 days, they're not coming back,
    # and the yellow "waiting" light in the sidebar is pure noise.
    _PAUSE_TTL_SECONDS = 7 * 24 * 3600
    # Active task records older than this are considered stale and GC'd.
    # A task running for 24 hours straight either hung or leaked — either
    # way it should be cleaned from the active dict to prevent memory bloat.
    _ACTIVE_TASK_TTL_SECONDS = 24 * 3600

    def __init__(
        self,
        *,
        store_path: Path | None | object = _USE_DEFAULT_STORE,
        autoload: bool = True,
    ) -> None:
        self._lock = RLock()
        self._pending: dict[str, PauseRequest] = {}
        self._paused: dict[str, PauseRequest] = {}
        self._grants: dict[str, dict[str, int | float]] = {}
        self._grants_ts: dict[str, float] = {}
        self._pending_resumes: dict[str, str] = {}
        self._pending_resumes_ts: dict[str, float] = {}
        self._active: dict[str, ActiveTask] = {}
        self._store_path: Path | None
        if store_path is _USE_DEFAULT_STORE:
            self._store_path = _default_store_path()
        elif store_path is None:
            self._store_path = None
        else:
            assert isinstance(store_path, (str, Path))
            self._store_path = Path(store_path)
        self._version: tuple[int, int, int] | None = None
        if self._store_path is not None:
            if autoload:
                with self._state_guard():
                    pass  # Load and migrate under the same lock as subsequent writes.
            else:
                self._version = _store_version(self._store_path)

    @contextmanager
    def _state_guard(self, *, write: bool = False) -> Iterator[None]:
        """Serialize read-modify-write across workers sharing pause_state.json.

        Atomic replacement alone cannot stop a second worker saving its old
        copy of a consumed grant. Keep active runs local and avoid file reads
        on the hot pause check unless another worker changed the file.
        """
        with self._lock:
            path = self._store_path
            if path is None or (not write and _store_version(path) == self._version):
                yield
                return
            # atomic_write_json acquires a different sidecar for the rename.
            with _cross_process_lock(
                path.with_name(path.name + ".txn"), required=True, timeout_s=2
            ):
                version = _store_version(path)
                if version != self._version:
                    self._pending.clear()
                    self._paused.clear()
                    self._grants.clear()
                    self._grants_ts.clear()
                    self._pending_resumes.clear()
                    self._pending_resumes_ts.clear()
                    if version is not None:
                        self._load(path)
                    self._version = _store_version(path)
                yield

    def _gc_grants_locked(self) -> None:
        cutoff = time.time() - self._GRANT_TTL_SECONDS
        stale = [k for k, ts in self._grants_ts.items() if ts < cutoff]
        for k in stale:
            self._grants.pop(k, None)
            self._grants_ts.pop(k, None)

    def _gc_pending_resumes_locked(self) -> None:
        cutoff = time.time() - self._PENDING_RESUME_TTL_SECONDS
        stale = [k for k, ts in self._pending_resumes_ts.items() if ts < cutoff]
        for k in stale:
            self._pending_resumes.pop(k, None)
            self._pending_resumes_ts.pop(k, None)

    def _live_request_locked(self, task_id: str) -> PauseRequest | None:
        """A direct task lookup must enforce expiry even before any list request."""
        request = self._pending.get(task_id) or self._paused.get(task_id)
        if request is not None and request.requested_at < time.time() - self._PAUSE_TTL_SECONDS:
            return None
        return request

    def _gc_stale_pauses_locked(self) -> int:
        """Remove stale pause/pending records:
        - Records older than _PAUSE_TTL_SECONDS (user abandoned them)
        - Records with empty thread_id (orphans: can never map to a sidebar
          thread, so they cannot produce a yellow light but still bloat
          /api/tasks responses and the persisted state file)
        Returns the number of records removed.
        """
        now = time.time()
        cutoff = now - self._PAUSE_TTL_SECONDS
        removed = 0
        for bucket in (self._pending, self._paused):
            stale_keys = [
                k for k, req in bucket.items() if req.requested_at < cutoff or not req.thread_id
            ]
            for k in stale_keys:
                bucket.pop(k, None)
                removed += 1
        return removed

    def _gc_stale_active_locked(self) -> int:
        """Remove stale active task records:
        - Records older than _ACTIVE_TASK_TTL_SECONDS (hung or leaked)
        Returns the number of records removed.
        """
        now = time.time()
        cutoff = now - self._ACTIVE_TASK_TTL_SECONDS
        stale_keys = [task_id for task_id, task in self._active.items() if task.started_at < cutoff]
        for task_id in stale_keys:
            self._active.pop(task_id, None)
        return len(stale_keys)

    def _deduplicate_system_pauses_locked(self) -> int:
        """Keep one newest automatic pause per thread across both buckets.

        This is a load-time migration as well as a runtime invariant.  Merely
        deduplicating new writes leaves old production files permanently
        ambiguous and makes "Continue" select by accident.
        """

        newest: dict[str, tuple[str, float]] = {}
        for bucket in (self._pending, self._paused):
            for task_id, request in bucket.items():
                if not _automatic_boundary(request):
                    continue
                current = newest.get(request.thread_id)
                if current is None or request.requested_at > current[1]:
                    newest[request.thread_id] = (task_id, request.requested_at)

        removed = 0
        for bucket in (self._pending, self._paused):
            stale = [
                task_id
                for task_id, request in bucket.items()
                if _automatic_boundary(request) and newest[request.thread_id][0] != task_id
            ]
            for task_id in stale:
                bucket.pop(task_id, None)
                removed += 1
        return removed

    def _load(self, path: Path) -> None:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(data, dict):
                return
            for bucket, target in (
                ("pending", self._pending),
                ("paused", self._paused),
            ):
                for rec in data.get(bucket) or []:
                    if not isinstance(rec, dict):
                        continue
                    tid = rec.get("task_id")
                    if not isinstance(tid, str):
                        continue
                    target[tid] = PauseRequest(
                        task_id=tid,
                        reason=rec.get("reason", "user_request"),
                        requested_at=_stored_time(rec.get("requested_at")),
                        requested_by=rec.get("requested_by", ""),
                        note=rec.get("note", ""),
                        thread_id=rec.get("thread_id", ""),
                        agent_id=rec.get("agent_id", ""),
                    )
            # GC stale/orphan records immediately after load so the
            # persisted file stays clean and /api/tasks doesn't serve
            # yellow-light data for threads that finished long ago.
            raw_grants = data.get("grants")
            raw_grants_ts = data.get("grants_ts")
            if isinstance(raw_grants, dict):
                for gid, gval in raw_grants.items():
                    if isinstance(gid, str) and isinstance(gval, dict):
                        try:
                            iterations = int(gval.get("extra_iterations") or 0)
                            tokens = int(gval.get("extra_tokens") or 0)
                            usd = float(gval.get("extra_usd") or 0.0)
                        except (ValueError, TypeError, OverflowError):
                            continue
                        if not math.isfinite(usd):
                            continue
                        self._grants[gid] = {
                            "extra_iterations": iterations,
                            "extra_tokens": tokens,
                            "extra_usd": usd,
                        }
                        ts_val = raw_grants_ts.get(gid) if isinstance(raw_grants_ts, dict) else None
                        self._grants_ts[gid] = _stored_time(ts_val)
            raw_resumes = data.get("pending_resumes")
            raw_resumes_ts = data.get("pending_resumes_ts")
            if isinstance(raw_resumes, dict):
                for rtid, rtask in raw_resumes.items():
                    if isinstance(rtid, str) and isinstance(rtask, str) and rtid and rtask:
                        self._pending_resumes[rtid] = rtask
                        ts_val = (
                            raw_resumes_ts.get(rtid) if isinstance(raw_resumes_ts, dict) else None
                        )
                        self._pending_resumes_ts[rtid] = _stored_time(ts_val)
            self._gc_grants_locked()
            self._gc_pending_resumes_locked()
            removed = self._gc_stale_pauses_locked()
            removed += self._deduplicate_system_pauses_locked()
            if removed:
                _log.info(
                    "pause_control: GC'd %d stale pause record(s) on load",
                    removed,
                )
                self._persist_locked()
        except (TypeError, ValueError) as exc:
            _log.warning(
                "pause_control load failed (%s: %s) — starting empty",
                type(exc).__name__,
                exc,
            )

    def _persist_locked(self, *, required: bool = False) -> None:
        path = self._store_path
        if path is None:
            return
        try:
            self._gc_grants_locked()
            self._gc_pending_resumes_locked()
            payload = {
                "pending": [asdict(r) for r in self._pending.values()],
                "paused": [asdict(r) for r in self._paused.values()],
                "grants": dict(self._grants),
                "grants_ts": dict(self._grants_ts),
                "pending_resumes": dict(self._pending_resumes),
                "pending_resumes_ts": dict(self._pending_resumes_ts),
            }
            # Replace directly. Rotating the old file to .bak before the
            # rename leaves a crash window with no authoritative record.
            atomic_write_json(path, payload, keep_backup=False, mode=0o600)
            self._version = _store_version(path)
        except Exception as exc:  # noqa: BLE001
            if required:
                # Do not return a single-use grant which another worker can
                # still read. Reload the authoritative state on retry.
                self._version = None
                raise
            _log.warning(
                "pause_control persist failed (%s: %s) — in-memory state still correct",
                type(exc).__name__,
                exc,
            )

    def request_pause(
        self,
        task_id: str,
        reason: PauseReason = "user_request",
        requested_by: str = "",
        note: str = "",
        thread_id: str = "",
        agent_id: str = "",
    ) -> PauseRequest:
        req = PauseRequest(
            task_id=task_id,
            reason=reason,
            requested_by=requested_by,
            note=note,
            thread_id=thread_id,
            agent_id=agent_id,
        )
        with self._state_guard(write=True):
            if not thread_id or not agent_id:
                active = self._active.get(task_id)
                if active is not None:
                    if not thread_id and active.thread_id:
                        thread_id = active.thread_id
                        req.thread_id = thread_id
                    if not agent_id and active.agent_id:
                        agent_id = active.agent_id
                        req.agent_id = agent_id
            # Deduplicate: if this exact task_id already has a pause request
            # (pending or paused), update it instead of creating a duplicate.
            # This prevents multiple "Continue" buttons for the same task.
            existing = self._live_request_locked(task_id)
            if existing is not None:
                # Update the existing request with new metadata but keep
                # the original requested_at timestamp so TTL GC works correctly.
                existing.reason = reason
                existing.requested_by = requested_by
                existing.note = note
                if thread_id:
                    existing.thread_id = thread_id
                if agent_id:
                    existing.agent_id = agent_id
                self._persist_locked()
                return existing

            # A thread can have only one live system-generated iteration
            # boundary. Older releases created a new task when the user typed
            # "继续", leaving several equivalent yellow pause records for the
            # same conversation. Collapse only those automatic records here;
            # explicit user pauses remain independent.
            if _automatic_boundary(req):
                for bucket in (self._pending, self._paused):
                    duplicates = [
                        existing_id
                        for existing_id, existing in bucket.items()
                        if existing_id != task_id
                        and existing.thread_id == thread_id
                        and _automatic_boundary(existing)
                    ]
                    for existing_id in duplicates:
                        bucket.pop(existing_id, None)
            self._paused.pop(task_id, None)  # A new request can replace an expired pause.
            self._pending[task_id] = req
            self._persist_locked()
        return req

    def mark_paused(self, task_id: str) -> PauseRequest | None:
        with self._state_guard(write=True):
            req = self._pending.pop(task_id, None)
            if req is None:
                existing = self._paused.get(task_id)
                if existing is not None:
                    return existing
                active = self._active.get(task_id)
                req = PauseRequest(
                    task_id=task_id,
                    reason="external",
                    thread_id=active.thread_id if active is not None else "",
                    agent_id=active.agent_id if active is not None else "",
                )
            self._paused[task_id] = req
            self._persist_locked()
        return req

    def clear(self, task_id: str) -> None:
        with self._state_guard(write=True):
            if self._discard_handoffs_locked({task_id}):
                self._persist_locked()

    def set_grant(
        self,
        task_id: str,
        *,
        extra_iterations: int = 0,
        extra_tokens: int = 0,
        extra_usd: float = 0.0,
    ) -> None:
        with self._state_guard(write=True):
            self._grants[task_id] = {
                "extra_iterations": int(extra_iterations or 0),
                "extra_tokens": int(extra_tokens or 0),
                "extra_usd": float(extra_usd or 0.0),
            }
            self._grants_ts[task_id] = time.time()
            self._gc_grants_locked()
            self._persist_locked()

    def consume_grant(self, task_id: str) -> dict[str, int | float]:
        with self._state_guard(write=True):
            self._gc_grants_locked()
            self._grants_ts.pop(task_id, None)
            grant = self._grants.pop(task_id, None)
            if grant is not None:
                self._persist_locked(required=True)
                return grant
            return {
                "extra_iterations": 0,
                "extra_tokens": 0,
                "extra_usd": 0.0,
            }

    def set_pending_resume(self, thread_id: str, task_id: str) -> None:
        if not thread_id or not task_id:
            return
        with self._state_guard(write=True):
            self._pending_resumes[thread_id] = task_id
            self._pending_resumes_ts[thread_id] = time.time()
            self._gc_pending_resumes_locked()
            self._persist_locked()

    def consume_pending_resume(self, thread_id: str) -> str | None:
        if not thread_id:
            return None
        with self._state_guard(write=True):
            self._gc_pending_resumes_locked()
            self._pending_resumes_ts.pop(thread_id, None)
            task_id = self._pending_resumes.pop(thread_id, None)
            if task_id is not None:
                self._persist_locked(required=True)
            return task_id

    # ─── Journal-based recovery (D3) ──────────────────

    def reconcile_realtime_stops(self, logs_root: Path) -> None:
        """Older clients queued a pause alongside a realtime turn interrupt."""
        from runtime.memory.threads.event_log import EventLog, thread_log_path

        candidates: dict[str, set[str]] = {}
        for request in self.list_pending():
            if (
                request.reason == "user_request"
                and request.task_id.startswith("trn_")
                and request.thread_id
            ):
                candidates.setdefault(request.thread_id, set()).add(request.task_id)
        for thread_id, task_ids in candidates.items():
            try:
                log_path = thread_log_path(logs_root, thread_id)
                if not log_path.is_file():
                    continue
                terminal = {
                    event.turn_id
                    for event in EventLog(log_path).iter_events()
                    if event.event == "turn_completed" and event.turn_id in task_ids
                }
            except (ValueError, OSError):
                continue
            with self._state_guard(write=True):
                stale = [
                    tid
                    for tid in terminal
                    if tid in self._pending
                    and self._pending[tid].reason == "user_request"
                    and tid not in self._active
                ]
                for tid in stale:
                    del self._pending[tid]
                if stale:
                    self._persist_locked()

    def _discard_handoffs_locked(self, terminal: set[str]) -> bool:
        """Remove the pause and any related continuation or budget in one write."""
        changed = False
        for bucket in (self._paused, self._pending, self._grants, self._grants_ts):
            for task_id in terminal.intersection(bucket):
                del bucket[task_id]
                changed = True
        for thread_id, task_id in list(self._pending_resumes.items()):
            if task_id in terminal:
                del self._pending_resumes[thread_id]
                self._pending_resumes_ts.pop(thread_id, None)
                changed = True
        return changed

    def recover_from_journal(self, journal: object) -> int:
        if journal is None:
            return 0
        try:
            evidence = collect_pause_evidence(_recovery_events(journal), event_time=_event_time)
        except (AttributeError, OSError):
            return 0

        recovered = 0
        with self._state_guard(write=True):
            now = time.time()
            discarded = self._discard_handoffs_locked(evidence.terminal.difference(self._active))
            for tid, ckpt in evidence.checkpoints.items():
                if tid in evidence.terminal or tid in self._paused or tid in self._active:
                    continue
                thread_id = str(getattr(ckpt, "conversation_id", "") or "")
                state_ts, paused = evidence.transitions.get(tid, (0.0, None))
                # Rebooting must not reset the TTL. A recent resume can,
                # however, precede a crash before the next checkpoint.
                checkpoint_ts = _event_time(ckpt, now)
                requested_at = max(checkpoint_ts, state_ts)
                if not thread_id or requested_at < now - self._PAUSE_TTL_SECONDS:
                    continue
                pending = self._pending.get(tid)
                if pending is not None:
                    # The worker can exit after writing task_paused and before
                    # mark_paused. Only acknowledge a matching, current receipt.
                    if (
                        paused is not None
                        and pending.thread_id == thread_id
                        and pending.requested_at <= state_ts
                        and pending.reason == getattr(paused, "reason", "")
                    ):
                        self._paused[tid] = self._pending.pop(tid)
                        recovered += 1
                    elif (
                        pending.thread_id == thread_id
                        and pending.requested_by != "journal_recovery"
                        and state_ts < pending.requested_at <= checkpoint_ts
                    ):
                        # A crash one write earlier left only the checkpoint.
                        # Offer the interrupted task, without claiming an ack.
                        pending.requested_by = "journal_recovery"
                        recovered += 1
                    continue
                reason = getattr(paused, "reason", "external")
                bucket = self._paused if paused is not None else self._pending
                bucket[tid] = PauseRequest(
                    task_id=tid,
                    reason=reason if _is_pause_reason(reason) else "external",
                    requested_by="journal_recovery",
                    requested_at=requested_at,
                    note=(
                        "从 journal 反演的历史暂停状态"
                        if paused is not None
                        else f"从 journal 反演 · 最后 checkpoint 在 iter {getattr(ckpt, 'iteration_completed', '?')}"
                    ),
                    thread_id=thread_id,
                    agent_id=str(getattr(ckpt, "agent_id", "") or ""),
                )
                recovered += 1

            # After recovery, sweep any records older than TTL or with
            # no thread_id — these are abandoned and will never resolve.
            gc_removed = self._gc_stale_pauses_locked()
            if recovered > 0 or gc_removed > 0 or discarded:
                self._persist_locked()
            if recovered > 0:
                _log.info(
                    "pause_control: recovered %d task(s) from journal on startup (gc'd %d)",
                    recovered,
                    gc_removed,
                )
        return recovered

    # ─── Active running tasks (B5) ────────────────────

    def register_active(
        self,
        task_id: str,
        *,
        thread_id: str = "",
        agent_id: str = "",
        max_iterations: int = 0,
        max_tokens: int = BUDGET_DEFAULT_MAX_TOKENS,
        max_usd: float = BUDGET_DEFAULT_MAX_USD,
        max_wall_time_seconds: float = 0.0,
        carry_tokens: int = 0,
        carry_input_tokens: int = 0,
        carry_output_tokens: int = 0,
        carry_cache_read_tokens: int = 0,
        carry_cost_usd: float = 0.0,
    ) -> None:
        with self._lock:
            # ``carry_tokens`` / ``carry_cost_usd`` seed the counters with
            # historical spend from a resumed run so a paused+resumed long
            # task keeps an accurate cumulative budget instead of restarting
            # from zero.
            self._active[task_id] = ActiveTask(
                task_id=task_id,
                thread_id=thread_id,
                agent_id=agent_id,
                max_iterations=max_iterations,
                max_tokens=max_tokens,
                max_usd=max_usd,
                max_wall_time_seconds=max_wall_time_seconds,
                tokens_spent=max(0, int(carry_tokens)),
                input_tokens_spent=max(0, int(carry_input_tokens)),
                output_tokens_spent=max(0, int(carry_output_tokens)),
                cache_read_tokens=max(0, int(carry_cache_read_tokens)),
                cost_usd=max(0.0, float(carry_cost_usd)),
            )

    def update_active_iteration(self, task_id: str, iteration: int) -> None:
        with self._lock:
            task = self._active.get(task_id)
            if task is not None:
                task.current_iteration = iteration

    def update_active_iteration_limit(self, task_id: str, max_iterations: int) -> None:
        with self._lock:
            task = self._active.get(task_id)
            if task is not None:
                task.max_iterations = max(0, int(max_iterations))

    def update_active_usage(
        self,
        task_id: str,
        *,
        tokens_delta: int = 0,
        input_tokens_delta: int = 0,
        output_tokens_delta: int = 0,
        cache_read_tokens_delta: int = 0,
        current_context_tokens: int | None = None,
        context_capacity_tokens: int | None = None,
        cost_delta: float = 0.0,
    ) -> ActiveTask | None:
        with self._lock:
            task = self._active.get(task_id)
            if task is None:
                return None
            task.tokens_spent += max(0, int(tokens_delta))
            task.input_tokens_spent += max(0, int(input_tokens_delta))
            task.output_tokens_spent += max(0, int(output_tokens_delta))
            task.cache_read_tokens += max(0, int(cache_read_tokens_delta))
            if current_context_tokens is not None:
                task.current_context_tokens = max(0, int(current_context_tokens))
            if context_capacity_tokens is not None:
                task.context_capacity_tokens = max(0, int(context_capacity_tokens))
            task.cost_usd += max(0.0, float(cost_delta))
            return task

    def extend_active_limits(
        self,
        task_id: str,
        *,
        extra_tokens: int = 0,
        extra_usd: float = 0.0,
    ) -> ActiveTask | None:
        """Apply a consumed resume grant to the already-registered run.

        Resume registration intentionally happens before checkpoint recovery so
        the task is visible while restore I/O runs.  Grants are consumed after
        recovery, therefore they must update the live record explicitly rather
        than only being returned to the caller.
        """

        with self._lock:
            task = self._active.get(task_id)
            if task is None:
                return None
            task.max_tokens += max(0, int(extra_tokens))
            task.max_usd += max(0.0, float(extra_usd))
            return task

    def unregister_active(self, task_id: str) -> None:
        with self._state_guard(write=True):
            self._active.pop(task_id, None)
            # A pending user pause can race with interruption or normal exit.
            # Acknowledged pauses live in _paused and remain resumable.
            request = self._pending.get(task_id)
            if request and request.reason == "user_request":
                del self._pending[task_id]
                self._persist_locked()

    def get_active(self, task_id: str) -> ActiveTask | None:
        with self._lock:
            return self._active.get(task_id)

    def list_active(self) -> list[ActiveTask]:
        with self._lock:
            # Opportunistically GC stale active tasks on read
            self._gc_stale_active_locked()
            return list(self._active.values())

    def is_pause_requested(self, task_id: str | None) -> bool:
        if not task_id:
            return False
        with self._state_guard():
            return self._live_request_locked(task_id) is not None

    def check_active_task_limits(self, task_id: str) -> tuple[bool, str]:
        """Check if an active task has exceeded any resource limit.

        Returns (exceeded, reason) where reason is empty string if not exceeded.
        This is called per-iteration in the ReAct loop guard.

        Checks in order:
        1. Wall-clock time (if max_wall_time_seconds > 0)
        2. Token accounting budget (if tokens_spent >= max_tokens)
        3. Cost budget (if cost_usd >= max_usd)
        4. Iteration count (if current_iteration >= max_iterations)

        The ReAct guard deliberately consumes only the wall-time result. Token
        and cost auto-pause policy lives in ``react_model_stream`` where the
        opt-in flags and current-context telemetry are available.
        """
        with self._lock:
            task = self._active.get(task_id)
            if task is None:
                return False, ""

            # Wall-clock limit
            if task.is_wall_time_exceeded():
                return True, "wall_time_limit"

            # Token budget limit
            if task.max_tokens > 0 and task.tokens_spent >= task.max_tokens:
                return True, "token_budget_exceeded"

            # Cost budget limit
            if task.max_usd > 0 and task.cost_usd >= task.max_usd:
                return True, "cost_budget_exceeded"

            # Iteration limit
            if task.max_iterations > 0 and task.current_iteration >= task.max_iterations:
                return True, "iteration_limit_exceeded"

            return False, ""

    def is_paused(self, task_id: str | None) -> bool:
        if not task_id:
            return False
        with self._state_guard():
            return task_id in self._paused and self._live_request_locked(task_id) is not None

    def get_request(self, task_id: str) -> PauseRequest | None:
        with self._state_guard():
            return self._live_request_locked(task_id)

    def list_pending(self) -> list[PauseRequest]:
        with self._state_guard():
            self._gc_stale_pauses_locked()
            return list(self._pending.values())

    def list_paused(self) -> list[PauseRequest]:
        with self._state_guard():
            self._gc_stale_pauses_locked()
            return list(self._paused.values())

    def list_resumable(self) -> list[PauseRequest]:
        """Return paused tasks plus journal-recovered mid-flight crash tasks."""
        with self._state_guard():
            self._gc_stale_pauses_locked()
            by_task: dict[str, PauseRequest] = dict(self._paused)
            for tid, req in self._pending.items():
                if tid not in by_task and req.requested_by == "journal_recovery":
                    by_task[tid] = req
            return list(by_task.values())

    # ─── ownership helpers (router-side enforcement) ───────────────
    #
    # Endpoints in agents_router (/api/tasks/*) historically had no way
    # to ask "who owns this task?" — so any authenticated user could
    # pause/resume/delete anyone else's task. These helpers expose the
    # task→thread→owner lookup so routers can enforce per-user scoping.
    #
    # The actual owner lookup goes through ThreadStateStore: each task
    # carries a ``thread_id``, and threads have ``metadata["owner_id"]``
    # set at creation time (or None for legacy/dev-mode threads).

    def get_task_thread_id(self, task_id: str) -> str | None:
        """Return the ``thread_id`` for a task, looking through both
        active and paused/pending state. None if task is unknown."""
        with self._state_guard():
            active = self._active.get(task_id)
            if active is not None and active.thread_id:
                return active.thread_id
            req = self._live_request_locked(task_id)
            if req is not None and req.thread_id:
                return req.thread_id
        return None

    def list_thread_ids_for_owner(
        self,
        thread_store: object,
        owner_id: str | None,
    ) -> set[str]:
        """Return the set of thread_ids owned by ``owner_id``.

        ``thread_store`` should be a ThreadStateStore with a ``search``
        method. Legacy/unowned threads are deliberately excluded in
        authenticated callers; an admin migration surface must opt into them
        explicitly rather than treating them as public.
        """
        if owner_id is None or thread_store is None:
            return set()
        if not hasattr(thread_store, "search"):
            return set()
        try:
            threads = thread_store.search(limit=10000)
        except (TypeError, ValueError, AttributeError):
            return set()
        return {
            thread.get("thread_id", "")
            for thread in threads
            if thread.get("thread_id")
            and (
                (thread.get("metadata") or {}).get("owner_actor_id")
                or (thread.get("metadata") or {}).get("owner_id")
            )
            == owner_id
        }


def get_pause_controller() -> PauseController:
    provider = get_provider()
    ctrl = provider.get("pause_controller")
    if ctrl is None:
        ctrl = PauseController()
        provider.register_instance("pause_controller", ctrl)
    return ctrl
