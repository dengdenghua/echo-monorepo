"""Remote media connectors (Emby/Jellyfin, WebDAV/Alist), TMDB scraper, and Cinema state store."""

from __future__ import annotations

from pathlib import PurePosixPath
from typing import Any
from urllib.parse import quote, unquote, urlsplit
import xml.etree.ElementTree as ET

import httpx

from .emby_connector import (
    _EMBY_AUTH_CACHE,
    _EMBY_AUTH_CACHE_TTL_SECONDS,
    _EMBY_AUTH_LOCK,
    _emby_auth_cache_key,
    _emby_badges_for_item,
    _emby_headers,
    _emby_subtitles_for_item,
    _ticks_to_seconds,
    emby_authenticate,
    emby_fetch_catalog_items,
    emby_fetch_series_episodes,
    emby_report_progress,
    emby_request_with_auth,
    emby_sync_catalog_items,
    invalidate_emby_auth_cache,
    jellyfin_quick_connect_initiate,
    jellyfin_quick_connect_poll,
)
from .parser import (
    SUBTITLE_EXTENSIONS,
    VIDEO_EXTENSIONS,
    parse_media_filename,
    subtitle_lang_from_filename,
)
from .source_security import (
    DEFAULT_TMDB_API_BASE,
    DEFAULT_TMDB_IMAGE_BASE,
    _BLOCKED_METADATA_HOSTS,
    _TUN_FAKE_IP_NET,
    _assert_ip_allowed,
    _parse_retry_after_seconds,
    _utc_now_iso,
    http_get_respecting_429,
    normalize_cache_key,
    validate_httpx_redirect_response,
    validate_remote_url,
    validate_response_history,
)
from .state_store import CinemaStateStore

def _webdav_auth(source: dict[str, Any]) -> tuple[str, str] | None:
    user = str(source.get("username") or "").strip()
    pwd = str(source.get("password") or "")
    return (user, pwd) if user else None


def _join_webdav_url(base_url: str, rel_path: str) -> str:
    clean_rel = "/" + rel_path.strip("/") if rel_path.strip("/") else ""
    encoded = "/".join(quote(seg) for seg in clean_rel.split("/") if seg)
    if encoded:
        return f"{base_url.rstrip('/')}/{encoded}"
    return base_url.rstrip("/") + "/"


def _parse_propfind_xml(xml_text: str, request_url: str) -> list[dict[str, Any]]:
    lower_xml = (xml_text or "").lower()
    if "<!doctype" in lower_xml or "<!entity" in lower_xml:
        raise ValueError("不安全的 WebDAV XML（禁止 DOCTYPE / ENTITY 声明）")
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return []
    req_path = unquote(urlsplit(request_url).path).rstrip("/")
    entries: list[dict[str, Any]] = []
    for resp in root.findall(".//{DAV:}response"):
        href_node = resp.find("{DAV:}href")
        if href_node is None or not href_node.text:
            continue
        raw_href = href_node.text.strip()
        href_path = unquote(urlsplit(raw_href).path)
        norm_href = href_path.rstrip("/")
        if norm_href == req_path:
            continue
        is_dir = resp.find(".//{DAV:}collection") is not None or href_path.endswith("/")
        display_node = resp.find(".//{DAV:}displayname")
        size_node = resp.find(".//{DAV:}getcontentlength")
        name = (display_node.text.strip() if display_node is not None and display_node.text else "") or PurePosixPath(norm_href).name
        size = int(size_node.text.strip()) if size_node is not None and size_node.text and size_node.text.strip().isdigit() else 0
        entries.append({"href_path": norm_href or "/", "name": name, "is_dir": is_dir, "size": size})
    return entries


