"""Emby and Jellyfin media server connector, auth cache, catalog fetcher, and Quick Connect pairing."""

from __future__ import annotations

import hashlib
import threading
import time
from typing import Any
from urllib.parse import quote

import httpx

from .source_security import _utc_now_iso, validate_remote_url

_EMBY_AUTH_CACHE_TTL_SECONDS = 900.0
_EMBY_AUTH_LOCK = threading.RLock()
_EMBY_AUTH_CACHE: dict[tuple[str, str, str], tuple[str, str, dict[str, Any], float]] = {}


def invalidate_emby_auth_cache(base_url: str | None = None) -> None:
    """Clear cached Emby/Jellyfin tokens globally or for one ``base_url``."""
    with _EMBY_AUTH_LOCK:
        if base_url is None:
            _EMBY_AUTH_CACHE.clear()
            return
        norm = base_url.rstrip("/")
        for k in [key for key in _EMBY_AUTH_CACHE if key[0] == norm]:
            _EMBY_AUTH_CACHE.pop(k, None)


def _emby_auth_cache_key(source: dict[str, Any], base_url: str) -> tuple[str, str, str]:
    user = str(source.get("username") or "").strip()
    secret = str(source.get("api_key") or source.get("password") or "")
    digest = hashlib.sha256(secret.encode("utf-8")).hexdigest()[:16]
    return (base_url.rstrip("/"), user, digest)


def _emby_headers(token: str = "") -> dict[str, str]:
    auth = 'MediaBrowser Client="EchoOS", Device="EchoTV", DeviceId="echo-tv-appliance", Version="1.0.0"'
    if token:
        auth += f', Token="{token}"'
    headers = {"X-Emby-Authorization": auth, "Accept": "application/json"}
    if token:
        headers["X-Emby-Token"] = token
    return headers


async def emby_authenticate(
    source: dict[str, Any],
    client: httpx.AsyncClient,
    *,
    force_refresh: bool = False,
) -> tuple[str, str, dict[str, Any]]:
    """Authenticate against Emby/Jellyfin using API key or username/password with 15-min TTL cache."""
    base_url = validate_remote_url(source["url"])
    cache_key = _emby_auth_cache_key(source, base_url)
    now = time.monotonic()
    if not force_refresh:
        with _EMBY_AUTH_LOCK:
            cached = _EMBY_AUTH_CACHE.get(cache_key)
            if cached and (now - cached[3]) < _EMBY_AUTH_CACHE_TTL_SECONDS:
                return cached[0], cached[1], dict(cached[2])

    token = str(source.get("api_key") or "").strip()
    user_id = str(source.get("user_id") or "").strip()
    username = str(source.get("username") or "").strip()
    password = str(source.get("password") or "")

    if not token and username:
        resp = await client.post(
            f"{base_url}/Users/AuthenticateByName",
            headers=_emby_headers(),
            json={"Username": username, "Pw": password},
        )
        resp.raise_for_status()
        data = resp.json()
        token = str(data.get("AccessToken") or "")
        user_id = str((data.get("User") or {}).get("Id") or user_id)

    info_resp = await client.get(f"{base_url}/System/Info", headers=_emby_headers(token))
    info_resp.raise_for_status()
    sys_info = info_resp.json()

    if not user_id:
        users_resp = await client.get(f"{base_url}/Users", headers=_emby_headers(token))
        if users_resp.is_success:
            users = users_resp.json()
            if isinstance(users, list) and users:
                user_id = str(users[0].get("Id") or "")

    with _EMBY_AUTH_LOCK:
        _EMBY_AUTH_CACHE[cache_key] = (token, user_id, dict(sys_info), time.monotonic())
    return token, user_id, sys_info


async def emby_request_with_auth(
    source: dict[str, Any],
    client: httpx.AsyncClient,
    method: str,
    url: str,
    *,
    params: dict[str, Any] | None = None,
    json: dict[str, Any] | None = None,
) -> tuple[httpx.Response, str]:
    """Send an authenticated Emby/Jellyfin request, refreshing cached token once on HTTP 401."""
    token, user_id, _ = await emby_authenticate(source, client)
    resp = await client.request(method, url, headers=_emby_headers(token), params=params, json=json)
    if resp.status_code == 401:
        invalidate_emby_auth_cache(validate_remote_url(source["url"]))
        token, user_id, _ = await emby_authenticate(source, client, force_refresh=True)
        resp = await client.request(method, url, headers=_emby_headers(token), params=params, json=json)
    return resp, user_id


