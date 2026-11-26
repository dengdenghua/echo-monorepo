"""Warm ACP process/session reuse pool scoped to a running asyncio event loop."""

from __future__ import annotations

import asyncio
import contextlib
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from runtime.execution.acp_client import AcpClient, PermissionHandler, UpdateHandler


@dataclass(frozen=True, slots=True)
class AcpPoolKey:
    """Cache key isolating processes by event loop, command, workspace, and config."""

    loop_id: int
    engine: str
    argv: tuple[str, ...]
    cwd: str
    config_fingerprint: str = ""
    capabilities_fingerprint: str = ""
    thread_id: str = ""


@dataclass
class _PoolEntry:
    key: AcpPoolKey
    client: AcpClient
    last_used: float
    last_session_id: str | None = None
    cleanup: Callable[[], None] | None = None


class AcpSessionPool:
    """Reusable pool of initialized ACP agent subprocesses with bounded idle TTL."""

    def __init__(
        self,
        *,
        idle_ttl_seconds: float = 180.0,
        max_entries: int = 8,
    ) -> None:
        self.idle_ttl_seconds = max(0.0, float(idle_ttl_seconds))
        self.max_entries = max(1, int(max_entries))
        self._entries: dict[AcpPoolKey, _PoolEntry] = {}
        self._lock = asyncio.Lock()

    async def _close_entry(self, entry: _PoolEntry) -> None:
        with contextlib.suppress(Exception):
            await entry.client.aclose()
        if entry.cleanup is not None:
            with contextlib.suppress(Exception):
                entry.cleanup()

    async def prune_expired(self) -> None:
        loop_id = id(asyncio.get_running_loop())
        now = time.monotonic()
        stale: list[_PoolEntry] = []
        async with self._lock:
            for key, entry in list(self._entries.items()):
                if key.loop_id != loop_id:
                    continue
                expired = (now - entry.last_used) > self.idle_ttl_seconds
                if expired or not entry.client.is_running():
                    stale.append(self._entries.pop(key))
        for entry in stale:
            await self._close_entry(entry)

    async def acquire(
        self,
        key: AcpPoolKey,
        factory: Callable[[], Awaitable[tuple[AcpClient, Callable[[], None] | None]]],
        *,
        permission_handler: PermissionHandler | None = None,
        on_update: UpdateHandler | None = None,
        capabilities: Any = None,
    ) -> tuple[AcpClient, Callable[[], None] | None, str | None, bool]:
        """Acquire a warm initialized client or build a fresh one.

        Returns ``(client, cleanup_cb, last_session_id, reused)``.
        """
        await self.prune_expired()
        reused_entry: _PoolEntry | None = None
        async with self._lock:
            candidate = self._entries.pop(key, None)
            if candidate is not None and candidate.client.is_running():
                reused_entry = candidate
        if reused_entry is not None:
            reused_entry.client.set_handlers(
                permission_handler=permission_handler,
                on_update=on_update,
                capabilities=capabilities,
            )
            return (
                reused_entry.client,
                reused_entry.cleanup,
                reused_entry.last_session_id,
                True,
            )
        if candidate is not None:
            await self._close_entry(candidate)
        client, cleanup = await factory()
        return client, cleanup, None, False

    async def release(
        self,
        key: AcpPoolKey,
        client: AcpClient,
        *,
        cleanup: Callable[[], None] | None = None,
        last_session_id: str | None = None,
        reusable: bool = True,
    ) -> None:
        """Return a healthy client to the pool or tear it down immediately."""
        if not reusable or self.idle_ttl_seconds <= 0 or not client.is_running():
            await self._close_entry(
                _PoolEntry(
                    key=key,
                    client=client,
                    last_used=time.monotonic(),
                    last_session_id=last_session_id,
                    cleanup=cleanup,
                )
            )
            return
        client.set_handlers(permission_handler=None, on_update=None, capabilities=None)
        evicted: list[_PoolEntry] = []
        async with self._lock:
            existing = self._entries.pop(key, None)
            if existing is not None:
                evicted.append(existing)
            while len(self._entries) >= self.max_entries:
                oldest_key = min(self._entries, key=lambda k: self._entries[k].last_used)
                evicted.append(self._entries.pop(oldest_key))
            self._entries[key] = _PoolEntry(
                key=key,
                client=client,
                last_used=time.monotonic(),
                last_session_id=last_session_id,
                cleanup=cleanup,
            )
        for entry in evicted:
            await self._close_entry(entry)

    async def aclose_all(self) -> None:
        async with self._lock:
            entries = list(self._entries.values())
            self._entries.clear()
        for entry in entries:
            await self._close_entry(entry)


def runtime_acp_pool(runtime: Any) -> AcpSessionPool | None:
    """Return an attached :class:`AcpSessionPool` on a realtime runtime if present, or create one."""
    if runtime is None:
        return None
    pool = getattr(runtime, "_acp_session_pool", None)
    if isinstance(pool, AcpSessionPool):
        return pool
    pool = AcpSessionPool()
    with contextlib.suppress(AttributeError):
        runtime._acp_session_pool = pool  # noqa: SLF001
    return pool if getattr(runtime, "_acp_session_pool", None) is pool else None


__all__ = [
    "AcpPoolKey",
    "AcpSessionPool",
    "runtime_acp_pool",
]
