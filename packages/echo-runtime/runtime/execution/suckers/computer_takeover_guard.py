"""Preemptive physical mouse-override and double-Escape takeover guard."""

from __future__ import annotations

import ctypes
import math
import sys
import threading
import time
from collections.abc import Callable
from typing import Any


def read_cursor_position() -> tuple[int, int] | None:
    """Read current desktop pointer coordinates in physical pixels (Windows)."""
    if sys.platform != "win32":
        return None
    user32 = getattr(getattr(ctypes, "windll", None), "user32", None)
    if user32 is None:
        return None

    class _Point(ctypes.Structure):
        _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]

    pt = _Point()
    try:
        if user32.GetCursorPos(ctypes.byref(pt)):
            return int(pt.x), int(pt.y)
    except (OSError, AttributeError):
        return None
    return None


def read_escape_pressed() -> bool:
    """Return True if physical Escape key (VK_ESCAPE = 0x1B) is currently held."""
    if sys.platform != "win32":
        return False
    user32 = getattr(getattr(ctypes, "windll", None), "user32", None)
    if user32 is None:
        return False
    try:
        return bool(user32.GetAsyncKeyState(0x1B) & 0x8000)
    except (OSError, AttributeError):
        return False


class HumanTakeoverGuard:
    """Monitor human mouse overrides and double-Escape presses with immediate latch."""

    def __init__(
        self,
        *,
        mouse_threshold_px: int = 36,
        double_escape_window_s: float = 0.65,
        poll_interval_s: float = 0.04,
        cursor_reader: Callable[[], tuple[int, int] | None] | None = None,
        escape_reader: Callable[[], bool] | None = None,
        clock: Callable[[], float] | None = None,
        on_trigger: Callable[[str], None] | None = None,
    ) -> None:
        self._mouse_threshold_px = max(8, int(mouse_threshold_px))
        self._double_escape_window_s = max(0.15, float(double_escape_window_s))
        self._poll_interval_s = max(0.01, float(poll_interval_s))
        self._read_cursor = cursor_reader or read_cursor_position
        self._read_escape = escape_reader or read_escape_pressed
        self._clock = clock or time.monotonic
        self._on_trigger = on_trigger

        self._lock = threading.Lock()
        self._triggered = False
        self._reason = ""
        self._paused = False
        self._expected_cursor: tuple[int, int] | None = None
        self._esc_down = False
        self._last_esc_press_at: float | None = None

        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None

    @property
    def is_triggered(self) -> bool:
        with self._lock:
            return self._triggered

    @property
    def reason(self) -> str:
        with self._lock:
            return self._reason

    def note_agent_cursor(self, x: int | None = None, y: int | None = None) -> None:
        """Record where the agent intentionally placed the cursor."""
        if x is not None and y is not None:
            pos: tuple[int, int] | None = (int(x), int(y))
        else:
            pos = self._safe_cursor()
        with self._lock:
            if pos is not None:
                self._expected_cursor = pos

    def pause_mouse_tracking(self) -> None:
        with self._lock:
            self._paused = True

    def resume_mouse_tracking(self, *, sync_cursor: bool = True) -> None:
        pos = self._safe_cursor() if sync_cursor else None
        with self._lock:
            self._paused = False
            if sync_cursor and pos is not None:
                self._expected_cursor = pos

    def trigger(self, reason: str = "user_takeover") -> str:
        callback: Callable[[str], None] | None = None
        with self._lock:
            if not self._triggered:
                self._triggered = True
                self._reason = reason
                callback = self._on_trigger
            resolved = self._reason
        if callback is not None:
            callback(resolved)
        return resolved

    def check(self) -> str | None:
        """Evaluate Escape edge transitions and uncommanded cursor displacement."""
        now = float(self._clock())
        esc_now = self._safe_escape()
        cur_pos = self._safe_cursor()
        callback: Callable[[str], None] | None = None
        newly_triggered: str | None = None

        with self._lock:
            if self._triggered:
                return self._reason
            if esc_now and not self._esc_down:
                if (
                    self._last_esc_press_at is not None
                    and (now - self._last_esc_press_at) <= self._double_escape_window_s
                ):
                    self._triggered = True
                    self._reason = "user_double_escape"
                    newly_triggered = self._reason
                    callback = self._on_trigger
                else:
                    self._last_esc_press_at = now
            self._esc_down = esc_now

            if not self._triggered and not self._paused and cur_pos is not None:
                if self._expected_cursor is None:
                    self._expected_cursor = cur_pos
                else:
                    dx = cur_pos[0] - self._expected_cursor[0]
                    dy = cur_pos[1] - self._expected_cursor[1]
                    if math.hypot(dx, dy) >= self._mouse_threshold_px:
                        self._triggered = True
                        self._reason = "user_mouse_override"
                        newly_triggered = self._reason
                        callback = self._on_trigger

        if callback is not None and newly_triggered is not None:
            callback(newly_triggered)
        return newly_triggered

    def start(self) -> None:
        self.note_agent_cursor()
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop_event.clear()

        def _watch() -> None:
            while not self._stop_event.wait(self._poll_interval_s):
                if self.check() is not None:
                    break

        worker = threading.Thread(target=_watch, daemon=True, name="echo-takeover-guard")
        self._thread = worker
        worker.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=0.4)
        self._thread = None

    def __enter__(self) -> HumanTakeoverGuard:
        self.start()
        return self

    def __exit__(self, *_exc: Any) -> None:
        self.stop()

    def _safe_cursor(self) -> tuple[int, int] | None:
        try:
            return self._read_cursor()
        except (OSError, RuntimeError, ValueError):
            return None

    def _safe_escape(self) -> bool:
        try:
            return bool(self._read_escape())
        except (OSError, RuntimeError, ValueError):
            return False


__all__ = [
    "HumanTakeoverGuard",
    "read_cursor_position",
    "read_escape_pressed",
]
