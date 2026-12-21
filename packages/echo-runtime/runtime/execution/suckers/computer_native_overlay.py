"""Zero-Electron native transparent click-through desktop intent overlay.

Consumes the same sanitized feedback packet contract used by the desktop shell,
rendering a non-focus-stealing, mouse-transparent highlight box and short intent
pill directly over Windows via Win32 layered windows (colorkey transparency).
"""

from __future__ import annotations

import argparse
import ctypes
import ctypes.wintypes as wintypes
import json
import math
import re
import sys
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

_ALLOWED_KINDS = frozenset(
    {"click", "move", "type", "key", "guide", "note", "arrow", "clear", "composite"}
)
_ALLOWED_PHASES = frozenset({"active", "done", "error"})
_ALLOWED_MODES = frozenset({"act", "guide"})
_ACTION_LABELS = {
    "click": "点击",
    "move": "移动",
    "type": "输入",
    "key": "按键",
    "guide": "指引",
    "note": "便签",
    "arrow": "箭头",
}
_HEX_ID_RE = re.compile(r"^[a-f0-9]{32}$")
_ANNOTATION_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,32}$")

# Win32 constants
_WS_POPUP = 0x80000000
_WS_EX_TOPMOST = 0x00000008
_WS_EX_TRANSPARENT = 0x00000020
_WS_EX_TOOLWINDOW = 0x00000080
_WS_EX_LAYERED = 0x00080000
_WS_EX_NOACTIVATE = 0x08000000
_LWA_COLORKEY = 0x00000001
_SW_HIDE = 0
_SW_SHOWNOACTIVATE = 4
_HWND_TOPMOST = ctypes.c_void_p(-1)
_SWP_NOACTIVATE = 0x0010
_SWP_SHOWWINDOW = 0x0040
_WM_PAINT = 0x000F
_WM_TIMER = 0x0113
_WM_DESTROY = 0x0002
_WM_APP_UPDATE = 0x8001
_WM_APP_HIDE = 0x8002
_WM_APP_CLOSE = 0x8003
_PS_SOLID = 0
_PS_DASH = 1
_TRANSPARENT_BK = 1
_DT_SINGLELINE = 0x0020
_DT_VCENTER = 0x0004
_DT_CENTER = 0x0001
_DT_WORDBREAK = 0x0010
_DT_END_ELLIPSIS = 0x00008000
_COLORKEY_MAGENTA = 0x00FF00FF  # BGR 0x00FF00FF == RGB(255, 0, 255)
_PILL_BG_BGR = 0x00382219  # RGB(25, 34, 56)
_PILL_TEXT_BGR = 0x00FFFDF6  # RGB(246, 253, 255)
_NOTE_BG_BGR = 0x0026323F  # RGB(63, 50, 38) warm slate note card
_BORDER_ACT_BGR = 0x00EDE548  # RGB(72, 229, 237)
_BORDER_GUIDE_BGR = 0x0054B4F5  # RGB(245, 180, 84)
_BORDER_NOTE_BGR = 0x0066D1FF  # RGB(255, 209, 102)
_BORDER_ERROR_BGR = 0x005468F5  # RGB(245, 104, 84)


def sanitize_intent(raw: Any) -> str:
    if not isinstance(raw, str):
        return ""
    cleaned = " ".join(raw.replace("\r", " ").replace("\n", " ").replace("\t", " ").split())
    cleaned = "".join(ch for ch in cleaned if ord(ch) >= 0x20)
    return cleaned[:48]


def sanitize_note(raw: Any) -> str:
    if not isinstance(raw, str):
        return ""
    cleaned = " ".join(raw.replace("\r", " ").replace("\n", " ").replace("\t", " ").split())
    cleaned = "".join(ch for ch in cleaned if ord(ch) >= 0x20)
    return cleaned[:120]


def _sanitize_rect(raw: Any) -> dict[str, int] | None:
    if not isinstance(raw, dict):
        return None
    keys = ("x", "y", "width", "height")
    if not all(type(raw.get(k)) is int for k in keys):
        return None
    w = int(raw["width"])
    h = int(raw["height"])
    if w < 16 or w > 4096 or h < 16 or h > 4096:
        return None
    return {k: int(raw[k]) for k in keys}


