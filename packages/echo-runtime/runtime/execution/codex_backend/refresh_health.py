"""Remember recent Codex credential refresh failures for routing.

Readiness is a read-only configuration probe: it cannot tell that a stored
ChatGPT login has expired until the execution boundary tries to refresh it.
When that refresh fails, Auto routing would otherwise keep choosing Codex and
fail every following turn the same way. This process-local note lets the next
readiness probe report the account as unavailable for a short cool-down, so
Auto settles on another engine *before* any effect. Explicit Codex choices
still fail closed with the engine's own reason.
"""

from __future__ import annotations

import threading
import time
from pathlib import Path
from typing import Any

#: How long a failed refresh keeps Auto away from Codex.
REFRESH_FAILURE_TTL_S = 600.0

_lock = threading.Lock()
_failures: dict[str, float] = {}


def _key(state_root: Path, scope: Any) -> str:
    tenant = getattr(scope, "tenant_id", None)
    actor = getattr(scope, "actor_id", None)
    return f"{Path(state_root).resolve()}|{tenant or '-'}|{actor or '-'}"


def record_refresh_failure(state_root: Path, scope: Any, *, now: float | None = None) -> None:
    with _lock:
        _failures[_key(state_root, scope)] = time.monotonic() if now is None else now


def clear_refresh_failure(state_root: Path, scope: Any) -> None:
    with _lock:
        _failures.pop(_key(state_root, scope), None)


def recent_refresh_failure(state_root: Path, scope: Any, *, now: float | None = None) -> bool:
    key = _key(state_root, scope)
    current = time.monotonic() if now is None else now
    with _lock:
        failed_at = _failures.get(key)
        if failed_at is None:
            return False
        if current - failed_at >= REFRESH_FAILURE_TTL_S:
            _failures.pop(key, None)
            return False
        return True


__all__ = [
    "REFRESH_FAILURE_TTL_S",
    "clear_refresh_failure",
    "record_refresh_failure",
    "recent_refresh_failure",
]
