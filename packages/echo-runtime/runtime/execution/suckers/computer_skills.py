from __future__ import annotations

import contextlib
import importlib.util
import sys
import time
from pathlib import Path
from typing import Any

from . import computer_macos
from .computer_api_skills import register_computer_api_skills
from .computer_feedback import desktop_feedback
from .computer_uia_skills import UIA_SKILL_NAMES, register_computer_uia_skills
from .registry import Skill, SkillRegistry
from .testing import SkillExpect, SkillTestCase

pyautogui: Any | None = None
PYAUTOGUI_AVAILABLE = importlib.util.find_spec("pyautogui") is not None
_PYAUTOGUI_LOAD_ERROR: str | None = None


_MAX_TYPE_CHARS = 10_000
_MAX_SCREENSHOT_BYTES = 20 * 1024 * 1024  # 20MB
_VALID_BUTTONS = ("left", "right", "middle")


# ═══════════════════════════════════════════════════════════
# ═══════════════════════════════════════════════════════════


def _check_pyautogui() -> str | None:
    global _PYAUTOGUI_LOAD_ERROR, pyautogui
    if sys.platform == "win32":
        from . import computer_windows

        computer_windows.ensure_dpi_aware()
    if not PYAUTOGUI_AVAILABLE:
        return "pyautogui not installed · `pip install pyautogui`"
    if pyautogui is None and _PYAUTOGUI_LOAD_ERROR is None:
        try:
            import pyautogui as _pyautogui  # type: ignore[import-untyped]

            _pyautogui.FAILSAFE = True
            pyautogui = _pyautogui
        except Exception as exc:  # noqa: BLE001
            _PYAUTOGUI_LOAD_ERROR = f"{type(exc).__name__}: {exc}"
    if pyautogui is None:
        return f"pyautogui unavailable: {_PYAUTOGUI_LOAD_ERROR or 'load failed'}"
    return None


def _input_driver() -> Any:
    """Return the lazy driver only after the normal preflight has succeeded."""
    if pyautogui is None:
        raise RuntimeError("desktop driver is unavailable")
    return pyautogui


def _native_available() -> bool:
    return PYAUTOGUI_AVAILABLE or computer_macos.MACOS_NATIVE_AVAILABLE


def _check_coord(x: int, y: int) -> str | None:
    if not isinstance(x, int) or not isinstance(y, int):
        return f"x/y must be int, got ({type(x).__name__}, {type(y).__name__})"
    if not PYAUTOGUI_AVAILABLE and computer_macos.MACOS_NATIVE_AVAILABLE:
        info = computer_macos.screen_info()
        if "error" in info:
            return str(info["error"])
        w, h = int(info.get("width") or 0), int(info.get("height") or 0)
        if not (0 <= x < w and 0 <= y < h):
            return f"coord ({x},{y}) out of bounds (screen is {w}x{h})"
        return None
    err = _check_pyautogui()
    if err:
        return err
    try:
        w, h = _input_driver().size()
    except Exception as e:  # noqa: BLE001
        return f"screen_size_failed: {type(e).__name__}: {e}"
    if not (0 <= x < w and 0 <= y < h):
        return f"coord ({x},{y}) out of bounds (screen is {w}x{h})"
    return None


# ═══════════════════════════════════════════════════════════
# screen_capture / screen_info
# ═══════════════════════════════════════════════════════════


def _screen_capture(
    path: str,
    *,
    sandbox_dir: str | None = None,
    region: list[Any] | None = None,
    **_kw: Any,
) -> dict[str, Any]:
    if not path:
        return {"error": "missing path"}

    from runtime.safety.auth.path_guard import check_path

    verdict = check_path(path, sandbox_dir=sandbox_dir)
    if not verdict.allow:
        return {"error": f"path_blocked: {verdict.reason}"}
    resolved = verdict.resolved or path

    if region is not None:
        if not isinstance(region, list) or len(region) != 4:
            return {"error": "region must be [x, y, w, h]"}
        if not all(isinstance(i, int) for i in region):
            return {"error": "region values must be int"}
        x, y, w, h = region
        if x < 0 or y < 0 or w <= 0 or h <= 0:
            return {"error": f"region invalid: {region}"}

    if not PYAUTOGUI_AVAILABLE and computer_macos.MACOS_NATIVE_AVAILABLE:
        result = computer_macos.capture_screen(str(resolved), region)
        if "error" in result:
            return result
    else:
        err = _check_pyautogui()
        if err:
            return {"error": err}
        try:
            if region is not None:
                img = _input_driver().screenshot(region=tuple(region))
            else:
                img = _input_driver().screenshot()
            img.save(str(resolved))
        except Exception as e:  # noqa: BLE001
            return {"error": f"capture_failed: {type(e).__name__}: {e}"}

    size = 0
    with contextlib.suppress(OSError):
        size = Path(str(resolved)).stat().st_size
    if size > _MAX_SCREENSHOT_BYTES:
        with contextlib.suppress(OSError):
            Path(str(resolved)).unlink()
        return {
            "error": f"screenshot too large: {size} > {_MAX_SCREENSHOT_BYTES}",
            "path": str(resolved),
        }
    return {
        "path": str(resolved),
        "size_bytes": size,
        "region": region,
    }


