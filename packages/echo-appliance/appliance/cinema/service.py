"""Cinema catalog builder: scans local NAS media + NFO/sidecars, merges Emby/Jellyfin & WebDAV, and applies TMDB metadata."""

from __future__ import annotations

import asyncio
import copy
import shutil
import threading
import time
from collections.abc import Iterable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx

from .catalog_builder import (
    _IGNORED_DIR_NAMES,
    _MAX_LOCAL_SCAN_ITEMS,
    _series_group_key,
    _tmdb_image_url,
    apply_actor_progress_and_favorites,
    apply_cached_overrides,
    assemble_file_entries,
    enrich_with_nfo_and_tmdb,
    resolve_local_media_path,
    scan_local_media_items,
    to_rel_posix,
)
from .discovery import discover_cinema_environment
from .local_index import LocalMediaIndex
from .open_protocols import iptv_fetch_catalog_items, stremio_fetch_catalog_items
from .plugins import (
    CINEMA_SOURCE_PLUGINS,
    encode_cinema_plugin_share_code,
    get_open_cinema_items,
    get_streaming_channels,
)
from .remote_sync_store import RemoteSyncStore
from .scrape_orchestrator import (
    _MAX_AUTO_SCRAPE_ITEMS,
    _NEGATIVE_SCRAPE_TTL_SECONDS,
    apply_manual_scrape_match,
    collect_auto_scrape_targets,
    create_auto_scrape_task,
    prewarm_poster,
    run_manual_scrape,
    search_scrape_candidates_for_store,
)
from .scraper import CinemaArtCache
from .sources import (
    CinemaStateStore,
    emby_fetch_catalog_items,
    emby_report_progress,
    emby_sync_catalog_items,
    validate_httpx_redirect_response,
    validate_remote_url,
    webdav_crawl_items,
)
from .state_store import source_matches_plugin

_DEFAULT_EMBY_FETCH_CATALOG_ITEMS = emby_fetch_catalog_items

_CATALOG_CACHE_TTL_SECONDS = 30.0


