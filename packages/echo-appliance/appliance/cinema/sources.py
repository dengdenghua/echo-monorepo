"""Remote media connectors (Emby/Jellyfin, WebDAV/Alist), TMDB scraper, and Cinema state store."""

from __future__ import annotations

import asyncio
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import ipaddress
import json
import os
from pathlib import Path, PurePosixPath
import re
import socket
import threading
import time
from typing import Any, Callable, Iterator
from urllib.parse import quote, unquote, urljoin, urlparse, urlsplit
import uuid
import xml.etree.ElementTree as ET

import httpx

from .parser import (
    IMAGE_EXTENSIONS,
    SUBTITLE_EXTENSIONS,
    VIDEO_EXTENSIONS,
    parse_media_filename,
    subtitle_lang_from_filename,
)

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


class CinemaStateStore:
    """Thread-safe atomic JSON state persistence for cinema sources, scraper settings, cache, and progress."""

    def __init__(self, state_path: Path) -> None:
        self.path = state_path
        self._lock = threading.RLock()
        self._batch_depth = 0
        self._batch_dirty = False
        self._on_change_callbacks: list[Callable[[], None]] = []
        self._state: dict[str, Any] = {
            "sources": [],
            "scraper": {
                "enabled": True,
                "auto_scrape": True,
                "language": "zh-CN",
                "tmdb_api_key": "",
                "image_base": DEFAULT_TMDB_IMAGE_BASE,
                "last_scrape_at": None,
                "last_error": None,
            },
            "metadata_cache": {},
            "progress": {},
            "favorites": {},
            "watchlist": [],
            "custom_plugins": [],
            "plugin_stars": {},
            "plugins": {
                "iqiyi": True,
                "tencent_video": True,
                "youku": True,
                "mgtv": True,
                "bilibili": True,
                "cctv": True,
                "netflix": True,
                "youtube": True,
                "disney_plus": True,
                "apple_tv_plus": True,
                "prime_video": True,
                "crunchyroll": True,
                "open_cinema": False,
                "tvmaze_scraper": True,
            },
        }
        self._load()

    def _load(self) -> None:
        with self._lock:
            if not self.path.exists():
                return
            try:
                raw = json.loads(self.path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    if isinstance(raw.get("sources"), list):
                        self._state["sources"] = raw["sources"]
                    if isinstance(raw.get("scraper"), dict):
                        self._state["scraper"].update(raw["scraper"])
                    if isinstance(raw.get("metadata_cache"), dict):
                        self._state["metadata_cache"] = raw["metadata_cache"]
                    if isinstance(raw.get("progress"), dict):
                        self._state["progress"] = raw["progress"]
                    if isinstance(raw.get("favorites"), dict):
                        self._state["favorites"] = raw["favorites"]
                    if isinstance(raw.get("watchlist"), list):
                        self._state["watchlist"] = raw["watchlist"]
                    if isinstance(raw.get("custom_plugins"), list):
                        self._state["custom_plugins"] = raw["custom_plugins"]
                    if isinstance(raw.get("plugin_stars"), dict):
                        self._state["plugin_stars"] = {
                            str(k): [str(pid) for pid in (v or []) if pid]
                            for k, v in raw["plugin_stars"].items()
                        }
                    if isinstance(raw.get("plugins"), dict):
                        for k, v in raw["plugins"].items():
                            self._state["plugins"][str(k)] = bool(v)
            except (OSError, json.JSONDecodeError):
                pass

    def register_on_change(self, callback: Callable[[], None]) -> None:
        """Register a listener notified synchronously on store state mutations."""
        self._on_change_callbacks.append(callback)

    def _notify_change(self) -> None:
        for cb in list(self._on_change_callbacks):
            cb()

    @contextmanager
    def batch_writes(self) -> Iterator[None]:
        """Coalesce consecutive store writes inside the block into a single atomic disk flush."""
        with self._lock:
            self._batch_depth += 1
        try:
            yield
        finally:
            with self._lock:
                self._batch_depth = max(0, self._batch_depth - 1)
                if self._batch_depth == 0 and self._batch_dirty:
                    self._flush_to_disk()

    def _flush_to_disk(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(self._state, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, self.path)
        self._batch_dirty = False

    def _save(self, *, notify: bool = True) -> None:
        if notify:
            self._notify_change()
        if self._batch_depth > 0:
            self._batch_dirty = True
            return
        self._flush_to_disk()

    @staticmethod
    def redact_source(source: dict[str, Any]) -> dict[str, Any]:
        """Strip credential secrets before returning source records to clients."""
        return {
            "id": source["id"],
            "name": source["name"],
            "kind": source["kind"],
            "url": source["url"],
            "username": source.get("username") or "",
            "base_path": source.get("base_path") or "/",
            "enabled": bool(source.get("enabled", True)),
            "has_password": bool(source.get("password")),
            "has_api_key": bool(source.get("api_key")),
            "user_id": source.get("user_id") or "",
            "created_at": source.get("created_at"),
            "updated_at": source.get("updated_at"),
            "last_sync_at": source.get("last_sync_at"),
            "last_error": source.get("last_error"),
        }

    def list_sources(self, *, redacted: bool = True) -> list[dict[str, Any]]:
        with self._lock:
            sources = [dict(item) for item in self._state["sources"]]
        return [self.redact_source(item) for item in sources] if redacted else sources

    def get_source(self, source_id: str) -> dict[str, Any] | None:
        with self._lock:
            for item in self._state["sources"]:
                if item.get("id") == source_id:
                    return dict(item)
        return None

    def upsert_source(self, payload: dict[str, Any]) -> dict[str, Any]:
        kind = str(payload.get("kind") or "").strip().lower()
        if kind not in {"emby", "jellyfin", "webdav", "iptv", "stremio"}:
            raise ValueError("来源类型仅支持 emby、jellyfin、webdav、iptv 或 stremio")
        url = validate_remote_url(str(payload.get("url") or ""))
        name = str(payload.get("name") or "").strip() or f"{kind.upper()} 媒体库"
        base_path = "/" + str(payload.get("base_path") or "/").strip().lstrip("/")
        source_id = str(payload.get("id") or "").strip() or f"src_{uuid.uuid4().hex[:10]}"
        now = _utc_now_iso()

        with self._lock:
            existing_idx = next(
                (i for i, item in enumerate(self._state["sources"]) if item.get("id") == source_id),
                -1,
            )
            prev = self._state["sources"][existing_idx] if existing_idx >= 0 else {}
            record = {
                "id": source_id,
                "name": name,
                "kind": kind,
                "url": url,
                "username": str(payload.get("username") if payload.get("username") is not None else prev.get("username") or "").strip(),
                "password": str(payload["password"]) if payload.get("password") else str(prev.get("password") or ""),
                "api_key": str(payload["api_key"]).strip() if payload.get("api_key") else str(prev.get("api_key") or ""),
                "user_id": str(payload.get("user_id") if payload.get("user_id") is not None else prev.get("user_id") or "").strip(),
                "base_path": base_path,
                "enabled": bool(payload.get("enabled", prev.get("enabled", True))),
                "created_at": prev.get("created_at") or now,
                "updated_at": now,
                "last_sync_at": payload.get("last_sync_at", prev.get("last_sync_at")),
                "last_error": payload.get("last_error"),
            }
            if existing_idx >= 0:
                self._state["sources"][existing_idx] = record
            else:
                self._state["sources"].append(record)
            self._save()
            return self.redact_source(record)

    def update_source_status(self, source_id: str, *, user_id: str | None = None, last_sync_at: str | None = None, last_error: str | None = None) -> None:
        with self._lock:
            for item in self._state["sources"]:
                if item.get("id") == source_id:
                    if user_id is not None:
                        item["user_id"] = user_id
                    if last_sync_at is not None:
                        item["last_sync_at"] = last_sync_at
                    item["last_error"] = last_error
                    item["updated_at"] = _utc_now_iso()
                    self._save(notify=False)
                    return

    def delete_source(self, source_id: str) -> bool:
        with self._lock:
            before = len(self._state["sources"])
            removed_urls = [
                str(item.get("url") or "").rstrip("/")
                for item in self._state["sources"]
                if item.get("id") == source_id and item.get("url")
            ]
            self._state["sources"] = [item for item in self._state["sources"] if item.get("id") != source_id]
            if len(self._state["sources"]) == before:
                return False
            self._save()
            for rem_url in removed_urls:
                invalidate_emby_auth_cache(base_url=rem_url)
            return True

    def get_scraper(self, *, redacted: bool = True) -> dict[str, Any]:
        with self._lock:
            cfg = dict(self._state["scraper"])
        if not redacted:
            return cfg
        key = str(cfg.get("tmdb_api_key") or "")
        masked = f"{key[:4]}****{key[-4:]}" if len(key) > 8 else ("已配置" if key else "")
        return {
            "enabled": bool(cfg.get("enabled", True)),
            "auto_scrape": bool(cfg.get("auto_scrape", True)),
            "language": cfg.get("language") or "zh-CN",
            "image_base": cfg.get("image_base") or DEFAULT_TMDB_IMAGE_BASE,
            "has_tmdb_api_key": bool(key),
            "tmdb_api_key_masked": masked,
            "last_scrape_at": cfg.get("last_scrape_at"),
            "last_error": cfg.get("last_error"),
        }

    def update_scraper(self, payload: dict[str, Any], *, notify: bool = True) -> dict[str, Any]:
        with self._lock:
            cfg = self._state["scraper"]
            if "enabled" in payload:
                cfg["enabled"] = bool(payload["enabled"])
            if "auto_scrape" in payload:
                cfg["auto_scrape"] = bool(payload["auto_scrape"])
            if payload.get("language"):
                cfg["language"] = str(payload["language"]).strip()
            if payload.get("image_base"):
                cfg["image_base"] = validate_remote_url(str(payload["image_base"]))
            if payload.get("clear_tmdb_api_key"):
                cfg["tmdb_api_key"] = ""
            elif payload.get("tmdb_api_key"):
                raw_tmdb = str(payload["tmdb_api_key"]).strip()
                if raw_tmdb.lower().startswith("bearer "):
                    raw_tmdb = raw_tmdb[7:].strip()
                cfg["tmdb_api_key"] = raw_tmdb
            if "last_scrape_at" in payload:
                cfg["last_scrape_at"] = payload["last_scrape_at"]
            if "last_error" in payload:
                cfg["last_error"] = payload["last_error"]
            self._save(notify=notify)
        return self.get_scraper(redacted=True)

    def get_cached_metadata(self, keys: list[str]) -> dict[str, Any] | None:
        with self._lock:
            cache = self._state["metadata_cache"]
            for key in keys:
                entry = cache.get(key)
                if isinstance(entry, dict):
                    return dict(entry)
        return None

    def put_cached_metadata(self, key: str, entry: dict[str, Any]) -> None:
        with self._lock:
            self._state["metadata_cache"][key] = dict(entry)
            self._save()

    def get_actor_progress(self, actor_id: str) -> dict[str, dict[str, Any]]:
        with self._lock:
            bucket = self._state["progress"].get(actor_id or "default") or {}
            return {k: dict(v) for k, v in bucket.items()}

    def save_actor_progress(
        self,
        actor_id: str,
        media_id: str,
        position: float,
        duration: float,
        completed: bool | None = None,
    ) -> dict[str, Any]:
        pos = max(0.0, float(position))
        dur = max(0.0, float(duration))
        is_done = bool(completed) if completed is not None else (dur > 0 and pos / dur >= 0.92)
        entry = {
            "position": round(pos, 2),
            "duration": round(dur, 2),
            "completed": is_done,
            "updated_at": time.time(),
        }
        with self._lock:
            bucket = self._state["progress"].setdefault(actor_id or "default", {})
            bucket[media_id] = entry
            self._save()
        return entry

    def get_actor_favorites(self, actor_id: str) -> set[str]:
        with self._lock:
            bucket = (self._state.get("favorites") or {}).get(actor_id or "default") or []
            return {str(x) for x in bucket if x}

    def set_actor_favorite(self, actor_id: str, item_id: str, favorite: bool) -> bool:
        key = actor_id or "default"
        with self._lock:
            favs = self._state.setdefault("favorites", {})
            items = [str(x) for x in (favs.get(key) or []) if x]
            if favorite:
                if item_id not in items:
                    items.insert(0, item_id)
            else:
                items = [x for x in items if x != item_id]
            favs[key] = items
            self._save()
            return bool(favorite)

    def set_actor_watched(self, actor_id: str, item_id: str, watched: bool) -> dict[str, Any]:
        key = actor_id or "default"
        with self._lock:
            bucket = self._state.setdefault("progress", {}).setdefault(key, {})
            prev = dict(bucket.get(item_id) or {})
            dur = float(prev.get("duration") or 0.0)
            entry = {
                "position": round(dur, 2) if watched and dur > 0 else 0.0,
                "duration": round(dur, 2),
                "completed": bool(watched),
                "updated_at": time.time(),
            }
            bucket[item_id] = entry
            self._save()
            return entry

    def list_plugin_states(self) -> dict[str, bool]:
        with self._lock:
            return {str(k): bool(v) for k, v in (self._state.get("plugins") or {}).items()}

    def set_plugin_enabled(self, plugin_id: str, enabled: bool) -> dict[str, bool]:
        with self._lock:
            plugins = self._state.setdefault("plugins", {})
            plugins[plugin_id] = bool(enabled)
            self._save()
            return dict(plugins)

    def list_watchlist(self) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(item) for item in (self._state.get("watchlist") or [])]

    def add_watchlist_item(self, payload: dict[str, Any]) -> dict[str, Any]:
        title = str(payload.get("title") or "").strip()
        if not title:
            raise ValueError("追剧片名不能为空")
        channel_id = str(payload.get("channel_id") or "").strip() or "custom"
        channel_name = str(payload.get("channel_name") or "").strip() or channel_id
        url = validate_remote_url(str(payload.get("url") or ""))
        note = str(payload.get("note") or "").strip()
        now = _utc_now_iso()

        with self._lock:
            items = self._state.setdefault("watchlist", [])
            norm_title = title.lower()
            for existing in items:
                if existing.get("url") == url or (
                    existing.get("channel_id") == channel_id
                    and str(existing.get("title") or "").strip().lower() == norm_title
                ):
                    existing["title"] = title
                    existing["channel_name"] = channel_name
                    existing["url"] = url
                    existing["note"] = note
                    existing["updated_at"] = now
                    self._save()
                    return dict(existing)

            record = {
                "id": f"wl_{uuid.uuid4().hex[:10]}",
                "title": title,
                "channel_id": channel_id,
                "channel_name": channel_name,
                "url": url,
                "note": note,
                "added_at": now,
                "updated_at": now,
            }
            items.insert(0, record)
            self._save()
            return dict(record)

    def delete_watchlist_item(self, item_id: str) -> bool:
        with self._lock:
            items = self._state.get("watchlist") or []
            before = len(items)
            self._state["watchlist"] = [item for item in items if item.get("id") != item_id]
            if len(self._state["watchlist"]) == before:
                return False
            self._save()
            return True

    @staticmethod
    def _validate_plugin_url(
        raw_url: str,
        *,
        allow_query_placeholder: bool = False,
        allow_local_api: bool = False,
    ) -> str:
        cleaned = str(raw_url or "").strip()
        if not cleaned:
            return ""
        if allow_local_api and cleaned.startswith("/api/appliance/cinema/"):
            return cleaned
        target_for_check = cleaned.replace("{query}", "demo") if allow_query_placeholder else cleaned
        validate_remote_url(target_for_check)
        return cleaned.rstrip("/") if not allow_query_placeholder else cleaned

    def list_custom_plugins(self) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(item) for item in (self._state.get("custom_plugins") or [])]

    def get_custom_plugin(self, plugin_id: str) -> dict[str, Any] | None:
        with self._lock:
            for item in self._state.get("custom_plugins") or []:
                if item.get("id") == plugin_id:
                    return dict(item)
        return None

    def upsert_custom_plugin(
        self,
        payload: dict[str, Any],
        *,
        author_fallback: str = "社区创作者",
        default_origin: str = "custom",
    ) -> dict[str, Any]:
        name = str(payload.get("name") or "").strip()[:80]
        if not name:
            raise ValueError("插件名称不能为空")
        kind = str(payload.get("source_kind") or "channel").strip().lower()
        kind_to_category = {
            "channel": "streaming",
            "iptv": "open",
            "stremio": "open",
            "webdav": "cloud",
            "emby": "server",
            "jellyfin": "server",
        }
        if kind not in kind_to_category:
            raise ValueError("插件类型仅支持 channel、iptv、stremio、webdav、emby 或 jellyfin")
        category = kind_to_category[kind]

        raw_accent = str(payload.get("accent") or "#38bdf8").strip()
        accent = raw_accent if re.match(r"^#[0-9a-fA-F]{6}$", raw_accent) else "#38bdf8"
        region = "global" if str(payload.get("region") or "").strip().lower() == "global" else "cn"
        author = str(payload.get("author") or author_fallback or "社区创作者").strip()[:48]
        version = str(payload.get("version") or "1.0.0").strip()[:24] or "1.0.0"
        summary = str(payload.get("summary") or f"由 {author} 分享的 {kind.upper()} 影视插件").strip()[:300]
        badge_default = "海外自制" if (kind == "channel" and region == "global") else "社区插件"
        badge = str(payload.get("badge") or badge_default).strip()[:24]
        base_path = "/" + str(payload.get("preset_base_path") or "/").strip().lstrip("/")

        raw_tags = payload.get("tags") or []
        tags: list[str] = []
        if isinstance(raw_tags, list):
            for t in raw_tags:
                ts = str(t or "").strip()
                if ts and ts not in tags:
                    tags.append(ts[:18])
                if len(tags) >= 4:
                    break
        if not tags:
            tags = [badge, kind.upper()]

        home_url = self._validate_plugin_url(str(payload.get("home_url") or ""))
        search_tpl = self._validate_plugin_url(
            str(payload.get("search_url_template") or ""),
            allow_query_placeholder=True,
        )
        preset_url = self._validate_plugin_url(
            str(payload.get("preset_url") or ""),
            allow_local_api=True,
        )

        validated_presets: list[dict[str, str]] = []
        for entry in payload.get("preset_urls") or []:
            if isinstance(entry, dict) and entry.get("url"):
                v_url = self._validate_plugin_url(str(entry["url"]), allow_local_api=True)
                if v_url:
                    validated_presets.append(
                        {"label": str(entry.get("label") or v_url)[:60], "url": v_url}
                    )

        if kind == "channel":
            if not home_url and preset_url:
                home_url = self._validate_plugin_url(preset_url)
            if not home_url:
                raise ValueError("流媒体频道插件必须填写有效的官网主页 URL")
            if not search_tpl:
                search_tpl = home_url
        else:
            if not preset_url and validated_presets:
                preset_url = validated_presets[0]["url"]
            if not preset_url:
                raise ValueError("请填写有效的插件服务或订阅 URL")
            if not validated_presets:
                validated_presets = [{"label": f"{name} 默认节点", "url": preset_url}]

        origin_val = str(payload.get("community_origin") or default_origin or "custom").strip()
        if origin_val not in {"community", "custom"}:
            origin_val = default_origin

        raw_id = str(payload.get("id") or "").strip()
        plugin_id = raw_id if raw_id.startswith("custom_") and len(raw_id) <= 48 else f"custom_{uuid.uuid4().hex[:10]}"
        now = _utc_now_iso()

        with self._lock:
            items = self._state.setdefault("custom_plugins", [])
            existing_idx = next((i for i, it in enumerate(items) if it.get("id") == plugin_id), -1)
            prev = items[existing_idx] if existing_idx >= 0 else {}
            record: dict[str, Any] = {
                "id": plugin_id,
                "name": name,
                "category": category,
                "source_kind": kind,
                "region": region,
                "summary": summary,
                "author": author,
                "version": version,
                "accent": accent,
                "badge": badge,
                "tags": tags,
                "verified": False,
                "community_origin": origin_val,
                "is_custom": True,
                "zero_config": kind == "channel",
                "default_enabled": kind == "channel",
                "supports_quick_connect": kind == "jellyfin",
                "home_url": home_url,
                "search_url_template": search_tpl,
                "preset_url": preset_url or home_url,
                "preset_base_path": base_path,
                "default_ports": [],
                "preset_urls": validated_presets[:6],
                "art_url": f"/api/appliance/cinema/channel-art/{plugin_id}?v=2",
                "native_app_hints": [name.lower()],
                "quick_links": [],
                "created_at": prev.get("created_at") or now,
                "updated_at": now,
            }
            if existing_idx >= 0:
                items[existing_idx] = record
            else:
                items.insert(0, record)
            if kind == "channel":
                self._state.setdefault("plugins", {}).setdefault(plugin_id, True)
            self._save()
            return dict(record)

    def delete_custom_plugin(self, plugin_id: str) -> bool:
        with self._lock:
            items = self._state.get("custom_plugins") or []
            before = len(items)
            self._state["custom_plugins"] = [it for it in items if it.get("id") != plugin_id]
            if len(self._state["custom_plugins"]) == before:
                return False
            plugins = self._state.get("plugins") or {}
            plugins.pop(plugin_id, None)
            self._save()
            return True

    def get_actor_plugin_stars(self, actor_id: str) -> set[str]:
        key = actor_id or "default"
        with self._lock:
            bucket = (self._state.get("plugin_stars") or {}).get(key) or []
            return {str(pid) for pid in bucket if pid}

    def get_plugin_star_counts(self) -> dict[str, int]:
        counts: dict[str, int] = {}
        with self._lock:
            for pids in (self._state.get("plugin_stars") or {}).values():
                for pid in set(pids or []):
                    counts[str(pid)] = counts.get(str(pid), 0) + 1
        return counts

    def toggle_actor_plugin_star(self, actor_id: str, plugin_id: str) -> tuple[bool, int]:
        key = actor_id or "default"
        with self._lock:
            stars = self._state.setdefault("plugin_stars", {})
            bucket = [str(pid) for pid in (stars.get(key) or []) if pid]
            if plugin_id in bucket:
                bucket = [pid for pid in bucket if pid != plugin_id]
                starred = False
            else:
                bucket.insert(0, plugin_id)
                starred = True
            stars[key] = bucket
            self._save()
            total = sum(1 for pids in stars.values() if plugin_id in (pids or []))
            return starred, total


