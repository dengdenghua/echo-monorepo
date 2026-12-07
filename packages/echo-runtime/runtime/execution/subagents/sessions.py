"""Durable subagent sessions — dsh ``continuable`` child conversations.

dsh's continuable subagent keeps a durable child transcript keyed by a
``subagentId``; the parent can send the child more work and the child owns
its own turns. This module provides the storage half of that contract:

- one durable session per subagent conversation (JSONL file per session,
  atomic write via tmp+rename),
- ``create`` / ``get`` / ``append_turn`` vocabulary,
- ``transcript_prompt`` renders the prior turns as a bounded markdown
  prefix so the next call can continue without re-reading the transcript
  from scratch (mirrors dsh ``send_message`` semantics at the prompt level).

The store is best-effort by design: when no base directory can be resolved
the singleton falls back to in-memory so callers never crash because
persistence is unavailable.
"""

from __future__ import annotations

import contextlib
import json
import logging
import os
import re
import tempfile
import threading
from collections import OrderedDict
from collections.abc import Callable
from pathlib import Path
from typing import Any, Literal
from uuid import uuid4

from runtime.execution.subagents._sessions_formatting import (
    MAX_REPORTS_PROMPT_CHARS as MAX_REPORTS_PROMPT_CHARS,
)
from runtime.execution.subagents._sessions_formatting import (
    MAX_TRANSCRIPT_CHARS as MAX_TRANSCRIPT_CHARS,
)
from runtime.execution.subagents._sessions_formatting import (
    MAX_TRANSCRIPT_PROJECTION_BYTES as MAX_TRANSCRIPT_PROJECTION_BYTES,
)
from runtime.execution.subagents._sessions_formatting import (
    MAX_TRANSCRIPT_TURNS as MAX_TRANSCRIPT_TURNS,
)
from runtime.execution.subagents._sessions_formatting import (
    TRANSCRIPT_PROJECTION_ENABLED as TRANSCRIPT_PROJECTION_ENABLED,
)
from runtime.execution.subagents._sessions_formatting import (
    _checkpoint_is_valid,
    _SubagentSessionPromptMixin,
    _summarize_turn_prefix,
    _surface_events_from_turns,
    _truncate,
    _turn_prefix_digest,
)
from runtime.execution.subagents._sessions_formatting import (
    _current_journal as _current_journal,
)
from runtime.execution.subagents._sessions_formatting import (
    _head_tail_truncate as _head_tail_truncate,
)
from runtime.execution.subagents._sessions_formatting import (
    _journal_has_session_rows as _journal_has_session_rows,
)
from runtime.execution.subagents._sessions_formatting import (
    _surface_events_for_continuation as _surface_events_for_continuation,
)
from runtime.execution.subagents._sessions_formatting import (
    _surface_events_prefer_journal as _surface_events_prefer_journal,
)
from runtime.execution.subagents._sessions_models import (
    SubagentReport,
    SubagentSession,
    SubagentSessionCheckpoint,
    SubagentSessionTurn,
    _copy_session,
    _utc_now_iso,
    summarize_sessions,
)
from runtime.execution.subagents._sessions_models import (
    _normalize_report_delivery as _normalize_report_delivery,
)

logger = logging.getLogger(__name__)


def _env_int(name: str, default: int, *, minimum: int, maximum: int) -> int:
    try:
        value = int(os.environ.get(name, str(default)))
    except (TypeError, ValueError):
        return default
    return max(minimum, min(maximum, value))


DEFAULT_SESSION_COMPACTION_TRIGGER_TURNS = _env_int(
    "ECHO_SUBAGENT_COMPACTION_TRIGGER_TURNS", 12, minimum=4, maximum=10_000
)
DEFAULT_SESSION_COMPACTION_KEEP_RECENT = _env_int(
    "ECHO_SUBAGENT_COMPACTION_KEEP_RECENT", 4, minimum=1, maximum=1_000
)
DEFAULT_SESSION_CHECKPOINT_CHARS = _env_int(
    "ECHO_SUBAGENT_CHECKPOINT_CHARS", 1600, minimum=400, maximum=32_000
)
# Max chars of a queued report injected into the running parent turn's next
# step (dsh ``inject``). Matches the per-report prompt bound so a chatty
# child cannot flood the live model context.
QUEUED_REPORT_INJECT_MAX_CHARS = 1500

