"""Deliver an approved report to one authenticated login of the same owner."""

from __future__ import annotations

import secrets
import sqlite3
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Literal
from uuid import uuid4

from pydantic import BaseModel

from .file_comparison import ComparisonError, ComparisonReport, digest

if TYPE_CHECKING:
    from .comparison_store import ComparisonSession

# Keep user_version at 1 for rollback to builds that understand only comparisons.
# The delete trigger also runs when an older build deletes the source review.
HANDOFF_SCHEMA = """
CREATE TABLE IF NOT EXISTS pairing_codes (
    journal TEXT NOT NULL, tenant TEXT NOT NULL, actor TEXT NOT NULL,
    receiver TEXT NOT NULL, code_hash TEXT UNIQUE NOT NULL, expires REAL NOT NULL,
    PRIMARY KEY (journal, tenant, actor, receiver)
);
CREATE INDEX IF NOT EXISTS pairing_expiry ON pairing_codes(expires);
CREATE TABLE IF NOT EXISTS handoffs (
    id TEXT PRIMARY KEY, journal TEXT NOT NULL, tenant TEXT NOT NULL, actor TEXT NOT NULL,
    sender TEXT NOT NULL, client_id TEXT NOT NULL, receiver TEXT NOT NULL, code_hash TEXT NOT NULL,
    thread_id TEXT NOT NULL, generation TEXT NOT NULL, comparison_id TEXT NOT NULL,
    report_sha256 TEXT NOT NULL, fingerprint TEXT NOT NULL, created_at TEXT NOT NULL,
    opened_at TEXT, acknowledged_at TEXT,
    UNIQUE (journal, tenant, actor, sender, client_id)
);
CREATE INDEX IF NOT EXISTS inbox ON handoffs(journal, tenant, actor, receiver, thread_id);
CREATE INDEX IF NOT EXISTS by_comparison ON handoffs(comparison_id);
CREATE TRIGGER IF NOT EXISTS drop_handoffs AFTER DELETE ON comparisons
BEGIN
    DELETE FROM handoffs WHERE comparison_id=OLD.id;
END;
"""

_ACCOUNT = "journal=? AND tenant=? AND actor=?"
_SCOPE = _ACCOUNT + " AND thread_id=? AND generation=?"
_COLUMNS = "id,thread_id,comparison_id,created_at,acknowledged_at,report_sha256,fingerprint"


class ComparisonPairing(BaseModel):
    code: str
    expires_at: str


class ComparisonHandoff(BaseModel):
    id: str
    thread_id: str
    comparison_id: str
    status: Literal["sent", "acknowledged"]
    created_at: str
    acknowledged_at: str | None
    report_sha256: str
    fingerprint: str


def _row(data: tuple[str, ...] | None) -> ComparisonHandoff:
    if not data:
        raise ComparisonError("HANDOFF_NOT_FOUND", 404)
    return ComparisonHandoff(
        id=data[0],
        thread_id=data[1],
        comparison_id=data[2],
        status="acknowledged" if data[4] else "sent",
        created_at=data[3],
        acknowledged_at=data[4],
        report_sha256=data[5],
        fingerprint=data[6],
    )


def _hash(code: str) -> str:
    return digest(b"echo-comparison-pairing\0" + code.encode())


class Mailbox:
    """Only locate candidate threads here. Read data under the thread mutation lock."""

    def __init__(
        self, conn: sqlite3.Connection, journal: str, tenant: str, actor: str, receiver: str
    ):
        self.conn = conn
        self.scope = (journal, tenant, actor, receiver)

    def pair(self) -> ComparisonPairing:
        now = datetime.now(UTC)
        expires = now + timedelta(minutes=10)
        code = secrets.token_hex(6).upper()
        self.conn.execute("DELETE FROM pairing_codes WHERE expires<=?", (now.timestamp(),))
        self.conn.execute(
            "INSERT INTO pairing_codes VALUES(?,?,?,?,?,?) "
            "ON CONFLICT(journal,tenant,actor,receiver) DO UPDATE SET "
            "code_hash=excluded.code_hash, expires=excluded.expires",
            (*self.scope, _hash(code), expires.timestamp()),
        )
        return ComparisonPairing(code=code, expires_at=expires.isoformat())

    def threads(self) -> list[str]:
        return [
            row[0]
            for row in self.conn.execute(
                f"SELECT DISTINCT thread_id FROM handoffs WHERE {_ACCOUNT} AND receiver=?",
                self.scope,
            )
        ]

    def locate(self, handoff_id: str) -> str:
        row = self.conn.execute(
            f"SELECT thread_id FROM handoffs WHERE {_ACCOUNT} AND receiver=? AND id=?",
            (*self.scope, handoff_id),
        ).fetchone()
        if row is None:
            raise ComparisonError("HANDOFF_NOT_FOUND", 404)
        return str(row[0])


