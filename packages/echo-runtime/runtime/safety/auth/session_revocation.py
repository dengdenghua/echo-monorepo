"""Revoked session fingerprints; no raw bearer credentials are persisted."""

from __future__ import annotations

import hashlib
import logging
import sqlite3
import threading
import time
from contextlib import closing
from pathlib import Path


class SessionRevocations:
    def __init__(self, path: Path | None = None) -> None:
        self.path = path
        self._revoked: set[str] = set()
        self._lock = threading.Lock()
        self._cache_stat: tuple[int, int] | None = None
        self._cache_loaded = False

    @staticmethod
    def fingerprint(token: str) -> str:
        return hashlib.sha256(token.encode("utf-8")).hexdigest()

    def _refresh_cache_from_disk(self) -> bool:
        assert self.path is not None
        try:
            st = self.path.stat()
        except FileNotFoundError:
            self._revoked.clear()
            self._cache_stat = None
            self._cache_loaded = True
            return True
        except OSError:
            return False
        if st.st_size == 0:
            self._revoked.clear()
            self._cache_stat = (st.st_mtime_ns, 0)
            self._cache_loaded = True
            return True
        key = (st.st_mtime_ns, st.st_size)
        if self._cache_loaded and self._cache_stat == key:
            return True
        try:
            with closing(sqlite3.connect(self.path, timeout=10)) as conn:
                rows = conn.execute("SELECT fingerprint FROM revoked_sessions").fetchall()
        except sqlite3.Error:
            logging.getLogger(__name__).error("session revocation store unavailable; refusing JWT")
            return False
        self._revoked = {str(row[0]) for row in rows}
        self._cache_stat = key
        self._cache_loaded = True
        return True

    def contains(self, token: str) -> bool:
        fingerprint = self.fingerprint(token)
        if self.path is None:
            with self._lock:
                return fingerprint in self._revoked
        with self._lock:
            if not self._refresh_cache_from_disk():
                return True
            return fingerprint in self._revoked

    def add(self, token: str, *, expires_at: float | None = None) -> None:
        fingerprint = self.fingerprint(token)
        if self.path is None:
            with self._lock:
                self._revoked.add(fingerprint)
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        now = time.time()
        with self._lock:
            with closing(sqlite3.connect(self.path, timeout=10)) as conn, conn:
                conn.execute(
                    "CREATE TABLE IF NOT EXISTS revoked_sessions "
                    "(fingerprint TEXT PRIMARY KEY, expires_at REAL DEFAULT 0)"
                )
                cols = {
                    row[1] for row in conn.execute("PRAGMA table_info(revoked_sessions)").fetchall()
                }
                if "expires_at" not in cols:
                    conn.execute(
                        "ALTER TABLE revoked_sessions ADD COLUMN expires_at REAL DEFAULT 0"
                    )
                deleted = conn.execute(
                    "DELETE FROM revoked_sessions WHERE expires_at > 0 AND expires_at < ?",
                    (now,),
                ).rowcount
                active_entry = expires_at is None or expires_at >= now
                if active_entry:
                    conn.execute(
                        "INSERT OR REPLACE INTO revoked_sessions (fingerprint, expires_at) VALUES (?, ?)",
                        (fingerprint, float(expires_at) if expires_at else 0.0),
                    )
            if deleted > 0:
                self._revoked.clear()
                self._cache_loaded = False
                self._cache_stat = None
                return
            if active_entry:
                self._revoked.add(fingerprint)
            try:
                st = self.path.stat()
                self._cache_stat = (st.st_mtime_ns, st.st_size)
                self._cache_loaded = True
            except OSError:
                self._cache_loaded = False


def revoke_request_session(request, identity_store, *, secret, issuer=None, audience=None) -> None:
    """Revoke a verified presented session, including legacy tokens without jti."""
    from runtime.safety.auth.principal import _request_token

    token = _request_token(request)
    if identity_store is None or not secret or not token or token.count(".") != 2:
        return
    try:
        identity_store.revoke_jwt(
            token, secret=secret, required_issuer=issuer, required_audience=audience
        )
    except (OSError, sqlite3.Error) as exc:
        from fastapi import HTTPException

        raise HTTPException(503, "session revocation unavailable; retry logout") from exc
