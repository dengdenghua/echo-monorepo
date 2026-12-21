"""FastAPI router for configuring and checking Echo remote HTTPS tunnel access."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any

from pydantic import BaseModel

from runtime.platform.lan import lan_ip as _lan_ip
from runtime.sensing._fastapi_guard import require_fastapi
from runtime.sensing.gateway.remote_access_store import (
    detect_tunnel_environment,
    load_remote_access_config,
    resolve_effective_remote_url,
    save_remote_access_config,
)

try:
    from fastapi import Request
except ImportError:  # pragma: no cover
    Request = Any  # type: ignore[misc,assignment]


class RemoteAccessConfigPayload(BaseModel):
    provider: str = "tailscale"
    remote_url: str = ""


def _build_status_payload(
    *,
    request: Request,
    http_port: int | None,
    explicit_remote_url: str | None,
    config_path: Path | None,
) -> dict[str, Any]:
    req_port = getattr(getattr(request, "url", None), "port", None)
    effective_port = int(http_port or req_port or 8000)
    ip = _lan_ip()
    lan_http_url = f"http://{ip}:{effective_port}"

    saved = load_remote_access_config(path=config_path)
    effective_url, source = resolve_effective_remote_url(
        explicit=explicit_remote_url,
        path=config_path,
    )
    provider = (
        saved["provider"]
        if saved["remote_url"]
        else ("custom" if effective_url else saved["provider"])
    )
    base_ios_origin = effective_url or lan_http_url
    return {
        "provider": provider,
        "remote_url": effective_url,
        "source": source,
        "lan_http_url": lan_http_url,
        "ios_companion_url": f"{base_ios_origin}/#/assistant-mobile",
        "ios_web_push_ready": effective_url.startswith("https://"),
        "updated_at": saved.get("updated_at", ""),
        "tools": detect_tunnel_environment(effective_port),
    }


def create_remote_access_router(
    *,
    http_port: int | None = None,
    remote_url: str | None = None,
    config_path: Path | None = None,
    on_change: Callable[[str], None] | None = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> Any:
    """Build ``/api/remote-access/*`` status & save endpoints for Echo AI / Echo OS."""
    require_fastapi(__name__)
    from fastapi import APIRouter, HTTPException

    from runtime.safety.auth import require_operator

    router = APIRouter(prefix="/api/remote-access", tags=["remote-access"])

    def _guard(request: Request) -> None:
        require_operator(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    @router.get("/status")
    def remote_access_status(request: Request) -> dict[str, Any]:
        _guard(request)
        return _build_status_payload(
            request=request,
            http_port=http_port,
            explicit_remote_url=remote_url,
            config_path=config_path,
        )

    @router.post("/config")
    def remote_access_save(
        request: Request,
        body: RemoteAccessConfigPayload,
    ) -> dict[str, Any]:
        _guard(request)
        try:
            saved = save_remote_access_config(
                body.provider,
                body.remote_url,
                path=config_path,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        if on_change is not None:
            on_change(str(saved.get("remote_url") or ""))

        return _build_status_payload(
            request=request,
            http_port=http_port,
            explicit_remote_url=remote_url,
            config_path=config_path,
        )

    return router


__all__ = ["RemoteAccessConfigPayload", "create_remote_access_router"]