class Delivery:
    """Use within an authorized comparison session, with BEGIN IMMEDIATE for writes."""

    def __init__(self, session: ComparisonSession, login: str):
        thread, generation, tenant, actor = session.scope
        self.session = session
        self.conn = session.conn
        self.login = login
        self.account = (session.journal, tenant, actor)
        self.scope = (*self.account, thread, generation)

    def history(self, comparison_id: str) -> list[ComparisonHandoff]:
        self.session.report(comparison_id)
        return [
            _row(row)
            for row in self.conn.execute(
                f"SELECT {_COLUMNS} FROM handoffs WHERE {_SCOPE} AND comparison_id=? ORDER BY rowid DESC",
                (*self.scope, comparison_id),
            )
        ]

    def inbox(self) -> list[ComparisonHandoff]:
        return [
            _row(row)
            for row in self.conn.execute(
                f"SELECT {_COLUMNS} FROM handoffs WHERE {_SCOPE} AND receiver=?",
                (*self.scope, self.login),
            )
        ]

    def send(self, comparison_id: str, client_id: str, code: str, sha256: str) -> ComparisonHandoff:
        review, report = self.session.approved(comparison_id)
        if sha256 != report.sha256:
            raise ComparisonError("REPORT_CHANGED")
        code_hash = _hash(code)
        key = (*self.account, self.login, client_id)
        previous = self.conn.execute(
            f"SELECT {_COLUMNS},code_hash,generation FROM handoffs WHERE {_ACCOUNT} "
            "AND sender=? AND client_id=?",
            key,
        ).fetchone()
        if previous:
            row = _row(previous)
            if (
                previous[-2:] != (code_hash, self.scope[-1])
                or row.comparison_id != comparison_id
                or row.thread_id != self.scope[-2]
                or row.report_sha256 != sha256
            ):
                raise ComparisonError("CLIENT_ID_REUSED")
            return row
        now = datetime.now(UTC)
        pair = self.conn.execute(
            f"SELECT receiver FROM pairing_codes WHERE {_ACCOUNT} AND code_hash=? "
            "AND expires>? AND receiver!=?",
            (*self.account, code_hash, now.timestamp(), self.login),
        ).fetchone()
        if pair is None:
            raise ComparisonError("PAIRING_UNAVAILABLE")
        self.conn.execute("DELETE FROM pairing_codes WHERE code_hash=?", (code_hash,))
        uid = uuid4().hex
        self.conn.execute(
            "INSERT INTO handoffs (id,journal,tenant,actor,sender,client_id,receiver,code_hash,"
            "thread_id,generation,comparison_id,report_sha256,fingerprint,created_at) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                uid,
                *key,
                pair[0],
                code_hash,
                *self.scope[-2:],
                comparison_id,
                sha256,
                review.fingerprint,
                now.isoformat(),
            ),
        )
        return _row(
            self.conn.execute(f"SELECT {_COLUMNS} FROM handoffs WHERE id=?", (uid,)).fetchone()
        )

    def _read(self, uid: str) -> tuple[ComparisonHandoff, ComparisonReport]:
        entry = _row(
            self.conn.execute(
                f"SELECT {_COLUMNS} FROM handoffs WHERE {_SCOPE} AND receiver=? AND id=?",
                (*self.scope, self.login, uid),
            ).fetchone()
        )
        review, report = self.session.approved(entry.comparison_id)
        if report.sha256 != entry.report_sha256 or review.fingerprint != entry.fingerprint:
            raise ComparisonError("REPORT_CHANGED")
        return entry, report

    def open(self, uid: str) -> ComparisonReport:
        _, report = self._read(uid)
        self.conn.execute(
            "UPDATE handoffs SET opened_at=? WHERE id=? AND opened_at IS NULL",
            (datetime.now(UTC).isoformat(), uid),
        )
        return report

    def acknowledge(self, uid: str, sha256: str) -> ComparisonHandoff:
        row, report = self._read(uid)
        if sha256 != report.sha256:
            raise ComparisonError("REPORT_CHANGED")
        if row.acknowledged_at:
            return row
        timestamp = datetime.now(UTC).isoformat()
        changed = self.conn.execute(
            "UPDATE handoffs SET acknowledged_at=? WHERE id=? AND opened_at IS NOT NULL",
            (timestamp, uid),
        )
        if not changed.rowcount:
            raise ComparisonError("REPORT_NOT_OPENED")
        return row.model_copy(update={"acknowledged_at": timestamp, "status": "acknowledged"})