async def webdav_test_connection(source: dict[str, Any], client: httpx.AsyncClient) -> dict[str, Any]:
    """Verify WebDAV/Alist reachability via Depth: 0 PROPFIND."""
    base_url = validate_remote_url(source["url"])
    target_url = _join_webdav_url(base_url, str(source.get("base_path") or "/"))
    resp = await client.request(
        "PROPFIND",
        target_url,
        headers={"Depth": "0"},
        auth=_webdav_auth(source),
    )
    if resp.status_code not in {200, 207}:
        resp.raise_for_status()
    return {"ok": True, "status_code": resp.status_code}


async def webdav_crawl_items(
    source: dict[str, Any],
    client: httpx.AsyncClient,
    *,
    max_depth: int = 3,
    max_dirs: int = 60,
    max_items: int = 300,
    ffmpeg_available: bool = False,
) -> list[dict[str, Any]]:
    """Breadth-first scan of a WebDAV/Alist root discovering videos and adjacent sidecars."""
    source_id = source["id"]
    base_url = validate_remote_url(source["url"])
    base_prefix = unquote(urlsplit(base_url).path).rstrip("/")
    start_rel = str(source.get("base_path") or "/").strip("/")
    auth = _webdav_auth(source)

    queue: list[tuple[str, int]] = [(start_rel, 0)]
    visited_dirs: set[str] = set()
    dir_files: dict[str, list[dict[str, Any]]] = {}

    while queue and len(visited_dirs) < max_dirs:
        rel_dir, depth = queue.pop(0)
        if rel_dir in visited_dirs:
            continue
        visited_dirs.add(rel_dir)

        req_url = _join_webdav_url(base_url, rel_dir)
        resp = await client.request("PROPFIND", req_url, headers={"Depth": "1"}, auth=auth)
        if resp.status_code not in {200, 207}:
            continue
        entries = _parse_propfind_xml(resp.text, req_url)
        files_here: list[dict[str, Any]] = []
        for entry in entries:
            href_path = entry["href_path"]
            rel_item = href_path
            if base_prefix and href_path.startswith(base_prefix):
                rel_item = href_path[len(base_prefix) :]
            rel_item = rel_item.lstrip("/")
            if not rel_item or rel_item == rel_dir:
                continue
            entry["rel_path"] = rel_item
            if entry["is_dir"]:
                if depth < max_depth:
                    queue.append((rel_item, depth + 1))
            else:
                files_here.append(entry)
        dir_files[rel_dir] = files_here

    items: list[dict[str, Any]] = []
    for rel_dir, files_here in dir_files.items():
        by_name = {f["name"].lower(): f for f in files_here}
        for f in files_here:
            if len(items) >= max_items:
                break
            ext = PurePosixPath(f["name"]).suffix.lower()
            if ext not in VIDEO_EXTENSIONS:
                continue
            rel_path = f["rel_path"]
            parsed = parse_media_filename(rel_path)
            stem_lower = PurePosixPath(f["name"]).stem.lower()
            poster_path: str | None = None
            backdrop_path: str | None = None
            for img_ext in (".jpg", ".jpeg", ".png", ".webp"):
                for name in (f"{stem_lower}-poster{img_ext}", f"{stem_lower}{img_ext}", f"poster{img_ext}", f"folder{img_ext}"):
                    if name in by_name and not poster_path:
                        poster_path = by_name[name]["rel_path"]
                for name in (f"{stem_lower}-fanart{img_ext}", f"fanart{img_ext}", f"backdrop{img_ext}"):
                    if name in by_name and not backdrop_path:
                        backdrop_path = by_name[name]["rel_path"]

            subtitles: list[dict[str, Any]] = []
            for sub in files_here:
                sub_ext = PurePosixPath(sub["name"]).suffix.lower()
                if sub_ext not in SUBTITLE_EXTENSIONS:
                    continue
                sub_stem = PurePosixPath(sub["name"]).stem.lower()
                if sub_stem == stem_lower or sub_stem.startswith(stem_lower + "."):
                    sub_lang, _ = subtitle_lang_from_filename(sub["name"], PurePosixPath(f["name"]).stem)
                    sub_url = f"/api/appliance/cinema/subtitles?source_id={quote(source_id)}&path={quote(sub['rel_path'])}"
                    sub_fmt = sub_ext.lstrip(".")
                    sub_entry: dict[str, Any] = {
                        "id": f"webdav:{source_id}:sub:{sub['rel_path']}",
                        "lang": sub_lang,
                        "label": sub["name"],
                        "format": sub_fmt or "vtt",
                        "url": sub_url,
                    }
                    if sub_fmt in {"ass", "ssa"}:
                        sub_entry["styled_url"] = f"{sub_url}&format=ass-json"
                    subtitles.append(sub_entry)

            items.append(
                {
                    "id": f"webdav:{source_id}:{rel_path}",
                    "remote_path": rel_path,
                    "source_id": source_id,
                    "source_kind": "webdav",
                    "source_name": source["name"],
                    "parsed": parsed.to_dict(),
                    "size_bytes": f.get("size", 0),
                    "poster_url": (
                        f"/api/appliance/cinema/proxy/image/{quote(source_id)}?path={quote(poster_path)}"
                        if poster_path
                        else None
                    ),
                    "backdrop_url": (
                        f"/api/appliance/cinema/proxy/image/{quote(source_id)}?path={quote(backdrop_path)}"
                        if backdrop_path
                        else None
                    ),
                    "stream_url": f"/api/appliance/cinema/proxy/stream/{quote(source_id)}?path={quote(rel_path)}",
                    "fallback_stream_url": (
                        f"/api/appliance/cinema/proxy/remux/{quote(source_id)}?path={quote(rel_path)}"
                        if ffmpeg_available
                        else None
                    ),
                    "subtitles": subtitles,
                }
            )
    return items


