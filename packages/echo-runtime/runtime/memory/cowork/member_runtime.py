"""Persistent member session lifecycle, @mention detection, and context forking.

Members rest in zero-cost ``waiting`` state between dispatches while keeping a
condensed persistent session record (``summary_memory`` + bounded ``recent_turns``).
When pulled or ``@mention``ed into a new sub-task, a specialist can either wake
with its prior group continuity or ``fork`` another member's conversation trace
instead of re-reading everything from scratch.
"""

from __future__ import annotations

import json
import re
import time
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any, Literal

from runtime.platform.io.sqlite_schema import Migration, migrate

MemberState = Literal["waiting", "working", "stopped"]

_SCHEMA = """
CREATE TABLE IF NOT EXISTS cowork_member_sessions (
    thread_id TEXT NOT NULL,
    member_id TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'waiting',
    turn_count INTEGER NOT NULL DEFAULT 0,
    summary_memory TEXT NOT NULL DEFAULT '',
    recent_turns TEXT NOT NULL DEFAULT '[]',
    forked_from TEXT,
    last_task_id TEXT NOT NULL DEFAULT '',
    woken_by TEXT NOT NULL DEFAULT '',
    updated_at REAL NOT NULL,
    PRIMARY KEY (thread_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_cowork_member_sessions_thread
    ON cowork_member_sessions(thread_id, updated_at DESC);
"""
_MIGRATIONS = (Migration(1, _SCHEMA),)
_MENTION_PREFIX_RE = re.compile(r"(?<![A-Za-z0-9._-])@")


@dataclass
class MemberSessionRecord:
    thread_id: str
    member_id: str
    state: MemberState = "waiting"
    turn_count: int = 0
    summary_memory: str = ""
    recent_turns: list[dict[str, Any]] = field(default_factory=list)
    forked_from: str | None = None
    last_task_id: str = ""
    woken_by: str = ""
    updated_at: float = field(default_factory=time.time)

    def to_dict(self) -> dict[str, Any]:
        return {
            "thread_id": self.thread_id,
            "member_id": self.member_id,
            "state": self.state,
            "turn_count": self.turn_count,
            "summary_memory": self.summary_memory,
            "recent_turns": list(self.recent_turns),
            "forked_from": self.forked_from,
            "last_task_id": self.last_task_id,
            "woken_by": self.woken_by,
            "updated_at": self.updated_at,
        }


def extract_mentions(text: str, roster_ids: Iterable[str]) -> list[str]:
    """Return ordered unique ``@member_id`` mentions present in ``text``."""

    if not text:
        return []
    candidates = sorted(
        {str(mid).strip() for mid in roster_ids if str(mid).strip()}, key=len, reverse=True
    )
    if not candidates:
        return []
    found: list[tuple[int, str]] = []
    seen: set[str] = set()
    for match in _MENTION_PREFIX_RE.finditer(text):
        tail = text[match.end() :]
        for candidate in candidates:
            if not tail.startswith(candidate):
                continue
            after = tail[len(candidate) : len(candidate) + 1]
            if after and (after.isalnum() or after in ("_", "-")):
                continue
            if candidate not in seen:
                seen.add(candidate)
                found.append((match.start(), candidate))
            break
    found.sort(key=lambda pair: pair[0])
    return [member_id for _, member_id in found]


def _row_to_record(row: Any) -> MemberSessionRecord:
    (
        thread_id,
        member_id,
        state,
        turn_count,
        summary_memory,
        recent_turns_raw,
        forked_from,
        last_task_id,
        woken_by,
        updated_at,
    ) = row
    try:
        turns = json.loads(recent_turns_raw or "[]")
    except (TypeError, ValueError, json.JSONDecodeError):
        turns = []
    normalized_state: MemberState = (
        state if state in ("waiting", "working", "stopped") else "waiting"  # type: ignore[assignment]
    )
    return MemberSessionRecord(
        thread_id=str(thread_id),
        member_id=str(member_id),
        state=normalized_state,
        turn_count=int(turn_count or 0),
        summary_memory=str(summary_memory or ""),
        recent_turns=turns if isinstance(turns, list) else [],
        forked_from=str(forked_from) if forked_from else None,
        last_task_id=str(last_task_id or ""),
        woken_by=str(woken_by or ""),
        updated_at=float(updated_at or 0.0),
    )


