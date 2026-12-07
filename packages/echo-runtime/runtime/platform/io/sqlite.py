"""SQLite connections whose transaction context also closes the handle.

The standard ``sqlite3.Connection`` context manager commits or rolls back but
does not close the connection. Short-lived stores in tests and request-scoped
application factories therefore accumulate descriptors unless every caller
adds a second ``closing(...)`` wrapper. This factory makes the safe lifecycle
the default while preserving normal sqlite transaction semantics.
"""

from __future__ import annotations

import logging
import sqlite3
from os import PathLike
from typing import Any

logger = logging.getLogger(__name__)
_REAL_SQLITE_CONNECT = sqlite3.connect


class ClosingConnection(sqlite3.Connection):
    """Commit/rollback and then close when leaving a ``with`` block."""

    def __exit__(self, exc_type: Any, exc: Any, traceback: Any) -> bool:
        try:
            return bool(super().__exit__(exc_type, exc, traceback))
        finally:
            self.close()


def connect_closing(
    database: str | bytes | PathLike[str],
    *args: Any,
    **kwargs: Any,
) -> ClosingConnection:
    """Open a connection that always closes after its transaction context."""

    if sqlite3.connect is _REAL_SQLITE_CONNECT:
        kwargs.setdefault("factory", ClosingConnection)
    return sqlite3.connect(database, *args, **kwargs)


def connect_wal(
    database: str | bytes | PathLike[str],
    *args: Any,
    busy_timeout_ms: int = 5000,
    **kwargs: Any,
) -> ClosingConnection:
    """Open a closing connection configured with ``busy_timeout`` and WAL mode."""

    conn = connect_closing(database, *args, **kwargs)
    try:
        conn.execute(f"PRAGMA busy_timeout = {int(busy_timeout_ms)}")
        db_str = (
            database.decode("utf-8", "ignore") if isinstance(database, bytes) else str(database)
        )
        if db_str != ":memory:" and "mode=ro" not in db_str:
            try:
                conn.execute("PRAGMA journal_mode = WAL")
            except sqlite3.OperationalError:
                logger.debug("PRAGMA journal_mode = WAL skipped for %s", db_str, exc_info=True)
    except Exception:
        conn.close()
        raise
    return conn


__all__ = ["ClosingConnection", "connect_closing", "connect_wal"]
