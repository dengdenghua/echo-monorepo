"""Auth status, current-user / logout, and login-provider routes for the meta router.

Pure structural split of ``meta_router.create_meta_router`` — no logic
changes. Each ``_register_*`` function attaches its endpoints to the
injected router, reading the factory's injected values and the
``_require_admin`` closure from ``MetaRouterDeps``; the factory still owns the
registration order.
"""

from __future__ import annotations

import hashlib
import os
import threading
import time
from collections import deque
from typing import Any

try:
    from fastapi import APIRouter, HTTPException, Query, Request, Response

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    APIRouter = None  # type: ignore[assignment, misc]
    HTTPException = None  # type: ignore[assignment, misc]
    Query = None  # type: ignore[assignment, misc]
    Request = None  # type: ignore[assignment, misc]
    Response = None  # type: ignore[assignment, misc]

from runtime.sensing.gateway._meta_models import (
    AuthProvidersResponse,
)
from runtime.sensing.gateway._meta_router_deps import MetaRouterDeps

_REFRESH_GUARD_LOCK = threading.Lock()
_REFRESH_COALESCE_WINDOW_S = 10.0
_REFRESH_WINDOW_SECONDS = 60.0
_REFRESH_MAX_TRACKED_KEYS = 2048
_REFRESH_TIMESTAMPS: dict[tuple[int, str], deque[float]] = {}
_REFRESH_RECENT_TOKENS: dict[
    tuple[int, str], tuple[float, int, str, str, str | None, str | None]
] = {}


def _refresh_max_per_minute() -> int:
    raw = os.environ.get("ECHO_AUTH_REFRESH_MAX_PER_MIN", "").strip()
    try:
        return max(1, int(raw or "30"))
    except ValueError:
        return 30


def _register_dev_auth_routes(
    router: Any,
    *,
    jwt_secret: str | None,
    jwt_issuer: str | None,
    jwt_audience: str | None,
) -> None:
    """Register fail-safe anonymous/JWT dev auth routes when auth is disabled."""

    def auth_me_dev(request: Request) -> dict[str, Any]:
        auth = request.headers.get("Authorization") or ""
        if auth.lower().startswith("bearer ") and jwt_secret:
            token = auth[7:].strip()
            if token.count(".") == 2:
                try:
                    from runtime.safety.auth.identity import JWTError, verify_jwt_hs256

                    claims = verify_jwt_hs256(
                        token,
                        secret=jwt_secret,
                        required_issuer=jwt_issuer,
                        required_audience=jwt_audience,
                    )
                    sub = claims.get("sub", "unknown")
                    if sub.startswith("oct:"):
                        email = sub[4:]
                        return {
                            "user_id": sub,
                            "username": email,
                            "email": email,
                            "roles": ["user"],
                            "permissions": [],
                            "provider": "oct",
                        }
                    if sub.startswith("local:"):
                        username = sub[6:]
                        return {
                            "user_id": sub,
                            "username": username,
                            "email": None,
                            "roles": ["user", "local"],
                            "permissions": [],
                            "provider": "local",
                        }
                    return {
                        "user_id": sub,
                        "username": sub,
                        "email": None,
                        "roles": ["user"],
                        "permissions": [],
                    }
                except (ValueError, TypeError, AttributeError, JWTError):  # noqa: BLE001 — dev fallback stays anonymous on invalid token
                    pass

        return {
            "user_id": "anonymous",
            "username": "anonymous",
            "email": None,
            "roles": [],
            "permissions": [],
        }

    def auth_refresh_dev() -> dict[str, Any]:
        return {"access_token": None, "expires_at": None}

    def auth_logout_dev() -> dict[str, Any]:
        return {"success": True}

    router.add_api_route("/api/auth/me", auth_me_dev, methods=["GET"], include_in_schema=False)
    router.add_api_route(
        "/api/auth/refresh", auth_refresh_dev, methods=["POST"], include_in_schema=False
    )
    router.add_api_route(
        "/api/auth/logout", auth_logout_dev, methods=["POST"], include_in_schema=False
    )


