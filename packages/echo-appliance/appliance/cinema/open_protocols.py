"""Open media protocol connectors: Kodi-style M3U/M3U8 IPTV playlists and Stremio Addon protocol."""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import quote, urljoin, urlparse

import httpx

from .plugins import _OPEN_CINEMA_CATALOG
from .sources import validate_remote_url

_EXTINF_ATTR_RE = re.compile(r'([a-zA-Z0-9_-]+)="([^"]*)"')
_EXT_TAG_URI_RE = re.compile(r'URI="([^"]+)"')
_YEAR_4_RE = re.compile(r"((?:19|20)\d{2})")

_HLS_REWRITE_PREFIXES = (
    "#EXT-X-KEY:",
    "#EXT-X-MEDIA:",
    "#EXT-X-MAP:",
    "#EXT-X-I-FRAME-STREAM-INF:",
    "#EXT-X-SESSION-DATA:",
    "#EXT-X-SESSION-KEY:",
)


def _split_extinf_title(meta_line: str) -> tuple[dict[str, str], str]:
    """Parse ``#EXTINF:-1 key="val",Channel Title`` without breaking on commas inside quotes."""
    after_prefix = meta_line[len("#EXTINF:") :] if meta_line.startswith("#EXTINF:") else meta_line
    in_quotes = False
    comma_idx = -1
    for i, ch in enumerate(after_prefix):
        if ch == '"':
            in_quotes = not in_quotes
        elif ch == "," and not in_quotes:
            comma_idx = i
            break
    header_part = after_prefix[:comma_idx] if comma_idx >= 0 else after_prefix
    title_part = after_prefix[comma_idx + 1 :].strip() if comma_idx >= 0 else ""
    attrs = {k.lower(): v.strip() for k, v in _EXTINF_ATTR_RE.findall(header_part)}
    return attrs, title_part


def _safe_http_url(raw_url: str | None) -> str | None:
    if not raw_url:
        return None
    try:
        return validate_remote_url(raw_url)
    except ValueError:
        return None


def _prefer_relative_local_asset(url: str | None) -> str | None:
    """Keep local ECHO cinema SVG/stream paths relative so browser proxies send cookies uniformly."""
    if not url:
        return None
    parsed = urlparse(url)
    if (parsed.hostname or "").lower() in {"127.0.0.1", "localhost", "testserver"} and parsed.path.startswith(
        (
            "/api/appliance/cinema/open-art/",
            "/api/appliance/cinema/open-stream/",
            "/api/appliance/cinema/channel-art/",
            "/api/appliance/cinema/art-proxy",
        )
    ):
        return f"{parsed.path}?{parsed.query}" if parsed.query else parsed.path
    return url


def _is_hls_url(url: str) -> bool:
    path = (urlparse(url).path or "").lower()
    return path.endswith(".m3u8") or ".m3u8" in url.lower()


def _extract_iptv_badges(title: str, group: str, stream_url: str) -> list[str]:
    badges: list[str] = ["直播"]
    if _is_hls_url(stream_url):
        badges.append("HLS")
    hay = f"{title} {group}".upper()
    if any(tok in hay for tok in ("4K", "2160P", "UHD")):
        badges.append("4K")
    elif any(tok in hay for tok in ("1080P", "FHD", "超清", "高清")):
        badges.append("1080P")
    elif any(tok in hay for tok in ("720P", "HD")):
        badges.append("720P")
    if "HDR" in hay or "HLG" in hay:
        badges.append("HDR")
    return badges


