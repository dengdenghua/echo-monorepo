"""Account authentication detection, credential persistence, and official CLI login for managed ACP engines."""

from __future__ import annotations

import contextlib
import json
import os
import re
import shutil
import subprocess
import threading
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from runtime.execution.dsh_account import _quote, login_launch_supported, mask_key
from runtime.platform.process.paths import app_paths

AuthMethod = Literal["oauth", "api_key", "env", "none"]
AuthFileRule = Literal["nonempty", "json_nonempty", "json_oauthAccount"]

_ENGINE_ID_RE = re.compile(r"^[a-z0-9-]+$")
_LOGIN_INSTRUCTIONS: dict[str, str] = {
    "claude-code": "正在打开 Claude Code 官方登录窗口，完成浏览器授权后关闭窗口并点刷新状态。",
    "kimi-code": "正在打开 Kimi Code 登录窗口，完成账号授权后点刷新状态。",
    "pi": "已打开 Pi CLI，请在终端输入 /login 选择官方账号提供商完成登录，完成后点刷新状态。",
    "zcode": "已打开 ZCode CLI，请按终端提示完成登录，完成后点刷新状态。",
    "hermes": "正在打开 Hermes 登录窗口，请按提示完成 OAuth 授权，完成后点刷新状态。",
}


@dataclass(frozen=True, slots=True)
class ManagedAcpAuthPolicy:
    engine_id: str
    oauth_supported: bool
    api_key_env: str
    extra_envs: tuple[str, ...]
    api_key_placeholder: str
    auth_files: tuple[tuple[str, AuthFileRule], ...]
    hint_zh: str


MANAGED_ACP_AUTH_POLICIES: dict[str, ManagedAcpAuthPolicy] = {
    "claude-code": ManagedAcpAuthPolicy(
        engine_id="claude-code",
        oauth_supported=True,
        api_key_env="ANTHROPIC_API_KEY",
        extra_envs=(),
        api_key_placeholder="sk-ant-...",
        auth_files=(
            ("~/.claude.json", "json_oauthAccount"),
            ("~/.claude/.credentials.json", "json_nonempty"),
        ),
        hint_zh="支持 Claude Pro/Max 官方账号直登，或配置 ANTHROPIC_API_KEY。",
    ),
    "qwen-code": ManagedAcpAuthPolicy(
        engine_id="qwen-code",
        oauth_supported=False,
        api_key_env="DASHSCOPE_API_KEY",
        extra_envs=(),
        api_key_placeholder="sk-...",
        auth_files=(("~/.qwen/settings.json", "json_nonempty"),),
        hint_zh="免费 OAuth 通道已下线，请配置 DASHSCOPE_API_KEY（阿里云百炼密钥）。",
    ),
    "kimi-code": ManagedAcpAuthPolicy(
        engine_id="kimi-code",
        oauth_supported=True,
        api_key_env="MOONSHOT_API_KEY",
        extra_envs=("KIMI_API_KEY",),
        api_key_placeholder="sk-...",
        auth_files=(("~/.kimi/config.toml", "nonempty"),),
        hint_zh="支持 Kimi 官方账号登录走会员额度，或配置 MOONSHOT_API_KEY。",
    ),
    "pi": ManagedAcpAuthPolicy(
        engine_id="pi",
        oauth_supported=True,
        api_key_env="ANTHROPIC_API_KEY",
        extra_envs=(),
        api_key_placeholder="sk-ant-...",
        auth_files=(
            ("~/.pi/agent/auth.json", "json_nonempty"),
            ("~/.pi/agent/models.json", "json_nonempty"),
        ),
        hint_zh="支持终端 /login 绑定多平台官方账号，或配置 ANTHROPIC_API_KEY。",
    ),
    "zcode": ManagedAcpAuthPolicy(
        engine_id="zcode",
        oauth_supported=True,
        api_key_env="ANTHROPIC_API_KEY",
        extra_envs=(),
        api_key_placeholder="sk-ant-...",
        auth_files=(
            ("~/.zcode/auth.json", "json_nonempty"),
            ("~/.zcode/config.yaml", "nonempty"),
        ),
        hint_zh="支持 ZCode 登录或配置密钥，也可复用本机已登录的 Claude / Codex CLI。",
    ),
    "hermes": ManagedAcpAuthPolicy(
        engine_id="hermes",
        oauth_supported=True,
        api_key_env="OPENROUTER_API_KEY",
        extra_envs=(),
        api_key_placeholder="sk-or-...",
        auth_files=(
            ("~/.hermes/auth.json", "json_nonempty"),
            ("~/.hermes/.env", "nonempty"),
            ("~/.hermes/config.yaml", "nonempty"),
        ),
        hint_zh="支持 hermes login OAuth 登录，或配置 OPENROUTER_API_KEY。",
    ),
}


