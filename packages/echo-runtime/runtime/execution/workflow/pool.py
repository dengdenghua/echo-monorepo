"""Warm subprocess pool for low-latency isolated PTC workflow execution.

Each pooled worker runs at most one script and exits cleanly, preserving full
per-run Bubblewrap / Job Object isolation and zero cross-run state reuse while
amortizing Python subprocess boot latency across consecutive ``run_code_query``
calls.
"""

from __future__ import annotations

import atexit
import contextlib
import logging
import os
import subprocess
import threading

from .sandbox import WorkerLaunch, WorkflowSandboxUnavailable, prepare_worker_launch

_logger = logging.getLogger("runtime.execution.workflow.pool")


def is_warm_pool_enabled() -> bool:
    """Return whether pre-warmed PTC worker subprocesses are enabled."""
    raw = os.environ.get("ECHO_PTC_WARM_POOL", "1").strip().lower()
    return raw not in {"0", "false", "off", "no"}


def _dispose_worker(launch: WorkerLaunch, proc: subprocess.Popen[bytes]) -> None:
    try:
        from runtime.platform.process.tree import close_process_job, terminate_process_tree

        if proc.poll() is None:
            terminate_process_tree(proc)
        with contextlib.suppress(subprocess.TimeoutExpired, OSError):
            proc.wait(timeout=0.5)
        close_process_job(proc)
    except Exception:  # noqa: BLE001 — worker teardown is best-effort
        with contextlib.suppress(OSError):
            proc.kill()
    finally:
        with contextlib.suppress(OSError):
            launch.close()


class WorkflowWorkerPool:
    """Thread-safe lazy pool of idle single-use isolated workflow workers."""

    def __init__(self, *, max_idle: int = 1) -> None:
        self._max_idle = max(0, min(2, int(max_idle)))
        self._lock = threading.Lock()
        self._idle: list[tuple[WorkerLaunch, subprocess.Popen[bytes]]] = []
        self._spawning = 0
        self._closed = False

    @property
    def idle_count(self) -> int:
        with self._lock:
            return len(self._idle)

    def acquire(self) -> tuple[WorkerLaunch, subprocess.Popen[bytes]] | None:
        """Pop one live warm worker if ready and asynchronously replenish the pool."""
        if self._max_idle <= 0:
            return None
        chosen: tuple[WorkerLaunch, subprocess.Popen[bytes]] | None = None
        stale: list[tuple[WorkerLaunch, subprocess.Popen[bytes]]] = []
        with self._lock:
            if self._closed:
                return None
            while self._idle:
                launch, proc = self._idle.pop()
                if proc.poll() is None:
                    chosen = (launch, proc)
                    break
                stale.append((launch, proc))
            need_replenish = (
                not self._closed and (len(self._idle) + self._spawning) < self._max_idle
            )
            if need_replenish:
                self._spawning += 1
        for launch, proc in stale:
            _dispose_worker(launch, proc)
        if need_replenish:
            threading.Thread(
                target=self._replenish_one,
                name="ptc-worker-warm",
                daemon=True,
            ).start()
        return chosen

    def _replenish_one(self) -> None:
        launch: WorkerLaunch | None = None
        proc: subprocess.Popen[bytes] | None = None
        try:
            from runtime.platform.process.tree import spawn_in_job

            from .engine import worker_env

            launch = prepare_worker_launch(worker_env())
            proc = spawn_in_job(
                launch.argv,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                env=launch.env,
                cwd=launch.cwd,
            )
        except (OSError, WorkflowSandboxUnavailable) as exc:
            _logger.debug("PTC warm worker spawn skipped: %s", exc)
            if launch is not None:
                with contextlib.suppress(OSError):
                    launch.close()
            launch = None
            proc = None
        except Exception:  # noqa: BLE001 — warm-up failures must stay silent
            _logger.debug("PTC warm worker spawn failed", exc_info=True)
            if launch is not None:
                with contextlib.suppress(OSError):
                    launch.close()
            launch = None
            proc = None

        discard: tuple[WorkerLaunch, subprocess.Popen[bytes]] | None = None
        with self._lock:
            self._spawning = max(0, self._spawning - 1)
            if launch is not None and proc is not None:
                if self._closed or len(self._idle) >= self._max_idle or proc.poll() is not None:
                    discard = (launch, proc)
                else:
                    self._idle.append((launch, proc))
        if discard is not None:
            _dispose_worker(*discard)

    def close_all(self) -> None:
        """Terminate every idle warm worker and prevent further replenishment."""
        with self._lock:
            self._closed = True
            items = list(self._idle)
            self._idle.clear()
        for launch, proc in items:
            _dispose_worker(launch, proc)


_POOL_LOCK = threading.Lock()
_DEFAULT_POOL: WorkflowWorkerPool | None = None
_ATEXIT_REGISTERED = False


def get_ptc_worker_pool() -> WorkflowWorkerPool:
    """Return the process-wide lazy warm pool for read-only PTC runs."""
    global _DEFAULT_POOL, _ATEXIT_REGISTERED
    with _POOL_LOCK:
        if _DEFAULT_POOL is None:
            _DEFAULT_POOL = WorkflowWorkerPool(max_idle=1)
        if not _ATEXIT_REGISTERED:
            atexit.register(shutdown_ptc_worker_pool)
            _ATEXIT_REGISTERED = True
        return _DEFAULT_POOL


def shutdown_ptc_worker_pool() -> None:
    """Cleanly terminate all idle workers in the process-wide PTC pool."""
    global _DEFAULT_POOL
    with _POOL_LOCK:
        pool = _DEFAULT_POOL
        _DEFAULT_POOL = None
    if pool is not None:
        pool.close_all()


__all__ = [
    "WorkflowWorkerPool",
    "get_ptc_worker_pool",
    "is_warm_pool_enabled",
    "shutdown_ptc_worker_pool",
]
