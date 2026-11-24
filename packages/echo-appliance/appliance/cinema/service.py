"""Cinema catalog builder: scans local NAS media + NFO/sidecars, merges Emby/Jellyfin & WebDAV, and applies TMDB metadata."""

from __future__ import annotations

import asyncio
import copy
from datetime import datetime, timezone
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import threading
import time
from typing import Any, Iterable
from urllib.parse import parse_qs, quote, urlparse

import httpx

from .discovery import discover_cinema_environment
from .parser import (
    IMAGE_EXTENSIONS,
    VIDEO_EXTENSIONS,
    discover_local_sidecars,
    parse_media_filename,
    parse_nfo_xml,
)
from .open_protocols import iptv_fetch_catalog_items, stremio_fetch_catalog_items
from .plugins import (
    CINEMA_SOURCE_PLUGINS,
    encode_cinema_plugin_share_code,
    get_open_cinema_items,
    get_streaming_channels,
)
from .scraper import (
    CinemaArtCache,
    build_proxied_art_url,
    scrape_unified_metadata,
    search_scrape_candidates,
)
from .sources import (
    CinemaStateStore,
    emby_fetch_catalog_items,
    emby_fetch_series_episodes,
    emby_report_progress,
    normalize_cache_key,
    validate_httpx_redirect_response,
    validate_remote_url,
    webdav_crawl_items,
)

_IGNORED_DIR_NAMES = frozenset({"@eadir", "#recycle", ".trashes", ".git", "__pycache__"})
_MAX_LOCAL_SCAN_ITEMS = 600
_NEGATIVE_SCRAPE_TTL_SECONDS = 600.0
_MAX_AUTO_SCRAPE_ITEMS = 30
_CATALOG_CACHE_TTL_SECONDS = 30.0


def _tmdb_image_url(image_base: str, path: str | None, size: str) -> str | None:
    if not path:
        return None
    cleaned = str(path).strip()
    if cleaned.startswith("/api/appliance/cinema/"):
        return cleaned
    if cleaned.startswith("http://") or cleaned.startswith("https://"):
        raw = cleaned
    else:
        base = (image_base or "https://image.tmdb.org/t/p").rstrip("/")
        raw = f"{base}/{size}/{cleaned.lstrip('/')}"
    return build_proxied_art_url(raw)