def validate_overlay_packet(
    raw: Any,
    *,
    session: str | None = None,
    now_ms: int | None = None,
) -> dict[str, Any] | None:
    """Validate and sanitize an overlay signal packet; strip untrusted text/keys."""
    if not isinstance(raw, dict):
        return None
    kind = raw.get("kind")
    phase = raw.get("phase")
    if (
        not isinstance(kind, str)
        or not isinstance(phase, str)
        or kind not in _ALLOWED_KINDS
        or phase not in _ALLOWED_PHASES
    ):
        return None
    packet_id = raw.get("id")
    stamp = raw.get("at")
    if type(stamp) is float and not math.isfinite(stamp):
        return None
    at = stamp if type(stamp) is int or type(stamp) is float else None
    if session is not None:
        if raw.get("session") != session:
            return None
        if not isinstance(packet_id, str) or not _HEX_ID_RE.fullmatch(packet_id):
            return None
        if at is None:
            return None
        now = int(time.time() * 1000) if now_ms is None else int(now_ms)
        if now - at > 3000 or at - now > 1000:
            return None
    out: dict[str, Any] = {
        "id": packet_id if isinstance(packet_id, str) and packet_id else "native",
        "kind": kind,
        "phase": phase,
        "at": int(at) if at is not None else int(time.time() * 1000),
    }
    if type(raw.get("x")) is int and type(raw.get("y")) is int:
        out["x"] = int(raw["x"])
        out["y"] = int(raw["y"])
    if type(raw.get("from_x")) is int and type(raw.get("from_y")) is int:
        out["from_x"] = int(raw["from_x"])
        out["from_y"] = int(raw["from_y"])
    rect = _sanitize_rect(raw.get("rect"))
    if rect is not None:
        out["rect"] = rect
    intent = sanitize_intent(raw.get("intent"))
    if intent:
        out["intent"] = intent
    note = sanitize_note(raw.get("note"))
    if note:
        out["note"] = note
    ttl_raw = raw.get("ttl_ms")
    if type(ttl_raw) is int and 1000 <= ttl_raw <= 60000:
        out["ttl_ms"] = ttl_raw
    ann_id = raw.get("annotation_id")
    if isinstance(ann_id, str) and _ANNOTATION_ID_RE.fullmatch(ann_id):
        out["annotation_id"] = ann_id
    if kind == "composite":
        raw_events = raw.get("events")
        if not isinstance(raw_events, list) or not raw_events:
            return None
        clean_children: list[dict[str, Any]] = []
        for child in raw_events[:8]:
            clean = validate_overlay_packet(child)
            if clean is not None and clean.get("kind") not in {"composite", "clear"}:
                clean_children.append(clean)
        if not clean_children:
            return None
        out["events"] = clean_children
        return out
    mode = raw.get("mode")
    if isinstance(mode, str) and mode in _ALLOWED_MODES:
        out["mode"] = mode
    return out


def format_overlay_caption(event: dict[str, Any]) -> str:
    """Render concise localized status text for the overlay pill."""
    kind = str(event.get("kind") or "click")
    phase = str(event.get("phase") or "active")
    if kind == "clear":
        return ""
    if kind == "note":
        note = sanitize_note(event.get("note") or event.get("intent"))
        return note or "AI · 便签"
    intent = sanitize_intent(event.get("intent"))
    if phase == "error":
        return f"AI · 操作未完成 · {intent}" if intent else "AI · 操作未完成"
    if kind == "arrow":
        return f"AI · {intent}" if intent else "AI · 看这里"
    if kind == "guide" or event.get("mode") == "guide":
        return f"AI · 指引 · {intent}" if intent else "AI · 指引"
    verb = _ACTION_LABELS.get(kind, "操作")
    prefix = "正在" if phase == "active" else "已"
    base = f"AI · {prefix}{verb}"
    return f"{base} · {intent}" if intent else base


