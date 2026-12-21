"""Validate a planned desktop action before any input. No I/O during validation."""

from __future__ import annotations

import hashlib
import json
import sys
from collections.abc import Callable
from typing import Any

ATOMIC_ACTIONS = frozenset(
    {"click", "click_element", "move", "scroll", "drag", "type", "key", "wait", "focus_window"}
)
MAX_BATCH_STEPS = 6


def validate_action(action: dict[str, Any]) -> str | None:
    """Reject malformed batches in full, including invalid later steps."""
    kind = action.get("action")
    if kind == "batch":
        steps = action.get("steps")
        if not isinstance(steps, list) or not 1 <= len(steps) <= MAX_BATCH_STEPS:
            return "batch requires 1 to 6 steps"
        for index, step in enumerate(steps):
            if not isinstance(step, dict) or not isinstance(step.get("action"), str):
                return f"invalid batch step {index}"
            if step["action"] not in ATOMIC_ACTIONS:
                return f"action not allowed in batch step {index}"
            if step["action"] == "focus_window" and index != len(steps) - 1:
                return "observe the new window before sending more input"
            if reason := validate_action(step):
                return f"batch step {index}: {reason}"
        effects = effect_steps(action)
        if any(_same_effect(a, b) for a, b in zip(effects, effects[1:], strict=False)):
            return "duplicate input within batch"
        return None
    if not isinstance(kind, str) or (kind not in ATOMIC_ACTIONS and kind != "zoom_click"):
        return "unknown input action"

    def integer(field: str, low: int, high: int, default: Any = None) -> bool:
        value = action.get(field, default)
        return type(value) is int and low <= value <= high

    axes: tuple[str, ...] = ()
    if kind in ("click", "zoom_click", "move") or (
        kind == "scroll" and (action.get("x") is not None or action.get("y") is not None)
    ):
        axes = ("x", "y")
    if kind == "drag":
        axes = ("start_x", "start_y", "end_x", "end_y")
        duration = action.get("duration", 0.3)
        if type(duration) not in (float, int) or not 0 <= duration <= 10:
            return "invalid drag duration"
    if axes and not all(integer(k, 0, 1_000_000) for k in axes):
        return "invalid screen coordinates"
    if kind in ("click", "click_element", "zoom_click", "drag"):
        if action.get("button", "left") not in ("left", "middle", "right"):
            return "invalid pointer button"
        if not integer("clicks", 1, 5, 1):
            return "invalid click count"
    if kind == "zoom_click":
        scale = action.get("scale", 2.0)
        if (
            type(scale) not in (float, int)
            or not 1.5 <= scale <= 4
            or not integer("box_size", 64, 1024, 320)
        ):
            return "invalid crop dimensions"
    if kind == "click_element" and not integer("element_id", 1, 10000):
        return "invalid control id"
    if kind == "scroll" and (
        not integer("clicks", -1000, 1000)
        or not action["clicks"]
        or action.get("direction", "vertical") not in ("vertical", "horizontal")
    ):
        return "invalid scroll action"
    if kind == "wait" and not integer("ms", 0, 60_000, 0):
        return "invalid wait duration"
    if kind == "key":
        keys = action.get("keys")
        if (
            not isinstance(keys, list)
            or not 1 <= len(keys) <= 8
            or not all(isinstance(key, str) and 1 <= len(key) <= 40 for key in keys)
        ):
            return "invalid key sequence"
    if kind == "type":
        text = action.get("text")
        if not isinstance(text, str) or not 1 <= len(text) <= 10_000:
            return "invalid text input"
    if kind == "focus_window":
        query = action.get("query")
        if not isinstance(query, str) or not query.strip():
            return "missing window query"
    return None


def foreground_identity() -> tuple[int, int] | None:
    """Read only HWND and PID. Never change focus to reclaim a user's desktop."""
    if sys.platform != "win32":
        return None
    import win32gui
    import win32process

    handle = win32gui.GetForegroundWindow()
    if not handle:
        raise RuntimeError("no foreground window")
    return int(handle), int(win32process.GetWindowThreadProcessId(handle)[1])