def _series_group_key(source_id: str, title: str) -> str:
    slug = re.sub(r"[\W_]+", " ", (title or "").lower()).strip()
    return f"{source_id}:{slug or title.lower()}"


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
        if self.nas_root is None:
            raise FileNotFoundError("未配置本地 NAS 媒体根目录")
        cleaned = (rel_path or "").replace("\\", "/").lstrip("/")
        if not cleaned or "\x00" in cleaned:
            raise ValueError("无效的媒体路径")
        parts = PurePosixPath(cleaned).parts
        if ".." in parts:
            raise ValueError("路径不能包含上级目录跳转")
        root_resolved = self.nas_root.resolve()
        candidate = (root_resolved / Path(*parts)).resolve()
        if not candidate.is_relative_to(root_resolved):
            raise ValueError("访问路径超出媒体目录范围")
        if not candidate.exists() or not candidate.is_file():
            raise FileNotFoundError(f"媒体文件不存在: {cleaned}")
        return candidate

    def _to_rel_posix(self, target: Path) -> str | None:
        if self.nas_root is None:
            return None
        try:
            rel = target.resolve().relative_to(self.nas_root.resolve())
            return rel.as_posix()
        except ValueError:
            return None

    def scan_local_items(self, can_read: Any | None = None) -> list[dict[str, Any]]:
        """Scan local NAS video files, sidecars, and NFO files safely."""
        if self.nas_root is None or not self.nas_root.exists():
            return []

        root = self.nas_root.resolve()
        ffmpeg_ok = self.ffmpeg_available()
        discovered: list[dict[str, Any]] = []
        folder_cache: dict[Path, list[Path]] = {}

        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = sorted(
                d for d in dirnames if not d.startswith(".") and d.lower() not in _IGNORED_DIR_NAMES
            )
            current_dir = Path(dirpath)
            file_paths = [current_dir / name for name in sorted(filenames)]
            folder_cache[current_dir] = file_paths

            for file_path in file_paths:
                if len(discovered) >= _MAX_LOCAL_SCAN_ITEMS:
                    break
                ext = file_path.suffix.lower()
                if ext not in VIDEO_EXTENSIONS:
                    continue
                rel_posix = file_path.relative_to(root).as_posix()
                if can_read is not None and not can_read(rel_posix):
                    continue

                parent_files = folder_cache.get(current_dir.parent)
                sidecars = discover_local_sidecars(file_path, file_paths, parent_files)
                parsed = parse_media_filename(rel_posix)

                nfo_meta: dict[str, Any] = {}
                for nfo_key in ("show_nfo", "nfo", "episode_nfo"):
                    nfo_path = sidecars.get(nfo_key)
                    if isinstance(nfo_path, Path) and nfo_path.exists():
                        try:
                            nfo_parsed = parse_nfo_xml(nfo_path.read_text(encoding="utf-8", errors="replace"))
                            if nfo_parsed:
                                nfo_meta.update({k: v for k, v in nfo_parsed.items() if v is not None and v != []})
                        except OSError:
                            pass

                poster_rel = self._to_rel_posix(sidecars["poster"]) if sidecars.get("poster") else None
                backdrop_rel = self._to_rel_posix(sidecars["backdrop"]) if sidecars.get("backdrop") else None
                subtitles = []
                for sub in sidecars.get("subtitles") or []:
                    sub_rel = self._to_rel_posix(Path(sub["path"]))
                    if sub_rel:
                        sub_url = f"/api/appliance/cinema/subtitles?path={quote(sub_rel)}"
                        sub_fmt = str(sub.get("format") or "").lower()
                        sub_entry: dict[str, Any] = {
                            "id": f"local:sub:{sub_rel}",
                            "lang": sub["lang"],
                            "label": sub["label"],
                            "format": sub_fmt or "vtt",
                            "url": sub_url,
                        }
                        if sub_fmt in {"ass", "ssa"}:
                            sub_entry["styled_url"] = f"{sub_url}&format=ass-json"
                        subtitles.append(sub_entry)

                fallback_stream = (
                    f"/api/appliance/cinema/local-transcode?path={quote(rel_posix)}"
                    if ffmpeg_ok
                    else None
                )
                try:
                    stat = file_path.stat()
                    size_bytes = stat.st_size
                    mtime = stat.st_mtime
                except OSError:
                    size_bytes = 0
                    mtime = 0.0

                discovered.append(
                    {
                        "id": f"local:{rel_posix}",
                        "source_id": "local",
                        "source_kind": "local",
                        "source_name": "本地 NAS",
                        "path": rel_posix,
                        "parsed": parsed.to_dict(),
                        "nfo": nfo_meta,
                        "size_bytes": size_bytes,
                        "mtime": mtime,
                        "poster_url": f"/api/appliance/cinema/local-art?path={quote(poster_rel)}" if poster_rel else None,
                        "backdrop_url": f"/api/appliance/cinema/local-art?path={quote(backdrop_rel)}" if backdrop_rel else None,
                        "stream_url": f"/api/appliance/files/download?path={quote(rel_posix)}",
                        "fallback_stream_url": fallback_stream,
                        "subtitles": subtitles,
                    }
                )
            if len(discovered) >= _MAX_LOCAL_SCAN_ITEMS:
                break

        return discovered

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
        image_base = scraper_cfg.get("image_base") or "https://image.tmdb.org/t/p"
        item_override = self.store.get_cached_metadata([f"item:{item_id}"]) if item_id else None
        cache_keys: list[str] = []
        effective_tmdb = nfo.get("tmdb_id") or tmdb_id
        if effective_tmdb:
            cache_keys.append(normalize_cache_key(media_type, title, year, str(effective_tmdb)))
        cache_keys.append(normalize_cache_key(media_type, title, year))
        if year is not None:
            cache_keys.append(normalize_cache_key(media_type, title, None))
        cached = item_override or self.store.get_cached_metadata(cache_keys) or {}

        use_cached_title = bool(item_override) or structured
        final_title = nfo.get("title") or (cached.get("title") if use_cached_title else None) or title
        return {
            "has_item_override": bool(item_override),
            "title": final_title,
            "original_title": nfo.get("original_title") or cached.get("original_title"),
            "overview": nfo.get("overview") or cached.get("overview") or "",
            "tagline": nfo.get("tagline") or cached.get("tagline") or "",
            "year": nfo.get("year") or year or cached.get("year"),
            "rating": nfo.get("rating") or cached.get("rating"),
            "runtime_minutes": nfo.get("runtime_minutes") or cached.get("runtime_minutes"),
            "genres": nfo.get("genres") or cached.get("genres") or [],
            "directors": nfo.get("directors") or cached.get("directors") or [],
            "cast": nfo.get("cast") or cached.get("cast") or [],
            "tmdb_id": str(effective_tmdb or cached.get("tmdb_id") or "") or None,
            "tmdb_poster_url": _tmdb_image_url(image_base, cached.get("poster_path"), "w500"),
            "tmdb_backdrop_url": _tmdb_image_url(image_base, cached.get("backdrop_path"), "w1280"),
        }

    def _assemble_file_entries(
        self,
        raw_files: list[dict[str, Any]],
        scraper_cfg: dict[str, Any],
    ) -> list[dict[str, Any]]:
        movies: list[dict[str, Any]] = []
        series_buckets: dict[str, list[dict[str, Any]]] = {}

        for entry in raw_files:
            parsed = entry["parsed"]
            nfo = entry.get("nfo") or {}
            is_episode = parsed["media_type"] == "episode" or (
                nfo.get("season") is not None and nfo.get("episode") is not None
            )
            if not is_episode:
                meta = self._enrich_with_nfo_and_tmdb(
                    media_type="movie",
                    title=parsed["title"],
                    year=parsed.get("year"),
                    nfo=nfo,
                    structured=bool(parsed.get("structured")),
                    scraper_cfg=scraper_cfg,
                    item_id=entry["id"],
                )
                movies.append(
                    {
                        "id": entry["id"],
                        "path": entry.get("path") or entry.get("remote_path"),
                        "source_id": entry["source_id"],
                        "source_kind": entry["source_kind"],
                        "source_name": entry["source_name"],
                        "media_type": "movie",
                        "structured": bool(parsed.get("structured") or nfo or meta["has_item_override"]),
                        "title": meta["title"],
                        "original_title": meta["original_title"],
                        "overview": meta["overview"],
                        "tagline": meta["tagline"],
                        "year": meta["year"],
                        "rating": meta["rating"],
                        "runtime_minutes": meta["runtime_minutes"],
                        "genres": meta["genres"],
                        "directors": meta["directors"],
                        "cast": meta["cast"],
                        "tmdb_id": meta["tmdb_id"],
                        "badges": parsed.get("badges") or [],
                        "poster_url": meta["tmdb_poster_url"]
                        if meta["has_item_override"] and meta["tmdb_poster_url"]
                        else (entry.get("poster_url") or meta["tmdb_poster_url"]),
                        "backdrop_url": meta["tmdb_backdrop_url"]
                        if meta["has_item_override"] and meta["tmdb_backdrop_url"]
                        else (entry.get("backdrop_url") or meta["tmdb_backdrop_url"]),
                        "stream_url": entry["stream_url"],
                        "fallback_stream_url": entry.get("fallback_stream_url"),
                        "subtitles": entry.get("subtitles") or [],
                        "duration_seconds": (meta["runtime_minutes"] * 60) if meta["runtime_minutes"] else 0,
                        "resume_seconds": 0,
                        "episode_count": 1,
                        "episodes": [],
                    }
                )
            else:
                series_title = nfo.get("show_title") or parsed.get("series_title") or parsed["title"]
                key = _series_group_key(entry["source_id"], series_title)
                series_buckets.setdefault(key, []).append(entry)

        series_items: list[dict[str, Any]] = []
        for bucket_key, ep_entries in series_buckets.items():
            first = ep_entries[0]
            first_parsed = first["parsed"]
            first_nfo = first.get("nfo") or {}
            raw_series_title = first_nfo.get("show_title") or first_parsed.get("series_title") or first_parsed["title"]
            series_id = f"series:{bucket_key}"
            meta = self._enrich_with_nfo_and_tmdb(
                media_type="series",
                title=raw_series_title,
                year=first_parsed.get("year"),
                nfo=first_nfo,
                structured=True,
                scraper_cfg=scraper_cfg,
                item_id=series_id,
            )

            episodes: list[dict[str, Any]] = []
            merged_badges: list[str] = []
            series_poster: str | None = meta["tmdb_poster_url"]
            series_backdrop: str | None = meta["tmdb_backdrop_url"]

            for ep in ep_entries:
                ep_p = ep["parsed"]
                ep_nfo = ep.get("nfo") or {}
                s_num = int(ep_nfo.get("season") or ep_p.get("season") or 1)
                e_num = int(ep_nfo.get("episode") or ep_p.get("episode") or 1)
                if not series_poster and ep.get("poster_url"):
                    series_poster = ep["poster_url"]
                if not series_backdrop and ep.get("backdrop_url"):
                    series_backdrop = ep["backdrop_url"]
                for b in ep_p.get("badges") or []:
                    if b not in merged_badges:
                        merged_badges.append(b)
                ep_title = ep_nfo.get("title") or f"第 {e_num} 集"
                episodes.append(
                    {
                        "id": ep["id"],
                        "path": ep.get("path") or ep.get("remote_path"),
                        "source_id": ep["source_id"],
                        "season": s_num,
                        "episode": e_num,
                        "code": f"S{s_num:02d}E{e_num:02d}",
                        "title": ep_title,
                        "overview": ep_nfo.get("overview") or "",
                        "badges": ep_p.get("badges") or [],
                        "duration_seconds": (ep_nfo["runtime_minutes"] * 60) if ep_nfo.get("runtime_minutes") else 0,
                        "resume_seconds": 0,
                        "still_url": ep.get("backdrop_url") or ep.get("poster_url"),
                        "stream_url": ep["stream_url"],
                        "fallback_stream_url": ep.get("fallback_stream_url"),
                        "subtitles": ep.get("subtitles") or [],
                    }
                )

            episodes.sort(key=lambda e: (e["season"], e["episode"], e["id"]))
            series_items.append(
                {
                    "id": f"series:{bucket_key}",
                    "source_id": first["source_id"],
                    "source_kind": first["source_kind"],
                    "source_name": first["source_name"],
                    "media_type": "series",
                    "structured": True,
                    "title": meta["title"],
                    "original_title": meta["original_title"],
                    "overview": meta["overview"],
                    "tagline": meta["tagline"],
                    "year": meta["year"],
                    "rating": meta["rating"],
                    "runtime_minutes": meta["runtime_minutes"],
                    "genres": meta["genres"],
                    "directors": meta["directors"],
                    "cast": meta["cast"],
                    "tmdb_id": meta["tmdb_id"],
                    "badges": merged_badges,
                    "poster_url": meta["tmdb_poster_url"]
                    if meta["has_item_override"] and meta["tmdb_poster_url"]
                    else (first.get("poster_url") or series_poster),
                    "backdrop_url": meta["tmdb_backdrop_url"]
                    if meta["has_item_override"] and meta["tmdb_backdrop_url"]
                    else (first.get("backdrop_url") or series_backdrop),
                    "stream_url": episodes[0]["stream_url"],
                    "fallback_stream_url": episodes[0].get("fallback_stream_url"),
                    "subtitles": episodes[0].get("subtitles") or [],
                    "duration_seconds": episodes[0].get("duration_seconds") or 0,
                    "resume_seconds": 0,
                    "episode_count": len(episodes),
                    "episodes": episodes,
                }
            )

        return movies + series_items

    async def build_catalog(
        self,
        *,
        actor_id: str,
        can_read: Any | None = None,
        refresh_remote: bool = True,
        auto_scrape: bool = True,
    ) -> dict[str, Any]:
        """Build unified Cinema catalog across local NAS and enabled remote sources."""
        cache_key = (actor_id or "default", bool(refresh_remote))
        now_mono = time.monotonic()
        with self._cache_lock:
            cached = self._catalog_cache.get(cache_key)
            if cached and (now_mono - cached[0]) < _CATALOG_CACHE_TTL_SECONDS:
                snapshot = copy.deepcopy(cached[1])
                snapshot["scrape_status"] = self.get_scrape_status()
                return snapshot

        scraper_cfg = self.store.get_scraper(redacted=False)
        scraper_public = self.store.get_scraper(redacted=True)
        local_raw = await asyncio.to_thread(self.scan_local_items, can_read)

        sources_raw = self.store.list_sources(redacted=False)
        emby_items: list[dict[str, Any]] = []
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
                    async def _fetch_source(src: dict[str, Any]) -> tuple[str, str, list[dict[str, Any]], str | None, str | None]:
                        kind = src["kind"]
                        sid = src["id"]
                        try:
                            if kind in {"emby", "jellyfin"}:
                                fetched, uid = await emby_fetch_catalog_items(src, client)
                                return sid, kind, fetched, uid, None
                            if kind == "webdav":
                                fetched_wd = await webdav_crawl_items(src, client, ffmpeg_available=ffmpeg_ok)
                                return sid, kind, fetched_wd, None, None
                            if kind == "iptv":
                                fetched_iptv = await iptv_fetch_catalog_items(src, client, ffmpeg_available=ffmpeg_ok)
                                allowed_targets: list[str] = []
                                for row in fetched_iptv:
                                    surl = str(row.get("stream_url") or "")
                                    qs = parse_qs(urlparse(surl).query)
                                    allowed_targets.extend(qs.get("url") or [])
                                self.register_iptv_allowed_targets(sid, allowed_targets)
                                return sid, kind, fetched_iptv, None, None
                            if kind == "stremio":
                                fetched_stremio = await stremio_fetch_catalog_items(src, client)
                                return sid, kind, fetched_stremio, None, None
                            return sid, kind, [], None, None
                        except Exception as exc:  # noqa: BLE001
                            return sid, kind, [], None, str(exc)

                    fetched_batches = await asyncio.gather(
                        *(_fetch_source(src) for src in enabled_sources),
                        return_exceptions=True,
                    )
                    sync_now = datetime.now(timezone.utc).isoformat()
                    with self.store.batch_writes():
                        for entry in fetched_batches:
                            if isinstance(entry, Exception):
                                continue
                            sid, kind, items_batch, uid, err_msg = entry
                            if err_msg is not None:
                                self.store.update_source_status(sid, last_error=err_msg)
                                continue
                            sources_connected += 1
                            if kind in {"emby", "jellyfin"}:
                                emby_items.extend(items_batch)
                                self.store.update_source_status(sid, user_id=uid, last_sync_at=sync_now, last_error=None)
                            elif kind == "webdav":
                                webdav_raw.extend(items_batch)
                                self.store.update_source_status(sid, last_sync_at=sync_now, last_error=None)
                            elif kind == "iptv":
                                iptv_items.extend(items_batch)
                                self.store.update_source_status(sid, last_sync_at=sync_now, last_error=None)
                            elif kind == "stremio":
                                stremio_items.extend(items_batch)
                                self.store.update_source_status(sid, last_sync_at=sync_now, last_error=None)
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

        # Apply cached overrides and Emby/Jellyfin fallback enrichment.
        for item in combined:
            has_override = self.store.get_cached_metadata([f"item:{item['id']}"]) is not None
            if has_override or item.get("source_kind") in {"emby", "jellyfin"}:
                meta = self._enrich_with_nfo_and_tmdb(
                    media_type=item["media_type"],
                    title=item["title"],
                    year=item.get("year"),
                    nfo={},
                    structured=True,
                    scraper_cfg=scraper_cfg,
                    tmdb_id=item.get("tmdb_id"),
                    item_id=item["id"],
                )
                if meta["has_item_override"]:
                    item["title"] = meta["title"]
                    item["original_title"] = meta["original_title"] or item.get("original_title")
                    item["overview"] = meta["overview"] or item.get("overview") or ""
                    item["year"] = meta["year"] or item.get("year")
                    item["rating"] = meta["rating"] or item.get("rating")
                    if meta["genres"]:
                        item["genres"] = meta["genres"]
                    if meta["directors"]:
                        item["directors"] = meta["directors"]
                    if meta["cast"]:
                        item["cast"] = meta["cast"]
                    if meta["tmdb_poster_url"]:
                        item["poster_url"] = meta["tmdb_poster_url"]
                    if meta["tmdb_backdrop_url"]:
                        item["backdrop_url"] = meta["tmdb_backdrop_url"]
                else:
                    if not item.get("overview") and meta["overview"]:
                        item["overview"] = meta["overview"]
                    if not item.get("poster_url") and meta["tmdb_poster_url"]:
                        item["poster_url"] = meta["tmdb_poster_url"]
                    if not item.get("backdrop_url") and meta["tmdb_backdrop_url"]:
                        item["backdrop_url"] = meta["tmdb_backdrop_url"]

        # Apply per-actor watch progress and favorites.
        progress_map = self.store.get_actor_progress(actor_id)
        favorites_set = self.store.get_actor_favorites(actor_id)
        for item in combined:
            item["is_favorite"] = item["id"] in favorites_set
            item_p = progress_map.get(item["id"])
            if item["media_type"] == "series" and item.get("episodes"):
                latest_ep: dict[str, Any] | None = None
                latest_ts = -1.0
                for ep in item["episodes"]:
                    p = progress_map.get(ep["id"])
                    if p:
                        ep["resume_seconds"] = p["position"]
                        if p.get("duration", 0) > 0:
                            ep["duration_seconds"] = p["duration"]
                        if p.get("updated_at", 0) > latest_ts:
                            latest_ts = p.get("updated_at", 0)
                            latest_ep = ep
                active = latest_ep or item["episodes"][0]
                item["active_episode"] = active
                item["resume_seconds"] = active.get("resume_seconds") or 0
                if active.get("duration_seconds"):
                    item["duration_seconds"] = active["duration_seconds"]
                item["stream_url"] = active["stream_url"]
                item["fallback_stream_url"] = active.get("fallback_stream_url")
                item["subtitles"] = active.get("subtitles") or []
                item["completed"] = bool(item_p.get("completed")) if item_p else False
            else:
                if item_p:
                    item["resume_seconds"] = item_p["position"]
                    if item_p.get("duration", 0) > 0:
                        item["duration_seconds"] = item_p["duration"]
                    item["completed"] = bool(item_p.get("completed"))
                else:
                    item["completed"] = bool(item.get("completed", False))

        continue_watching = [
            item
            for item in combined
            if (item.get("resume_seconds") or 0) > 5 and not item.get("completed")
        ]
        continue_watching.sort(
            key=lambda it: progress_map.get(
                (it.get("active_episode") or {}).get("id") or it["id"], {}
            ).get("updated_at", 0),
            reverse=True,
        )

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
                s
                for s in sources
                if (
                    is_custom
                    and s["kind"] == kind
                    and (
                        (entry.get("preset_url") and s.get("url", "").rstrip("/") == str(entry["preset_url"]).rstrip("/"))
                        or s.get("name") == entry.get("name")
                    )
                )
                or (not is_custom and kind in {"emby", "jellyfin", "iptv", "stremio"} and s["kind"] == kind)
                or (
                    kind == "webdav"
                    and s["kind"] == "webdav"
                    and (
                        entry.get("preset_base_path", "/") == "/"
                        or s.get("base_path") == entry.get("preset_base_path")
                        or pid in s.get("name", "").lower()
                    )
                )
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
                    "art_url": entry.get("art_url") or f"/api/appliance/cinema/channel-art/{pid}?v=2",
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
        raw_poster = str(meta.get("poster_path") or "").strip()
        if not raw_poster.startswith(("http://", "https://")):
            return
        try:
            await self.art_cache.fetch_or_get(raw_poster, client=client)
        except Exception:  # noqa: BLE001
            pass

    def _collect_auto_scrape_targets(self, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        now = time.time()
        targets: list[dict[str, Any]] = []
        seen_keys: set[str] = set()
        for item in items:
            if item.get("source_kind") in {"plugin", "iptv", "stremio"}:
                continue
            if not item.get("structured"):
                continue
            if item.get("poster_url") and item.get("overview"):
                continue
            key = normalize_cache_key(
                item["media_type"],
                item["title"],
                item.get("year"),
                item.get("tmdb_id"),
            )
            if key in seen_keys:
                continue
            seen_keys.add(key)
            if self.store.get_cached_metadata([f"item:{item['id']}", key]) is not None:
                continue
            neg_ts = self._negative_cache.get(key)
            if neg_ts and now - neg_ts < _NEGATIVE_SCRAPE_TTL_SECONDS:
                continue
            targets.append(item)
            if len(targets) >= _MAX_AUTO_SCRAPE_ITEMS:
                break
        return targets

    def schedule_auto_scrape(self, items: list[dict[str, Any]]) -> bool:
        """Queue non-blocking background scraping for uncached library items lacking posters."""
        scraper_cfg = self.store.get_scraper(redacted=False)
        if not bool(scraper_cfg.get("enabled", True)) or not bool(scraper_cfg.get("auto_scrape", True)):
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

        async def _worker() -> None:
            self._scrape_status.update(
                {
                    "running": True,
                    "total": len(targets),
                    "processed": 0,
                    "scraped": 0,
                    "failed": 0,
                    "current_title": targets[0]["title"],
                    "last_error": None,
                }
            )
            sem = asyncio.Semaphore(4)
            client = self._create_client(timeout=12.0)
            try:
                async def _process(item: dict[str, Any]) -> None:
                    key = normalize_cache_key(
                        item["media_type"],
                        item["title"],
                        item.get("year"),
                        item.get("tmdb_id"),
                    )
                    async with sem:
                        self._scrape_status["current_title"] = item["title"]
                        try:
                            res = await scrape_unified_metadata(
                                item["title"],
                                item.get("year"),
                                item["media_type"],
                                original_title=item.get("original_title"),
                                tmdb_id=item.get("tmdb_id"),
                                imdb_id=item.get("imdb_id"),
                                scraper_cfg=scraper_cfg,
                                plugin_states=plugin_states,
                                client=client,
                            )
                            if res:
                                with self.store.batch_writes():
                                    self.store.put_cached_metadata(key, res)
                                    if res.get("tmdb_id"):
                                        self.store.put_cached_metadata(
                                            normalize_cache_key(
                                                item["media_type"],
                                                item["title"],
                                                item.get("year"),
                                                res["tmdb_id"],
                                            ),
                                            res,
                                        )
                                await self._prewarm_poster(res, client)
                                self._scrape_status["scraped"] += 1
                            else:
                                self._negative_cache[key] = time.time()
                        except Exception as exc:  # noqa: BLE001
                            self._negative_cache[key] = time.time()
                            self._scrape_status["failed"] += 1
                            self._scrape_status["last_error"] = str(exc)
                        finally:
                            self._scrape_status["processed"] += 1

                with self.store.batch_writes():
                    await asyncio.gather(*(_process(it) for it in targets), return_exceptions=True)
            except asyncio.CancelledError:
                pass
            finally:
                if self.owns_client:
                    await client.aclose()
                now_iso = datetime.now(timezone.utc).isoformat()
                self._scrape_status["running"] = False
                self._scrape_status["current_title"] = None
                self._scrape_status["last_run_at"] = now_iso
                try:
                    self.store.update_scraper(
                        {
                            "last_scrape_at": now_iso,
                            "last_error": self._scrape_status.get("last_error"),
                        },
                        notify=False,
                    )
                except Exception:  # noqa: BLE001
                    pass

        self._auto_scrape_task = loop.create_task(_worker())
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
        items = catalog["items"]
        if item_id:
            items = [it for it in items if it["id"] == item_id]

        scraped = 0
        skipped = 0
        failed = 0
        last_error: str | None = None
        seen_keys: set[str] = set()

        self._scrape_status.update(
            {
                "running": True,
                "total": len(items),
                "processed": 0,
                "scraped": 0,
                "failed": 0,
                "current_title": items[0]["title"] if items else None,
                "last_error": None,
            }
        )

        sem = asyncio.Semaphore(4)
        scrape_jobs: list[tuple[dict[str, Any], str]] = []
        for item in items:
            if item.get("source_kind") in {"plugin", "iptv", "stremio"} and not item_id:
                skipped += 1
                self._scrape_status["processed"] += 1
                continue
            if not item.get("structured") and not item_id:
                skipped += 1
                self._scrape_status["processed"] += 1
                continue
            key = normalize_cache_key(
                item["media_type"],
                item["title"],
                item.get("year"),
                item.get("tmdb_id"),
            )
            if key in seen_keys:
                skipped += 1
                self._scrape_status["processed"] += 1
                continue
            seen_keys.add(key)
            if not force and self.store.get_cached_metadata([key]) is not None:
                skipped += 1
                self._scrape_status["processed"] += 1
                continue
            scrape_jobs.append((item, key))

        client = self._create_client()
        try:
            async def _run_job(item: dict[str, Any], key: str) -> None:
                nonlocal scraped, skipped, failed, last_error
                async with sem:
                    self._scrape_status["current_title"] = item["title"]
                    try:
                        result = await scrape_unified_metadata(
                            item["title"],
                            item.get("year"),
                            item["media_type"],
                            original_title=item.get("original_title"),
                            tmdb_id=item.get("tmdb_id"),
                            imdb_id=item.get("imdb_id"),
                            scraper_cfg=scraper_cfg,
                            plugin_states=plugin_states,
                            client=client,
                        )
                        if result:
                            with self.store.batch_writes():
                                self.store.put_cached_metadata(key, result)
                                if item_id:
                                    self.store.put_cached_metadata(f"item:{item_id}", result)
                                if result.get("tmdb_id"):
                                    id_key = normalize_cache_key(
                                        item["media_type"], item["title"], item.get("year"), result["tmdb_id"]
                                    )
                                    self.store.put_cached_metadata(id_key, result)
                            await self._prewarm_poster(result, client)
                            scraped += 1
                            self._scrape_status["scraped"] = scraped
                        else:
                            skipped += 1
                    except Exception as exc:  # noqa: BLE001
                        failed += 1
                        last_error = str(exc)
                        self._scrape_status["failed"] = failed
                        self._scrape_status["last_error"] = last_error
                    finally:
                        self._scrape_status["processed"] += 1

            with self.store.batch_writes():
                await asyncio.gather(*(_run_job(it, key) for it, key in scrape_jobs), return_exceptions=True)
        finally:
            if self.owns_client:
                await client.aclose()
            self._scrape_status["running"] = False
            self._scrape_status["current_title"] = None
            self._scrape_status["last_run_at"] = datetime.now(timezone.utc).isoformat()

        scraper_updated = self.store.update_scraper(
            {
                "last_scrape_at": datetime.now(timezone.utc).isoformat(),
                "last_error": last_error,
            }
        )
        return {
            "ok": failed == 0,
            "scraped": scraped,
            "skipped": skipped,
            "failed": failed,
            "error": last_error,
            "scraper": scraper_updated,
            "scrape_status": self.get_scrape_status(),
        }

    async def search_scrape_matches(
        self,
        query: str,
        media_type: str = "movie",
    ) -> list[dict[str, Any]]:
        """Search multi-engine metadata providers for manual visual poster selection."""
        scraper_cfg = self.store.get_scraper(redacted=False)
        plugin_states = self.store.list_plugin_states()
        client = self._create_client(timeout=10.0)
        try:
            return await search_scrape_candidates(
                query,
                media_type,
                scraper_cfg=scraper_cfg,
                plugin_states=plugin_states,
                client=client,
            )
        finally:
            if self.owns_client:
                await client.aclose()

    async def apply_scrape_match(self, item_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        """Persist user-selected poster/metadata match to override cache and pre-warm disk art."""
        entry = {
            "provider": str(payload.get("provider") or "manual"),
            "tmdb_id": payload.get("tmdb_id"),
            "imdb_id": payload.get("imdb_id"),
            "title": str(payload.get("title") or "").strip(),
            "original_title": payload.get("original_title"),
            "overview": str(payload.get("overview") or ""),
            "tagline": "",
            "rating": payload.get("rating"),
            "year": payload.get("year"),
            "runtime_minutes": payload.get("runtime_minutes"),
            "genres": list(payload.get("genres") or []),
            "directors": list(payload.get("directors") or []),
            "cast": list(payload.get("cast") or []),
            "poster_path": payload.get("poster_path"),
            "backdrop_path": payload.get("backdrop_path") or payload.get("poster_path"),
            "fetched_at": datetime.now(timezone.utc).isoformat(),
        }
        self.store.put_cached_metadata(f"item:{item_id}", entry)
        if entry["title"]:
            key = normalize_cache_key(
                str(payload.get("media_type") or "movie"),
                entry["title"],
                entry.get("year"),
                entry.get("tmdb_id"),
            )
            self.store.put_cached_metadata(key, entry)

        client = self._create_client(timeout=10.0)
        try:
            await self._prewarm_poster(entry, client)
        finally:
            if self.owns_client:
                await client.aclose()
        return {"ok": True, "item_id": item_id, "applied": entry}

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
