"""Versioned ASGI lifespan hook adapter backed by ``runtime.platform.ui.lifespan``."""

from __future__ import annotations

from runtime.platform.ui.lifespan import (
    get_lifespan_registry,
    register_shutdown,
    register_startup,
)

__all__ = [
    "get_lifespan_registry",
    "register_shutdown",
    "register_startup",
]
