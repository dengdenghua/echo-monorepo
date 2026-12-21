"""Zero-intrusion proactive cross-app context engine (local-only, zero tokens).

Inspects only the active foreground window's executable name and title, applies
strict fail-closed privacy blacklisting (password managers, banking, wallets,
private/incognito browsing, secret/token titles), and surfaces 1-2 whisper-quiet
action suggestions tailored to the user's immediate task.
"""

from __future__ import annotations

import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

PROACTIVE_CONTEXT_SCHEMA = "echo.proactive_context.v1"

_PAUSE_LOCK = threading.Lock()
_PAUSED = False

_SENSITIVE_MARKERS: tuple[str, ...] = (
    "1password",
    "bitwarden",
    "keepass",
    "keychain",
    "incognito",
    "inprivate",
    "private browsing",
    "无痕",
    "隐私",
    "网银",
    "银行",
    "支付宝",
    "metamask",
    "wallet",
    "password",
    "secret",
    "api key",
    "token",
)

_SELF_APP_MARKERS: tuple[str, ...] = ("echo_shell", "echo ai", "echo os")

_CATEGORIES: tuple[tuple[str, tuple[str, ...], str, str, str, str, float], ...] = (
    (
        "code",
        ("code", "cursor", "windsurf", "pycharm", "idea", "terminal", "powershell", "cmd", "wt"),
        "排查当前报错或解释代码",
        "Check error or explain code",
        "帮我看下当前屏幕里的报错或代码逻辑，并给出最小修复建议。",
        "Inspect the error or code on my screen and suggest the minimal fix.",
        0.86,
    ),
    (
        "spreadsheet",
        ("excel", "wps", "et.exe", "numbers", "libreoffice calc", "sheet"),
        "分析当前表格并总结异常",
        "Analyze active spreadsheet",
        "帮我快速分析当前表格的关键指标、趋势与异常项。",
        "Analyze the active spreadsheet and highlight key trends and anomalies.",
        0.84,
    ),
    (
        "document",
        ("winword", "word", "acrobat", "pdf", "notion", "obsidian", "typora", "docs"),
        "提炼重点与待办清单",
        "Summarize & extract actions",
        "帮我提炼当前文档的核心结论、风险点和待办事项。",
        "Summarize the active document into key takeaways, risks, and action items.",
        0.82,
    ),
    (
        "communication",
        ("wechat", "weixin", "dingtalk", "feishu", "lark", "slack", "teams", "outlook", "mail"),
        "起草回复或提取日程待办",
        "Draft reply or extract tasks",
        "帮我整理当前会话/邮件里的重点，并起草一版得体的回复。",
        "Summarize the current message or email thread and draft a concise reply.",
        0.8,
    ),
    (
        "browser",
        ("chrome", "msedge", "firefox", "brave", "arc", "safari"),
        "总结当前网页并提炼要点",
        "Summarize current webpage",
        "帮我阅读并总结当前浏览器页面的核心内容。",
        "Summarize the key points from the active browser page.",
        0.74,
    ),
)


def is_proactive_context_paused() -> bool:
    """Return True when the user has paused local foreground context hints."""
    with _PAUSE_LOCK:
        return _PAUSED


def set_proactive_context_paused(paused: bool) -> bool:
    """Update the per-process pause flag and return the resulting state."""
    global _PAUSED
    with _PAUSE_LOCK:
        _PAUSED = bool(paused)
        return _PAUSED


def _is_sensitive_context(app_name: str, title: str) -> bool:
    combined = f"{app_name} {title}".lower()
    return any(marker in combined for marker in _SENSITIVE_MARKERS)


def _is_self_window(app_name: str, title: str) -> bool:
    combined = f"{app_name} {title}".lower()
    return any(marker in combined for marker in _SELF_APP_MARKERS)


