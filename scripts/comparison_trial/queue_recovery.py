"""Controlled offline crash/recovery check for a trusted, SHA-pinned trial ZIP.

The queue, leases, results and blackboard are real. The work itself is synthetic.
First-claim times include SQLite calls and the second interpreter's startup.
No application server, model, real account or production queue participates.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import subprocess
import sys
import tempfile
import time
from collections import Counter
from contextlib import closing
from pathlib import Path

if __package__:
    from . import endurance
else:
    # Direct execution with -I omits the script directory.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import endurance

require = endurance.require
THREAD = "queue-qualification"
SIZES = (32, 64)
INTERRUPTED = 73
MODULES = ("runtime/memory/cowork/async_work.py", "runtime/memory/cowork/group_store.py")


def _fill(queue, expected, full_error):
    assignments = [(key, "worker", "Return " + value) for key, value in expected.items()]
    tasks = queue.assign_batch(THREAD, assignments, actor="owner")
    admitted = time.perf_counter_ns()
    peak = queue.queue_health(THREAD)["thread_active"]
    require(peak == len(tasks) == len(expected), "wrong queue peak")
    try:
        queue.assign(THREAD, "worker", "extra", actor="owner")
    except full_error:
        pass
    else:
        raise endurance.CheckFailed("overflow was accepted")

    # One durable result, one interrupted claim, the rest still waiting.
    done, abandoned = list(expected)[:2]
    waits = []
    for key in (done, abandoned):
        claim = queue.claim_execution(key)
        waits.append(time.perf_counter_ns() - admitted)
        require(claim and claim.attempts == 1, "initial claim failed")
        if key == done:
            require(queue.complete(key, expected[key], expected_attempt=1), "first commit failed")
    return dict(admitted_ns=admitted, waits_ns=waits, peak=peak, overflow_rejected=True)


def _verify_results(queue, groups, expected):
    rows = queue.list(THREAD)
    results = {row.task_id: row.result for row in rows if row.status == "done"}
    require(len(rows) == len(expected) and results == expected, "task ledger mismatch")
    active = queue.queue_health(THREAD)["total_active"]
    with closing(groups.blackboard(THREAD)) as board:
        values = Counter(board.snapshot().values())
        writes = board.audit()["write_count"]
    wanted = Counter(expected.values())
    lost = sum((wanted - values).values())
    duplicates = writes - len(values)
    require(values == wanted and active == lost == duplicates == 0, "board ledger mismatch")
    return dict(
        processed=len(results),
        pending=active,
        lost=lost,
        duplicates=duplicates,
        board_writes=writes,
    )


def _recover(queue, groups, expected, admitted):
    _, abandoned = list(expected)[:2]
    before = queue.counts(THREAD)
    require(
        before["done"] == before["working"] == 1 and before["pending"] == len(expected) - 2,
        "unexpected crash state",
    )
    # The controller has observed the writer's exit. This database is private.
    restored = queue.recover_stale_working(max_age_seconds=0)
    recovered = time.perf_counter_ns()
    require(restored == {"requeued": 1, "failed": 0}, "wrong recovery count")
    waits = []
    retry_ns = None
    for task in queue.pending(THREAD):
        key = task.task_id
        claim = queue.claim_execution(key)
        now = time.perf_counter_ns()
        attempt = 2 if key == abandoned else 1
        require(claim and claim.attempts == attempt, "wrong claim generation")
        if key == abandoned:
            retry_ns = now - recovered
            require(not queue.claim(key), "duplicate claim accepted")
            require(not queue.heartbeat(key, expected_attempt=1), "stale heartbeat accepted")
            require(not queue.complete(key, "late", expected_attempt=1), "stale commit accepted")
        else:
            waits.append(now - admitted)
        require(queue.complete(key, expected[key], expected_attempt=attempt), "commit failed")
    require(retry_ns is not None and retry_ns >= 0, "missing retry")
    require(
        not queue.complete(abandoned, "replay", expected_attempt=2), "duplicate commit accepted"
    )
    return dict(
        **_verify_results(queue, groups, expected),
        requeued=restored["requeued"],
        recovered_attempt=2,
        retry_wait_ns=retry_ns,
        stale_heartbeat_rejected=True,
        stale_commit_rejected=True,
        duplicate_commit_rejected=True,
        before_recovery=before,
        waits_ns=waits,
    )


def _worker(size, admitted):
    root = Path.cwd().resolve()
    require(
        size in SIZES
        and root.name.startswith("echo-queue-")
        and os.environ.get("QUEUE_ROOT") == str(root),
        "private working directory required",
    )
    lib = root / "payload" / "packages"
    sys.path.insert(0, str(lib))
    from runtime.memory.cowork import async_work, group_store

    hashes = {}
    for module, name in zip((async_work, group_store), MODULES, strict=True):
        source = Path(module.__file__).resolve()
        require(source == lib / name, "wrong queue source")
        hashes[name] = endurance.digest(source.read_bytes())
    base = root / f"store-{size}"
    groups = group_store.GroupStore(base)
    queue = async_work.AsyncWorkStore(base, groups, max_active_per_thread=size)
    # Identical eight-character prefixes exercise default board key collisions.
    expected = {f"delivery-{i:03d}": f"result-{size}-{i}" for i in range(size)}
    if admitted == 0:
        result = _fill(queue, expected, async_work.AsyncWorkQueueFullError)
    else:
        result = _recover(queue, groups, expected, admitted)
    print(json.dumps(dict(source=hashes, **result)), flush=True)
    if admitted == 0:
        os._exit(INTERRUPTED)


def _launch(root, size, source, admitted=0):
    ram, commit = endurance.capacity()
    require(ram >= 1536 and commit >= 2048, "insufficient host memory")
    env = {k: os.environ[k] for k in ("SystemRoot", "WINDIR", "COMSPEC", "LANG") if k in os.environ}
    for key in (
        "QUEUE_ROOT",
        "TEMP",
        "TMP",
        "TMPDIR",
        "HOME",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "ECHO_HOME",
        "ECHO_DATA_DIR",
    ):
        env[key] = str(root)
    env.update(PYTHON_DOTENV_DISABLED="1", HF_HUB_OFFLINE="1", DO_NOT_TRACK="1")
    exe = sys.executable
    if os.name == "nt":
        # Wait on the actual interpreter, including when the deadline expires.
        env["__PYVENV_LAUNCHER__"] = exe
        exe = sys._base_executable
    proc = subprocess.run(
        [exe, "-I", "-B", str(Path(__file__).resolve()), "--worker", str(size), str(admitted)],
        cwd=root,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        timeout=90,
        check=False,
    )
    require(proc.returncode == (0 if admitted else INTERRUPTED), "unexpected worker exit")
    data = json.loads(proc.stdout)
    require(data.pop("source") == source, "worker source mismatch")
    return dict(exit_code=proc.returncode, **data)


def _batch(root, size, source):
    first = _launch(root, size, source)
    admitted = first.pop("admitted_ns")
    require(0 < admitted <= time.perf_counter_ns(), "bad admission clock")
    second = _launch(root, size, source, admitted)
    waits = sorted(first.pop("waits_ns") + second.pop("waits_ns"))
    require(len(waits) == size and waits[0] >= 0, "incomplete timing")
    return dict(
        enqueued=size,
        writer=first,
        recovery=second,
        first_claim_wait_ms={
            "samples": size,
            **{
                f"p{p}": round(waits[math.ceil(p * size / 100) - 1] / 1e6, 3) for p in (50, 95, 100)
            },
        },
    )


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--sha256", required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)
    if not re.fullmatch("[0-9a-fA-F]{64}", args.sha256) or not args.archive.is_file():
        parser.error("A trusted local ZIP and its SHA-256 are required")
    if args.out.suffix.lower() != ".json" or args.out.exists() or args.out.is_symlink():
        parser.error("Choose a new JSON file")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    report = dict(
        status="failed",
        synthetic=True,
        started_at=endurance.stamp(),
        archive_sha256=args.sha256.lower(),
        probe_sha256=endurance.digest(Path(__file__).read_bytes()),
        scope="Controlled offline AsyncWorkStore recovery, one interrupted claim per batch",
        timing="Monotonic from assign_batch return to first claim return, including recovery worker startup. Retry measured separately from requeue.",
        batches=[],
    )
    with args.out.open("x", encoding="utf8") as output:
        try:
            with tempfile.TemporaryDirectory(prefix="echo-queue-") as tmp:
                root = Path(tmp).resolve()
                manifest = endurance.unpack(
                    args.archive, report["archive_sha256"], root / "payload"
                )
                source = {key: manifest["sha256"]["packages/" + key] for key in MODULES}
                report.update(verified_files=len(manifest["sha256"]), source_sha256=source)
                for size in SIZES:
                    report["batches"].append(_batch(root, size, source))
            report["status"] = "passed"
        except KeyboardInterrupt:
            report["status"] = "stopped"
        except Exception as exc:
            report["failure"] = (
                str(exc) if isinstance(exc, endurance.CheckFailed) else type(exc).__name__
            )
        report["finished_at"] = endurance.stamp()
        print(json.dumps(report, indent=2), file=output)
    print(report["status"])
    return 0 if report["status"] == "passed" else 1


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "--worker":
        _worker(int(sys.argv[2]), int(sys.argv[3]))
    else:
        raise SystemExit(main())
