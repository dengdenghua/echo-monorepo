"""Local NAS media scanning, NFO/TMDB metadata enrichment, series grouping, and progress overlay."""

from __future__ import annotations

import os
from pathlib import Path, PurePosixPath
import re
from typing import Any
from urllib.parse import quote

from .local_index import (
    DEFAULT_LOCAL_SCAN_MAX_ITEMS,
    LocalMediaIndex,
    resolve_local_scan_max_items,
)
from .parser import (
    VIDEO_EXTENSIONS,
    discover_local_sidecars,
    parse_media_filename,
    parse_nfo_xml,
)
from .scraper import build_proxied_art_url
from .sources import CinemaStateStore, normalize_cache_key

_IGNORED_DIR_NAMES = frozenset({"@eadir", "#recycle", ".trashes", ".git", "__pycache__"})
_MAX_LOCAL_SCAN_ITEMS = DEFAULT_LOCAL_SCAN_MAX_ITEMS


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


def resolve_local_media_path(nas_root: Path | None, rel_path: str) -> Path:
    """Safely resolve a NAS-relative path inside ``nas_root``."""
    if nas_root is None:
        raise FileNotFoundError("未配置本地 NAS 媒体根目录")
    cleaned = (rel_path or "").replace("\\", "/").lstrip("/")
    if not cleaned or "\x00" in cleaned:
        raise ValueError("无效的媒体路径")
    parts = PurePosixPath(cleaned).parts
    if ".." in parts:
        raise ValueError("路径不能包含上级目录跳转")
    root_resolved = nas_root.resolve()
    candidate = (root_resolved / Path(*parts)).resolve()
    if not candidate.is_relative_to(root_resolved):
        raise ValueError("访问路径超出媒体目录范围")
    if not candidate.exists() or not candidate.is_file():
        raise FileNotFoundError(f"媒体文件不存在: {cleaned}")
    return candidate


def to_rel_posix(nas_root: Path | None, target: Path) -> str | None:
    """Return ``target`` relative to ``nas_root`` as POSIX string, or None if outside."""
    if nas_root is None:
        return None
    try:
        rel = target.resolve().relative_to(nas_root.resolve())
        return rel.as_posix()
    except ValueError:
        return None


