"""Same-origin gateway for the private echo-storage service.

The browser talks only to ``/api/storage/*`` on echo-ai.  The gateway
injects Storage's local bearer token server-side and streams the response, so
the Storage port and credential never need to be exposed to the frontend.
"""

from __future__ import annotations

import json
from collections.abc import AsyncIterator
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse

from runtime.sensing.gateway._untrusted_content import untrusted_content_headers

_REQUEST_BODY_LIMIT = 16 * 1024 * 1024
_FORWARDED_REQUEST_HEADERS = {
    "accept",
    "content-type",
    "if-modified-since",
    "if-none-match",
    "range",
}
_FORWARDED_RESPONSE_HEADERS = {
    "accept-ranges",
    "cache-control",
    "content-disposition",
    "content-length",
    "content-range",
    "content-type",
    "etag",
    "last-modified",
}


def _safe_storage_path(path: str) -> str:
    clean = str(path or "").strip().lstrip("/")
    parts = clean.split("/")
    if not clean or parts[0] != "v1" or any(part in {"", ".", ".."} for part in parts):
        raise HTTPException(404, "unknown storage route")
    return clean


def _upstream_headers(request: Request, token: str | None = None) -> dict[str, str]:
    headers = {
        name: value
        for name, value in request.headers.items()
        if name.lower() in _FORWARDED_REQUEST_HEADERS
    }
    from runtime.execution.suckers.storage_skills import _storage_token

    token = _storage_token() if token is None else token
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


def _response_headers(response: httpx.Response) -> dict[str, str]:
    headers = {
        name: value
        for name, value in response.headers.items()
        if name.lower() in _FORWARDED_RESPONSE_HEADERS
    }
    # Stored files are user/agent content re-served from the app origin:
    # sandbox anything that could render as an active document.
    disposition = response.headers.get("content-disposition", "")
    headers.update(
        untrusted_content_headers(
            response.headers.get("content-type"),
            download=disposition.strip().lower().startswith("attachment"),
        )
    )
    return headers


def _desktop_fallback(request: Request, safe_path: str, body: bytes) -> JSONResponse | None:
    """Serve bounded read-only desktop files when external echo-storage is absent."""

    from runtime.storage.desktop_provider import (
        desktop_file_entry,
        desktop_file_manager,
        desktop_files,
        desktop_search,
        desktop_source,
    )

    provider = desktop_file_manager()
    if provider is None:
        return None
    if request.method == "GET" and safe_path == "v1/manifest":
        return JSONResponse(
            {
                "service": "echo-storage",
                "version": "1.0",
                "role": "embedded",
                "capabilities": ["browse", "search", "files"],
            }
        )
    if request.method == "GET" and safe_path == "v1/sources":
        return JSONResponse([desktop_source(provider)])
    if request.method == "GET" and safe_path == "v1/browse":
        rel = request.query_params.get("path", "")
        return JSONResponse(
            [
                desktop_file_entry(entry, provider.source_id)
                for entry in provider.manager.list_dir(rel)
            ]
        )
    if request.method == "GET" and safe_path == "v1/files":
        raw_limit = request.query_params.get("limit")
        try:
            limit = max(1, min(500, int(raw_limit))) if raw_limit is not None else 500
        except ValueError as exc:
            raise HTTPException(400, "invalid limit") from exc
        kind = request.query_params.get("kind")
        items = desktop_files(provider, limit=limit)
        if kind:
            items = [item for item in items if item["kind"] == kind]
        return JSONResponse(items)
    if request.method == "GET" and safe_path in ("v1/albums", "v1/models", "v1/apps"):
        return JSONResponse([])
    if safe_path == "v1/search" and request.method in ("GET", "POST"):
        query = request.query_params.get("query", "")
        raw_top_k = request.query_params.get("top_k")
        if request.method == "POST" and body:
            try:
                parsed = json.loads(body)
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                raise HTTPException(400, "invalid search body") from exc
            if isinstance(parsed, dict):
                query = str(parsed.get("query", query) or "")
                raw_top_k = parsed.get("top_k", raw_top_k)
        try:
            top_k = max(1, min(50, int(raw_top_k))) if raw_top_k is not None else 8
        except (TypeError, ValueError) as exc:
            raise HTTPException(400, "invalid top_k") from exc
        return JSONResponse(
            {
                "query": query,
                "mode": "privacy",
                "hits": desktop_search(provider, query, top_k=top_k),
            }
        )
    return None


