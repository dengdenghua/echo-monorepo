"""Target-only client images for an explicitly scoped Windows workflow."""

from __future__ import annotations

import ctypes
import struct
import sys
import threading
from collections.abc import Callable
from concurrent.futures import Future
from contextlib import ExitStack
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .computer_privacy_mask import _valid_rect

Identity = tuple[int, int]
_DRAWING = threading.Lock()


@dataclass(frozen=True)
class WindowFrame:
    identity: Identity
    title: str
    left: int
    top: int
    width: int
    height: int

    @classmethod
    def locate(cls, identity: Identity, title: str) -> WindowFrame:
        if sys.platform != "win32":
            raise OSError("named window capture requires Windows")
        import win32gui as gui
        import win32process

        hwnd, pid = identity
        if (
            not hwnd
            or not pid
            or not gui.IsWindowVisible(hwnd)
            or gui.IsIconic(hwnd)
            or gui.GetWindowText(hwnd).strip() != title
            or win32process.GetWindowThreadProcessId(hwnd)[1] != pid
        ):
            raise ValueError("output window changed")
        left, top = gui.ClientToScreen(hwnd, (0, 0))
        _, _, width, height = gui.GetClientRect(hwnd)
        if min(width, height) < 2 or max(width, height) > 16384 or width * height > 16_777_216:
            raise ValueError("invalid client area")
        return cls(identity, title, left, top, width, height)

    def stable(self, read_foreground: Callable[[], Identity | None]) -> bool:
        return read_foreground() == self.identity and self == self.locate(self.identity, self.title)

    def project(self, elements: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Keep the original accessibility IDs. Positions in the model image start at zero."""
        visible = []
        for item in elements:
            if item.get("is_password"):
                raise ValueError("private input in the output window")
            pt = item.get("center") or {}
            if type(pt.get("x")) is not int or type(pt.get("y")) is not int:
                continue
            x, y = pt["x"] - self.left, pt["y"] - self.top
            if 0 <= x < self.width and 0 <= y < self.height:
                local = {**item, "center": {"x": x, "y": y}}
                if rect := _valid_rect(item.get("rect")):
                    lft, top, right, bottom = rect
                    bounds = lft - self.left, top - self.top, right - self.left, bottom - self.top
                    if (
                        0 <= bounds[0] <= x < bounds[2] <= self.width
                        and 0 <= bounds[1] <= y < bounds[3] <= self.height
                    ):
                        local["_client_box"] = bounds
                visible.append(local)
        return visible

    def absolute(self, step: dict[str, Any]) -> dict[str, Any]:
        """Convert pixel actions exactly once, after crop refinement and bounds checking."""
        if step.get("_control_identity") or step.get("action") not in (
            "click",
            "move",
            "drag",
            "scroll",
        ):
            return step
        translated = step.copy()
        for prefix in ("start_", "end_") if step["action"] == "drag" else ("",):
            x, y = step.get(prefix + "x"), step.get(prefix + "y")
            if x is None or y is None or not (0 <= x < self.width and 0 <= y < self.height):
                raise ValueError("input outside captured window")
            translated[prefix + "x"] = x + self.left
            translated[prefix + "y"] = y + self.top
        return translated

    def save(
        self,
        path: Path,
        read_foreground: Callable[[], Identity | None],
        cancelled: Callable[[], bool],
    ) -> None:
        """Never read the desktop, including when PrintWindow is unsupported."""
        if cancelled() or not self.stable(read_foreground):
            raise ValueError("window moved before capture")
        with self.render(cancelled) as image:
            if image.getcolors(maxcolors=1) is not None:
                raise ValueError("window did not draw its client")
            if (
                image.size != (self.width, self.height)
                or not self.stable(read_foreground)
                or cancelled()
            ):
                raise ValueError("window did not supply a stable image")
            with path.open("xb") as out:
                image.save(out, format="PNG")

    def render(self, cancelled: Callable[[], bool]) -> Any:
        # PrintWindow is synchronous. A hung app must not block cancellation
        # or accumulate background threads, DCs or pending filesystem writes.
        if cancelled():
            raise TimeoutError("window draw cancelled")
        if not _DRAWING.acquire(blocking=False):
            raise OSError("window drawing is busy")
        outcome: Future[Any] = Future()

        def draw() -> None:
            try:
                try:
                    if self != self.locate(self.identity, self.title):
                        raise ValueError("window moved before drawing")
                    image = _draw_client(self.identity[0], self.width, self.height)
                finally:
                    # The caller may immediately re-read the selected control.
                    # Release the GDI slot before waking the caller.
                    _DRAWING.release()
            except Exception as exc:
                if outcome.set_running_or_notify_cancel():
                    outcome.set_exception(exc)
            else:
                if outcome.set_running_or_notify_cancel():
                    outcome.set_result(image)
                else:
                    image.close()

        try:
            threading.Thread(target=draw, name="EchoWindowDraw", daemon=True).start()
        except RuntimeError:
            _DRAWING.release()
            raise
        for _ in range(160):
            if cancelled():
                break
            try:
                return outcome.result(timeout=0.05)
            except TimeoutError:
                if outcome.done():
                    return outcome.result()
        if not outcome.cancel():
            # The renderer won the race to publish a result. Nobody is
            # going to consume it after this cancellation or deadline.
            def discard(done: Future[Any]) -> None:
                if done.exception() is None:
                    done.result().close()

            outcome.add_done_callback(discard)
        raise TimeoutError("window draw cancelled or timed out")


def _draw_client(hwnd: int, width: int, height: int) -> Any:
    """Request only client and child drawing into a blank memory DC."""
    import win32con as c
    import win32gui as gui
    from PIL import Image

    with ExitStack() as cleanup:
        source = gui.GetDC(hwnd)
        cleanup.callback(gui.ReleaseDC, hwnd, source)
        dc = gui.CreateCompatibleDC(source)
        cleanup.callback(gui.DeleteDC, dc)
        bitmap = gui.CreateCompatibleBitmap(source, width, height)
        cleanup.callback(gui.DeleteObject, bitmap)
        previous = gui.SelectObject(dc, bitmap)
        try:
            gui.PatBlt(dc, 0, 0, width, height, c.BLACKNESS)
            ok = ctypes.windll.user32.PrintWindow(  # type: ignore[attr-defined]
                ctypes.c_void_p(hwnd), ctypes.c_void_p(int(dc)), 1
            )
            if not ok:
                raise OSError("window draw failed")
        finally:
            gui.SelectObject(dc, previous)
        # A top-down, uncompressed DIB avoids display-depth and row-padding assumptions.
        header = ctypes.create_string_buffer(
            struct.pack("<IiiHHIIiiII", 40, width, -height, 1, 32, 0, 0, 0, 0, 0, 0)
        )
        pixels = ctypes.create_string_buffer(width * height * 4)
        rows = ctypes.windll.gdi32.GetDIBits(  # type: ignore[attr-defined]
            ctypes.c_void_p(int(dc)), ctypes.c_void_p(int(bitmap)), 0, height, pixels, header, 0
        )
        if rows != height:
            raise OSError("incomplete window image")
        return Image.frombytes("RGB", (width, height), pixels.raw, "raw", "BGRX")


def owns_pointer(
    target: Identity, step: dict[str, Any], hit: Callable[[Identity, int, int], bool]
) -> bool:
    if step["action"] not in ("move", "click", "drag", "scroll"):
        return True
    for prefix in ("start_", "end_") if step["action"] == "drag" else ("",):
        x, y = step.get(prefix + "x"), step.get(prefix + "y")
        if x is None or y is None or not hit(target, x, y):
            return False
    return True


def output_under_pointer(
    action: dict[str, Any], controls: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Return visible controls at a pixel target for the same write-conflict checks as UIA."""
    if action.get("action") != "click" or action.get("_control_identity"):
        return []
    x, y = action["x"], action["y"]
    return [
        control
        for control in controls
        if (rect := _valid_rect(control.get("rect")))
        and rect[0] <= x < rect[2]
        and rect[1] <= y < rect[3]
    ]