def get_auth_policy(engine_id: str) -> ManagedAcpAuthPolicy:
    policy = MANAGED_ACP_AUTH_POLICIES.get(engine_id)
    if policy is None:
        raise KeyError(f"Unsupported managed ACP engine: {engine_id}")
    return policy


def _credentials_path() -> Path:
    return app_paths().data_dir / "engines" / ".managed-acp-credentials.json"


def _load_credentials() -> dict[str, dict[str, str]]:
    path = _credentials_path()
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(raw, dict):
        return {}
    result: dict[str, dict[str, str]] = {}
    for key, value in raw.items():
        if isinstance(key, str) and isinstance(value, dict):
            result[key] = {
                str(k): str(v)
                for k, v in value.items()
                if isinstance(k, str) and isinstance(v, str)
            }
    return result


_CREDENTIAL_LOCK = threading.Lock()


def _scrubbed_login_env() -> dict[str, str]:
    env = dict(os.environ)
    for key in ("ECHO_JWT_SECRET", "COCOLOOP_JWT_SECRET", "ECHO_ADMIN_TOKEN"):
        env.pop(key, None)
    return env


def _write_credentials(payload: dict[str, dict[str, str]]) -> None:
    path = _credentials_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.tmp.{os.getpid()}.{uuid.uuid4().hex}")
    try:
        tmp.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
        with contextlib.suppress(OSError):
            os.chmod(tmp, 0o600)
        os.replace(tmp, path)
        with contextlib.suppress(OSError):
            os.chmod(path, 0o600)
    finally:
        with contextlib.suppress(OSError):
            if tmp.exists():
                tmp.unlink()


def save_api_key(engine_id: str, api_key: str) -> str:
    """Persist an API key for *engine_id* in Echo's private credential file."""
    policy = get_auth_policy(engine_id)
    cleaned = api_key.strip()
    if not cleaned:
        raise ValueError("API key must not be empty")
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in cleaned):
        raise ValueError("API key contains invalid control characters")
    with _CREDENTIAL_LOCK:
        data = _load_credentials()
        data[policy.engine_id] = {
            "env_var": policy.api_key_env,
            "api_key": cleaned,
        }
        _write_credentials(data)
    return mask_key(cleaned)


def clear_api_key(engine_id: str) -> None:
    """Remove any Echo-saved API key for *engine_id*."""
    policy = get_auth_policy(engine_id)
    with _CREDENTIAL_LOCK:
        data = _load_credentials()
        if policy.engine_id not in data:
            return
        del data[policy.engine_id]
        if data:
            _write_credentials(data)
        else:
            with contextlib.suppress(OSError):
                _credentials_path().unlink()


def _saved_key_for(engine_id: str) -> str | None:
    entry = _load_credentials().get(engine_id)
    if not entry:
        return None
    val = entry.get("api_key", "").strip()
    return val or None


def resolve_runtime_env(engine_id: str) -> dict[str, str]:
    """Return credential env vars for spawning the managed ACP subprocess."""
    policy = MANAGED_ACP_AUTH_POLICIES.get(engine_id)
    if policy is None:
        return {}
    saved = _saved_key_for(engine_id)
    if not saved:
        return {}
    env = {policy.api_key_env: saved}
    for extra in policy.extra_envs:
        env[extra] = saved
    return env


def _expand_user_path(raw_path: str) -> Path:
    if raw_path.startswith("~/"):
        return Path.home() / raw_path[2:]
    return Path(raw_path).expanduser()


def _file_matches_rule(path: Path, rule: AuthFileRule) -> bool:
    try:
        if not path.is_file():
            return False
        text = path.read_text(encoding="utf-8", errors="replace").strip()
    except OSError:
        return False
    if not text:
        return False
    if rule == "nonempty":
        return True
    try:
        parsed = json.loads(text)
    except ValueError:
        return False
    if not isinstance(parsed, dict):
        return False
    if rule == "json_nonempty":
        return bool(parsed)
    # Claude Code writes {"oauthAccount": {...}} after successful `claude login`.
    oauth = parsed.get("oauthAccount")
    if isinstance(oauth, dict) and bool(oauth):
        return True
    primary = parsed.get("primaryApiKey")
    return isinstance(primary, str) and bool(primary.strip())


def _detect_oauth_file(policy: ManagedAcpAuthPolicy) -> str | None:
    for raw_path, rule in policy.auth_files:
        path = _expand_user_path(raw_path)
        if _file_matches_rule(path, rule):
            return raw_path
    return None


def _detect_process_env(policy: ManagedAcpAuthPolicy) -> str | None:
    for var_name in (policy.api_key_env, *policy.extra_envs):
        val = os.environ.get(var_name, "").strip()
        if val:
            return val
    return None


