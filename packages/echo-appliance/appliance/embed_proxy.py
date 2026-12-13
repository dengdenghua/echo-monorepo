"""Controlled same-origin HTTP(S) embed proxy for Echo OS desktop windows.

Allows curated LAN/self-hosted web apps and explicitly allowlisted HTTPS
origins to be embedded inside Echo OS desktop iframes even when upstream sets
``X-Frame-Options`` or ``Content-Security-Policy: frame-ancestors ...``, while
strictly blocking SSRF targets (cloud metadata IPs, link-local ranges, credentials
in URLs, and arbitrary non-allowlisted public origins).
"""

from __future__ import annotations

import html
import ipaddress
import json
import os
import re
import threading
from collections.abc import Callable
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from appliance.audit import ApplianceAudit, AuditIntegrityError
from appliance.security import ApplianceAuthenticator, resolve_authenticator

MAX_PROXY_BODY_BYTES = 10 * 1024 * 1024
MAX_REDIRECT_HOPS = 3
MAX_ALLOWED_ORIGINS = 64

_BLOCKED_METADATA_HOSTS = frozenset(
    {
        "metadata.google.internal",
        "metadata.goog",
        "metadata.azure.com",
    }
)
_HOP_BY_HOP_HEADERS = frozenset(
    {
        "connection",
        "keep-alive",
        "proxy-authenticate",
        "proxy-authorization",
        "te",
        "trailers",
        "transfer-encoding",
        "upgrade",
        "content-length",
        "content-encoding",
    }
)
_HEAD_TAG_RE = re.compile(rb"<head\b[^>]*>", re.IGNORECASE)
_BASE_TAG_RE = re.compile(rb"<base\b", re.IGNORECASE)
_CSP_FRAME_ANCESTORS_RE = re.compile(
    r"(?:^|;)\s*frame-ancestors\b[^;]*",
    re.IGNORECASE,
)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def normalize_embed_origin(raw_value: str) -> str:
    """Normalize and validate an ``http(s)://host[:port]`` origin string."""
    parsed = urlsplit(str(raw_value or "").strip())
    scheme = parsed.scheme.casefold()
    if (
        scheme not in {"http", "https"}
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("origin must be an http(s) origin without path or credentials")
    try:
        port = parsed.port
    except ValueError as exc:
        raise ValueError("invalid origin port") from exc
    host = parsed.hostname.rstrip(".").casefold()
    default_port = 443 if scheme == "https" else 80
    port_suffix = "" if port in {None, default_port} else f":{port}"
    display_host = f"[{host}]" if ":" in host else host
    return f"{scheme}://{display_host}{port_suffix}"


def _url_origin(parsed: Any) -> str:
    scheme = parsed.scheme.casefold()
    host = (parsed.hostname or "").rstrip(".").casefold()
    port = parsed.port
    default_port = 443 if scheme == "https" else 80
    port_suffix = "" if port in {None, default_port} else f":{port}"
    display_host = f"[{host}]" if ":" in host else host
    return f"{scheme}://{display_host}{port_suffix}"


def _ip_if_literal(host: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    try:
        return ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        return None


def _is_blocked_ip(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return bool(ip.is_link_local or ip.is_unspecified or ip.is_multicast)


def _is_lan_hostname(host: str) -> bool:
    return host == "localhost" or host.endswith(".local") or ("." not in host and len(host) > 0)


def validate_embed_target_url(raw_url: str, policy: dict[str, Any]) -> str:
    """Validate target URL against SSRF guards and embed allowlist policy.

    Raises:
        ValueError: Malformed URL, disallowed scheme, or embedded credentials.
        PermissionError: Blocked metadata/link-local host or non-allowlisted public origin.
    """
    raw = str(raw_url or "").strip()
    if not raw or any(ord(ch) < 0x20 for ch in raw):
        raise ValueError("invalid target url")
    parsed = urlsplit(raw)
    scheme = parsed.scheme.casefold()
    if scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("embed target must use http or https with a valid host")
    if parsed.username is not None or parsed.password is not None:
        raise ValueError("url credentials are forbidden")
    try:
        _ = parsed.port
    except ValueError as exc:
        raise ValueError("invalid target port") from exc

    host = parsed.hostname.rstrip(".").casefold()
    if host in _BLOCKED_METADATA_HOSTS:
        raise PermissionError("embed_ssrf_blocked_metadata_host")

    ip_literal = _ip_if_literal(host)
    if ip_literal is not None and _is_blocked_ip(ip_literal):
        raise PermissionError("embed_ssrf_blocked_ip_range")

    origin = _url_origin(parsed)
    allowed_origins = set(policy.get("allowedOrigins") or ())
    if origin in allowed_origins:
        return parsed.geturl()

    is_private_target = (
        bool(ip_literal is not None and (ip_literal.is_private or ip_literal.is_loopback))
        or _is_lan_hostname(host)
    )
    if is_private_target:
        if policy.get("allowPrivateLan", True):
            return parsed.geturl()
        raise PermissionError("embed_private_lan_disabled")

    raise PermissionError("embed_origin_not_allowlisted")


def strip_csp_frame_ancestors(csp_value: str) -> str:
    """Remove any upstream ``frame-ancestors`` directive while keeping other CSP rules."""
    cleaned = _CSP_FRAME_ANCESTORS_RE.sub("", str(csp_value or "")).strip()
    parts = [segment.strip() for segment in cleaned.split(";") if segment.strip()]
    parts.append("frame-ancestors 'self'")
    return "; ".join(parts)


def inject_base_href(html_bytes: bytes, final_url: str, charset: str = "utf-8") -> bytes:
    """Inject a safe ``<base href="...">`` into proxied HTML if none is present."""
    if _BASE_TAG_RE.search(html_bytes):
        return html_bytes
    safe_href = html.escape(final_url, quote=True)
    base_tag = f'<base href="{safe_href}">'.encode(charset, errors="replace")
    match = _HEAD_TAG_RE.search(html_bytes)
    if match:
        idx = match.end()
        return html_bytes[:idx] + base_tag + html_bytes[idx:]
    return base_tag + html_bytes


def _extract_charset(content_type: str) -> str:
    for part in content_type.split(";")[1:]:
        key, _, val = part.strip().partition("=")
        if key.casefold() == "charset" and val:
            return val.strip().strip("\"'") or "utf-8"
    return "utf-8"


class EmbedProxyPolicyStore:
    """Thread-safe JSON persistence for controlled embed proxy policy."""

    def __init__(self, data_dir: Path | str) -> None:
        self._path = Path(data_dir) / "embed-proxy-policy.json"
        self._lock = threading.Lock()
        self._state = self._load_locked()

    @staticmethod
    def _default_state() -> dict[str, Any]:
        return {
            "enabled": True,
            "allowPrivateLan": True,
            "allowedOrigins": [],
            "stripFrameHeaders": True,
            "updatedAt": "",
            "updatedBy": "system",
        }

    def _sanitize(self, raw: dict[str, Any]) -> dict[str, Any]:
        base = self._default_state()
        raw_origins = raw.get("allowedOrigins")
        origins: list[str] = []
        if isinstance(raw_origins, list):
            for entry in raw_origins:
                try:
                    norm = normalize_embed_origin(str(entry))
                except ValueError:
                    continue
                if norm not in origins:
                    origins.append(norm)
                if len(origins) >= MAX_ALLOWED_ORIGINS:
                    break
        return {
            "enabled": bool(raw.get("enabled", base["enabled"])),
            "allowPrivateLan": bool(raw.get("allowPrivateLan", base["allowPrivateLan"])),
            "allowedOrigins": origins,
            "stripFrameHeaders": bool(raw.get("stripFrameHeaders", base["stripFrameHeaders"])),
            "updatedAt": str(raw.get("updatedAt") or base["updatedAt"]),
            "updatedBy": str(raw.get("updatedBy") or base["updatedBy"])[:128],
        }

    def _load_locked(self) -> dict[str, Any]:
        if not self._path.exists():
            return self._default_state()
        try:
            loaded = json.loads(self._path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                return self._sanitize(loaded)
        except (OSError, ValueError):
            pass
        return self._default_state()

    def _persist_locked(self) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self._path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(self._state, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, self._path)

    def get(self) -> dict[str, Any]:
        with self._lock:
            return {**self._state, "allowedOrigins": list(self._state["allowedOrigins"])}

    def update(
        self,
        *,
        enabled: bool | None = None,
        allow_private_lan: bool | None = None,
        allowed_origins: list[str] | None = None,
        strip_frame_headers: bool | None = None,
        actor: str = "system",
    ) -> dict[str, Any]:
        with self._lock:
            candidate = dict(self._state)
            if enabled is not None:
                candidate["enabled"] = bool(enabled)
            if allow_private_lan is not None:
                candidate["allowPrivateLan"] = bool(allow_private_lan)
            if strip_frame_headers is not None:
                candidate["stripFrameHeaders"] = bool(strip_frame_headers)
            if allowed_origins is not None:
                validated: list[str] = []
                for entry in allowed_origins:
                    if not str(entry or "").strip():
                        continue
                    norm = normalize_embed_origin(str(entry))
                    if norm not in validated:
                        validated.append(norm)
                    if len(validated) >= MAX_ALLOWED_ORIGINS:
                        break
                candidate["allowedOrigins"] = validated
            candidate["updatedAt"] = _utc_now_iso()
            candidate["updatedBy"] = str(actor or "system")[:128]
            self._state = self._sanitize(candidate)
            self._persist_locked()
            return {**self._state, "allowedOrigins": list(self._state["allowedOrigins"])}


class EmbedProxyPolicyUpdateBody(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    enabled: bool | None = None
    allow_private_lan: bool | None = Field(default=None, alias="allowPrivateLan")
    allowed_origins: list[str] | None = Field(default=None, alias="allowedOrigins")
    strip_frame_headers: bool | None = Field(default=None, alias="stripFrameHeaders")


def create_embed_proxy_router(
    store: EmbedProxyPolicyStore,
    *,
    jwt_secret: str | None = None,
    authenticator: ApplianceAuthenticator | None = None,
    audit: ApplianceAudit | None = None,
    http_client_factory: Callable[[], httpx.AsyncClient] | None = None,
) -> APIRouter:
    auth = resolve_authenticator(jwt_secret=jwt_secret, authenticator=authenticator)
    require_auth = auth.dependency()
    require_operator = auth.operator_dependency()

    router = APIRouter(
        prefix="/api/appliance/embed-proxy",
        tags=["appliance", "embed-proxy"],
    )

    def _default_client() -> httpx.AsyncClient:
        return httpx.AsyncClient(
            timeout=httpx.Timeout(15.0, connect=5.0),
            follow_redirects=False,
        )

    client_factory = http_client_factory or _default_client

    @router.get("/selftest")
    async def embed_proxy_selftest() -> Response:
        """Built-in loopback target intentionally guarded with DENY/frame-ancestors."""
        doc = """<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>Echo OS 同源代理网关 · 穿透验证成功</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 28px; background: #0f172a; color: #f8fafc; }
    .card { max-width: 560px; margin: 0 auto; border-radius: 16px; border: 1px solid rgba(16, 185, 129, 0.45); background: rgba(16, 185, 129, 0.12); padding: 20px 24px; }
    h1 { margin: 0 0 8px; font-size: 18px; color: #34d399; }
    p { margin: 0; font-size: 13px; line-height: 1.6; color: #cbd5e1; }
    code { background: rgba(15, 23, 42, 0.65); padding: 2px 6px; border-radius: 6px; font-size: 12px; color: #93c5fd; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Echo OS 同源代理网关 · 穿透验证成功</h1>
    <p>上游原始响应已设置 <code>X-Frame-Options: DENY</code> 与 <code>Content-Security-Policy: frame-ancestors 'none'</code>；当前经由受控代理网关剥离防嵌套头并注入安全上下文后，已在桌面窗口内无报错渲染。</p>
  </div>
</body>
</html>"""
        return Response(
            content=doc,
            media_type="text/html; charset=utf-8",
            headers={
                "X-Frame-Options": "DENY",
                "Content-Security-Policy": "default-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
                "Cache-Control": "no-store",
            },
        )

    @router.get("/policy", dependencies=[Depends(require_auth)])
    async def get_embed_proxy_policy() -> dict[str, Any]:
        return {
            **store.get(),
            "ssrfProtection": "strict-metadata-blocked",
        }

    @router.put("/policy")
    async def update_embed_proxy_policy(
        request: Request,
        body: EmbedProxyPolicyUpdateBody,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        _ = request
        try:
            updated = store.update(
                enabled=body.enabled,
                allow_private_lan=body.allow_private_lan,
                allowed_origins=body.allowed_origins,
                strip_frame_headers=body.strip_frame_headers,
                actor=actor,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        if audit is not None:
            try:
                audit.record(
                    actor=actor,
                    action="embed_proxy.policy.update",
                    target="embed-proxy",
                    outcome="succeeded",
                    metadata={
                        "enabled": updated["enabled"],
                        "allowPrivateLan": updated["allowPrivateLan"],
                        "allowedOriginsCount": len(updated["allowedOrigins"]),
                    },
                )
            except (OSError, AuditIntegrityError) as exc:
                raise HTTPException(status_code=503, detail="appliance audit unavailable") from exc
        return {
            **updated,
            "ssrfProtection": "strict-metadata-blocked",
        }

    @router.get("/fetch", dependencies=[Depends(require_auth)])
    async def fetch_proxied_embed(
        url: str = Query(..., min_length=1, max_length=2048),
    ) -> Response:
        policy = store.get()
        if not policy["enabled"]:
            raise HTTPException(status_code=503, detail="embed proxy disabled")

        try:
            current_url = validate_embed_target_url(url, policy)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc

        async with client_factory() as client:
            upstream: httpx.Response | None = None
            for _hop in range(MAX_REDIRECT_HOPS + 1):
                try:
                    upstream = await client.get(
                        current_url,
                        headers={
                            "User-Agent": "Echo-OS-Embed-Proxy/1.0",
                            "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
                        },
                    )
                except httpx.HTTPError as exc:
                    raise HTTPException(status_code=502, detail=f"upstream fetch failed: {exc}") from exc

                if upstream.status_code in {301, 302, 303, 307, 308}:
                    location = upstream.headers.get("location", "").strip()
                    if not location:
                        raise HTTPException(status_code=502, detail="redirect missing location")
                    if _hop >= MAX_REDIRECT_HOPS:
                        raise HTTPException(status_code=502, detail="too many upstream redirects")
                    next_url = urljoin(current_url, location)
                    try:
                        current_url = validate_embed_target_url(next_url, policy)
                    except ValueError as exc:
                        raise HTTPException(status_code=400, detail=str(exc)) from exc
                    except PermissionError as exc:
                        raise HTTPException(status_code=403, detail=str(exc)) from exc
                    continue
                break

        assert upstream is not None
        raw_bytes = upstream.content
        if len(raw_bytes) > MAX_PROXY_BODY_BYTES:
            raise HTTPException(status_code=502, detail="upstream payload exceeds 10MB limit")

        content_type = upstream.headers.get("content-type", "application/octet-stream")
        strip_headers = bool(policy.get("stripFrameHeaders", True))

        resp_headers: dict[str, str] = {}
        csp_seen = False
        for key, value in upstream.headers.items():
            lowered = key.casefold()
            if lowered in _HOP_BY_HOP_HEADERS:
                continue
            if strip_headers and lowered in {
                "x-frame-options",
                "content-security-policy-report-only",
            }:
                continue
            if lowered == "content-security-policy":
                csp_seen = True
                if strip_headers:
                    resp_headers["Content-Security-Policy"] = strip_csp_frame_ancestors(value)
                else:
                    resp_headers["Content-Security-Policy"] = value
                continue
            if lowered == "content-type":
                continue
            resp_headers[key] = value

        if strip_headers and not csp_seen:
            resp_headers["Content-Security-Policy"] = "frame-ancestors 'self'"
        resp_headers["X-Frame-Options"] = "SAMEORIGIN"
        resp_headers["X-Echo-Embed-Proxy"] = "active"
        resp_headers["Cache-Control"] = "no-store"

        body = raw_bytes
        if "text/html" in content_type.casefold():
            charset = _extract_charset(content_type)
            body = inject_base_href(raw_bytes, str(upstream.url or current_url), charset=charset)

        return Response(
            content=body,
            status_code=upstream.status_code,
            media_type=content_type,
            headers=resp_headers,
        )

    return router
