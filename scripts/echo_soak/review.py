"""Read one run's local evidence without connecting to, restarting or modifying the service."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import time
from collections import deque
from datetime import datetime
from pathlib import Path

WEEK = 7 * 86400
SMOKE = 240
INTERVALS = {"cycles": 900, "reconnects": 600, "restarts": 21600, "catchups": 21600, "checks": 45}


def coverage_issues(counts: dict, duration: int) -> list[str]:
    issues = [key for key in ("failures", "gaps", "pending", "duplicates", "lost") if counts[key]]
    issues.extend(k for k, period in INTERVALS.items() if counts[k] < max(1, duration // period))
    if not counts["enqueued"] == counts["processed"] > 0:
        issues.append("delivery_count")
    return issues


def _timestamp(value: str) -> float:
    dt = datetime.fromisoformat(value)
    if dt.tzinfo is None:
        raise ValueError("missing timezone")
    return dt.timestamp()


def _rows(path: Path, running: bool):
    if running and not path.exists():
        return
    with path.open(encoding="utf-8") as source:
        for line in source:
            if running and not line.endswith("\n"):
                break  # A concurrent writer may not have finished this line.
            row = json.loads(line)
            if not isinstance(row, dict):
                raise ValueError("invalid row")
            yield row


def _queue(root: Path, running: bool) -> dict:
    cycles = deliveries = 0
    for row in _rows(root / "queue.jsonl", running):
        size = 128 if cycles % 24 == 0 else 32
        expected = dict(cycle=cycles, pending=0, lost=0, duplicates=0, requeued=1)
        expected.update(enqueued=size, processed=size, board_writes=size, peak=size)
        if any(type(row.get(k)) is not int or row[k] != v for k, v in expected.items()):
            raise ValueError(f"invalid queue cycle {cycles}")
        cycles += 1
        deliveries += size
    return {"cycles": cycles, "deliveries": deliveries}


def _samples(root: Path, running: bool, start: float) -> dict:
    count = 0
    last = None
    longest = 0
    for row in _rows(root / "samples.jsonl", running):
        at = _timestamp(row["at"])
        if at < start and last is None:
            continue  # Ignore service preparation before the measurement started.
        delta = at - (last if last is not None else start)
        if delta < 0 or delta > 60:
            raise ValueError("sampling gap")
        for key in ("rss_mb", "cpu_pct", "handles", "free_mb", "disk_free_gb"):
            value = row.get(key)
            if type(value) not in (int, float) or value < 0 or not math.isfinite(value):
                raise ValueError("invalid sample")
        longest = max(longest, delta)
        last = at
        count += 1
    return {"count": count, "max_gap_s": longest, "last": last}


def review(root: Path, *, now: float | None = None) -> dict:
    raw = (root / "summary.json").read_bytes()
    snapshot = json.loads(raw)
    status = snapshot["status"]
    running = status == "running"
    start = _timestamp(snapshot["started_at"])
    updated = _timestamp(snapshot["updated_at"])
    age = (time.time() if now is None else now) - updated
    target, elapsed = snapshot["target_s"], snapshot["elapsed_s"]
    counts = snapshot["counts"]
    if (
        status not in ("running", "failed", "stopped", "passed")
        or type(target) is not int
        or type(elapsed) is not int
        or elapsed < 0
        or updated < start
        or not isinstance(counts, dict)
        or any(type(n) is not int or n < 0 for n in counts.values())
    ):
        raise ValueError("invalid summary")
    samples = _samples(root, running, start)
    queue = _queue(root, running)
    issues = []
    if running and not -2 <= age <= 60:
        issues.append("stale_snapshot")
    if running and updated - (samples["last"] or start) > 60:
        issues.append("stale_sample")
    if status == "passed":
        issues.extend(coverage_issues(counts, target))
        if target not in (SMOKE, WEEK) or elapsed < target or updated - start < target - 1:
            issues.append("duration")
        if age < -2 or snapshot.get("ready") is not True or (root / "failure.log").exists():
            issues.append("completion")
        if not samples["count"] or not 0 <= updated - samples["last"] <= 45:
            issues.append("final_sample")
        if queue["cycles"] != counts["cycles"] or queue["deliveries"] != counts["processed"]:
            issues.append("queue_totals")
        tail = deque(_rows(root / "events.jsonl", running), maxlen=1)
        if (
            not tail
            or tail[0]["counts"] != counts
            or tail[0]["level"] != "info"
            or not 0 <= updated - _timestamp(tail[0]["at"]) <= 60
        ):
            issues.append("terminal_event")
    return {
        "run": root.name,
        "summary_sha256": hashlib.sha256(raw).hexdigest(),
        "status": status,
        "phase": snapshot.get("phase"),
        "week_passed": status == "passed" and target == WEEK and not issues,
        "issues": issues,
        "started_at": snapshot["started_at"],
        "updated_at": snapshot["updated_at"],
        "elapsed_s": elapsed,
        "target_s": target,
        "counts": counts,
        "resource_retries": snapshot.get("resource_retries"),
        "samples": samples,
        "queue": queue,
    }


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    args = parser.parse_args(argv)
    try:
        result = review(args.run)
    except (
        OSError,
        TypeError,
        ValueError,
        KeyError,
        IndexError,
        OverflowError,
        RecursionError,
    ) as exc:
        print(json.dumps({"week_passed": False, "error": str(exc)[:160]}))
        return 1
    print(json.dumps(result, indent=2))
    if result["week_passed"]:
        return 0
    return 1 if result["issues"] or result["status"] in ("failed", "stopped") else 2


if __name__ == "__main__":
    raise SystemExit(main())
