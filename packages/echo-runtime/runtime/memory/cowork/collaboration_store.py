"""Unified collaboration-session storage.

This is the bottom-store step after the read-model bridge: a collaboration
thread owns its persistent room surface and heavyweight tasks directly. Legacy
``team_rooms`` / ``team_tasks`` stores can still be maintained as compatibility
projections, but the canonical session path no longer has to discover its room
and task state from separate JSON files.
"""

from __future__ import annotations

import sqlite3
import threading
import time
from pathlib import Path
from typing import Any

from runtime.memory.cowork._collaboration_activity import list_session_ids
from runtime.memory.cowork._collaboration_activity import tasks_for_session as _tasks_for_session
from runtime.memory.cowork._collaboration_annotations_mixin import (
    _CollaborationAnnotationsMixin,
)
from runtime.memory.cowork._collaboration_normalization import (
    _MAX_JSON_BYTES as _MAX_JSON_BYTES,
)
from runtime.memory.cowork._collaboration_normalization import (
    _MAX_LIST_ITEMS as _MAX_LIST_ITEMS,
)
from runtime.memory.cowork._collaboration_normalization import (
    _TASK_KINDS as _TASK_KINDS,
)
from runtime.memory.cowork._collaboration_normalization import (
    _TASK_STATUSES as _TASK_STATUSES,
)
from runtime.memory.cowork._collaboration_normalization import (
    SENDER_DRIVERS as SENDER_DRIVERS,
)
from runtime.memory.cowork._collaboration_normalization import (
    SENDER_KINDS as SENDER_KINDS,
)
from runtime.memory.cowork._collaboration_normalization import (
    _compact_dict_list as _compact_dict_list,
)
from runtime.memory.cowork._collaboration_normalization import (
    _dump as _dump,
)
from runtime.memory.cowork._collaboration_normalization import (
    _fence_project_room_merge as _fence_project_room_merge,
)
from runtime.memory.cowork._collaboration_normalization import (
    _load as _load,
)
from runtime.memory.cowork._collaboration_normalization import (
    _merge_message_metadata as _merge_message_metadata,
)
from runtime.memory.cowork._collaboration_normalization import (
    _merge_room_payload as _merge_room_payload,
)
from runtime.memory.cowork._collaboration_normalization import (
    _message_from_row as _message_from_row,
)
from runtime.memory.cowork._collaboration_normalization import (
    _normalize_entity_refs as _normalize_entity_refs,
)
from runtime.memory.cowork._collaboration_normalization import (
    _normalize_json_dict as _normalize_json_dict,
)
from runtime.memory.cowork._collaboration_normalization import (
    _normalize_message_metadata as _normalize_message_metadata,
)
from runtime.memory.cowork._collaboration_normalization import (
    _normalize_room_payload as _normalize_room_payload,
)
from runtime.memory.cowork._collaboration_normalization import (
    _normalize_task_payload as _normalize_task_payload,
)
from runtime.memory.cowork._collaboration_normalization import (
    _now as _now,
)
from runtime.memory.cowork._collaboration_project_actions import (
    CollaborationProjectActionStoreMixin,
)
from runtime.memory.cowork._collaboration_project_projection import (
    delete_project_tasks as _delete_project_tasks,
)
from runtime.memory.cowork._collaboration_project_projection import (
    delete_project_tasks_for_project as _delete_project_tasks_for_project,
)
from runtime.memory.cowork._collaboration_project_projection import (
    set_room_project_metadata as _set_room_project_metadata,
)
from runtime.memory.cowork._collaboration_project_projection import (
    upsert_project_task as _upsert_project_task,
)
from runtime.memory.cowork._collaboration_room_messages import (
    append_message_for_room,
    messages_for_room,
    search_messages_for_room,
)
from runtime.memory.cowork._collaboration_room_write import (
    upsert_project_room as _upsert_project_room,
)
from runtime.memory.cowork._collaboration_room_write import upsert_room as _upsert_room
from runtime.memory.cowork._collaboration_schema import (
    _MIGRATIONS,
)
from runtime.memory.cowork._collaboration_schema import (
    _SCHEMA as _SCHEMA,
)
from runtime.memory.cowork._collaboration_session_writes import (
    append_message as _append_message,
)
from runtime.memory.cowork._collaboration_session_writes import delete_task as _delete_task
from runtime.memory.cowork._collaboration_session_writes import upsert_task as _upsert_task
from runtime.memory.cowork._collaboration_transcript_import import import_legacy_room
from runtime.memory.cowork.collaboration_collector_tasks import (
    CollaborationCollectorLifecycleMixin,
)
from runtime.memory.cowork.collaboration_deliveries import (
    CollaborationDeliveryStoreMixin,
)
from runtime.memory.cowork.collaboration_runs import (
    CollaborationRunStoreMixin,
)
from runtime.memory.cowork.context_lifecycle import (
    CollaborationContextLifecycleStoreMixin,
)
from runtime.memory.cowork.ids import (
    normalize_search_query,
    require_cowork_id,
)
from runtime.platform.io.sqlite import connect_closing
from runtime.platform.io.sqlite_schema import configure, migrate