def _list_monitors() -> list[dict[str, int]]:
    try:
        import mss

        with mss.MSS() as sct:
            return [
                {
                    "index": idx,
                    "left": int(mon.get("left", 0)),
                    "top": int(mon.get("top", 0)),
                    "width": int(mon.get("width", 0)),
                    "height": int(mon.get("height", 0)),
                }
                for idx, mon in enumerate(sct.monitors[1:], start=1)
            ]
    except (ImportError, OSError, RuntimeError, ValueError):
        return []


def _screen_info(**_kw: Any) -> dict[str, Any]:
    if not PYAUTOGUI_AVAILABLE and computer_macos.MACOS_NATIVE_AVAILABLE:
        return computer_macos.screen_info()
    err = _check_pyautogui()
    if err:
        return {"error": err}
    try:
        w, h = _input_driver().size()
        pos = _input_driver().position()
    except Exception as e:  # noqa: BLE001
        return {"error": f"screen_info_failed: {type(e).__name__}: {e}"}
    dpi_scale = 1.0
    if sys.platform == "win32":
        from . import computer_windows

        dpi_scale = computer_windows.ensure_dpi_aware()
    return {
        "width": w,
        "height": h,
        "cursor_x": pos.x if hasattr(pos, "x") else pos[0],
        "cursor_y": pos.y if hasattr(pos, "y") else pos[1],
        "dpi_scale": dpi_scale,
        "monitors": _list_monitors(),
    }


# ═══════════════════════════════════════════════════════════
# mouse_click / mouse_move
# ═══════════════════════════════════════════════════════════


@desktop_feedback("click")
def _mouse_click(
    x: int = -1,
    y: int = -1,
    *,
    button: str = "left",
    clicks: int = 1,
    duration: float = 0.0,
    **_kw: Any,
) -> dict[str, Any]:
    err = _check_coord(x, y)
    if err:
        return {"error": err}
    if button not in _VALID_BUTTONS:
        return {"error": f"invalid button: {button!r} (allowed: {_VALID_BUTTONS})"}
    if not isinstance(clicks, int) or not (1 <= clicks <= 5):
        return {"error": f"clicks must be int in [1,5], got {clicks!r}"}
    if not isinstance(duration, (int, float)) or duration < 0:
        return {"error": f"duration must be >= 0, got {duration!r}"}
    if not PYAUTOGUI_AVAILABLE and computer_macos.MACOS_NATIVE_AVAILABLE:
        return computer_macos.click_mouse(x, y, button=button, clicks=clicks)
    try:
        _input_driver().click(
            x=x,
            y=y,
            clicks=clicks,
            button=button,
            duration=duration,
        )
    except Exception as e:  # noqa: BLE001
        return {"error": f"click_failed: {type(e).__name__}: {e}"}
    return {
        "clicked_at": {"x": x, "y": y},
        "button": button,
        "clicks": clicks,
    }


@desktop_feedback("move")
def _mouse_move(
    x: int = -1,
    y: int = -1,
    *,
    duration: float = 0.2,
    **_kw: Any,
) -> dict[str, Any]:
    err = _check_coord(x, y)
    if err:
        return {"error": err}
    if not isinstance(duration, (int, float)) or duration < 0:
        return {"error": f"duration must be >= 0, got {duration!r}"}
    if not PYAUTOGUI_AVAILABLE and computer_macos.MACOS_NATIVE_AVAILABLE:
        result = computer_macos.move_mouse(x, y)
        if "error" not in result:
            result["duration"] = duration
        return result
    try:
        _input_driver().moveTo(x=x, y=y, duration=duration)
    except Exception as e:  # noqa: BLE001
        return {"error": f"move_failed: {type(e).__name__}: {e}"}
    return {"moved_to": {"x": x, "y": y}, "duration": duration}


