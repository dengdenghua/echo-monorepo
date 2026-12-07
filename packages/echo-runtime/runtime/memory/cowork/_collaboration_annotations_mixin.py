"""Annotation, reaction, and pinned-message mixin for CollaborationStore."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any
from uuid import uuid4

from runtime.memory.cowork._collaboration_normalization import (
    _dump,
    _load,
    _normalize_json_dict,
)
from runtime.memory.cowork.ids import (
    optional_cowork_id,
    require_cowork_id,
    require_message_text,
)

if TYPE_CHECKING:
    import sqlite3
    import threading
    from contextlib import AbstractContextManager


class _CollaborationAnnotationsMixin:
    """Annotation threads, message reactions, and pinned-message persistence."""

    if TYPE_CHECKING:
        _lock: threading.Lock

        def _connect(self) -> AbstractContextManager[sqlite3.Connection]: ...

    def annotations_for_session(self, session_id: str) -> list[dict[str, Any]]:
        """Return durable annotation threads for one collaboration session."""
        session_id = require_cowork_id(session_id, label="session_id")
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT annotation_id, message_id, author_json, body, created_at, resolved "
                "FROM collaboration_annotations WHERE session_id=? "
                "ORDER BY resolved ASC, created_at DESC",
                (session_id,),
            ).fetchall()
            replies = conn.execute(
                "SELECT annotation_id, reply_id, author_json, body, created_at "
                "FROM collaboration_annotation_replies WHERE annotation_id IN ("
                "SELECT annotation_id FROM collaboration_annotations WHERE session_id=?"
                ") ORDER BY created_at ASC",
                (session_id,),
            ).fetchall()
        replies_by_annotation: dict[str, list[dict[str, Any]]] = {}
        for reply in replies:
            replies_by_annotation.setdefault(str(reply[0]), []).append(
                {
                    "reply_id": str(reply[1]),
                    "author": _load(reply[2]) or None,
                    "body": str(reply[3]),
                    "created_at": int(reply[4]),
                }
            )
        return [
            {
                "annotation_id": str(row[0]),
                "message_id": str(row[1]),
                "author": _load(row[2]) or None,
                "body": str(row[3]),
                "created_at": int(row[4]),
                "resolved": bool(row[5]),
                "replies": replies_by_annotation.get(str(row[0]), []),
            }
            for row in rows
        ]

    def add_annotation(
        self,
        session_id: str,
        *,
        room_id: str,
        message_id: str,
        author_id: str,
        author: dict[str, Any] | None,
        body: str,
    ) -> dict[str, Any]:
        session_id = require_cowork_id(session_id, label="session_id")
        room_id = require_cowork_id(room_id, label="room_id")
        message_id = require_cowork_id(message_id, label="message_id")
        author_id = optional_cowork_id(author_id, label="author_id")
        body = require_message_text(body)
        now = int(datetime.now(UTC).timestamp())
        annotation_id = f"annotation-{uuid4().hex}"
        author_payload = _normalize_json_dict(author or {}, label="annotation author")
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO collaboration_annotations "
                "(annotation_id,session_id,room_id,message_id,author_id,author_json,body,created_at,resolved,updated_at) "
                "VALUES (?,?,?,?,?,?,?,?,0,?)",
                (
                    annotation_id,
                    session_id,
                    room_id,
                    message_id,
                    author_id,
                    _dump(author_payload, label="annotation author"),
                    body,
                    now,
                    now,
                ),
            )
        return {
            "annotation_id": annotation_id,
            "message_id": message_id,
            "author": author_payload or None,
            "body": body,
            "created_at": now,
            "resolved": False,
            "replies": [],
        }

    def set_annotation_resolved(
        self,
        session_id: str,
        annotation_id: str,
        *,
        resolved: bool,
    ) -> dict[str, Any] | None:
        session_id = require_cowork_id(session_id, label="session_id")
        annotation_id = require_cowork_id(annotation_id, label="annotation_id")
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                "UPDATE collaboration_annotations SET resolved=?, updated_at=? "
                "WHERE session_id=? AND annotation_id=?",
                (
                    1 if resolved else 0,
                    int(datetime.now(UTC).timestamp()),
                    session_id,
                    annotation_id,
                ),
            )
            if cur.rowcount == 0:
                return None
        return next(
            (
                item
                for item in self.annotations_for_session(session_id)
                if item["annotation_id"] == annotation_id
            ),
            None,
        )

    def annotation_author_id(self, session_id: str, annotation_id: str) -> str | None:
        """The author of one annotation in this session; ``None`` if it is not here."""
        session_id = require_cowork_id(session_id, label="session_id")
        annotation_id = require_cowork_id(annotation_id, label="annotation_id")
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT author_id FROM collaboration_annotations "
                "WHERE session_id=? AND annotation_id=?",
                (session_id, annotation_id),
            ).fetchone()
        return None if row is None else str(row[0] or "")

    def delete_annotation(self, session_id: str, annotation_id: str) -> bool:
        session_id = require_cowork_id(session_id, label="session_id")
        annotation_id = require_cowork_id(annotation_id, label="annotation_id")
        with self._lock, self._connect() as conn:
            # Replies carry no session id of their own. Remove them only once
            # the annotation is proven to belong to this session, so a caller
            # with access to one thread cannot wipe another thread's replies.
            cur = conn.execute(
                "DELETE FROM collaboration_annotations WHERE session_id=? AND annotation_id=?",
                (session_id, annotation_id),
            )
            if cur.rowcount == 0:
                return False
            conn.execute(
                "DELETE FROM collaboration_annotation_replies WHERE annotation_id=?",
                (annotation_id,),
            )
            return True

    def add_annotation_reply(
        self,
        session_id: str,
        annotation_id: str,
        *,
        author_id: str,
        author: dict[str, Any] | None,
        body: str,
    ) -> dict[str, Any] | None:
        session_id = require_cowork_id(session_id, label="session_id")
        annotation_id = require_cowork_id(annotation_id, label="annotation_id")
        author_id = optional_cowork_id(author_id, label="author_id")
        body = require_message_text(body)
        now = int(datetime.now(UTC).timestamp())
        author_payload = _normalize_json_dict(author or {}, label="annotation reply author")
        reply_id = f"annotation-reply-{uuid4().hex}"
        with self._lock, self._connect() as conn:
            exists = conn.execute(
                "SELECT 1 FROM collaboration_annotations WHERE session_id=? AND annotation_id=?",
                (session_id, annotation_id),
            ).fetchone()
            if not exists:
                return None
            conn.execute(
                "INSERT INTO collaboration_annotation_replies "
                "(reply_id,annotation_id,author_id,author_json,body,created_at) VALUES (?,?,?,?,?,?)",
                (
                    reply_id,
                    annotation_id,
                    author_id,
                    _dump(author_payload, label="annotation reply author"),
                    body,
                    now,
                ),
            )
        return {
            "reply_id": reply_id,
            "author": author_payload or None,
            "body": body,
            "created_at": now,
        }

    def reactions_for_session(self, session_id: str) -> list[dict[str, Any]]:
        """Aggregate message reactions without losing the member-level truth."""
        session_id = require_cowork_id(session_id, label="session_id")
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT message_id, emoji, participant_id FROM collaboration_message_reactions "
                "WHERE session_id=? ORDER BY message_id, emoji, created_at",
                (session_id,),
            ).fetchall()
        grouped: dict[tuple[str, str], list[str]] = {}
        for message_id, emoji, participant_id in rows:
            grouped.setdefault((str(message_id), str(emoji)), []).append(str(participant_id))
        return [
            {
                "message_id": message_id,
                "emoji": emoji,
                "count": len(participants),
                "participant_ids": participants,
            }
            for (message_id, emoji), participants in grouped.items()
        ]

    def toggle_message_reaction(
        self,
        session_id: str,
        *,
        room_id: str,
        message_id: str,
        participant_id: str,
        emoji: str,
    ) -> dict[str, Any]:
        session_id = require_cowork_id(session_id, label="session_id")
        room_id = require_cowork_id(room_id, label="room_id")
        message_id = require_cowork_id(message_id, label="message_id")
        participant_id = require_cowork_id(participant_id, label="participant_id")
        emoji = str(emoji or "").strip()
        if not emoji or len(emoji) > 16 or any(char.isspace() for char in emoji):
            raise ValueError("reaction emoji must be a short non-whitespace token")
        with self._lock, self._connect() as conn:
            existing = conn.execute(
                "SELECT 1 FROM collaboration_message_reactions "
                "WHERE session_id=? AND message_id=? AND participant_id=? AND emoji=?",
                (session_id, message_id, participant_id, emoji),
            ).fetchone()
            if existing:
                conn.execute(
                    "DELETE FROM collaboration_message_reactions "
                    "WHERE session_id=? AND message_id=? AND participant_id=? AND emoji=?",
                    (session_id, message_id, participant_id, emoji),
                )
                active = False
            else:
                conn.execute(
                    "INSERT INTO collaboration_message_reactions "
                    "(session_id,room_id,message_id,participant_id,emoji,created_at) VALUES (?,?,?,?,?,?)",
                    (
                        session_id,
                        room_id,
                        message_id,
                        participant_id,
                        emoji,
                        int(datetime.now(UTC).timestamp()),
                    ),
                )
                active = True
        current = next(
            (
                item
                for item in self.reactions_for_session(session_id)
                if item["message_id"] == message_id and item["emoji"] == emoji
            ),
            {
                "message_id": message_id,
                "emoji": emoji,
                "count": 0,
                "participant_ids": [],
            },
        )
        return {**current, "active": active}

    def pinned_messages_for_session(self, session_id: str) -> list[dict[str, Any]]:
        session_id = require_cowork_id(session_id, label="session_id")
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT message_id, pinned_by, created_at FROM collaboration_pinned_messages "
                "WHERE session_id=? ORDER BY created_at DESC",
                (session_id,),
            ).fetchall()
        return [
            {
                "message_id": str(message_id),
                "pinned_by": str(pinned_by),
                "created_at": int(created_at),
            }
            for message_id, pinned_by, created_at in rows
        ]

    def toggle_pinned_message(
        self,
        session_id: str,
        *,
        room_id: str,
        message_id: str,
        participant_id: str,
    ) -> dict[str, Any]:
        session_id = require_cowork_id(session_id, label="session_id")
        room_id = require_cowork_id(room_id, label="room_id")
        message_id = require_cowork_id(message_id, label="message_id")
        participant_id = require_cowork_id(participant_id, label="participant_id")
        with self._lock, self._connect() as conn:
            existing = conn.execute(
                "SELECT pinned_by, created_at FROM collaboration_pinned_messages "
                "WHERE session_id=? AND message_id=?",
                (session_id, message_id),
            ).fetchone()
            if existing:
                conn.execute(
                    "DELETE FROM collaboration_pinned_messages WHERE session_id=? AND message_id=?",
                    (session_id, message_id),
                )
                return {"message_id": message_id, "pinned": False}
            created_at = int(datetime.now(UTC).timestamp())
            conn.execute(
                "INSERT INTO collaboration_pinned_messages "
                "(session_id,room_id,message_id,pinned_by,created_at) VALUES (?,?,?,?,?)",
                (session_id, room_id, message_id, participant_id, created_at),
            )
        return {
            "message_id": message_id,
            "pinned": True,
            "pinned_by": participant_id,
            "created_at": created_at,
        }