def _ticks_to_seconds(ticks: Any) -> int:
    try:
        val = int(ticks or 0)
        return max(0, val // 10_000_000)
    except (TypeError, ValueError):
        return 0


def _emby_subtitles_for_item(source_id: str, item: dict[str, Any]) -> list[dict[str, Any]]:
    item_id = str(item.get("Id") or "")
    sources = item.get("MediaSources") or []
    subtitles: list[dict[str, Any]] = []
    streams = (sources[0].get("MediaStreams") if sources else None) or item.get("MediaStreams") or []
    media_source_id = str((sources[0].get("Id") if sources else None) or item_id)
    for stream in streams:
        if str(stream.get("Type") or "").lower() != "subtitle":
            continue
        idx = stream.get("Index")
        if idx is None:
            continue
        lang = str(stream.get("Language") or "und")
        title = str(stream.get("DisplayTitle") or stream.get("Title") or lang or f"字幕 {idx}")
        subtitles.append(
            {
                "id": f"{source_id}:{item_id}:sub:{idx}",
                "lang": lang,
                "label": title,
                "format": "vtt",
                "url": f"/api/appliance/cinema/proxy/subtitle/{quote(source_id)}?item_id={quote(item_id)}&media_source_id={quote(media_source_id)}&index={idx}",
            }
        )
    return subtitles


def _emby_badges_for_item(item: dict[str, Any]) -> list[str]:
    badges: list[str] = []
    sources = item.get("MediaSources") or []
    streams = (sources[0].get("MediaStreams") if sources else None) or item.get("MediaStreams") or []
    for s in streams:
        s_type = str(s.get("Type") or "").lower()
        if s_type == "video":
            height = int(s.get("Height") or 0)
            if height >= 2000 and "4K" not in badges:
                badges.append("4K")
            elif height >= 1000 and "1080P" not in badges:
                badges.append("1080P")
            video_range = str(s.get("VideoRangeType") or s.get("VideoRange") or "").upper()
            if "DOVI" in video_range and "Dolby Vision" not in badges:
                badges.append("Dolby Vision")
            elif "HDR" in video_range and "HDR" not in badges:
                badges.append("HDR")
            codec = str(s.get("Codec") or "").upper()
            if codec in {"HEVC", "H265"} and "HEVC" not in badges:
                badges.append("HEVC")
        elif s_type == "audio":
            profile = str(s.get("Profile") or s.get("DisplayTitle") or "").upper()
            if "ATMOS" in profile and "Atmos" not in badges:
                badges.append("Atmos")
    if not badges and item.get("Path"):
        badges = parse_media_filename(str(item["Path"])).badges
    return badges


def _map_emby_item(source: dict[str, Any], raw: dict[str, Any]) -> dict[str, Any] | None:
    source_id = source["id"]
    item_id = str(raw.get("Id") or "")
    if not item_id:
        return None
    raw_type = str(raw.get("Type") or "Movie")
    is_series = raw_type.lower() == "series"
    media_type = "series" if is_series else "movie"
    image_tags = raw.get("ImageTags") or {}
    backdrop_tags = raw.get("BackdropImageTags") or []
    poster_url = (
        f"/api/appliance/cinema/proxy/image/{quote(source_id)}?item_id={quote(item_id)}&type=Primary"
        if image_tags.get("Primary")
        else None
    )
    backdrop_url = (
        f"/api/appliance/cinema/proxy/image/{quote(source_id)}?item_id={quote(item_id)}&type=Backdrop"
        if backdrop_tags
        else poster_url
    )
    user_data = raw.get("UserData") or {}
    people = raw.get("People") or []
    directors = [str(p.get("Name")) for p in people if p.get("Type") == "Director" and p.get("Name")]
    cast = [
        {"name": str(p.get("Name")), "role": str(p.get("Role") or "")}
        for p in people
        if p.get("Type") == "Actor" and p.get("Name")
    ][:12]
    duration_sec = _ticks_to_seconds(raw.get("RunTimeTicks"))
    pos_sec = _ticks_to_seconds(user_data.get("PlaybackPositionTicks"))
    runtime_min = round(duration_sec / 60) if duration_sec else None
    tmdb_id = (raw.get("ProviderIds") or {}).get("Tmdb")
    return {
        "id": f"remote:{source_id}:{item_id}",
        "remote_item_id": item_id,
        "source_id": source_id,
        "source_kind": source["kind"],
        "source_name": source["name"],
        "media_type": media_type,
        "structured": True,
        "title": str(raw.get("Name") or "未命名影片"),
        "original_title": raw.get("OriginalTitle"),
        "overview": raw.get("Overview"),
        "year": raw.get("ProductionYear"),
        "rating": round(float(raw["CommunityRating"]), 1) if raw.get("CommunityRating") else None,
        "genres": [str(g) for g in (raw.get("Genres") or [])],
        "directors": directors,
        "cast": cast,
        "runtime_minutes": runtime_min,
        "duration_seconds": duration_sec,
        "resume_seconds": pos_sec,
        "tmdb_id": str(tmdb_id) if tmdb_id else None,
        "badges": _emby_badges_for_item(raw),
        "poster_url": poster_url,
        "backdrop_url": backdrop_url,
        "stream_url": (
            None
            if is_series
            else f"/api/appliance/cinema/proxy/stream/{quote(source_id)}?item_id={quote(item_id)}"
        ),
        "subtitles": [] if is_series else _emby_subtitles_for_item(source_id, raw),
        "episode_count": int(raw.get("RecursiveItemCount") or 0) if is_series else 1,
        "episodes": [],
    }


async def _emby_fetch_catalog_pages(
    source: dict[str, Any],
    client: httpx.AsyncClient,
    *,
    page_size: int = 250,
    max_items: int = 50_000,
    since_iso: str | None = None,
) -> tuple[list[dict[str, Any]], str, int, int]:
    """Fetch all Emby/Jellyfin catalog pages with optional incremental ``MinDateLastSaved``."""
    base_url = validate_remote_url(source["url"])
    _, user_id, _ = await emby_authenticate(source, client)
    if not user_id:
        raise ValueError("未能从 Emby/Jellyfin 获取有效用户 ID")

    safe_page_size = max(1, min(1000, int(page_size)))
    results: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    start_index = 0
    pages = 0
    total_remote = 0

    while len(results) < max_items:
        params: dict[str, str] = {
            "IncludeItemTypes": "Movie,Series",
            "Recursive": "true",
            "Fields": (
                "Overview,Genres,CommunityRating,ProductionYear,RunTimeTicks,Path,"
                "MediaStreams,MediaSources,ProviderIds,ImageTags,BackdropImageTags,"
                "People,UserData,DateCreated,DateLastSaved"
            ),
            "SortBy": "SortName",
            "SortOrder": "Ascending",
            "EnableTotalRecordCount": "true",
            "StartIndex": str(start_index),
            "Limit": str(safe_page_size),
        }
        if since_iso:
            params["MinDateLastSaved"] = since_iso
        resp, user_id = await emby_request_with_auth(
            source,
            client,
            "GET",
            f"{base_url}/Users/{quote(user_id)}/Items",
            params=params,
        )
        resp.raise_for_status()
        payload = resp.json() or {}
        raw_items = payload.get("Items") or []
        raw_total = payload.get("TotalRecordCount")
        if isinstance(raw_total, int) and raw_total >= 0:
            total_remote = raw_total
        pages += 1
        if not raw_items:
            break
        for raw in raw_items:
            mapped = _map_emby_item(source, raw)
            if mapped is None:
                continue
            item_id = str(mapped["remote_item_id"])
            if item_id in seen_ids:
                continue
            seen_ids.add(item_id)
            results.append(mapped)
            if len(results) >= max_items:
                break
        start_index += len(raw_items)
        if isinstance(raw_total, int) and raw_total >= 0:
            if start_index >= raw_total:
                break
        elif len(raw_items) < safe_page_size:
            break

    return results, user_id, pages, total_remote or len(results)


async def emby_fetch_catalog_items(
    source: dict[str, Any],
    client: httpx.AsyncClient,
    *,
    page_size: int = 250,
    max_items: int = 50_000,
    since_iso: str | None = None,
) -> tuple[list[dict[str, Any]], str]:
    """Fetch paginated movies and series from Emby/Jellyfin into unified Cinema schema."""
    results, user_id, _, _ = await _emby_fetch_catalog_pages(
        source,
        client,
        page_size=page_size,
        max_items=max_items,
        since_iso=since_iso,
    )
    return results, user_id


async def emby_sync_catalog_items(
    source: dict[str, Any],
    client: httpx.AsyncClient,
    sync_store: Any,
    *,
    page_size: int = 250,
    max_items: int = 50_000,
    force_full: bool = False,
    full_reconcile_interval_seconds: float = 3600.0,
) -> tuple[list[dict[str, Any]], str, dict[str, Any]]:
    """Sync Emby/Jellyfin catalog using incremental pagination with periodic full reconciliation."""
    from datetime import UTC, datetime

    source_id = str(source["id"])
    prev_state = sync_store.get_sync_state(source_id)
    now_dt = datetime.now(UTC)
    now_iso = now_dt.isoformat()
    do_full = force_full or not prev_state or not prev_state.get("last_full_sync_at")
    if not do_full and prev_state and prev_state.get("last_full_sync_at"):
        try:
            last_full = datetime.fromisoformat(str(prev_state["last_full_sync_at"]))
            if (now_dt - last_full).total_seconds() >= full_reconcile_interval_seconds:
                do_full = True
        except ValueError:
            do_full = True

    since_iso = None if do_full else str(prev_state.get("last_sync_at") or "") or None
    mode = "full" if do_full else "incremental"
    fetched, user_id, pages, total_remote = await _emby_fetch_catalog_pages(
        source,
        client,
        page_size=page_size,
        max_items=max_items,
        since_iso=since_iso,
    )
    full_reconcile = do_full and len(fetched) < max_items
    merged = sync_store.apply_sync_batch(
        source_id,
        fetched,
        full_reconcile=full_reconcile,
        user_id=user_id,
        total_remote_count=total_remote,
        sync_at=now_iso,
        mode=mode,
        pages=pages,
    )
    return (
        merged,
        user_id,
        {
            "mode": mode,
            "pages": pages,
            "fetched": len(fetched),
            "total_remote": total_remote,
            "total_cached": len(merged),
        },
    )


async def emby_fetch_series_episodes(
    source: dict[str, Any],
    series_id: str,
    client: httpx.AsyncClient,
) -> list[dict[str, Any]]:
    """Fetch episodes for a remote Emby/Jellyfin series."""
    source_id = source["id"]
    base_url = validate_remote_url(source["url"])
    _, user_id, _ = await emby_authenticate(source, client)
    resp, _ = await emby_request_with_auth(
        source,
        client,
        "GET",
        f"{base_url}/Shows/{quote(series_id)}/Episodes",
        params={
            "UserId": user_id,
            "Fields": "Overview,RunTimeTicks,Path,MediaStreams,MediaSources,UserData,ImageTags",
        },
    )
    resp.raise_for_status()
    items = (resp.json() or {}).get("Items") or []
    episodes: list[dict[str, Any]] = []
    for raw in items:
        ep_id = str(raw.get("Id") or "")
        if not ep_id:
            continue
        season_num = int(raw.get("ParentIndexNumber") or 1)
        ep_num = int(raw.get("IndexNumber") or 1)
        duration_sec = _ticks_to_seconds(raw.get("RunTimeTicks"))
        pos_sec = _ticks_to_seconds((raw.get("UserData") or {}).get("PlaybackPositionTicks"))
        still_url = (
            f"/api/appliance/cinema/proxy/image/{quote(source_id)}?item_id={quote(ep_id)}&type=Primary"
            if (raw.get("ImageTags") or {}).get("Primary")
            else None
        )
        episodes.append(
            {
                "id": f"remote:{source_id}:{ep_id}",
                "remote_item_id": ep_id,
                "source_id": source_id,
                "season": season_num,
                "episode": ep_num,
                "code": f"S{season_num:02d}E{ep_num:02d}",
                "title": str(raw.get("Name") or f"第 {ep_num} 集"),
                "overview": raw.get("Overview"),
                "duration_seconds": duration_sec,
                "resume_seconds": pos_sec,
                "badges": _emby_badges_for_item(raw),
                "still_url": still_url,
                "stream_url": f"/api/appliance/cinema/proxy/stream/{quote(source_id)}?item_id={quote(ep_id)}",
                "subtitles": _emby_subtitles_for_item(source_id, raw),
            }
        )
    episodes.sort(key=lambda e: (e["season"], e["episode"]))
    return episodes


async def emby_report_progress(
    source: dict[str, Any],
    item_id: str,
    position_seconds: float,
    completed: bool,
    client: httpx.AsyncClient,
) -> None:
    """Sync playback progress back to Emby/Jellyfin (best-effort)."""
    base_url = validate_remote_url(source["url"])
    _, user_id, _ = await emby_authenticate(source, client)
    ticks = max(0, int(position_seconds * 10_000_000))
    if completed and user_id:
        await emby_request_with_auth(
            source,
            client,
            "POST",
            f"{base_url}/Users/{quote(user_id)}/PlayedItems/{quote(item_id)}",
        )
    else:
        await emby_request_with_auth(
            source,
            client,
            "POST",
            f"{base_url}/Sessions/Playing/Progress",
            json={"ItemId": item_id, "PositionTicks": ticks},
        )


async def jellyfin_quick_connect_initiate(
    url: str,
    client: httpx.AsyncClient,
) -> dict[str, Any]:
    """Start a Jellyfin Quick Connect TV pairing session and return the 6-digit code."""
    base_url = validate_remote_url(url)
    resp = await client.post(
        f"{base_url}/QuickConnect/Initiate",
        headers=_emby_headers(),
    )
    resp.raise_for_status()
    data = resp.json() or {}
    secret = str(data.get("Secret") or "")
    code = str(data.get("Code") or "")
    if not secret or not code:
        raise ValueError("该服务器未开启 Jellyfin Quick Connect 快捷配对")
    return {
        "secret": secret,
        "code": code,
        "authenticated": bool(data.get("Authenticated")),
    }


async def jellyfin_quick_connect_poll(
    url: str,
    secret: str,
    client: httpx.AsyncClient,
) -> dict[str, Any]:
    """Poll Jellyfin Quick Connect status and exchange approved secret for an access token."""
    base_url = validate_remote_url(url)
    check_resp = await client.get(
        f"{base_url}/QuickConnect/Connect",
        params={"secret": secret},
        headers=_emby_headers(),
    )
    check_resp.raise_for_status()
    status_data = check_resp.json() or {}
    if not status_data.get("Authenticated"):
        return {
            "authenticated": False,
            "access_token": "",
            "user_id": "",
            "server_name": "",
        }

    auth_resp = await client.post(
        f"{base_url}/Users/AuthenticateWithQuickConnect",
        headers=_emby_headers(),
        json={"Secret": secret},
    )
    auth_resp.raise_for_status()
    auth_data = auth_resp.json() or {}
    token = str(auth_data.get("AccessToken") or "")
    user_id = str((auth_data.get("User") or {}).get("Id") or "")
    server_name = ""
    info_resp = await client.get(f"{base_url}/System/Info/Public", headers=_emby_headers())
    if info_resp.is_success:
        server_name = str((info_resp.json() or {}).get("ServerName") or "")

    return {
        "authenticated": bool(token),
        "access_token": token,
        "user_id": user_id,
        "server_name": server_name,
    }


__all__ = [
    "_EMBY_AUTH_CACHE",
    "_EMBY_AUTH_CACHE_TTL_SECONDS",
    "_EMBY_AUTH_LOCK",
    "_emby_auth_cache_key",
    "_emby_badges_for_item",
    "_emby_headers",
    "_emby_subtitles_for_item",
    "_ticks_to_seconds",
    "emby_authenticate",
    "emby_fetch_catalog_items",
    "emby_fetch_series_episodes",
    "emby_report_progress",
    "emby_request_with_auth",
    "emby_sync_catalog_items",
    "invalidate_emby_auth_cache",
    "jellyfin_quick_connect_initiate",
    "jellyfin_quick_connect_poll",
]