def compute_overlay_layout(
    event: dict[str, Any],
    *,
    screen_size: tuple[int, int] = (1920, 1080),
) -> dict[str, Any]:
    """Compute screen-clamped window bounds, target box, and pill geometry."""
    kind = str(event.get("kind") or "click")
    if kind == "clear":
        return {
            "kind": "clear",
            "clear": True,
            "annotation_id": event.get("annotation_id"),
            "ttl_ms": 0,
        }

    scr_w = max(320, int(screen_size[0] or 1920))
    scr_h = max(240, int(screen_size[1] or 1080))
    caption = format_overlay_caption(event)
    custom_ttl = event.get("ttl_ms") if type(event.get("ttl_ms")) is int else None

    if kind == "note":
        anchor_x = int(event["x"]) if type(event.get("x")) is int else scr_w // 2 - 140
        anchor_y = int(event["y"]) if type(event.get("y")) is int else 80
        note_w = max(180, min(340, 36 + len(caption) * 11))
        lines = max(1, (len(caption) + 15) // 16)
        note_h = max(44, min(140, 24 + lines * 20))
        pad = 6
        win_w = note_w + pad * 2
        win_h = note_h + pad * 2
        win_left = max(4, min(scr_w - win_w - 4, anchor_x))
        win_top = max(4, min(scr_h - win_h - 4, anchor_y))
        return {
            "kind": "note",
            "caption": caption,
            "win_x": win_left,
            "win_y": win_top,
            "win_w": win_w,
            "win_h": win_h,
            "has_rect": True,
            "target_local": (pad, pad, pad + note_w, pad + note_h),
            "pill_local": (pad + 10, pad + 8, pad + note_w - 10, pad + note_h - 8),
            "color_bgr": _BORDER_NOTE_BGR,
            "dashed": False,
            "ttl_ms": custom_ttl if custom_ttl is not None else 8000,
        }

    pill_w = max(132, min(360, 28 + len(caption) * 12))
    pill_h = 30
    rect = _sanitize_rect(event.get("rect"))
    arrow_abs: tuple[int, int, int, int] | None = None
    if kind == "arrow" and type(event.get("x")) is int and type(event.get("y")) is int:
        to_x = max(8, min(scr_w - 8, int(event["x"])))
        to_y = max(8, min(scr_h - 8, int(event["y"])))
        from_x = (
            max(8, min(scr_w - 8, int(event["from_x"])))
            if type(event.get("from_x")) is int
            else max(8, to_x - 72 if to_x > 100 else to_x + 72)
        )
        from_y = (
            max(8, min(scr_h - 8, int(event["from_y"])))
            if type(event.get("from_y")) is int
            else max(8, to_y - 56 if to_y > 90 else to_y + 56)
        )
        arrow_abs = (from_x, from_y, to_x, to_y)
        tx = min(from_x, to_x) - 12
        ty = min(from_y, to_y) - 12
        tw = max(40, abs(to_x - from_x) + 24)
        th = max(40, abs(to_y - from_y) + 24)
    elif rect is not None:
        tx, ty, tw, th = rect["x"], rect["y"], rect["width"], rect["height"]
    elif type(event.get("x")) is int and type(event.get("y")) is int:
        tx, ty, tw, th = int(event["x"]) - 20, int(event["y"]) - 20, 40, 40
    else:
        tx, ty, tw, th = (scr_w // 2) - 80, 40, 160, 44

    pad = 8
    box_left = tx
    box_top = ty
    box_right = tx + tw
    box_bottom = ty + th
    place_above = box_top >= pill_h + 14
    pill_abs_y = box_top - pill_h - 6 if place_above else box_bottom + 6
    pill_abs_x = max(4, min(scr_w - pill_w - 4, box_left))

    win_left = max(0, min(box_left - pad, pill_abs_x - pad))
    win_top = max(0, min(box_top - pad, pill_abs_y - pad))
    win_right = min(scr_w, max(box_right + pad, pill_abs_x + pill_w + pad))
    win_bottom = min(scr_h, max(box_bottom + pad, pill_abs_y + pill_h + pad))
    win_w = max(pill_w + 16, win_right - win_left)
    win_h = max(pill_h + 16, win_bottom - win_top)
    if win_left + win_w > scr_w:
        win_left = max(0, scr_w - win_w)
    if win_top + win_h > scr_h:
        win_top = max(0, scr_h - win_h)

    phase = str(event.get("phase") or "active")
    is_guide = kind in ("guide", "arrow") or event.get("mode") == "guide"
    default_ttl = (
        5000 if kind == "arrow" else (3500 if is_guide else (2200 if phase == "active" else 1100))
    )
    ttl_ms = custom_ttl if custom_ttl is not None else default_ttl
    color_bgr = (
        _BORDER_ERROR_BGR
        if phase == "error"
        else (_BORDER_GUIDE_BGR if is_guide else _BORDER_ACT_BGR)
    )
    out_layout: dict[str, Any] = {
        "kind": kind,
        "caption": caption,
        "win_x": win_left,
        "win_y": win_top,
        "win_w": win_w,
        "win_h": win_h,
        "has_rect": rect is not None,
        "target_local": (
            box_left - win_left,
            box_top - win_top,
            box_right - win_left,
            box_bottom - win_top,
        ),
        "pill_local": (
            pill_abs_x - win_left,
            pill_abs_y - win_top,
            pill_abs_x - win_left + pill_w,
            pill_abs_y - win_top + pill_h,
        ),
        "color_bgr": color_bgr,
        "dashed": is_guide and kind != "arrow",
        "ttl_ms": ttl_ms,
    }
    if arrow_abs is not None:
        fx, fy, ex, ey = arrow_abs
        out_layout["arrow_local"] = (fx - win_left, fy - win_top, ex - win_left, ey - win_top)
    return out_layout


def compute_composite_overlay_layout(
    events: list[dict[str, Any]],
    *,
    screen_size: tuple[int, int] = (1920, 1080),
) -> dict[str, Any] | None:
    """Merge multiple active annotations into one screen-clamped composite layout."""
    singles: list[dict[str, Any]] = []
    for ev in events:
        if not isinstance(ev, dict) or ev.get("kind") == "clear":
            continue
        layout = compute_overlay_layout(ev, screen_size=screen_size)
        if not layout.get("clear"):
            singles.append(layout)
    if not singles:
        return None
    if len(singles) == 1:
        return singles[0]

    scr_w = max(320, int(screen_size[0] or 1920))
    scr_h = max(240, int(screen_size[1] or 1080))
    win_left = max(0, min(item["win_x"] for item in singles))
    win_top = max(0, min(item["win_y"] for item in singles))
    win_right = min(scr_w, max(item["win_x"] + item["win_w"] for item in singles))
    win_bottom = min(scr_h, max(item["win_y"] + item["win_h"] for item in singles))
    win_w = max(64, win_right - win_left)
    win_h = max(48, win_bottom - win_top)

    items: list[dict[str, Any]] = []
    for item in singles:
        ox = int(item["win_x"]) - win_left
        oy = int(item["win_y"]) - win_top
        tl, tt, tr, tb = item["target_local"]
        pl, pt, pr, pb = item["pill_local"]
        shifted: dict[str, Any] = {
            **item,
            "target_local": (tl + ox, tt + oy, tr + ox, tb + oy),
            "pill_local": (pl + ox, pt + oy, pr + ox, pb + oy),
        }
        if "arrow_local" in item:
            fx, fy, ex, ey = item["arrow_local"]
            shifted["arrow_local"] = (fx + ox, fy + oy, ex + ox, ey + oy)
        items.append(shifted)

    return {
        "kind": "composite",
        "caption": f"AI · {len(items)} 处标注",
        "win_x": win_left,
        "win_y": win_top,
        "win_w": win_w,
        "win_h": win_h,
        "items": items,
        "ttl_ms": max(int(item.get("ttl_ms") or 4000) for item in singles),
    }


def read_win32_screen_size() -> tuple[int, int]:
    if sys.platform != "win32":
        return 1920, 1080
    user32 = getattr(getattr(ctypes, "windll", None), "user32", None)
    if user32 is None:
        return 1920, 1080
    try:
        return max(320, int(user32.GetSystemMetrics(0))), max(240, int(user32.GetSystemMetrics(1)))
    except (OSError, AttributeError):
        return 1920, 1080


class _PaintStruct(ctypes.Structure):
    _fields_ = [
        ("hdc", wintypes.HDC),
        ("fErase", wintypes.BOOL),
        ("rcPaint", wintypes.RECT),
        ("fRestore", wintypes.BOOL),
        ("fIncUpdate", wintypes.BOOL),
        ("rgbReserved", ctypes.c_byte * 32),
    ]


class _Win32OverlaySurface:
    """Thread-owned Win32 layered topmost click-through overlay window."""

    _CLASS_NAME = "EchoNativeIntentOverlay"

    def __init__(self) -> None:
        if sys.platform != "win32":
            raise RuntimeError("win32 overlay requires Windows")
        # Private bindings isolate our prototypes from other ctypes users.
        self._user32 = ctypes.WinDLL("user32", use_last_error=True)
        self._gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)
        self._kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        self._configure_prototypes()
        self._lock = threading.Lock()
        self._layout: dict[str, Any] | None = None
        self._hwnd: Any = None
        self._ready = threading.Event()
        self._wndproc_ref: Any = None
        self._thread = threading.Thread(
            target=self._run_loop, daemon=True, name="echo-native-overlay"
        )
        self._thread.start()
        self._ready.wait(timeout=1.5)

    def _configure_prototypes(self) -> None:
        u = self._user32
        g = self._gdi32
        u.DefWindowProcW.argtypes = [wintypes.HWND, ctypes.c_uint, wintypes.WPARAM, wintypes.LPARAM]
        u.DefWindowProcW.restype = ctypes.c_ssize_t
        u.CreateWindowExW.argtypes = [
            wintypes.DWORD,
            wintypes.LPCWSTR,
            wintypes.LPCWSTR,
            wintypes.DWORD,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            wintypes.HWND,
            wintypes.HMENU,
            wintypes.HINSTANCE,
            wintypes.LPVOID,
        ]
        u.CreateWindowExW.restype = wintypes.HWND
        u.SetLayeredWindowAttributes.argtypes = [
            wintypes.HWND,
            wintypes.COLORREF,
            ctypes.c_ubyte,
            wintypes.DWORD,
        ]
        u.SetLayeredWindowAttributes.restype = wintypes.BOOL
        u.SetWindowPos.argtypes = [
            wintypes.HWND,
            wintypes.HWND,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_uint,
        ]
        u.SetWindowPos.restype = wintypes.BOOL
        u.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
        u.ShowWindow.restype = wintypes.BOOL
        u.InvalidateRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT), wintypes.BOOL]
        u.InvalidateRect.restype = wintypes.BOOL
        u.BeginPaint.argtypes = [wintypes.HWND, ctypes.POINTER(_PaintStruct)]
        u.BeginPaint.restype = wintypes.HDC
        u.EndPaint.argtypes = [wintypes.HWND, ctypes.POINTER(_PaintStruct)]
        u.EndPaint.restype = wintypes.BOOL
        u.FillRect.argtypes = [wintypes.HDC, ctypes.POINTER(wintypes.RECT), wintypes.HBRUSH]
        u.FillRect.restype = ctypes.c_int
        u.DrawTextW.argtypes = [
            wintypes.HDC,
            wintypes.LPCWSTR,
            ctypes.c_int,
            ctypes.POINTER(wintypes.RECT),
            ctypes.c_uint,
        ]
        u.DrawTextW.restype = ctypes.c_int
        u.PostMessageW.argtypes = [wintypes.HWND, ctypes.c_uint, wintypes.WPARAM, wintypes.LPARAM]
        u.PostMessageW.restype = wintypes.BOOL
        u.SetTimer.argtypes = [wintypes.HWND, ctypes.c_size_t, ctypes.c_uint, ctypes.c_void_p]
        u.SetTimer.restype = ctypes.c_size_t
        u.KillTimer.argtypes = [wintypes.HWND, ctypes.c_size_t]
        u.KillTimer.restype = wintypes.BOOL
        g.CreateSolidBrush.argtypes = [wintypes.COLORREF]
        g.CreateSolidBrush.restype = wintypes.HBRUSH
        g.CreatePen.argtypes = [ctypes.c_int, ctypes.c_int, wintypes.COLORREF]
        g.CreatePen.restype = wintypes.HPEN
        g.GetStockObject.argtypes = [ctypes.c_int]
        g.GetStockObject.restype = wintypes.HGDIOBJ
        g.SelectObject.argtypes = [wintypes.HDC, wintypes.HGDIOBJ]
        g.SelectObject.restype = wintypes.HGDIOBJ
        g.DeleteObject.argtypes = [wintypes.HGDIOBJ]
        g.DeleteObject.restype = wintypes.BOOL
        g.MoveToEx.argtypes = [wintypes.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_void_p]
        g.MoveToEx.restype = wintypes.BOOL
        g.LineTo.argtypes = [wintypes.HDC, ctypes.c_int, ctypes.c_int]
        g.LineTo.restype = wintypes.BOOL
        # Unprototyped Win32 calls coerce handles to signed 32-bit integers.
        for draw in (g.Ellipse, g.Rectangle):
            draw.argtypes = [wintypes.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int]
            draw.restype = wintypes.BOOL
        g.SetBkMode.argtypes = [wintypes.HDC, ctypes.c_int]
        g.SetBkMode.restype = ctypes.c_int
        g.SetTextColor.argtypes = [wintypes.HDC, wintypes.COLORREF]
        g.SetTextColor.restype = wintypes.COLORREF
        self._kernel32.GetModuleHandleW.argtypes = [wintypes.LPCWSTR]
        self._kernel32.GetModuleHandleW.restype = wintypes.HMODULE
        u.RegisterClassExW.argtypes = [ctypes.c_void_p]
        u.RegisterClassExW.restype = wintypes.ATOM
        u.UnregisterClassW.argtypes = [wintypes.LPCWSTR, wintypes.HINSTANCE]
        u.UnregisterClassW.restype = wintypes.BOOL
        u.DestroyWindow.argtypes = [wintypes.HWND]
        u.DestroyWindow.restype = wintypes.BOOL
        u.PostQuitMessage.argtypes = [ctypes.c_int]
        u.PostQuitMessage.restype = None
        u.GetMessageW.argtypes = [
            ctypes.POINTER(wintypes.MSG),
            wintypes.HWND,
            ctypes.c_uint,
            ctypes.c_uint,
        ]
        u.GetMessageW.restype = wintypes.BOOL
        u.TranslateMessage.argtypes = [ctypes.POINTER(wintypes.MSG)]
        u.TranslateMessage.restype = wintypes.BOOL
        u.DispatchMessageW.argtypes = [ctypes.POINTER(wintypes.MSG)]
        u.DispatchMessageW.restype = ctypes.c_ssize_t

    def _run_loop(self) -> None:
        wndproc_t = ctypes.WINFUNCTYPE(
            ctypes.c_ssize_t, wintypes.HWND, ctypes.c_uint, wintypes.WPARAM, wintypes.LPARAM
        )

        class _WNDCLASSEXW(ctypes.Structure):
            _fields_ = [
                ("cbSize", ctypes.c_uint),
                ("style", ctypes.c_uint),
                ("lpfnWndProc", wndproc_t),
                ("cbClsExtra", ctypes.c_int),
                ("cbWndExtra", ctypes.c_int),
                ("hInstance", wintypes.HINSTANCE),
                ("hIcon", wintypes.HICON),
                ("hCursor", wintypes.HANDLE),
                ("hbrBackground", wintypes.HBRUSH),
                ("lpszMenuName", wintypes.LPCWSTR),
                ("lpszClassName", wintypes.LPCWSTR),
                ("hIconSm", wintypes.HICON),
            ]

        def _wndproc(hwnd: int, msg: int, wparam: int, lparam: int) -> int:
            if msg == _WM_PAINT:
                self._on_paint(hwnd)
                return 0
            if msg == _WM_APP_UPDATE:
                self._apply_layout(hwnd)
                return 0
            if msg in (_WM_APP_HIDE, _WM_TIMER):
                self._user32.KillTimer(hwnd, 1)
                self._user32.ShowWindow(hwnd, _SW_HIDE)
                return 0
            if msg == _WM_APP_CLOSE:
                self._user32.DestroyWindow(hwnd)
                return 0
            if msg == _WM_DESTROY:
                self._user32.PostQuitMessage(0)
                return 0
            return int(self._user32.DefWindowProcW(hwnd, msg, wparam, lparam))

        hinst = self._kernel32.GetModuleHandleW(None)
        self._wndproc_ref = wndproc_t(_wndproc)
        # Recreating a surface must never re-use a WNDPROC belonging to a
        # closed thread. A window class remains registered after WM_DESTROY.
        name = f"{self._CLASS_NAME}_{id(self):x}"
        wc = _WNDCLASSEXW(
            cbSize=ctypes.sizeof(_WNDCLASSEXW),
            lpfnWndProc=self._wndproc_ref,
            hInstance=hinst,
            lpszClassName=name,
        )
        if not self._user32.RegisterClassExW(ctypes.byref(wc)):
            self._ready.set()
            return
        ex_style = (
            _WS_EX_TOPMOST
            | _WS_EX_TRANSPARENT
            | _WS_EX_TOOLWINDOW
            | _WS_EX_LAYERED
            | _WS_EX_NOACTIVATE
        )
        try:
            self._hwnd = self._user32.CreateWindowExW(
                ex_style, name, "EchoOverlay", _WS_POPUP, 0, 0, 1, 1, None, None, hinst, None
            )
            if not self._hwnd:
                return
            if not self._user32.SetLayeredWindowAttributes(
                self._hwnd, _COLORKEY_MAGENTA, 0, _LWA_COLORKEY
            ):
                self._user32.DestroyWindow(self._hwnd)
                return
            self._ready.set()
            msg = wintypes.MSG()
            while self._user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                self._user32.TranslateMessage(ctypes.byref(msg))
                self._user32.DispatchMessageW(ctypes.byref(msg))
        finally:
            self._hwnd = None
            self._user32.UnregisterClassW(name, hinst)
            self._ready.set()

    def _apply_layout(self, hwnd: int) -> None:
        with self._lock:
            layout = dict(self._layout) if self._layout else None
        if not layout:
            return
        flags = _SWP_NOACTIVATE | _SWP_SHOWWINDOW
        self._user32.SetWindowPos(
            hwnd,
            _HWND_TOPMOST,
            layout["win_x"],
            layout["win_y"],
            layout["win_w"],
            layout["win_h"],
            flags,
        )
        self._user32.ShowWindow(hwnd, _SW_SHOWNOACTIVATE)
        self._user32.InvalidateRect(hwnd, None, True)
        self._user32.SetTimer(hwnd, 1, int(layout["ttl_ms"]), None)

    def _fill(self, hdc: Any, rect: wintypes.RECT, color: int) -> None:
        brush = self._gdi32.CreateSolidBrush(color)
        if not brush:
            return
        try:
            self._user32.FillRect(hdc, ctypes.byref(rect), brush)
        finally:
            self._gdi32.DeleteObject(brush)

    @contextmanager
    def _outline(self, hdc: Any, style: int, width: int, color: int) -> Iterator[None]:
        g = self._gdi32
        pen = g.CreatePen(style, width, color)
        old_pen = old_brush = None
        try:
            if pen:
                old_pen = g.SelectObject(hdc, pen)
            old_brush = g.SelectObject(hdc, g.GetStockObject(5))  # NULL_BRUSH
            yield
        finally:
            if old_brush:
                g.SelectObject(hdc, old_brush)
            if old_pen:
                g.SelectObject(hdc, old_pen)
            if pen:
                g.DeleteObject(pen)

    def _paint_item(self, hdc: Any, layout: dict[str, Any]) -> None:
        kind = layout.get("kind")
        target = wintypes.RECT(*layout["target_local"])
        caption_box = wintypes.RECT(*layout["pill_local"])
        if kind == "note":
            self._fill(hdc, target, _NOTE_BG_BGR)
            style, width = _PS_SOLID, 2
        else:
            style = _PS_DASH if layout["dashed"] else _PS_SOLID
            width = 3 if layout["has_rect"] or kind == "arrow" else 2
        with self._outline(hdc, style, width, int(layout["color_bgr"])):
            if kind == "note":
                self._gdi32.Rectangle(hdc, *layout["target_local"])
            else:
                self._paint_target(hdc, layout)
        if kind != "note":
            self._fill(hdc, caption_box, _PILL_BG_BGR)
        self._gdi32.SetBkMode(hdc, _TRANSPARENT_BK)
        self._gdi32.SetTextColor(hdc, _PILL_TEXT_BGR)
        flags = _DT_WORDBREAK if kind == "note" else _DT_SINGLELINE | _DT_VCENTER | _DT_CENTER
        # Pass a terminated UTF-16 string. Python len() counts a surrogate pair as one.
        self._user32.DrawTextW(
            hdc, str(layout["caption"]), -1, ctypes.byref(caption_box), flags | _DT_END_ELLIPSIS
        )

    def _paint_target(self, hdc: Any, layout: dict[str, Any]) -> None:
        kind = layout.get("kind")
        tl, tt, tr, tb = layout["target_local"]
        if kind == "arrow" and "arrow_local" in layout:
            fx, fy, ex, ey = layout["arrow_local"]
            self._gdi32.MoveToEx(hdc, fx, fy, None)
            self._gdi32.LineTo(hdc, ex, ey)
            dx, dy = ex - fx, ey - fy
            dist = max(1.0, (dx * dx + dy * dy) ** 0.5)
            ux, uy = dx / dist, dy / dist
            px, py = -uy, ux
            head = 12.0
            wing = 6.0
            wx1, wy1 = int(ex - ux * head + px * wing), int(ey - uy * head + py * wing)
            wx2, wy2 = int(ex - ux * head - px * wing), int(ey - uy * head - py * wing)
            self._gdi32.MoveToEx(hdc, ex, ey, None)
            self._gdi32.LineTo(hdc, wx1, wy1)
            self._gdi32.MoveToEx(hdc, ex, ey, None)
            self._gdi32.LineTo(hdc, wx2, wy2)
        elif layout["has_rect"]:
            self._gdi32.Rectangle(hdc, tl, tt, tr, tb)
        else:
            self._gdi32.Ellipse(hdc, tl, tt, tr, tb)

    def _on_paint(self, hwnd: int) -> None:
        ps = _PaintStruct()
        hdc = self._user32.BeginPaint(hwnd, ctypes.byref(ps))
        try:
            with self._lock:
                layout = dict(self._layout) if self._layout else None
            if not layout:
                return
            client_rc = wintypes.RECT(0, 0, layout["win_w"], layout["win_h"])
            self._fill(hdc, client_rc, _COLORKEY_MAGENTA)

            items = layout.get("items")
            if isinstance(items, list) and items:
                for item in items:
                    self._paint_item(hdc, item)
            else:
                self._paint_item(hdc, layout)
        finally:
            self._user32.EndPaint(hwnd, ctypes.byref(ps))

    def show(self, layout: dict[str, Any]) -> bool:
        if not self._hwnd:
            return False
        with self._lock:
            self._layout = dict(layout)
        return bool(self._user32.PostMessageW(self._hwnd, _WM_APP_UPDATE, 0, 0))

    def show_events(self, events: list[dict[str, Any]]) -> bool:
        sanitized = [
            v for ev in events if (v := validate_overlay_packet(ev)) and v.get("kind") != "clear"
        ]
        if not sanitized:
            self.hide()
            return True
        layout = compute_composite_overlay_layout(sanitized, screen_size=read_win32_screen_size())
        return bool(layout and self.show(layout))

    def hide(self) -> None:
        if self._hwnd:
            self._user32.PostMessageW(self._hwnd, _WM_APP_HIDE, 0, 0)

    def close(self) -> None:
        hwnd = self._hwnd
        if hwnd:
            self._user32.PostMessageW(hwnd, _WM_APP_CLOSE, 0, 0)
            if self._thread is not threading.current_thread():
                self._thread.join(timeout=1.5)