def _condense_memory(existing: str, *, prompt: str, output: str, max_chars: int) -> str:
    snippet_parts: list[str] = []
    if prompt.strip():
        snippet_parts.append(f"Q: {prompt.strip()[:160]}")
    if output.strip():
        snippet_parts.append(f"A: {output.strip()[:260]}")
    if not snippet_parts:
        return existing[:max_chars]
    entry = " | ".join(snippet_parts)
    combined = f"{existing}\n- {entry}".strip() if existing.strip() else f"- {entry}"
    if len(combined) <= max_chars:
        return combined
    # Keep the most recent tail within budget cleanly on a line boundary.
    tail = combined[-max_chars:]
    nl = tail.find("\n")
    return tail[nl + 1 :].strip() if nl != -1 else tail


class MemberSessionPool:
    """SQLite-backed dormant/active session pool layered onto ``CollaborationStore``."""

    def __init__(self, collaboration_store: Any) -> None:
        self._store = collaboration_store
        with self._store._lock, self._store._connect() as conn:
            migrate(conn, _MIGRATIONS, name="member_sessions", shared=True)

    def get_or_create(self, thread_id: str, member_id: str) -> MemberSessionRecord:
        now = time.time()
        with self._store._lock, self._store._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute(
                "SELECT thread_id,member_id,state,turn_count,summary_memory,recent_turns,"
                "forked_from,last_task_id,woken_by,updated_at "
                "FROM cowork_member_sessions WHERE thread_id=? AND member_id=?",
                (thread_id, member_id),
            ).fetchone()
            if row is not None:
                return _row_to_record(row)
            conn.execute(
                "INSERT INTO cowork_member_sessions("
                "thread_id,member_id,state,turn_count,summary_memory,recent_turns,"
                "forked_from,last_task_id,woken_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
                (thread_id, member_id, "waiting", 0, "", "[]", None, "", "", now),
            )
            return MemberSessionRecord(
                thread_id=thread_id,
                member_id=member_id,
                state="waiting",
                updated_at=now,
            )

    def wake(
        self,
        thread_id: str,
        member_id: str,
        *,
        task_id: str = "",
        woken_by: str = "task",
    ) -> MemberSessionRecord:
        now = time.time()
        with self._store._lock, self._store._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute(
                "SELECT thread_id,member_id,state,turn_count,summary_memory,recent_turns,"
                "forked_from,last_task_id,woken_by,updated_at "
                "FROM cowork_member_sessions WHERE thread_id=? AND member_id=?",
                (thread_id, member_id),
            ).fetchone()
            if row is None:
                conn.execute(
                    "INSERT INTO cowork_member_sessions("
                    "thread_id,member_id,state,turn_count,summary_memory,recent_turns,"
                    "forked_from,last_task_id,woken_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
                    (thread_id, member_id, "working", 0, "", "[]", None, task_id, woken_by, now),
                )
            else:
                conn.execute(
                    "UPDATE cowork_member_sessions "
                    "SET state='working',last_task_id=?,woken_by=?,updated_at=? "
                    "WHERE thread_id=? AND member_id=?",
                    (task_id or str(row[7] or ""), woken_by, now, thread_id, member_id),
                )
            refreshed = conn.execute(
                "SELECT thread_id,member_id,state,turn_count,summary_memory,recent_turns,"
                "forked_from,last_task_id,woken_by,updated_at "
                "FROM cowork_member_sessions WHERE thread_id=? AND member_id=?",
                (thread_id, member_id),
            ).fetchone()
        return _row_to_record(refreshed)

    def sleep(
        self,
        thread_id: str,
        member_id: str,
        *,
        prompt: str = "",
        output: str = "",
        max_recent_turns: int = 12,
        max_summary_chars: int = 2400,
    ) -> MemberSessionRecord:
        now = time.time()
        with self._store._lock, self._store._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute(
                "SELECT thread_id,member_id,state,turn_count,summary_memory,recent_turns,"
                "forked_from,last_task_id,woken_by,updated_at "
                "FROM cowork_member_sessions WHERE thread_id=? AND member_id=?",
                (thread_id, member_id),
            ).fetchone()
            record = (
                _row_to_record(row)
                if row is not None
                else MemberSessionRecord(thread_id=thread_id, member_id=member_id)
            )
            turns = list(record.recent_turns)
            if prompt.strip() or output.strip():
                turns.append(
                    {
                        "task_id": record.last_task_id,
                        "prompt": prompt.strip()[:800],
                        "output": output.strip()[:1600],
                        "at": now,
                    }
                )
                if len(turns) > max(1, max_recent_turns):
                    turns = turns[-max_recent_turns:]
            summary = _condense_memory(
                record.summary_memory,
                prompt=prompt,
                output=output,
                max_chars=max(200, max_summary_chars),
            )
            next_turn_count = record.turn_count + (1 if (prompt.strip() or output.strip()) else 0)
            conn.execute(
                "INSERT INTO cowork_member_sessions("
                "thread_id,member_id,state,turn_count,summary_memory,recent_turns,"
                "forked_from,last_task_id,woken_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) "
                "ON CONFLICT(thread_id, member_id) DO UPDATE SET "
                "state='waiting',turn_count=excluded.turn_count,"
                "summary_memory=excluded.summary_memory,recent_turns=excluded.recent_turns,"
                "updated_at=excluded.updated_at",
                (
                    thread_id,
                    member_id,
                    "waiting",
                    next_turn_count,
                    summary,
                    json.dumps(turns, ensure_ascii=False),
                    record.forked_from,
                    record.last_task_id,
                    record.woken_by,
                    now,
                ),
            )
            refreshed = conn.execute(
                "SELECT thread_id,member_id,state,turn_count,summary_memory,recent_turns,"
                "forked_from,last_task_id,woken_by,updated_at "
                "FROM cowork_member_sessions WHERE thread_id=? AND member_id=?",
                (thread_id, member_id),
            ).fetchone()
        return _row_to_record(refreshed)

    def stop(self, thread_id: str, member_id: str) -> MemberSessionRecord:
        now = time.time()
        self.get_or_create(thread_id, member_id)
        with self._store._lock, self._store._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute(
                "UPDATE cowork_member_sessions SET state='stopped',updated_at=? "
                "WHERE thread_id=? AND member_id=?",
                (now, thread_id, member_id),
            )
            row = conn.execute(
                "SELECT thread_id,member_id,state,turn_count,summary_memory,recent_turns,"
                "forked_from,last_task_id,woken_by,updated_at "
                "FROM cowork_member_sessions WHERE thread_id=? AND member_id=?",
                (thread_id, member_id),
            ).fetchone()
        return _row_to_record(row)

    def fork(
        self,
        thread_id: str,
        *,
        source_member_id: str,
        target_member_id: str,
        brief: str = "",
    ) -> MemberSessionRecord:
        if source_member_id == target_member_id:
            raise ValueError("cannot fork a member session onto itself")
        src = self.get_or_create(thread_id, source_member_id)
        now = time.time()
        summary = src.summary_memory
        if brief.strip():
            prefix = f"[Forked brief from {source_member_id}] {brief.strip()[:400]}"
            summary = f"{summary}\n{prefix}".strip() if summary else prefix
        turns = [dict(t) for t in src.recent_turns]
        with self._store._lock, self._store._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute(
                "INSERT INTO cowork_member_sessions("
                "thread_id,member_id,state,turn_count,summary_memory,recent_turns,"
                "forked_from,last_task_id,woken_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) "
                "ON CONFLICT(thread_id, member_id) DO UPDATE SET "
                "state='waiting',turn_count=excluded.turn_count,"
                "summary_memory=excluded.summary_memory,recent_turns=excluded.recent_turns,"
                "forked_from=excluded.forked_from,woken_by='fork',updated_at=excluded.updated_at",
                (
                    thread_id,
                    target_member_id,
                    "waiting",
                    src.turn_count,
                    summary,
                    json.dumps(turns, ensure_ascii=False),
                    source_member_id,
                    "",
                    "fork",
                    now,
                ),
            )
            row = conn.execute(
                "SELECT thread_id,member_id,state,turn_count,summary_memory,recent_turns,"
                "forked_from,last_task_id,woken_by,updated_at "
                "FROM cowork_member_sessions WHERE thread_id=? AND member_id=?",
                (thread_id, target_member_id),
            ).fetchone()
        return _row_to_record(row)

    def list_members(self, thread_id: str) -> list[MemberSessionRecord]:
        with self._store._lock, self._store._connect() as conn:
            rows = conn.execute(
                "SELECT thread_id,member_id,state,turn_count,summary_memory,recent_turns,"
                "forked_from,last_task_id,woken_by,updated_at "
                "FROM cowork_member_sessions WHERE thread_id=? ORDER BY updated_at DESC, member_id",
                (thread_id,),
            ).fetchall()
        return [_row_to_record(r) for r in rows]
