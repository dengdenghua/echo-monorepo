"""Thread-private draft and decision storage. No raw uploads enter the journal or a model."""

from __future__ import annotations

import os
import sqlite3
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Literal
from uuid import uuid4

from runtime.platform.io.sqlite_schema import Migration, configure, migrate

from .comparison_handoff import HANDOFF_SCHEMA, Mailbox
from .file_comparison import (
    ComparisonError,
    ComparisonReport,
    FileComparison,
    compare,
    digest,
    read_number,
    render_report,
)

_SCHEMA = """
CREATE TABLE IF NOT EXISTS comparisons (
    journal TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    created TEXT NOT NULL,
    tenant TEXT NOT NULL,
    actor TEXT NOT NULL,
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    source_a TEXT NOT NULL,
    source_b TEXT NOT NULL,
    review TEXT NOT NULL,
    report TEXT,
    UNIQUE (journal, thread_id, created, tenant, actor, client_id)
);
"""
_SCOPE = "journal=? AND thread_id=? AND created=? AND tenant=? AND actor=?"
_Scope = tuple[str, str, str, str]
Reader = Callable[[str], bytes]


class ComparisonAccessDenied(PermissionError):
    """The thread is absent or belongs to another principal, not a disk failure."""


class ComparisonStore:
    """Use the same mutation lock and lifetime as the owning ThreadStateStore."""

    def __init__(self, base: Path | None, *, journal: Path | None = None) -> None:
        self.path = base / "file-comparisons.db" if base else None
        # The directory scopes the database. Its single-file journals remain
        # independent of each other and of the shared per-agent tree ("").
        self._journal = os.path.normcase(journal.name) if journal is not None else ""
        self._memory: sqlite3.Connection | None = None

    @contextmanager
    def _connection(self) -> Iterator[sqlite3.Connection]:
        if self.path is not None:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            conn = sqlite3.connect(self.path)
        else:
            if self._memory is None:
                self._memory = sqlite3.connect(":memory:", check_same_thread=False)
            conn = self._memory
        try:
            configure(conn, wal=False)
            migrate(conn, (Migration(1, _SCHEMA),), name="file-comparisons")
            migrate(conn, (Migration(1, HANDOFF_SCHEMA),), name="comparison-handoffs", shared=True)
            with conn:
                yield conn
        finally:
            if self.path is not None:
                conn.close()

    @contextmanager
    def scoped(self, scope: _Scope, *, write: bool) -> Iterator[ComparisonSession]:
        with self._connection() as conn:
            if write:
                conn.execute("BEGIN IMMEDIATE")
            yield ComparisonSession(conn, scope, journal=self._journal)

    @contextmanager
    def mailbox(self, tenant: str, actor: str, receiver: str) -> Iterator[Mailbox]:
        with self._connection() as conn:
            yield Mailbox(conn, self._journal, tenant, actor, receiver)

    def delete_thread(self, thread_id: str) -> None:
        if self._memory is None and not (self.path and self.path.exists()):
            return
        with self._connection() as conn:
            conn.execute(
                "DELETE FROM comparisons WHERE journal=? AND thread_id=?",
                (self._journal, thread_id),
            )

    def close(self) -> None:
        if self._memory is not None:
            self._memory.close()
            self._memory = None


class ComparisonSession:
    def __init__(self, conn: sqlite3.Connection, scope: _Scope, *, journal: str = "") -> None:
        self.conn = conn
        self.scope = scope
        self.journal = journal
        self._params = (journal, *scope)

    def list_reviews(self) -> list[FileComparison]:
        rows = self.conn.execute(
            f"SELECT review FROM comparisons WHERE {_SCOPE} ORDER BY rowid DESC", self._params
        )
        return [FileComparison.model_validate_json(row[0]) for row in rows]

    def _lookup(self, review_id: str) -> tuple[FileComparison, str, str, str | None]:
        row = self.conn.execute(
            f"SELECT review,source_a,source_b,report FROM comparisons WHERE {_SCOPE} AND id=?",
            (*self._params, review_id),
        ).fetchone()
        if row is None:
            raise ComparisonError("COMPARISON_NOT_FOUND", 404)
        return FileComparison.model_validate_json(row[0]), row[1], row[2], row[3]

    def create(
        self,
        client_id: str,
        source_a: str,
        source_b: str,
        field: str,
        prepare: Callable[[str], FileComparison],
    ) -> FileComparison:
        existing = self.conn.execute(
            f"SELECT review,source_a,source_b FROM comparisons WHERE {_SCOPE} AND client_id=?",
            (*self._params, client_id),
        ).fetchone()
        if existing:
            review = FileComparison.model_validate_json(existing[0])
            if (review.field, existing[1], existing[2]) != (field, source_a, source_b):
                raise ComparisonError("CLIENT_ID_REUSED")
            return review
        review = prepare(uuid4().hex)
        self.conn.execute(
            "INSERT INTO comparisons (journal,thread_id,created,tenant,actor,id,client_id,source_a,"
            "source_b,review) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (*self._params, review.id, client_id, source_a, source_b, review.model_dump_json()),
        )
        return review

    def decide(
        self,
        review_id: str,
        decision: Literal["approve", "reject"],
        expected_fingerprint: str,
        read: Reader,
    ) -> FileComparison:
        review, source_a, source_b, _ = self._lookup(review_id)
        if review.fingerprint != expected_fingerprint:
            raise ComparisonError("COMPARISON_CHANGED")
        if decision not in ("approve", "reject"):
            raise ComparisonError("INVALID_DECISION", 422)
        status = "approved" if decision == "approve" else "rejected"
        if review.status == status:
            return review
        if review.status != "pending":
            raise ComparisonError("ALREADY_DECIDED")
        report = None
        if decision == "approve":
            # Re-parse the exact bytes under review in the same transaction.
            # Nothing is published if either source disappeared or changed.
            raw_a, raw_b = read(source_a), read(source_b)
            if digest(raw_a) != review.left.sha256 or digest(raw_b) != review.right.sha256:
                raise ComparisonError("SOURCE_CHANGED")
            left = read_number(review.left.name, raw_a, review.field)
            right = read_number(review.right.name, raw_b, review.field)
            current = compare(review.id, review.field, left, right)
            if current.model_copy(update={"created_at": review.created_at}) != review:
                raise ComparisonError("SOURCE_CHANGED")
            report = render_report(current)
        result = review.model_copy(
            update={"status": status, "report_sha256": report.sha256 if report else None}
        )
        self.conn.execute(
            f"UPDATE comparisons SET review=?,report=? WHERE {_SCOPE} AND id=?",
            (
                result.model_dump_json(),
                report.markdown if report else None,
                *self._params,
                review_id,
            ),
        )
        return result

    def report(self, review_id: str) -> ComparisonReport:
        return self.approved(review_id)[1]

    def approved(self, review_id: str) -> tuple[FileComparison, ComparisonReport]:
        review, _, _, content = self._lookup(review_id)
        if review.status != "approved" or content is None or not review.report_sha256:
            raise ComparisonError("REPORT_NOT_FOUND", 404)
        if digest(content.encode()) != review.report_sha256:
            raise ComparisonError("REPORT_CHANGED")
        return review, ComparisonReport(
            filename=f"comparison-{review.id}.md", markdown=content, sha256=review.report_sha256
        )