class NativeOverlayController:
    """Thread-safe controller translating overlay packets into screen geometry."""

    def __init__(
        self,
        *,
        surface: Any | None = None,
        screen_size_reader: Callable[[], tuple[int, int]] | None = None,
    ) -> None:
        self._surface = surface
        self._read_screen_size = screen_size_reader or read_win32_screen_size
        self._lock = threading.Lock()
        self.last_layout: dict[str, Any] | None = None

    def show_event(self, event: dict[str, Any]) -> bool:
        sanitized = validate_overlay_packet(event)
        if sanitized is None:
            return False
        if sanitized.get("kind") == "clear":
            with self._lock:
                self.last_layout = None
            self.hide()
            return True
        if sanitized.get("kind") == "composite":
            return self.show_events(list(sanitized.get("events") or []))
        layout = compute_overlay_layout(sanitized, screen_size=self._read_screen_size())
        with self._lock:
            self.last_layout = layout
            surface = self._surface
        if surface is None:
            return False
        return bool(surface.show(layout))

    def show_events(self, events: list[dict[str, Any]]) -> bool:
        sanitized = [
            s
            for ev in events
            if (s := validate_overlay_packet(ev)) is not None and s.get("kind") != "clear"
        ]
        if not sanitized:
            with self._lock:
                self.last_layout = None
            self.hide()
            return True
        layout = compute_composite_overlay_layout(sanitized, screen_size=self._read_screen_size())
        if layout is None:
            return False
        with self._lock:
            self.last_layout = layout
            surface = self._surface
        if surface is None:
            return False
        return bool(surface.show(layout))

    def hide(self) -> None:
        if self._surface is not None:
            self._surface.hide()

    def close(self) -> None:
        if self._surface is not None:
            self._surface.close()


