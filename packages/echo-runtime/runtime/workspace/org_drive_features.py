"""Enterprise Cloud Drive v2 features: versions, trash, shares, and search facade."""

from __future__ import annotations

import hashlib
import hmac
import logging
import os
import secrets
import shutil
import sqlite3
import time
from collections.abc import Callable
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any
from uuid import uuid4

from runtime.workspace._org_drive_index import (
    OrgDriveSearchHit,
    extract_preview_and_text,
    list_recent_indexed_files,
    scope_value,
    search_index_files,
)
from runtime.workspace._org_drive_index import (
    count_indexed as idx_count_indexed,
)
from runtime.workspace._org_drive_index import (
    index_file_bytes as idx_file_bytes,
)
from runtime.workspace._org_drive_index import (
    reindex_builtin_org as idx_reindex_builtin_org,
)
from runtime.workspace._org_drive_index import (
    remove_index as idx_remove_index,
)
from runtime.workspace._org_drive_index import (
    rename_index as idx_rename_index,
)
from runtime.workspace.org_drive_store import (
    DriveScope,
    OrgDriveFileMeta,
    OrgDriveStore,
    sanitize_drive_rel_path,
)

_logger = logging.getLogger(__name__)
_MAX_VERSIONS_PER_FILE = 20


class ShareError(Exception):
    """Domain error with HTTP status code for share link verification."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


@dataclass
class OrgDriveVersion:
    """Snapshot metadata for a previous version of a drive file."""

    version_id: str
    org_id: str
    drive_id: str
    space: DriveScope
    scope_id: str
    rel_path: str
    version_num: int
    size: int
    sha256: str
    uploaded_by: str
    storage_rel: str
    created_at: float

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class OrgDriveTrashItem:
    """Soft-deleted file or folder moved to the organization recycle bin."""

    trash_id: str
    org_id: str
    drive_id: str
    space: DriveScope
    scope_id: str
    rel_path: str
    is_dir: bool
    size: int
    deleted_by: str
    original_uploader: str
    storage_rel: str
    deleted_at: float

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class OrgDriveShare:
    """Time-limited / password-protected download link for a drive file."""

    token: str
    org_id: str
    drive_id: str
    space: DriveScope
    scope_id: str
    rel_path: str
    created_by: str
    password_hash: str
    max_downloads: int
    download_count: int
    expires_at: float
    revoked_at: float
    created_at: float

    def to_public_dict(self) -> dict[str, Any]:
        now = time.time()
        return {
            "token": self.token,
            "org_id": self.org_id,
            "drive_id": self.drive_id,
            "space": self.space,
            "scope_id": self.scope_id,
            "rel_path": self.rel_path,
            "created_by": self.created_by,
            "has_password": bool(self.password_hash),
            "max_downloads": self.max_downloads,
            "download_count": self.download_count,
            "expires_at": self.expires_at,
            "revoked_at": self.revoked_at,
            "expired": bool(self.expires_at > 0 and now > self.expires_at),
            "revoked": bool(self.revoked_at > 0),
            "created_at": self.created_at,
        }


def _hash_share_password(password: str) -> str:
    clean = password.strip()
    if not clean:
        return ""
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(clean.encode("utf-8"), salt=salt, n=16384, r=8, p=1)
    return f"scrypt${salt.hex()}${digest.hex()}"


def _verify_share_password(password: str, stored_hash: str) -> bool:
    if not stored_hash:
        return True
    if not password:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 3 or parts[0] != "scrypt":
        return False
    try:
        salt = bytes.fromhex(parts[1])
        expected = bytes.fromhex(parts[2])
    except ValueError:
        return False
    actual = hashlib.scrypt(password.strip().encode("utf-8"), salt=salt, n=16384, r=8, p=1)
    return hmac.compare_digest(actual, expected)


def _tree_size(path: Path) -> int:
    if path.is_file():
        return path.stat().st_size
    if not path.is_dir():
        return 0
    return sum(child.stat().st_size for child in path.rglob("*") if child.is_file())


class OrgDriveFeatureService:
    """Provides RAG full-text indexing, version snapshots, recycle bin, and share links."""

    def __init__(self, drive_store: OrgDriveStore) -> None:
        self._store = drive_store

    # ── Search & Indexing ────────────────────────────────────────────────────

    def index_file_bytes(
        self, org_id: str, *, drive_id: str, space: str, scope_id: str, rel_path: str, data: bytes
    ) -> None:
        idx_file_bytes(
            self._store,
            org_id,
            drive_id=drive_id,
            space=space,
            scope_id=scope_id,
            rel_path=rel_path,
            data=data,
        )

    def remove_index(
        self, org_id: str, *, drive_id: str, space: str, scope_id: str, rel_path: str
    ) -> None:
        idx_remove_index(
            self._store,
            org_id,
            drive_id=drive_id,
            space=space,
            scope_id=scope_id,
            rel_path=rel_path,
        )

    def rename_index(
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
        idx_rename_index(
            self._store,
            org_id,
            drive_id=drive_id,
            space=space,
            scope_id=scope_id,
            old_rel_path=old_rel_path,
            new_rel_path=new_rel_path,
            conn=conn,
        )

    def count_indexed(self, org_id: str) -> int:
        return idx_count_indexed(self._store, org_id)

    def reindex_builtin_org(self, org_id: str) -> int:
        return idx_reindex_builtin_org(self._store, org_id)

    def search_files(
        self,
        org_id: str,
        *,
        query: str,
        space: str = "",
        scope_id: str = "",
        allowed_channel_check: Callable[[str], bool] | None = None,
        limit: int = 30,
        mode: str = "hybrid",
    ) -> list[OrgDriveSearchHit]:
        return search_index_files(
            self._store,
            org_id,
            query=query,
            space=space,
            scope_id=scope_id,
            allowed_channel_check=allowed_channel_check,
            limit=limit,
            mode=mode,
        )

    def list_recent_files(
        self,
        org_id: str,
        *,
        allowed_channel_check: Callable[[str], bool] | None = None,
        limit: int = 15,
    ) -> list[OrgDriveSearchHit]:
        return list_recent_indexed_files(
            self._store,
            org_id,
            allowed_channel_check=allowed_channel_check,
            limit=limit,
        )

    # ── Versions ─────────────────────────────────────────────────────────────

    def snapshot_file(
        self,
        org_id: str,
        *,
        space: DriveScope,
        scope_id: str,
        rel_path: str,
        existing_bytes: bytes,
        uploaded_by: str,
        defer_prune: bool = False,
    ) -> OrgDriveVersion:
        clean_path = sanitize_drive_rel_path(rel_path)
        versions_dir = self._store.builtin_root(org_id) / ".versions"
        versions_dir.mkdir(parents=True, exist_ok=True)

        version_id = f"ver_{uuid4().hex[:16]}"
        storage_rel = version_id
        path = versions_dir / storage_rel
        sha = hashlib.sha256(existing_bytes).hexdigest()
        now = time.time()
        stale: list[str] = []
        target = path.open("xb")
        try:
            with target:
                target.write(existing_bytes)
                target.flush()
                os.fsync(target.fileno())
            with self._store.write_transaction() as conn:
                # Serialize MAX + insert even for independent non-HTTP users of this service.
                conn.execute("BEGIN IMMEDIATE")
                row = conn.execute(
                    "SELECT COALESCE(MAX(version_num), 0) FROM org_drive_versions "
                    "WHERE org_id=? AND drive_id='builtin' AND space=? AND scope_id=? AND rel_path=?",
                    (org_id, space, scope_id, clean_path),
                ).fetchone()
                next_num = int(row[0] if row else 0) + 1
                conn.execute(
                    "INSERT INTO org_drive_versions ("
                    "version_id, org_id, drive_id, space, scope_id, rel_path, version_num, "
                    "size, sha256, uploaded_by, storage_rel, created_at"
                    ") VALUES (?, ?, 'builtin', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (
                        version_id,
                        org_id,
                        space,
                        scope_id,
                        clean_path,
                        next_num,
                        len(existing_bytes),
                        sha,
                        uploaded_by,
                        storage_rel,
                        now,
                    ),
                )
                if not defer_prune:
                    stale = self._prune_versions(conn, org_id, space, scope_id, clean_path)
        except Exception:
            path.unlink(missing_ok=True)
            raise
        self._remove_payloads(org_id, stale)
        return OrgDriveVersion(
            version_id=version_id,
            org_id=org_id,
            drive_id="builtin",
            space=space,
            scope_id=scope_id,
            rel_path=clean_path,
            version_num=next_num,
            size=len(existing_bytes),
            sha256=sha,
            uploaded_by=uploaded_by,
            storage_rel=storage_rel,
            created_at=now,
        )

    def _prune_versions(
        self, conn: sqlite3.Connection, org_id: str, space: str, scope_id: str, rel_path: str
    ) -> list[str]:
        stale = conn.execute(
            "SELECT version_id, storage_rel FROM org_drive_versions "
            "WHERE org_id=? AND drive_id='builtin' AND space=? AND scope_id=? AND rel_path=? "
            "ORDER BY version_num DESC LIMIT -1 OFFSET ?",
            (org_id, space, scope_id, rel_path, _MAX_VERSIONS_PER_FILE),
        ).fetchall()
        for stale_id, _ in stale:
            conn.execute("DELETE FROM org_drive_versions WHERE version_id=?", (stale_id,))
        return [str(rel) for _, rel in stale]

    def _remove_payloads(self, org_id: str, storage_rels: list[str]) -> None:
        # Only unlink after the DELETE commits. A failed prune must never destroy
        # a still-referenced payload or roll back an already published head.
        for rel in storage_rels:
            try:
                root = (self._store.builtin_root(org_id) / ".versions").resolve()
                candidate = (root / rel).resolve()
                if candidate.parent == root:
                    candidate.unlink(missing_ok=True)
            except OSError:
                _logger.warning("Cannot remove retired drive version %s", rel, exc_info=True)

    def discard_version(self, version: OrgDriveVersion) -> None:
        """Undo the provisional snapshot of a failed write, preserving previous history."""
        with self._store.write_transaction() as conn:
            conn.execute(
                "DELETE FROM org_drive_versions WHERE org_id=? AND version_id=?",
                (version.org_id, version.version_id),
            )
        self._remove_payloads(version.org_id, [version.storage_rel])

    def record_file(
        self,
        org_id: str,
        *,
        drive_id: str,
        space: DriveScope,
        scope_id: str,
        rel_path: str,
        data: bytes,
        uploaded_by: str,
        index: bool,
        version: OrgDriveVersion | None,
    ) -> OrgDriveFileMeta:
        """Publish the index, uploader metadata and retention cutoff together."""
        stale: list[str] = []
        with self._store.write_transaction() as conn:
            if index:
                idx_file_bytes(
                    self._store,
                    org_id,
                    drive_id=drive_id,
                    space=space,
                    scope_id=scope_id,
                    rel_path=rel_path,
                    data=data,
                    conn=conn,
                )
            meta = self._store.upsert_file_meta(
                org_id,
                drive_id=drive_id,
                space=space,
                scope_id=scope_id,
                rel_path=rel_path,
                uploaded_by=uploaded_by,
                size=len(data),
                conn=conn,
            )
            if version:
                stale = self._prune_versions(conn, org_id, space, scope_id, rel_path)
        self._remove_payloads(org_id, stale)
        return meta

    def _version_from_row(self, r: tuple[Any, ...]) -> OrgDriveVersion:
        return OrgDriveVersion(
            version_id=str(r[0]),
            org_id=str(r[1]),
            drive_id=str(r[2]),
            space=scope_value(r[3]),
            scope_id=str(r[4] or ""),
            rel_path=str(r[5]),
            version_num=int(r[6]),
            size=int(r[7] or 0),
            sha256=str(r[8] or ""),
            uploaded_by=str(r[9] or ""),
            storage_rel=str(r[10]),
            created_at=float(r[11] or 0.0),
        )

    def list_versions(
        self, org_id: str, *, drive_id: str, space: str, scope_id: str, rel_path: str
    ) -> list[OrgDriveVersion]:
        clean_path = sanitize_drive_rel_path(rel_path)
        with self._store.lock, self._store.connect() as conn:
            rows = conn.execute(
                "SELECT version_id, org_id, drive_id, space, scope_id, rel_path, version_num, "
                "size, sha256, uploaded_by, storage_rel, created_at "
                "FROM org_drive_versions "
                "WHERE org_id=? AND drive_id=? AND space=? AND scope_id=? AND rel_path=? "
                "ORDER BY version_num DESC",
                (org_id, drive_id, space, scope_id, clean_path),
            ).fetchall()
        return [self._version_from_row(r) for r in rows]

    def get_version(self, org_id: str, version_id: str) -> OrgDriveVersion | None:
        with self._store.lock, self._store.connect() as conn:
            r = conn.execute(
                "SELECT version_id, org_id, drive_id, space, scope_id, rel_path, version_num, "
                "size, sha256, uploaded_by, storage_rel, created_at "
                "FROM org_drive_versions WHERE org_id=? AND version_id=?",
                (org_id, version_id),
            ).fetchone()
        return self._version_from_row(r) if r else None

    def read_version_bytes(self, org_id: str, version: OrgDriveVersion) -> bytes:
        versions_dir = (self._store.builtin_root(org_id) / ".versions").resolve()
        target = (versions_dir / version.storage_rel).resolve()
        if not target.is_relative_to(versions_dir) or not target.exists():
            raise FileNotFoundError("version payload missing")
        data = target.read_bytes()
        if len(data) != version.size or hashlib.sha256(data).hexdigest() != version.sha256:
            raise ValueError("version payload failed integrity check")
        return data

    # ── Trash / Recycle Bin ──────────────────────────────────────────────────

    def _trash_from_row(self, r: tuple[Any, ...]) -> OrgDriveTrashItem:
        return OrgDriveTrashItem(
            trash_id=str(r[0]),
            org_id=str(r[1]),
            drive_id=str(r[2]),
            space=scope_value(r[3]),
            scope_id=str(r[4] or ""),
            rel_path=str(r[5]),
            is_dir=bool(r[6]),
            size=int(r[7] or 0),
            deleted_by=str(r[8] or ""),
            original_uploader=str(r[9] or ""),
            storage_rel=str(r[10]),
            deleted_at=float(r[11] or 0.0),
        )

    def move_to_trash(
        self,
        org_id: str,
        *,
        space: DriveScope,
        scope_id: str,
        rel_path: str,
        source_path: Path,
        deleted_by: str,
        original_uploader: str,
    ) -> OrgDriveTrashItem:
        clean_path = sanitize_drive_rel_path(rel_path)
        trash_dir = self._store.builtin_root(org_id) / ".trash"
        trash_dir.mkdir(parents=True, exist_ok=True)
        trash_id = f"tr_{uuid4().hex[:16]}"
        dest = trash_dir / trash_id
        is_dir = source_path.is_dir()
        size = _tree_size(source_path)
        shutil.move(str(source_path), str(dest))
        now = time.time()

        with self._store.lock, self._store.connect() as conn:
            conn.execute(
                "INSERT INTO org_drive_trash ("
                "trash_id, org_id, drive_id, space, scope_id, rel_path, is_dir, size, "
                "deleted_by, original_uploader, storage_rel, deleted_at"
                ") VALUES (?, ?, 'builtin', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    trash_id,
                    org_id,
                    space,
                    scope_id,
                    clean_path,
                    1 if is_dir else 0,
                    size,
                    deleted_by,
                    original_uploader,
                    trash_id,
                    now,
                ),
            )
        self._store.delete_file_meta(
            org_id, drive_id="builtin", space=space, scope_id=scope_id, rel_path=clean_path
        )
        self.remove_index(
            org_id, drive_id="builtin", space=space, scope_id=scope_id, rel_path=clean_path
        )
        return OrgDriveTrashItem(
            trash_id=trash_id,
            org_id=org_id,
            drive_id="builtin",
            space=space,
            scope_id=scope_id,
            rel_path=clean_path,
            is_dir=is_dir,
            size=size,
            deleted_by=deleted_by,
            original_uploader=original_uploader,
            storage_rel=trash_id,
            deleted_at=now,
        )

    def list_trash(
        self,
        org_id: str,
        *,
        allowed_channel_check: Callable[[str], bool] | None = None,
    ) -> list[OrgDriveTrashItem]:
        with self._store.lock, self._store.connect() as conn:
            rows = conn.execute(
                "SELECT trash_id, org_id, drive_id, space, scope_id, rel_path, is_dir, size, "
                "deleted_by, original_uploader, storage_rel, deleted_at "
                "FROM org_drive_trash WHERE org_id=? ORDER BY deleted_at DESC",
                (org_id,),
            ).fetchall()
        out: list[OrgDriveTrashItem] = []
        for r in rows:
            item = self._trash_from_row(r)
            if (
                item.space == "channel"
                and allowed_channel_check is not None
                and not allowed_channel_check(item.scope_id)
            ):
                continue
            out.append(item)
        return out

    def get_trash_item(self, org_id: str, trash_id: str) -> OrgDriveTrashItem | None:
        with self._store.lock, self._store.connect() as conn:
            r = conn.execute(
                "SELECT trash_id, org_id, drive_id, space, scope_id, rel_path, is_dir, size, "
                "deleted_by, original_uploader, storage_rel, deleted_at "
                "FROM org_drive_trash WHERE org_id=? AND trash_id=?",
                (org_id, trash_id),
            ).fetchone()
        return self._trash_from_row(r) if r else None

    def restore_trash_item(
        self, org_id: str, trash_id: str, *, dest_root: Path
    ) -> tuple[OrgDriveTrashItem, str]:
        item = self.get_trash_item(org_id, trash_id)
        if item is None:
            raise FileNotFoundError("trash item not found")
        trash_dir = (self._store.builtin_root(org_id) / ".trash").resolve()
        src = (trash_dir / item.storage_rel).resolve()
        if not src.is_relative_to(trash_dir) or not src.exists():
            raise FileNotFoundError("trash payload missing")

        dest_root_resolved = dest_root.resolve()
        dest_root_resolved.mkdir(parents=True, exist_ok=True)
        restored_rel = item.rel_path
        target = (dest_root_resolved / restored_rel).resolve()
        if not target.is_relative_to(dest_root_resolved):
            raise ValueError("invalid restore path")
        if target.exists():
            p = Path(restored_rel)
            tag = uuid4().hex[:4]
            new_name = (
                f"{p.stem}_restored_{tag}{p.suffix}"
                if not item.is_dir
                else f"{p.name}_restored_{tag}"
            )
            restored_rel = str(p.with_name(new_name)).replace("\\", "/")
            target = (dest_root_resolved / restored_rel).resolve()

        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(src), str(target))
        with self._store.lock, self._store.connect() as conn:
            conn.execute(
                "DELETE FROM org_drive_trash WHERE org_id=? AND trash_id=?",
                (org_id, trash_id),
            )
        if not item.is_dir and target.is_file():
            raw = target.read_bytes()
            self._store.upsert_file_meta(
                org_id,
                drive_id="builtin",
                space=item.space,
                scope_id=item.scope_id,
                rel_path=restored_rel,
                uploaded_by=item.original_uploader or item.deleted_by,
                size=len(raw),
            )
            self.index_file_bytes(
                org_id,
                drive_id="builtin",
                space=item.space,
                scope_id=item.scope_id,
                rel_path=restored_rel,
                data=raw,
            )
        return item, restored_rel

    def purge_trash_item(self, org_id: str, trash_id: str) -> bool:
        item = self.get_trash_item(org_id, trash_id)
        if item is None:
            return False
        trash_dir = (self._store.builtin_root(org_id) / ".trash").resolve()
        src = (trash_dir / item.storage_rel).resolve()
        if src.is_relative_to(trash_dir) and src.exists():
            if src.is_dir():
                shutil.rmtree(src, ignore_errors=True)
            else:
                src.unlink(missing_ok=True)
        with self._store.lock, self._store.connect() as conn:
            cur = conn.execute(
                "DELETE FROM org_drive_trash WHERE org_id=? AND trash_id=?",
                (org_id, trash_id),
            )
        return cur.rowcount > 0

    # ── Share Links ──────────────────────────────────────────────────────────

    def create_share(
        self,
        org_id: str,
        *,
        drive_id: str,
        space: DriveScope,
        scope_id: str,
        rel_path: str,
        created_by: str,
        ttl_hours: float = 72.0,
        password: str = "",
        max_downloads: int = 0,
    ) -> OrgDriveShare:
        clean_path = sanitize_drive_rel_path(rel_path)
        if not clean_path:
            raise ValueError("file path is required")
        token = f"drvshr_{secrets.token_hex(10)}"
        now = time.time()
        expires_at = now + float(ttl_hours) * 3600.0 if ttl_hours > 0 else 0.0
        pw_hash = _hash_share_password(password)
        max_dl = max(0, int(max_downloads))

        with self._store.lock, self._store.connect() as conn:
            conn.execute(
                "INSERT INTO org_drive_shares ("
                "token, org_id, drive_id, space, scope_id, rel_path, created_by, "
                "password_hash, max_downloads, download_count, expires_at, revoked_at, created_at"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0.0, ?)",
                (
                    token,
                    org_id,
                    drive_id,
                    space,
                    scope_id,
                    clean_path,
                    created_by,
                    pw_hash,
                    max_dl,
                    expires_at,
                    now,
                ),
            )
        return OrgDriveShare(
            token=token,
            org_id=org_id,
            drive_id=drive_id,
            space=space,
            scope_id=scope_id,
            rel_path=clean_path,
            created_by=created_by,
            password_hash=pw_hash,
            max_downloads=max_dl,
            download_count=0,
            expires_at=expires_at,
            revoked_at=0.0,
            created_at=now,
        )

    def _share_from_row(self, r: tuple[Any, ...]) -> OrgDriveShare:
        return OrgDriveShare(
            token=str(r[0]),
            org_id=str(r[1]),
            drive_id=str(r[2]),
            space=scope_value(r[3]),
            scope_id=str(r[4] or ""),
            rel_path=str(r[5]),
            created_by=str(r[6] or ""),
            password_hash=str(r[7] or ""),
            max_downloads=int(r[8] or 0),
            download_count=int(r[9] or 0),
            expires_at=float(r[10] or 0.0),
            revoked_at=float(r[11] or 0.0),
            created_at=float(r[12] or 0.0),
        )

    def list_shares(
        self,
        org_id: str,
        *,
        allowed_channel_check: Callable[[str], bool] | None = None,
        rel_path: str = "",
    ) -> list[OrgDriveShare]:
        clean_path = sanitize_drive_rel_path(rel_path) if rel_path else ""
        sql = (
            "SELECT token, org_id, drive_id, space, scope_id, rel_path, created_by, "
            "password_hash, max_downloads, download_count, expires_at, revoked_at, created_at "
            "FROM org_drive_shares WHERE org_id=?"
        )
        params: list[Any] = [org_id]
        if clean_path:
            sql += " AND rel_path=?"
            params.append(clean_path)
        sql += " ORDER BY created_at DESC"
        with self._store.lock, self._store.connect() as conn:
            rows = conn.execute(sql, tuple(params)).fetchall()
        out: list[OrgDriveShare] = []
        for r in rows:
            share = self._share_from_row(r)
            if (
                share.space == "channel"
                and allowed_channel_check is not None
                and not allowed_channel_check(share.scope_id)
            ):
                continue
            out.append(share)
        return out

    def get_share(self, token: str) -> OrgDriveShare | None:
        with self._store.lock, self._store.connect() as conn:
            r = conn.execute(
                "SELECT token, org_id, drive_id, space, scope_id, rel_path, created_by, "
                "password_hash, max_downloads, download_count, expires_at, revoked_at, created_at "
                "FROM org_drive_shares WHERE token=?",
                (token,),
            ).fetchone()
        return self._share_from_row(r) if r else None

    def revoke_share(self, org_id: str, token: str) -> bool:
        now = time.time()
        with self._store.lock, self._store.connect() as conn:
            cur = conn.execute(
                "UPDATE org_drive_shares SET revoked_at=? "
                "WHERE org_id=? AND token=? AND revoked_at=0.0",
                (now, org_id, token),
            )
        return cur.rowcount > 0

    def consume_share(self, token: str, *, password: str = "") -> OrgDriveShare:
        now = time.time()
        with self._store.lock, self._store.connect() as conn:
            r = conn.execute(
                "SELECT token, org_id, drive_id, space, scope_id, rel_path, created_by, "
                "password_hash, max_downloads, download_count, expires_at, revoked_at, created_at "
                "FROM org_drive_shares WHERE token=?",
                (token,),
            ).fetchone()
            if not r:
                raise ShareError(404, "share link not found")
            share = self._share_from_row(r)
            if share.revoked_at > 0:
                raise ShareError(410, "share link has been revoked")
            if share.expires_at > 0 and now > share.expires_at:
                raise ShareError(410, "share link has expired")
            if share.max_downloads > 0 and share.download_count >= share.max_downloads:
                raise ShareError(410, "share link download limit reached")
            if share.password_hash and not _verify_share_password(password, share.password_hash):
                raise ShareError(403, "invalid share password")
            conn.execute(
                "UPDATE org_drive_shares SET download_count = download_count + 1 WHERE token=?",
                (token,),
            )
            share.download_count += 1
        return share


__all__ = [
    "OrgDriveFeatureService",
    "OrgDriveSearchHit",
    "OrgDriveShare",
    "OrgDriveTrashItem",
    "OrgDriveVersion",
    "ShareError",
    "extract_preview_and_text",
]
