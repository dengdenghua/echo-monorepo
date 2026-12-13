"""Shared executable resolution for Codex control and execution planes."""

from __future__ import annotations

import os
import shutil
from pathlib import Path

from runtime.execution.agents.login_shell_path import login_shell_path
from runtime.execution.engine_packages.store import engines_strict, installed_executable

from .types import ConfigurationError


class CodexExecutableUnavailable(ConfigurationError):
    """No optional Codex installation is available on this device."""


def _resolve_codex_command(command: str) -> str | None:
    path = shutil.which(command)
    if path:
        return path
    if os.path.sep in command or (os.path.altsep and os.path.altsep in command):
        return None
    candidates: list[str] = []
    for raw in (os.environ.get("PATH", ""), login_shell_path()):
        candidates.extend(raw.split(os.pathsep))
    candidates.extend(
        (
            str(Path.home() / ".local" / "bin"),
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/Applications/ChatGPT.app/Contents/Resources",
        )
    )
    for directory in dict.fromkeys(item.strip() for item in candidates if item.strip()):
        candidate = Path(directory).expanduser() / command
        try:
            if candidate.is_file() and os.access(candidate, os.X_OK):
                return str(candidate.resolve())
        except OSError:
            continue
    return None


def resolve_codex_app_server_command(executable: str | None = None) -> tuple[str, ...]:
    """Resolve one absolute Codex binary and pin the App Server argv.

    Packaged macOS builds often have no ``codex`` on the service PATH while
    ChatGPT ships it in ``/Applications/ChatGPT.app/Contents/Resources``.
    ``resolve_local_command`` already probes service PATH, login-shell PATH,
    common install bins, and that packaged resource directory. Both account
    login and real Coder turns call this function so they cannot drift to
    different Codex versions.
    """

    if executable is None and (managed := installed_executable("codex")):
        return (managed, "app-server", "--strict-config", "--listen", "stdio://")
    configured = os.environ.get("ECHO_CODEX_EXECUTABLE")
    if not configured:
        # A Codex installed from the store is the pinned build; the desktop
        # (strict) never falls back to whatever ``codex`` the host PATH has.
        installed = installed_executable("codex")
        if installed:
            return (installed, "app-server", "--strict-config", "--listen", "stdio://")
        if engines_strict():
            raise CodexExecutableUnavailable("Codex executable is unavailable")
    candidate = str(configured or executable or "codex").strip()
    if not candidate or "\x00" in candidate:
        raise ConfigurationError("Codex executable is invalid")
    expanded = Path(candidate).expanduser()
    resolved: str | None
    if (
        expanded.is_absolute()
        or os.path.sep in candidate
        or (os.path.altsep is not None and os.path.altsep in candidate)
    ):
        try:
            path = expanded.resolve(strict=True)
            if not path.is_file() or not os.access(path, os.X_OK):
                raise ConfigurationError("Codex executable is unavailable")
            resolved = str(path)
        except FileNotFoundError:
            resolved = None
        except OSError as exc:
            raise ConfigurationError("Codex executable is unavailable") from exc
    else:
        resolved = _resolve_codex_command(candidate)
    if resolved is None:
        raise CodexExecutableUnavailable("Codex executable is unavailable")
    return (resolved, "app-server", "--strict-config", "--listen", "stdio://")


__all__ = ["CodexExecutableUnavailable", "resolve_codex_app_server_command"]
