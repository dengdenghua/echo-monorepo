"""Shared keep-alive HTTP client pool for synchronous model routers."""

from __future__ import annotations

import atexit
import logging
import threading
from typing import Any

_logger = logging.getLogger(__name__)

try:
    import httpx as _real_httpx  # type: ignore[import-untyped]

    _REAL_HTTPX_CLIENT: Any = getattr(_real_httpx, "Client", None)
except ImportError:  # pragma: no cover
    _REAL_HTTPX_CLIENT = None

_POOL_LOCK = threading.Lock()
_POOLED_CLIENTS: dict[tuple[int, tuple[Any, ...]], Any] = {}
_ATEXIT_REGISTERED = False


def _timeout_key(timeout: Any) -> tuple[Any, ...]:
    if timeout is None or isinstance(timeout, (int, float)):
        return ("scalar", float(timeout) if timeout is not None else None)
    if all(hasattr(timeout, attr) for attr in ("connect", "read", "write", "pool")):
        return (
            "timeout",
            timeout.connect,
            timeout.read,
            timeout.write,
            timeout.pool,
        )
    return ("repr", repr(timeout))


def close_pooled_httpx_clients() -> None:
    """Close and clear every pooled synchronous httpx client."""
    with _POOL_LOCK:
        clients = list(_POOLED_CLIENTS.values())
        _POOLED_CLIENTS.clear()
    for client in clients:
        close = getattr(client, "close", None)
        if callable(close):
            try:
                close()
            except Exception as exc:  # noqa: BLE001 — teardown must stay best-effort
                _logger.debug("closing pooled httpx client failed: %s", exc)


def get_pooled_httpx_client(httpx_module: Any, *, timeout: Any) -> tuple[Any, bool]:
    """Return ``(client, close_after)`` reusing real ``httpx.Client`` pools.

    Monkeypatched test doubles receive a fresh client with ``close_after=True``
    so per-test fakes retain their original close and lifecycle assertions.
    """
    global _ATEXIT_REGISTERED
    client_cls = getattr(httpx_module, "Client", None)
    if client_cls is None or _REAL_HTTPX_CLIENT is None or client_cls is not _REAL_HTTPX_CLIENT:
        return client_cls(timeout=timeout), True

    pool_key = (id(client_cls), _timeout_key(timeout))
    with _POOL_LOCK:
        existing = _POOLED_CLIENTS.get(pool_key)
        if existing is not None and not getattr(existing, "is_closed", False):
            return existing, False
        limits_cls = getattr(httpx_module, "Limits", None)
        if callable(limits_cls):
            limits = limits_cls(
                max_keepalive_connections=20,
                max_connections=64,
                keepalive_expiry=60.0,
            )
            client = client_cls(timeout=timeout, limits=limits)
        else:
            client = client_cls(timeout=timeout)
        _POOLED_CLIENTS[pool_key] = client
        if not _ATEXIT_REGISTERED:
            atexit.register(close_pooled_httpx_clients)
            _ATEXIT_REGISTERED = True
        return client, False
