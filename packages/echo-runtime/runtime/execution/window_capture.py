"""Single-window Windows Graphics Capture shared by preview and local OCR."""

from __future__ import annotations

import threading
from typing import Any


def capture_wgc(hwnd: int) -> Any:
    """One frame from Windows Graphics Capture for GPU-rendered windows."""
    from PIL import Image
    from windows_capture import WindowsCapture

    ready = threading.Event()
    frames: list[Any] = []
    capture = WindowsCapture(window_hwnd=hwnd, cursor_capture=False)

    @capture.event
    def on_frame_arrived(frame: Any, capture_control: Any) -> None:
        try:
            # Native frame memory dies when capture stops. Copy RGB now.
            image = Image.fromarray(frame.frame_buffer[:, :, [2, 1, 0]].copy())
            frames.append(image)
        finally:
            capture_control.stop()
            ready.set()

    @capture.event
    def on_closed() -> None:
        ready.set()

    control = capture.start_free_threaded()
    try:
        if not ready.wait(3) or not frames:
            raise RuntimeError("window capture timed out")
        return frames[0]
    finally:
        control.stop()