def _probe_foreground_window() -> tuple[str, str]:
    """Read active window executable name and title locally on Windows."""
    if sys.platform != "win32":
        return "", ""
    try:
        import ctypes
        from ctypes import wintypes

        user32 = ctypes.windll.user32  # type: ignore[attr-defined]
        kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
        hwnd = user32.GetForegroundWindow()
        if not hwnd:
            return "", ""

        length = user32.GetWindowTextLengthW(hwnd)
        title_buf = ctypes.create_unicode_buffer(max(1, length + 1))
        user32.GetWindowTextW(hwnd, title_buf, len(title_buf))
        title = title_buf.value.strip()

        pid = wintypes.DWORD(0)
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        app_name = ""
        if pid.value:
            handle = kernel32.OpenProcess(
                0x1000, False, pid.value
            )  # PROCESS_QUERY_LIMITED_INFORMATION
            if handle:
                try:
                    exe_buf = ctypes.create_unicode_buffer(512)
                    size = wintypes.DWORD(len(exe_buf))
                    if kernel32.QueryFullProcessImageNameW(handle, 0, exe_buf, ctypes.byref(size)):
                        app_name = Path(exe_buf.value).name
                finally:
                    kernel32.CloseHandle(handle)
        return app_name, title
    except (OSError, AttributeError, ValueError):
        return "", ""


def _classify_suggestions(app_name: str, title: str, *, is_zh: bool) -> list[dict[str, Any]]:
    haystack = f"{app_name} {title}".lower()
    if not haystack.strip() or _is_self_window(app_name, title):
        return []
    matches: list[dict[str, Any]] = []
    for category, hints, title_zh, title_en, prompt_zh, prompt_en, confidence in _CATEGORIES:
        if any(hint in haystack for hint in hints):
            matches.append(
                {
                    "id": f"ctx-{category}",
                    "category": category,
                    "title": title_zh if is_zh else title_en,
                    "prompt": prompt_zh if is_zh else prompt_en,
                    "confidence": confidence,
                    "app_name": app_name or category,
                    "local_only": True,
                }
            )
            if len(matches) >= 2:
                break
    return matches


def build_proactive_context(
    *,
    locale: str = "zh-CN",
    window_probe: Callable[[], tuple[str, str]] | None = None,
    paused: bool | None = None,
) -> dict[str, Any]:
    """Build local-only proactive suggestions for the active desktop window."""
    started = time.perf_counter()
    is_zh = str(locale or "zh-CN").lower().startswith("zh")
    is_paused = is_proactive_context_paused() if paused is None else bool(paused)
    if is_paused:
        return {
            "schema": PROACTIVE_CONTEXT_SCHEMA,
            "paused": True,
            "privacy_redacted": False,
            "local_only": True,
            "active_app": "",
            "active_title": "",
            "suggestions": [],
            "elapsed_ms": round((time.perf_counter() - started) * 1000, 2),
        }

    probe = window_probe if window_probe is not None else _probe_foreground_window
    raw_app, raw_title = probe()
    app_name = str(raw_app or "").strip()[:120]
    title = str(raw_title or "").strip()[:200]

    if _is_sensitive_context(app_name, title):
        return {
            "schema": PROACTIVE_CONTEXT_SCHEMA,
            "paused": False,
            "privacy_redacted": True,
            "local_only": True,
            "active_app": "",
            "active_title": "",
            "suggestions": [],
            "elapsed_ms": round((time.perf_counter() - started) * 1000, 2),
        }

    suggestions = _classify_suggestions(app_name, title, is_zh=is_zh)
    return {
        "schema": PROACTIVE_CONTEXT_SCHEMA,
        "paused": False,
        "privacy_redacted": False,
        "local_only": True,
        "active_app": app_name if suggestions else "",
        "active_title": title if suggestions else "",
        "suggestions": suggestions,
        "elapsed_ms": round((time.perf_counter() - started) * 1000, 2),
    }


__all__ = [
    "PROACTIVE_CONTEXT_SCHEMA",
    "build_proactive_context",
    "is_proactive_context_paused",
    "set_proactive_context_paused",
]
