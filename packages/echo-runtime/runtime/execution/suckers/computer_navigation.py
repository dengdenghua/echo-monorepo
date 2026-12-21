"""Short-lived memory for repeated desktop navigation.

Remember *transitions*, not just repeated buttons. Two different forms can
use the same coordinates. Files have stronger per-output progress checks
and do not use this heuristic. No caption, typed value or window handle
is added to the transcript or returned with a result.
"""

from __future__ import annotations

import hashlib
import json
from collections import deque
from pathlib import Path
from typing import Any

from .computer_use_guard import effect_steps

_MAX_PERIOD = 8
_MAX_EDGES = 48


def view_signature(
    window: tuple[int, int] | None, controls: list[dict[str, Any]], path: str
) -> bytes:
    # Stopping an action requires much more than a similar perceptual hash
    # or the first few UIA controls. Any change breaks the sequence.
    try:
        data = json.dumps(
            [window, controls], sort_keys=True, allow_nan=False, separators=(",", ":")
        )
        signature = hashlib.sha256(data.encode())
        if path:
            with Path(path).open("rb") as stream:
                signature.update(b"screen")
                signature.update(hashlib.file_digest(stream, "sha256").digest())
        elif not controls:
            return b""
        return signature.digest()
    except (ValueError, OSError, TypeError, RecursionError, OverflowError):
        return b""


def _target(action: dict[str, Any]) -> bytes:
    name = action.get("action")
    if name == "click":
        fields = [name, action.get("x"), action.get("y"), action.get("button", "left")]
    elif name == "focus_window" and isinstance(action.get("query"), str):
        fields = [name, action["query"].strip().casefold()]
    elif name == "scroll":
        fields = [
            name,
            action.get("x"),
            action.get("y"),
            action.get("direction", "vertical"),
            action.get("clicks"),
        ]
    else:
        return b""
    try:
        return hashlib.sha256(json.dumps(fields, allow_nan=False).encode()).digest()
    except (ValueError, TypeError, RecursionError, OverflowError):
        return b""


class NavigationWatch:
    """A bounded suffix of successful, single, navigation-only steps."""

    def __init__(self, repeats: int):
        self.laps = max(2, repeats - 1)
        self.edges: deque[tuple[bytes, bytes]] = deque(maxlen=_MAX_EDGES)
        self.view = b""
        self.blocked = b""

    def clear(self) -> None:
        self.edges.clear()
        self.view = self.blocked = b""

    def observe(
        self, window: tuple[int, int] | None, controls: list[dict[str, Any]], path: str = ""
    ) -> int:
        # A request for pixels is still the *same* planning step. If the
        # full UIA observation was already blocked, switching modes cannot
        # authorize the same click. Do not carry a pixel-only match across
        # different screenshots, windows or control trees.
        same_step = bool(
            path and self.blocked and self.view == view_signature(window, controls, "")
        )
        previous = self.view if same_step else b""
        self.view = view_signature(window, controls, path)
        self.blocked = b""
        if not self.view:
            self.clear()
            return 0
        history = list(self.edges)
        for length in range(2, min(_MAX_PERIOD, len(history) // self.laps) + 1):
            recently = history[-length:]
            if (
                recently[0][0] in (self.view, previous)
                and len({s for s, _ in recently}) > 1
                and history[-length * self.laps :] == recently * self.laps
            ):
                self.blocked = recently[0][1]
                return length
        return 0

    def blocked_index(self, controls: list[dict[str, Any]]) -> int | None:
        # A local control number is meaningful only in this exact inventory.
        ids = [
            c["index"]
            for c in controls
            if isinstance(c, dict)
            and type(c.get("index")) is int
            and isinstance(c.get("center"), dict)
            and _target(dict(action="click", x=c["center"].get("x"), y=c["center"].get("y")))
            == self.blocked
        ]
        return ids[0] if len(ids) == 1 else None

    def reminder(self, period: int, controls: list[dict[str, Any]]) -> str:
        index = self.blocked_index(controls)
        skip = f" Do not select [#{index}] again." if index is not None else ""
        return (
            f"[REPEATED_ROUTE] The same {period} steps led back here {self.laps} times."
            + skip
            + " Check the goal. Use a different relevant control or ask_user. Never repeat a submission."
        )

    def repeats(self, action: dict[str, Any]) -> bool:
        return bool(self.blocked and any(_target(s) == self.blocked for s in effect_steps(action)))

    def record(self, action: dict[str, Any], result: dict[str, Any]) -> None:
        if (
            "error" in result
            or result.get("uncertain")
            or result.get("focus_lost")
            or not self.view
        ):
            self.clear()
            return
        steps = effect_steps(action)
        if not steps:
            return
        step = steps[0]
        if step.get("action") == "zoom_click" and result.get("zoom_refined"):
            step = {**step, "action": "click", "x": result.get("x"), "y": result.get("y")}
        target = _target(step)
        if (
            len(steps) != 1
            or not target
            or (step.get("action") == "click" and step.get("clicks", 1) != 1)
        ):
            self.clear()
            return
        self.edges.append((self.view, target))