# ---------------------------------------------------------------------------
# TMDB Metadata Scraper
# ---------------------------------------------------------------------------


def build_tmdb_auth(raw_key: str | None) -> tuple[dict[str, str], dict[str, str], str]:
    """Return ``(query_params, headers, mode)`` supporting both TMDB v3 API keys and v4 Bearer tokens."""
    cleaned = (raw_key or "").strip()
    if cleaned.lower().startswith("bearer "):
        cleaned = cleaned[7:].strip()
    headers = {"Accept": "application/json"}
    if not cleaned:
        return {}, headers, "none"
    if cleaned.count(".") >= 2 or len(cleaned) > 64:
        return {}, {**headers, "Authorization": f"Bearer {cleaned}"}, "bearer"
    return {"api_key": cleaned}, headers, "api_key"


async def test_tmdb_api_key(
    api_key: str,
    *,
    client: httpx.AsyncClient,
) -> dict[str, Any]:
    """Verify a TMDB v3 API Key or v4 Bearer Read Access Token via ``/configuration``."""
    auth_params, auth_headers, auth_mode = build_tmdb_auth(api_key)
    if auth_mode == "none":
        raise ValueError("请先输入或保存 TMDB API Key / 读访问令牌")
    resp = await client.get(
        f"{DEFAULT_TMDB_API_BASE}/configuration",
        params=auth_params,
        headers=auth_headers,
    )
    if resp.status_code in {401, 403}:
        raise ValueError(
            "TMDB API Key 或读访问令牌无效（HTTP 401/403），请核对是否完整复制了 v3 API Key 或 v4 API Read Access Token"
        )
    resp.raise_for_status()
    data = resp.json() or {}
    images = data.get("images") or {}
    secure_base = str(images.get("secure_base_url") or DEFAULT_TMDB_IMAGE_BASE).rstrip("/")
    if not secure_base.endswith("/t/p"):
        secure_base = DEFAULT_TMDB_IMAGE_BASE
    return {
        "ok": True,
        "auth_mode": auth_mode,
        "image_base": secure_base,
    }


