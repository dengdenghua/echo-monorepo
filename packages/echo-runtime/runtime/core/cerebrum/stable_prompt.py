"""Backward-compatible re-export facade for :mod:`runtime.platform.context.stable_prompt`."""

from __future__ import annotations

from runtime.platform.context.stable_prompt import (
    StablePromptBuilder as StablePromptBuilder,
)
from runtime.platform.context.stable_prompt import (
    render_volatile_as_user_message as render_volatile_as_user_message,
)

__all__ = [
    "StablePromptBuilder",
    "render_volatile_as_user_message",
]
