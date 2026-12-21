"""Read a bounded set of controls from one authorized application window."""

from __future__ import annotations

from collections.abc import Callable
from contextlib import nullcontext
from typing import Any

from . import computer_uia_skills as uia
from .computer_uia_skills import _center, _rect_to_dict

Window = tuple[int, int]
Snapshot = tuple[str, list[dict[str, Any]]]


def _visible_commands(root: Any, expected: Window, *, tables: bool) -> list[dict[str, Any]]:
    """A partial accessibility tree cannot prove that an export is unique."""
    hwnd, pid = expected
    if not hwnd or not pid or (root.NativeWindowHandle, root.ProcessId) != expected:
        raise ValueError("wrong inspection root")
    kinds = {"Button", "ListItem", "Text"} if tables else {"Button"}
    controls: list[dict[str, Any]] = []
    remaining = 320

    def visit(node: Any, depth: int) -> None:
        nonlocal remaining
        remaining -= 1
        if remaining < 0 or depth > 12:
            raise ValueError("inspection exceeded tree bounds")
        offscreen = node.IsOffscreen
        if type(offscreen) is not bool:
            raise ValueError("unknown control visibility")
        if offscreen:
            if depth == 0:
                raise ValueError("window is not visible")
            return
        if node.ProcessId != pid or node.IsPassword is not False:
            raise ValueError("untrusted inspection control")
        kind = node.ControlTypeName
        if not isinstance(kind, str) or not kind:
            raise ValueError("unknown control type")
        kind = kind.removesuffix("Control")
        if kind in kinds:
            # Do not read the title, edit values, document content or the
            # names of unrelated control kinds. Never send raw controls.
            name = node.Name
            ident = node.AutomationId
            if (
                not isinstance(name, str)
                or not isinstance(ident, str)
                or len(name) > 512
                or len(ident) > 256
                or (kind == "Button" and any(c in name for c in "\0\r\n"))
            ):
                raise ValueError("invalid command label")
            rect = _rect_to_dict(node.BoundingRectangle)
            center = _center(rect)
            if not center:
                raise ValueError("missing command geometry")
            controls.append(
                {
                    "index": len(controls) + 1,
                    "control_type": kind,
                    "name": name.strip(),
                    "automation_id": ident,
                    "enabled": bool(node.IsEnabled),
                    "offscreen": False,
                    "is_password": False,
                    "center": center,
                    "rect": rect,
                }
            )
        children = node.GetChildren()
        if children is None or len(children) > remaining:
            raise ValueError("incomplete inspection")
        for child in children:
            visit(child, depth + 1)

    visit(root, 0)
    if (root.NativeWindowHandle, root.ProcessId) != expected:
        raise ValueError("inspection root changed")
    return controls


def window_commands(
    expected: Window | None,
    foreground: Callable[[], Window | None] | None,
    *,
    tables: bool,
) -> Snapshot:
    """Do not use the generic, truncated foreground grounding prompt for surveys."""
    try:
        if not expected or not foreground or foreground() != expected or uia._check_uia():
            return "", []
        api = uia.uiautomation
        if api is None:
            return "", []
        initializer = getattr(api, "UIAutomationInitializerInThread", nullcontext)
        with initializer():
            root = api.ControlFromHandle(expected[0])
            controls = _visible_commands(root, expected, tables=tables)
        if foreground() == expected:
            return "", controls
    except Exception:  # noqa: BLE001 — COM/UIA tree race returns empty snapshot instead of aborting
        # COM and tree changes are not evidence that this window has no
        # matching button. An empty snapshot stops the entire inspection.
        pass
    return "", []
