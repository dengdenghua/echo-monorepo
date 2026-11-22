"""Cordis-inspired reversible plugin effect scope (LIFO teardown)."""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from uuid import uuid4

_LOG = logging.getLogger("echo.platform.plugin_reversibility")


@dataclass(frozen=True, slots=True)
class TrackedEffect:
    effect_id: str
    kind: str
    label: str
    undo: Callable[[], Any]


class PluginEffectScope:
    """Tracks side effects introduced by a loaded plugin and unwinds them LIFO on unload."""

    def __init__(self, plugin_name: str) -> None:
        self.plugin_name = plugin_name
        self._lock = threading.RLock()
        self._effects: list[TrackedEffect] = []
        self._disposed = False

    def track(self, kind: str, label: str, undo: Callable[[], Any]) -> str:
        effect_id = f"eff_{uuid4().hex[:10]}"
        effect = TrackedEffect(effect_id=effect_id, kind=kind, label=label, undo=undo)
        with self._lock:
            if self._disposed:
                raise RuntimeError(
                    f"plugin effect scope {self.plugin_name!r} is already disposed"
                )
            self._effects.append(effect)
        return effect_id

    def track_tool(self, name: str, undo: Callable[[], Any]) -> str:
        return self.track("tool", name, undo)

    def track_hook(self, name: str, undo: Callable[[], Any]) -> str:
        return self.track("hook", name, undo)

    def track_route(self, path: str, undo: Callable[[], Any]) -> str:
        return self.track("route", path, undo)

    def track_service(self, name: str, undo: Callable[[], Any]) -> str:
        return self.track("service", name, undo)

    def track_disposable(self, label: str, undo: Callable[[], Any]) -> str:
        return self.track("disposable", label, undo)

    def active_effects(self) -> list[dict[str, str]]:
        with self._lock:
            return [
                {"effect_id": eff.effect_id, "kind": eff.kind, "label": eff.label}
                for eff in self._effects
            ]

    def dispose_all(self) -> dict[str, Any]:
        with self._lock:
            if self._disposed and not self._effects:
                return {"reversed": 0, "errors": []}
            pending = list(reversed(self._effects))
            self._effects.clear()
            self._disposed = True

        reversed_count = 0
        errors: list[str] = []
        for eff in pending:
            try:
                eff.undo()
                reversed_count += 1
            except Exception as exc:  # noqa: BLE001 — isolate cleanup errors so remaining effects unwind
                _LOG.warning(
                    "Plugin %s failed reversing %s:%s: %s",
                    self.plugin_name,
                    eff.kind,
                    eff.label,
                    exc,
                )
                errors.append(f"{eff.kind}:{eff.label}: {exc}")
        return {"reversed": reversed_count, "errors": errors}


__all__ = ["PluginEffectScope", "TrackedEffect"]