def parse_m3u_playlist(
    text: str,
    *,
    source_id: str,
    source_name: str,
    max_items: int = 200,
    ffmpeg_available: bool = False,
) -> list[dict[str, Any]]:
    """Parse M3U/M3U8 playlist text into unified CinemaItem dictionaries."""
    items: list[dict[str, Any]] = []
    pending_attrs: dict[str, str] | None = None
    pending_title = ""
    pending_group = ""

    for raw_line in (text or "").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        upper = line.upper()
        if upper.startswith("#EXTM3U"):
            continue
        if upper.startswith("#EXTINF:"):
            attrs, title = _split_extinf_title(line)
            pending_attrs = attrs
            pending_title = title or attrs.get("tvg-name") or attrs.get("tvg-id") or ""
            pending_group = attrs.get("group-title") or ""
            continue
        if upper.startswith("#EXTGRP:"):
            grp = line.split(":", 1)[1].strip()
            if grp and not pending_group:
                pending_group = grp
            continue
        if line.startswith("#"):
            # Safely ignore #EXTVLCOPT, #KODIPROP, and other directive lines.
            continue

        validated_stream = _safe_http_url(line)
        if not validated_stream:
            pending_attrs = None
            pending_title = ""
            pending_group = ""
            continue

        idx = len(items) + 1
        attrs = pending_attrs or {}
        title = (
            pending_title
            or attrs.get("tvg-name")
            or attrs.get("tvg-id")
            or f"频道 {idx}"
        )
        group = pending_group or attrs.get("group-title") or ""
        logo = (
            _prefer_relative_local_asset(_safe_http_url(attrs.get("tvg-logo")))
            or "/api/appliance/cinema/channel-art/iptv_default"
        )
        quoted_stream = quote(validated_stream, safe="")
        badges = _extract_iptv_badges(title, group, validated_stream)

        items.append(
            {
                "id": f"iptv:{source_id}:{idx}",
                "remote_item_id": attrs.get("tvg-id") or str(idx),
                "source_id": source_id,
                "source_kind": "iptv",
                "source_name": source_name,
                "media_type": "movie",
                "is_live": True,
                "structured": True,
                "title": title,
                "original_title": attrs.get("tvg-name") or None,
                "overview": f"来自「{source_name}」· {group or 'IPTV 直播/点播源'}",
                "tagline": group or "IPTV 直播频道",
                "year": None,
                "rating": None,
                "runtime_minutes": None,
                "genres": [group] if group else ["直播频道"],
                "directors": [],
                "cast": [],
                "tmdb_id": None,
                "badges": badges,
                "poster_url": logo,
                "backdrop_url": logo,
                "stream_url": f"/api/appliance/cinema/proxy/iptv/{quote(source_id, safe='')}?url={quoted_stream}",
                "fallback_stream_url": (
                    f"/api/appliance/cinema/proxy/iptv-remux/{quote(source_id, safe='')}?url={quoted_stream}"
                    if ffmpeg_available
                    else None
                ),
                "subtitles": [],
                "duration_seconds": 0,
                "resume_seconds": 0,
                "episode_count": 1,
                "episodes": [],
            }
        )
        pending_attrs = None
        pending_title = ""
        pending_group = ""
        if len(items) >= max_items:
            break

    return items


def rewrite_m3u8_playlist(content: str, *, base_url: str, source_id: str) -> str:
    """Rewrite HLS M3U8 playlist segment, variant, and key URIs through ECHO's CORS-safe IPTV proxy."""
    encoded_sid = quote(source_id, safe="")

    def _to_proxy(raw_uri: str) -> str:
        resolved = urljoin(base_url, raw_uri.strip())
        safe_uri = _safe_http_url(resolved)
        if not safe_uri:
            return ""
        return f"/api/appliance/cinema/proxy/iptv/{encoded_sid}?url={quote(safe_uri, safe='')}"

    rewritten: list[str] = []
    for raw_line in (content or "").splitlines():
        stripped = raw_line.strip()
        if not stripped:
            rewritten.append(raw_line)
            continue
        if stripped.startswith("#"):
            upper = stripped.upper()
            if any(upper.startswith(prefix) for prefix in _HLS_REWRITE_PREFIXES) and 'URI="' in stripped:
                rewritten.append(
                    _EXT_TAG_URI_RE.sub(lambda m: f'URI="{_to_proxy(m.group(1))}"', raw_line)
                )
            else:
                rewritten.append(raw_line)
            continue
        proxied = _to_proxy(stripped)
        if proxied:
            rewritten.append(proxied)
        else:
            rewritten.append("# blocked unsafe URI")
    return "\n".join(rewritten)