@desktop_feedback("scroll")
def _mouse_scroll(
    clicks: int = 0,
    *,
    x: int | None = None,
    y: int | None = None,
    direction: str = "vertical",
    **_kw: Any,
) -> dict[str, Any]:
    if not isinstance(clicks, int) or isinstance(clicks, bool) or not (-5000 <= clicks <= 5000):
        return {"error": f"clicks must be int in [-5000,5000], got {clicks!r}"}
    if direction not in {"vertical", "horizontal"}:
        return {"error": f"invalid scroll direction: {direction!r}"}
    if (x is None) != (y is None):
        return {"error": "x and y must both be provided or both omitted"}
    if x is not None and y is not None:
        err = _check_coord(x, y)
        if err:
            return {"error": err}
    err = _check_pyautogui()
    if err:
        return {"error": err}
    try:
        kwargs = {"x": x, "y": y} if x is not None and y is not None else {}
        if direction == "horizontal":
            _input_driver().hscroll(clicks, **kwargs)
        else:
            _input_driver().scroll(clicks, **kwargs)
    except Exception as e:  # noqa: BLE001 — hardware/UI runtime call may raise display exceptions
        return {"error": f"scroll_failed: {type(e).__name__}: {e}"}
    return {"scrolled": clicks, "direction": direction, "x": x, "y": y}


@desktop_feedback("drag")
def _mouse_drag(
    start_x: int = -1,
    start_y: int = -1,
    end_x: int = -1,
    end_y: int = -1,
    *,
    button: str = "left",
    duration: float = 0.3,
    **_kw: Any,
) -> dict[str, Any]:
    for coord_pair in ((start_x, start_y), (end_x, end_y)):
        err = _check_coord(*coord_pair)
        if err:
            return {"error": err}
    if button not in _VALID_BUTTONS:
        return {"error": f"invalid button: {button!r} (allowed: {_VALID_BUTTONS})"}
    if not isinstance(duration, (int, float)) or not (0 <= duration <= 5.0):
        return {"error": f"duration must be in [0,5], got {duration!r}"}
    err = _check_pyautogui()
    if err:
        return {"error": err}
    try:
        _input_driver().moveTo(x=start_x, y=start_y, duration=0.05)
        _input_driver().dragTo(end_x, end_y, duration=float(duration), button=button)
    except Exception as e:  # noqa: BLE001 — hardware/UI runtime call may raise display exceptions
        return {"error": f"drag_failed: {type(e).__name__}: {e}"}
    return {
        "dragged_from": {"x": start_x, "y": start_y},
        "dragged_to": {"x": end_x, "y": end_y},
        "button": button,
        "duration": float(duration),
    }


def _list_windows(limit: int = 40, **_kw: Any) -> dict[str, Any]:
    if sys.platform != "win32":
        return {"ok": False, "windows": [], "error": "window listing requires Windows desktop"}
    from . import computer_windows

    windows = computer_windows.list_desktop_windows(limit=limit)
    from runtime.execution.misc.desktop_request import desktop_request
    from runtime.execution.misc.desktop_survey import wants_survey

    from .computer_workflow_windows import named_windows
    from .research_intent import host_task

    task = host_task()
    if task is not None and (request := desktop_request(task.authorization_intent or task.goal)):
        # An explicit output list needs only the user-named apps. Do not
        # return unrelated titles, coordinates or handles to the model.
        names = named_windows(request.instructions, windows, [])
        return {"ok": True, "count": len(names), "windows": [{"title": n} for n in names]}
    if task is not None and wants_survey(task.authorization_intent or task.goal):
        return {"ok": False, "error": "invalid inspection scope", "windows": []}
    return {"ok": True, "count": len(windows), "windows": windows}


def _focus_window(query: str = "", **_kw: Any) -> dict[str, Any]:
    if not str(query or "").strip():
        return {"error": "missing window query"}
    if sys.platform != "win32":
        return {"error": "window focus requires Windows desktop"}
    from . import computer_windows

    return computer_windows.focus_window_by_query(query)


# ═══════════════════════════════════════════════════════════
# keyboard_type / keyboard_press
# ═══════════════════════════════════════════════════════════


