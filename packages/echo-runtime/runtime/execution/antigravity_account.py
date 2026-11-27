"""Open the official Google Antigravity CLI login without handling its account credentials."""

from __future__ import annotations

import os
import shutil
import subprocess

from runtime.execution.antigravity_backend import (
    child_environment,
    executable,
    inspect_readiness,
)
from runtime.execution.antigravity_events import AntigravityError
from runtime.platform.process.paths import app_paths


def login_launch_supported() -> bool:
    return os.name == "nt"


def _quote(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def launch_login() -> dict[str, object]:
    ready = inspect_readiness()
    if not ready["available"]:
        raise AntigravityError(ready["reason"])
    binary = executable()
    if not binary or not login_launch_supported() or not (shell := shutil.which("powershell.exe")):
        raise AntigravityError("请在本机终端运行 Antigravity CLI（agy），按提示完成 Google 登录。")
    root = app_paths().data_dir / "execution" / "antigravity-login"
    root.mkdir(parents=True, exist_ok=True)
    interactive = "$Host.UI.RawUI.WindowTitle='Antigravity CLI'; & " + _quote(binary)
    launcher = (
        "$ErrorActionPreference='Stop'; Start-Process -FilePath "
        + _quote(shell)
        + " -WindowStyle Normal -WorkingDirectory "
        + _quote(str(root))
        + " -ArgumentList @('-NoProfile','-NoExit','-Command',"
        + _quote(interactive)
        + ")"
    )
    try:
        subprocess.run(
            [shell, "-NoProfile", "-NonInteractive", "-Command", launcher],
            env=child_environment(),
            cwd=root,
            check=True,
            timeout=10,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            **({"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}),
        )
    except (OSError, subprocess.SubprocessError):
        raise AntigravityError(
            "无法打开 Antigravity CLI 登录窗口，请在本机终端运行 agy 完成登录。"
        ) from None
    return {"launched": True, "flow": "official_cli"}
