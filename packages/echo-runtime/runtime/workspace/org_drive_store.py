"""Enterprise Cloud Drive SQLite persistence + built-in storage path helpers."""

from __future__ import annotations

import re
import sqlite3
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Literal
from uuid import uuid4

from runtime.platform.io.sqlite import connect_closing
from runtime.platform.io.sqlite_schema import Migration, migrate
from runtime.workspace.crypto import decrypt_options, encrypt_options, redact_options
from runtime.workspace.model import VALID_MOUNT_TYPES, MountType

DriveScope = Literal["shared", "department", "channel"]
VALID_DRIVE_SCOPES = frozenset({"shared", "department", "channel"})

_WINDOWS_DRIVE_RE = re.compile(r"^[A-Za-z]:")


def sanitize_drive_rel_path(raw: str | None) -> str:
    """Normalize a relative drive path and reject any traversal attempt."""
    cleaned = (raw or "").strip().replace("\\", "/")
    while cleaned.startswith("/"):
        cleaned = cleaned.lstrip("/")
    if not cleaned:
        return ""
    if "\x00" in cleaned or _WINDOWS_DRIVE_RE.match(cleaned):
        raise ValueError("invalid drive path")
    parts: list[str] = []
    for part in cleaned.split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            raise ValueError("path traversal is not allowed")
        parts.append(part)
    return "/".join(parts)


@dataclass
class OrgDriveMount:
    """External or secondary storage mount attached to an organization drive."""

    id: str
    org_id: str
    name: str
    mount_type: MountType
    mount_target: str
    mount_options: dict[str, Any] = field(default_factory=dict)
    scope: DriveScope = "shared"
    department_id: str | None = None
    channel_id: str | None = None
    last_status: str = ""
    last_detail: str = ""
    last_checked_at: float = 0.0
    created_by: str = ""
    created_at: float = 0.0
    updated_at: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    def to_public_dict(self) -> dict[str, Any]:
        out = self.to_dict()
        out["mount_options"], out["secrets_set"] = redact_options(self.mount_options)
        return out


@dataclass
class OrgDriveFileMeta:
    """Uploader and size metadata for files stored inside an organization drive."""

    org_id: str
    drive_id: str
    space: DriveScope
    scope_id: str
    rel_path: str
    uploaded_by: str = ""
    size: int = 0
    updated_at: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


_SCHEMA_V1 = """
CREATE TABLE IF NOT EXISTS org_drive_mounts (
    id              TEXT PRIMARY KEY,
    org_id          TEXT NOT NULL,
    name            TEXT NOT NULL,
    mount_type      TEXT NOT NULL,
    mount_target    TEXT NOT NULL,
    mount_options   TEXT NOT NULL DEFAULT '{}',
    scope           TEXT NOT NULL DEFAULT 'shared',
    department_id   TEXT,
    channel_id      TEXT,
    last_status     TEXT NOT NULL DEFAULT '',
    last_detail     TEXT NOT NULL DEFAULT '',
    last_checked_at REAL NOT NULL DEFAULT 0.0,
    created_by      TEXT NOT NULL DEFAULT '',
    created_at      REAL NOT NULL,
    updated_at      REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS org_drive_files (
    org_id      TEXT NOT NULL,
    drive_id    TEXT NOT NULL,
    space       TEXT NOT NULL,
    scope_id    TEXT NOT NULL DEFAULT '',
    rel_path    TEXT NOT NULL,
    uploaded_by TEXT NOT NULL DEFAULT '',
    size        INTEGER NOT NULL DEFAULT 0,
    updated_at  REAL NOT NULL,
    PRIMARY KEY (org_id, drive_id, space, scope_id, rel_path)
);
CREATE INDEX IF NOT EXISTS idx_org_drive_mounts_org ON org_drive_mounts(org_id);
CREATE INDEX IF NOT EXISTS idx_org_drive_files_lookup ON org_drive_files(org_id, drive_id, space, scope_id);
"""