def _default_dir() -> Path:
    from runtime.platform.process.paths import app_paths

    return app_paths().data_dir / "cowork"


class CollaborationStore(
    _CollaborationAnnotationsMixin,
    CollaborationCollectorLifecycleMixin,
    CollaborationDeliveryStoreMixin,
    CollaborationRunStoreMixin,
    CollaborationContextLifecycleStoreMixin,
    CollaborationProjectActionStoreMixin,
):
    """Canonical room/task storage keyed by collaboration session id."""

    list_session_ids = list_session_ids
    import_legacy_room = import_legacy_room
    append_message_for_room = append_message_for_room
    messages_for_room = messages_for_room
    search_messages_for_room = search_messages_for_room

    def __init__(self, base_dir: Path | str | None = None) -> None:
        self._dir = Path(base_dir) if base_dir else _default_dir()
        self._dir.mkdir(parents=True, exist_ok=True)
        self._db = self._dir / "collaboration.db"
        self._lock = threading.Lock()
        with self._lock, self._connect():
            pass

    @property
    def base_dir(self) -> Path:
        return self._dir

    @staticmethod
    def _normalize_context_hashes(value: Any) -> dict[str, str]:
        if not isinstance(value, dict):
            return {}
        allowed = {
            "contract",
            "durable_project_state",
            "role_relevant_context",
            "shared_brief",
        }
        normalized: dict[str, str] = {}
        for key, digest in list(value.items())[:512]:
            name = str(key or "").strip()
            text = str(digest or "").strip().lower()
            is_source_cursor = name.startswith(
                (
                    "source:durable_project_state:ctx_",
                    "source:shared_brief:ctx_",
                    "source:role_relevant_context:ctx_",
                )
            )
            is_authorization_cursor = name.startswith(
                (
                    "authorized_history_count:",
                    "authorized_project:ctx_",
                )
            )
            if name not in allowed and not is_source_cursor and not is_authorization_cursor:
                continue
            if len(name) > 96:
                continue
            if len(text) != 64 or any(char not in "0123456789abcdef" for char in text):
                raise ValueError("context hash must be a SHA-256 hex digest")
            normalized[name] = text
        return normalized

    def collaboration_member_runtime(
        self,
        session_id: str,
        agent_id: str,
    ) -> dict[str, Any] | None:
        """Return one member's durable subagent continuation checkpoint."""

        session_id = require_cowork_id(session_id, label="session_id")
        agent_id = require_cowork_id(agent_id, label="agent_id")
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT subagent_session_id,context_hashes_json,revision,updated_at "
                "FROM collaboration_member_runtime_sessions "
                "WHERE collaboration_session_id=? AND agent_id=?",
                (session_id, agent_id),
            ).fetchone()
        if row is None:
            return None
        hashes = _load(str(row[1])) or {}
        return {
            "schema": "echo.collaboration_member_runtime.v1",
            "session_id": session_id,
            "agent_id": agent_id,
            "subagent_session_id": str(row[0]),
            "context_hashes": self._normalize_context_hashes(hashes),
            "revision": int(row[2]),
            "updated_at": str(row[3]),
        }

    def save_collaboration_member_runtime(
        self,
        session_id: str,
        agent_id: str,
        *,
        subagent_session_id: str,
        context_hashes: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        """Upsert a successful member turn's continuation and context cursor."""

        session_id = require_cowork_id(session_id, label="session_id")
        agent_id = require_cowork_id(agent_id, label="agent_id")
        subagent_session_id = require_cowork_id(
            subagent_session_id,
            label="subagent_session_id",
        )
        hashes = self._normalize_context_hashes(context_hashes)
        timestamp = _now()
        with self._lock, self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute(
                "INSERT INTO collaboration_member_runtime_sessions"
                "(collaboration_session_id,agent_id,subagent_session_id,"
                "context_hashes_json,revision,updated_at) VALUES(?,?,?,?,1,?) "
                "ON CONFLICT(collaboration_session_id,agent_id) DO UPDATE SET "
                "subagent_session_id=excluded.subagent_session_id,"
                "context_hashes_json=excluded.context_hashes_json,"
                "revision=collaboration_member_runtime_sessions.revision+1,"
                "updated_at=excluded.updated_at",
                (session_id, agent_id, subagent_session_id, _dump(hashes), timestamp),
            )
        saved = self.collaboration_member_runtime(session_id, agent_id)
        assert saved is not None
        return saved

    def clear_collaboration_member_runtime(
        self,
        session_id: str,
        agent_id: str,
        *,
        subagent_session_id: str | None = None,
    ) -> bool:
        """Forget a missing or unsafe continuation without touching its audit log."""

        session_id = require_cowork_id(session_id, label="session_id")
        agent_id = require_cowork_id(agent_id, label="agent_id")
        params: list[str] = [session_id, agent_id]
        sql = (
            "DELETE FROM collaboration_member_runtime_sessions "
            "WHERE collaboration_session_id=? AND agent_id=?"
        )
        if subagent_session_id:
            sql += " AND subagent_session_id=?"
            params.append(
                require_cowork_id(
                    subagent_session_id,
                    label="subagent_session_id",
                )
            )
        with self._lock, self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            return bool(conn.execute(sql, tuple(params)).rowcount)

    def acquire_collaboration_member_runtime_lease(
        self,
        session_id: str,
        agent_id: str,
        *,
        owner_id: str,
        lease_seconds: float = 300.0,
    ) -> dict[str, Any] | None:
        """Exclusively serialize turns that continue one member session.

        The row lives in SQLite rather than a process lock, so two gateway
        workers cannot concurrently mutate the same provider-side session.
        Re-acquiring as the same owner renews the lease; an expired owner is
        safely replaced after a crash.
        """

        session_id = require_cowork_id(session_id, label="session_id")
        agent_id = require_cowork_id(agent_id, label="agent_id")
        owner_id = require_cowork_id(owner_id, label="owner_id")
        duration = max(1.0, min(float(lease_seconds), 3600.0))
        now_epoch = time.time()
        expires_at = now_epoch + duration
        timestamp = _now()
        with self._lock, self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute(
                "INSERT INTO collaboration_member_runtime_leases"
                "(collaboration_session_id,agent_id,owner_id,expires_at,updated_at) "
                "VALUES(?,?,?,?,?) "
                "ON CONFLICT(collaboration_session_id,agent_id) DO UPDATE SET "
                "owner_id=excluded.owner_id,expires_at=excluded.expires_at,"
                "updated_at=excluded.updated_at "
                "WHERE collaboration_member_runtime_leases.expires_at<=? "
                "OR collaboration_member_runtime_leases.owner_id=excluded.owner_id",
                (
                    session_id,
                    agent_id,
                    owner_id,
                    expires_at,
                    timestamp,
                    now_epoch,
                ),
            )
            row = conn.execute(
                "SELECT owner_id,expires_at,updated_at "
                "FROM collaboration_member_runtime_leases "
                "WHERE collaboration_session_id=? AND agent_id=?",
                (session_id, agent_id),
            ).fetchone()
        if row is None or str(row[0]) != owner_id:
            return None
        return {
            "schema": "echo.collaboration_member_runtime_lease.v1",
            "session_id": session_id,
            "agent_id": agent_id,
            "owner_id": owner_id,
            "expires_at": float(row[1]),
            "updated_at": str(row[2]),
        }

    def release_collaboration_member_runtime_lease(
        self,
        session_id: str,
        agent_id: str,
        *,
        owner_id: str,
    ) -> bool:
        """Release only the caller's lease; never unlock a newer owner."""

        session_id = require_cowork_id(session_id, label="session_id")
        agent_id = require_cowork_id(agent_id, label="agent_id")
        owner_id = require_cowork_id(owner_id, label="owner_id")
        with self._lock, self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            return bool(
                conn.execute(
                    "DELETE FROM collaboration_member_runtime_leases "
                    "WHERE collaboration_session_id=? AND agent_id=? AND owner_id=?",
                    (session_id, agent_id, owner_id),
                ).rowcount
            )

    def _connect(self) -> sqlite3.Connection:
        self._dir.mkdir(parents=True, exist_ok=True)
        conn = configure(connect_closing(str(self._db), timeout=10.0))
        # Cheap when current (one PRAGMA read); recreates a deleted database.
        migrate(conn, _MIGRATIONS, name="collaboration")
        return conn

    def room_for_session(self, session_id: str) -> dict[str, Any] | None:
        if not session_id:
            return None
        session_id = require_cowork_id(session_id, label="session_id")
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT room_json FROM collaboration_rooms WHERE session_id = ?",
                (session_id,),
            ).fetchone()
        return _load(row[0]) if row else None

    def room_by_id(self, room_id: str) -> dict[str, Any] | None:
        if not room_id:
            return None
        room_id = require_cowork_id(room_id, label="room_id")
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT room_json FROM collaboration_rooms WHERE room_id = ?",
                (room_id,),
            ).fetchone()
        return _load(row[0]) if row else None

    def session_id_for_room(self, room_id: str) -> str | None:
        if not room_id:
            return None
        room_id = require_cowork_id(room_id, label="room_id")
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT session_id FROM collaboration_rooms WHERE room_id = ?",
                (room_id,),
            ).fetchone()
        return str(row[0]) if row else None

    def upsert_room(self, session_id: str, room: dict[str, Any]) -> dict[str, Any]:
        return _upsert_room(self, session_id, room)

    def upsert_project_room(
        self,
        *,
        session_id: str,
        room: dict[str, Any],
        project_id: str,
        generation: int,
    ) -> dict[str, Any]:
        return _upsert_project_room(
            self,
            session_id=session_id,
            room=room,
            project_id=project_id,
            generation=generation,
        )

    def upsert_room_by_id(self, room: dict[str, Any]) -> dict[str, Any] | None:
        payload = dict(room or {})
        room_id = require_cowork_id(
            payload.get("id") or payload.get("room_id") or "",
            label="room_id",
        )
        payload = _normalize_room_payload(payload, room_id=room_id)
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT session_id FROM collaboration_rooms WHERE room_id = ?",
                (room_id,),
            ).fetchone()
        if not row:
            return self.upsert_room(f"team:{room_id}", payload)
        return self.upsert_room(str(row[0]), payload)

    def set_room_project_metadata(
        self,
        session_id: str,
        project_id: str | None,
        *,
        expected_project_id: str | None = None,
        generation: int | None = None,
    ) -> dict[str, Any] | None:
        """Add or remove only a room's optional project projection.

        The room row, human participants, messages, and historical project
        tasks are deliberately preserved.  ``expected_project_id`` protects
        detach compensation from erasing a newer binding.
        """
        return _set_room_project_metadata(
            self,
            session_id,
            project_id,
            expected_project_id=expected_project_id,
            generation=generation,
        )

    def tasks_for_session(self, session_id: str) -> list[dict[str, Any]]:
        return _tasks_for_session(self, session_id, _load)

    def tasks_for_room(self, room_id: str) -> list[dict[str, Any]]:
        if not room_id:
            return []
        room_id = require_cowork_id(room_id, label="room_id")
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT task_json FROM collaboration_tasks WHERE room_id = ? "
                "ORDER BY updated_at DESC, created_at DESC",
                (room_id,),
            ).fetchall()
        return [item for row in rows if (item := _load(row[0])) is not None]

    def upsert_task(self, session_id: str, task: dict[str, Any]) -> dict[str, Any]:
        return _upsert_task(self, session_id, task)

    def upsert_task_for_room(self, room_id: str, task: dict[str, Any]) -> dict[str, Any] | None:
        room_id = require_cowork_id(room_id, label="room_id")
        session_id = self.session_id_for_room(room_id)
        if not session_id:
            return None
        payload = dict(task or {})
        payload.setdefault("room_id", room_id)
        return self.upsert_task(session_id, payload)

    def upsert_project_task(
        self,
        *,
        session_id: str,
        room_id: str,
        project_id: str,
        milestone_id: str,
        task: dict[str, Any],
        binding_generation: int | None = None,
    ) -> dict[str, Any]:
        return _upsert_project_task(
            self,
            session_id=session_id,
            room_id=room_id,
            project_id=project_id,
            milestone_id=milestone_id,
            task=task,
            binding_generation=binding_generation,
        )

    def project_tasks_for_project(self, project_id: str) -> list[dict[str, Any]]:
        if not project_id:
            return []
        project_id = require_cowork_id(project_id, label="project_id")
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT task_json FROM collaboration_tasks "
                "WHERE json_extract(task_json, '$.kind') = 'project' "
                "AND json_extract(task_json, '$.project_id') = ? "
                "ORDER BY updated_at DESC, created_at DESC",
                (project_id,),
            ).fetchall()
        return [item for row in rows if (item := _load(row[0])) is not None]

    def delete_project_tasks(
        self,
        *,
        session_id: str,
        project_id: str,
        source: str = "projectos",
    ) -> int:
        """Delete one failed Project OS projection without touching history.

        Project detach deliberately preserves historical task cards because
        the authoritative project still exists. Promotion compensation is
        different: it may delete the newly-created project, so its projected
        task rows must be removed first. Scope the delete by session, project,
        kind, and producer so an unrelated project or Team Task cannot be
        consumed by a stale compensation request.
        """
        return _delete_project_tasks(
            self,
            session_id=session_id,
            project_id=project_id,
            source=source,
        )

    def delete_project_tasks_for_project(
        self,
        *,
        project_id: str,
        source: str = "projectos",
    ) -> int:
        """Atomically remove one Project OS projection from every session.

        The session ids are discovered and consumed inside the same SQLite
        transaction. Each delete remains scoped by the exact
        session/project/source triple, while the enclosing operation covers
        historical or detached sessions that no longer have a project binding.
        """
        return _delete_project_tasks_for_project(
            self,
            project_id=project_id,
            source=source,
        )

    def tombstone_project_projection(self, project_id: str, token: str) -> None:
        from runtime.memory.cowork._collaboration_project_projection import (
            tombstone_project_projection,
        )

        tombstone_project_projection(self, project_id=project_id, token=token)

    def finalize_project_projection_tombstone(self, project_id: str, token: str) -> None:
        from runtime.memory.cowork._collaboration_project_projection import (
            finalize_project_projection_tombstone,
        )

        finalize_project_projection_tombstone(self, project_id=project_id, token=token)

    def project_projection_tombstone_token(self, project_id: str) -> str:
        from runtime.memory.cowork._collaboration_project_projection import (
            project_projection_tombstone_token,
        )

        return project_projection_tombstone_token(self, project_id=project_id)

    def delete_task(self, task_id: str) -> bool:
        return _delete_task(self, task_id)

    def delete_room_by_id(self, room_id: str) -> bool:
        if not room_id:
            return False
        room_id = require_cowork_id(room_id, label="room_id")
        with self._lock, self._connect() as conn:
            conn.execute(
                "DELETE FROM collaboration_tasks WHERE room_id = ?",
                (room_id,),
            )
            conn.execute(
                "DELETE FROM collaboration_messages WHERE room_id = ?",
                (room_id,),
            )
            cur = conn.execute(
                "DELETE FROM collaboration_rooms WHERE room_id = ?",
                (room_id,),
            )
            return cur.rowcount > 0

    def append_message(
        self,
        session_id: str,
        *,
        room_id: str,
        text: str,
        participant_id: str = "",
        display_name: str = "",
        metadata: dict[str, Any] | None = None,
    ) -> int:
        return _append_message(
            self,
            session_id,
            room_id=room_id,
            text=text,
            participant_id=participant_id,
            display_name=display_name,
            metadata=metadata,
        )

    def message_for_session(self, session_id: str, seq: int) -> dict[str, Any] | None:
        if not session_id or int(seq) < 1:
            return None
        session_id = require_cowork_id(session_id, label="session_id")
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT session_id, seq, room_id, participant_id, display_name, text, ts, "
                "metadata_json FROM collaboration_messages WHERE session_id = ? AND seq = ?",
                (session_id, int(seq)),
            ).fetchone()
        return _message_from_row(row) if row else None

    def message_by_source_id(
        self,
        session_id: str,
        source_message_id: str,
    ) -> dict[str, Any] | None:
        if not session_id or not source_message_id:
            return None
        session_id = require_cowork_id(session_id, label="session_id")
        source_message_id = require_cowork_id(source_message_id, label="source_message_id")
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT session_id, seq, room_id, participant_id, display_name, text, ts, "
                "metadata_json FROM collaboration_messages WHERE session_id = ? "
                "AND CASE WHEN json_valid(metadata_json) "
                "THEN json_extract(metadata_json, '$.source_message_id') END = ?",
                (session_id, source_message_id),
            ).fetchone()
        return _message_from_row(row) if row else None

    def update_message_metadata(
        self,
        session_id: str,
        seq: int,
        metadata: dict[str, Any],
        *,
        merge: bool = True,
    ) -> dict[str, Any] | None:
        """Attach references/action receipts to an existing message.

        Message text and attribution stay append-only; only the optional
        structured envelope can be enriched as a chat line becomes a project
        object.  ``merge=True`` preserves unrelated channel metadata.
        """

        if not session_id or int(seq) < 1:
            return None
        session_id = require_cowork_id(session_id, label="session_id")
        patch = _normalize_message_metadata(metadata)
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT metadata_json FROM collaboration_messages WHERE session_id = ? AND seq = ?",
                (session_id, int(seq)),
            ).fetchone()
            if not row:
                return None
            current = _load(str(row[0] or "{}")) or {}
            updated = _merge_message_metadata(current, patch) if merge else patch
            conn.execute(
                "UPDATE collaboration_messages SET metadata_json = ? "
                "WHERE session_id = ? AND seq = ?",
                (_dump(updated, label="message metadata"), session_id, int(seq)),
            )
            result = conn.execute(
                "SELECT session_id, seq, room_id, participant_id, display_name, text, ts, "
                "metadata_json FROM collaboration_messages WHERE session_id = ? AND seq = ?",
                (session_id, int(seq)),
            ).fetchone()
        return _message_from_row(result) if result else None

    def messages_for_session(
        self,
        session_id: str,
        *,
        limit: int = 200,
        after_seq: int = 0,
    ) -> list[dict[str, Any]]:
        if not session_id:
            return []
        session_id = require_cowork_id(session_id, label="session_id")
        limit = max(1, min(2000, limit))
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT session_id, seq, room_id, participant_id, display_name, text, ts, "
                "metadata_json "
                "FROM collaboration_messages "
                "WHERE session_id = ? AND seq > ? ORDER BY seq DESC LIMIT ?",
                (session_id, int(after_seq), limit),
            ).fetchall()
        return [_message_from_row(row) for row in reversed(rows)]

    def search_messages(
        self,
        session_id: str,
        query: str,
        *,
        limit: int = 50,
    ) -> list[dict[str, Any]]:
        q = normalize_search_query(query)
        if not session_id or not q:
            return []
        session_id = require_cowork_id(session_id, label="session_id")
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT session_id, seq, room_id, participant_id, display_name, text, ts, "
                "metadata_json "
                "FROM collaboration_messages "
                "WHERE session_id = ? AND (lower(text) LIKE ? OR lower(metadata_json) LIKE ?) "
                "ORDER BY seq DESC LIMIT ?",
                (session_id, f"%{q}%", f"%{q}%", max(1, min(200, limit))),
            ).fetchall()
        return [_message_from_row(row) for row in rows]

    def record_receipt_for_room(
        self,
        room_id: str,
        *,
        message_id: str,
        participant_id: str,
        status: str,
        seq: int | None = None,
    ) -> dict[str, Any]:
        """Persist a monotonic delivery/read receipt in the canonical store."""
        room_id = require_cowork_id(room_id, label="room_id")
        message_id = require_cowork_id(message_id, label="message_id")
        participant_id = require_cowork_id(participant_id, label="participant_id")
        status = str(status or "").strip().lower()
        if status not in {"delivered", "read"}:
            raise ValueError("receipt status must be delivered or read")
        normalized_seq = int(seq) if seq is not None else None
        if normalized_seq is not None and normalized_seq < 1:
            raise ValueError("receipt seq must be >= 1")
        updated_at = _now()
        rank = {"delivered": 1, "read": 2}
        with self._lock, self._connect() as conn:
            existing = conn.execute(
                "SELECT status, seq, updated_at FROM collaboration_message_receipts "
                "WHERE room_id=? AND message_id=? AND participant_id=?",
                (room_id, message_id, participant_id),
            ).fetchone()
            effective_status = status
            effective_seq = normalized_seq
            if existing:
                # Keep both dimensions monotonic so delayed websocket frames
                # cannot make a member appear unread or move its cursor back.
                if rank.get(str(existing[0]), 0) >= rank[status]:
                    effective_status = str(existing[0])
                if existing[1] is not None:
                    effective_seq = max(int(existing[1]), normalized_seq or 0)
                if effective_status == str(existing[0]) and effective_seq == existing[1]:
                    return {
                        "room_id": room_id,
                        "message_id": message_id,
                        "participant_id": participant_id,
                        "status": effective_status,
                        "seq": existing[1],
                        "updated_at": str(existing[2]),
                    }
            conn.execute(
                "INSERT INTO collaboration_message_receipts "
                "(room_id,message_id,participant_id,status,seq,updated_at) VALUES (?,?,?,?,?,?) "
                "ON CONFLICT(room_id,message_id,participant_id) DO UPDATE SET "
                "status=excluded.status, seq=COALESCE(excluded.seq, collaboration_message_receipts.seq), "
                "updated_at=excluded.updated_at",
                (
                    room_id,
                    message_id,
                    participant_id,
                    effective_status,
                    effective_seq,
                    updated_at,
                ),
            )
        return {
            "room_id": room_id,
            "message_id": message_id,
            "participant_id": participant_id,
            "status": effective_status,
            "seq": effective_seq,
            "updated_at": updated_at,
        }
