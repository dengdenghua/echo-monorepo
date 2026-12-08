"""SSRF protection, retry-aware HTTP helpers, and metadata cache key normalization for Cinema sources."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import ipaddress
import re
import socket
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx

DEFAULT_TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p"
DEFAULT_TMDB_API_BASE = "https://api.themoviedb.org/3"


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


_BLOCKED_METADATA_HOSTS = frozenset({"metadata.google.internal", "metadata.goog", "169.254.169.254"})
_TUN_FAKE_IP_NET = ipaddress.ip_network("198.18.0.0/15")


def _assert_ip_allowed(
    ip: ipaddress.IPv4Address | ipaddress.IPv6Address,
    *,
    require_public: bool,
    allow_tun_fake_ip: bool = False,
) -> None:
    if ip.is_link_local or ip.is_unspecified or ip.is_multicast:
        raise ValueError("不支持链路本地或保留网段地址")
    if require_public and (ip.is_private or ip.is_loopback or ip.is_reserved):
        if allow_tun_fake_ip and isinstance(ip, ipaddress.IPv4Address) and ip in _TUN_FAKE_IP_NET:
            return
        raise ValueError("禁止访问内网或本地保留地址")


def validate_remote_url(raw_url: str, *, require_public: bool = False) -> str:
    """Validate HTTP/HTTPS remote media URL while blocking SSRF targets."""
    cleaned = (raw_url or "").strip()
    if not cleaned:
        raise ValueError("服务器地址不能为空")
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in {"http", "https"}:
        raise ValueError("仅支持 http 或 https 协议地址")
    host = (parsed.hostname or "").strip().lower()
    if not host:
        raise ValueError("服务器地址缺少有效主机名")

    if host in _BLOCKED_METADATA_HOSTS:
        raise ValueError("禁止访问云元数据服务地址")
    if require_public and (host == "localhost" or host.endswith(".localhost")):
        raise ValueError("禁止访问本地回环地址")

    literal_ip: ipaddress.IPv4Address | ipaddress.IPv6Address | None = None
    try:
        literal_ip = ipaddress.ip_address(host)
    except ValueError:
        literal_ip = None

    if literal_ip is not None:
        _assert_ip_allowed(literal_ip, require_public=require_public)
    else:
        try:
            addr_infos = socket.getaddrinfo(host, None)
        except OSError:
            addr_infos = []
        for info in addr_infos:
            sockaddr = info[4]
            if not sockaddr:
                continue
            raw_ip = str(sockaddr[0]).split("%", 1)[0]
            try:
                resolved_ip = ipaddress.ip_address(raw_ip)
            except ValueError:
                continue
            _assert_ip_allowed(
                resolved_ip,
                require_public=require_public,
                allow_tun_fake_ip=True,
            )

    return cleaned.rstrip("/")


def validate_httpx_redirect_response(resp: httpx.Response, *, require_public: bool = False) -> None:
    """Reject HTTP 3xx redirects pointing to disallowed SSRF destinations."""
    if 300 <= resp.status_code < 400:
        loc = resp.headers.get("location")
        if loc:
            validate_remote_url(urljoin(str(resp.url), loc), require_public=require_public)


def validate_response_history(resp: httpx.Response, *, require_public: bool = False) -> None:
    """Validate every redirect hop and the final response URL against SSRF policy."""
    for hist in getattr(resp, "history", []) or []:
        validate_httpx_redirect_response(hist, require_public=require_public)
    if getattr(resp, "url", None) is not None:
        validate_remote_url(str(resp.url), require_public=require_public)


def _parse_retry_after_seconds(header_val: str | None, *, cap: float = 3.0) -> float:
    if not header_val:
        return 0.5
    try:
        return max(0.05, min(cap, float(header_val.strip())))
    except ValueError:
        return 0.5


async def http_get_respecting_429(
    client: httpx.AsyncClient,
    url: str,
    *,
    max_retry_wait: float = 3.0,
    **kwargs: Any,
) -> httpx.Response:
    """Issue GET and perform a single bounded sleep + retry when upstream responds with HTTP 429."""
    resp = await client.get(url, **kwargs)
    if resp.status_code == 429:
        delay = _parse_retry_after_seconds(resp.headers.get("Retry-After"), cap=max_retry_wait)
        await asyncio.sleep(delay)
        resp = await client.get(url, **kwargs)
    return resp


def normalize_cache_key(media_type: str, title: str, year: int | None = None, tmdb_id: str | None = None) -> str:
    """Build deterministic cache key for TMDB metadata lookups."""
    if tmdb_id:
        kind = "tv" if media_type == "series" else "movie"
        return f"tmdb:{kind}:{tmdb_id}"
    kind = "tv" if media_type in {"series", "episode", "tv"} else "movie"
    slug = re.sub(r"[\W_]+", " ", (title or "").lower()).strip()
    return f"{kind}:{slug}:{year or ''}"


__all__ = [
    "DEFAULT_TMDB_API_BASE",
    "DEFAULT_TMDB_IMAGE_BASE",
    "_BLOCKED_METADATA_HOSTS",
    "_TUN_FAKE_IP_NET",
    "_assert_ip_allowed",
    "_parse_retry_after_seconds",
    "_utc_now_iso",
    "http_get_respecting_429",
    "normalize_cache_key",
    "validate_httpx_redirect_response",
    "validate_remote_url",
    "validate_response_history",
]