def _issue_refreshed_session(
    request: Request,
    response: Response,
    d: MetaRouterDeps,
) -> dict[str, Any]:
    """Issue a fresh session JWT and cookie for an active authenticated session."""
    from runtime.safety.auth.identity import encode_jwt_hs256
    from runtime.safety.auth.principal import set_session_cookie
    from runtime.sensing.gateway.openai_gateway import _resolve_actor

    if d.identity_store is None:
        raise HTTPException(
            401,
            "authentication required",
            headers={"X-Echo-Auth-Expired": "1"},
        )
    actor = _resolve_actor(
        request,
        d.identity_store,
        True,
        jwt_secret=d.jwt_secret,
        jwt_issuer=d.jwt_issuer,
        jwt_audience=d.jwt_audience,
    )
    if not actor:
        raise HTTPException(
            401,
            "authentication required",
            headers={"X-Echo-Auth-Expired": "1"},
        )
    signing_secret = (
        d.jwt_secret
        or getattr(d.oct_config, "jwt_secret", None)
        or getattr(d.local_auth_config, "jwt_secret", None)
    )
    if not signing_secret:
        raise HTTPException(503, "session refresh unavailable without jwt_secret")
    ttl = int(
        getattr(d.oct_config, "jwt_expire_seconds", None)
        or getattr(d.local_auth_config, "jwt_expire_seconds", None)
        or 28_800
    )
    now = int(time.time())
    now_mono = time.monotonic()
    secret_fp = hashlib.sha256(signing_secret.encode("utf-8")).hexdigest()[:16]
    guard_key = (id(d.identity_store), actor)
    max_per_min = _refresh_max_per_minute()
    with _REFRESH_GUARD_LOCK:
        cutoff = now_mono - _REFRESH_WINDOW_SECONDS
        bucket = _REFRESH_TIMESTAMPS.get(guard_key)
        if bucket is None:
            bucket = deque()
            _REFRESH_TIMESTAMPS[guard_key] = bucket
        while bucket and bucket[0] < cutoff:
            bucket.popleft()
        if len(bucket) >= max_per_min:
            raise HTTPException(
                429,
                "too many session refresh requests",
                headers={"Retry-After": "30"},
            )
        bucket.append(now_mono)
        if len(_REFRESH_TIMESTAMPS) > _REFRESH_MAX_TRACKED_KEYS:
            oldest_key = next(iter(_REFRESH_TIMESTAMPS))
            _REFRESH_TIMESTAMPS.pop(oldest_key, None)
            _REFRESH_RECENT_TOKENS.pop(oldest_key, None)
        cached = _REFRESH_RECENT_TOKENS.get(guard_key)
        if cached is not None:
            issued_mono, exp_epoch, cached_tok, cached_fp, cached_iss, cached_aud = cached
            if (
                (now_mono - issued_mono) <= _REFRESH_COALESCE_WINDOW_S
                and exp_epoch > now + 30
                and (cached_fp, cached_iss, cached_aud) == (secret_fp, d.jwt_issuer, d.jwt_audience)
            ):
                remaining_ttl = max(1, exp_epoch - now)
                set_session_cookie(response, request, cached_tok, max_age=remaining_ttl)
                response.headers["Cache-Control"] = "no-store"
                response.headers["X-Echo-Refresh-Coalesced"] = "1"
                return {
                    "ok": True,
                    "access_token": cached_tok,
                    "token_type": "Bearer",
                    "expires_in": remaining_ttl,
                }

    identity = d.identity_store.get(actor) if hasattr(d.identity_store, "get") else None
    metadata = dict(getattr(identity, "metadata", None) or {})
    claims: dict[str, Any] = {"sub": actor, "iat": now, "exp": now + ttl}
    identity_roles = getattr(identity, "roles", None)
    if identity_roles:
        claims["roles"] = [str(r) for r in identity_roles]
    for key in ("provider", "username", "email"):
        val = metadata.get(key)
        if isinstance(val, str) and val.strip():
            claims[key] = val.strip()
    if d.jwt_issuer:
        claims["iss"] = d.jwt_issuer
    if d.jwt_audience:
        claims["aud"] = d.jwt_audience
    token = encode_jwt_hs256(claims, secret=signing_secret)
    with _REFRESH_GUARD_LOCK:
        _REFRESH_RECENT_TOKENS[guard_key] = (
            now_mono,
            now + ttl,
            token,
            secret_fp,
            d.jwt_issuer,
            d.jwt_audience,
        )
    set_session_cookie(response, request, token, max_age=ttl)
    response.headers["Cache-Control"] = "no-store"
    return {
        "ok": True,
        "access_token": token,
        "token_type": "Bearer",
        "expires_in": ttl,
    }