# ---------------------------------------------------------------------------
# Emby / Jellyfin Connector
# ---------------------------------------------------------------------------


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


async def emby_fetch_catalog_items(
    source: dict[str, Any],
    client: httpx.AsyncClient,
) -> tuple[list[dict[str, Any]], str]:
    """Fetch movies and series from Emby/Jellyfin into unified Cinema schema."""
    source_id = source["id"]
    base_url = validate_remote_url(source["url"])
    _, user_id, _ = await emby_authenticate(source, client)
    if not user_id:
        raise ValueError("未能从 Emby/Jellyfin 获取有效用户 ID")

    resp, user_id = await emby_request_with_auth(
        source,
        client,
        "GET",
        f"{base_url}/Users/{quote(user_id)}/Items",
        params={
            "IncludeItemTypes": "Movie,Series",
            "Recursive": "true",
            "Fields": "Overview,Genres,CommunityRating,ProductionYear,RunTimeTicks,Path,MediaStreams,MediaSources,ProviderIds,ImageTags,BackdropImageTags,People,UserData",
            "Limit": "250",
        },
    )
    resp.raise_for_status()
    raw_items = (resp.json() or {}).get("Items") or []

    results: list[dict[str, Any]] = []
    for raw in raw_items:
        item_id = str(raw.get("Id") or "")
        if not item_id:
            continue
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

        results.append(
            {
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
        )
    return results, user_id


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


# ---------------------------------------------------------------------------
# WebDAV / Alist Connector
# ---------------------------------------------------------------------------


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
