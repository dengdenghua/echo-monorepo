"""Small offline checks. Release evidence must come from the pinned ZIP CLI."""

from __future__ import annotations

import json
import tempfile
from pathlib import Path
from types import SimpleNamespace

import pytest

from scripts.comparison_trial import queue_recovery as probe


@pytest.fixture
def work():
    with tempfile.TemporaryDirectory(prefix="queue-unit-") as root:
        yield Path(root)


def _open(work):
    from runtime.memory.cowork.async_work import AsyncWorkStore
    from runtime.memory.cowork.group_store import GroupStore

    groups = GroupStore(work)
    queue = AsyncWorkStore(work, groups, max_active_per_thread=4)
    return queue, groups


@pytest.mark.parametrize("fault", ["none", "stale", "lost", "duplicate"])
def test_reopen_private_store_and_detect_incorrect_results(work, monkeypatch, fault):
    from runtime.memory.cowork.async_work import AsyncWorkQueueFullError

    expected = {f"delivery-{i}": f"receipt-{i}" for i in range(4)}
    first, _ = _open(work)
    initial = probe._fill(first, expected, AsyncWorkQueueFullError)
    assert initial["peak"] == 4 and initial["overflow_rejected"]
    queue, groups = _open(work)
    if fault == "none":
        done = probe._recover(queue, groups, expected, initial["admitted_ns"])
        assert done["processed"] == done["board_writes"] == 4
        assert done["pending"] == done["lost"] == done["duplicates"] == 0
        assert done["requeued"] == 1 and done["recovered_attempt"] == 2
        assert len(done["waits_ns"]) == len(initial["waits_ns"]) == 2
        return

    complete = queue.complete

    def broken_commit(task_id, result, **kwargs):
        if fault == "stale" and result == "late":
            return True
        if fault == "lost" and task_id == "delivery-3":
            return True
        return complete(task_id, result, **kwargs)

    monkeypatch.setattr(queue, "complete", broken_commit)
    if fault == "duplicate":
        board = groups.blackboard(probe.THREAD)
        monkeypatch.setattr(board, "audit", lambda: {"write_count": 5})
        monkeypatch.setattr(groups, "blackboard", lambda _thread: board)
    reason = {
        "stale": "stale commit accepted",
        "lost": "task ledger mismatch",
        "duplicate": "board ledger mismatch",
    }[fault]
    with pytest.raises(probe.endurance.CheckFailed, match=reason):
        probe._recover(queue, groups, expected, initial["admitted_ns"])


@pytest.mark.parametrize("code", [0, 1, 74])
def test_unexpected_writer_exit_never_triggers_recovery(work, monkeypatch, code):
    calls = []

    def run(*args, **kwargs):
        calls.append(args)
        return SimpleNamespace(returncode=code, stdout=b"{}")

    monkeypatch.setattr(probe.endurance, "capacity", lambda: (4096, 4096))
    monkeypatch.setattr(probe.subprocess, "run", run)
    with pytest.raises(probe.endurance.CheckFailed, match="unexpected worker exit"):
        probe._batch(work, 32, {})
    assert len(calls) == 1


def test_untrusted_source_and_low_capacity_fail_closed(work, monkeypatch):
    monkeypatch.setattr(probe.endurance, "capacity", lambda: (2048, 128))
    with pytest.raises(probe.endurance.CheckFailed, match="memory"):
        probe._launch(work, 32, {})
    monkeypatch.setattr(probe.endurance, "capacity", lambda: (4096, 4096))
    child = SimpleNamespace(returncode=73, stdout=b'{"source":{}}')
    monkeypatch.setattr(probe.subprocess, "run", lambda *a, **kw: child)
    with pytest.raises(probe.endurance.CheckFailed, match="source mismatch"):
        probe._launch(work, 32, {"entry": "expected"})


def test_digest_error_leaves_only_sanitized_failure_and_preserves_output(work):
    archive = work / "synthetic.zip"
    archive.write_bytes(b"not logged")
    out = work / "receipt.json"
    args = ["--archive", str(archive), "--sha256", "0" * 64, "--out", str(out)]
    assert probe.main(args) == 1
    raw = out.read_text(encoding="utf8")
    record = json.loads(raw)
    assert record["status"] == "failed" and record["failure"] == "archive digest"
    assert not record["batches"] and "not logged" not in raw
    with pytest.raises(SystemExit):
        probe.main(args)
    assert out.read_text(encoding="utf8") == raw
