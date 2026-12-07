from __future__ import annotations

import logging
import os
from typing import Any

from pydantic import BaseModel, Field


def development_login_enabled(config: Any) -> bool:
    """Passwordless and fixed-account shortcuts are development-only."""
    if config is None or not getattr(config, "enabled", False):
        return False
    if os.getenv("ECHO_DEPLOYMENT_MODE", "local").strip().lower() != "local":
        return False
    if os.getenv("ECHO_ENV", "").strip().lower() == "development":
        return True
    return (
        os.getenv("ECHO_APPLIANCE_DEV_PASSWORDLESS", "").strip().lower()
        in {"1", "true", "yes"}
        and not getattr(config, "allow_any_username", True)
    )


DESKTOP_OWNER_TOKEN_ENV = "ECHO_DESKTOP_OWNER_TOKEN"
_DESKTOP_OWNER_TOKEN_MIN_LENGTH = 32
_desktop_owner_token: str | None = None


def configure_desktop_owner_token(token: str | None) -> None:
    """Install the per-launch owner token handed over by the desktop shell.

    The Electron main process generates it, passes it in the backend's
    environment and signs the owner in itself, so it never reaches a
    renderer. ``serve`` pops it from the environment before anything can
    inherit it and installs it only for a loopback-bound local deployment.
    """
    global _desktop_owner_token
    valid = isinstance(token, str) and len(token) >= _DESKTOP_OWNER_TOKEN_MIN_LENGTH
    _desktop_owner_token = token if valid else None


def take_desktop_owner_token() -> str | None:
    """Pop the shell's owner token so nothing ``serve`` starts can inherit it.

    ``serve`` calls this before the execution canary, tools, MCP servers or
    Codex can spawn, then decides with :func:`install_desktop_owner_token`.
    """
    return os.environ.pop(DESKTOP_OWNER_TOKEN_ENV, None)


def install_desktop_owner_token(token: str | None, local_loopback: bool) -> None:
    """Install ``token`` only for a desktop shell's local, loopback-bound serve."""
    allowed = os.environ.get("ECHO_DESKTOP") == "1" and local_loopback
    configure_desktop_owner_token(token if allowed else None)
    if token and not allowed:
        logging.getLogger(__name__).warning(
            "%s ignored: desktop owner login needs ECHO_DESKTOP=1, local deployment "
            "and a loopback bind",
            DESKTOP_OWNER_TOKEN_ENV,
        )


def desktop_owner_token() -> str | None:
    return _desktop_owner_token


def _has_strong_jwt_secret(config: Any) -> bool:
    secret = getattr(config, "jwt_secret", None)
    if not isinstance(secret, str) or not secret:
        return False
    try:
        LocalAuthConfig._validate_jwt_secret(secret)
    except ValueError:
        return False
    return True


def desktop_owner_login_enabled(config: Any) -> bool:
    """A passwordless desktop config signs in only with the shell's owner token.

    Any process on the machine can reach a loopback port, including other OS
    accounts, so the desktop never gets the development any-username shortcut.
    """
    return bool(
        config is not None
        and getattr(config, "enabled", False)
        and _desktop_owner_token
        and os.getenv("ECHO_DESKTOP", "").strip() == "1"
        and os.getenv("ECHO_DEPLOYMENT_MODE", "local").strip().lower() == "local"
        and not getattr(config, "users", {})
        and not getattr(config, "password_only_username", None)
        and _has_strong_jwt_secret(config)
    )


def owner_account_candidate(config: Any) -> bool:
    """A self-hosted passwordless config: one owner account, set up on first run.

    Outside development and the desktop shell, passwordless ``local_auth``
    no longer signs anyone in by name. Whoever holds the console setup code
    sets the owner's password once; the owner then signs in with it, from
    this machine or the local network only (see ``owner.py``).
    """
    return bool(
        config is not None
        and getattr(config, "enabled", False)
        and getattr(config, "allow_any_username", True)
        and not getattr(config, "users", {})
        and not getattr(config, "password_only_username", None)
        and os.getenv("ECHO_ENV", "").strip().lower() != "development"
        and os.getenv("ECHO_DESKTOP", "").strip() != "1"
        and os.getenv("ECHO_DEPLOYMENT_MODE", "local").strip().lower() == "local"
    )


def owner_account_enabled(config: Any) -> bool:
    return owner_account_candidate(config) and _has_strong_jwt_secret(config)


def network_bind_authenticated(config: Any, deployment_mode: str) -> bool:
    """Whether ``local_auth`` makes a non-loopback ``serve`` bind safe.

    Password accounts do, and so does the owner account (a setup code, then
    a password). Development's sign-in-by-name never does.
    """
    if config is None or not getattr(config, "enabled", False):
        return False
    if getattr(config, "password_required", False):
        return True
    return deployment_mode == "local" and owner_account_candidate(config)


def local_login_enabled(config: Any) -> bool:
    """Allow configured password accounts in deployments, never dev shortcuts."""
    if config is None or not getattr(config, "enabled", False):
        return False
    if development_login_enabled(config) or desktop_owner_login_enabled(config):
        return True
    if owner_account_enabled(config):
        return True
    if getattr(config, "password_only_username", None) or not getattr(config, "users", {}):
        return False
    return _has_strong_jwt_secret(config)


