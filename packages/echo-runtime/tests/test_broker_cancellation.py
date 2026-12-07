"""Verify cooperative interrupt propagation inside HostToolBroker worker threads."""

from __future__ import annotations

import asyncio
import threading

import pytest

from runtime.execution.tool_engine._broker_cancellation import run_broker_sync
from runtime.safety.approval.cancellation import current_cancellation_token


@pytest.mark.asyncio
async def test_run_broker_sync_cancels_blocking_worker_on_interrupt() -> None:
    interrupted = False
    started = threading.Event()
    observed_cancelled = threading.Event()

    def _blocking_worker() -> str:
        started.set()
        token = current_cancellation_token()
        while not token.is_cancelled:
            threading.Event().wait(0.01)
        observed_cancelled.set()
        return "cancelled"

    async def _trip_interrupt() -> None:
        nonlocal interrupted
        while not started.is_set():
            await asyncio.sleep(0.01)
        interrupted = True

    tripper = asyncio.create_task(_trip_interrupt())
    try:
        result = await asyncio.wait_for(
            run_broker_sync(lambda: interrupted, _blocking_worker),
            timeout=3.0,
        )
    finally:
        await tripper

    assert result == "cancelled"
    assert observed_cancelled.is_set()
