"""SQLite incremental local media index supporting 10,000+ file libraries."""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from .parser import VIDEO_EXTENSIONS, discover_local_sidecars

DEFAULT_LOCAL_SCAN_MAX_ITEMS = 100_000
_IGNORED_DIR_NAMES = frozenset({"@eadir", "#recycle", ".trashes", ".git", "__pycache__"})

RecordBuilder = Callable[
    [Path, Path, Path, list[Path], list[Path] | None],
    dict[str, Any],
]


def resolve_local_scan_max_items(explicit: int | None = None) -> int:
    """Resolve effective scan safety cap (default 100,000, configurable via env)."""
    if explicit is not None:
        return max(1, int(explicit))
    raw = (os.environ.get("ECHO_CINEMA_MAX_LOCAL_ITEMS") or "").strip()
    if raw.isdigit():
        return max(1, int(raw))
    return DEFAULT_LOCAL_SCAN_MAX_ITEMS


def compute_sidecar_signature(
    file_path: Path,
    file_paths: list[Path],
    parent_files: list[Path] | None = None,
) -> str:
    """Fingerprint discovered sidecars/NFOs so edits invalidate cached metadata records."""
    sidecars = discover_local_sidecars(file_path, file_paths, parent_files)
    entries: list[str] = []
    for key in ("show_nfo", "nfo", "episode_nfo", "poster", "backdrop"):
        target = sidecars.get(key)
        if isinstance(target, Path):
            try:
                st = target.stat()
                entries.append(f"{key}:{target.name}:{st.st_size}:{st.st_mtime_ns}")
            except OSError:
                entries.append(f"{key}:{target.name}:missing")
    for sub in sidecars.get("subtitles") or []:
        sub_path = Path(str(sub.get("path") or ""))
        if not sub_path.name:
            continue
        try:
            st = sub_path.stat()
            entries.append(f"sub:{sub_path.name}:{st.st_size}:{st.st_mtime_ns}")
        except OSError:
            entries.append(f"sub:{sub_path.name}:missing")
    entries.sort()
    return hashlib.sha1("\n".join(entries).encode("utf-8"), usedforsecurity=False).hexdigest()