def extract_m3u8_target_urls(content: str, *, base_url: str) -> list[str]:
    """Extract resolved HTTP(S) segment, variant, and key URIs referenced by an M3U8 playlist."""
    urls: list[str] = []
    for raw_line in (content or "").splitlines():
        stripped = raw_line.strip()
        if not stripped:
            continue
        if stripped.startswith("#"):
            upper = stripped.upper()
            if any(upper.startswith(prefix) for prefix in _HLS_REWRITE_PREFIXES) and 'URI="' in stripped:
                for m in _EXT_TAG_URI_RE.finditer(raw_line):
                    safe_uri = _safe_http_url(urljoin(base_url, m.group(1).strip()))
                    if safe_uri:
                        urls.append(safe_uri)
            continue
        safe_uri = _safe_http_url(urljoin(base_url, stripped))
        if safe_uri:
            urls.append(safe_uri)
    return urls


async def iptv_test_connection(
    source: dict[str, Any],
    client: httpx.AsyncClient,
) -> dict[str, Any]:
    """Fetch and validate an M3U/M3U8 IPTV playlist source."""
    url = validate_remote_url(str(source.get("url") or ""))
    resp = await client.get(url)
    resp.raise_for_status()
    text = resp.text or ""
    if "#EXTM3U" not in text.upper() and "#EXTINF" not in text.upper() and not _is_hls_url(url):
        raise ValueError("该地址返回内容不是有效的 M3U / M3U8 播放列表")
    items = parse_m3u_playlist(
        text,
        source_id=str(source.get("id") or "test"),
        source_name=str(source.get("name") or "IPTV 直播源"),
        max_items=50,
    )
    if not items and _is_hls_url(url):
        # Single direct HLS M3U8 stream URL is also valid.
        return {
            "ok": True,
            "kind": "iptv",
            "server_name": source.get("name") or "HLS 直播流",
            "channels_count": 1,
        }
    return {
        "ok": True,
        "kind": "iptv",
        "server_name": source.get("name") or "IPTV 订阅源",
        "channels_count": len(items),
    }


async def iptv_fetch_catalog_items(
    source: dict[str, Any],
    client: httpx.AsyncClient,
    *,
    ffmpeg_available: bool = False,
) -> list[dict[str, Any]]:
    """Fetch an M3U/M3U8 playlist (or direct HLS channel) and return CinemaItems."""
    url = validate_remote_url(str(source.get("url") or ""))
    source_id = str(source["id"])
    source_name = str(source.get("name") or "IPTV 订阅源")
    resp = await client.get(url)
    resp.raise_for_status()
    text = resp.text or ""
    if "#EXT-X-TARGETDURATION" in text.upper() or "#EXT-X-STREAM-INF" in text.upper():
        # URL points directly to a single playable M3U8 channel/VOD stream.
        quoted = quote(url, safe="")
        return [
            {
                "id": f"iptv:{source_id}:1",
                "remote_item_id": "1",
                "source_id": source_id,
                "source_kind": "iptv",
                "source_name": source_name,
                "media_type": "movie",
                "is_live": True,
                "structured": True,
                "title": source_name,
                "original_title": None,
                "overview": f"HLS 直播/点播流 · {url}",
                "tagline": "HLS 直接流",
                "year": None,
                "rating": None,
                "runtime_minutes": None,
                "genres": ["直播频道"],
                "directors": [],
                "cast": [],
                "tmdb_id": None,
                "badges": ["直播", "HLS"],
                "poster_url": "/api/appliance/cinema/channel-art/iptv_default",
                "backdrop_url": "/api/appliance/cinema/channel-art/iptv_default",
                "stream_url": f"/api/appliance/cinema/proxy/iptv/{quote(source_id, safe='')}?url={quoted}",
                "fallback_stream_url": (
                    f"/api/appliance/cinema/proxy/iptv-remux/{quote(source_id, safe='')}?url={quoted}"
                    if ffmpeg_available
                    else None
                ),
                "subtitles": [],
                "duration_seconds": 0,
                "resume_seconds": 0,
                "episode_count": 1,
                "episodes": [],
            }
        ]
    return parse_m3u_playlist(
        text,
        source_id=source_id,
        source_name=source_name,
        ffmpeg_available=ffmpeg_available,
    )


