"""Structured deprecation telemetry for legacy text-parsed ReAct invocations."""

from __future__ import annotations

import logging
import os
import sys
from threading import Lock
from typing import Any

_logger = logging.getLogger("echo.react_deprecation")
_LOCK = Lock()
_TOTAL_INVOCATIONS = 0
_BY_CALLER: dict[str, int] = {}
_LOGGED_CALLERS: set[str] = set()

RETIREMENT_PHASE = "phase_3_adapter_ready"


def _running_under_tests() -> bool:
    return bool(os.environ.get("PYTEST_CURRENT_TEST")) or "pytest" in sys.modules


def record_react_legacy_invocation(caller: str, *, reason: str = "") -> None:
    """Record one legacy ``react_loop`` invocation and warn once per caller."""
    global _TOTAL_INVOCATIONS
    normalized_caller = (caller or "unknown").strip() or "unknown"
    should_log = False
    with _LOCK:
        _TOTAL_INVOCATIONS += 1
        _BY_CALLER[normalized_caller] = _BY_CALLER.get(normalized_caller, 0) + 1
        if normalized_caller not in _LOGGED_CALLERS:
            _LOGGED_CALLERS.add(normalized_caller)
            should_log = not _running_under_tests()
    if should_log:
        _logger.warning(
            "Legacy ReAct loop invoked (caller=%s, reason=%s, phase=%s); "
            "native tool_use / TextToolAdapterRouter via agent_loop is preferred.",
            normalized_caller,
            reason or "fallback",
            RETIREMENT_PHASE,
        )


def get_react_deprecation_snapshot() -> dict[str, Any]:
    """Return thread-safe telemetry counters for ReAct retirement tracking."""
    with _LOCK:
        return {
            "total_invocations": _TOTAL_INVOCATIONS,
            "by_caller": dict(_BY_CALLER),
            "retirement_phase": RETIREMENT_PHASE,
        }


def reset_react_deprecation_stats() -> None:
    """Clear deprecation counters (intended for isolated unit tests)."""
    global _TOTAL_INVOCATIONS
    with _LOCK:
        _TOTAL_INVOCATIONS = 0
        _BY_CALLER.clear()
        _LOGGED_CALLERS.clear()