# dsh ``tool-jobs`` bounded consecutive-wake budget: how many wakeup reports
# may open a parent turn in a row before the lane goes quiet. Mirrors dsh
# ``maxConsecutiveWakes`` (default 3): a completion on an idle owner wakes it
# only while the budget is unspent; once exhausted, further reports are
# queued as ``quiet`` until the parent claims a human turn and refills the
# budget. Without it a chatty child could spin an unbounded chain of parent
# turns between human inputs.
DEFAULT_MAX_CONSECUTIVE_WAKES = 3
# Bound on the live-session cache (dsh ``spentWakes`` WeakMap analog):
# sessions evicted here drop their spent-wake entry, so a later cold load is
# a session replacement that starts with a full budget. Discovery methods
# (thread reports, mention candidates) still reach the durable copies.
DEFAULT_MAX_CACHED_SESSIONS = 1024


def _default_base_dir() -> Path | None:
    try:
        from runtime.platform.process.paths import app_paths

        return app_paths().data_dir / "subagent_sessions"
    except Exception:  # noqa: BLE001 - persistence is best-effort
        return None


class SubagentSessionStore(_SubagentSessionPromptMixin):
    """File-backed store of durable subagent sessions.

    ``base_dir=None`` resolves the runtime data dir; when even that fails
    the store degrades to in-memory so callers stay functional.
    """

    def __init__(
        self,
        base_dir: str | Path | None = None,
        *,
        on_report: Callable[[str, SubagentReport], None] | None = None,
        max_consecutive_wakes: int | None = None,
        max_cached_sessions: int | None = None,
        compaction_trigger_turns: int = DEFAULT_SESSION_COMPACTION_TRIGGER_TURNS,
        compaction_keep_recent: int = DEFAULT_SESSION_COMPACTION_KEEP_RECENT,
        max_checkpoint_chars: int = DEFAULT_SESSION_CHECKPOINT_CHARS,
    ) -> None:
        self._base_dir: Path | None = None
        if base_dir is not None:
            self._base_dir = Path(base_dir)
        else:
            self._base_dir = _default_base_dir()
        self._compaction_trigger_turns = max(2, int(compaction_trigger_turns))
        self._compaction_keep_recent = max(
            1,
            min(int(compaction_keep_recent), self._compaction_trigger_turns - 1),
        )
        self._max_checkpoint_chars = max(400, int(max_checkpoint_chars))
        # Live-session cache (LRU): the weak-reference set for the wake
        # budget, mirroring dsh ``spentWakes`` keyed by the exact Agent.
        self._memory: OrderedDict[str, SubagentSession] = OrderedDict()
        self._lock = threading.RLock()
        # Wake/injection callbacks are live routing metadata, independent of
        # the durable session cache.  Keeping them on the session-store lock
        # let a cold ``pending_thread_reports`` disk scan stall turn startup
        # before ``turn/started`` was even visible.  A dedicated lock keeps
        # active-turn registration O(1) while preserving thread-safe handler
        # replacement and lookup.
        self._handlers_lock = threading.Lock()
        # Ephemeral scheduler state must never share the durable-session lock.
        # A cold ``pending_thread_reports`` scan may hold ``_lock`` while it
        # parses every session file; ReAct turn entry/exit still needs to mark
        # its owner busy/idle immediately so cancellation and terminal events
        # are not delayed behind that scan.  When both locks are needed the
        # only permitted order is ``_lock`` -> ``_live_lock``.  Live-only
        # methods never acquire ``_lock``.
        self._live_lock = threading.Lock()
        # Optional wakeup hook (dsh ``reportDelivery: 'wakeup'``): called with
        # (session_id, report) after a report lands so a parent scheduler can
        # plan a turn. Best-effort — a failing hook never breaks the report.
        self._on_report = on_report
        # Bounded consecutive-wake budget (dsh ``tool-jobs.maxConsecutiveWakes``).
        # A wakeup report only opens a parent turn while this budget is unspent;
        # exhausted wakes drop the report to ``quiet`` until a human turn refills
        # it. A fraction never names a turn; ``Infinity`` would be unbounded.
        budget = (
            DEFAULT_MAX_CONSECUTIVE_WAKES
            if max_consecutive_wakes is None
            else max_consecutive_wakes
        )
        if not isinstance(budget, int) or isinstance(budget, bool) or budget < 0:
            raise ValueError(
                f"SubagentSessionStore: max_consecutive_wakes ({budget!r}) "
                "must be a non-negative integer"
            )
        self._max_consecutive_wakes = budget
        cache_bound = (
            DEFAULT_MAX_CACHED_SESSIONS if max_cached_sessions is None else max_cached_sessions
        )
        if not isinstance(cache_bound, int) or isinstance(cache_bound, bool) or cache_bound <= 0:
            raise ValueError(
                f"SubagentSessionStore: max_cached_sessions ({cache_bound!r}) "
                "must be a positive integer"
            )
        self._max_cached_sessions = cache_bound
        # Per-session spent wakes since the parent last claimed a human turn.
        # Entries live exactly as long as their session is cached (dsh
        # ``spentWakes`` WeakMap): eviction drops the entry, so a replacement
        # session starts with a full budget.
        self._spent_wakes: dict[str, int] = {}
        # Parent owners currently mid-turn (dsh ``agent.status === 'running'``).
        # Live state only — a store restart always starts owners idle, matching
        # dsh's restart-into-idle lifecycle.
        self._owner_busy: set[str] = set()
        # Threads whose parent turn is running (dsh ``agent.status`` keyed by
        # the parent thread instead of one exact session). Also live-only; the
        # react-loop driver marks its thread busy for the turn's duration so a
        # report landing mid-turn queues for every session that thread owns,
        # including ones created during the turn.
        # Nest-aware busy ownership. Parent + parallel children can execute
        # ReAct loops on the same public thread; a boolean set lets the first
        # child to finish clear the parent's busy state and a sibling report
        # then opens a spurious auto-wake turn. Counts keep the thread busy
        # until every nested owner exits.
        self._busy_threads: dict[str, int] = {}
        # Per-thread wakeup hook registry (dsh ``reportDelivery: 'wakeup'``
        # production half): a host that holds a thread's active connection /
        # emitter registers here; ``append_report`` dispatches a wakeup report
        # to the registered handler so the parent can plan a new turn. Falls
        # back to the single constructor ``on_report`` when no per-thread
        # handler is registered. Live state only; best-effort on failure.
        self._thread_wake_handlers: dict[str, Callable[[str, SubagentReport], None]] = {}
        # Per-thread live-injection hooks registered by the realtime gateway
        # while a turn for the thread is active. ``queued`` reports are steered
        # into the running turn via the registered hook instead of importing
        # the gateway from the execution layer (import-direction ratchet).
        self._thread_injectors: dict[str, Callable[[str], bool]] = {}

    def _path_for(self, session_id: str) -> Path | None:
        if self._base_dir is None:
            return None
        if not _VALID_SESSION_ID_RE.fullmatch(session_id):
            return None
        return self._base_dir / f"{session_id}.json"

    def _touch_locked(self, session_id: str) -> None:
        """Mark one cached session most-recently-used (LRU refresh)."""
        with contextlib.suppress(KeyError):
            self._memory.move_to_end(session_id)

    def _store_locked(self, session: SubagentSession) -> None:
        """Cache a session as recently used, evicting the coldest entry.

        The cache is the live-reference set for the wake budget (dsh
        ``spentWakes`` WeakMap analog): evicting a session also drops its
        spent-wake entry, so a later cold load is a session replacement
        that starts with a full budget (dsh ``spentWakes.get(owner) ?? 0``).
        Owner busy state is turn-scoped and outlives the cache
        (mark_owner_idle clears it).
        """
        self._memory[session.session_id] = session
        self._memory.move_to_end(session.session_id)
        while len(self._memory) > self._max_cached_sessions:
            oldest_id, _ = self._memory.popitem(last=False)
            # ``_store_locked`` is always called under the durable lock, so
            # this follows the class-wide durable -> live lock order.
            with self._live_lock:
                self._spent_wakes.pop(oldest_id, None)

    def _disk_sessions_locked(self) -> list[SubagentSession]:
        """Durable sessions on disk that are not currently cached.

        The bounded cache evicts cold sessions, so discovery must still
        reach the durable copies: thread report surfacing and mention
        candidates read these back without warming the cache. Best-effort
        — unreadable files are skipped. Sorted by filename for
        determinism.
        """
        if self._base_dir is None or not self._base_dir.is_dir():
            return []
        loaded: list[SubagentSession] = []
        try:
            for path in sorted(self._base_dir.iterdir()):
                if path.suffix != ".json" or path.name.startswith("."):
                    continue
                session_id = path.stem
                if not _VALID_SESSION_ID_RE.fullmatch(session_id):
                    continue
                if session_id in self._memory:
                    continue
                try:
                    data = json.loads(path.read_text(encoding="utf-8"))
                    session = SubagentSession.from_dict(data) if isinstance(data, dict) else None
                except (OSError, ValueError, TypeError):
                    continue
                if session is not None and session.session_id == session_id:
                    loaded.append(session)
        except OSError:  # noqa: BLE001 — session discovery is best-effort
            pass
        return loaded

    def _reference_records_locked(
        self,
        *,
        scope_thread_id: str | None = None,
        owner_actor_id: str | None = None,
        tenant_id: str | None = None,
    ) -> list[Any]:
        """Candidate records from cached + durable sessions (dsh listCandidates).

        When ``scope_thread_id`` is provided, only sessions owned by that
        thread are surfaced. Sub-agent sessions are private to the parent
        thread that spawned them (``thread_id`` is set at ``create``); without
        this filter any authenticated actor could enumerate and read another
        thread's session transcripts (cross-tenant IDOR).
        """
        from runtime.execution.tool_engine.session_reference import (
            SessionReferenceRecord,
        )

        records: list[SessionReferenceRecord] = []
        seen: set[str] = set()
        for session in list(self._memory.values()) + self._disk_sessions_locked():
            if session.session_id in seen:
                continue
            if scope_thread_id is not None and session.thread_id != scope_thread_id:
                continue
            if owner_actor_id is not None and session.owner_actor_id != owner_actor_id:
                continue
            if tenant_id is not None and session.tenant_id != tenant_id:
                continue
            seen.add(session.session_id)
            records.append(
                SessionReferenceRecord(
                    session_id=session.session_id,
                    label=session.agent_id or session.session_id,
                    created_at=int(session.created_at[:10].replace("-", ""))
                    if len(session.created_at) >= 10
                    else None,
                )
            )
        return records

    def create(
        self,
        *,
        agent_id: str,
        thread_id: str = "",
        owner_actor_id: str = "",
        tenant_id: str = "",
    ) -> SubagentSession:
        now = _utc_now_iso()
        session = SubagentSession(
            session_id=uuid4().hex,
            agent_id=agent_id,
            thread_id=thread_id,
            created_at=now,
            updated_at=now,
            owner_actor_id=owner_actor_id,
            tenant_id=tenant_id,
        )
        with self._lock:
            self._store_locked(session)
            with self._live_lock:
                self._spent_wakes.pop(session.session_id, None)
                self._owner_busy.discard(session.session_id)
            self._write_locked(session)
        return session

    def get(
        self,
        session_id: str,
        *,
        scope_thread_id: str | None = None,
        owner_actor_id: str | None = None,
        tenant_id: str | None = None,
    ) -> SubagentSession | None:
        """Load a session, optionally scoped to a parent thread.

        With ``scope_thread_id`` set, a session whose ``thread_id`` differs is
        treated as unknown (fail-closed) — a caller must not read another
        thread's session transcript. Mirrors the owner-binding already used
        for control sessions and terminals.
        """
        with self._lock:
            cached = self._memory.get(session_id)
            if cached is not None:
                self._touch_locked(session_id)
                if scope_thread_id is not None and cached.thread_id != scope_thread_id:
                    return None
                if owner_actor_id is not None and cached.owner_actor_id != owner_actor_id:
                    return None
                if tenant_id is not None and cached.tenant_id != tenant_id:
                    return None
                return _copy_session(cached)
            path = self._path_for(session_id)
            if path is None or not path.exists():
                return None
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                session = SubagentSession.from_dict(data) if isinstance(data, dict) else None
            except (OSError, ValueError, TypeError):
                logger.warning("subagent session %s unreadable", session_id, exc_info=True)
                return None
            if session is None or not session.session_id:
                return None
            if scope_thread_id is not None and session.thread_id != scope_thread_id:
                return None
            if owner_actor_id is not None and session.owner_actor_id != owner_actor_id:
                return None
            if tenant_id is not None and session.tenant_id != tenant_id:
                return None
            self._store_locked(session)
            return _copy_session(session)

    def surface_events(
        self, session_id: str, *, scope_thread_id: str | None = None
    ) -> list[dict[str, Any]]:
        """The dsh surface-event shape for one session (session-reference input).

        Mirrors dsh ``sessionQuery.readSurface`` for a subagent session: the
        user/assistant turns are surfaced as ``user/message`` +
        ``assistant/message`` events so ``session_reference.prepare`` can
        project them. An unknown session returns an empty surface; with
        ``scope_thread_id`` a cross-thread session is treated as unknown.
        """
        session = self.get(session_id, scope_thread_id=scope_thread_id)
        if session is None:
            return []
        return _surface_events_from_turns(session)

    def list_reference_candidates(
        self,
        *,
        target_id: str,
        query: str = "",
        limit: int = 50,
        owner_actor_id: str | None = None,
        tenant_id: str | None = None,
    ) -> list[dict[str, Any]]:
        """List subagent sessions as reference candidates (dsh listCandidates).

        Returns candidate dicts (``session_id`` / ``label`` / ``created_at``)
        for sessions other than ``target_id``, ranked by the resolver's
        working-directory affinity and filtered by an optional
        case-insensitive id / label substring.

        Candidates are scoped to the calling thread (``target_id``): a session
        spawned by another thread must not be discoverable — the autocomplete
        only ever proposes siblings of the current conversation.
        """
        from runtime.execution.tool_engine.session_reference import (
            SessionReferenceResolver,
        )

        with self._lock:
            records = self._reference_records_locked(
                scope_thread_id=target_id,
                owner_actor_id=owner_actor_id,
                tenant_id=tenant_id,
            )
        resolver = SessionReferenceResolver()
        return [
            {
                "sessionId": candidate.session_id,
                "label": candidate.label,
                "createdAt": candidate.created_at,
            }
            for candidate in resolver.list_candidates(
                target_id=target_id,
                sessions=records,
                query=query,
                limit=limit,
            )
        ]

    def list_sessions(
        self,
        *,
        scope_thread_id: str | None = None,
        owner_actor_id: str | None = None,
        tenant_id: str | None = None,
        query: str = "",
        limit: int = 50,
    ) -> list[dict[str, Any]]:
        """List cached + durable subagent sessions with summary previews."""
        with self._lock:
            candidates = list(self._memory.values()) + self._disk_sessions_locked()
            return summarize_sessions(
                candidates,
                scope_thread_id=scope_thread_id,
                owner_actor_id=owner_actor_id,
                tenant_id=tenant_id,
                query=query,
                limit=limit,
            )

    def delete(
        self,
        session_id: str,
        *,
        scope_thread_id: str | None = None,
        owner_actor_id: str | None = None,
        tenant_id: str | None = None,
    ) -> bool:
        """Delete one subagent session after verifying ownership/scope."""
        existing = self.get(
            session_id,
            scope_thread_id=scope_thread_id,
            owner_actor_id=owner_actor_id,
            tenant_id=tenant_id,
        )
        if existing is None:
            return False
        removed = False
        with self._lock:
            if session_id in self._memory:
                self._memory.pop(session_id, None)
                removed = True
            path = self._path_for(session_id)
            if path is not None and path.exists():
                path.unlink(missing_ok=True)
                removed = True
        if removed:
            with self._live_lock:
                self._spent_wakes.pop(session_id, None)
                self._owner_busy.discard(session_id)
        return removed

    def append_turn(
        self,
        session_id: str,
        *,
        prompt: str,
        output: str,
        success: bool,
        rounds: int = 0,
        error: str = "",
    ) -> SubagentSession | None:
        with self._lock:
            session = self.get(session_id)
            if session is None:
                return None
            session.turns.append(
                SubagentSessionTurn(
                    prompt=prompt,
                    output=output,
                    success=success,
                    rounds=rounds,
                    error=error,
                )
            )
            self._maybe_refresh_checkpoint_locked(session)
            session.updated_at = _utc_now_iso()
            self._store_locked(session)
            self._write_locked(session)
            return _copy_session(session)

    def _maybe_refresh_checkpoint_locked(self, session: SubagentSession) -> None:
        """Create or refresh a verifiable summary of the immutable old prefix."""

        checkpoint = session.checkpoint
        if checkpoint is not None and not _checkpoint_is_valid(session, checkpoint):
            checkpoint = None
            session.checkpoint = None
        if len(session.turns) < self._compaction_trigger_turns:
            return
        if (
            checkpoint is not None
            and len(session.turns) - checkpoint.through_turn < self._compaction_trigger_turns
        ):
            return
        through_turn = len(session.turns) - self._compaction_keep_recent
        if through_turn <= 0:
            return
        prefix = session.turns[:through_turn]
        session.checkpoint = SubagentSessionCheckpoint(
            summary=_summarize_turn_prefix(prefix, self._max_checkpoint_chars),
            through_turn=through_turn,
            source_digest=_turn_prefix_digest(prefix),
        )

    def compaction_stats(self, session: SubagentSession) -> dict[str, Any]:
        """Content-free observability for one session's checkpoint lifecycle."""

        checkpoint = session.checkpoint
        valid = checkpoint is not None and _checkpoint_is_valid(session, checkpoint)
        return {
            "schema": "echo.subagent_session_compaction.v1",
            "raw_turns_retained": len(session.turns),
            "checkpoint_valid": valid,
            "checkpoint_through_turn": checkpoint.through_turn if valid and checkpoint else 0,
            "recent_turns": len(session.turns) - checkpoint.through_turn
            if valid and checkpoint
            else len(session.turns),
            "strategy": checkpoint.strategy if valid and checkpoint else None,
        }

    def _write_locked(self, session: SubagentSession) -> None:
        path = self._path_for(session.session_id)
        if path is None:
            return
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            payload = json.dumps(session.to_dict(), ensure_ascii=False, indent=2)
            fd, tmp_name = tempfile.mkstemp(
                prefix=f".{session.session_id}.",
                suffix=".tmp",
                dir=str(path.parent),
            )
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as handle:
                    handle.write(payload)
                os.replace(tmp_name, path)
            except BaseException:
                with contextlib.suppress(OSError):
                    os.unlink(tmp_name)
                raise
        except OSError:
            logger.warning("subagent session %s write failed", session.session_id, exc_info=True)

    def register_thread_wake_handler(
        self,
        thread_id: str,
        handler: Callable[[str, SubagentReport], None],
    ) -> None:
        """Register the parent turn's wakeup hook for one thread.

        The host (realtime gateway / controller) that owns a thread's active
        connection registers here so a ``wakeup`` child report can reach it.
        Replaces any prior handler for the thread; ``None`` is not accepted
        (use :meth:`unregister_thread_wake_handler`). Idempotent and
        thread-safe.
        """
        with self._handlers_lock:
            self._thread_wake_handlers[thread_id] = handler

    def register_thread_injector(
        self,
        thread_id: str,
        injector: Callable[[str], bool],
    ) -> None:
        """Register the parent turn's live-injection hook for one thread.

        The realtime gateway registers this while a turn for the thread is
        active so a ``queued`` report can be steered into the running turn at
        the next step boundary. Inverting the dependency this way keeps the
        execution layer free of sensing imports (import-direction ratchet).
        """
        with self._handlers_lock:
            self._thread_injectors[thread_id] = injector

    def unregister_thread_injector(self, thread_id: str) -> None:
        """Drop the thread's live-injection hook (no-op when not registered)."""
        with self._handlers_lock:
            self._thread_injectors.pop(thread_id, None)

    def registered_thread_injector(self, thread_id: str) -> Callable[[str], bool] | None:
        with self._handlers_lock:
            return self._thread_injectors.get(thread_id)

    def unregister_thread_wake_handler(self, thread_id: str) -> None:
        """Drop the thread's wakeup hook (no-op when not registered)."""
        with self._handlers_lock:
            self._thread_wake_handlers.pop(thread_id, None)

    def registered_thread_wake_handler(
        self, thread_id: str
    ) -> Callable[[str, SubagentReport], None] | None:
        """Return the thread's registered wakeup hook, or ``None``."""
        with self._handlers_lock:
            return self._thread_wake_handlers.get(thread_id)

    def append_report(
        self,
        session_id: str,
        *,
        content: str,
        delivery: Literal["wakeup", "quiet"] = "wakeup",
    ) -> SubagentSession | None:
        """Persist one child→parent report (dsh ``tool-subagent-report``).

        ``delivery`` mirrors dsh ``reportDelivery``: ``wakeup`` (default)
        schedules a parent turn via the optional ``on_report`` hook, ``quiet``
        only adds context the parent sees on its next wake. A ``wakeup`` report
        opens a parent turn only when the owner is idle AND the consecutive-wake
        budget is unspent (dsh ``maxConsecutiveWakes``): a busy owner is
        injected as ``queued`` without spending budget (dsh ``inject`` — the
        running turn claims it at its next boundary), and an exhausted budget
        degrades to ``quiet`` so a chatty child cannot spin an unbounded chain
        of parent turns. An empty content is rejected (dsh requires a
        self-contained result).
        """
        if not isinstance(content, str) or not content.strip():
            raise ValueError("subagent report content must be non-empty")
        with self._lock:
            session = self.get(session_id)
            if session is None:
                return None
            effective_delivery: Literal["wakeup", "quiet", "queued"] = (
                "wakeup" if delivery != "quiet" else "quiet"
            )
            if effective_delivery == "wakeup":
                with self._live_lock:
                    owner_busy = session_id in self._owner_busy or bool(
                        session.thread_id and self._busy_threads.get(session.thread_id, 0) > 0
                    )
                    if owner_busy:
                        # dsh ``inject``: a busy owner must not be woken mid-turn;
                        # the report waits in the running turn's queue and neither
                        # fires the hook nor spends the wake budget.
                        effective_delivery = "queued"
                    elif self._spent_wakes.get(session_id, 0) >= self._max_consecutive_wakes:
                        effective_delivery = "quiet"
                    else:
                        # The budget is spent the moment we decide to wake — a
                        # concurrent or repeated report must not re-wake the parent.
                        # Mirrors dsh ``spentWakes.set(owner, spent + 1)``.
                        self._spent_wakes[session_id] = self._spent_wakes.get(session_id, 0) + 1
            report = SubagentReport(
                content=content.strip(),
                delivery=effective_delivery,
            )
            session.reports.append(report)
            session.updated_at = _utc_now_iso()
            self._store_locked(session)
            self._write_locked(session)
            delivered = _copy_session(session)
        # A wake fires only when the report actually woke the parent (budget
        # allowed) — a budget-exhausted downgrade stays quiet. A per-thread
        # handler registered by the host (dsh production wiring) takes
        # precedence; the single constructor ``on_report`` is the fallback.
        wake_handler = None
        if effective_delivery == "wakeup":
            wake_handler = self.registered_thread_wake_handler(session.thread_id)
            if wake_handler is None:
                wake_handler = self._on_report
        if wake_handler is not None:
            try:
                wake_handler(session_id, report)
            except Exception:  # noqa: BLE001 — notification is best-effort
                logger.warning("subagent report wakeup hook failed", exc_info=True)
        elif effective_delivery == "queued":
            # dsh ``inject`` live half: while the parent turn runs, push the
            # report into its steering queue so the next step sees it. The
            # durable copy is already persisted above — this is best-effort
            # and never blocks or fails the report.
            inject_report_into_thread(session.thread_id, report.content)
        return delivered

    def mark_owner_busy(self, session_id: str) -> None:
        """Mark the parent owner mid-turn (dsh ``agent.status === 'running'``).

        While busy, a ``wakeup`` report is injected as ``queued`` instead of
        waking a second turn over an in-flight one. Live state only: a store
        restart starts every owner idle. Unknown sessions are a no-op.
        """
        if not _VALID_SESSION_ID_RE.fullmatch(session_id):
            return
        with self._live_lock:
            self._owner_busy.add(session_id)

    def mark_owner_idle(self, session_id: str) -> None:
        """Mark the parent owner idle again (dsh ``agent.status === 'idle'``).

        The next ``wakeup`` report may open a parent turn again. Queued reports
        are not retroactively woken (dsh ``inject`` parks them until the next
        wake or in-turn read), they are consumed via ``pending_reports`` /
        ``reports_prompt``. No-op for unknown sessions.
        """
        with self._live_lock:
            self._owner_busy.discard(session_id)

    def mark_thread_busy(self, thread_id: str) -> None:
        """Mark every session of a parent thread mid-turn (thread-scoped busy).

        The react-loop driver calls this when a parent turn starts so reports
        landing during the turn queue (``delivery='queued'``) for all sessions
        the thread owns — including ones created later in the same turn.
        Live state only; an empty thread id is a no-op.
        """
        if not thread_id:
            return
        with self._live_lock:
            self._busy_threads[thread_id] = self._busy_threads.get(thread_id, 0) + 1

    def mark_thread_idle(self, thread_id: str) -> None:
        """Clear a parent thread's busy state (thread-scoped idle).

        Called when the parent turn ends (normal, error, or early close) so
        the next ``wakeup`` report may open a parent turn again. Queued
        reports are not retroactively woken — they are consumed via
        ``pending_reports`` / ``reports_prompt``. Empty id is a no-op.
        """
        if not thread_id:
            return
        with self._live_lock:
            remaining = self._busy_threads.get(thread_id, 0) - 1
            if remaining > 0:
                self._busy_threads[thread_id] = remaining
            else:
                self._busy_threads.pop(thread_id, None)

    def refill_thread_wake_budget(self, thread_id: str) -> None:
        """Refill wake budgets for every session a parent thread owns.

        dsh refills ``spentWakes`` when the owner claims a human turn; the
        realtime gateway calls this at turn start so a parent that just took
        real input may be woken a fresh budget's worth of times. Only sessions
        with a live budget are touched; empty id is a no-op.
        """
        if not thread_id:
            return
        # Snapshot durable/cache membership first, release that lock, then
        # mutate live state.  Never acquire the durable lock while live is held.
        with self._lock:
            session_ids = [
                session.session_id
                for session in self._memory.values()
                if session.thread_id == thread_id
            ]
        with self._live_lock:
            for session_id in session_ids:
                self._spent_wakes.pop(session_id, None)

    def refill_wake_budget(self, session_id: str) -> None:
        """Refill the consecutive-wake budget when the parent claims a human turn.

        dsh refills ``spentWakes`` on ``agent/inbox/claimed`` for a human
        ``user`` message: a parent that just took real input may be woken again
        a fresh budget's worth of times. No-op for unknown sessions.
        """
        if not _VALID_SESSION_ID_RE.fullmatch(session_id):
            return
        with self._live_lock:
            self._spent_wakes.pop(session_id, None)

    def pending_reports(
        self,
        session_id: str,
    ) -> list[tuple[int, SubagentReport]]:
        """Undelivered reports as ``(index, report)`` pairs (oldest first)."""
        session = self.get(session_id)
        if session is None:
            return []
        start = max(0, session.reports_delivered_up_to)
        return [(index, report) for index, report in enumerate(session.reports) if index >= start]

    def pending_thread_reports(
        self,
        thread_id: str,
    ) -> list[tuple[str, int, SubagentReport]]:
        """Undelivered reports for every session a thread owns.

        Returns ``(session_id, index, report)`` triples, oldest first per
        session; sessions are ordered by creation time (``created_at``,
        ``session_id`` tiebreak) so the view is deterministic across cache
        recency and process restarts. The realtime gateway surfaces these
        at turn start so a parent's next wake claims every parked report
        (dsh ``inject`` consumed at the next pre-step), not only the ones
        for the exact session it continues.
        """
        if not thread_id:
            return []
        with self._lock:
            sessions = [
                session for session in self._memory.values() if session.thread_id == thread_id
            ]
            sessions.extend(
                session
                for session in self._disk_sessions_locked()
                if session.thread_id == thread_id
            )
            sessions.sort(key=lambda session: (session.created_at, session.session_id))
        pending: list[tuple[str, int, SubagentReport]] = []
        for session in sessions:
            start = max(0, session.reports_delivered_up_to)
            for index, report in enumerate(session.reports):
                if index >= start:
                    pending.append((session.session_id, index, report))
        return pending

    def mark_reports_delivered(
        self,
        session_id: str,
        *,
        up_to_index: int | None = None,
    ) -> SubagentSession | None:
        """Ack reports through ``up_to_index`` (default: the latest one)."""
        with self._lock:
            session = self.get(session_id)
            if session is None:
                return None
            if up_to_index is None:
                up_to_index = max(0, len(session.reports) - 1)
            session.reports_delivered_up_to = max(
                session.reports_delivered_up_to,
                up_to_index + 1,
            )
            session.updated_at = _utc_now_iso()
            self._store_locked(session)
            self._write_locked(session)
            return _copy_session(session)


