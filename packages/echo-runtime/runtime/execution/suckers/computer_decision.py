"""Require one complete text decision before decoding any computer action."""

from __future__ import annotations

from typing import Any


def complete_decision(response: Any) -> bool:
    """Disallow partial text even when its visible prefix is a valid action."""
    reason = getattr(response, "finish_reason", "stop")
    return (
        isinstance(reason, str)
        and reason.casefold() in ("stop", "end_turn", "completed")
        and not getattr(response, "tool_calls", None)
        and isinstance(getattr(response, "text", None), str)
    )