_SCHEMA_V2 = """
CREATE TABLE IF NOT EXISTS org_drive_versions (
    version_id  TEXT PRIMARY KEY,
    org_id      TEXT NOT NULL,
    drive_id    TEXT NOT NULL,
    space       TEXT NOT NULL,
    scope_id    TEXT NOT NULL DEFAULT '',
    rel_path    TEXT NOT NULL,
    version_num INTEGER NOT NULL,
    size        INTEGER NOT NULL DEFAULT 0,
    sha256      TEXT NOT NULL DEFAULT '',
    uploaded_by TEXT NOT NULL DEFAULT '',
    storage_rel TEXT NOT NULL,
    created_at  REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_org_drive_versions_lookup
    ON org_drive_versions(org_id, drive_id, space, scope_id, rel_path, version_num);

CREATE TABLE IF NOT EXISTS org_drive_trash (
    trash_id          TEXT PRIMARY KEY,
    org_id            TEXT NOT NULL,
    drive_id          TEXT NOT NULL,
    space             TEXT NOT NULL,
    scope_id          TEXT NOT NULL DEFAULT '',
    rel_path          TEXT NOT NULL,
    is_dir            INTEGER NOT NULL DEFAULT 0,
    size              INTEGER NOT NULL DEFAULT 0,
    deleted_by        TEXT NOT NULL DEFAULT '',
    original_uploader TEXT NOT NULL DEFAULT '',
    storage_rel       TEXT NOT NULL,
    deleted_at        REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_org_drive_trash_org
    ON org_drive_trash(org_id, deleted_at);

CREATE TABLE IF NOT EXISTS org_drive_shares (
    token          TEXT PRIMARY KEY,
    org_id         TEXT NOT NULL,
    drive_id       TEXT NOT NULL,
    space          TEXT NOT NULL,
    scope_id       TEXT NOT NULL DEFAULT '',
    rel_path       TEXT NOT NULL,
    created_by     TEXT NOT NULL DEFAULT '',
    password_hash  TEXT NOT NULL DEFAULT '',
    max_downloads  INTEGER NOT NULL DEFAULT 0,
    download_count INTEGER NOT NULL DEFAULT 0,
    expires_at     REAL NOT NULL DEFAULT 0.0,
    revoked_at     REAL NOT NULL DEFAULT 0.0,
    created_at     REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_org_drive_shares_org
    ON org_drive_shares(org_id, created_at);

CREATE TABLE IF NOT EXISTS org_drive_index (
    org_id       TEXT NOT NULL,
    drive_id     TEXT NOT NULL,
    space        TEXT NOT NULL,
    scope_id     TEXT NOT NULL DEFAULT '',
    rel_path     TEXT NOT NULL,
    file_name    TEXT NOT NULL,
    mime_type    TEXT NOT NULL DEFAULT '',
    content_text TEXT NOT NULL DEFAULT '',
    indexed_at   REAL NOT NULL,
    PRIMARY KEY (org_id, drive_id, space, scope_id, rel_path)
);
CREATE INDEX IF NOT EXISTS idx_org_drive_index_org_scope
    ON org_drive_index(org_id, space, scope_id);
"""

_SCHEMA_V3 = """
CREATE TABLE IF NOT EXISTS org_drive_chunks (
    org_id     TEXT NOT NULL,
    drive_id   TEXT NOT NULL,
    space      TEXT NOT NULL,
    scope_id   TEXT NOT NULL DEFAULT '',
    rel_path   TEXT NOT NULL,
    chunk_idx  INTEGER NOT NULL,
    chunk_text TEXT NOT NULL,
    vec_model  TEXT NOT NULL DEFAULT 'local-ngram-v1',
    vec_blob   BLOB NOT NULL,
    indexed_at REAL NOT NULL,
    PRIMARY KEY (org_id, drive_id, space, scope_id, rel_path, chunk_idx)
);
CREATE INDEX IF NOT EXISTS idx_org_drive_chunks_org_scope
    ON org_drive_chunks(org_id, space, scope_id);
"""

_MIGRATIONS = (
    Migration(1, _SCHEMA_V1),
    Migration(2, _SCHEMA_V2),
    Migration(3, _SCHEMA_V3),
)


def _default_paths() -> tuple[Path, Path]:
    from runtime.platform.process.paths import app_paths

    data = app_paths().data_dir
    return data / "org_drive.db", data / "org_drive"


