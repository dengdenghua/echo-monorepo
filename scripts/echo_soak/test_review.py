"""Synthetic file fixtures only. No server, wall-clock wait or existing run is involved."""

import json
from datetime import UTC, datetime, timedelta

import pytest

from scripts.echo_soak import review

START = datetime(2025, 1, 1, tzinfo=UTC)


def _stamp(seconds):
    return (START + timedelta(seconds=seconds)).isoformat()


def _write(root, name, data):
    (root / name).write_text(json.dumps(data) + "\n", encoding="utf-8")


def _fixture(root, duration=240):
    counts = dict(gaps=0, failures=0, pending=0, lost=0, duplicates=0)
    counts.update({key: max(1, duration // period) for key, period in review.INTERVALS.items()})
    counts.update(enqueued=0, processed=0, peak=128)
    with (root / "queue.jsonl").open("w", encoding="utf-8") as log:
        for i in range(counts["cycles"]):
            n = 128 if i % 24 == 0 else 32
            item = dict(cycle=i, pending=0, duplicates=0, lost=0, requeued=1)
            item.update(enqueued=n, processed=n, board_writes=n, peak=n)
            counts["enqueued"] += n
            counts["processed"] += n
            print(json.dumps(item), file=log)
    with (root / "samples.jsonl").open("w", encoding="utf-8") as log:
        item = dict(cpu_pct=0, rss_mb=50, handles=500, threads=10, free_mb=2400, disk_free_gb=8)
        for at in range(0, duration + 1, 60):
            print(json.dumps(dict(item, at=_stamp(at))), file=log)
    summary = dict(
        status="passed",
        ready=True,
        started_at=_stamp(0),
        updated_at=_stamp(duration),
        elapsed_s=duration,
        target_s=duration,
        counts=counts,
    )
    _write(root, "summary.json", summary)
    _write(root, "events.jsonl", dict(at=_stamp(duration), counts=counts, level="info"))
    return summary


def test_only_a_complete_week_can_exit_zero(tmp_path, capsys):
    _fixture(tmp_path, review.WEEK)
    assert review.main([str(tmp_path)]) == 0
    result = json.loads(capsys.readouterr().out)
    assert result["week_passed"] and result["queue"] == {"cycles": 672, "deliveries": 24192}


def test_short_pass_is_not_a_week_and_review_is_read_only(tmp_path, capsys):
    _fixture(tmp_path)
    before = {p.name: p.read_bytes() for p in tmp_path.iterdir()}
    assert review.main([str(tmp_path)]) == 2
    result = json.loads(capsys.readouterr().out)
    assert result["status"] == "passed" and not result["week_passed"] and not result["issues"]
    assert before == {p.name: p.read_bytes() for p in tmp_path.iterdir()}


def test_running_status_expires_even_when_the_last_sample_was_good(tmp_path):
    summary = _fixture(tmp_path)
    _write(tmp_path, "summary.json", dict(summary, status="running"))
    updated = START.timestamp() + 240
    assert not review.review(tmp_path, now=updated + 1)["issues"]
    assert review.review(tmp_path, now=updated + 61)["issues"] == ["stale_snapshot"]


@pytest.mark.parametrize(
    "defect", ["gap", "duplicates", "missing_queue", "failure", "coverage", "short"]
)
def test_passing_summary_does_not_override_inconsistent_evidence(tmp_path, capsys, defect):
    summary = _fixture(tmp_path)
    if defect == "gap":
        path = tmp_path / "samples.jsonl"
        lines = path.read_text(encoding="utf-8").splitlines(keepends=True)
        path.write_text("".join([lines[0], *lines[2:]]), encoding="utf-8")
    elif defect == "duplicates":
        path = tmp_path / "queue.jsonl"
        row = json.loads(path.read_text(encoding="utf-8"))
        _write(tmp_path, path.name, dict(row, duplicates=1))
    elif defect == "missing_queue":
        (tmp_path / "queue.jsonl").write_bytes(b"")
    elif defect == "failure":
        (tmp_path / "failure.log").touch()
    elif defect == "coverage":
        summary["counts"]["restarts"] = 0
        _write(tmp_path, "summary.json", summary)
    else:
        _write(tmp_path, "summary.json", dict(summary, elapsed_s=239))
    assert review.main([str(tmp_path)]) == 1
    assert not json.loads(capsys.readouterr().out)["week_passed"]