@desktop_feedback("type")
def _keyboard_type(
    text: str = "",
    *,
    interval: float = 0.01,
    **_kw: Any,
) -> dict[str, Any]:
    if not text:
        return {"error": "missing text"}
    if not isinstance(text, str):
        return {"error": f"text must be str, got {type(text).__name__}"}
    if len(text) > _MAX_TYPE_CHARS:
        return {"error": f"text too long: {len(text)} > {_MAX_TYPE_CHARS}"}
    if not isinstance(interval, (int, float)) or interval < 0:
        return {"error": f"interval must be >= 0, got {interval!r}"}
    if not PYAUTOGUI_AVAILABLE and computer_macos.MACOS_NATIVE_AVAILABLE:
        result = computer_macos.type_text(text)
        if "error" not in result:
            result["interval"] = interval
        return result
    err = _check_pyautogui()
    if err:
        return {"error": err}
    try:
        if sys.platform == "win32" or not text.isascii():
            from runtime.tentacle.remote_desktop_input import type_unicode

            # On Windows, physical ASCII key presses enter IME composition
            # when a Chinese keyboard is active. Text insertion uses Unicode
            # packets for ASCII too; shortcuts remain physical key events.
            # Reuse the remote desktop's native Unicode writer, preserving
            # the clipboard and the existing emergency-stop semantics.
            for index, char in enumerate(text):
                _input_driver().failSafeCheck()
                type_unicode(char)
                if interval and index + 1 < len(text):
                    time.sleep(interval)
        else:
            _input_driver().write(text, interval=interval)
    except Exception as e:  # noqa: BLE001
        return {"error": f"type_failed: {type(e).__name__}: {e}"}
    return {"text_len": len(text), "interval": interval}


@desktop_feedback("key")
def _keyboard_press(
    keys: list[str] | None = None,
    **_kw: Any,
) -> dict[str, Any]:
    if not keys:
        return {"error": "keys must be a non-empty list"}
    if not isinstance(keys, list):
        return {"error": f"keys must be list, got {type(keys).__name__}"}
    for k in keys:
        if not isinstance(k, str) or not k:
            return {"error": f"invalid key: {k!r}"}
    if not PYAUTOGUI_AVAILABLE and computer_macos.MACOS_NATIVE_AVAILABLE:
        return computer_macos.press_keys(keys)
    err = _check_pyautogui()
    if err:
        return {"error": err}
    try:
        if len(keys) == 1:
            _input_driver().press(keys[0])
        else:
            _input_driver().hotkey(*keys)
    except Exception as e:  # noqa: BLE001
        return {"error": f"press_failed: {type(e).__name__}: {e}"}
    return {"pressed": list(keys)}


# ═══════════════════════════════════════════════════════════
# ═══════════════════════════════════════════════════════════


COMPUTER_SKILL_NAMES = [
    "screen_capture",
    "screen_info",
    "mouse_click",
    "mouse_move",
    "mouse_scroll",
    "mouse_drag",
    "keyboard_type",
    "keyboard_press",
    "computer_list_windows",
    "computer_focus_window",
    "computer_observe",
    "computer_plan_next",
    "computer_preview_action",
    "computer_execute_token",
    *UIA_SKILL_NAMES,
]


def _register_window_skills(registry: SkillRegistry, *, verify_tests: bool) -> int:
    registry.register(
        Skill(
            name="computer_list_windows",
            description="List visible desktop windows with their id, title, app_name, and rect.",
            affinity=["desktop", "windows", "observe"],
            cost_profile="low",
            trusted_source="skill://public/computer_list_windows",
            handler=_list_windows,
            tests=[],
        ),
        verify_tests=verify_tests,
    )
    registry.register(
        Skill(
            name="computer_focus_window",
            description="Activate/focus a desktop window by window id or title substring.",
            affinity=["desktop", "windows", "focus"],
            cost_profile="low",
            trusted_source="skill://public/computer_focus_window",
            handler=_focus_window,
            exclusive_resource="device:desktop",
            tests=[
                SkillTestCase(
                    name="missing_query",
                    tier="golden",
                    args={"query": ""},
                    expect=SkillExpect(schema_keys=["error"]),
                ),
            ],
        ),
        verify_tests=verify_tests,
    )
    return 2