class CinemaLibraryService:
    """Unified media catalog coordinator across local NAS folders, Emby/Jellyfin, and WebDAV."""

    def __init__(
        self,
        *,
        store: CinemaStateStore,
        nas_root: Path | None = None,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self.store = store
        self.nas_root = nas_root
        self._external_client = http_client
        self.art_cache = CinemaArtCache(store.path.parent / "art_cache")
        self.local_index = LocalMediaIndex(store.path.parent / "cinema_local_index.db")
        self.remote_sync_store = RemoteSyncStore(store.path.parent / "cinema_remote_sync.db")
        self._last_local_index_stats: dict[str, Any] = {}
        self._negative_cache: dict[str, float] = {}
        self._cache_lock = threading.RLock()
        self._catalog_cache: dict[tuple[str, bool], tuple[float, dict[str, Any]]] = {}
        self._iptv_allowed_urls: dict[str, set[str]] = {}
        self._iptv_allowed_hosts: dict[str, set[str]] = {}
        self.store.register_on_change(self._invalidate_catalog_cache)
        self._auto_scrape_task: asyncio.Task[Any] | None = None
        self._scrape_status: dict[str, Any] = {
            "running": False,
            "total": 0,
            "processed": 0,
            "scraped": 0,
            "failed": 0,
            "current_title": None,
            "last_run_at": None,
            "last_error": None,
        }

    def _invalidate_catalog_cache(self) -> None:
        with self._cache_lock:
            self._catalog_cache.clear()

    def register_iptv_allowed_targets(self, source_id: str, target_urls: Iterable[str]) -> None:
        """Record upstream stream/playlist hosts & URLs discovered from a trusted IPTV source."""
        with self._cache_lock:
            urls_set = self._iptv_allowed_urls.setdefault(source_id, set())
            hosts_set = self._iptv_allowed_hosts.setdefault(source_id, set())
            for raw in target_urls:
                cleaned = (raw or "").strip()
                if not cleaned:
                    continue
                urls_set.add(cleaned)
                host = (urlparse(cleaned).hostname or "").strip().lower()
                if host:
                    hosts_set.add(host)

    def is_iptv_url_allowed(self, source: dict[str, Any], target_url: str) -> bool:
        """Verify ``target_url`` matches the configured IPTV source host or a discovered playlist/HLS host."""
        source_id = str(source.get("id") or "")
        cleaned = validate_remote_url(target_url)
        target_host = (urlparse(cleaned).hostname or "").strip().lower()
        src_host = (urlparse(str(source.get("url") or "")).hostname or "").strip().lower()
        if src_host and target_host == src_host:
            return True
        with self._cache_lock:
            if cleaned in self._iptv_allowed_urls.get(source_id, ()):
                return True
            if target_host and target_host in self._iptv_allowed_hosts.get(source_id, ()):
                return True
        return False

    def get_scrape_status(self) -> dict[str, Any]:
        """Return current background/manual scrape progress snapshot."""
        return dict(self._scrape_status)

    def _create_client(
        self,
        *,
        timeout: float | None = 12.0,
        require_public_redirects: bool = False,
    ) -> httpx.AsyncClient:
        if self._external_client is not None:
            return self._external_client

        async def _check_redirect(resp: httpx.Response) -> None:
            validate_httpx_redirect_response(resp, require_public=require_public_redirects)

        return httpx.AsyncClient(
            timeout=timeout,
            follow_redirects=True,
            event_hooks={"response": [_check_redirect]},
        )

    @property
    def owns_client(self) -> bool:
        return self._external_client is None

    @staticmethod
    def ffmpeg_available() -> bool:
        """Return True when ffmpeg binary is available on PATH."""
        return bool(shutil.which("ffmpeg"))

    def resolve_local_path(self, rel_path: str) -> Path:
        """Safely resolve a NAS-relative path inside ``nas_root``."""
        return resolve_local_media_path(self.nas_root, rel_path)

    def _to_rel_posix(self, target: Path) -> str | None:
        return to_rel_posix(self.nas_root, target)

    def scan_local_items(self, can_read: Any | None = None) -> list[dict[str, Any]]:
        """Scan local NAS video files using the incremental SQLite media index."""
        stats: dict[str, Any] = {}
        items = scan_local_media_items(
            self.nas_root,
            ffmpeg_available=self.ffmpeg_available(),
            can_read=can_read,
            local_index=self.local_index,
            stats_out=stats,
        )
        self._last_local_index_stats = stats
        return items

    def _enrich_with_nfo_and_tmdb(
        self,
        *,
        media_type: str,
        title: str,
        year: int | None,
        nfo: dict[str, Any],
        structured: bool,
        scraper_cfg: dict[str, Any],
        tmdb_id: str | None = None,
        item_id: str | None = None,
    ) -> dict[str, Any]:
        return enrich_with_nfo_and_tmdb(
            self.store,
            media_type=media_type,
            title=title,
            year=year,
            nfo=nfo,
            structured=structured,
            scraper_cfg=scraper_cfg,
            tmdb_id=tmdb_id,
            item_id=item_id,
        )

    def _assemble_file_entries(
        self,
        raw_files: list[dict[str, Any]],
        scraper_cfg: dict[str, Any],
    ) -> list[dict[str, Any]]:
        return assemble_file_entries(self.store, raw_files, scraper_cfg)

    async def build_catalog(
        self,
        *,
        actor_id: str,
        can_read: Any | None = None,
        refresh_remote: bool = True,
        auto_scrape: bool = True,
        offset: int = 0,
        limit: int | None = None,
    ) -> dict[str, Any]:
        """Build unified Cinema catalog across local NAS and enabled remote sources."""
        cache_key = (actor_id or "default", bool(refresh_remote))
        now_mono = time.monotonic()
        with self._cache_lock:
            cached = self._catalog_cache.get(cache_key)
            if cached and (now_mono - cached[0]) < _CATALOG_CACHE_TTL_SECONDS:
                snapshot = copy.deepcopy(cached[1])
                snapshot["scrape_status"] = self.get_scrape_status()
                if limit is not None:
                    full_items = snapshot["items"]
                    paged = full_items[offset : offset + limit]
                    snapshot["items"] = paged
                    snapshot["pagination"] = {
                        "total": len(full_items),
                        "offset": offset,
                        "limit": limit,
                        "has_more": (offset + len(paged)) < len(full_items),
                    }
                return snapshot

        scraper_cfg = self.store.get_scraper(redacted=False)
        scraper_public = self.store.get_scraper(redacted=True)
        local_raw = await asyncio.to_thread(self.scan_local_items, can_read)

        sources_raw = self.store.list_sources(redacted=False)
        emby_items: list[dict[str, Any]] = []
        remote_sync_stats: dict[str, dict[str, Any]] = {}
        webdav_raw: list[dict[str, Any]] = []
        iptv_items: list[dict[str, Any]] = []
        stremio_items: list[dict[str, Any]] = []
        sources_connected = 0
        ffmpeg_ok = self.ffmpeg_available()

        if refresh_remote:
            enabled_sources = [src for src in sources_raw if src.get("enabled", True)]
            if enabled_sources:
                client = self._create_client()
                try:

                    async def _fetch_source(
                        src: dict[str, Any],
                    ) -> tuple[str, str, list[dict[str, Any]], str | None, str | None, dict[str, Any] | None]:
                        kind = src["kind"]
                        sid = src["id"]
                        try:
                            if kind in {"emby", "jellyfin"}:
                                if emby_fetch_catalog_items is not _DEFAULT_EMBY_FETCH_CATALOG_ITEMS:
                                    fetched, uid = await emby_fetch_catalog_items(src, client)
                                    return sid, kind, fetched, uid, None, None
                                fetched, uid, sync_meta = await emby_sync_catalog_items(
                                    src, client, self.remote_sync_store
                                )
                                return sid, kind, fetched, uid, None, sync_meta
                            if kind == "webdav":
                                fetched_wd = await webdav_crawl_items(
                                    src, client, ffmpeg_available=ffmpeg_ok
                                )
                                return sid, kind, fetched_wd, None, None, None
                            if kind == "iptv":
                                fetched_iptv = await iptv_fetch_catalog_items(
                                    src, client, ffmpeg_available=ffmpeg_ok
                                )
                                allowed_targets: list[str] = []
                                for row in fetched_iptv:
                                    surl = str(row.get("stream_url") or "")
                                    qs = parse_qs(urlparse(surl).query)
                                    allowed_targets.extend(qs.get("url") or [])
                                self.register_iptv_allowed_targets(sid, allowed_targets)
                                return sid, kind, fetched_iptv, None, None, None
                            if kind == "stremio":
                                fetched_stremio = await stremio_fetch_catalog_items(src, client)
                                return sid, kind, fetched_stremio, None, None, None
                            return sid, kind, [], None, None, None
                        except Exception as exc:  # noqa: BLE001
                            return sid, kind, [], None, str(exc), None

                    fetched_batches = await asyncio.gather(
                        *(_fetch_source(src) for src in enabled_sources),
                        return_exceptions=True,
                    )
                    sync_now = datetime.now(UTC).isoformat()
                    with self.store.batch_writes():
                        for entry in fetched_batches:
                            if isinstance(entry, Exception):
                                continue
                            sid, kind, items_batch, uid, err_msg, sync_meta = entry
                            if err_msg is not None:
                                self.store.update_source_status(sid, last_error=err_msg)
                                continue
                            sources_connected += 1
                            if kind in {"emby", "jellyfin"}:
                                emby_items.extend(items_batch)
                                if sync_meta is not None:
                                    remote_sync_stats[sid] = sync_meta
                                self.store.update_source_status(
                                    sid, user_id=uid, last_sync_at=sync_now, last_error=None
                                )
                            elif kind == "webdav":
                                webdav_raw.extend(items_batch)
                                self.store.update_source_status(
                                    sid, last_sync_at=sync_now, last_error=None
                                )
                            elif kind == "iptv":
                                iptv_items.extend(items_batch)
                                self.store.update_source_status(
                                    sid, last_sync_at=sync_now, last_error=None
                                )
                            elif kind == "stremio":
                                stremio_items.extend(items_batch)
                                self.store.update_source_status(
                                    sid, last_sync_at=sync_now, last_error=None
                                )
                finally:
                    if self.owns_client:
                        await client.aclose()

        combined = (
            self._assemble_file_entries(local_raw + webdav_raw, scraper_cfg)
            + emby_items
            + iptv_items
            + stremio_items
        )
        plugin_states = self.store.list_plugin_states()
        if plugin_states.get("open_cinema"):
            combined.extend(get_open_cinema_items())

        apply_cached_overrides(self.store, combined, scraper_cfg)
        continue_watching = apply_actor_progress_and_favorites(self.store, combined, actor_id)

        movies_count = sum(1 for it in combined if it["media_type"] == "movie")
        series_count = sum(1 for it in combined if it["media_type"] == "series")
        local_count = sum(1 for it in combined if it["source_kind"] == "local")

        if auto_scrape and refresh_remote:
            self.schedule_auto_scrape(combined)

        result = {
            "items": combined,
            "continue_watching": continue_watching[:12],
            "stats": {
                "total_items": len(combined),
                "movies": movies_count,
                "series": series_count,
                "local_items": local_count,
                "remote_items": len(combined) - local_count,
                "sources_connected": sources_connected,
                "tmdb_configured": scraper_public["has_tmdb_api_key"],
                "ffmpeg_available": self.ffmpeg_available(),
                "favorites_count": sum(1 for it in combined if it.get("is_favorite")),
                "local_index": dict(self._last_local_index_stats),
                "remote_sync": remote_sync_stats,
            },
            "sources": self.store.list_sources(redacted=True),
            "scraper": scraper_public,
            "plugins": self.list_plugins_with_status(actor_id=actor_id),
            "channels": self.list_enabled_channels(),
            "watchlist": self.store.list_watchlist(),
            "scrape_status": self.get_scrape_status(),
        }
        with self._cache_lock:
            self._catalog_cache[cache_key] = (time.monotonic(), copy.deepcopy(result))
        if limit is not None:
            out = copy.deepcopy(result)
            full_items = out["items"]
            paged = full_items[offset : offset + limit]
            out["items"] = paged
            out["pagination"] = {
                "total": len(full_items),
                "offset": offset,
                "limit": limit,
                "has_more": (offset + len(paged)) < len(full_items),
            }
            return out
        return result

    def list_enabled_channels(self) -> list[dict[str, Any]]:
        """Return currently enabled built-in and custom streaming channel plugins."""
        return get_streaming_channels(
            self.store.list_plugin_states(),
            custom_plugins=self.store.list_custom_plugins(),
        )

    def list_plugins_with_status(self, actor_id: str = "default") -> list[dict[str, Any]]:
        """Combine static + custom plugin catalogs with enabled status, community stars, and share codes."""
        plugin_states = self.store.list_plugin_states()
        sources = self.store.list_sources(redacted=True)
        scraper = self.store.get_scraper(redacted=True)
        starred_ids = self.store.get_actor_plugin_stars(actor_id)
        star_counts = self.store.get_plugin_star_counts()
        all_entries = [*self.store.list_custom_plugins(), *CINEMA_SOURCE_PLUGINS]
        result: list[dict[str, Any]] = []
        for entry in all_entries:
            pid = entry["id"]
            kind = entry["source_kind"]
            is_custom = bool(entry.get("is_custom", False))
            matched_sources = [
                s for s in sources if s.get("enabled", True) and source_matches_plugin(s, entry)
            ]
            if kind == "channel":
                enabled = bool(plugin_states.get(pid, entry.get("default_enabled", True)))
            elif pid == "open_cinema":
                enabled = bool(plugin_states.get("open_cinema", False))
            elif pid == "tvmaze_scraper":
                enabled = bool(plugin_states.get("tvmaze_scraper", True))
            elif pid == "tmdb_scraper":
                enabled = bool(scraper.get("has_tmdb_api_key"))
            else:
                enabled = len(matched_sources) > 0
            result.append(
                {
                    **entry,
                    "art_url": entry.get("art_url")
                    or f"/api/appliance/cinema/channel-art/{pid}?v=2",
                    "share_code": encode_cinema_plugin_share_code(entry),
                    "starred": pid in starred_ids,
                    "star_count": star_counts.get(pid, 0),
                    "is_custom": is_custom,
                    "enabled": enabled,
                    "connected_count": len(matched_sources),
                }
            )
        return result

    async def discover_environment(self) -> dict[str, Any]:
        """Auto-discover local NAS video folders and LAN/host Emby, Jellyfin, Alist, Plex services."""
        return await discover_cinema_environment(
            nas_root=self.nas_root,
            http_client=self._external_client,
        )

    async def _prewarm_poster(self, meta: dict[str, Any], client: httpx.AsyncClient) -> None:
        await prewarm_poster(self.art_cache, meta, client)

    def _collect_auto_scrape_targets(self, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return collect_auto_scrape_targets(self.store, self._negative_cache, items)

    def schedule_auto_scrape(self, items: list[dict[str, Any]]) -> bool:
        """Queue non-blocking background scraping for uncached library items lacking posters."""
        scraper_cfg = self.store.get_scraper(redacted=False)
        if not bool(scraper_cfg.get("enabled", True)) or not bool(
            scraper_cfg.get("auto_scrape", True)
        ):
            return False
        plugin_states = self.store.list_plugin_states()
        if not str(scraper_cfg.get("tmdb_api_key") or "").strip() and not bool(
            plugin_states.get("tvmaze_scraper", True)
        ):
            return False
        if self._scrape_status.get("running") or (
            self._auto_scrape_task is not None and not self._auto_scrape_task.done()
        ):
            return False

        targets = self._collect_auto_scrape_targets(items)
        if not targets:
            return False

        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return False

        self._auto_scrape_task = create_auto_scrape_task(
            store=self.store,
            art_cache=self.art_cache,
            negative_cache=self._negative_cache,
            scrape_status=self._scrape_status,
            create_client=self._create_client,
            owns_client=self.owns_client,
            targets=targets,
            scraper_cfg=scraper_cfg,
            plugin_states=plugin_states,
            loop=loop,
        )
        return True

    async def scrape_metadata(
        self,
        *,
        actor_id: str,
        can_read: Any | None = None,
        item_id: str | None = None,
        force: bool = False,
    ) -> dict[str, Any]:
        """Scrape unified metadata & posters via TMDB (if keyed) and zero-key Cinemeta/Bangumi/TVMaze."""
        scraper_cfg = self.store.get_scraper(redacted=False)
        api_key = str(scraper_cfg.get("tmdb_api_key") or "").strip()
        plugin_states = self.store.list_plugin_states()
        tvmaze_enabled = bool(plugin_states.get("tvmaze_scraper", True))
        if not api_key and not tvmaze_enabled:
            return {
                "ok": False,
                "scraped": 0,
                "skipped": 0,
                "failed": 0,
                "error": "请先启用免 Key 自动刮削或配置 TMDB API Key",
                "scraper": self.store.get_scraper(redacted=True),
            }

        catalog = await self.build_catalog(
            actor_id=actor_id,
            can_read=can_read,
            refresh_remote=True,
            auto_scrape=False,
        )
        return await run_manual_scrape(
            store=self.store,
            art_cache=self.art_cache,
            scrape_status=self._scrape_status,
            create_client=self._create_client,
            owns_client=self.owns_client,
            items=catalog["items"],
            scraper_cfg=scraper_cfg,
            plugin_states=plugin_states,
            item_id=item_id,
            force=force,
        )

    async def search_scrape_matches(
        self,
        query: str,
        media_type: str = "movie",
    ) -> list[dict[str, Any]]:
        """Search multi-engine metadata providers for manual visual poster selection."""
        return await search_scrape_candidates_for_store(
            self.store,
            self._create_client,
            self.owns_client,
            query,
            media_type,
        )

    async def apply_scrape_match(self, item_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        """Persist user-selected poster/metadata match to override cache and pre-warm disk art."""
        return await apply_manual_scrape_match(
            self.store,
            self.art_cache,
            self._create_client,
            self.owns_client,
            item_id,
            payload,
        )

    async def sync_remote_progress(
        self,
        *,
        source_id: str | None,
        remote_item_id: str | None,
        position: float,
        completed: bool,
    ) -> None:
        if not source_id or not remote_item_id:
            return
        source = self.store.get_source(source_id)
        if not source or source.get("kind") not in {"emby", "jellyfin"}:
            return
        client = self._create_client(timeout=6.0)
        try:
            await emby_report_progress(source, remote_item_id, position, completed, client)
        except Exception:
            pass
        finally:
            if self.owns_client:
                await client.aclose()


__all__ = [
    "CinemaLibraryService",
    "_CATALOG_CACHE_TTL_SECONDS",
    "_IGNORED_DIR_NAMES",
    "_MAX_AUTO_SCRAPE_ITEMS",
    "_MAX_LOCAL_SCAN_ITEMS",
    "_NEGATIVE_SCRAPE_TTL_SECONDS",
    "_series_group_key",
    "_tmdb_image_url",
]
