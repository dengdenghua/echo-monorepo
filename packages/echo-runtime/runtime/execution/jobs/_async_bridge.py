"""Shared background asyncio event loop for sync worker threads."""

from __future__ import annotations

import asyncio
import atexit
import concurrent.futures
import contextlib
import contextvars
import inspect
import threading
from collections.abc import Awaitable
from typing import Any, TypeVar

_T = TypeVar("_T")

_lock = threading.Lock()
_loop: asyncio.AbstractEventLoop | None = None
_thread: threading.Thread | None = None
_atexit_registered = False


def _shutdown_background_loop() -> None:
    global _loop, _thread
    with _lock:
        loop = _loop
        thread = _thread
        _loop = None
        _thread = None
    if loop is not None and not loop.is_closed():
        with contextlib.suppress(RuntimeError):
            loop.call_soon_threadsafe(loop.stop)
    if thread is not None and thread.is_alive() and thread is not threading.current_thread():
        thread.join(timeout=2.0)
    if loop is not None and not loop.is_closed():
        with contextlib.suppress(RuntimeError):
            loop.close()


def get_background_loop() -> asyncio.AbstractEventLoop:
    """Return a shared, daemon-backed running asyncio event loop."""
    global _loop, _thread, _atexit_registered
    with _lock:
        if (
            _loop is not None
            and not _loop.is_closed()
            and _thread is not None
            and _thread.is_alive()
        ):
            return _loop
        ready = threading.Event()
        holder: list[asyncio.AbstractEventLoop] = []

        def _runner() -> None:
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)
            holder.append(loop)
            loop.call_soon(ready.set)
            try:
                loop.run_forever()
            finally:
                with contextlib.suppress(Exception):
                    pending = asyncio.all_tasks(loop)
                    for task in pending:
                        task.cancel()
                    if pending:
                        loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
                loop.close()

        thread = threading.Thread(target=_runner, name="echo-async-bridge", daemon=True)
        thread.start()
        ready.wait(timeout=5.0)
        if not holder:
            raise RuntimeError("failed to start background asyncio event loop")
        _loop = holder[0]
        _thread = thread
        if not _atexit_registered:
            atexit.register(_shutdown_background_loop)
            _atexit_registered = True
        return _loop


def run_coro_sync(awaitable: Awaitable[_T], *, timeout: float | None = None) -> _T:
    """Execute *awaitable* on the shared background loop while preserving ContextVars."""
    loop = get_background_loop()
    ctx = contextvars.copy_context()
    future: concurrent.futures.Future[_T] = concurrent.futures.Future()
    task_holder: list[asyncio.Task[Any]] = []

    async def _drive() -> _T:
        if inspect.iscoroutine(awaitable):
            return await awaitable
        return await awaitable  # type: ignore[misc]

    def _start() -> None:
        if future.cancelled():
            if inspect.iscoroutine(awaitable):
                awaitable.close()
            return
        task = loop.create_task(_drive())
        task_holder.append(task)

        def _done(completed: asyncio.Task[Any]) -> None:
            if future.done():
                return
            if completed.cancelled():
                future.cancel()
                return
            exc = completed.exception()
            if exc is not None:
                future.set_exception(exc)
            else:
                future.set_result(completed.result())

        task.add_done_callback(_done)

    loop.call_soon_threadsafe(_start, context=ctx)
    try:
        return future.result(timeout=timeout)
    except BaseException:
        future.cancel()
        if task_holder:
            with contextlib.suppress(RuntimeError):
                loop.call_soon_threadsafe(task_holder[0].cancel)
        raise