def render_demo_iptv_m3u(base_origin: str) -> str:
    """Render a local open-licensed #EXTM3U demonstration playlist for zero-config verification."""
    origin = (base_origin or "http://127.0.0.1:8000").rstrip("/")
    lines = ["#EXTM3U"]
    for raw in _OPEN_CINEMA_CATALOG[:4]:
        slug = raw["slug"]
        title = raw["title"]
        badge_hint = " 4K" if "4K" in raw.get("badges", []) else " 1080P"
        raw_poster = str(raw.get("poster_url") or "")
        logo = f"{origin}{raw_poster}" if raw_poster.startswith("/") else (raw_poster or f"{origin}/api/appliance/cinema/open-art/{slug}?kind=poster")
        stream = f"{origin}/api/appliance/cinema/open-stream/{slug}"
        lines.append(
            f'#EXTINF:-1 tvg-id="{slug}" tvg-name="{title}" tvg-logo="{logo}" '
            f'group-title="开源 4K 示范频道",{title}（{badge_hint.strip()} 示范台）'
        )
        lines.append(stream)
    return "\n".join(lines) + "\n"


# ---------------------------------------------------------------------------
# Stremio Addon Protocol (manifest.json / catalog / meta / stream)
# ---------------------------------------------------------------------------


def normalize_stremio_base_url(raw_url: str) -> str:
    """Validate Stremio addon URL and normalize to its base endpoint (without /manifest.json)."""
    cleaned = validate_remote_url(raw_url)
    if cleaned.lower().endswith("/manifest.json"):
        cleaned = cleaned[: -len("/manifest.json")]
    return cleaned.rstrip("/")


def _parse_year(raw: Any) -> int | None:
    if raw is None:
        return None
    m = _YEAR_4_RE.search(str(raw))
    return int(m.group(1)) if m else None


def _parse_rating(raw: Any) -> float | None:
    if raw is None or raw == "":
        return None
    try:
        val = float(raw)
        return round(val, 1) if 0 < val <= 10 else None
    except (TypeError, ValueError):
        return None


async def stremio_test_connection(
    source: dict[str, Any],
    client: httpx.AsyncClient,
) -> dict[str, Any]:
    """Fetch ``{base}/manifest.json`` and verify standard Stremio Addon metadata."""
    base = normalize_stremio_base_url(str(source.get("url") or ""))
    resp = await client.get(f"{base}/manifest.json")
    resp.raise_for_status()
    manifest = resp.json() or {}
    if not isinstance(manifest, dict) or not manifest.get("id") or not manifest.get("name"):
        raise ValueError("该地址未返回有效的 Stremio manifest.json（缺少 id 或 name）")
    catalogs = manifest.get("catalogs") if isinstance(manifest.get("catalogs"), list) else []
    return {
        "ok": True,
        "kind": "stremio",
        "server_name": str(manifest["name"]),
        "version": str(manifest.get("version") or ""),
        "catalogs_count": len(catalogs),
        "types": manifest.get("types") or [],
    }