def _register_enforced_auth_routes(router: APIRouter, d: MetaRouterDeps) -> None:
    """Register strict authenticated ``/api/auth/{me,refresh,logout}`` routes."""
    identity_store = d.identity_store
    jwt_secret = d.jwt_secret
    jwt_issuer = d.jwt_issuer
    jwt_audience = d.jwt_audience

    def auth_me(request: Request) -> dict[str, Any]:
        """Return the authenticated actor from the real identity store.

        This endpoint used to exist only in the optional stub router. With
        production auth enabled the frontend therefore made a guaranteed 404
        request on every reload even though the bearer token was valid.
        """
        if identity_store is None:
            raise HTTPException(
                401,
                "authentication required",
                headers={"X-Echo-Auth-Expired": "1"},
            )

        from runtime.sensing.gateway.openai_gateway import _resolve_actor

        actor = _resolve_actor(
            request,
            identity_store,
            True,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )
        if not actor:
            raise HTTPException(
                401,
                "authentication required",
                headers={"X-Echo-Auth-Expired": "1"},
            )

        identity = identity_store.get(actor) if hasattr(identity_store, "get") else None
        metadata = dict(getattr(identity, "metadata", None) or {})
        roles = [str(role) for role in (getattr(identity, "roles", None) or ())]
        fallback_name = actor.split(":", 1)[-1] if ":" in actor else actor
        username = next(
            (
                str(metadata[key]).strip()
                for key in ("username", "display_name", "email", "mobile")
                if isinstance(metadata.get(key), str) and str(metadata[key]).strip()
            ),
            fallback_name,
        )
        permissions_raw = metadata.get("permissions")
        permissions = (
            [str(v) for v in permissions_raw] if isinstance(permissions_raw, (list, tuple)) else []
        )
        # Report the durable scopes the server authorizes on (the same
        # ``metadata.scopes`` a CurrentPrincipal carries), so the client can
        # tell whether cross-tenant views will be granted before asking.
        # Display only: every privileged route still checks the principal.
        scopes_raw = metadata.get("scopes")
        if isinstance(scopes_raw, str):
            scopes_raw = scopes_raw.split(",")
        if isinstance(scopes_raw, (list, tuple, set, frozenset)):
            for scope in sorted(str(value).strip() for value in scopes_raw):
                if scope and scope not in permissions:
                    permissions.append(scope)
        response: dict[str, Any] = {
            "user_id": actor,
            "actor_id": actor,
            "username": username,
            "roles": roles,
            "permissions": permissions,
            "is_active": True,
        }
        # display_name: a reload names the desktop owner as the sign-in did.
        for key in ("email", "mobile", "provider", "display_name"):
            value = metadata.get(key)
            if isinstance(value, str) and value.strip():
                response[key] = value.strip()
        return response

    def auth_logout(request: Request, response: Response) -> None:
        """Revoke the presented JWT and clear the browser session cookie."""
        from runtime.safety.auth.principal import clear_session_cookie
        from runtime.safety.auth.session_revocation import revoke_request_session

        revoke_request_session(
            request, identity_store, secret=jwt_secret, issuer=jwt_issuer, audience=jwt_audience
        )
        clear_session_cookie(response, request)
        response.status_code = 204

    def auth_refresh(request: Request, response: Response) -> dict[str, Any]:
        return _issue_refreshed_session(request, response, d)

    router.add_api_route("/api/auth/me", auth_me, methods=["GET"])
    router.add_api_route("/api/auth/refresh", auth_refresh, methods=["POST"])
    router.add_api_route("/api/auth/logout", auth_logout, methods=["POST"], status_code=204)