def register_computer_skills(
    registry: SkillRegistry,
    *,
    verify_tests: bool = True,
) -> int:
    # The local computer API and UIA status/query tools degrade gracefully
    # when native desktop dependencies are unavailable. Keep those tools
    # registered so capability toggles can be applied without a restart on
    # headless servers and non-Windows hosts. Only the eight direct pyautogui
    # controls are conditional on the optional dependency.
    if not PYAUTOGUI_AVAILABLE:
        return (
            _register_window_skills(registry, verify_tests=verify_tests)
            + register_computer_api_skills(registry)
            + register_computer_uia_skills(registry)
        )

    registry.register(
        Skill(
            name="screen_capture",
            description=(
                "Capture screen to a PNG file. Required path: output filename inside the "
                "authorized workspace. Optional region: JSON array [x,y,w,h], not a string. "
                "Omit region for the full screen. path_guard enforced."
            ),
            affinity=["desktop", "capture"],
            cost_profile="low",
            trusted_source="skill://public/screen_capture",
            handler=_screen_capture,
            tests=[
                SkillTestCase(
                    name="missing_path",
                    tier="golden",
                    args={"path": ""},
                    expect=SkillExpect(schema_keys=["error"]),
                ),
            ],
        ),
        verify_tests=verify_tests,
    )
    registry.register(
        Skill(
            name="screen_info",
            description="Return screen width/height and current cursor position.",
            affinity=["desktop", "info"],
            cost_profile="low",
            trusted_source="skill://public/screen_info",
            handler=_screen_info,
            tests=[],
        ),
        verify_tests=verify_tests,
    )
    registry.register(
        Skill(
            name="mouse_click",
            description="Click at (x,y) · button=left|right|middle · clicks ≤ 5 · bounds-checked.",
            affinity=["desktop", "mouse"],
            cost_profile="low",
            trusted_source="skill://public/mouse_click",
            handler=_mouse_click,
            exclusive_resource="device:desktop",  # ADR-010 · single physical screen
            tests=[
                SkillTestCase(
                    name="invalid_button",
                    tier="golden",
                    args={"x": 0, "y": 0, "button": "floating"},
                    expect=SkillExpect(schema_keys=["error"]),
                ),
            ],
        ),
        verify_tests=verify_tests,
    )
    registry.register(
        Skill(
            name="mouse_move",
            description="Smoothly move cursor to (x,y) over `duration` seconds.",
            affinity=["desktop", "mouse"],
            cost_profile="low",
            trusted_source="skill://public/mouse_move",
            handler=_mouse_move,
            exclusive_resource="device:desktop",  # ADR-010 · single physical screen
            tests=[],
        ),
        verify_tests=verify_tests,
    )
    registry.register(
        Skill(
            name="keyboard_type",
            description="Type text via keyboard (len ≤ 10k, with per-char interval).",
            affinity=["desktop", "keyboard"],
            cost_profile="low",
            trusted_source="skill://public/keyboard_type",
            handler=_keyboard_type,
            exclusive_resource="device:desktop",  # ADR-010 · single physical keyboard
            tests=[
                SkillTestCase(
                    name="missing_text",
                    tier="golden",
                    args={"text": ""},
                    expect=SkillExpect(schema_keys=["error"]),
                ),
            ],
        ),
        verify_tests=verify_tests,
    )
    registry.register(
        Skill(
            name="keyboard_press",
            description="Press a key or key combo · keys=['enter'] or ['ctrl','c'].",
            affinity=["desktop", "keyboard"],
            cost_profile="low",
            trusted_source="skill://public/keyboard_press",
            handler=_keyboard_press,
            exclusive_resource="device:desktop",  # ADR-010 · single physical keyboard
            tests=[
                SkillTestCase(
                    name="empty_keys",
                    tier="golden",
                    args={"keys": []},
                    expect=SkillExpect(schema_keys=["error"]),
                ),
            ],
        ),
        verify_tests=verify_tests,
    )
    registry.register(
        Skill(
            name="mouse_scroll",
            description="Scroll vertical/horizontal mouse wheel by `clicks` (negative scrolls down).",
            affinity=["desktop", "mouse", "scroll"],
            cost_profile="low",
            trusted_source="skill://public/mouse_scroll",
            handler=_mouse_scroll,
            exclusive_resource="device:desktop",
            tests=[],
        ),
        verify_tests=verify_tests,
    )
    registry.register(
        Skill(
            name="mouse_drag",
            description="Drag mouse from (start_x, start_y) to (end_x, end_y) with optional button/duration.",
            affinity=["desktop", "mouse", "drag"],
            cost_profile="low",
            trusted_source="skill://public/mouse_drag",
            handler=_mouse_drag,
            exclusive_resource="device:desktop",
            tests=[],
        ),
        verify_tests=verify_tests,
    )
    return (
        8
        + _register_window_skills(registry, verify_tests=verify_tests)
        + register_computer_api_skills(registry)
        + register_computer_uia_skills(registry)
    )
