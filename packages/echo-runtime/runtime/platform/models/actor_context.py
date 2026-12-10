"""Provider-neutral actor context for model-router and runtime calls.

The ``current_actor`` ContextVar carries the human / API identity down
through process sessions and adapters without coupling ``platform`` callers
to upper ``sensing`` layers.
"""

from __future__ import annotations

import contextvars

current_actor: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "model_router_current_actor",
    default=None,
)

__all__ = ["current_actor"]
