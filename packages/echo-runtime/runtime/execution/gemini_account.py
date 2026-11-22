"""Open the official Google Gemini CLI login without handling its account credentials."""

from __future__ import annotations

import os
import shutil
import subprocess

from runtime.execution.gemini_backend import (
    child_environment,
    command,
    executable,
    inspect_readiness,
)
from runtime.execution.gemini_events import GeminiError
from runtime.platform.process.paths import app_paths


def login_launch_supported() -> bool:
    return os.name == "nt"


def _quote(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def launch_login() -> dict[str, object]:
    ready = inspect_readiness()
    if not ready["available"]:
        raise GeminiError(ready["reason"])
    binary = executable()
    if not binary or not login_launch_supported() or not (shell := shutil.which("powershell.exe")):
        raise GeminiError("请在本机终端运行 Google Gemini CLI（gemini），按提示完成 Google 登录或配置 API Key。")
    root = app_paths().data_dir / "execution" / "gemini-login"
    root.mkdir(parents=True, exist_ok=True)
    cli = "& " + " ".join(_quote(arg) for arg in command(binary))
    interactive = "$Host.UI.RawUI.WindowTitle='Google Gemini CLI'; " + cli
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
        raise GeminiError("无法打开 Gemini CLI 登录窗口，请在本机终端运行 gemini 完成登录。") from None
    return {"launched": True, "flow": "official_cli"}
