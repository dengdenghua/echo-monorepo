"""Durable, account-scoped CodeBuddy receipts, independent of journal retention."""

from __future__ import annotations

import json
import uuid
from collections import defaultdict
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from sqlite3 import Connection
from typing import Any

from runtime.memory.journal._journal_models import JournalEvent, TokenUsageEvent
from runtime.platform.io.sqlite import connect_closing
from runtime.safety.auth.scope import TenantScope


def usage_task_uuid(raw_id: Any) -> str:
    candidate = str(raw_id or "").strip()
    if not candidate:
        return str(uuid.uuid4())
    try:
        return str(uuid.UUID(candidate))
    except ValueError:
        return str(uuid.uuid5(uuid.NAMESPACE_OID, candidate))


class CodeBuddyUsageStore:
    def __init__(self, data_dir: Path):
        self.path = data_dir / "codebuddy_usage.sqlite3"

    @contextmanager
    def _connect(self) -> Iterator[Connection]:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with connect_closing(self.path) as db:
            db.execute("""CREATE TABLE IF NOT EXISTS receipts(
                id TEXT PRIMARY KEY, request_id TEXT UNIQUE, tenant TEXT, owner TEXT,
                started REAL NOT NULL, event TEXT NOT NULL)""")
            db.execute("CREATE INDEX IF NOT EXISTS receipts_scope ON receipts(tenant, owner)")
            yield db

    def recovered_legacy_receipts(self) -> bool:
        if not self.path.exists():
            return False
        with self._connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS migrations(name TEXT PRIMARY KEY)")
            return (
                db.execute("SELECT 1 FROM migrations WHERE name='official_receipts_v2'").fetchone()
                is not None
            )

    def finish_legacy_recovery(self) -> None:
        with self._connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS migrations(name TEXT PRIMARY KEY)")
            db.execute("INSERT OR IGNORE INTO migrations VALUES('official_receipts_v2')")

    def record(
        self, event: TokenUsageEvent, *, turn_id: str, request_id: str | None, started: datetime
    ) -> TokenUsageEvent | None:
        key = json.dumps([event.tenant_id, event.owner_actor_id, event.session_id, turn_id])
        event = event.model_copy(update={"event_id": uuid.uuid5(uuid.NAMESPACE_URL, key)})
        with self._connect() as db:
            inserted = db.execute(
                "INSERT INTO receipts VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING",
                (
                    str(event.event_id),
                    request_id or None,
                    event.tenant_id,
                    event.owner_actor_id,
                    started.timestamp(),
                    event.model_dump_json(),
                ),
            )
            if inserted.rowcount:
                return event
            old_request, raw = db.execute(
                "SELECT request_id,event FROM receipts WHERE id=? OR request_id=?",
                (str(event.event_id), request_id),
            ).fetchone()
            prior = TokenUsageEvent.model_validate_json(raw)
            if (prior.input_tokens, prior.output_tokens) != (
                event.input_tokens,
                event.output_tokens,
            ):
                raise ValueError("Conflicting token counts for the same CodeBuddy receipt")
            if (
                prior.event_id == event.event_id
                and prior.charged_credits is None
                and event.charged_credits is not None
            ):
                prior = prior.model_copy(update={"charged_credits": event.charged_credits})
                db.execute(
                    "UPDATE receipts SET event=? WHERE id=?",
                    (prior.model_dump_json(), str(prior.event_id)),
                )
            if prior.event_id == event.event_id and request_id and old_request is None:
                db.execute(
                    "UPDATE receipts SET request_id=? WHERE id=?", (request_id, str(event.event_id))
                )
            return None

    def merge(
        self, journal_events: list[JournalEvent], scope: TenantScope | None
    ) -> list[JournalEvent]:
        if not self.path.exists():
            return journal_events
        query = "SELECT started, event FROM receipts"
        params: tuple[str, ...] = ()
        if scope is not None and not scope.allow_cross_tenant:
            query += " WHERE tenant = ? AND owner = ?"
            params = (scope.tenant_id, scope.actor_id)
        with self._connect() as db:
            receipts = [
                (start, TokenUsageEvent.model_validate_json(raw))
                for start, raw in db.execute(query, params)
            ]
        durable_ids = {ev.event_id for _, ev in receipts}
        # Older full journals used random event ids. Match only the same account,
        # thread, task and execution interval; a resumed task can have multiple turns.
        intervals = defaultdict(list)
        for start, ev in receipts:
            intervals[ev.tenant_id, ev.owner_actor_id, ev.session_id, ev.task_id].append(
                (start, ev.ts.timestamp())
            )
        merged: list[JournalEvent] = [ev for _, ev in receipts]
        for jev in journal_events:
            if isinstance(jev, TokenUsageEvent) and jev.model.partition("/")[0] == "codebuddy":
                key = jev.tenant_id, jev.owner_actor_id, jev.session_id, jev.task_id
                if jev.event_id in durable_ids or any(
                    start <= jev.ts.timestamp() <= end for start, end in intervals[key]
                ):
                    continue
            merged.append(jev)
        return merged
