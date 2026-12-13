"""Device-wide AI mode policy shared by inference admission and planning."""

from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Literal

from runtime.platform import io
from runtime.platform.process import paths

AIMode = Literal["efficiency", "privacy"]
_VALID_MODES: tuple[AIMode, ...] = ("efficiency", "privacy")
DEFAULT_AI_MODE: AIMode = "efficiency"


def _state_path() -> Path:
    """Where the AI-mode setting persists.

    Override via ``ECHO_AI_MODE_PATH`` for tests / non-default
    install layouts. Otherwise lives under the data dir (next to
    feature flags / cron).
    """
    explicit = os.environ.get("ECHO_AI_MODE_PATH")
    if explicit:
        return Path(explicit).expanduser()
    try:
        return paths.app_paths().data_dir / "ai_mode.json"
    except Exception:  # noqa: BLE001 — fall through to a sensible default
        return Path("data") / "ai_mode.json"


def current_ai_mode() -> AIMode:
    """Return the persisted AI mode, defaulting to ``efficiency``.

    Resolution order:
      1. ``ECHO_AI_MODE`` env var (operator override)
      2. ``data/ai_mode.json`` (user setting from UI)
      3. ``"efficiency"`` (default)

    An unreadable or malformed existing policy fails closed to privacy.
    """
    env_val = os.environ.get("ECHO_AI_MODE")
    if env_val is not None:
        return "efficiency" if env_val.strip().lower() == "efficiency" else "privacy"

    p = _state_path()
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        mode = data.get("mode") if isinstance(data, dict) else None
        return "efficiency" if mode == "efficiency" else "privacy"
    except FileNotFoundError:
        return DEFAULT_AI_MODE
    except (OSError, ValueError):
        return "privacy"


def set_ai_mode(mode: str) -> AIMode:
    """Persist the chosen AI mode.

    Returns the canonical (lowercased) mode actually written.
    Raises ``ValueError`` for unknown modes — callers (HTTP handler)
    should surface this as a 400.
    """
    if not isinstance(mode, str):
        raise ValueError(f"mode must be a string, got {type(mode).__name__}")
    canonical = mode.strip().lower()
    if canonical not in _VALID_MODES:
        raise ValueError(
            f"unknown AI mode {mode!r}; expected one of {_VALID_MODES}",
        )
    env_mode = os.environ.get("ECHO_AI_MODE")
    if env_mode is not None and canonical != current_ai_mode():
        raise ValueError("AI 模式已由设备环境配置锁定，无法在界面中修改。")

    # No backup rotation: readers must never observe a missing policy between
    # two renames. Persistence errors must reach the UI, never false success.
    io.atomic_write_json(
        _state_path(), {"mode": canonical, "set_at": time.time()}, keep_backup=False
    )
    return canonical  # type: ignore[return-value]


__all__ = ["AIMode", "DEFAULT_AI_MODE", "current_ai_mode", "set_ai_mode"]
