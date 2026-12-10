"""Built-in agent category mapping shared across platform and gateway."""

from __future__ import annotations


def category_for_agent(agent_id: str | None) -> str:
    """Return the marketplace/roster category for a known built-in agent id."""
    if agent_id in {"coder", "kane"}:
        return "coder"
    if agent_id in {"general", "eve", "echo"}:
        return "assistant"
    if agent_id in {"ecommerce_mind", "shion"}:
        return "specialist"
    if agent_id in {"vibe_selling", "luna"}:
        return "creative"
    if agent_id in {"desktop_operator", "admin", "raven", "leon"}:
        return "automation"
    return "assistant"


_category_for = category_for_agent

__all__ = ["_category_for", "category_for_agent"]