_SINGLETON_LOCK = threading.Lock()
_SINGLETON: NativeOverlayController | None = None


def show_native_overlay(event: dict[str, Any]) -> bool:
    """Display an overlay packet on the local Win32 surface without Electron."""
    if sys.platform != "win32":
        return False
    global _SINGLETON
    with _SINGLETON_LOCK:
        if _SINGLETON is None:
            try:
                _SINGLETON = NativeOverlayController(surface=_Win32OverlaySurface())
            except (OSError, RuntimeError, AttributeError):
                return False
        ctrl = _SINGLETON
    return ctrl.show_event(event)


def clear_native_overlay() -> bool:
    """Hide any currently displayed native Win32 overlay."""
    with _SINGLETON_LOCK:
        ctrl = _SINGLETON
    if ctrl is None:
        return False
    ctrl.hide()
    return True


def sync_native_annotations(annotations: list[dict[str, Any]]) -> bool:
    """Render all currently active annotations simultaneously on the native Win32 surface."""
    if sys.platform != "win32":
        return False
    if not annotations:
        return clear_native_overlay()
    events: list[dict[str, Any]] = []
    for item in annotations:
        raw_kind = str(item.get("kind") or "pointer")
        overlay_kind = (
            "note" if raw_kind == "note" else ("arrow" if raw_kind == "arrow" else "guide")
        )
        ev: dict[str, Any] = {
            "kind": overlay_kind,
            "phase": "active",
            "mode": "guide",
            "x": int(item.get("x", 0)),
            "y": int(item.get("y", 0)),
            "ttl_ms": int(item.get("ttl_ms", 8000)),
            "annotation_id": str(item.get("id") or ""),
        }
        if isinstance(item.get("rect"), dict):
            ev["rect"] = item["rect"]
        if type(item.get("from_x")) is int and type(item.get("from_y")) is int:
            ev["from_x"] = item["from_x"]
            ev["from_y"] = item["from_y"]
        text = str(item.get("text") or "")
        if overlay_kind == "note":
            ev["note"] = text
        elif text:
            ev["intent"] = text
        events.append(ev)

    global _SINGLETON
    with _SINGLETON_LOCK:
        if _SINGLETON is None:
            try:
                _SINGLETON = NativeOverlayController(surface=_Win32OverlaySurface())
            except (OSError, RuntimeError, AttributeError):
                return False
        ctrl = _SINGLETON
    return ctrl.show_events(events)