async def scrape_tmdb_metadata(
    title: str,
    year: int | None,
    media_type: str,
    api_key: str,
    *,
    language: str = "zh-CN",
    tmdb_id: str | None = None,
    client: httpx.AsyncClient,
) -> dict[str, Any] | None:
    """Fetch movie or TV series metadata + credits from TMDB API v3/v4 auth."""
    auth_params, auth_headers, auth_mode = build_tmdb_auth(api_key)
    if auth_mode == "none":
        return None
    kind = "tv" if media_type in {"series", "episode", "tv"} else "movie"

    resolved_id = tmdb_id
    if not resolved_id:
        params: dict[str, Any] = {**auth_params, "query": title, "language": language}
        if year:
            params["first_air_date_year" if kind == "tv" else "year"] = str(year)
        search_resp = await http_get_respecting_429(
            client,
            f"{DEFAULT_TMDB_API_BASE}/search/{kind}",
            params=params,
            headers=auth_headers,
        )
        search_resp.raise_for_status()
        candidates = (search_resp.json() or {}).get("results") or []
        if not candidates and year:
            params.pop("year", None)
            params.pop("first_air_date_year", None)
            search_resp = await http_get_respecting_429(
                client,
                f"{DEFAULT_TMDB_API_BASE}/search/{kind}",
                params=params,
                headers=auth_headers,
            )
            if search_resp.is_success:
                candidates = (search_resp.json() or {}).get("results") or []
        if not candidates:
            return None
        resolved_id = str(candidates[0].get("id") or "")
        if not resolved_id:
            return None

    detail_resp = await http_get_respecting_429(
        client,
        f"{DEFAULT_TMDB_API_BASE}/{kind}/{quote(resolved_id)}",
        params={**auth_params, "language": language, "append_to_response": "credits"},
        headers=auth_headers,
    )
    detail_resp.raise_for_status()
    detail = detail_resp.json() or {}
    credits = detail.get("credits") or {}
    crew = credits.get("crew") or []
    cast_raw = credits.get("cast") or []

    directors = [str(c.get("name")) for c in crew if c.get("job") == "Director" and c.get("name")][:4]
    cast = [
        {"name": str(c.get("name")), "role": str(c.get("character") or "")}
        for c in cast_raw
        if c.get("name")
    ][:12]
    date_str = str(detail.get("release_date") or detail.get("first_air_date") or "")
    parsed_year = int(date_str[:4]) if len(date_str) >= 4 and date_str[:4].isdigit() else year
    runtime = detail.get("runtime")
    if not runtime and isinstance(detail.get("episode_run_time"), list) and detail["episode_run_time"]:
        runtime = detail["episode_run_time"][0]

    return {
        "tmdb_id": str(detail.get("id") or resolved_id),
        "title": detail.get("title") or detail.get("name") or title,
        "original_title": detail.get("original_title") or detail.get("original_name"),
        "overview": detail.get("overview") or "",
        "tagline": detail.get("tagline") or "",
        "rating": round(float(detail["vote_average"]), 1) if detail.get("vote_average") else None,
        "year": parsed_year,
        "runtime_minutes": int(runtime) if runtime else None,
        "genres": [str(g.get("name")) for g in (detail.get("genres") or []) if g.get("name")],
        "directors": directors,
        "cast": cast,
        "poster_path": detail.get("poster_path"),
        "backdrop_path": detail.get("backdrop_path"),
        "fetched_at": _utc_now_iso(),
    }


__all__ = [
    "CinemaStateStore",
    "DEFAULT_TMDB_API_BASE",
    "DEFAULT_TMDB_IMAGE_BASE",
    "build_tmdb_auth",
    "emby_authenticate",
    "emby_fetch_catalog_items",
    "emby_fetch_series_episodes",
    "emby_report_progress",
    "emby_request_with_auth",
    "http_get_respecting_429",
    "invalidate_emby_auth_cache",
    "jellyfin_quick_connect_initiate",
    "jellyfin_quick_connect_poll",
    "normalize_cache_key",
    "scrape_tmdb_metadata",
    "test_tmdb_api_key",
    "validate_httpx_redirect_response",
    "validate_remote_url",
    "validate_response_history",
    "webdav_crawl_items",
    "webdav_test_connection",
]
