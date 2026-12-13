"""Read resident run evidence without importing the candidate or contacting its service.

Exit 0 for a verified smoke or duration pass, 1 for an incomplete/failed run,
2 for inconsistent evidence. SHA-256 must come from a trusted external record.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import time
from collections import Counter
from datetime import datetime
from pathlib import Path

# Independent contract of one transaction, including its negative checks.
HTTP = (
    [200] * 6
    + [404, 404]
    + [200] * 6
    + [409]
    + [404] * 4
    + [200, 409, 200, 409]
    + [200] * 4
    + [204, 200]
    + [404] * 4
)
STAGES = ["pending", "sent_offline", "read_verified", "acknowledged"]
SHA = re.compile("[a-f0-9]{64}")
INTERVAL, WORKERS, BATCH = 900, 3, 6


class Invalid(ValueError):
    pass


def check(ok, label):
    if not ok:
        raise Invalid(label)


def stamp(value):
    parsed = datetime.fromisoformat(value)
    check(parsed.tzinfo is not None, "ambiguous timestamp")
    return parsed.timestamp()


def rows(root, file, live):
    path = root / (file + ".jsonl")
    if not path.exists():
        return
    previous = 0
    with path.open("rb") as stream:
        for line in stream:
            if not line.endswith(b"\n") and live:
                break
            row = json.loads(line)
            row["t"] = stamp(row["at"])
            check(row["t"] >= previous, "unordered " + file)
            previous = row["t"]
            yield row


def percentiles(values):
    if not values:
        return None
    values.sort()
    return {f"p{p}": values[math.ceil(len(values) * p / 100) - 1] / 1000 for p in (50, 95, 100)}


def verify_batch(batch, number, events, seen, latencies, waits):
    fault = number % 24 == 0
    check(batch["burst"] == number and batch["faults"] is fault, "burst sequence")
    trips = batch["trips"]
    check(len(trips) == BATCH and events[0]["burst"] == number, "batch size or number")
    origin = events[0]["t"]
    changes = []
    for slot, trip in enumerate(trips):
        key = trip["report_sha256"]
        check(SHA.fullmatch(key) and key not in seen, "duplicate or malformed report")
        seen.add(key)
        timeline = trip["http_us"]
        check(
            trip["cycle"] == number * BATCH + slot
            and trip["stages"] == STAGES
            and trip["requests"] == len(timeline) == len(HTTP),
            "incomplete journey",
        )
        previous = trip["queued_us"]
        check(type(previous) is int and previous >= 0, "queue time")
        waits.append(previous)
        for (start, end, status), expected in zip(timeline, HTTP, strict=True):
            check(
                type(start) is type(end) is int and previous <= start < end and status == expected,
                "HTTP timeline or status",
            )
            previous = end
            latencies.append(end - start)
            changes.extend(((start, 1), (end, -1)))
        check(previous <= trip["finished_us"] <= 300_000_000, "journey duration")
        if fault and slot < WORKERS:
            # All three first-wave workers wait after request 8 and request 13.
            for i, boundary in enumerate((8, 13)):
                gate, _, ready = events[1 + i * 3 : 4 + i * 3]
                check(
                    origin + timeline[boundary - 1][1] / 1e6 <= gate["t"] + 0.25
                    and origin + timeline[boundary][0] / 1e6 >= ready["t"] - 0.25,
                    "requests cross restart boundary",
                )
    active = peak = 0
    for _, delta in sorted(changes):
        active += delta
        peak = max(peak, active)
    check(2 <= peak == batch["peak_inflight"] <= WORKERS, "concurrency")
    starts = sorted(t["queued_us"] for t in trips[WORKERS:])
    finishes = sorted(t["finished_us"] for t in trips)
    check(all(q >= finishes[i] for i, q in enumerate(starts)), "worker capacity")
    check(
        abs(batch["t"] - origin - max(t["finished_us"] for t in trips) / 1e6) < 5,
        "burst elapsed time",
    )
    return peak


def service_stats(samples):
    generations, checks, last = [], [], 0
    for row in samples:
        g, at = row["generation"], row["t"]
        if g == len(generations):
            check(
                row["tag"] == ("ready" if g == 0 else "recovered") and row["health_checked"],
                "missing generation health",
            )
            generations.append(
                dict(
                    generation=g,
                    pid=row["pid"],
                    samples=0,
                    health_checks=0,
                    cpu_s=0,
                    peak_rss_bytes=0,
                    peak_handles=0,
                    peak_private_bytes=None,
                )
            )
        check(g == len(generations) - 1 and g >= 0, "generation order")
        current = generations[g]
        check(
            row["pid"] == current["pid"] > 0
            and row["rss_bytes"] > 0
            and row["handles"] > 0
            and current["cpu_s"] <= row["child_cpu_s"] < math.inf,
            "process identity or counters",
        )
        current["samples"] += 1
        for field in ("rss_bytes", "private_bytes", "handles"):
            if row[field] is not None:
                check(type(row[field]) is int and row[field] > 0, "service counter")
                current["peak_" + field] = max(current["peak_" + field] or 0, row[field])
        current["cpu_s"] = row["child_cpu_s"]
        if row["health_checked"] is True:
            current["health_checks"] += 1
            checks.append(at)
        if last:
            check(at - last <= 60.1, "service sample gap")
        last = at
    check(all(b - a <= 60.1 for a, b in zip(checks, checks[1:], strict=False)), "health gap")
    for generation in generations:
        generation.pop("pid")
    return generations, len(checks)


def host_stats(samples):
    first = last = count = total = peak = 0
    for sample in samples:
        gap, wall = sample["gap_s"], sample["wall_s"]
        check(
            0 <= gap <= 60
            and 0 <= wall <= 60
            and abs(gap - wall) <= 5
            and sample["ram_mib"] >= 384
            and sample["commit_mib"] >= 256,
            "host sample",
        )
        if count:
            check(abs(sample["t"] - last - wall) < 1, "host sample gap")
        else:
            first = sample["t"]
            check(gap == wall == 0, "initial host sample")
        count += 1
        last = sample["t"]
        total += gap
        peak = max(peak, gap, wall)
    return first, last, count, total, peak


def audit(root, sha256):
    state = json.loads((root / "summary.json").read_text(encoding="utf8"))
    check(SHA.fullmatch(sha256) and state["archive_sha256"] == sha256, "archive identity")
    status = state["status"]
    complete = status == "passed"
    live = status in ("running", "preparing")
    check(complete or live or status in ("failed", "stopped"), "unknown status")
    target = state["target_s"]
    expected = target // INTERVAL or 2
    check(
        type(target) is int
        and target in range(0, 31 * 86400, 86400)
        and state["smoke"] is (target == 0)
        and state["synthetic"] is True
        and state["mode"] == "resident private loopback HTTP"
        and (
            state["expected_cycles"],
            state["interval_s"],
            state["restart_interval_s"],
            state["batch_size"],
            state["workers"],
        )
        == (expected, INTERVAL, 21600, BATCH, WORKERS),
        "unsupported plan",
    )
    check(state["week_passed"] is (complete and target >= 604800), "week claim")
    summary = dict(
        status=status,
        week_passed=False,
        archive_sha256=sha256,
        target_s=target,
        expected_cycles=expected,
        smoke=not target,
        verified=False,
    )
    events = list(rows(root, "events", live))
    service = list(rows(root, "service", live))
    samples = rows(root, "samples", live)
    if status in ("failed", "stopped"):
        return dict(
            **summary,
            service_samples=len(service),
            samples=sum(1 for _ in samples),
            recorded_batches=sum(1 for _ in rows(root, "bursts", False)),
        )

    seen, latencies, waits, peaks, ordinary_waits = set(), [], [], [], []
    before = [s["t"] for s in service if s["tag"] == "before"]
    after = [s["t"] for s in service if s["tag"] == "after"]
    pos = 1
    for n, batch in enumerate(rows(root, "bursts", live)):
        check(n < expected and events[0]["event"] == "ready", "startup or extra burst")
        submitted = events[pos]
        due = after[n - 1] if not target and n else stamp(state["ready_at"]) + n * INTERVAL
        check(
            submitted["event"] == "submitted"
            and submitted["count"] == BATCH
            and 0 <= submitted["delay_s"] <= 300
            and abs(submitted["t"] - due - submitted["delay_s"]) <= 5,
            "burst schedule",
        )
        end = pos + 1
        if n % 24 == 0:
            for name in STAGES[:2]:
                gate, crash, ready = events[end : end + 3]
                check(
                    (gate["event"], gate["stage"], gate["burst"], gate["blocked"], gate["queued"])
                    == ("at_barrier", name, n, WORKERS, BATCH - WORKERS)
                    and crash["event"] == "forced_exit"
                    and crash["exit_code"] == 73
                    and ready["event"] == "ready"
                    and ready["t"] <= batch["t"],
                    "restart barrier",
                )
                end += 3
        peaks.append(verify_batch(batch, n, events[pos:end], seen, latencies, waits))
        if not batch["faults"]:
            ordinary_waits.extend(waits[-BATCH:])
        check(before[n] <= submitted["t"] <= batch["t"], "service before burst")
        if complete or n < len(after):
            check(batch["t"] <= after[n], "service after burst")
        pos = end

    generations, healthy = service_stats(service)
    first, last, count, total, peak = host_stats(samples)
    startups = [e["startup_s"] for e in events if e["event"] == "ready"]
    check(all(0 < value <= 130 for value in startups), "startup time")
    summary.update(
        cycles=len(peaks),
        journeys=len(seen),
        requests=len(latencies),
        http_status={str(k): v * len(seen) for k, v in Counter(HTTP).items()},
        peak_inflight=max(peaks, default=0),
        request_ms=percentiles(latencies),
        queue_ms=percentiles(waits),
        health_checks=healthy,
        generations=generations,
        queue_without_restarts_ms=percentiles(ordinary_waits),
        startup_s=startups,
        restarts=sum(r["event"] == "forced_exit" for r in events),
        samples=count,
        service_samples=len(service),
    )
    if live:
        age = time.time() - stamp(state["updated_at"])
        if age > 65:
            summary["status"] = "stale"
        return summary

    check(
        len(peaks) == len(before) == len(after) == expected
        and pos + 1 == len(events)
        and events[-1]["event"] == "stopped"
        and events[-1]["exit_code"] == 0
        and state["service_pid"] is None
        and state["gaps"] == 0,
        "incomplete shutdown or bursts",
    )
    for key in (
        "cycles",
        "journeys",
        "requests",
        "restarts",
        "health_checks",
        "samples",
        "service_samples",
    ):
        check(summary[key] == state[key], "counter mismatch")
    ready = [e["t"] for e in events if e["event"] == "ready"]
    observed = [s["t"] for s in service if s["tag"] in ("ready", "recovered")]
    check(
        len(generations) == len(ready) == len(observed) == state["restarts"] + 1
        and all(0 <= b - a <= 10 for a, b in zip(ready, observed, strict=True))
        and service[-1]["tag"] == "finished"
        and service[-1]["health_checked"] is True,
        "service lifecycle",
    )
    for field in ("peak_rss_bytes", "peak_handles"):
        check(max(g[field] for g in generations) == state[field], "service peak")
    start, stop = stamp(state["ready_at"]), stamp(state["closed_at"])
    duration = service[-1]["t"] - start
    check(
        abs(start - service[0]["t"]) <= 1
        and duration >= target - 0.1
        and target <= state["observation_s"] <= duration + 5
        and duration - state["observation_s"] < 5
        and service[-1]["t"] <= events[-1]["t"] <= stop <= stamp(state["updated_at"])
        and stop <= time.time() + 5,
        "observation coverage",
    )
    check(
        abs(first - stamp(state["started_at"])) < 1
        and first <= start
        and last >= service[-1]["t"]
        and abs(total - state["elapsed_s"]) <= 1 + count * 0.0005
        and peak == state["max_gap_s"],
        "sampling coverage",
    )
    summary.update(
        status="smoke_passed" if not target else "passed",
        week_passed=target >= 604800,
        observation_s=round(duration, 3),
        max_gap_s=state["max_gap_s"],
        verified=True,
    )
    return summary


def review(root, sha256):
    try:
        return audit(root, sha256.lower())
    except (OSError, LookupError, TypeError, ValueError, OverflowError) as exc:
        label = str(exc) if isinstance(exc, Invalid) else "missing or malformed evidence"
        return dict(status="invalid", verified=False, week_passed=False, error=label)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", required=True, type=Path)
    parser.add_argument("--sha256", required=True)
    args = parser.parse_args(argv)
    result = review(args.run, args.sha256)
    print(json.dumps(result, separators=(",", ":")))
    if result["verified"]:
        return 0
    return 2 if result["status"] == "invalid" else 1


if __name__ == "__main__":
    raise SystemExit(main())
