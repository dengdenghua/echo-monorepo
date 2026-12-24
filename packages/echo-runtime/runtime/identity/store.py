"""SQLite WAL persistence for portable Echo Identity."""

from __future__ import annotations

import json
import sqlite3
import threading
from pathlib import Path
from typing import Any
from uuid import uuid4

from runtime.identity.models import (
    BINDING_TYPES,
    MEMBERSHIP_ROLES,
    PERSON_ROLE_TYPES,
    PORTABLE_IDENTITY_SCHEMA,
    SPACE_KINDS,
    EchoPerson,
    EchoSpace,
    IdentityBinding,
    IdentityContext,
    SpaceMembership,
    is_membership_active,
    utc_now_iso,
)
from runtime.platform.process.paths import app_paths

_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS echo_persons (
    person_id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    handle TEXT NOT NULL DEFAULT '',
    role_type TEXT NOT NULL DEFAULT 'adult',
    avatar_uri TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS echo_spaces (
    space_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'personal',
    owner_person_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS echo_space_memberships (
    space_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    guardian_person_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    expires_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (space_id, person_id)
);

CREATE TABLE IF NOT EXISTS echo_identity_bindings (
    binding_id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL,
    binding_type TEXT NOT NULL,
    external_id TEXT NOT NULL,
    issuer TEXT NOT NULL DEFAULT 'local',
    label TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    UNIQUE (binding_type, issuer, external_id)
);

CREATE INDEX IF NOT EXISTS idx_echo_memberships_person
    ON echo_space_memberships (person_id);
CREATE INDEX IF NOT EXISTS idx_echo_bindings_person
    ON echo_identity_bindings (person_id);
CREATE INDEX IF NOT EXISTS idx_echo_bindings_lookup
    ON echo_identity_bindings (binding_type, issuer, external_id);
"""


def _validate_choice(value: str, allowed: frozenset[str], field_name: str) -> str:
    clean = str(value or "").strip().lower()
    if clean not in allowed:
        raise ValueError(f"Invalid {field_name}: {value!r}; expected one of {sorted(allowed)}")
    return clean


def _loads_meta(raw: str | None) -> dict[str, Any]:
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else {}
    except (TypeError, ValueError):
        return {}


class EchoIdentityStore:
    """Device- and NAS-independent store for persons, spaces, memberships, and bindings."""

    def __init__(self, db_path: Path | str | None = None) -> None:
        self.db_path = Path(db_path) if db_path is not None else (app_paths().data_dir / "echo_identity.db")
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        with self._connect() as conn:
            conn.executescript(_SCHEMA_SQL)

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=10.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA foreign_keys=OFF")
        return conn

    # ── Persons ───────────────────────────────────────────────────────────────

    def upsert_person(
        self,
        *,
        person_id: str | None = None,
        display_name: str,
        handle: str = "",
        role_type: str = "adult",
        avatar_uri: str = "",
        status: str = "active",
        metadata: dict[str, Any] | None = None,
    ) -> EchoPerson:
        clean_name = " ".join(str(display_name or "").split()).strip()
        if not clean_name:
            raise ValueError("display_name is required")
        valid_role = _validate_choice(role_type, PERSON_ROLE_TYPES, "role_type")
        pid = (person_id or f"person_{uuid4().hex[:16]}").strip()
        now = utc_now_iso()
        meta = dict(metadata or {})
        with self._lock, self._connect() as conn:
            existing = conn.execute(
                "SELECT created_at FROM echo_persons WHERE person_id = ?",
                (pid,),
            ).fetchone()
            created_at = str(existing["created_at"]) if existing else now
            conn.execute(
                """
                INSERT INTO echo_persons
                    (person_id, display_name, handle, role_type, avatar_uri, status, created_at, updated_at, metadata_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(person_id) DO UPDATE SET
                    display_name = excluded.display_name,
                    handle = excluded.handle,
                    role_type = excluded.role_type,
                    avatar_uri = excluded.avatar_uri,
                    status = excluded.status,
                    updated_at = excluded.updated_at,
                    metadata_json = excluded.metadata_json
                """,
                (pid, clean_name, handle.strip(), valid_role, avatar_uri.strip(), status.strip() or "active", created_at, now, json.dumps(meta, ensure_ascii=False)),
            )
        return EchoPerson(
            person_id=pid,
            display_name=clean_name,
            handle=handle.strip(),
            role_type=valid_role,
            avatar_uri=avatar_uri.strip(),
            status=status.strip() or "active",
            created_at=created_at,
            updated_at=now,
            metadata=meta,
        )

    def get_person(self, person_id: str) -> EchoPerson | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM echo_persons WHERE person_id = ?",
                (str(person_id or "").strip(),),
            ).fetchone()
        return self._row_to_person(row) if row else None

    def list_persons(self, *, include_inactive: bool = False) -> list[EchoPerson]:
        sql = "SELECT * FROM echo_persons"
        if not include_inactive:
            sql += " WHERE status = 'active'"
        sql += " ORDER BY created_at ASC"
        with self._connect() as conn:
            rows = conn.execute(sql).fetchall()
        return [self._row_to_person(r) for r in rows]

    # ── Spaces & Memberships ─────────────────────────────────────────────────

    def create_space(
        self,
        *,
        space_id: str | None = None,
        name: str,
        kind: str = "personal",
        owner_person_id: str,
        metadata: dict[str, Any] | None = None,
    ) -> EchoSpace:
        clean_name = " ".join(str(name or "").split()).strip()
        if not clean_name:
            raise ValueError("space name is required")
        valid_kind = _validate_choice(kind, SPACE_KINDS, "kind")
        sid = (space_id or f"space_{uuid4().hex[:16]}").strip()
        owner_id = str(owner_person_id or "").strip()
        if not owner_id:
            raise ValueError("owner_person_id is required")
        now = utc_now_iso()
        meta = dict(metadata or {})
        with self._lock, self._connect() as conn:
            existing = conn.execute(
                "SELECT created_at FROM echo_spaces WHERE space_id = ?",
                (sid,),
            ).fetchone()
            created_at = str(existing["created_at"]) if existing else now
            conn.execute(
                """
                INSERT INTO echo_spaces (space_id, name, kind, owner_person_id, created_at, updated_at, metadata_json)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(space_id) DO UPDATE SET
                    name = excluded.name,
                    kind = excluded.kind,
                    owner_person_id = excluded.owner_person_id,
                    updated_at = excluded.updated_at,
                    metadata_json = excluded.metadata_json
                """,
                (sid, clean_name, valid_kind, owner_id, created_at, now, json.dumps(meta, ensure_ascii=False)),
            )
            conn.execute(
                """
                INSERT INTO echo_space_memberships
                    (space_id, person_id, role, guardian_person_id, status, expires_at, created_at, updated_at)
                VALUES (?, ?, 'owner', '', 'active', '', ?, ?)
                ON CONFLICT(space_id, person_id) DO UPDATE SET
                    role = 'owner',
                    status = 'active',
                    updated_at = excluded.updated_at
                """,
                (sid, owner_id, now, now),
            )
        return EchoSpace(
            space_id=sid,
            name=clean_name,
            kind=valid_kind,
            owner_person_id=owner_id,
            created_at=created_at,
            updated_at=now,
            metadata=meta,
        )

    def get_space(self, space_id: str) -> EchoSpace | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM echo_spaces WHERE space_id = ?",
                (str(space_id or "").strip(),),
            ).fetchone()
        return self._row_to_space(row) if row else None

    def list_spaces(self, *, person_id: str | None = None) -> list[EchoSpace]:
        with self._connect() as conn:
            if person_id:
                rows = conn.execute(
                    """
                    SELECT s.* FROM echo_spaces s
                    JOIN echo_space_memberships m ON m.space_id = s.space_id
                    WHERE m.person_id = ? AND m.status = 'active'
                    ORDER BY s.created_at ASC
                    """,
                    (person_id.strip(),),
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM echo_spaces ORDER BY created_at ASC").fetchall()
        return [self._row_to_space(r) for r in rows]

    def set_membership(
        self,
        *,
        space_id: str,
        person_id: str,
        role: str = "member",
        guardian_person_id: str = "",
        status: str = "active",
        expires_at: str = "",
    ) -> SpaceMembership:
        sid = str(space_id or "").strip()
        pid = str(person_id or "").strip()
        if not sid or not pid:
            raise ValueError("space_id and person_id are required")
        valid_role = _validate_choice(role, MEMBERSHIP_ROLES, "role")
        now = utc_now_iso()
        with self._lock, self._connect() as conn:
            existing = conn.execute(
                "SELECT created_at FROM echo_space_memberships WHERE space_id = ? AND person_id = ?",
                (sid, pid),
            ).fetchone()
            created_at = str(existing["created_at"]) if existing else now
            conn.execute(
                """
                INSERT INTO echo_space_memberships
                    (space_id, person_id, role, guardian_person_id, status, expires_at, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(space_id, person_id) DO UPDATE SET
                    role = excluded.role,
                    guardian_person_id = excluded.guardian_person_id,
                    status = excluded.status,
                    expires_at = excluded.expires_at,
                    updated_at = excluded.updated_at
                """,
                (sid, pid, valid_role, guardian_person_id.strip(), status.strip() or "active", expires_at.strip(), created_at, now),
            )
        return SpaceMembership(
            space_id=sid,
            person_id=pid,
            role=valid_role,
            guardian_person_id=guardian_person_id.strip(),
            status=status.strip() or "active",
            expires_at=expires_at.strip(),
            created_at=created_at,
            updated_at=now,
        )

    def remove_membership(self, space_id: str, person_id: str) -> bool:
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM echo_space_memberships WHERE space_id = ? AND person_id = ?",
                (str(space_id or "").strip(), str(person_id or "").strip()),
            )
        return cur.rowcount > 0

    def list_memberships(
        self,
        *,
        space_id: str | None = None,
        person_id: str | None = None,
        only_active: bool = False,
    ) -> list[SpaceMembership]:
        clauses: list[str] = []
        params: list[Any] = []
        if space_id:
            clauses.append("space_id = ?")
            params.append(space_id.strip())
        if person_id:
            clauses.append("person_id = ?")
            params.append(person_id.strip())
        sql = "SELECT * FROM echo_space_memberships"
        if clauses:
            sql += " WHERE " + " AND ".join(clauses)
        sql += " ORDER BY created_at ASC"
        with self._connect() as conn:
            rows = conn.execute(sql, tuple(params)).fetchall()
        items = [self._row_to_membership(r) for r in rows]
        if only_active:
            now = utc_now_iso()
            return [m for m in items if is_membership_active(m, now)]
        return items

    # ── Bindings ─────────────────────────────────────────────────────────────

    def bind_identity(
        self,
        *,
        person_id: str,
        binding_type: str,
        external_id: str,
        issuer: str = "local",
        label: str = "",
        metadata: dict[str, Any] | None = None,
    ) -> IdentityBinding:
        pid = str(person_id or "").strip()
        ext = str(external_id or "").strip()
        if not pid or not ext:
            raise ValueError("person_id and external_id are required")
        valid_type = _validate_choice(binding_type, BINDING_TYPES, "binding_type")
        iss = (issuer or "local").strip()
        now = utc_now_iso()
        meta = dict(metadata or {})
        with self._lock, self._connect() as conn:
            existing = conn.execute(
                "SELECT binding_id, created_at FROM echo_identity_bindings WHERE binding_type = ? AND issuer = ? AND external_id = ?",
                (valid_type, iss, ext),
            ).fetchone()
            bid = str(existing["binding_id"]) if existing else f"bind_{uuid4().hex[:16]}"
            created_at = str(existing["created_at"]) if existing else now
            conn.execute(
                """
                INSERT INTO echo_identity_bindings
                    (binding_id, person_id, binding_type, external_id, issuer, label, status, created_at, updated_at, metadata_json)
                VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
                ON CONFLICT(binding_type, issuer, external_id) DO UPDATE SET
                    person_id = excluded.person_id,
                    label = excluded.label,
                    status = 'active',
                    updated_at = excluded.updated_at,
                    metadata_json = excluded.metadata_json
                """,
                (bid, pid, valid_type, ext, iss, label.strip(), created_at, now, json.dumps(meta, ensure_ascii=False)),
            )
        return IdentityBinding(
            binding_id=bid,
            person_id=pid,
            binding_type=valid_type,
            external_id=ext,
            issuer=iss,
            label=label.strip(),
            status="active",
            created_at=created_at,
            updated_at=now,
            metadata=meta,
        )

    def revoke_binding(
        self,
        *,
        binding_id: str | None = None,
        binding_type: str | None = None,
        external_id: str | None = None,
        issuer: str = "local",
    ) -> bool:
        with self._lock, self._connect() as conn:
            if binding_id:
                cur = conn.execute(
                    "UPDATE echo_identity_bindings SET status = 'revoked', updated_at = ? WHERE binding_id = ?",
                    (utc_now_iso(), binding_id.strip()),
                )
            elif binding_type and external_id:
                cur = conn.execute(
                    "UPDATE echo_identity_bindings SET status = 'revoked', updated_at = ? WHERE binding_type = ? AND issuer = ? AND external_id = ?",
                    (utc_now_iso(), binding_type.strip().lower(), (issuer or "local").strip(), external_id.strip()),
                )
            else:
                return False
        return cur.rowcount > 0

    def find_binding(
        self,
        *,
        binding_type: str,
        external_id: str,
        issuer: str = "local",
    ) -> IdentityBinding | None:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT * FROM echo_identity_bindings
                WHERE binding_type = ? AND issuer = ? AND external_id = ? AND status = 'active'
                """,
                (binding_type.strip().lower(), (issuer or "local").strip(), external_id.strip()),
            ).fetchone()
        return self._row_to_binding(row) if row else None

    def list_bindings(self, person_id: str, *, include_revoked: bool = False) -> list[IdentityBinding]:
        sql = "SELECT * FROM echo_identity_bindings WHERE person_id = ?"
        if not include_revoked:
            sql += " AND status = 'active'"
        sql += " ORDER BY created_at ASC"
        with self._connect() as conn:
            rows = conn.execute(sql, (person_id.strip(),)).fetchall()
        return [self._row_to_binding(r) for r in rows]

    # ── Resolution & Portable Backup ─────────────────────────────────────────

    def ensure_personal_identity(
        self,
        actor_id: str,
        *,
        display_name: str = "",
        tenant_id: str = "",
    ) -> IdentityContext:
        clean_actor = (actor_id or "local-user").strip()
        binding = self.find_binding(binding_type="agent_actor", external_id=clean_actor, issuer=tenant_id or "local")
        if binding is None:
            person_id = f"person_{clean_actor}" if len(clean_actor) <= 32 else f"person_{uuid4().hex[:16]}"
            person = self.get_person(person_id) or self.upsert_person(
                person_id=person_id,
                display_name=display_name or clean_actor,
                handle=clean_actor,
                role_type="adult",
            )
            self.bind_identity(
                person_id=person.person_id,
                binding_type="agent_actor",
                external_id=clean_actor,
                issuer=tenant_id or "local",
                label=clean_actor,
            )
            personal_space_id = f"space_personal_{person.person_id}"
            if self.get_space(personal_space_id) is None:
                self.create_space(
                    space_id=personal_space_id,
                    name=f"{person.display_name} Personal",
                    kind="personal",
                    owner_person_id=person.person_id,
                )
        else:
            person = self.get_person(binding.person_id)
            if person is None:
                raise RuntimeError(f"Dangling identity binding for person_id={binding.person_id}")
        return self.build_context(person.person_id, tenant_id=tenant_id, actor_id=clean_actor)

    def resolve_identity_context(
        self,
        *,
        person_id: str | None = None,
        binding_type: str | None = None,
        external_id: str | None = None,
        issuer: str = "local",
        tenant_id: str = "",
        actor_id: str = "",
    ) -> IdentityContext | None:
        resolved_pid = (person_id or "").strip()
        if not resolved_pid and binding_type and external_id:
            found = self.find_binding(binding_type=binding_type, external_id=external_id, issuer=issuer)
            resolved_pid = found.person_id if found else ""
        if not resolved_pid:
            return None
        return self.build_context(resolved_pid, tenant_id=tenant_id, actor_id=actor_id)

    def build_context(self, person_id: str, *, tenant_id: str = "", actor_id: str = "") -> IdentityContext:
        person = self.get_person(person_id)
        if person is None:
            raise KeyError(f"Unknown person_id: {person_id}")
        memberships = tuple(self.list_memberships(person_id=person.person_id, only_active=True))
        space_ids = {m.space_id for m in memberships}
        spaces = tuple(s for s in self.list_spaces() if s.space_id in space_ids)
        bindings = tuple(self.list_bindings(person.person_id))
        return IdentityContext(
            person=person,
            memberships=memberships,
            spaces=spaces,
            bindings=bindings,
            tenant_id=tenant_id,
            actor_id=actor_id or person.handle or person.person_id,
        )

    def export_portable_identity(self, person_id: str) -> dict[str, Any]:
        ctx = self.build_context(person_id)
        return {
            "schema": PORTABLE_IDENTITY_SCHEMA,
            "exported_at": utc_now_iso(),
            "person": ctx.person.to_dict(),
            "spaces": [s.to_dict() for s in ctx.spaces],
            "memberships": [m.to_dict() for m in ctx.memberships],
            "bindings": [b.to_dict() for b in ctx.bindings],
        }

    def import_portable_identity(self, bundle: dict[str, Any]) -> IdentityContext:
        if not isinstance(bundle, dict) or bundle.get("schema") != PORTABLE_IDENTITY_SCHEMA:
            raise ValueError(f"Unsupported portable identity schema; expected {PORTABLE_IDENTITY_SCHEMA}")
        p = bundle.get("person")
        if not isinstance(p, dict) or not p.get("person_id"):
            raise ValueError("Portable identity bundle missing person.person_id")
        person = self.upsert_person(
            person_id=str(p["person_id"]),
            display_name=str(p.get("display_name") or p["person_id"]),
            handle=str(p.get("handle") or ""),
            role_type=str(p.get("role_type") or "adult"),
            avatar_uri=str(p.get("avatar_uri") or ""),
            status=str(p.get("status") or "active"),
            metadata=p.get("metadata") if isinstance(p.get("metadata"), dict) else {},
        )
        for s in bundle.get("spaces") or []:
            if isinstance(s, dict) and s.get("space_id") and s.get("name"):
                self.create_space(
                    space_id=str(s["space_id"]),
                    name=str(s["name"]),
                    kind=str(s.get("kind") or "personal"),
                    owner_person_id=str(s.get("owner_person_id") or person.person_id),
                    metadata=s.get("metadata") if isinstance(s.get("metadata"), dict) else {},
                )
        for m in bundle.get("memberships") or []:
            if isinstance(m, dict) and m.get("space_id") and m.get("person_id"):
                self.set_membership(
                    space_id=str(m["space_id"]),
                    person_id=str(m["person_id"]),
                    role=str(m.get("role") or "member"),
                    guardian_person_id=str(m.get("guardian_person_id") or ""),
                    status=str(m.get("status") or "active"),
                    expires_at=str(m.get("expires_at") or ""),
                )
        for b in bundle.get("bindings") or []:
            if isinstance(b, dict) and b.get("binding_type") and b.get("external_id"):
                self.bind_identity(
                    person_id=person.person_id,
                    binding_type=str(b["binding_type"]),
                    external_id=str(b["external_id"]),
                    issuer=str(b.get("issuer") or "local"),
                    label=str(b.get("label") or ""),
                    metadata=b.get("metadata") if isinstance(b.get("metadata"), dict) else {},
                )
        return self.build_context(person.person_id)

    # ── Row Converters ───────────────────────────────────────────────────────

    @staticmethod
    def _row_to_person(row: sqlite3.Row) -> EchoPerson:
        return EchoPerson(
            person_id=str(row["person_id"]),
            display_name=str(row["display_name"]),
            handle=str(row["handle"]),
            role_type=str(row["role_type"]),
            avatar_uri=str(row["avatar_uri"]),
            status=str(row["status"]),
            created_at=str(row["created_at"]),
            updated_at=str(row["updated_at"]),
            metadata=_loads_meta(row["metadata_json"]),
        )

    @staticmethod
    def _row_to_space(row: sqlite3.Row) -> EchoSpace:
        return EchoSpace(
            space_id=str(row["space_id"]),
            name=str(row["name"]),
            kind=str(row["kind"]),
            owner_person_id=str(row["owner_person_id"]),
            created_at=str(row["created_at"]),
            updated_at=str(row["updated_at"]),
            metadata=_loads_meta(row["metadata_json"]),
        )

    @staticmethod
    def _row_to_membership(row: sqlite3.Row) -> SpaceMembership:
        return SpaceMembership(
            space_id=str(row["space_id"]),
            person_id=str(row["person_id"]),
            role=str(row["role"]),
            guardian_person_id=str(row["guardian_person_id"]),
            status=str(row["status"]),
            expires_at=str(row["expires_at"]),
            created_at=str(row["created_at"]),
            updated_at=str(row["updated_at"]),
        )

    @staticmethod
    def _row_to_binding(row: sqlite3.Row) -> IdentityBinding:
        return IdentityBinding(
            binding_id=str(row["binding_id"]),
            person_id=str(row["person_id"]),
            binding_type=str(row["binding_type"]),
            external_id=str(row["external_id"]),
            issuer=str(row["issuer"]),
            label=str(row["label"]),
            status=str(row["status"]),
            created_at=str(row["created_at"]),
            updated_at=str(row["updated_at"]),
            metadata=_loads_meta(row["metadata_json"]),
        )


_DEFAULT_STORE_LOCK = threading.Lock()
_DEFAULT_STORE: EchoIdentityStore | None = None
_DEFAULT_STORE_PATH: Path | None = None


def get_default_identity_store() -> EchoIdentityStore:
    global _DEFAULT_STORE, _DEFAULT_STORE_PATH
    expected_path = app_paths().data_dir / "echo_identity.db"
    with _DEFAULT_STORE_LOCK:
        if _DEFAULT_STORE is None or expected_path != _DEFAULT_STORE_PATH:
            _DEFAULT_STORE = EchoIdentityStore(expected_path)
            _DEFAULT_STORE_PATH = expected_path
        return _DEFAULT_STORE


__all__ = ["EchoIdentityStore", "get_default_identity_store"]
