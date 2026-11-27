"""Browser session and relay compatibility router for the UI app."""

from __future__ import annotations

import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from starlette.requests import HTTPConnection

from runtime.platform.process.paths import app_paths
from runtime.platform.runtime_policy.browser_sessions import BrowserSessionCenter
from runtime.platform.ui._browser_desktop_helpers import (
    open_extension_folder,  # noqa: F401 — patched by tests
)
from runtime.platform.ui._browser_router_actions import (
    _BrowserRouteContext,
    register_browser_session_inspection_routes,
    register_browser_session_interaction_routes,
    register_browser_session_lifecycle_routes,
)
from runtime.platform.ui._browser_router_helpers import (
    _SESSION_SENTINEL_NAME,
    _BrowserBackend,
    mark_session_active,
    mark_session_closed,
    secure_profile_dir,
)
from runtime.platform.ui._browser_router_relay import (
    register_browser_relay_command_routes,
    register_browser_relay_config_routes,
)
from runtime.platform.ui._browser_thread_route import BrowserThreadRoute
from runtime.safety.auth.principal import require_operator
from runtime.safety.auth.websocket_auth import WebSocketAuthConfig, require_connection_principal

__all__ = [
    "create_browser_router",
    "_SESSION_SENTINEL_NAME",
    "mark_session_active",
    "mark_session_closed",
    "secure_profile_dir",
]


_SUGGEST_URLS = {
    "baidu": "https://suggestion.baidu.com/su?action=opensearch&ie=utf-8&oe=utf-8&wd={q}",
    "google": "https://suggestqueries.google.com/complete/search?client=firefox&ie=utf-8&oe=utf-8&hl={lang}&q={q}",
    "bing": "https://api.bing.com/osjson.aspx?mkt={lang}&query={q}",
}
_SUGGEST_LANG = re.compile(r"^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$")


def _search_suggestions(engine: str, query: str, lang: str = "zh-CN") -> list[str]:
    """OpenSearch suggestions (``[query, [s1, s2, ...]]``) from a fixed engine."""
    from urllib.parse import quote

    from runtime.safety.auth.url_guard import safe_httpx_request

    template = _SUGGEST_URLS.get(engine.lower(), _SUGGEST_URLS["bing"])
    # Without a market Bing guesses one from the server's IP.
    market = lang if _SUGGEST_LANG.match(lang) else "zh-CN"
    try:
        response = safe_httpx_request(
            "GET",
            template.format(q=quote(query), lang=market),
            timeout=2.5,
            read_cap_bytes=64_000,
            headers={"User-Agent": "Mozilla/5.0"},
        )
        if response.status_code != 200:
            return []
        data = response.json()
    except Exception:  # noqa: BLE001 - suggestions are best effort
        return []
    if not isinstance(data, list) or len(data) < 2 or not isinstance(data[1], list):
        return []
    return [str(item) for item in data[1] if isinstance(item, str) and item.strip()][:8]


