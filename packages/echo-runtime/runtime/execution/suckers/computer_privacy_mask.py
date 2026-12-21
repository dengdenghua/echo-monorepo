"""Local window-level & password-field privacy blackout before cloud vision calls."""

from __future__ import annotations

import ctypes
import io
import logging
import sys
from collections.abc import Callable
from typing import Any

logger = logging.getLogger(__name__)

DEFAULT_ALWAYS_SENSITIVE_PATTERNS: tuple[str, ...] = (
    "1password",
    "bitwarden",
    "keepass",
    "lastpass",
    "dashlane",
    "enpass",
    "keychain",
    "credential manager",
    "凭据管理器",
    "authenticator",
    "inprivate",
    "incognito",
    "无痕",
    "private browsing",
)

DEFAULT_CONTEXT_SENSITIVE_FAMILIES: tuple[tuple[str, ...], ...] = (
    ("bank", "银行"),
    ("alipay", "支付宝"),
    ("paypal",),
    ("stripe",),
    ("支付",),
    ("wechat", "微信"),
    ("telegram",),
    ("signal",),
    ("whatsapp",),
    ("dingtalk", "钉钉"),
    ("feishu", "飞书"),
    ("slack",),
    ("qq",),
)

DEFAULT_CONTEXT_SENSITIVE_PATTERNS: tuple[str, ...] = tuple(
    pat for family in DEFAULT_CONTEXT_SENSITIVE_FAMILIES for pat in family
)


def _read_win32_process_name(pid: int) -> str:
    if sys.platform != "win32" or pid <= 0:
        return ""
    kernel32 = getattr(ctypes.windll, "kernel32", None)
    if kernel32 is None:
        return ""
    query_limited = 0x1000
    handle = kernel32.OpenProcess(query_limited, False, pid)
    if not handle:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(512)
        size = ctypes.c_uint(len(buf))
        if kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
            raw = str(buf.value or "")
            return raw.replace("\\", "/").rsplit("/", 1)[-1].lower()
        return ""
    finally:
        kernel32.CloseHandle(handle)


def enumerate_visible_windows() -> list[dict[str, Any]]:
    """Enumerate visible non-minimized top-level windows with native screen rects."""
    if sys.platform != "win32":
        return []
    user32 = getattr(getattr(ctypes, "windll", None), "user32", None)
    if user32 is None:
        return []

    class _Rect(ctypes.Structure):
        _fields_ = [
            ("left", ctypes.c_long),
            ("top", ctypes.c_long),
            ("right", ctypes.c_long),
            ("bottom", ctypes.c_long),
        ]

    windows: list[dict[str, Any]] = []
    enum_proc_type = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)

    def _on_window(hwnd: int, _lparam: int) -> bool:
        if not user32.IsWindowVisible(hwnd) or user32.IsIconic(hwnd):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        title = ""
        if length > 0:
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            title = str(buf.value or "").strip()
        rect = _Rect()
        if not user32.GetWindowRect(hwnd, ctypes.byref(rect)):
            return True
        if rect.right <= rect.left or rect.bottom <= rect.top:
            return True
        pid = ctypes.c_ulong(0)
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        proc_name = _read_win32_process_name(int(pid.value))
        if not title and not proc_name:
            return True
        windows.append(
            {
                "hwnd": int(hwnd),
                "pid": int(pid.value),
                "title": title,
                "process": proc_name,
                "rect": (int(rect.left), int(rect.top), int(rect.right), int(rect.bottom)),
            }
        )
        return True

    try:
        user32.EnumWindows(enum_proc_type(_on_window), 0)
    except (OSError, AttributeError, ValueError) as exc:
        logger.debug("window enumeration failed cleanly: %s", exc)
        return []
    return windows


def _valid_rect(rect: Any) -> tuple[int, int, int, int] | None:
    if isinstance(rect, (list, tuple)) and len(rect) == 4:
        try:
            left, top, right, bottom = (int(v) for v in rect)
        except (TypeError, ValueError):
            return None
        return (left, top, right, bottom) if right > left and bottom > top else None
    if isinstance(rect, dict):
        if all(k in rect for k in ("left", "top", "right", "bottom")):
            return _valid_rect((rect["left"], rect["top"], rect["right"], rect["bottom"]))
        if all(k in rect for k in ("x", "y", "width", "height")):
            try:
                x, y, w, h = int(rect["x"]), int(rect["y"]), int(rect["width"]), int(rect["height"])
            except (TypeError, ValueError):
                return None
            return (x, y, x + w, y + h) if w > 0 and h > 0 else None
    return None


def detect_sensitive_regions(
    windows: list[dict[str, Any]],
    *,
    goal: str = "",
    extra_patterns: list[str] | None = None,
    password_rects: list[tuple[int, int, int, int]] | None = None,
) -> list[dict[str, Any]]:
    """Return rectangles to black out before sending a screenshot to a vision model."""
    goal_lower = str(goal or "").lower()
    regions: list[dict[str, Any]] = []
    seen_rects: set[tuple[int, int, int, int]] = set()
    always_patterns = tuple(
        p.strip().lower()
        for p in (*DEFAULT_ALWAYS_SENSITIVE_PATTERNS, *(extra_patterns or []))
        if isinstance(p, str) and p.strip()
    )

    for win in windows:
        if not isinstance(win, dict):
            continue
        rect = _valid_rect(win.get("rect"))
        if rect is None or rect in seen_rects:
            continue
        haystack = f"{win.get('title', '')} {win.get('process', '')}".lower()
        reason = ""
        if any(pat in haystack for pat in always_patterns):
            reason = "sensitive_vault"
        else:
            for family in DEFAULT_CONTEXT_SENSITIVE_FAMILIES:
                if any(pat in haystack for pat in family) and not any(
                    pat in goal_lower for pat in family
                ):
                    reason = f"sensitive_app:{family[0]}"
                    break
        if reason:
            seen_rects.add(rect)
            regions.append(
                {"rect": rect, "reason": reason, "title": str(win.get("title") or "")[:64]}
            )

    for raw_rect in password_rects or []:
        rect = _valid_rect(raw_rect)
        if rect is not None and rect not in seen_rects:
            seen_rects.add(rect)
            regions.append({"rect": rect, "reason": "password_field", "title": ""})
    return regions