def interactive_local_login_enabled(config: Any) -> bool:
    """Whether a login form can sign in; the desktop owner token is shell-only."""
    return local_login_enabled(config) and (
        development_login_enabled(config)
        or owner_account_enabled(config)
        or bool(getattr(config, "users", {}))
    )


def hash_password(plaintext: str) -> str:
    """Hash a password using bcrypt with a random salt.

    Returns a string in the format ``bcrypt:<hash>`` for forward
    compatibility and to distinguish from legacy sha256 hashes.
    """
    import bcrypt

    pw_bytes = plaintext.encode("utf-8")
    hashed = bcrypt.hashpw(pw_bytes, bcrypt.gensalt(rounds=12))
    return f"bcrypt:{hashed.decode('utf-8')}"


def verify_password(plaintext: str, hashed: str) -> bool:
    """Verify a plaintext password against a bcrypt or legacy sha256 hash."""
    if hashed.startswith("bcrypt:"):
        import bcrypt

        stored = hashed[7:].encode("utf-8")
        return bcrypt.checkpw(plaintext.encode("utf-8"), stored)
    # Legacy sha256 fallback for migration
    import hashlib
    import hmac

    legacy = hashlib.sha256(plaintext.encode("utf-8")).hexdigest()
    return hmac.compare_digest(hashed, legacy) or hmac.compare_digest(
        hashed, f"sha256:{legacy}"
    )


class LocalAuthConfig(BaseModel):
    password_only_username: str | None = Field(
        default=None,
        description="本地开发彩蛋使用的固定账号；必须在 users 中配置密码哈希。",
    )
    enabled: bool = Field(
        default=False,
        description="账号登录开关；生产环境必须配置密码账号和强 JWT 密钥",
    )
    allow_any_username: bool = Field(
        default=False,
        description=(
            "True · 任何用户名都能登录 · dev 友好。False · 只认 allowed_usernames 或 users 里的键"
        ),
    )
    allowed_usernames: list[str] = Field(
        default_factory=list,
        description="白名单 · 仅 allow_any_username=False 且 users 空时生效",
    )
    users: dict[str, str] = Field(
        default_factory=dict,
        description=(
            "用户名 → bcrypt 密码哈希(兼容旧 SHA-256)。非空时 · 强制密码登录 · "
            "allow_any_username 被忽略"
        ),
    )
    login_max_failures: int = Field(
        default=5,
        ge=1,
        le=100,
        description="同一直连 IP + 规范化用户名在窗口内触发锁定的失败次数",
    )
    login_ip_max_failures: int = Field(
        default=20,
        ge=1,
        le=1_000,
        description="同一直连 IP 在窗口内跨用户名触发锁定的总失败次数",
    )
    login_failure_window_seconds: float = Field(
        default=300.0,
        gt=0,
        le=86_400,
        description="登录失败计数滑动窗口(秒)",
    )
    login_lockout_seconds: float = Field(
        default=60.0,
        gt=0,
        le=86_400,
        description="达到失败阈值后的短期锁定时长(秒)",
    )
    login_rate_limit_max_entries: int = Field(
        default=10_000,
        ge=1,
        le=1_000_000,
        description="单进程登录限速状态的最大 IP/用户名组合数",
    )
    jwt_secret: str | None = Field(
        default=None,
        description=(
            "登录成功时签发 JWT 用的 HS256 密钥。不设则返 actor_id 但不发 JWT · 客户端走 X-Actor"
        ),
    )

    @staticmethod
    def _validate_jwt_secret(secret: str | None) -> None:
        if secret is None:
            return
        if len(secret) < 32:
            raise ValueError(f"jwt_secret must be at least 32 characters long, got {len(secret)}")
        # Check entropy: reject secrets that are too predictable
        # (e.g. all lowercase, all digits, or common patterns)
        has_lower = any(c.islower() for c in secret)
        has_upper = any(c.isupper() for c in secret)
        has_digit = any(c.isdigit() for c in secret)
        has_special = any(not c.isalnum() for c in secret)
        score = sum([has_lower, has_upper, has_digit, has_special])
        if score < 3:
            raise ValueError(
                "jwt_secret must contain at least 3 of: lowercase, uppercase, digits, special characters"
            )

    jwt_expire_seconds: int = Field(
        default=8 * 3600,
        gt=0,
        description="JWT exp 距 iat 多少秒 · 默认 8 小时",
    )
    jwt_issuer: str | None = Field(
        default="echo-ai",
        description="JWT iss claim",
    )
    jwt_audience: str | None = Field(
        default=None,
        description="JWT aud claim",
    )
    actor_prefix: str = Field(
        default="local:",
        description="actor_id 前缀 · 与其他账号提供方分命名空间",
    )
    default_roles: list[str] = Field(
        default_factory=lambda: ["user", "local"],
        description="新建 Identity 的默认 roles",
    )
    default_tenant_id: str = Field(
        default="local",
        min_length=1,
        description="同工作区多本地账号共享的默认租户命名空间",
    )
    admin_usernames: list[str] = Field(
        default_factory=list,
        description="经正常登录验证后获得管理员角色的明确用户名；其他账号仍使用 default_roles",
    )

    @property
    def password_required(self) -> bool:
        return bool(self.users)

    def model_post_init(self, __context: Any) -> None:
        self._validate_jwt_secret(self.jwt_secret)
        if self.password_only_username and self.password_only_username not in self.users:
            raise ValueError("password_only_username must have a configured password hash")