def build_local_media_record(
    nas_root: Path,
    root: Path,
    file_path: Path,
    file_paths: list[Path],
    parent_files: list[Path] | None,
    *,
    ffmpeg_available: bool,
) -> dict[str, Any]:
    """Parse one local video file, adjacent sidecars, and NFO metadata into a raw catalog record."""
    rel_posix = file_path.relative_to(root).as_posix()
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

    poster_rel = to_rel_posix(nas_root, sidecars["poster"]) if sidecars.get("poster") else None
    backdrop_rel = to_rel_posix(nas_root, sidecars["backdrop"]) if sidecars.get("backdrop") else None
    subtitles = []
    for sub in sidecars.get("subtitles") or []:
        sub_rel = to_rel_posix(nas_root, Path(sub["path"]))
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
        if ffmpeg_available
        else None
    )
    try:
        stat = file_path.stat()
        size_bytes = stat.st_size
        mtime = stat.st_mtime
    except OSError:
        size_bytes = 0
        mtime = 0.0

    return {
        "id": f"local:{rel_posix}",
        "source_id": "local",
        "source_kind": "local",
        "source_name": "本地 NAS",
        "path": rel_posix,
        "path_encoded": quote(rel_posix),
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


def scan_local_media_items(
    nas_root: Path | None,
    *,
    ffmpeg_available: bool,
    can_read: Any | None = None,
    local_index: LocalMediaIndex | None = None,
    max_items: int | None = None,
    stats_out: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Scan local NAS video files using the incremental SQLite index when provided."""
    if local_index is not None:
        items, stats = local_index.incremental_scan(
            nas_root,
            ffmpeg_available=ffmpeg_available,
            can_read=can_read,
            max_items=max_items,
            record_builder=lambda nroot, rpath, fpath, fpaths, pfiles: build_local_media_record(
                nroot, rpath, fpath, fpaths, pfiles, ffmpeg_available=ffmpeg_available
            ),
        )
        if stats_out is not None:
            stats_out.clear()
            stats_out.update(stats)
        return items

    if nas_root is None or not nas_root.exists():
        return []

    limit = resolve_local_scan_max_items(max_items)
    root = nas_root.resolve()
    discovered: list[dict[str, Any]] = []
    folder_cache: dict[Path, list[Path]] = {}

    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(
            d for d in dirnames if not d.startswith(".") and d.lower() not in _IGNORED_DIR_NAMES
        )
        current_dir = Path(dirpath)
        file_paths = [current_dir / name for name in sorted(filenames)]
        folder_cache[current_dir] = file_paths
        parent_files = folder_cache.get(current_dir.parent)

        for file_path in file_paths:
            if len(discovered) >= limit:
                break
            if file_path.suffix.lower() not in VIDEO_EXTENSIONS:
                continue
            rel_posix = file_path.relative_to(root).as_posix()
            if can_read is not None and not can_read(rel_posix):
                continue
            discovered.append(
                build_local_media_record(
                    nas_root, root, file_path, file_paths, parent_files, ffmpeg_available=ffmpeg_available
                )
            )
        if len(discovered) >= limit:
            break

    return discovered


def enrich_with_nfo_and_tmdb(
    store: CinemaStateStore,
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
    """Merge local NFO fields with cached TMDB/unified metadata overrides."""
    image_base = scraper_cfg.get("image_base") or "https://image.tmdb.org/t/p"
    item_override = store.get_cached_metadata([f"item:{item_id}"]) if item_id else None
    cache_keys: list[str] = []
    effective_tmdb = nfo.get("tmdb_id") or tmdb_id
    if effective_tmdb:
        cache_keys.append(normalize_cache_key(media_type, title, year, str(effective_tmdb)))
    cache_keys.append(normalize_cache_key(media_type, title, year))
    if year is not None:
        cache_keys.append(normalize_cache_key(media_type, title, None))
    cached = item_override or store.get_cached_metadata(cache_keys) or {}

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


def assemble_file_entries(
    store: CinemaStateStore,
    raw_files: list[dict[str, Any]],
    scraper_cfg: dict[str, Any],
) -> list[dict[str, Any]]:
    """Group raw local/WebDAV video entries into unified movie and series items."""
    movies: list[dict[str, Any]] = []
    series_buckets: dict[str, list[dict[str, Any]]] = {}

    for entry in raw_files:
        parsed = entry["parsed"]
        nfo = entry.get("nfo") or {}
        is_episode = parsed["media_type"] == "episode" or (
            nfo.get("season") is not None and nfo.get("episode") is not None
        )
        if not is_episode:
            meta = enrich_with_nfo_and_tmdb(
                store,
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
        meta = enrich_with_nfo_and_tmdb(
            store,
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


def apply_cached_overrides(
    store: CinemaStateStore,
    combined: list[dict[str, Any]],
    scraper_cfg: dict[str, Any],
) -> None:
    """Apply cached manual overrides and Emby/Jellyfin fallback enrichment to catalog items."""
    for item in combined:
        has_override = store.get_cached_metadata([f"item:{item['id']}"]) is not None
        if has_override or item.get("source_kind") in {"emby", "jellyfin"}:
            meta = enrich_with_nfo_and_tmdb(
                store,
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


def apply_actor_progress_and_favorites(
    store: CinemaStateStore,
    combined: list[dict[str, Any]],
    actor_id: str,
) -> list[dict[str, Any]]:
    """Annotate items with per-actor favorites/progress and return sorted continue-watching rail."""
    progress_map = store.get_actor_progress(actor_id)
    favorites_set = store.get_actor_favorites(actor_id)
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
    return continue_watching