def protected_observation(
    elements: list[dict[str, Any]],
    *,
    goal: str,
    window_enumerator: Callable[[], list[dict[str, Any]]] | None,
    extra_patterns: list[str],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """One snapshot for the prompt, action IDs, full image and any later crop.

    Keep the original numbers on the remaining controls. Re-numbering them
    would allow a hidden ID to resolve to an unrelated public control.
    """
    windows = (window_enumerator or enumerate_visible_windows)()
    passwords = []
    for control in elements:
        if control.get("is_password"):
            bounds = _valid_rect(control.get("rect"))
            if not bounds:
                raise ValueError("private field bounds unavailable")
            passwords.append(bounds)
    regions = [
        {"rect": region["rect"]}
        for region in detect_sensitive_regions(
            windows,
            goal=goal,
            extra_patterns=extra_patterns,
            password_rects=passwords,
        )
    ]
    if not regions:
        return elements, []
    visible = []
    for control in elements:
        if control.get("is_password"):
            continue
        bounds = _valid_rect(control.get("rect"))
        if bounds is None:
            pt = control.get("center") or {}
            if type(pt.get("x")) is not int or type(pt.get("y")) is not int:
                continue
            bounds = pt["x"], pt["y"], pt["x"] + 1, pt["y"] + 1
        left, top, right, bottom = bounds
        if all(
            right <= x or bottom <= y or left >= r or top >= b
            for x, y, r, b in (region["rect"] for region in regions)
        ):
            visible.append(control)
    return visible, regions


def apply_privacy_blackout(
    image_bytes: bytes,
    regions: list[dict[str, Any]],
    *,
    screen_size: tuple[int, int] | None = None,
) -> tuple[bytes, int]:
    """Paint opaque blackout rectangles directly into PNG bytes locally."""
    if not regions:
        return image_bytes, 0
    try:
        from PIL import Image, ImageDraw
    except ImportError:
        return image_bytes, 0

    try:
        with Image.open(io.BytesIO(image_bytes)) as opened:
            img = opened.convert("RGB")
    except (OSError, ValueError):
        return image_bytes, 0

    img_w, img_h = img.size
    if img_w <= 0 or img_h <= 0:
        return image_bytes, 0
    src_w = int(screen_size[0]) if screen_size and screen_size[0] > 0 else img_w
    src_h = int(screen_size[1]) if screen_size and screen_size[1] > 0 else img_h
    sx = img_w / float(src_w)
    sy = img_h / float(src_h)

    draw = ImageDraw.Draw(img)
    applied = 0
    for region in regions:
        rect = _valid_rect(region.get("rect") if isinstance(region, dict) else region)
        if rect is None:
            continue
        left = max(0, min(img_w - 1, int(round(rect[0] * sx))))
        top = max(0, min(img_h - 1, int(round(rect[1] * sy))))
        right = max(0, min(img_w - 1, int(round(rect[2] * sx))))
        bottom = max(0, min(img_h - 1, int(round(rect[3] * sy))))
        if right <= left or bottom <= top:
            continue
        draw.rectangle(
            [left, top, right, bottom], fill=(11, 15, 25), outline=(71, 85, 105), width=2
        )
        if right - left >= 64 and bottom - top >= 18:
            draw.text((left + 6, top + 4), "REDACTED", fill=(148, 163, 184))
        applied += 1

    if applied == 0:
        return image_bytes, 0
    out = io.BytesIO()
    img.save(out, format="PNG")
    return out.getvalue(), applied


def redact_image_bytes(
    image_bytes: bytes,
    *,
    goal: str = "",
    screen_size: tuple[int, int] | None = None,
    window_enumerator: Callable[[], list[dict[str, Any]]] | None = None,
    extra_patterns: list[str] | None = None,
    password_rects: list[tuple[int, int, int, int]] | None = None,
) -> tuple[bytes, list[dict[str, Any]]]:
    """Enumerate visible sensitive windows and redact them from ``image_bytes``."""
    enumerator = window_enumerator or enumerate_visible_windows
    try:
        windows = enumerator()
    except (OSError, RuntimeError, ValueError):
        windows = []
    regions = detect_sensitive_regions(
        windows,
        goal=goal,
        extra_patterns=extra_patterns,
        password_rects=password_rects,
    )
    if not regions:
        return image_bytes, []
    masked_bytes, count = apply_privacy_blackout(image_bytes, regions, screen_size=screen_size)
    return (masked_bytes, regions[:count]) if count else (image_bytes, [])


__all__ = [
    "DEFAULT_ALWAYS_SENSITIVE_PATTERNS",
    "DEFAULT_CONTEXT_SENSITIVE_PATTERNS",
    "apply_privacy_blackout",
    "detect_sensitive_regions",
    "enumerate_visible_windows",
    "redact_image_bytes",
]