def _register_auth_routes(router: APIRouter, d: MetaRouterDeps) -> None:
    """Auth status, strict ``/api/auth/me`` + logout when enforcing, providers."""
    oct_config = d.oct_config
    local_auth_config = d.local_auth_config
    identity_store = d.identity_store
    jwt_secret = d.jwt_secret
    jwt_issuer = d.jwt_issuer
    jwt_audience = d.jwt_audience
    require_auth = d.require_auth

    # ─── Auth status ────────────────────────────────────────

    _oct_enabled = bool(oct_config is not None and getattr(oct_config, "enabled", False))
    _local_auth_enabled = bool(
        local_auth_config is not None and getattr(local_auth_config, "enabled", False)
    )
    _any_auth_enabled = _oct_enabled or _local_auth_enabled

    @router.get("/api/auth/status")
    def auth_status(request: Request) -> dict[str, Any]:
        from runtime.safety.auth.principal import session_cookie_names

        has_jwt = _oct_enabled or _local_auth_enabled
        # Whether this request carries a credential at all (not whether it is
        # valid). The session cookie is HttpOnly, so without this a signed-out
        # browser must ask /api/auth/me and log a 401 on every first visit.
        authorization = str(request.headers.get("authorization") or "")
        credential_present = authorization.lower().startswith("bearer ") or any(
            str(request.cookies.get(name) or "").strip() for name in session_cookie_names()
        )
        return {
            "enabled": _any_auth_enabled,
            "jwt_available": has_jwt,
            "allow_registration": False,
            "exempt_paths": [],
            "credential_present": credential_present,
        }

    # When auth is enforced (require_auth=True, identity_store present), serve
    # strict authenticated handlers. When auth is disabled (require_auth=False),
    # register dev-mode fallback handlers directly here instead of a separate
    # stub router; (require_auth=True, identity_store=None) stays fail-closed.
    if identity_store is not None and require_auth:
        _register_enforced_auth_routes(router, d)
    elif not require_auth:
        _register_dev_auth_routes(
            router,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    # ─── Auth providers ─────────────────────────────────────

    @router.get(
        "/api/auth/providers",
        response_model=AuthProvidersResponse,
    )
    def auth_providers(request: Request) -> dict[str, Any]:
        """Return the list of configured login methods.

        The frontend Login page hides tabs whose id isn't in the
        returned set — so an empty response means "no providers
        configured, don't show a broken form".
        """
        providers: list[dict[str, Any]] = []
        if oct_config is not None and getattr(oct_config, "enabled", False):
            providers.append(
                {
                    "id": "oct",
                    "label": "邮箱登录",
                    "mock_mode": bool(getattr(oct_config, "mock_mode", False)),
                    "endpoint_send": "/api/auth/oct/email/send",
                    "endpoint_verify": "/api/auth/oct/email/login",
                }
            )
        from runtime.adapters.integrations.local_auth.config import (
            interactive_local_login_enabled,
            owner_account_enabled,
        )
        from runtime.adapters.integrations.local_auth.owner import owner_login_provider

        owner_entry = (
            owner_login_provider(request) if owner_account_enabled(local_auth_config) else None
        )
        if owner_entry is not None:
            providers.append(owner_entry)
        # The desktop owner signs in through the shell, never a login form.
        elif interactive_local_login_enabled(local_auth_config) and not owner_account_enabled(
            local_auth_config
        ):
            pw_required = bool(getattr(local_auth_config, "users", {}))
            providers.append(
                {
                    "id": "local",
                    "label": (
                        "账号密码登录"
                        if pw_required
                        and not getattr(local_auth_config, "password_only_username", None)
                        else "开发者登录"
                    ),
                    "allow_any_username": bool(
                        getattr(local_auth_config, "allow_any_username", True),
                    ),
                    "password_required": pw_required,
                    "password_only_username": getattr(
                        local_auth_config, "password_only_username", None
                    ),
                    "endpoint": "/api/auth/local/login",
                }
            )
        return {"providers": providers}