class ScreenAnnotationRegistry:
    """In-memory registry of active on-screen annotations (boxes, arrows, notes)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._items: dict[str, dict[str, Any]] = {}
        self._seq = 0

    def _prune_locked(self, now: float) -> None:
        expired = [k for k, v in self._items.items() if float(v.get("expires_at", 0)) <= now]
        for k in expired:
            self._items.pop(k, None)

    def add(
        self,
        *,
        kind: str,
        x: int,
        y: int,
        text: str = "",
        rect: dict[str, int] | None = None,
        from_x: int | None = None,
        from_y: int | None = None,
        ttl_ms: int = 8000,
    ) -> dict[str, Any]:
        now = time.time()
        clamped_ttl = max(1000, min(60000, int(ttl_ms)))
        with self._lock:
            self._prune_locked(now)
            self._seq += 1
            ann_id = f"ann_{self._seq}"
            entry: dict[str, Any] = {
                "id": ann_id,
                "kind": kind,
                "x": int(x),
                "y": int(y),
                "text": sanitize_note(text) if kind == "note" else sanitize_intent(text),
                "ttl_ms": clamped_ttl,
                "created_at": now,
                "expires_at": now + clamped_ttl / 1000.0,
            }
            if rect is not None:
                entry["rect"] = dict(rect)
            if from_x is not None and from_y is not None:
                entry["from_x"] = int(from_x)
                entry["from_y"] = int(from_y)
            self._items[ann_id] = entry
            return dict(entry)

    def list_active(self) -> list[dict[str, Any]]:
        now = time.time()
        with self._lock:
            self._prune_locked(now)
            return [dict(v) for v in self._items.values()]

    def clear(self, annotation_id: str | None = None) -> int:
        now = time.time()
        with self._lock:
            self._prune_locked(now)
            if annotation_id:
                return 1 if self._items.pop(annotation_id, None) is not None else 0
            count = len(self._items)
            self._items.clear()
            return count


_ANNOTATION_REGISTRY = ScreenAnnotationRegistry()


def get_annotation_registry() -> ScreenAnnotationRegistry:
    return _ANNOTATION_REGISTRY


def poll_feedback_file_once(
    file_path: Path,
    session: str,
    controller: NativeOverlayController,
    *,
    last_id_phase: str = "",
    now_ms: int | None = None,
) -> str:
    """Read one feedback packet from disk and update ``controller`` if fresh."""
    try:
        if not file_path.is_file() or file_path.stat().st_size > 8192:
            return last_id_phase
        raw = json.loads(file_path.read_text(encoding="utf-8"))
    except (OSError, ValueError, UnicodeError):
        return last_id_phase
    event = validate_overlay_packet(raw, session=session, now_ms=now_ms)
    if event is None:
        return last_id_phase
    marker = (
        f"{event['id']}:composite:{len(event.get('events') or [])}"
        if event.get("kind") == "composite"
        else f"{event['id']}:{event['phase']}:{event.get('intent', '')}"
    )
    if marker != last_id_phase:
        controller.show_event(event)
    return marker


def watch_feedback_file(
    file_path: Path,
    session: str,
    *,
    poll_interval_s: float = 0.08,
    stop_event: threading.Event | None = None,
    controller: NativeOverlayController | None = None,
) -> None:
    """Watch ``file_path`` for sanitized shell packets (zero-Electron sidecar loop)."""
    ctrl = controller
    if ctrl is None:
        ctrl = NativeOverlayController(
            surface=_Win32OverlaySurface() if sys.platform == "win32" else None
        )
    last_marker = ""
    stopper = stop_event or threading.Event()
    try:
        while not stopper.wait(max(0.02, float(poll_interval_s))):
            last_marker = poll_feedback_file_once(
                file_path, session, ctrl, last_id_phase=last_marker
            )
    finally:
        ctrl.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Echo OS zero-Electron native desktop overlay")
    parser.add_argument("--file", required=True, help="Feedback packet file path")
    parser.add_argument("--session", required=True, help="32-hex session identifier")
    args = parser.parse_args(argv)
    if not _HEX_ID_RE.fullmatch(args.session):
        return 2
    watch_feedback_file(Path(args.file), args.session)
    return 0


if __name__ == "__main__":  # pragma: no cover - CLI entrypoint
    raise SystemExit(main())