def create_storage_proxy_router(
    *,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
    http_client: httpx.AsyncClient | None = None,
) -> APIRouter:
    router = APIRouter(prefix="/api/storage", tags=["storage"])

    shared_client: httpx.AsyncClient | None = None

    def _get_shared_client() -> httpx.AsyncClient:
        nonlocal shared_client
        if shared_client is None or shared_client.is_closed:
            shared_client = httpx.AsyncClient(
                timeout=httpx.Timeout(connect=3.0, read=300.0, write=30.0, pool=3.0),
                limits=httpx.Limits(max_connections=64, max_keepalive_connections=20),
                follow_redirects=False,
                trust_env=False,
            )
        return shared_client

    async def _close_shared_client() -> None:
        nonlocal shared_client
        if shared_client is not None and not shared_client.is_closed:
            await shared_client.aclose()
        shared_client = None

    router.add_event_handler("shutdown", _close_shared_client)

    def _auth(request: Request) -> None:
        if require_auth and identity_store is None:
            raise HTTPException(401, "auth required")
        from runtime.safety.auth.principal import require_operator

        require_operator(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    async def proxy_storage(request: Request, storage_path: str) -> Any:
        _auth(
            request
        )  # AUTH-OK: actor-agnostic; _auth requires operator before using the host storage token
        safe_path = _safe_storage_path(storage_path)
        content_length = request.headers.get("content-length")
        if content_length:
            try:
                if int(content_length) > _REQUEST_BODY_LIMIT:
                    raise HTTPException(413, "storage request body too large")
            except ValueError as exc:
                raise HTTPException(400, "invalid content-length") from exc
        body = await request.body()
        if len(body) > _REQUEST_BODY_LIMIT:
            raise HTTPException(413, "storage request body too large")

        from runtime.execution.suckers.storage_skills import _base_url
        from runtime.platform.plugins.knowledge_storage import managed_service

        try:
            service = managed_service(request)
            base_url, token = service.endpoint() if service else (_base_url(), None)
        except RuntimeError as exc:
            if (fallback := _desktop_fallback(request, safe_path, body)) is not None:
                return fallback
            raise HTTPException(503, str(exc)) from exc

        client = http_client if http_client is not None else _get_shared_client()
        url = f"{base_url.rstrip('/')}/{safe_path}"
        upstream: httpx.Response | None = None
        try:
            upstream_request = client.build_request(
                request.method,
                url,
                params=list(request.query_params.multi_items()),
                headers=_upstream_headers(request, token),
                content=body,
            )
            upstream = await client.send(upstream_request, stream=True)
        except BaseException as exc:
            if upstream is not None:
                await upstream.aclose()
            if isinstance(exc, httpx.HTTPError):
                if (fallback := _desktop_fallback(request, safe_path, body)) is not None:
                    return fallback
                return JSONResponse(
                    {"detail": "echo-storage unavailable"},
                    status_code=503,
                    headers={"Retry-After": "2"},
                )
            raise

        if (
            upstream.status_code == 404
            and request.method == "GET"
            and safe_path in ("v1/albums", "v1/models", "v1/apps")
        ):
            await upstream.aclose()
            return JSONResponse([])

        async def _stream() -> AsyncIterator[bytes]:
            try:
                async for chunk in upstream.aiter_raw():
                    if chunk:
                        yield chunk
            finally:
                await upstream.aclose()

        return StreamingResponse(
            _stream(),
            status_code=upstream.status_code,
            headers=_response_headers(upstream),
        )

    # FastAPI uses one operation ID per ``APIRoute``.  Registering multiple
    # methods on a single route therefore emits duplicate OpenAPI operation
    # IDs, which breaks generated clients.  Keep one route per method so the
    # proxy remains fully described by the public contract.
    for method in ("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"):
        router.add_api_route(
            "/{storage_path:path}",
            proxy_storage,
            methods=[method],
            operation_id=f"proxy_storage_{method.lower()}",
        )

    return router