def create_browser_router(
    *,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> APIRouter:
    """Create the ``/api/browser/*`` session and relay router.

    These endpoints drive a real browser (navigation, form fill, credential
    entry). They previously had NO auth at all — inconsistent with the other
    routers that honour ``require_auth``. The router-level dependency below
    closes that gap: when ``require_auth`` is off (default / single-user dev)
    the dependency is a no-op so local preview is unchanged; when auth is
    enabled it enforces 401 across every browser endpoint and the handlers
    bind sessions/relay state to the verified Principal.
    """

    auth_cfg = WebSocketAuthConfig(
        identity_store, require_auth, jwt_secret, jwt_issuer, jwt_audience
    )

    def _auth_dep(request: HTTPConnection) -> None:
        # HTTP: resolve_principal (401). Relay WebSockets: the shared gate —
        # Origin + the same session/token check, refused with 1008 pre-accept.
        require_connection_principal(request, auth_cfg)
        from runtime.platform.plugins.automation import require_automation_plugin

        require_automation_plugin(request, "browser_control")

    router = APIRouter(
        tags=["browser"], dependencies=[Depends(_auth_dep)], route_class=BrowserThreadRoute
    )
    browser_config_state: dict[str, Any] = {
        "max_open_tabs": 20,
        "max_saved_tabs": 10,
        "connection_mode": "playwright",
        "cdp_port": 9222,
        "headless": True,
        "viewport_width": 1440,
        "viewport_height": 900,
        "relay_allowed_hosts": [],
        "relay_blocked_hosts": [],
        "relay_require_allowlist": False,
    }
    browser_policy_path = app_paths().browser_policy_path
    browser_session_center = BrowserSessionCenter(browser_config_state)
    backend = _BrowserBackend(
        browser_config_state=browser_config_state,
        browser_policy_path=browser_policy_path,
        browser_session_center=browser_session_center,
    )

    def _principal(request: HTTPConnection) -> Any:
        return getattr(getattr(request, "state", None), "principal", None)

    def _owned_session(
        request: HTTPConnection,
        session_id: str,
        *,
        missing_ok: bool = False,
    ) -> dict[str, Any] | None:
        session = backend.browser_sessions.get(session_id)
        if session is None:
            if missing_ok:
                return None
            raise HTTPException(404, f"browser session not found: {session_id}")
        if require_auth:
            principal = _principal(request)
            owner = str(session.get("owner_actor_id") or "")
            if principal is None or not owner or owner != principal.actor_id:
                # Browser profiles contain cookies and may represent a real
                # logged-in user. Hide existence as well as contents.
                raise HTTPException(404, f"browser session not found: {session_id}")
        return session

    def _ensure_owned_session(
        request: HTTPConnection,
        session_id: str,
        *,
        headless: bool | None = None,
        project_id: str | None = None,
        profile_id: str | None = None,
    ) -> dict[str, Any]:
        principal = _principal(request)
        requested_profile = backend.browser_session_center._normalize_profile_id(
            profile_id or project_id or session_id
        )
        if require_auth and principal is not None:
            for other in backend.browser_sessions.values():
                if other.get("profile_id") != requested_profile:
                    continue
                if other.get("owner_actor_id") != principal.actor_id:
                    raise HTTPException(409, "browser profile is owned by another actor")
        existing = _owned_session(request, session_id, missing_ok=True)
        if existing is not None:
            return backend._ensure_browser_session(
                session_id,
                headless=headless,
                project_id=project_id,
                profile_id=profile_id,
            )
        session = backend._ensure_browser_session(
            session_id,
            headless=headless,
            project_id=project_id,
            profile_id=profile_id,
        )
        if require_auth:
            if principal is None:
                raise HTTPException(401, "authenticated browser principal required")
            session["owner_actor_id"] = principal.actor_id
            session["tenant_id"] = principal.tenant_id
        return session

    def _require_relay_owner(request: HTTPConnection) -> Any:
        if not require_auth:
            return None
        principal = _principal(request)
        if principal is None:
            raise HTTPException(401, "authenticated browser principal required")
        owner = str(backend.browser_relay_state.get("owner_actor_id") or "")
        if owner and owner != principal.actor_id:
            raise HTTPException(404, "browser relay not found")
        backend.browser_relay_state.setdefault("owner_actor_id", principal.actor_id)
        backend.browser_relay_state.setdefault("tenant_id", principal.tenant_id)
        return principal

    def _require_operator_dep(request: Request) -> None:
        require_operator(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    ctx = _BrowserRouteContext(
        backend=backend,
        require_auth=require_auth,
        identity_store=identity_store,
        jwt_secret=jwt_secret,
        jwt_issuer=jwt_issuer,
        jwt_audience=jwt_audience,
        principal=_principal,
        owned_session=_owned_session,
        ensure_owned_session=_ensure_owned_session,
        require_relay_owner=_require_relay_owner,
        require_operator=_require_operator_dep,
    )
    # Registration order matches the historical single-function router.
    register_browser_session_lifecycle_routes(router, ctx)
    register_browser_session_interaction_routes(router, ctx)
    register_browser_session_inspection_routes(router, ctx)
    register_browser_relay_config_routes(router, ctx)
    register_browser_relay_command_routes(router, ctx)
    return router