async def stremio_fetch_catalog_items(
    source: dict[str, Any],
    client: httpx.AsyncClient,
    max_items: int = 60,
) -> list[dict[str, Any]]:
    """Load catalog items from up to 3 browseable Stremio addon catalogs."""
    base = normalize_stremio_base_url(str(source.get("url") or ""))
    source_id = str(source["id"])
    source_name = str(source.get("name") or "Stremio 插件")
    manifest_resp = await client.get(f"{base}/manifest.json")
    manifest_resp.raise_for_status()
    manifest = manifest_resp.json() or {}
    catalogs = manifest.get("catalogs") if isinstance(manifest.get("catalogs"), list) else []

    browseable: list[dict[str, Any]] = []
    for cat in catalogs:
        if not isinstance(cat, dict) or not cat.get("type") or not cat.get("id"):
            continue
        extras = cat.get("extra") if isinstance(cat.get("extra"), list) else []
        if any(isinstance(ex, dict) and ex.get("isRequired") for ex in extras):
            continue
        browseable.append(cat)
        if len(browseable) >= 3:
            break

    items: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for cat in browseable:
        stremio_type = str(cat["type"]).strip()
        cat_id = str(cat["id"]).strip()
        try:
            cat_resp = await client.get(
                f"{base}/catalog/{quote(stremio_type, safe='')}/{quote(cat_id, safe='')}.json"
            )
            cat_resp.raise_for_status()
            metas = (cat_resp.json() or {}).get("metas") or []
        except Exception:  # noqa: BLE001
            continue

        for meta in metas:
            if not isinstance(meta, dict):
                continue
            meta_id = str(meta.get("id") or "").strip()
            title = str(meta.get("name") or meta.get("title") or "").strip()
            if not meta_id or not title:
                continue
            media_type = "series" if stremio_type == "series" else "movie"
            unified_id = f"stremio:{source_id}:{media_type}:{meta_id}"
            if unified_id in seen_ids:
                continue
            seen_ids.add(unified_id)

            poster = (
                _prefer_relative_local_asset(_safe_http_url(meta.get("poster")))
                or "/api/appliance/cinema/channel-art/stremio_default"
            )
            backdrop = _prefer_relative_local_asset(_safe_http_url(meta.get("background"))) or poster
            genres = [str(g) for g in (meta.get("genres") or []) if g]

            items.append(
                {
                    "id": unified_id,
                    "remote_item_id": f"{stremio_type}:{meta_id}",
                    "source_id": source_id,
                    "source_kind": "stremio",
                    "source_name": source_name,
                    "media_type": media_type,
                    "structured": True,
                    "title": title,
                    "original_title": None,
                    "overview": str(meta.get("description") or ""),
                    "tagline": str(cat.get("name") or manifest.get("name") or "Stremio 插件"),
                    "year": _parse_year(meta.get("releaseInfo") or meta.get("year")),
                    "rating": _parse_rating(meta.get("imdbRating")),
                    "runtime_minutes": None,
                    "genres": genres,
                    "directors": [str(d) for d in (meta.get("director") or []) if d]
                    if isinstance(meta.get("director"), list)
                    else [],
                    "cast": [
                        {"name": str(c), "role": "主演"}
                        for c in (meta.get("cast") or [])[:8]
                        if c
                    ],
                    "imdb_id": str(meta.get("imdb_id") or (meta_id if meta_id.startswith("tt") else "") or "").strip() or None,
                    "tmdb_id": str(meta.get("tmdb_id") or "").strip() or None,
                    "badges": ["Stremio 插件"],
                    "poster_url": poster,
                    "backdrop_url": backdrop,
                    "stream_url": None,
                    "fallback_stream_url": None,
                    "subtitles": [],
                    "duration_seconds": 0,
                    "resume_seconds": 0,
                    "episode_count": 0 if media_type == "series" else 1,
                    "episodes": [],
                }
            )
            if len(items) >= max_items:
                return items
    return items