def foreground_owns_point(target: tuple[int, int], x: int, y: int) -> bool:
    """Check a bound pointer just before input without attempting to steal focus."""
    if sys.platform != "win32":
        return False
    try:
        import win32gui
        import win32process

        hit = win32gui.WindowFromPoint((x, y))
        root = win32gui.GetAncestor(hit, 2) if hit else 0  # GA_ROOT
        return bool(
            root
            and root == target[0]
            and win32process.GetWindowThreadProcessId(root)[1] == target[1]
            and win32gui.GetForegroundWindow() == root
        )
    except Exception:
        return False


def control_identity(control: dict[str, Any]) -> str:
    """Snapshot the semantic identity, independent of list order or coordinates."""
    fields = [control.get(k, "") for k in ("automation_id", "name", "control_type")]
    return hashlib.sha256(json.dumps(fields, ensure_ascii=False).encode()).hexdigest()


def refresh_control(
    action: dict[str, Any],
    read: Callable[[], tuple[str, list[dict[str, Any]]]],
) -> dict[str, Any]:
    """Refresh an accessibility target immediately before a native click."""
    identity = action.get("_control_identity")
    if not identity:
        return action
    _, controls = read()
    matches = [item for item in controls if control_identity(item) == identity]
    if len(matches) != 1:
        raise ValueError("target disappeared or became ambiguous")
    match = matches[0]
    if match.get("is_password") or not match.get("enabled", True) or match.get("offscreen"):
        raise ValueError("target no longer interactive")
    if not match.get("automation_id") and not match.get("name"):
        raise ValueError("target has no stable semantic identity")
    center = match["center"]
    return {**action, "x": center["x"], "y": center["y"], "element_id": match["index"]}


def effect_steps(action: dict[str, Any]) -> list[dict[str, Any]]:
    """Hovers and pauses, including those in batches, cannot clear a failure."""
    steps = action.get("steps") if action.get("action") == "batch" else [action]
    if not isinstance(steps, list):
        return []
    return [
        item
        for item in steps
        if isinstance(item, dict) and item.get("action") not in ("wait", "move")
    ]


def _same_effect(a: dict[str, Any], b: dict[str, Any]) -> bool:
    if a.get("action") in ("click", "click_element", "zoom_click") and b.get("action") in (
        "click",
        "click_element",
        "zoom_click",
    ):
        if a.get("button", "left") != b.get("button", "left"):
            return False
        identity = a.get("_control_identity")
        if identity and identity == b.get("_control_identity"):
            return True
        if "x" not in a or "x" not in b:
            return bool(a.get("element_id") and a["element_id"] == b.get("element_id"))
        return all(
            a.get(f"resolved_{k}", a.get(k)) == b.get(f"resolved_{k}", b.get(k)) for k in ("x", "y")
        )
    if a.get("action") != b.get("action"):
        return False
    if a["action"] == "type":
        return a.get("text") == b.get("text")
    if a["action"] == "key":
        return [k.lower() for k in a["keys"]] == [k.lower() for k in b["keys"]]
    if a["action"] == "drag":
        return all(a.get(k) == b.get(k) for k in ("start_x", "start_y", "end_x", "end_y"))
    return False


def same_unconfirmed_input(action: dict[str, Any], history: list[dict[str, Any]]) -> bool:
    """Never repeat the same effect by adding defaults or wrapping it in a batch."""
    following = effect_steps(action)
    if not following:
        return False
    for record in reversed(history):
        if "error" in record.get("result", {}):
            continue
        prior = effect_steps(record["action"])
        if not prior:
            continue
        summary = record.get("result_summary", "")
        if "NO_VISUAL_CHANGE" not in summary and "NO_UIA_CHANGE" not in summary:
            return False
        return _same_effect(prior[-1], following[0]) or (
            len(prior) == len(following)
            and all(_same_effect(a, b) for a, b in zip(prior, following, strict=True))
        )
    return False


def outside_frame(action: dict[str, Any], size: tuple[int, int]) -> bool:
    """Check both drag endpoints and the complete batch before the first effect."""
    width, height = size
    if not width or not height:
        return False
    for step in action["steps"] if action["action"] == "batch" else [action]:
        if step["action"] not in ("click", "zoom_click", "move", "drag", "scroll"):
            continue
        for prefix in ("start_", "end_") if step["action"] == "drag" else ("",):
            x, y = step.get(prefix + "x"), step.get(prefix + "y")
            if x is not None and y is not None and not (0 <= x < width and 0 <= y < height):
                return True
    return False
