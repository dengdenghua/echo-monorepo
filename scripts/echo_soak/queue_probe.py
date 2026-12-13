"""Exercise the Echo cowork queue in two short-lived, isolated worker processes."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import time
from collections.abc import Callable
from pathlib import Path

_INTERRUPTED = 73
_THREAD = "endurance"


def _check(ok: bool, message: str) -> None:
    if not ok:
        raise RuntimeError(f"cowork queue: {message}")


def _worker(phase: str, cycle: int, size: int) -> dict[str, int]:
    from runtime.memory.cowork.async_work import AsyncWorkQueueFullError, AsyncWorkStore
    from runtime.memory.cowork.group_store import GroupStore

    _check(
        Path.cwd().name.startswith("queue-")
        and os.environ.get("ECHO_SOAK_QUEUE_TMP") == str(Path.cwd()),
        "worker must run from its coordinator's private directory",
    )
    base = Path.cwd() / "cowork"
    groups = GroupStore(base)
    queue = AsyncWorkStore(base, groups, max_active_per_thread=size)
    # Shared prefixes reproduce the case where multiple results used to overwrite
    # each other on the board even though all task rows reported success.
    expected = {f"handoff-{cycle}-{i}": f"receipt-{cycle}-{i}" for i in range(size)}
    interrupted = next(iter(expected))
    if phase == "fill":
        tasks = queue.assign_batch(
            _THREAD,
            [(key, "member", f"prepare {key}") for key in expected],
            actor="owner",
        )
        peak = int(queue.queue_health(_THREAD)["thread_active"])
        _check(peak == size == len(tasks), f"expected {size}, received {peak}")
        try:
            queue.assign(_THREAD, "member", "overflow", actor="owner")
        except AsyncWorkQueueFullError:
            pass
        else:
            raise RuntimeError("cowork queue: overflow admitted")
        if size > 1:
            committed = tasks[-1].task_id
            _check(queue.claim(committed), "failed initial claim")
            _check(
                queue.complete(committed, expected[committed], expected_attempt=1), "first result"
            )
        _check(queue.claim(interrupted), "cannot create in-flight claim")
        print(
            json.dumps(
                {
                    "enqueued": len(tasks),
                    "peak": peak,
                    "pending": queue.queue_health(_THREAD)["thread_active"],
                }
            ),
            flush=True,
        )
        # Bypass Python cleanup after the database commit, with one claim still open.
        os._exit(_INTERRUPTED)

    _check(phase == "drain", "unknown worker phase")
    before = queue.counts(_THREAD)
    _check(before["working"] == 1 and before["done"] == int(size > 1), f"after crash: {before}")
    # The producer's abnormal exit has been verified by the controller. Only its
    # private database is eligible for immediate lease recovery.
    recovered = queue.recover_stale_working(max_age_seconds=0)
    _check(recovered == {"requeued": 1, "failed": 0}, f"recovery: {recovered}")
    for task in queue.pending(_THREAD):
        key = task.task_id
        claim = queue.claim_execution(key)
        if claim is None:
            raise RuntimeError(f"cowork queue: lost claim {key}")
        if key == interrupted:
            _check(claim.attempts == 2, "claim generation lost")
            _check(not queue.claim(key), "duplicate claim")
            _check(not queue.complete(key, "stale", expected_attempt=1), "stale completion")
        _check(queue.complete(key, expected[key], expected_attempt=claim.attempts), f"commit {key}")
    _check(not queue.complete(interrupted, "replay", expected_attempt=2), "duplicate completion")

    final = {task.task_id: task.result for task in queue.list(_THREAD) if task.status == "done"}
    pending = int(queue.queue_health(_THREAD)["total_active"])
    board = groups.blackboard(_THREAD)
    try:
        values = list(board.snapshot().values())
        writes = board.audit()["write_count"]
    finally:
        board.close()
    lost = len(set(expected.values()) - set(values))
    duplicates = writes - len(set(values))
    _check(
        final == expected and pending == lost == duplicates == 0 and len(values) == size,
        f"done={len(final)}, pending={pending}, lost={lost}, duplicates={duplicates}",
    )
    return {
        "processed": len(final),
        "pending": pending,
        "duplicates": duplicates,
        "lost": lost,
        "requeued": recovered["requeued"],
        "board_writes": writes,
    }


def run_cycle(
    root: Path,
    cycle: int,
    size: int = 32,
    *,
    source: Path | None = None,
    on_filled: Callable[[int, int, int], None] | None = None,
    run_worker: Callable[..., subprocess.CompletedProcess] | None = None,
) -> dict[str, int]:
    """Return measured counts or raise on any incomplete or inconsistent recovery."""
    if type(size) is not int or not 1 <= size <= 512:
        raise ValueError("size must be between 1 and 512")
    if type(cycle) is not int or cycle < 0:
        raise ValueError("cycle must be a nonnegative integer")
    root.mkdir(parents=True, exist_ok=True)
    script = Path(__file__).resolve()
    started = time.monotonic()
    metrics: dict[str, int] = {}
    with tempfile.TemporaryDirectory(dir=root.resolve(), prefix="queue-") as workdir:
        env = {
            **os.environ,
            "ECHO_HOME": workdir,
            "ECHO_DATA_DIR": workdir,
            "ECHO_SOAK_QUEUE_TMP": workdir,
            "PYTHONPATH": str(source or script.parents[2] / "packages" / "echo-runtime"),
        }
        for phase, exit_code in (("fill", _INTERRUPTED), ("drain", 0)):
            result = (run_worker or subprocess.run)(
                [sys.executable, "-B", "-X", "utf8", str(script), phase, str(cycle), str(size)],
                cwd=workdir,
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
                timeout=60,
            )
            _check(
                result.returncode == exit_code,
                f"{phase} exit {result.returncode}: {result.stderr[-800:]}",
            )
            metrics.update(json.loads(result.stdout))
            if phase == "fill" and on_filled:
                on_filled(metrics["enqueued"], metrics["peak"], metrics["pending"])
    metrics["elapsed_ms"] = round((time.monotonic() - started) * 1000)
    return metrics


if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[1] not in ("fill", "drain"):
        raise SystemExit("Use run_cycle(root, cycle, size) from the soak controller.")
    print(json.dumps(_worker(sys.argv[1], int(sys.argv[2]), int(sys.argv[3]))))
