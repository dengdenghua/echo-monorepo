"""Exercise scheduling and failure paths without launching a trial."""

from __future__ import annotations

import json
import threading
import time
from types import SimpleNamespace

import pytest

from scripts.comparison_trial import resident as r


@pytest.mark.parametrize("bad", [(5, 5, 200), (-1, 2, 200), (0, 1, 503), (0, 4, 0)])
def test_timeline_excludes_failed_or_impossible_requests(bad):
    with pytest.raises(r.e.CheckFailed, match="timeline"):
        r.overlap([{"http_us": [bad]}])


def test_actual_overlap_excludes_gaps_and_equal_endpoints():
    assert r.overlap([dict(http_us=[(0, 2, 200), (6, 8, 200)]), dict(http_us=[(2, 6, 404)])]) == 1
    assert r.overlap([dict(http_us=[(1, 5, 204)]), dict(http_us=[(3, 4, 409)])]) == 2


@pytest.mark.parametrize("faults", [True, False])
def test_supervisor_only_restarts_after_all_workers_pause(tmp_path, monkeypatch, faults):
    owner = threading.get_ident()
    hits, exits = [], []
    first_request = threading.Barrier(r.WORKERS)

    def restart():
        assert threading.get_ident() == owner
        exits.append([len(before) for before in hits])

    def journey(server, index, check, stage, *, observe):
        phases = []
        hits.append(phases)
        for n in range(r.REQUESTS):
            check()
            start = time.perf_counter_ns()
            if n == 0 and index < r.WORKERS:
                first_request.wait(timeout=5)
            time.sleep(0.001)
            observe(start, time.perf_counter_ns(), 200)
        for name in r.STAGES:
            phases.append(name)
            stage(name)
        return dict(cycle=index, requests=r.REQUESTS)

    monkeypatch.setattr(r.e, "transaction", journey)
    server = SimpleNamespace(log=SimpleNamespace(out=tmp_path), restart=restart)
    batch = r.burst(server, 0, faults, lambda tag: None)
    assert exits == ([[1] * r.WORKERS, [2] * r.WORKERS] if faults else [])
    assert batch["peak_inflight"] == r.WORKERS
    assert len(batch["trips"]) == r.BATCH
    assert [x["cycle"] for x in batch["trips"]] == list(range(r.BATCH))
    assert min(x["queued_us"] for x in batch["trips"][r.WORKERS :]) >= min(
        x["finished_us"] for x in batch["trips"][: r.WORKERS]
    )


def test_failure_aborts_other_waiting_workers_and_redacts(tmp_path, monkeypatch):
    arrived = threading.Barrier(r.WORKERS)
    released = []

    def broken(server, index, check, stage, *, observe):
        # A queued future can start on the freed thread before the controller
        # sees the exception. It does not participate in the restart barrier.
        if index >= r.WORKERS:
            until = time.monotonic() + 5
            while time.monotonic() < until:
                check()
                time.sleep(0.001)
            pytest.fail("late job did not observe cancellation")
        arrived.wait(timeout=5)
        if index == 0:
            raise RuntimeError("secret token")
        try:
            stage("pending")
        except threading.BrokenBarrierError:
            released.append(index)
            raise
        pytest.fail("workers must be cancelled")

    monkeypatch.setattr(r.e, "transaction", broken)
    server = SimpleNamespace(log=SimpleNamespace(out=tmp_path))
    with pytest.raises(RuntimeError, match="secret token"):
        r.burst(server, 0, True, lambda tag: None)
    assert sorted(released) == list(range(1, r.WORKERS))
    text = (tmp_path / "events.jsonl").read_text()
    assert "secret" not in text and json.loads(text)["event"] == "aborted"


@pytest.mark.parametrize("key", ["cycles", "gaps", "elapsed_s", "restarts", "journeys", "requests"])
def test_short_incomplete_or_interrupted_cannot_pass_a_week(key):
    count = 7 * 86400 // r.INTERVAL
    state = dict(
        target_s=604800,
        expected_cycles=count,
        cycles=count,
        gaps=0,
        elapsed_s=604800,
        restarts=56,
        journeys=count * r.BATCH,
        requests=count * r.BATCH * r.REQUESTS,
    )
    seen = set(range(count * r.BATCH))
    r.validate(state, seen)
    state[key] += 1 if key == "gaps" else -1
    with pytest.raises(r.e.CheckFailed, match="incomplete"):
        r.validate(state, seen)


def test_untrusted_archive_does_not_start_or_overwrite(tmp_path, monkeypatch):
    archive = tmp_path / "fixture.zip"
    archive.write_bytes(b"untrusted")
    target = tmp_path / "run"
    monkeypatch.setattr(r, "disk_check", lambda *dirs: None)
    monkeypatch.setattr(r, "exercise", lambda *args: pytest.fail("started server"))
    args = ["--archive", str(archive), "--sha256", "f" * 64, "--out", str(target), "--smoke"]
    assert r.main(args) == 1
    summary = json.loads((target / "summary.json").read_text())
    assert summary["status"] == "failed" and not summary["week_passed"]
    assert summary["failure"] == "archive digest"
    with pytest.raises(SystemExit):
        r.main(args)
