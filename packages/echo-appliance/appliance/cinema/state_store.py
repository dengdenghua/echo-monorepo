"""Thread-safe atomic JSON state persistence for Cinema sources, scraper settings, cache, and progress."""

from __future__ import annotations

import json
import os
import re
import threading
import time
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from .emby_connector import invalidate_emby_auth_cache
from .source_security import (
    DEFAULT_TMDB_IMAGE_BASE,
    _utc_now_iso,
    validate_remote_url,
)


def source_matches_plugin(source: dict[str, Any], plugin: dict[str, Any]) -> bool:
    """Use the persisted owner when present, falling back to pre-owner records."""
    kind = plugin["source_kind"]
    if source["kind"] != kind:
        return False
    if source.get("plugin_id"):
        return source["plugin_id"] == plugin["id"]
    if plugin.get("is_custom"):
        return source.get("name") == plugin["name"] or (
            bool(plugin.get("preset_url"))
            and source["url"].rstrip("/") == plugin["preset_url"].rstrip("/")
        )
    if kind == "webdav":
        path = plugin.get("preset_base_path", "/")
        return (
            source.get("name") == plugin["name"]
            or plugin["id"] in source.get("name", "").lower()
            or (path != "/" and source.get("base_path") == path)
            or (plugin["id"] == "webdav_nas" and source.get("base_path", "/") == "/")
        )
    return kind in {"emby", "jellyfin", "iptv", "stremio"}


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
            "plugin_id": source.get("plugin_id"),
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
        source_id = str(payload.get("id") or "").strip()
        plugin_id = payload.get("plugin_id")
        now = _utc_now_iso()

        with self._lock:
            # Preserve the source ID (and its playback history) when a phone retries
            # the same save. Distinct accounts and WebDAV mounts remain independent.
            if not source_id and plugin_id:
                for item in self._state["sources"]:
                    if (
                        item["kind"] == kind
                        and (
                            item.get("plugin_id") == plugin_id
                            or (not item.get("plugin_id") and item["name"] == name)
                        )
                        and item["url"].rstrip("/") == url.rstrip("/")
                        and item.get("base_path", "/").rstrip("/") == base_path.rstrip("/")
                        and item.get("username", "") == str(payload.get("username") or "").strip()
                    ):
                        source_id = item["id"]
                        break
            source_id = source_id or f"src_{uuid.uuid4().hex[:10]}"
            existing_idx = next(
                (i for i, item in enumerate(self._state["sources"]) if item.get("id") == source_id),
                -1,
            )
            prev = self._state["sources"][existing_idx] if existing_idx >= 0 else {}
            record = {
                "id": source_id,
                "plugin_id": plugin_id or prev.get("plugin_id"),
                "name": name,
                "kind": kind,
                "url": url,
                "username": str(
                    payload.get("username")
                    if payload.get("username") is not None
                    else prev.get("username") or ""
                ).strip(),
                "password": str(payload["password"])
                if payload.get("password")
                else str(prev.get("password") or ""),
                "api_key": str(payload["api_key"]).strip()
                if payload.get("api_key")
                else str(prev.get("api_key") or ""),
                "user_id": str(
                    payload.get("user_id")
                    if payload.get("user_id") is not None
                    else prev.get("user_id") or ""
                ).strip(),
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

    def set_plugin_sources_enabled(self, plugin: dict[str, Any], enabled: bool) -> bool:
        """Toggle the saved sources used by the catalog, preserving settings."""
        with self._lock:
            matches = [s for s in self._state["sources"] if source_matches_plugin(s, plugin)]
            if not matches:
                return False
            for source in matches:
                source["enabled"] = enabled
                source["updated_at"] = _utc_now_iso()
            self._save()
            return True

    def update_source_status(
        self,
        source_id: str,
        *,
        user_id: str | None = None,
        last_sync_at: str | None = None,
        last_error: str | None = None,
    ) -> None:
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
            self._state["sources"] = [
                item for item in self._state["sources"] if item.get("id") != source_id
            ]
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
        target_for_check = (
            cleaned.replace("{query}", "demo") if allow_query_placeholder else cleaned
        )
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
        summary = str(
            payload.get("summary") or f"由 {author} 分享的 {kind.upper()} 影视插件"
        ).strip()[:300]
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
        plugin_id = (
            raw_id
            if raw_id.startswith("custom_") and len(raw_id) <= 48
            else f"custom_{uuid.uuid4().hex[:10]}"
        )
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


__all__ = ["CinemaStateStore"]
