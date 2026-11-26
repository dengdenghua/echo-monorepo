"""ASGI lifespan hook registry and FastAPI/APIRouter adapters."""

from __future__ import annotations

import inspect
import logging
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from typing import Any

_LOG = logging.getLogger(__name__)

_REGISTRY_ATTR = "_echo_lifespan_registry"
_ATTACHED_ATTR = "_echo_lifespan_attached"


async def _invoke_hook(fn: Callable[[], Any]) -> None:
    result = fn()
    if inspect.isawaitable(result):
        await result


@dataclass
class LifespanRegistry:
    """Ordered ASGI startup (FIFO) and shutdown (LIFO) hooks for one app or router."""

    startup_hooks: list[Callable[[], Any]] = field(default_factory=list)
    shutdown_hooks: list[Callable[[], Any]] = field(default_factory=list)

    async def run_startup(self) -> None:
        """Execute startup hooks in registration order; exceptions propagate."""
        for hook in list(self.startup_hooks):
            await _invoke_hook(hook)

    async def run_shutdown(self) -> None:
        """Execute shutdown hooks in reverse order; exceptions are isolated."""
        for hook in reversed(list(self.shutdown_hooks)):
            try:
                await _invoke_hook(hook)
            except Exception:  # noqa: BLE001 — isolate shutdown errors so remaining hooks run
                _LOG.exception("ASGI shutdown hook %r failed", hook)


def get_lifespan_registry(target: Any) -> LifespanRegistry:
    """Return (creating if absent) the LifespanRegistry bound to an app or router."""
    holder = target.state if hasattr(target, "state") else target
    registry = getattr(holder, _REGISTRY_ATTR, None)
    if isinstance(registry, LifespanRegistry):
        return registry
    registry = LifespanRegistry()
    setattr(holder, _REGISTRY_ATTR, registry)
    return registry


@asynccontextmanager
async def _run_registry_lifespan(registry: LifespanRegistry) -> AsyncIterator[None]:
    await registry.run_startup()
    try:
        yield
    finally:
        await registry.run_shutdown()


@asynccontextmanager
async def app_lifespan(app: Any) -> AsyncIterator[None]:
    """Primary FastAPI lifespan handler driving ``get_lifespan_registry(app)``."""
    registry = get_lifespan_registry(app)
    async with _run_registry_lifespan(registry):
        yield


def _merge_contexts(first: Any, second: Any) -> Any:
    @asynccontextmanager
    async def _composed_lifespan(app: Any) -> AsyncIterator[Any]:
        async with first(app) as first_state, second(app) as second_state:
            if first_state is None and second_state is None:
                yield None
            else:
                yield {**(first_state or {}), **(second_state or {})}

    return _composed_lifespan


def _ensure_lifespan_attached(target: Any, registry: LifespanRegistry) -> None:
    if hasattr(target, "state") and hasattr(target, "router"):
        if getattr(target.state, _ATTACHED_ATTR, False):
            return
        if target.router.lifespan_context is not app_lifespan:
            previous = target.router.lifespan_context
            if callable(previous):
                target.router.lifespan_context = _merge_contexts(previous, app_lifespan)
            else:
                target.router.lifespan_context = app_lifespan
        setattr(target.state, _ATTACHED_ATTR, True)
        return

    if hasattr(target, "lifespan_context"):
        if getattr(target, _ATTACHED_ATTR, False):
            return
        previous = target.lifespan_context

        @asynccontextmanager
        async def _router_lifespan(_app: Any) -> AsyncIterator[None]:
            async with _run_registry_lifespan(registry):
                yield

        if callable(previous):
            target.lifespan_context = _merge_contexts(previous, _router_lifespan)
        else:
            target.lifespan_context = _router_lifespan
        setattr(target, _ATTACHED_ATTR, True)


def register_startup(target: Any, fn: Callable[[], Any]) -> Callable[[], Any]:
    """Register a sync or async startup callback via ASGI lifespan."""
    registry = get_lifespan_registry(target)
    _ensure_lifespan_attached(target, registry)
    registry.startup_hooks.append(fn)
    return fn


def register_shutdown(target: Any, fn: Callable[[], Any]) -> Callable[[], Any]:
    """Register a sync or async shutdown callback via ASGI lifespan."""
    registry = get_lifespan_registry(target)
    _ensure_lifespan_attached(target, registry)
    registry.shutdown_hooks.append(fn)
    return fn


__all__ = [
    "LifespanRegistry",
    "app_lifespan",
    "get_lifespan_registry",
    "register_shutdown",
    "register_startup",
]
