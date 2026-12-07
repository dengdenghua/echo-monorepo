"""Propagate cooperative turn cancellation into synchronous HostToolBroker calls."""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import Callable
from typing import Any, TypeVar

from runtime.safety.approval.cancellation import CancellationSource, scoped_cancellation

_T = TypeVar("_T")


async def run_broker_sync(
    is_interrupted: Callable[[], bool],
    fn: Callable[..., _T],
    *args: Any,
) -> _T:
    """Execute ``fn(*args)`` in a worker thread under a turn-linked cancellation token.

    External CLI/app-server drivers pass ``is_interrupted`` callbacks rather than
    entering ``scoped_cancellation(...)``. Without bridging that predicate into a
    thread-local ``CancellationSource``, blocking subprocesses inside ``stream_run``
    cannot observe turn stops and keep running orphaned until timeout.
    """
    source = CancellationSource()
    stop_watch = asyncio.Event()

    async def _watch_interrupt() -> None:
        while not stop_watch.is_set() and not source.is_cancelled:
            try:
                if is_interrupted():
                    source.cancel(reason="outer Echo turn was interrupted")
                    return
            except Exception:  # noqa: BLE001 — broken predicate fails closed
                source.cancel(reason="outer Echo turn interrupt check failed")
                return
            try:
                await asyncio.wait_for(stop_watch.wait(), timeout=0.1)
            except TimeoutError:
                continue

    def _run_scoped() -> _T:
        with scoped_cancellation(source.token):
            return fn(*args)

    watcher = asyncio.create_task(_watch_interrupt())
    try:
        return await asyncio.to_thread(_run_scoped)
    except BaseException:
        if not source.is_cancelled:
            source.cancel(reason="broker tool task cancelled")
        raise
    finally:
        stop_watch.set()
        watcher.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await watcher