def _mount_from_row(row: tuple[Any, ...]) -> OrgDriveMount:
    dept = row[7]
    chan = row[8]
    raw_scope = str(row[6] or "shared")
    scope: DriveScope = raw_scope if raw_scope in VALID_DRIVE_SCOPES else "shared"  # type: ignore[assignment]
    raw_mt = str(row[3] or "local")
    mount_type: MountType = raw_mt if raw_mt in VALID_MOUNT_TYPES else "local"  # type: ignore[assignment]
    return OrgDriveMount(
        id=str(row[0]),
        org_id=str(row[1]),
        name=str(row[2]),
        mount_type=mount_type,
        mount_target=str(row[4]),
        mount_options=decrypt_options(str(row[5] or "{}")),
        scope=scope,
        department_id=str(dept) if dept else None,
        channel_id=str(chan) if chan else None,
        last_status=str(row[9] or ""),
        last_detail=str(row[10] or ""),
        last_checked_at=float(row[11] or 0.0),
        created_by=str(row[12] or ""),
        created_at=float(row[13] or 0.0),
        updated_at=float(row[14] or 0.0),
    )


def _meta_from_row(row: tuple[Any, ...]) -> OrgDriveFileMeta:
    raw_space = str(row[2] or "shared")
    space: DriveScope = raw_space if raw_space in VALID_DRIVE_SCOPES else "shared"  # type: ignore[assignment]
    return OrgDriveFileMeta(
        org_id=str(row[0]),
        drive_id=str(row[1]),
        space=space,
        scope_id=str(row[3] or ""),
        rel_path=str(row[4]),
        uploaded_by=str(row[5] or ""),
        size=int(row[6] or 0),
        updated_at=float(row[7] or 0.0),
    )


