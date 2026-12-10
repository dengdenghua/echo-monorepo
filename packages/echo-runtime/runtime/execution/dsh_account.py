"""Local DeepSeek Harness (DSH) credentials, login launch, and DeepSeek API balance."""

from __future__ import annotations

import contextlib
import json
import os
import re
import shutil
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import httpx

from runtime.execution.dsh_events import DshError
from runtime.platform.process.paths import app_paths

DEEPSEEK_BALANCE_URL = "https://api.deepseek.com/user/balance"
_QUOTA_TTL_SECONDS = 60.0
_QUOTA_LOCK = threading.Lock()
_QUOTA_CACHE: dict[str, Any] | None = None
_QUOTA_CACHE_EXPIRES = 0.0
_QUOTA_CACHE_KEY_FP = ""


def _credentials_path() -> Path:
    return app_paths().data_dir / "engines" / ".dsh-credentials.json"


def _dsh_home_dir() -> Path:
    configured = os.environ.get("DSH_HOME", "").strip()
    if configured:
        return Path(configured).expanduser()
    return Path.home() / ".dsh"


def mask_key(key: str) -> str:
    clean = key.strip()
    if len(clean) <= 10:
        return "•" * max(4, len(clean))
    if "-" in clean[:8]:
        prefix = clean.split("-", 1)[0] + "-"
        rest = clean[len(prefix) :]
        if len(rest) > 8:
            return f"{prefix}{rest[:4]}•••{rest[-4:]}"
    return f"{clean[:5]}•••{clean[-4:]}"


def _read_dsh_credentials_yaml_key() -> str | None:
    cred_file = _dsh_home_dir() / ".credentials.yaml"
    try:
        if not cred_file.is_file():
            return None
        content = cred_file.read_text(encoding="utf-8")
    except OSError:
        return None
    for raw_line in content.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or ":" not in line:
            continue
        k, v = line.split(":", 1)
        if k.strip() != "DEEPSEEK_API_KEY":
            continue
        val = v.strip().strip("'\"")
        if val:
            return val
    return None


def _is_deepseek_official_entry(entry: dict[str, Any]) -> bool:
    """Return True when a custom model entry targets DeepSeek's official API."""
    if entry.get("enabled") is False:
        return False
    base_url = str(entry.get("base_url") or "").strip()
    if base_url:
        parsed = urlparse(base_url)
        return (parsed.hostname or "").lower() == "api.deepseek.com"
    return str(entry.get("provider") or "").strip().lower() == "deepseek"


def _read_echo_custom_deepseek_key() -> str | None:
    """Reuse an enabled official DeepSeek key from Echo's custom model catalog."""
    try:
        from runtime.platform.models.custom_model_flags import read_custom_models
        from runtime.platform.models.model_provider_plugin import resolve_model_provider_api_key

        custom_models = read_custom_models()
    except (ImportError, OSError, TypeError, ValueError):
        return None
    if not isinstance(custom_models, dict):
        return None
    for entry in custom_models.values():
        if not isinstance(entry, dict) or not _is_deepseek_official_entry(entry):
            continue
        try:
            key = resolve_model_provider_api_key(entry).strip()
        except (ImportError, OSError, TypeError, ValueError):
            continue
        if key:
            return key
    return None


def resolve_api_key() -> tuple[str | None, str]:
    path = _credentials_path()
    try:
        if path.is_file():
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                stored = str(data.get("api_key") or "").strip()
                if stored:
                    return stored, "echo_store"
    except (
        OSError,
        ValueError,
    ):  # expected: fall back to env/YAML if credentials file is unreadable
        pass
    if env_key := os.environ.get("DEEPSEEK_API_KEY", "").strip():
        return env_key, "env"
    if yaml_key := _read_dsh_credentials_yaml_key():
        return yaml_key, "dsh_credentials"
    if custom_key := _read_echo_custom_deepseek_key():
        return custom_key, "echo_custom_model"
    return None, "none"


def save_api_key(api_key: str) -> dict[str, Any]:
    cleaned = api_key.strip()
    if not cleaned or len(cleaned) > 512 or any(ch.isspace() or ord(ch) < 32 for ch in cleaned):
        raise DshError("DeepSeek API Key 格式无效，请检查后重试。")
    path = _credentials_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.parent / f".dsh-credentials.{uuid.uuid4().hex[:8]}.tmp"
    payload = json.dumps({"api_key": cleaned, "updated_at": time.time()}, ensure_ascii=False)
    try:
        tmp.write_text(payload, encoding="utf-8")
        with contextlib.suppress(OSError):
            tmp.chmod(0o600)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)
    invalidate_quota_cache()
    return {
        "configured": True,
        "masked_key": mask_key(cleaned),
        "auth_source": "echo_store",
    }


def clear_api_key() -> dict[str, Any]:
    path = _credentials_path()
    with contextlib.suppress(OSError):
        path.unlink(missing_ok=True)
    invalidate_quota_cache()
    state = detect_auth_state()
    return {
        "configured": state["api_key_configured"],
        "masked_key": state["masked_key"],
        "auth_source": state["auth_source"],
    }


def _has_dsh_credentials_records() -> bool:
    cred_file = _dsh_home_dir() / ".credentials.yaml"
    try:
        if not cred_file.is_file():
            return False
        content = cred_file.read_text(encoding="utf-8")
    except OSError:
        return False
    in_records = False
    for raw_line in content.splitlines():
        if not raw_line.strip() or raw_line.lstrip().startswith("#"):
            continue
        indent = len(raw_line) - len(raw_line.lstrip())
        stripped = raw_line.strip()
        if indent == 0:
            if stripped == "records:" or stripped.startswith("records:"):
                val = stripped.split(":", 1)[1].strip()
                if val and val not in {"{}", "[]", "null", "~"}:
                    return True
                in_records = True
            else:
                in_records = False
        elif in_records and indent > 0 and ":" in stripped:
            return True
    return False


