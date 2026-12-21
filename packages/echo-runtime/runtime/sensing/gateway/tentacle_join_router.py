"""Tentacle join router · ``/api/tentacle/join-info``.

Gives the team UI a scan-to-join 口令 + QR for pulling a phone into the group,
WeChat-style: the desktop shows a connect string, the phone pastes/scans it to
fill its gateway URL + token and connect — no manual IP typing.

The response carries the device WebSocket join token, which lets a phone join
the host's device fleet.  When shared authentication is enabled only
``admin``/``operator`` principals may read it; plain (open-signup) users get 403.
"""

from __future__ import annotations

import os
import socket
from pathlib import Path
from typing import Any
from urllib.parse import quote

from runtime.platform.lan import lan_ip as _lan_ip
from runtime.sensing.gateway.remote_access_store import (
    resolve_effective_remote_url,
    sanitize_remote_url,
)

try:  # module-level so FastAPI can resolve the postponed ``Request`` annotation
    from fastapi import Request
except ImportError:  # pragma: no cover
    Request = Any  # type: ignore[misc,assignment]


def _resolved_remote_url(
    explicit: str | None = None,
    *,
    remote_access_path: Path | None = None,
) -> str:
    url, _ = resolve_effective_remote_url(explicit=explicit, path=remote_access_path)
    return sanitize_remote_url(url)


def _resolved_role(explicit: str | None = None) -> str:
    clean = str(explicit or "").strip().lower()
    if clean in {"echo-ai", "echo-os"}:
        return clean
    if os.environ.get("ECHO_APPLIANCE_MODE", "").strip().lower() in {"1", "true", "yes"}:
        return "echo-os"
    if os.environ.get("ECHO_OS_MODE", "").strip().lower() in {"1", "true", "yes"}:
        return "echo-os"
    return "echo-ai"


def create_tentacle_join_router(
    *,
    ws_port: int,
    auth_token: str | None,
    http_port: int | None = None,
    host_name: str | None = None,
    role: str | None = None,
    remote_url: str | None = None,
    remote_access_path: Path | None = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> Any:
    """Build the router. ``ws_port``/``auth_token`` come from the coordinator the
    main app started; the auth arguments gate the token behind an operator role
    when ``require_auth`` is enabled (unchanged behavior when disabled)."""
    try:
        from fastapi import APIRouter
    except ImportError as exc:  # pragma: no cover
        raise RuntimeError("fastapi not installed") from exc

    from runtime.safety.auth import require_operator

    router = APIRouter(tags=["tentacle"])

    @router.get("/api/tentacle/join-info")
    def join_info(request: Request) -> dict[str, Any]:
        require_operator(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )
        ip = _lan_ip()
        ws_url = f"ws://{ip}:{ws_port}"
        token = auth_token or ""
        req_url = getattr(request, "url", None)
        req_port = getattr(req_url, "port", None)
        effective_http_port = int(http_port or req_port or 8000)
        lan_http_url = f"http://{ip}:{effective_http_port}"
        resolved_name = str(
            host_name or os.environ.get("ECHO_HOST_NAME") or socket.gethostname() or "Echo Host"
        ).strip()[:64]
        resolved_role = _resolved_role(role)
        resolved_remote = _resolved_remote_url(remote_url, remote_access_path=remote_access_path)
        # Compact, parseable on the phone: echo://join?ws=...&http=...&name=...
        parts = [f"ws={quote(ws_url, safe='')}"]
        if token:
            parts.append(f"token={quote(token, safe='')}")
        parts.append(f"http={quote(lan_http_url, safe='')}")
        if resolved_remote:
            parts.append(f"remote={quote(resolved_remote, safe='')}")
        if resolved_name:
            parts.append(f"name={quote(resolved_name, safe='')}")
        parts.append(f"role={quote(resolved_role, safe='')}")
        connect_string = "echo://join?" + "&".join(parts)
        base_ios_origin = resolved_remote or lan_http_url
        return {
            "lan_ip": ip,
            "ws_port": ws_port,
            "ws_url": ws_url,
            "http_port": effective_http_port,
            "lan_http_url": lan_http_url,
            "host_name": resolved_name,
            "role": resolved_role,
            "remote_url": resolved_remote,
            "apk_download_url": f"{lan_http_url}/api/mobile/download",
            "ios_companion_url": f"{base_ios_origin}/#/assistant-mobile",
            "lan_ios_companion_url": f"{lan_http_url}/#/assistant-mobile",
            "token": token,
            "connect_string": connect_string,
        }

    return router
