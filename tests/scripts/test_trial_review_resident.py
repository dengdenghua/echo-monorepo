"""Synthetic review fixtures only. Never read or write an actual campaign."""

from __future__ import annotations

import json
import tempfile
from datetime import UTC, datetime
from pathlib import Path

import pytest

from scripts.comparison_trial import review_resident as review

PIN = "1" * 64


def _at(seconds):
    return datetime.fromtimestamp(1_700_000_000 + seconds, UTC).isoformat()


def _trip(cycle, faults):
    queued = (6_000_000 if faults else 1_000_000) if cycle % 6 >= 3 else 0
    timeline = []
    for n, status in enumerate(review.HTTP):
        start = queued + n * 1000
        if faults and not queued:
            start += 2_500_000 * ((n >= 8) + (n >= 13))
        timeline.append([start, start + 500, status])
    return dict(
        cycle=cycle,
        report_sha256=f"{cycle:064x}",
        stages=review.STAGES.copy(),
        requests=33,
        queued_us=queued,
        finished_us=timeline[-1][1],
        http_us=timeline,
    )


def _fixture(day=False):
    events = [dict(event="ready", at=_at(0), startup_s=1)]
    service, bursts = [], []
    generation = 0

    def sample(t, tag):
        service.append(
            dict(
                at=_at(t),
                tag=tag,
                health_checked=True,
                generation=generation,
                pid=10 + generation,
                rss_bytes=20,
                private_bytes=None,
                handles=3,
                child_cpu_s=1,
            )
        )

    sample(0, "ready")
    for n in range(96 if day else 2):
        t = n * (900 if day else 7)
        sample(t, "before")
        events.append(dict(event="submitted", burst=n, count=6, delay_s=0, at=_at(t)))
        fault = n % 24 == 0
        if fault:
            for i, stage in enumerate(["pending", "sent_offline"]):
                gate = t + 2.5 * i + 0.2
                events.extend(
                    [
                        dict(
                            event="at_barrier",
                            at=_at(gate),
                            stage=stage,
                            burst=n,
                            blocked=3,
                            queued=3,
                        ),
                        dict(event="forced_exit", at=_at(gate + 0.1), exit_code=73),
                        dict(event="ready", at=_at(gate + 2), startup_s=1.9),
                    ]
                )
                generation += 1
                sample(gate + 2, "recovered")
        end = t + (7 if fault else 2)
        bursts.append(
            dict(
                at=_at(end),
                burst=n,
                faults=fault,
                peak_inflight=3,
                trips=[_trip(6 * n + i, fault) for i in range(6)],
            )
        )
        sample(end, "after")
        if day:
            for second in range(t + 30, t + 900, 30):
                sample(second, "idle")
    duration = 86400 if day else 9
    sample(duration, "finished")
    events.append(dict(at=_at(duration + 1), event="stopped", exit_code=0))
    step = 30 if day else 3
    samples = [
        dict(
            at=_at(i),
            gap_s=step if i else 0,
            wall_s=step if i else 0,
            ram_mib=4000,
            commit_mib=5000,
        )
        for i in range(0, duration + 1, step)
    ]
    state = dict(
        status="passed",
        synthetic=True,
        week_passed=False,
        archive_sha256=PIN,
        smoke=not day,
        target_s=86400 if day else 0,
        mode="resident private loopback HTTP",
        workers=3,
        batch_size=6,
        expected_cycles=len(bursts),
        cycles=len(bursts),
        interval_s=900,
        restart_interval_s=21600,
        journeys=len(bursts) * 6,
        requests=len(bursts) * 198,
        restarts=generation,
        peak_rss_bytes=20,
        peak_handles=3,
        samples=len(samples),
        service_samples=len(service),
        health_checks=len(service),
        max_gap_s=step,
        gaps=0,
        service_pid=None,
        started_at=_at(0),
        ready_at=_at(0),
        elapsed_s=duration,
        observation_s=duration,
        closed_at=_at(duration + 1),
        updated_at=_at(duration + 2),
    )
    return dict(summary=state, samples=samples, service=service, events=events, bursts=bursts)


def _run(data, pin=PIN):
    with tempfile.TemporaryDirectory(prefix="resident-review-") as root:
        path = Path(root)
        for name, obj in data.items():
            if name == "summary":
                (path / "summary.json").write_text(json.dumps(obj), encoding="utf8")
            else:
                text = "".join(json.dumps(row) + "\n" for row in obj)
                (path / f"{name}.jsonl").write_text(text, encoding="utf8")
        return review.review(path, pin)


def test_review_distinguishes_smoke_and_a_complete_day():
    smoke = _run(_fixture())
    assert smoke["verified"] and smoke["status"] == "smoke_passed" and not smoke["week_passed"]
    assert smoke["http_status"] == {"200": 228, "204": 12, "404": 120, "409": 36}
    assert smoke["request_ms"]["p95"] == 0.5
    assert smoke["queue_ms"]["p95"] == 6000
    assert smoke["queue_without_restarts_ms"]["p95"] == 1000
    assert len(smoke["generations"]) == 3 and smoke["restarts"] == 2
    run = _run(_fixture(day=True))
    assert run["status"] == "passed" and run["verified"] and not run["week_passed"]
    assert run["observation_s"] == 86400 and run["requests"] == 19008


@pytest.mark.parametrize("status", ["stopped", "failed", "running"])
def test_nonfinal_or_failed_cannot_pass_even_with_complete_logs(monkeypatch, status):
    data = _fixture()
    data["summary"]["status"] = status
    monkeypatch.setattr(review.time, "time", lambda: 1_700_000_012)
    result = _run(data)
    assert result["status"] == status and not result["verified"] and not result["week_passed"]
    if status == "running":
        monkeypatch.setattr(review.time, "time", lambda: 1_700_000_100)
        assert _run(data)["status"] == "stale"


@pytest.mark.parametrize(
    "change",
    [
        lambda d: d["summary"].update(week_passed=True),
        lambda d: d["summary"].update(requests=395),
        lambda d: d["summary"].update(ready_at=_at(-60)),
        lambda d: d["summary"].update(observation_s=86400),
        lambda d: d["samples"].pop(),
        lambda d: d["samples"][1].update(gap_s=65),
        lambda d: d["service"][2].update(health_checked=False),
        lambda d: d["service"][-1].update(pid=900),
        lambda d: d["events"][2].update(blocked=2),
        lambda d: d["events"][3].update(exit_code=0),
        lambda d: d["events"].pop(),
        lambda d: d["bursts"][0].update(peak_inflight=2),
        lambda d: d["bursts"][0]["trips"][0]["stages"].pop(),
        lambda d: d["bursts"][0]["trips"][0]["http_us"][8].__setitem__(0, 9000),
        lambda d: d["bursts"][0]["trips"][0]["http_us"][6].__setitem__(2, 200),
        lambda d: d["bursts"][1]["trips"][0].update(report_sha256="0" * 64),
    ],
)
def test_rejects_damaged_evidence(change):
    fixture = _fixture()
    change(fixture)
    assert _run(fixture)["status"] == "invalid"


def test_external_digest_and_independent_records_are_required():
    data = _fixture()
    assert _run(data, pin="2" * 64)["status"] == "invalid"
    assert _run({"summary": data["summary"]})["status"] == "invalid"
