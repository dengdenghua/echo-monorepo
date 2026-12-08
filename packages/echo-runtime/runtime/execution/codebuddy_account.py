"""CodeBuddy official account control via ACP and terminal fallback."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import shutil
import subprocess
import tempfile
import time
import uuid
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from runtime.execution.acp_client import AcpClient, AcpError, AcpRpcError
from runtime.execution.codebuddy_backend import (
    child_environment,
    command,
    executable,
    inspect_readiness,
)
from runtime.execution.codebuddy_events import CodeBuddyError, auth_failure_seq
from runtime.platform.process.paths import app_paths

_LOG = logging.getLogger(__name__)

DEFAULT_AUTH_METHOD_ID = "internal"
ALLOWED_AUTH_METHODS: tuple[dict[str, str], ...] = (
    {"id": "internal", "name": "Login with WeChat"},
    {"id": "external", "name": "Login with Google/Github"},
    {"id": "iOA", "name": "Login with iOA"},
    {"id": "selfhosted", "name": "Login with Enterprise Domain"},
)
ALLOWED_AUTH_METHOD_IDS: frozenset[str] = frozenset(
    item["id"] for item in ALLOWED_AUTH_METHODS
)


class CodeBuddyAccountConflict(CodeBuddyError):
    """An account login attempt conflicts with an active login session."""


def terminal_login_launch_supported() -> bool:
    return os.name == "nt"


def login_launch_supported() -> bool:
    return True


def _quote(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _clean_optional_str(value: Any) -> str | None:
    if isinstance(value, str):
        stripped = value.strip()
        return stripped if stripped else None
    return None


def _sanitize_auth_url(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    url = value.strip()
    if not url or len(url) > 2048:
        return None
    if not (url.startswith("https://") or url.startswith("http://")):
        return None
    if any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in url):
        return None
    return url


def _sanitize_user_info(raw: Any) -> dict[str, str | None] | None:
    if not isinstance(raw, Mapping):
        return None
    user_id = _clean_optional_str(raw.get("userId"))
    user_name = _clean_optional_str(raw.get("userName"))
    user_nickname = _clean_optional_str(raw.get("userNickname"))
    if not any((user_id, user_name, user_nickname)):
        return None
    return {
        "user_id": user_id,
        "user_name": user_name,
        "user_nickname": user_nickname,
        "enterprise_id": _clean_optional_str(raw.get("enterpriseId")),
        "enterprise_name": _clean_optional_str(raw.get("enterpriseName")),
        "enterprise": _clean_optional_str(raw.get("enterprise")),
        "auth_type": _clean_optional_str(raw.get("authType")),
    }


def _extract_auth_methods(init_result: Any) -> list[dict[str, str]]:
    if not isinstance(init_result, Mapping):
        return [dict(item) for item in ALLOWED_AUTH_METHODS]
    raw_methods = init_result.get("authMethods")
    if not isinstance(raw_methods, list):
        return [dict(item) for item in ALLOWED_AUTH_METHODS]
    extracted: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in raw_methods:
        if not isinstance(item, Mapping):
            continue
        method_id = _clean_optional_str(item.get("id"))
        if not method_id or method_id not in ALLOWED_AUTH_METHOD_IDS or method_id in seen:
            continue
        name = _clean_optional_str(item.get("name")) or method_id
        extracted.append({"id": method_id, "name": name})
        seen.add(method_id)
    return extracted or [dict(item) for item in ALLOWED_AUTH_METHODS]


def _settings_signature() -> tuple[tuple[str, int | None, int | None], ...]:
    home = Path.home() / ".codebuddy"
    paths = (home / "settings.json", home)
    signature: list[tuple[str, int | None, int | None]] = []
    for path in paths:
        try:
            info = path.stat()
            signature.append((str(path), info.st_mtime_ns, info.st_size))
        except OSError:
            signature.append((str(path), None, None))
    return tuple(signature)


class CodeBuddyAccountService:
    """Manages CodeBuddy account status and OAuth login via official ACP."""

    def __init__(
        self,
        *,
        client_factory: Callable[..., Any] | None = None,
        cache_ttl_s: float = 30.0,
        probe_timeout_s: float = 12.0,
        login_timeout_s: float = 300.0,
    ) -> None:
        self._client_factory = client_factory
        self._cache_ttl_s = cache_ttl_s
        self._probe_timeout_s = probe_timeout_s
        self._login_timeout_s = login_timeout_s
        self._lock = asyncio.Lock()
        self._closed = False
        self._cached_authenticated: bool | None = None
        self._cached_account: dict[str, str | None] | None = None
        self._cached_auth_methods: list[dict[str, str]] = [
            dict(item) for item in ALLOWED_AUTH_METHODS
        ]
        self._cached_at: float = 0.0
        self._cached_failure_seq: int = 0
        self._cached_signature: tuple[tuple[str, int | None, int | None], ...] | None = None
        self._active_login_id: str | None = None
        self._active_login_method: str | None = None
        self._active_login_client: Any | None = None
        self._active_login_task: asyncio.Task[None] | None = None
        self._active_login_auth_url: str | None = None
        self._login_error: str | None = None

    def _build_client(self, cwd: Path, *, request_timeout: float) -> Any:
        binary = executable()
        if not binary:
            raise CodeBuddyError("请先安装 CodeBuddy CLI，并在终端运行 codebuddy 完成登录。")
        argv = command(binary) + ["--acp"]
        env = child_environment()
        if self._client_factory is not None:
            return self._client_factory(
                argv=argv,
                cwd=cwd,
                env=env,
                request_timeout=request_timeout,
            )
        return AcpClient(
            argv=argv,
            cwd=cwd,
            env=env,
            request_timeout=request_timeout,
        )

    def _invalidate_cache(self) -> None:
        self._cached_authenticated = None
        self._cached_account = None
        self._cached_at = 0.0
        self._cached_failure_seq = auth_failure_seq()
        self._cached_signature = None

    def _auth_failed_since_cache(self) -> bool:
        return auth_failure_seq() > self._cached_failure_seq

    def snapshot(self) -> dict[str, Any]:
        authenticated = self._cached_authenticated
        account = self._cached_account
        if authenticated and self._auth_failed_since_cache():
            # A real call was rejected after the probe: don't keep saying "signed in".
            authenticated, account = False, None
        return {
            "login_flow": "acp",
            "authenticated": authenticated,
            "account": dict(account) if account else None,
            "auth_methods": [dict(item) for item in self._cached_auth_methods],
            "login_pending": self._active_login_id is not None,
            "login_id": self._active_login_id,
            "login_method": self._active_login_method,
            "auth_url": self._active_login_auth_url,
            "login_error": self._login_error,
        }

    async def read_account(self, *, force_refresh: bool = False) -> dict[str, Any]:
        ready = inspect_readiness()
        if not ready["available"]:
            self._invalidate_cache()
            return self.snapshot()

        async with self._lock:
            if self._active_login_id is not None:
                return self.snapshot()
            sig = _settings_signature()
            if (
                not force_refresh
                and self._cached_authenticated is not None
                and (time.monotonic() - self._cached_at) < self._cache_ttl_s
                and sig == self._cached_signature
                and not self._auth_failed_since_cache()
            ):
                return self.snapshot()

            with tempfile.TemporaryDirectory(
                prefix="echo-codebuddy-acct-",
                ignore_cleanup_errors=True,
            ) as temp:
                client = None
                try:
                    client = self._build_client(
                        Path(temp),
                        request_timeout=self._probe_timeout_s,
                    )
                    await client.start()
                    init_res = await asyncio.wait_for(
                        client.initialize(client_name="echo-ai", client_version="1.0.0"),
                        timeout=self._probe_timeout_s,
                    )
                    info_res = await client.request(
                        "_codebuddy.ai/getUserInfo",
                        {},
                        timeout=self._probe_timeout_s,
                    )
                    self._cached_auth_methods = _extract_auth_methods(init_res)
                    raw_info = info_res.get("userInfo") if isinstance(info_res, Mapping) else None
                    account = _sanitize_user_info(raw_info)
                    self._cached_account = account
                    self._cached_authenticated = account is not None
                    self._cached_at = time.monotonic()
                    self._cached_failure_seq = auth_failure_seq()
                    self._cached_signature = sig
                except (OSError, AcpError, CodeBuddyError, TimeoutError) as exc:
                    _LOG.warning("CodeBuddy ACP account probe failed: %s", type(exc).__name__)
                finally:
                    if client is not None:
                        with contextlib.suppress(Exception):
                            await client.aclose()

            return self.snapshot()

    async def start_login(self, *, method_id: str = DEFAULT_AUTH_METHOD_ID) -> dict[str, Any]:
        ready = inspect_readiness()
        if not ready["available"]:
            raise CodeBuddyError(str(ready["reason"] or "CodeBuddy CLI 不可用。"))
        if method_id not in ALLOWED_AUTH_METHOD_IDS:
            raise CodeBuddyError("不支持的 CodeBuddy 登录方式。")

        async with self._lock:
            if self._closed:
                raise CodeBuddyError("CodeBuddy 账号控制服务已关闭。")
            if self._active_login_id is not None:
                raise CodeBuddyAccountConflict(
                    "已有正在进行的 CodeBuddy 浏览器授权，请先完成或取消。"
                )

            root = app_paths().data_dir / "execution" / "codebuddy-login"
            root.mkdir(parents=True, exist_ok=True)

            client = None
            try:
                client = self._build_client(root, request_timeout=self._login_timeout_s)
                await client.start()
                init_res = await asyncio.wait_for(
                    client.initialize(client_name="echo-ai", client_version="1.0.0"),
                    timeout=self._probe_timeout_s,
                )
            except (OSError, AcpError, CodeBuddyError, TimeoutError):
                if client is not None:
                    with contextlib.suppress(Exception):
                        await client.aclose()
                raise CodeBuddyError(
                    "无法启动 CodeBuddy ACP 登录进程，请检查本机 CLI 安装或改用终端 /login。"
                ) from None

            self._cached_auth_methods = _extract_auth_methods(init_res)
            login_id = uuid.uuid4().hex
            auth_url_event = asyncio.Event()

            def _on_notification(method: str, params: dict[str, Any]) -> None:
                if method != "_codebuddy.ai/authUrl":
                    return
                url = _sanitize_auth_url(params.get("authUrl"))
                if url and self._active_login_id == login_id:
                    self._active_login_auth_url = url
                    auth_url_event.set()

            set_handlers = getattr(client, "set_handlers", None)
            if callable(set_handlers):
                set_handlers(on_notification=_on_notification)
            else:
                client.on_notification = _on_notification

            self._active_login_id = login_id
            self._active_login_method = method_id
            self._active_login_client = client
            self._active_login_auth_url = None
            self._login_error = None
            task = asyncio.create_task(
                self._run_authenticate(login_id, method_id, client),
                name=f"codebuddy-acp-login-{login_id[:8]}",
            )
            self._active_login_task = task

        url_waiter = asyncio.create_task(auth_url_event.wait())
        try:
            await asyncio.wait(
                {url_waiter, task},
                timeout=min(8.0, self._probe_timeout_s),
                return_when=asyncio.FIRST_COMPLETED,
            )
        finally:
            if not url_waiter.done():
                url_waiter.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await url_waiter

        async with self._lock:
            still_pending = self._active_login_id == login_id
            auth_url = self._active_login_auth_url if still_pending else None
            return {
                "launched": True,
                "flow": "acp",
                "login_id": login_id,
                "method_id": method_id,
                "login_pending": still_pending,
                "auth_url": auth_url,
            }

    async def _run_authenticate(
        self,
        login_id: str,
        method_id: str,
        client: Any,
    ) -> None:
        account: dict[str, str | None] | None = None
        login_error: str | None = None
        succeeded = False
        cancelled = False

        try:
            result = await client.request(
                "authenticate",
                {"methodId": method_id},
                timeout=self._login_timeout_s,
            )
            meta = result.get("_meta") if isinstance(result, Mapping) else None
            raw_info = meta.get("codebuddy.ai/userinfo") if isinstance(meta, Mapping) else None
            account = _sanitize_user_info(raw_info)
            if account is None:
                with contextlib.suppress(OSError, AcpError, TimeoutError):
                    info_res = await client.request(
                        "_codebuddy.ai/getUserInfo",
                        {},
                        timeout=self._probe_timeout_s,
                    )
                    if isinstance(info_res, Mapping):
                        account = _sanitize_user_info(info_res.get("userInfo"))
            succeeded = True
        except asyncio.CancelledError:
            cancelled = True
        except TimeoutError:
            login_error = "CodeBuddy 浏览器授权超时，请重新发起授权。"
        except (AcpRpcError, AcpError, OSError, Exception) as exc:
            _LOG.warning("CodeBuddy ACP authenticate failed: %s", type(exc).__name__)
            login_error = "CodeBuddy 浏览器授权未完成，请重试或改用终端 /login。"
        finally:
            with contextlib.suppress(Exception):
                await client.aclose()

        async with self._lock:
            if self._active_login_id != login_id:
                return
            self._active_login_id = None
            self._active_login_method = None
            self._active_login_client = None
            self._active_login_task = None
            self._active_login_auth_url = None
            if cancelled:
                self._invalidate_cache()
                self._login_error = None
            elif succeeded:
                self._cached_account = account
                self._cached_authenticated = True if account is not None else None
                self._cached_at = time.monotonic()
                self._cached_failure_seq = auth_failure_seq()
                self._cached_signature = _settings_signature()
                self._login_error = None
            else:
                self._invalidate_cache()
                self._login_error = login_error

    async def cancel_login(self, login_id: str) -> dict[str, Any]:
        async with self._lock:
            if self._active_login_id != login_id:
                return {
                    "cancelled": False,
                    "login_id": login_id,
                    "reason": "stale_or_unknown_login",
                }
            task = self._active_login_task
            client = self._active_login_client
            self._active_login_id = None
            self._active_login_method = None
            self._active_login_client = None
            self._active_login_task = None
            self._active_login_auth_url = None
            self._invalidate_cache()
            self._login_error = None

        if task is not None and not task.done():
            task.cancel()
        if client is not None:
            with contextlib.suppress(Exception):
                await client.aclose()
        if task is not None:
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task
        return {"cancelled": True, "login_id": login_id, "reason": None}

    async def close_all(self) -> None:
        async with self._lock:
            self._closed = True
            task = self._active_login_task
            client = self._active_login_client
            self._active_login_id = None
            self._active_login_method = None
            self._active_login_client = None
            self._active_login_task = None
            self._active_login_auth_url = None

        if task is not None and not task.done():
            task.cancel()
        if client is not None:
            with contextlib.suppress(Exception):
                await client.aclose()
        if task is not None:
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task


def launch_login() -> dict[str, object]:
    ready = inspect_readiness()
    if not ready["available"]:
        raise CodeBuddyError(ready["reason"])
    if not terminal_login_launch_supported() or not (shell := shutil.which("powershell.exe")):
        raise CodeBuddyError("请在本机终端运行官方 CodeBuddy CLI，输入 /login 并选择中国站登录。")
    root = app_paths().data_dir / "execution" / "codebuddy-login"
    root.mkdir(parents=True, exist_ok=True)
    # A fresh local-only working directory prevents user/project settings from
    # routing the login helper through a third-party API, hook or plugin.
    cli = "& " + " ".join(_quote(arg) for arg in command(executable()))
    hint = "Echo AI: 已将 /login 复制到剪贴板，在下方粘贴回车并选择中国站完成登录。"
    interactive = (
        "$Host.UI.RawUI.WindowTitle='CodeBuddy official account'; "
        + "Write-Host "
        + _quote(hint)
        + " -ForegroundColor Cyan; "
        + cli
        + " --setting-sources local"
    )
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
        raise CodeBuddyError("无法打开 CodeBuddy 登录窗口，请在本机终端完成 /login。") from None
    return {"launched": True, "flow": "official_cli"}