class OrgDriveStore:
    """SQLite-backed persistence for enterprise cloud drive mounts and file metadata."""

    def __init__(
        self,
        *,
        db_path: Path | str | None = None,
        drive_root: Path | str | None = None,
    ) -> None:
        default_db, default_root = _default_paths()
        self._db = Path(db_path) if db_path else default_db
        self._root = Path(drive_root) if drive_root else default_root
        self._db.parent.mkdir(parents=True, exist_ok=True)
        self._root.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        with self._lock, self._connect() as conn:
            migrate(conn, _MIGRATIONS, name="org_drive")

    @property
    def db_path(self) -> Path:
        return self._db

    @property
    def drive_root(self) -> Path:
        return self._root

    def _connect(self) -> sqlite3.Connection:
        conn = connect_closing(str(self._db), timeout=10.0)
        conn.execute("PRAGMA journal_mode=WAL")
        return conn

    def connect(self) -> sqlite3.Connection:
        """Open a short-lived WAL-enabled connection to ``org_drive.db``."""
        return self._connect()

    @contextmanager
    def write_transaction(
        self, conn: sqlite3.Connection | None = None
    ) -> Iterator[sqlite3.Connection]:
        """Join the file publication transaction when updating its metadata and index."""
        if conn is not None:
            yield conn
            return
        with self._lock, self._connect() as db:
            yield db

    @property
    def lock(self) -> threading.Lock:
        """Return the store mutex guarding SQLite write transactions."""
        return self._lock

    def builtin_root(self, org_id: str) -> Path:
        """Return (and lazily initialize) the local enterprise drive root for ``org_id``."""
        safe_org = re.sub(r"[^A-Za-z0-9_.-]+", "_", (org_id or "").strip())
        if not safe_org:
            raise ValueError("org_id is required")
        base = (self._root / safe_org).resolve()
        for sub in ("shared", "departments", "channels"):
            (base / sub).mkdir(parents=True, exist_ok=True)
        return base

    def create_mount(
        self,
        org_id: str,
        *,
        name: str,
        mount_type: str,
        mount_target: str,
        mount_options: dict[str, Any] | None = None,
        scope: str = "shared",
        department_id: str | None = None,
        channel_id: str | None = None,
        created_by: str = "",
        mount_id: str | None = None,
    ) -> OrgDriveMount:
        clean_name = (name or "").strip()
        if not clean_name:
            raise ValueError("name is required")
        clean_type = (mount_type or "").strip().lower()
        if clean_type not in VALID_MOUNT_TYPES:
            raise ValueError(f"unsupported mount_type {mount_type!r}")
        clean_target = (mount_target or "").strip()
        if not clean_target:
            raise ValueError("mount_target is required")
        clean_scope = (scope or "shared").strip().lower()
        if clean_scope not in VALID_DRIVE_SCOPES:
            raise ValueError(f"invalid drive scope {scope!r}")
        clean_dept = (department_id or "").strip() or None
        clean_chan = (channel_id or "").strip() or None
        if clean_scope == "department" and not clean_dept:
            raise ValueError("department_id is required for department scope")
        if clean_scope == "channel" and not clean_chan:
            raise ValueError("channel_id is required for channel scope")

        mid = mount_id or f"drv_{uuid4().hex[:12]}"
        encrypted_opts = encrypt_options(dict(mount_options or {}))
        now = time.time()
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO org_drive_mounts ("
                "id, org_id, name, mount_type, mount_target, mount_options, "
                "scope, department_id, channel_id, last_status, last_detail, "
                "last_checked_at, created_by, created_at, updated_at"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', 0.0, ?, ?, ?)",
                (
                    mid,
                    org_id,
                    clean_name,
                    clean_type,
                    clean_target,
                    encrypted_opts,
                    clean_scope,
                    clean_dept,
                    clean_chan,
                    created_by,
                    now,
                    now,
                ),
            )
            row = conn.execute(
                "SELECT id, org_id, name, mount_type, mount_target, mount_options, "
                "scope, department_id, channel_id, last_status, last_detail, "
                "last_checked_at, created_by, created_at, updated_at "
                "FROM org_drive_mounts WHERE id=? AND org_id=?",
                (mid, org_id),
            ).fetchone()
        assert row is not None
        return _mount_from_row(row)

    def list_mounts(self, org_id: str) -> list[OrgDriveMount]:
        if not org_id:
            return []
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT id, org_id, name, mount_type, mount_target, mount_options, "
                "scope, department_id, channel_id, last_status, last_detail, "
                "last_checked_at, created_by, created_at, updated_at "
                "FROM org_drive_mounts WHERE org_id=? ORDER BY created_at ASC, id ASC",
                (org_id,),
            ).fetchall()
        return [_mount_from_row(r) for r in rows]

    def get_mount(self, org_id: str, mount_id: str) -> OrgDriveMount | None:
        if not org_id or not mount_id:
            return None
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT id, org_id, name, mount_type, mount_target, mount_options, "
                "scope, department_id, channel_id, last_status, last_detail, "
                "last_checked_at, created_by, created_at, updated_at "
                "FROM org_drive_mounts WHERE id=? AND org_id=?",
                (mount_id, org_id),
            ).fetchone()
        return _mount_from_row(row) if row else None

    def record_mount_health(
        self, org_id: str, mount_id: str, *, status: str, detail: str
    ) -> OrgDriveMount | None:
        now = time.time()
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                "UPDATE org_drive_mounts SET last_status=?, last_detail=?, "
                "last_checked_at=?, updated_at=? WHERE id=? AND org_id=?",
                (status[:32], detail[:500], now, now, mount_id, org_id),
            )
            if cur.rowcount == 0:
                return None
            row = conn.execute(
                "SELECT id, org_id, name, mount_type, mount_target, mount_options, "
                "scope, department_id, channel_id, last_status, last_detail, "
                "last_checked_at, created_by, created_at, updated_at "
                "FROM org_drive_mounts WHERE id=? AND org_id=?",
                (mount_id, org_id),
            ).fetchone()
        return _mount_from_row(row) if row else None

    def delete_mount(self, org_id: str, mount_id: str) -> bool:
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM org_drive_mounts WHERE id=? AND org_id=?",
                (mount_id, org_id),
            )
        return cur.rowcount > 0

    def upsert_file_meta(
        self,
        org_id: str,
        *,
        drive_id: str,
        space: DriveScope,
        scope_id: str,
        rel_path: str,
        uploaded_by: str,
        size: int,
        conn: sqlite3.Connection | None = None,
    ) -> OrgDriveFileMeta:
        clean_path = sanitize_drive_rel_path(rel_path)
        now = time.time()
        with self.write_transaction(conn) as conn:
            conn.execute(
                "INSERT INTO org_drive_files ("
                "org_id, drive_id, space, scope_id, rel_path, uploaded_by, size, updated_at"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(org_id, drive_id, space, scope_id, rel_path) DO UPDATE SET "
                "uploaded_by=excluded.uploaded_by, size=excluded.size, updated_at=excluded.updated_at",
                (org_id, drive_id, space, scope_id, clean_path, uploaded_by, int(size), now),
            )
        return OrgDriveFileMeta(
            org_id=org_id,
            drive_id=drive_id,
            space=space,
            scope_id=scope_id,
            rel_path=clean_path,
            uploaded_by=uploaded_by,
            size=int(size),
            updated_at=now,
        )

    def get_file_meta(
        self, org_id: str, *, drive_id: str, space: str, scope_id: str, rel_path: str
    ) -> OrgDriveFileMeta | None:
        clean_path = sanitize_drive_rel_path(rel_path)
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT org_id, drive_id, space, scope_id, rel_path, uploaded_by, size, updated_at "
                "FROM org_drive_files WHERE org_id=? AND drive_id=? AND space=? AND scope_id=? AND rel_path=?",
                (org_id, drive_id, space, scope_id, clean_path),
            ).fetchone()
        return _meta_from_row(row) if row else None

    def list_file_meta(
        self, org_id: str, *, drive_id: str, space: str, scope_id: str
    ) -> dict[str, OrgDriveFileMeta]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT org_id, drive_id, space, scope_id, rel_path, uploaded_by, size, updated_at "
                "FROM org_drive_files WHERE org_id=? AND drive_id=? AND space=? AND scope_id=?",
                (org_id, drive_id, space, scope_id),
            ).fetchall()
        out: dict[str, OrgDriveFileMeta] = {}
        for r in rows:
            meta = _meta_from_row(r)
            out[meta.rel_path] = meta
        return out

    def delete_file_meta(
        self, org_id: str, *, drive_id: str, space: str, scope_id: str, rel_path: str
    ) -> None:
        clean_path = sanitize_drive_rel_path(rel_path)
        prefix = f"{clean_path}/" if clean_path else ""
        with self._lock, self._connect() as conn:
            conn.execute(
                "DELETE FROM org_drive_files "
                "WHERE org_id=? AND drive_id=? AND space=? AND scope_id=? "
                "AND (rel_path=? OR rel_path LIKE ?)",
                (org_id, drive_id, space, scope_id, clean_path, f"{prefix}%"),
            )

    def rename_file_meta(
        self,
        org_id: str,
        *,
        drive_id: str,
        space: str,
        scope_id: str,
        old_rel_path: str,
        new_rel_path: str,
        conn: sqlite3.Connection | None = None,
    ) -> None:
        old_clean = sanitize_drive_rel_path(old_rel_path)
        new_clean = sanitize_drive_rel_path(new_rel_path)
        if not old_clean or not new_clean or old_clean == new_clean:
            return
        old_prefix = f"{old_clean}/"
        now = time.time()
        with self.write_transaction(conn) as conn:
            rows = conn.execute(
                "SELECT rel_path FROM org_drive_files "
                "WHERE org_id=? AND drive_id=? AND space=? AND scope_id=? "
                "AND (rel_path=? OR instr(rel_path, ?)=1)",
                (org_id, drive_id, space, scope_id, old_clean, old_prefix),
            ).fetchall()
            for (rel_item,) in rows:
                rel_str = str(rel_item)
                if rel_str == old_clean:
                    target_rel = new_clean
                else:
                    suffix = rel_str[len(old_prefix) :]
                    target_rel = f"{new_clean}/{suffix}"
                conn.execute(
                    "UPDATE org_drive_files SET rel_path=?, updated_at=? "
                    "WHERE org_id=? AND drive_id=? AND space=? AND scope_id=? AND rel_path=?",
                    (target_rel, now, org_id, drive_id, space, scope_id, rel_str),
                )
                # Keep version ids stable for open editors. A deleted destination
                # may still have retained versions, so do not reuse its numbers.
                key = (org_id, drive_id, space, scope_id)
                offset = conn.execute(
                    "SELECT COALESCE(MAX(version_num), 0) FROM org_drive_versions "
                    "WHERE org_id=? AND drive_id=? AND space=? AND scope_id=? AND rel_path=?",
                    (*key, target_rel),
                ).fetchone()[0]
                conn.execute(
                    "UPDATE org_drive_versions SET rel_path=?, version_num=version_num+? "
                    "WHERE org_id=? AND drive_id=? AND space=? AND scope_id=? AND rel_path=?",
                    (target_rel, offset, *key, rel_str),
                )


__all__ = [
    "DriveScope",
    "OrgDriveFileMeta",
    "OrgDriveMount",
    "OrgDriveStore",
    "VALID_DRIVE_SCOPES",
    "sanitize_drive_rel_path",
]