def _dsh_account_detected() -> bool:
    home = _dsh_home_dir()
    if not home.is_dir():
        return False
    if _has_dsh_credentials_records():
        return True
    return any((home / name).is_file() for name in ("account.json", "auth.json"))


def detect_auth_state() -> dict[str, Any]:
    key, source = resolve_api_key()
    account_detected = _dsh_account_detected()
    auth_source = source if key else ("account" if account_detected else "none")
    return {
        "auth_source": auth_source,
        "api_key_configured": bool(key),
        "masked_key": mask_key(key) if key else None,
        "dsh_account_detected": account_detected,
    }


def login_launch_supported() -> bool:
    return os.name == "nt"


def _quote(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def launch_login() -> dict[str, object]:
    from runtime.execution.dsh_backend import (
        child_environment,
        command,
        executable,
        inspect_readiness,
    )

    ready = inspect_readiness()
    if not ready["available"]:
        raise DshError(ready["reason"])
    binary = executable()
    if not binary or not login_launch_supported() or not (shell := shutil.which("powershell.exe")):
        raise DshError("请在本机终端运行 dsh web，按提示完成 DeepSeek 账号登录。")
    argv = command(binary)
    root = app_paths().data_dir / "execution" / "dsh-login"
    root.mkdir(parents=True, exist_ok=True)
    cmd_call = " ".join(_quote(part) for part in argv)
    interactive = f"$Host.UI.RawUI.WindowTitle='DeepSeek Harness (DSH)'; & {cmd_call} web"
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
        raise DshError(
            "无法打开 DeepSeek Harness 登录窗口，请在本机终端运行 dsh web 完成登录。"
        ) from None
    return {"launched": True, "flow": "official_cli"}


def invalidate_quota_cache() -> None:
    global _QUOTA_CACHE, _QUOTA_CACHE_EXPIRES, _QUOTA_CACHE_KEY_FP
    with _QUOTA_LOCK:
        _QUOTA_CACHE = None
        _QUOTA_CACHE_EXPIRES = 0.0
        _QUOTA_CACHE_KEY_FP = ""


def _parse_balance_payload(payload: Any, fetched_at: float) -> dict[str, Any]:
    if not isinstance(payload, dict):
        return {"available": False, "balances": [], "fetched_at": None}
    raw_infos = payload.get("balance_infos")
    balances: list[dict[str, str]] = []
    if isinstance(raw_infos, list):
        for item in raw_infos:
            if not isinstance(item, dict):
                continue
            currency = str(item.get("currency") or "").strip().upper()
            total = str(item.get("total_balance") or "").strip()
            granted = str(item.get("granted_balance") or "0").strip()
            topped_up = str(item.get("topped_up_balance") or "0").strip()
            if not currency or not re.fullmatch(r"\d+(?:\.\d+)?", total):
                continue
            balances.append(
                {
                    "currency": currency,
                    "total_balance": total,
                    "granted_balance": granted,
                    "topped_up_balance": topped_up,
                }
            )
    if not balances:
        return {"available": False, "balances": [], "fetched_at": None}
    return {
        "available": True,
        "is_available": payload.get("is_available") is not False,
        "balances": balances,
        "fetched_at": fetched_at,
    }


def fetch_quota(*, force: bool = False, scope: Any = None) -> dict[str, Any]:
    del scope
    global _QUOTA_CACHE, _QUOTA_CACHE_EXPIRES, _QUOTA_CACHE_KEY_FP
    key, _source = resolve_api_key()
    if not key:
        return {"available": False, "balances": [], "fetched_at": None}
    key_fp = f"{len(key)}:{key[:4]}:{key[-4:]}"
    now = time.monotonic()
    with _QUOTA_LOCK:
        if (
            not force
            and _QUOTA_CACHE is not None
            and key_fp == _QUOTA_CACHE_KEY_FP
            and now < _QUOTA_CACHE_EXPIRES
        ):
            return dict(_QUOTA_CACHE)
    try:
        with httpx.Client(timeout=5.0, follow_redirects=False) as client:
            resp = client.get(
                DEEPSEEK_BALANCE_URL,
                headers={"Authorization": f"Bearer {key}", "Accept": "application/json"},
            )
        if resp.status_code != 200 or len(resp.content) > 128 * 1024:
            return {"available": False, "balances": [], "fetched_at": None}
        parsed = _parse_balance_payload(resp.json(), time.time())
    except (httpx.HTTPError, ValueError):
        return {"available": False, "balances": [], "fetched_at": None}
    if parsed.get("available"):
        with _QUOTA_LOCK:
            _QUOTA_CACHE = dict(parsed)
            _QUOTA_CACHE_KEY_FP = key_fp
            _QUOTA_CACHE_EXPIRES = time.monotonic() + _QUOTA_TTL_SECONDS
    return parsed


__all__ = [
    "DEEPSEEK_BALANCE_URL",
    "clear_api_key",
    "detect_auth_state",
    "fetch_quota",
    "invalidate_quota_cache",
    "launch_login",
    "login_launch_supported",
    "mask_key",
    "resolve_api_key",
    "save_api_key",
]
