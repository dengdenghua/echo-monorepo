"""SQLite persistence store for paginated/incremental Emby & Jellyfin catalog sync."""

from __future__ import annotations

import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any


class RemoteSyncStore:
    """Caches remote catalog items and sync cursors for incremental Emby/Jellyfin updates."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self._lock = threading.RLock()
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self.db_path), timeout=15.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        return conn

    def _init_schema(self) -> None:
        with self._lock:
            conn = self._connect()
            try:
                conn.executescript(
                    """
                    CREATE TABLE IF NOT EXISTS remote_sync_state (
                        source_id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        last_full_sync_at TEXT,
                        last_sync_at TEXT,
                        total_remote_count INTEGER NOT NULL,
                        last_mode TEXT NOT NULL,
                        last_pages INTEGER NOT NULL,
                        last_fetched INTEGER NOT NULL,
                        updated_at REAL NOT NULL
                    );
                    CREATE TABLE IF NOT EXISTS remote_catalog_items (
                        source_id TEXT NOT NULL,
                        item_id TEXT NOT NULL,
                        record_json TEXT NOT NULL,
                        sync_gen INTEGER NOT NULL,
                        PRIMARY KEY (source_id, item_id)
                    );
                    CREATE INDEX IF NOT EXISTS idx_remote_items_source
                        ON remote_catalog_items (source_id, sync_gen);
                    """
                )
                conn.commit()
            finally:
                conn.close()

    def get_sync_state(self, source_id: str) -> dict[str, Any] | None:
        """Return persisted sync state metadata for ``source_id``, or None if never synced."""
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute(
                    "SELECT * FROM remote_sync_state WHERE source_id = ?",
                    (source_id,),
                ).fetchone()
                return dict(row) if row is not None else None
            finally:
                conn.close()

    def apply_sync_batch(
        self,
        source_id: str,
        items: list[dict[str, Any]],
        *,
        full_reconcile: bool,
        user_id: str,
        total_remote_count: int,
        sync_at: str,
        mode: str,
        pages: int,
    ) -> list[dict[str, Any]]:
        """Persist a fetched sync batch, prune deleted rows on full reconcile, and return cached items."""
        now = time.time()
        with self._lock:
            conn = self._connect()
            try:
                gen_row = conn.execute(
                    "SELECT COALESCE(MAX(sync_gen), 0) AS max_gen "
                    "FROM remote_catalog_items WHERE source_id = ?",
                    (source_id,),
                ).fetchone()
                sync_gen = int(gen_row["max_gen"]) + 1 if gen_row else 1

                upserts = [
                    (
                        source_id,
                        str(item.get("remote_item_id") or item.get("id") or ""),
                        json.dumps(item, ensure_ascii=False),
                        sync_gen,
                    )
                    for item in items
                    if item.get("remote_item_id") or item.get("id")
                ]
                if upserts:
                    conn.executemany(
                        """
                        INSERT INTO remote_catalog_items (source_id, item_id, record_json, sync_gen)
                        VALUES (?, ?, ?, ?)
                        ON CONFLICT(source_id, item_id) DO UPDATE SET
                            record_json = excluded.record_json,
                            sync_gen = excluded.sync_gen
                        """,
                        upserts,
                    )

                if full_reconcile:
                    conn.execute(
                        "DELETE FROM remote_catalog_items WHERE source_id = ? AND sync_gen < ?",
                        (source_id, sync_gen),
                    )

                prev_full_row = conn.execute(
                    "SELECT last_full_sync_at FROM remote_sync_state WHERE source_id = ?",
                    (source_id,),
                ).fetchone()
                last_full_sync_at = (
                    sync_at
                    if full_reconcile
                    else (str(prev_full_row["last_full_sync_at"]) if prev_full_row and prev_full_row["last_full_sync_at"] else None)
                )
                conn.execute(
                    """
                    INSERT INTO remote_sync_state (
                        source_id, user_id, last_full_sync_at, last_sync_at,
                        total_remote_count, last_mode, last_pages, last_fetched, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(source_id) DO UPDATE SET
                        user_id = excluded.user_id,
                        last_full_sync_at = excluded.last_full_sync_at,
                        last_sync_at = excluded.last_sync_at,
                        total_remote_count = excluded.total_remote_count,
                        last_mode = excluded.last_mode,
                        last_pages = excluded.last_pages,
                        last_fetched = excluded.last_fetched,
                        updated_at = excluded.updated_at
                    """,
                    (
                        source_id,
                        user_id,
                        last_full_sync_at,
                        sync_at,
                        int(total_remote_count),
                        mode,
                        int(pages),
                        len(items),
                        now,
                    ),
                )
                rows = conn.execute(
                    "SELECT record_json FROM remote_catalog_items WHERE source_id = ? ORDER BY item_id ASC",
                    (source_id,),
                ).fetchall()
                conn.commit()
                return [json.loads(str(row["record_json"])) for row in rows]
            finally:
                conn.close()

    def load_items(self, source_id: str) -> list[dict[str, Any]]:
        """Load cached catalog items for ``source_id``."""
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute(
                    "SELECT record_json FROM remote_catalog_items WHERE source_id = ? ORDER BY item_id ASC",
                    (source_id,),
                ).fetchall()
                return [json.loads(str(row["record_json"])) for row in rows]
            finally:
                conn.close()

    def delete_source(self, source_id: str) -> None:
        """Delete all cached catalog items and sync cursors for ``source_id``."""
        with self._lock:
            conn = self._connect()
            try:
                conn.execute("DELETE FROM remote_catalog_items WHERE source_id = ?", (source_id,))
                conn.execute("DELETE FROM remote_sync_state WHERE source_id = ?", (source_id,))
                conn.commit()
            finally:
                conn.close()


__all__ = ["RemoteSyncStore"]