class LocalMediaIndex:
    """Thread-safe WAL SQLite index caching parsed local media records across scans."""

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
                    CREATE TABLE IF NOT EXISTS local_media_files (
                        rel_path TEXT PRIMARY KEY,
                        root_path TEXT NOT NULL,
                        size_bytes INTEGER NOT NULL,
                        mtime_ns INTEGER NOT NULL,
                        sidecar_sig TEXT NOT NULL,
                        record_json TEXT NOT NULL,
                        updated_at REAL NOT NULL,
                        scan_gen INTEGER NOT NULL
                    );
                    CREATE INDEX IF NOT EXISTS idx_local_media_root_gen
                        ON local_media_files (root_path, scan_gen);
                    CREATE TABLE IF NOT EXISTS index_meta (
                        key TEXT PRIMARY KEY,
                        value TEXT NOT NULL
                    );
                    """
                )
                conn.commit()
            finally:
                conn.close()

    def _next_gen(self, conn: sqlite3.Connection) -> int:
        row = conn.execute("SELECT value FROM index_meta WHERE key = 'scan_gen'").fetchone()
        current = int(row["value"]) if row and str(row["value"]).isdigit() else 0
        nxt = current + 1
        conn.execute(
            "INSERT INTO index_meta(key, value) VALUES('scan_gen', ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (str(nxt),),
        )
        return nxt

    def incremental_scan(
        self,
        nas_root: Path | None,
        *,
        ffmpeg_available: bool,
        can_read: Callable[[str], bool] | None = None,
        max_items: int | None = None,
        record_builder: RecordBuilder,
    ) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        """Incrementally index ``nas_root`` and return visible records plus index stats."""
        limit = resolve_local_scan_max_items(max_items)
        if nas_root is None or not nas_root.exists():
            return [], {
                "backend": "sqlite",
                "total_indexed": 0,
                "added": 0,
                "updated": 0,
                "unchanged": 0,
                "removed": 0,
                "duration_ms": 0.0,
                "truncated": False,
                "max_items": limit,
            }

        started = time.monotonic()
        root = nas_root.resolve()
        root_key = root.as_posix()
        now = time.time()
        discovered: list[dict[str, Any]] = []
        folder_cache: dict[Path, list[Path]] = {}
        added = 0
        updated = 0
        unchanged = 0
        seen_count = 0
        truncated = False

        with self._lock:
            conn = self._connect()
            try:
                scan_gen = self._next_gen(conn)
                existing_rows = {
                    row["rel_path"]: (
                        int(row["size_bytes"]),
                        int(row["mtime_ns"]),
                        str(row["sidecar_sig"]),
                        str(row["record_json"]),
                    )
                    for row in conn.execute(
                        "SELECT rel_path, size_bytes, mtime_ns, sidecar_sig, record_json "
                        "FROM local_media_files WHERE root_path = ?",
                        (root_key,),
                    ).fetchall()
                }
                upserts: list[tuple[str, str, int, int, str, str, float, int]] = []
                touched_keys: list[tuple[int, str]] = []

                for dirpath, dirnames, filenames in os.walk(root):
                    dirnames[:] = sorted(
                        d
                        for d in dirnames
                        if not d.startswith(".") and d.lower() not in _IGNORED_DIR_NAMES
                    )
                    current_dir = Path(dirpath)
                    file_paths = [current_dir / name for name in sorted(filenames)]
                    folder_cache[current_dir] = file_paths
                    parent_files = folder_cache.get(current_dir.parent)

                    for file_path in file_paths:
                        if file_path.suffix.lower() not in VIDEO_EXTENSIONS:
                            continue
                        if seen_count >= limit:
                            truncated = True
                            break
                        seen_count += 1
                        rel_posix = file_path.relative_to(root).as_posix()
                        try:
                            stat = file_path.stat()
                            size_bytes = int(stat.st_size)
                            mtime_ns = int(stat.st_mtime_ns)
                        except OSError:
                            continue
                        sidecar_sig = compute_sidecar_signature(file_path, file_paths, parent_files)
                        prev = existing_rows.get(rel_posix)
                        if (
                            prev is not None
                            and prev[0] == size_bytes
                            and prev[1] == mtime_ns
                            and prev[2] == sidecar_sig
                        ):
                            record = json.loads(prev[3])
                            unchanged += 1
                            touched_keys.append((scan_gen, rel_posix))
                        else:
                            record = record_builder(
                                nas_root, root, file_path, file_paths, parent_files
                            )
                            serialized = json.dumps(record, ensure_ascii=False)
                            upserts.append(
                                (
                                    rel_posix,
                                    root_key,
                                    size_bytes,
                                    mtime_ns,
                                    sidecar_sig,
                                    serialized,
                                    now,
                                    scan_gen,
                                )
                            )
                            if prev is None:
                                added += 1
                            else:
                                updated += 1

                        # Refresh transcode link based on live ffmpeg availability.
                        if ffmpeg_available:
                            record["fallback_stream_url"] = (
                                record.get("fallback_stream_url")
                                or f"/api/appliance/cinema/local-transcode?path={record.get('path_encoded') or ''}"
                            )
                            if not str(record["fallback_stream_url"]).endswith(
                                record.get("path_encoded") or ""
                            ) and "path=" not in str(record["fallback_stream_url"]):
                                from urllib.parse import quote

                                record["fallback_stream_url"] = (
                                    f"/api/appliance/cinema/local-transcode?path={quote(rel_posix)}"
                                )
                        else:
                            record["fallback_stream_url"] = None

                        if can_read is None or can_read(rel_posix):
                            discovered.append(record)
                    if truncated:
                        break

                if touched_keys:
                    conn.executemany(
                        "UPDATE local_media_files SET scan_gen = ? WHERE rel_path = ?",
                        touched_keys,
                    )
                if upserts:
                    conn.executemany(
                        """
                        INSERT INTO local_media_files (
                            rel_path, root_path, size_bytes, mtime_ns,
                            sidecar_sig, record_json, updated_at, scan_gen
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT(rel_path) DO UPDATE SET
                            root_path = excluded.root_path,
                            size_bytes = excluded.size_bytes,
                            mtime_ns = excluded.mtime_ns,
                            sidecar_sig = excluded.sidecar_sig,
                            record_json = excluded.record_json,
                            updated_at = excluded.updated_at,
                            scan_gen = excluded.scan_gen
                        """,
                        upserts,
                    )
                removed = 0
                if not truncated:
                    cur = conn.execute(
                        "DELETE FROM local_media_files WHERE root_path = ? AND scan_gen < ?",
                        (root_key, scan_gen),
                    )
                    removed = max(0, int(cur.rowcount or 0))
                total_indexed = int(
                    conn.execute(
                        "SELECT COUNT(*) AS cnt FROM local_media_files WHERE root_path = ?",
                        (root_key,),
                    ).fetchone()["cnt"]
                )
                stats = {
                    "backend": "sqlite",
                    "total_indexed": total_indexed,
                    "added": added,
                    "updated": updated,
                    "unchanged": unchanged,
                    "removed": removed,
                    "duration_ms": round((time.monotonic() - started) * 1000.0, 2),
                    "truncated": truncated,
                    "max_items": limit,
                }
                conn.execute(
                    "INSERT INTO index_meta(key, value) VALUES('last_stats', ?) "
                    "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (json.dumps(stats, ensure_ascii=False),),
                )
                conn.commit()
            finally:
                conn.close()

        return discovered, stats

    def get_stats(self) -> dict[str, Any]:
        """Return persisted statistics from the most recent incremental scan."""
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute(
                    "SELECT value FROM index_meta WHERE key = 'last_stats'"
                ).fetchone()
                if row:
                    return json.loads(str(row["value"]))
            except (sqlite3.Error, ValueError):
                return {}
            finally:
                conn.close()
        return {}


__all__ = [
    "DEFAULT_LOCAL_SCAN_MAX_ITEMS",
    "LocalMediaIndex",
    "compute_sidecar_signature",
    "resolve_local_scan_max_items",
]