_VALID_SESSION_ID_RE = re.compile(r"^[0-9a-f]{32}$")


def inject_report_into_thread(thread_id: str, content: str) -> bool:
    """Best-effort dsh ``inject``: queue a report into the running turn.

    The realtime gateway registers a per-thread injector while a turn for the
    thread is active; when the parent is mid-turn the text lands in its
    steering queue and the react loop drains it at the nearest step boundary.
    No registered injector (no active turn / subagent sessions disabled) or
    any failure degrades to a no-op — the durable report stays in
    ``pending_reports`` for the next wake or continuation.

    Returns True when the report was queued into an accepting running turn.
    """
    if not thread_id or not content:
        return False
    try:
        store = get_subagent_session_store()
        if store is None:
            return False
        injector = store.registered_thread_injector(thread_id)
        if injector is None:
            return False
        text = _truncate(content, QUEUED_REPORT_INJECT_MAX_CHARS)
        return bool(injector(f"[子代理报告] {text}"))
    except Exception:  # noqa: BLE001 — injection is best-effort
        logger.debug("queued report injection failed", exc_info=True)
        return False


_STORE: SubagentSessionStore | None = None
_STORE_LOCK = threading.Lock()


def set_subagent_session_store(store: SubagentSessionStore | None) -> None:
    global _STORE
    with _STORE_LOCK:
        _STORE = store


def get_subagent_session_store() -> SubagentSessionStore | None:
    global _STORE
    with _STORE_LOCK:
        if _STORE is not None:
            return _STORE
        _STORE = SubagentSessionStore()
        return _STORE


__all__ = [
    "DEFAULT_MAX_CONSECUTIVE_WAKES",
    "DEFAULT_SESSION_COMPACTION_KEEP_RECENT",
    "DEFAULT_SESSION_COMPACTION_TRIGGER_TURNS",
    "SubagentSessionCheckpoint",
    "SubagentReport",
    "SubagentSession",
    "SubagentSessionStore",
    "SubagentSessionTurn",
    "get_subagent_session_store",
    "inject_report_into_thread",
    "set_subagent_session_store",
]
