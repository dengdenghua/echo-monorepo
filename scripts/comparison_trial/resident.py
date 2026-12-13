"""Exercise one pinned synthetic trial service under concurrent loopback HTTP.

Use --smoke for two bursts or --days 7 for a full run. The service remains
resident between bursts. Create STOP in the evidence directory to cancel.
Only run archives from a trusted build with a separately verified SHA-256.
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor, wait
from pathlib import Path

import httpx

if __package__:
    from . import endurance as e
    from . import service_memory
else:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import endurance as e
    import service_memory

WORKERS, BATCH, INTERVAL = 3, 6, 900
STAGES = ("pending", "sent_offline", "read_verified", "acknowledged")
REQUESTS = 33


def overlap(trips):
    """Peak outstanding client requests, excluding think time and restart waits."""
    changes = []
    for trip in trips:
        previous = 0
        for start, end, status in trip["http_us"]:
            e.require(previous <= start < end and status in (200, 204, 404, 409), "HTTP timeline")
            previous = end
            changes.extend(((start, 1), (end, -1)))
    active = peak = 0
    for _, change in sorted(changes):
        active += change
        peak = max(peak, active)
    return peak


def burst(server, number, faults, monitor):
    """The supervisor alone may restart, after all active jobs reach a barrier."""
    cancelled = threading.Event()
    gates = {name: threading.Barrier(WORKERS + 1) for name in STAGES[:2]} if faults else {}
    start = time.perf_counter_ns()
    deadline = time.monotonic() + e.MAX_LATE

    def offset(ns):
        return (ns - start) // 1000

    def check():
        e.require(not cancelled.is_set() and time.monotonic() < deadline, "burst timeout or abort")

    def work(slot):
        check()
        queued = offset(time.perf_counter_ns())
        timeline, stages = [], []

        def observe(began, ended, status):
            timeline.append((offset(began), offset(ended), status))

        def stage(name):
            stages.append(name)
            if slot < WORKERS and name in gates:
                gates[name].wait(timeout=max(0, deadline - time.monotonic()))

        result = e.transaction(server, BATCH * number + slot, check, stage, observe=observe)
        e.require(
            tuple(stages) == STAGES and result["requests"] == len(timeline) == REQUESTS,
            "incomplete journey",
        )
        return dict(
            **result,
            queued_us=queued,
            finished_us=offset(time.perf_counter_ns()),
            stages=stages,
            http_us=timeline,
        )

    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        jobs = [pool.submit(work, slot) for slot in range(BATCH)]
        try:
            pending = set(jobs)
            while pending:
                done, pending = wait(pending, timeout=0.1)
                for job in done:
                    job.result()
                check()
                monitor("busy")
                for name, gate in gates.items():
                    if gate.n_waiting == WORKERS:
                        e.append(
                            server.log.out / "events.jsonl",
                            event="at_barrier",
                            burst=number,
                            stage=name,
                            blocked=WORKERS,
                            queued=BATCH - WORKERS,
                        )
                        server.restart()
                        monitor("recovered")
                        gate.wait(timeout=max(0, deadline - time.monotonic()))
            trips = [job.result() for job in jobs]
            peak = overlap(trips)
            e.require(2 <= peak <= WORKERS, "no concurrent requests")
            return dict(burst=number, faults=faults, peak_inflight=peak, trips=trips)
        except BaseException:
            e.append(
                server.log.out / "events.jsonl",
                event="aborted",
                burst=number,
                completed=sum(
                    job.done() and not job.cancelled() and job.exception() is None for job in jobs
                ),
                running=sum(job.running() for job in jobs),
            )
            raise
        finally:
            cancelled.set()
            for gate in gates.values():
                gate.abort()
            for job in jobs:
                job.cancel()


def disk_check(*dirs):
    for path in dirs:
        e.require(shutil.disk_usage(path).free >= 2 * 2**30, "low disk space")


def sources():
    return {
        key: e.digest(Path(module.__file__).read_bytes())
        for key, module in (
            ("script_sha256", e),
            ("resident_sha256", sys.modules[__name__]),
            ("memory_sha256", service_memory),
        )
    }


class Monitor:
    def __init__(self, server):
        self.server = server
        self.last = self.health = None

    def __call__(self, tag="idle"):
        server = self.server
        log, now = server.log, time.monotonic()
        log.check()
        if (
            tag in ("idle", "busy")
            and self.last is not None
            and now - self.last < (15 if tag == "idle" else 5)
        ):
            return
        disk_check(server.root, log.out)
        metrics = service_memory.sample_service(server.child)
        if (
            tag in ("ready", "recovered", "finished")
            or self.health is None
            or now - self.health >= 30
        ):
            with httpx.Client(base_url=server.url, trust_env=False, timeout=5) as client:
                e.require(client.get("/api/health").status_code == 403, "unguarded service")
                reply = client.get("/api/health", headers=server.headers)
                e.require(reply.status_code == 200 and reply.json()["status"] == "ok", "health")
            self.health = now
            log.state["health_checks"] += 1
        e.append(
            log.out / "service.jsonl",
            tag=tag,
            generation=log.state["restarts"],
            health_checked=self.health == now,
            **metrics,
        )
        self.last = now
        log.state.update(
            service_pid=metrics["pid"],
            service_samples=log.state["service_samples"] + 1,
            peak_rss_bytes=max(log.state["peak_rss_bytes"], metrics["rss_bytes"]),
            peak_handles=max(log.state["peak_handles"], metrics["handles"]),
        )
        log.save()

    def until(self, deadline):
        while (left := deadline - time.monotonic()) > 0:
            self()
            time.sleep(min(2, left))


def validate(state, seen):
    expected = state["expected_cycles"]
    e.require(
        state["cycles"] == expected
        and state["gaps"] == 0
        and state["elapsed_s"] >= state["target_s"]
        and state["restarts"] == 2 * len(range(0, expected * INTERVAL, e.RESTART_INTERVAL))
        and state["journeys"] == len(seen) == BATCH * expected
        and state["requests"] == REQUESTS * BATCH * expected,
        "incomplete resident coverage",
    )


def exercise(root, manifest, log):
    state, seen = log.state, set()
    server = e.Server(root, manifest, log, private=True)
    monitor = Monitor(server)

    def verify():
        e.require(all(state[k] == v for k, v in sources().items()), "controller drift")
        e.verify_files(root, manifest["sha256"], checkpoint=monitor)

    try:
        log.check()
        log.admit(log.start)
        server.start()
        monitor("ready")
        origin = time.monotonic()
        state["ready_at"] = e.stamp()
        for number in range(state["expected_cycles"]):
            offset = 0 if state["smoke"] else number * INTERVAL
            due = time.monotonic() if state["smoke"] else origin + offset
            monitor.until(due)
            log.admit(due)
            faults = (number * INTERVAL) % e.RESTART_INTERVAL == 0
            if faults and number:
                verify()
            monitor("before")
            delay = round(time.monotonic() - due, 3)
            e.require(delay <= e.MAX_LATE, "missed burst")
            e.append(
                log.out / "events.jsonl",
                event="submitted",
                burst=number,
                count=BATCH,
                delay_s=delay,
            )
            batch = burst(server, number, faults, monitor)
            for i, trip in enumerate(batch["trips"]):
                key = trip["report_sha256"]
                e.require(
                    trip["cycle"] == number * BATCH + i
                    and key not in seen
                    and re.fullmatch("[0-9a-f]{64}", key),
                    "duplicate or wrong delivery",
                )
                seen.add(key)
            e.append(log.out / "bursts.jsonl", **batch)
            state["cycles"] += 1
            state["requests"] += BATCH * REQUESTS
            state["journeys"] += BATCH
            monitor("after")
        monitor.until(origin + state["target_s"])
        verify()
        monitor("finished")
        log.check(force=True)
        state["observation_s"] = int(time.monotonic() - origin)
        e.require(state["observation_s"] >= state["target_s"], "short observation")
        validate(state, seen)
    finally:
        server.stop()
        state.update(service_pid=None, closed_at=e.stamp())


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", required=True, type=Path)
    parser.add_argument("--sha256", required=True)
    parser.add_argument("--out", required=True, type=Path)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--days", type=int, choices=range(1, 31))
    modes.add_argument("--smoke", action="store_true")
    args = parser.parse_args(argv)
    if not (re.fullmatch("[a-fA-F0-9]{64}", args.sha256) and args.archive.is_file()):
        parser.error("Supply a trusted local trial archive and its SHA-256")
    if args.out.exists() or args.out.is_symlink():
        parser.error("Use an unused output directory")
    args.out.mkdir(mode=0o700, parents=True, exist_ok=False)
    target = 0 if args.smoke else args.days * e.DAY
    log = e.Record(args.out, args.sha256.lower(), target, INTERVAL)
    state = log.state
    state.update(
        mode="resident private loopback HTTP",
        controller_pid=os.getpid(),
        expected_cycles=target // INTERVAL or 2,
        workers=WORKERS,
        batch_size=BATCH,
        requests=0,
        journeys=0,
        service_samples=0,
        health_checks=0,
        peak_handles=0,
        peak_rss_bytes=0,
        **sources(),
    )
    log.save()
    try:
        with tempfile.TemporaryDirectory(prefix="echo-resident-") as temp:
            root = Path(temp).resolve()
            disk_check(root, log.out)
            manifest = e.unpack(args.archive, state["archive_sha256"], root, checkpoint=log.check)
            state.update(
                verified_files=len(manifest["sha256"]), wheel_sha256=manifest["wheel_sha256"]
            )
            exercise(root, manifest, log)
        state.update(status="passed", week_passed=target >= 7 * e.DAY)
    except (e.Stopped, KeyboardInterrupt):
        state.update(status="stopped")
    except Exception as exc:
        state.update(
            status="failed",
            failure=str(exc) if isinstance(exc, e.CheckFailed) else type(exc).__name__,
        )
    log.save()
    print(state["status"], state.get("failure", ""))
    return 0 if state["status"] == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