async def stremio_fetch_meta(
    source: dict[str, Any],
    media_type: str,
    item_id: str,
    client: httpx.AsyncClient,
) -> dict[str, Any]:
    """Fetch ``{base}/meta/{media_type}/{item_id}.json`` and extract normalized episodes."""
    base = normalize_stremio_base_url(str(source.get("url") or ""))
    source_id = str(source["id"])
    clean_type = "series" if media_type == "series" else "movie"
    resp = await client.get(f"{base}/meta/{clean_type}/{quote(item_id, safe='')}.json")
    resp.raise_for_status()
    meta = (resp.json() or {}).get("meta") or {}

    episodes: list[dict[str, Any]] = []
    videos = meta.get("videos") if isinstance(meta.get("videos"), list) else []
    for vid in videos:
        if not isinstance(vid, dict) or not vid.get("id"):
            continue
        vid_id = str(vid["id"])
        season = int(vid.get("season") or 1)
        episode_num = int(vid.get("episode") or vid.get("number") or (len(episodes) + 1))
        episodes.append(
            {
                "id": f"stremio:{source_id}:ep:{vid_id}",
                "remote_item_id": vid_id,
                "source_id": source_id,
                "season": season,
                "episode": episode_num,
                "code": f"S{season:02d}E{episode_num:02d}",
                "title": str(vid.get("title") or vid.get("name") or f"第 {episode_num} 集"),
                "overview": str(vid.get("overview") or ""),
                "badges": ["Stremio"],
                "duration_seconds": 0,
                "resume_seconds": 0,
                "still_url": _safe_http_url(vid.get("thumbnail")),
                "stream_url": "",
                "fallback_stream_url": None,
                "subtitles": [],
            }
        )
    episodes.sort(key=lambda e: (e["season"], e["episode"], e["id"]))
    return {
        "title": str(meta.get("name") or ""),
        "overview": str(meta.get("description") or ""),
        "poster_url": _safe_http_url(meta.get("poster")),
        "backdrop_url": _safe_http_url(meta.get("background")),
        "year": _parse_year(meta.get("releaseInfo") or meta.get("year")),
        "rating": _parse_rating(meta.get("imdbRating")),
        "imdb_id": str(meta.get("imdb_id") or (item_id if item_id.startswith("tt") else "") or "").strip() or None,
        "genres": [str(g) for g in (meta.get("genres") or []) if g],
        "episodes": episodes,
    }


async def stremio_fetch_streams(
    source: dict[str, Any],
    media_type: str,
    item_id: str,
    client: httpx.AsyncClient,
) -> list[dict[str, Any]]:
    """Fetch playable HTTP(S)/HLS and safe external streams from a Stremio addon."""
    base = normalize_stremio_base_url(str(source.get("url") or ""))
    clean_type = "series" if media_type == "series" else "movie"
    resp = await client.get(f"{base}/stream/{clean_type}/{quote(item_id, safe='')}.json")
    resp.raise_for_status()
    raw_streams = (resp.json() or {}).get("streams") or []

    results: list[dict[str, Any]] = []
    for entry in raw_streams:
        if not isinstance(entry, dict):
            continue
        direct_url = _prefer_relative_local_asset(_safe_http_url(entry.get("url")))
        external_url = _safe_http_url(entry.get("externalUrl"))
        if not direct_url and not external_url:
            continue
        results.append(
            {
                "name": str(entry.get("name") or entry.get("title") or "Stremio 流"),
                "title": str(entry.get("title") or entry.get("description") or entry.get("name") or "点击播放"),
                "url": direct_url,
                "external_url": external_url,
                "is_hls": bool(direct_url and _is_hls_url(direct_url)),
            }
        )
    return results


# ---------------------------------------------------------------------------
# Built-in Demo Stremio Addon Payload Builders (Open Showcase)
# ---------------------------------------------------------------------------


