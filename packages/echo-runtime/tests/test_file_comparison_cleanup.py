"""Journal ownership, deletion retries and generation boundaries for file comparisons."""

from __future__ import annotations

import sqlite3
from contextlib import closing
from datetime import datetime
from unittest.mock import patch

import pytest

from runtime.memory.threads.file_comparison import ComparisonError, compare, read_number
from runtime.memory.threads.store import ThreadStateStore

_NOW = "2026-01-01T00:00:00Z"
_SOURCES = {"a": b'{"x":3}', "b": b'{"x":1}'}


def _store(path=None, *, base=None):
    return ThreadStateStore(
        path, per_agent_base=base, index_enabled=False, search_enabled=False, feedback_enabled=False
    )


def _approve(store):
    def prepare(review_id):
        a, b = (read_number(name, raw, "x") for name, raw in _SOURCES.items())
        return compare(review_id, "x", a, b)

    with store.comparison_session("main", None, None, write=True) as session:
        draft = session.create("same-client", "a", "b", "x", prepare)
        return session.decide(draft.id, "approve", draft.fingerprint, _SOURCES.__getitem__)


def _rows(db):
    with closing(sqlite3.connect(db)) as conn:
        return conn.execute("SELECT count(*) FROM comparisons").fetchone()[0]


def test_sibling_journals_isolate_identical_threads_and_client_ids(tmp_path):
    first, second = tmp_path / "a.jsonl", tmp_path / "b.jsonl"
    with (
        _store(first) as a,
        _store(second) as b,
        patch("runtime.memory.threads.store._utc_now_iso", return_value=_NOW),
    ):
        assert a.ensure_thread("main") == b.ensure_thread("main")
        one, two = _approve(a), _approve(b)
        assert one.id != two.id
        with b.comparison_session("main", None, None, write=False) as session:
            assert session.list_reviews() == [two]
            with pytest.raises(ComparisonError, match="COMPARISON_NOT_FOUND"):
                session.report(one.id)
        assert a.delete("main")
        assert not a.delete("main")
    with (
        _store(second) as reopened,
        reopened.comparison_session("main", None, None, write=False) as session,
    ):
        assert session.list_reviews() == [two]
        assert session.report(two.id).sha256 == two.report_sha256
    assert _rows(tmp_path / "file-comparisons.db") == 1


@pytest.mark.parametrize("retry", ["delete", "conditional", "recreate"])
@pytest.mark.parametrize("sharded", [False, True])
def test_cleanup_resumes_after_tombstone_and_restart(tmp_path, retry, sharded):
    def open_store():
        return _store(base=tmp_path) if sharded else _store(tmp_path / "threads.jsonl")

    with open_store() as before:
        original = before.ensure_thread("main")
        _approve(before)
        db = before._comparisons.path
        with (
            patch.object(
                before._comparisons, "delete_thread", side_effect=sqlite3.OperationalError
            ),
            pytest.raises(sqlite3.OperationalError),
        ):
            before.delete("main")
        assert before.get("main") is None
        assert _rows(db) == 1
        path = before._latest_persisted_locked("main").source_path
        tombstone = path.read_bytes()
    with open_store() as reopened:
        assert reopened.get("main") is None
        if retry == "delete":
            assert not reopened.delete("main")
        elif retry == "conditional":
            assert not reopened.delete_if_unchanged("main", original)
        else:
            assert reopened.ensure_thread("main")["_recreated"]
        if retry != "recreate":
            assert path.read_bytes() == tombstone
        assert _rows(db) == 0


@pytest.mark.parametrize("in_memory", [False, True])
def test_same_clock_recreation_cannot_reuse_or_overwrite_generation(tmp_path, in_memory):
    path = None if in_memory else tmp_path / "threads.jsonl"
    with (
        _store(path) as store,
        patch("runtime.memory.threads.store._utc_now_iso", return_value=_NOW),
    ):
        original = store.ensure_thread("main")
        assert "_recreated" not in original
        assert store.delete("main")
        new = store.ensure_thread("main")
        assert new["_recreated"]
        assert datetime.fromisoformat(new["created_at"]) > datetime.fromisoformat(_NOW)
        approved = _approve(store)
        assert not store.delete_if_unchanged("main", original)
        store.update_state("main", values={"_recreated": False}, metadata={"_recreated": False})
        assert store.get("main")["_recreated"]
        with store.comparison_session("main", None, None, write=False) as session:
            assert session.list_reviews() == [approved]
    if not in_memory:
        with _store(path) as reopened:
            assert reopened.get("main")["_recreated"]


def test_unwritten_tombstone_leaves_report_intact(tmp_path):
    with _store(tmp_path / "threads.jsonl") as store:
        original = store.ensure_thread("main")
        approved = _approve(store)
        with patch.object(store, "_append_record", side_effect=OSError), pytest.raises(OSError):
            store.delete("main")
        assert store.get("main") == original
        with store.comparison_session("main", None, None, write=False) as session:
            assert session.report(approved.id).sha256 == approved.report_sha256


def test_stale_writer_must_finish_cleanup_before_recreating(tmp_path):
    path = tmp_path / "threads.jsonl"
    with (
        _store(path) as first,
        patch("runtime.memory.threads.store._utc_now_iso", return_value=_NOW),
    ):
        old = first.ensure_thread("main")
        _approve(first)
        with _store(path) as stale:
            with patch(
                "runtime.memory.threads.comparison_store.ComparisonStore.delete_thread",
                side_effect=sqlite3.OperationalError,
            ):
                with pytest.raises(sqlite3.OperationalError):
                    first.delete_if_unchanged("main", old)
                tombstone = path.read_bytes()
                with pytest.raises(sqlite3.OperationalError):
                    stale.ensure_thread("main")
                assert stale.get("main") is None and path.read_bytes() == tombstone
            recreated = stale.ensure_thread("main")
            assert recreated["_recreated"] and recreated["created_at"] != old["created_at"]
            assert _rows(stale._comparisons.path) == 0


def test_permanent_delete_can_finish_interrupted_comparison_cleanup(tmp_path):
    with _store(base=tmp_path) as first:
        first.ensure_thread("main")
        _approve(first)
        with (
            patch.object(first._comparisons, "delete_thread", side_effect=sqlite3.OperationalError),
            pytest.raises(sqlite3.OperationalError),
        ):
            first.permanently_delete("main", "token")
        assert first.is_permanently_deleted("main")
        assert _rows(first._comparisons.path) == 1
    with _store(base=tmp_path) as reopened:
        assert reopened.permanently_delete("main", "token")
        assert reopened.is_permanently_deleted("main")
        assert _rows(reopened._comparisons.path) == 0