def detect_auth_state(engine_id: str) -> dict[str, object]:
    """Inspect current authentication state for one managed ACP engine."""
    policy = get_auth_policy(engine_id)
    saved = _saved_key_for(engine_id)
    oauth_source = _detect_oauth_file(policy)
    env_key = _detect_process_env(policy)

    if oauth_source is not None:
        authenticated = True
        method: AuthMethod = "oauth"
        detail = oauth_source
    elif saved is not None:
        authenticated = True
        method = "api_key"
        detail = mask_key(saved)
    elif env_key is not None:
        authenticated = True
        method = "env"
        detail = f"{policy.api_key_env}={mask_key(env_key)}"
    else:
        authenticated = False
        method = "none"
        detail = None

    return {
        "engine_id": policy.engine_id,
        "authenticated": authenticated,
        "method": method,
        "detail": detail,
        "oauth_supported": policy.oauth_supported,
        "api_key_env": policy.api_key_env,
        "api_key_configured": saved is not None,
        "api_key_masked": mask_key(saved) if saved else None,
        "api_key_placeholder": policy.api_key_placeholder,
        "hint_zh": policy.hint_zh,
        "login_supported": policy.oauth_supported and login_launch_supported(),
    }


def detect_all_auth_states() -> dict[str, dict[str, object]]:
    """Return authentication states keyed by managed ACP engine id."""
    return {engine_id: detect_auth_state(engine_id) for engine_id in MANAGED_ACP_AUTH_POLICIES}


def _ps_call(parts: list[str]) -> str:
    return "& " + " ".join(_quote(part) for part in parts)


def _build_login_powershell_command(engine_id: str) -> str:
    if not _ENGINE_ID_RE.match(engine_id):
        raise ValueError(f"Invalid engine id: {engine_id}")

    from .acp_catalog import resolve_managed_acp_executable
    from .node_runtime import node_executable

    exe = resolve_managed_acp_executable(engine_id)
    node = node_executable() or "node"

    if engine_id == "claude-code":
        claude_bin = (
            shutil.which("claude.cmd") or shutil.which("claude.exe") or shutil.which("claude")
        )
        if claude_bin:
            return _ps_call([claude_bin, "login"])
        npm_bin = shutil.which("npm.cmd") or shutil.which("npm")
        if npm_bin:
            return _ps_call([npm_bin, "exec", "--yes", "--", "@anthropic-ai/claude-code", "login"])
        raise RuntimeError(
            "未检测到 claude CLI 或 npm，请先安装 Claude Code CLI 或直接在上方配置 ANTHROPIC_API_KEY。"
        )

    if engine_id == "kimi-code":
        if exe:
            args = (
                [node, exe, "login"]
                if exe.lower().endswith((".js", ".mjs", ".cjs"))
                else [exe, "login"]
            )
            return _ps_call(args)
        raise RuntimeError("请先点击 安装 Kimi Code，再发起官方账号登录。")

    if engine_id == "pi":
        if exe:
            banner = "Write-Host '[Echo] 请在 Pi 终端输入 /login 完成官方账号授权。'"
            args = [node, exe] if exe.lower().endswith((".js", ".mjs", ".cjs")) else [exe]
            return f"{banner}; {_ps_call(args)}"
        raise RuntimeError("请先安装 Pi，再通过 /login 登录官方账号。")

    if engine_id == "zcode":
        if exe:
            args = [node, exe] if exe.lower().endswith((".js", ".mjs", ".cjs")) else [exe]
            return _ps_call(args)
        raise RuntimeError("请先安装 ZCode，再打开 CLI 完成登录。")

    if engine_id == "hermes":
        hermes_exe = (
            exe
            or shutil.which("hermes.exe")
            or shutil.which("hermes.cmd")
            or shutil.which("hermes")
        )
        if hermes_exe:
            return _ps_call([hermes_exe, "login"])
        uv_bin = shutil.which("uv.exe") or shutil.which("uv")
        if uv_bin:
            return _ps_call([uv_bin, "tool", "run", "hermes-agent", "login"])
        raise RuntimeError("请先安装 Hermes 或 uv，再发起 OAuth 登录。")

    raise RuntimeError(f"Engine {engine_id} does not support interactive login")


def launch_login(engine_id: str) -> dict[str, object]:
    """Launch an interactive PowerShell terminal window for official CLI login."""
    policy = get_auth_policy(engine_id)
    if not policy.oauth_supported:
        raise ValueError(f"{engine_id} does not support OAuth login")
    if not login_launch_supported():
        raise RuntimeError(
            "Interactive terminal login launch is supported on Windows desktop only."
        )

    command = _build_login_powershell_command(engine_id)
    launcher = f"Start-Process powershell.exe -ArgumentList '-NoProfile','-NoExit','-Command',{_quote(command)}"
    subprocess.Popen(
        ["powershell.exe", "-NoProfile", "-Command", launcher],
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        env=_scrubbed_login_env(),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return {
        "launched": True,
        "engine_id": engine_id,
        "instruction": _LOGIN_INSTRUCTIONS.get(
            engine_id,
            "已打开登录终端窗口，完成授权后请点击刷新状态。",
        ),
    }