def build_demo_stremio_manifest() -> dict[str, Any]:
    """Return a spec-compliant Stremio Addon manifest for ECHO's open showcase."""
    return {
        "id": "org.echo.cinema.demo",
        "version": "1.0.0",
        "name": "ECHO 开源示范 Stremio 插件",
        "description": "符合 Stremio Addon 标准协议的本地开源 4K 示范插件，内置 manifest / catalog / meta / stream 四段式接口。",
        "resources": ["catalog", "meta", "stream"],
        "types": ["movie"],
        "idPrefixes": ["echo:"],
        "catalogs": [
            {
                "type": "movie",
                "id": "echo-open-cinema",
                "name": "ECHO 4K 示范影院",
            }
        ],
    }


def _find_demo_entry(item_id: str) -> dict[str, Any] | None:
    slug = item_id[5:] if item_id.startswith("echo:") else item_id
    for entry in _OPEN_CINEMA_CATALOG:
        if entry["slug"] == slug:
            return entry
    return None


def build_demo_stremio_catalog(
    media_type: str,
    catalog_id: str,
    base_origin: str = "",
) -> dict[str, Any]:
    """Return Stremio ``catalog`` response backed by open showcase films."""
    if media_type != "movie" or catalog_id != "echo-open-cinema":
        return {"metas": []}
    origin = (base_origin or "").rstrip("/")
    metas: list[dict[str, Any]] = []
    for entry in _OPEN_CINEMA_CATALOG:
        poster = entry["poster_url"]
        backdrop = entry["backdrop_url"]
        if origin and poster.startswith("/"):
            poster = f"{origin}{poster}"
        if origin and backdrop.startswith("/"):
            backdrop = f"{origin}{backdrop}"
        metas.append(
            {
                "id": f"echo:{entry['slug']}",
                "type": "movie",
                "name": entry["title"],
                "releaseInfo": str(entry["year"]),
                "imdbRating": str(entry["rating"]),
                "genres": list(entry["genres"]),
                "description": entry["overview"],
                "poster": poster,
                "background": backdrop,
            }
        )
    return {"metas": metas}


def build_demo_stremio_meta(
    media_type: str,
    item_id: str,
    base_origin: str = "",
) -> dict[str, Any]:
    """Return Stremio ``meta`` response for a showcase item."""
    if media_type != "movie":
        return {"meta": {}}
    entry = _find_demo_entry(item_id)
    if not entry:
        return {"meta": {}}
    origin = (base_origin or "").rstrip("/")
    poster = entry["poster_url"]
    backdrop = entry["backdrop_url"]
    if origin and poster.startswith("/"):
        poster = f"{origin}{poster}"
    if origin and backdrop.startswith("/"):
        backdrop = f"{origin}{backdrop}"
    return {
        "meta": {
            "id": f"echo:{entry['slug']}",
            "type": "movie",
            "name": entry["title"],
            "releaseInfo": str(entry["year"]),
            "imdbRating": str(entry["rating"]),
            "genres": list(entry["genres"]),
            "director": list(entry["directors"]),
            "cast": [c["name"] for c in entry["cast"]],
            "description": entry["overview"],
            "poster": poster,
            "background": backdrop,
        }
    }


def build_demo_stremio_streams(
    media_type: str,
    item_id: str,
    base_origin: str = "",
) -> dict[str, Any]:
    """Return Stremio ``stream`` response for a showcase item."""
    if media_type != "movie":
        return {"streams": []}
    entry = _find_demo_entry(item_id)
    if not entry:
        return {"streams": []}
    origin = (base_origin or "").rstrip("/")
    stream_url = entry["stream_url"]
    if origin and stream_url.startswith("/"):
        stream_url = f"{origin}{stream_url}"
    badges_label = " · ".join(entry.get("badges") or ["HD"])
    return {
        "streams": [
            {
                "name": f"ECHO 直连 · {badges_label}",
                "title": f"{entry['title']} ({entry['original_title']}) · 开源示范直连流",
                "url": stream_url,
            }
        ]
    }
