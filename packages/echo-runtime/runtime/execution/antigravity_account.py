"""Open the official Google Antigravity CLI login without handling its account credentials."""

from __future__ import annotations

import os
import subprocess

from runtime.execution.antigravity_backend import (
    child_environment,
    clear_login_status_cache,
    executable,
    inspect_readiness,
)
from runtime.execution.antigravity_events import AntigravityError
from runtime.platform.process.paths import app_paths


def login_launch_supported() -> bool:
    return True


def launch_login() -> dict[str, object]:
    ready = inspect_readiness()
    if not ready["available"]:
        raise AntigravityError(ready["reason"])
    binary = executable()
    if not binary:
        raise AntigravityError("请先安装 Antigravity CLI（agy），再发起 Google 账号登录。")
    clear_login_status_cache()
    root = app_paths().data_dir / "execution" / "antigravity-login"
    root.mkdir(parents=True, exist_ok=True)
    kwargs: dict[str, object] = (
        {"creationflags": subprocess.CREATE_NO_WINDOW}
        if os.name == "nt"
        else {"start_new_session": True}
    )
    try:
        subprocess.Popen(
            [binary, "login"],
            env=child_environment(),
            cwd=root,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            **kwargs,
        )
    except OSError:
        raise AntigravityError(
            "无法拉起 Google 账号登录，请检查本机 Antigravity CLI 或运行 agy login。"
        ) from None
    return {"launched": True, "flow": "official_browser_oauth"}
