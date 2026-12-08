"""Background and manual metadata scraping orchestration for CinemaLibraryService."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import time
from typing import Any, Callable

import httpx

from .scraper import (
    CinemaArtCache,
    scrape_unified_metadata,
    search_scrape_candidates,
)
from .sources import CinemaStateStore, normalize_cache_key

_NEGATIVE_SCRAPE_TTL_SECONDS = 600.0
_MAX_AUTO_SCRAPE_ITEMS = 30


async def prewarm_poster(
    art_cache: CinemaArtCache,
    meta: dict[str, Any],
    client: httpx.AsyncClient,
) -> None:
    """Best-effort pre-cache remote poster bytes on local disk."""
    raw_poster = str(meta.get("poster_path") or "").strip()
    if not raw_poster.startswith(("http://", "https://")):
        return
    try:
        await art_cache.fetch_or_get(raw_poster, client=client)
    except Exception:  # noqa: BLE001
        pass


def collect_auto_scrape_targets(
    store: CinemaStateStore,
    negative_cache: dict[str, float],
    items: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Select uncached structured items lacking posters/overviews for auto-scraping."""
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
        if store.get_cached_metadata([f"item:{item['id']}", key]) is not None:
            continue
        neg_ts = negative_cache.get(key)
        if neg_ts and now - neg_ts < _NEGATIVE_SCRAPE_TTL_SECONDS:
            continue
        targets.append(item)
        if len(targets) >= _MAX_AUTO_SCRAPE_ITEMS:
            break
    return targets


def create_auto_scrape_task(
    *,
    store: CinemaStateStore,
    art_cache: CinemaArtCache,
    negative_cache: dict[str, float],
    scrape_status: dict[str, Any],
    create_client: Callable[..., httpx.AsyncClient],
    owns_client: bool,
    targets: list[dict[str, Any]],
    scraper_cfg: dict[str, Any],
    plugin_states: dict[str, bool],
    loop: asyncio.AbstractEventLoop,
) -> asyncio.Task[Any]:
    """Launch background asyncio task that scrapes metadata for ``targets``."""

    async def _worker() -> None:
        scrape_status.update(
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
        client = create_client(timeout=12.0)
        try:
            async def _process(item: dict[str, Any]) -> None:
                key = normalize_cache_key(
                    item["media_type"],
                    item["title"],
                    item.get("year"),
                    item.get("tmdb_id"),
                )
                async with sem:
                    scrape_status["current_title"] = item["title"]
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
                            with store.batch_writes():
                                store.put_cached_metadata(key, res)
                                if res.get("tmdb_id"):
                                    store.put_cached_metadata(
                                        normalize_cache_key(
                                            item["media_type"],
                                            item["title"],
                                            item.get("year"),
                                            res["tmdb_id"],
                                        ),
                                        res,
                                    )
                            await prewarm_poster(art_cache, res, client)
                            scrape_status["scraped"] += 1
                        else:
                            negative_cache[key] = time.time()
                    except Exception as exc:  # noqa: BLE001
                        negative_cache[key] = time.time()
                        scrape_status["failed"] += 1
                        scrape_status["last_error"] = str(exc)
                    finally:
                        scrape_status["processed"] += 1

            with store.batch_writes():
                await asyncio.gather(*(_process(it) for it in targets), return_exceptions=True)
        except asyncio.CancelledError:
            pass
        finally:
            if owns_client:
                await client.aclose()
            now_iso = datetime.now(timezone.utc).isoformat()
            scrape_status["running"] = False
            scrape_status["current_title"] = None
            scrape_status["last_run_at"] = now_iso
            try:
                store.update_scraper(
                    {
                        "last_scrape_at": now_iso,
                        "last_error": scrape_status.get("last_error"),
                    },
                    notify=False,
                )
            except Exception:  # noqa: BLE001
                pass

    return loop.create_task(_worker())


async def run_manual_scrape(
    *,
    store: CinemaStateStore,
    art_cache: CinemaArtCache,
    scrape_status: dict[str, Any],
    create_client: Callable[..., httpx.AsyncClient],
    owns_client: bool,
    items: list[dict[str, Any]],
    scraper_cfg: dict[str, Any],
    plugin_states: dict[str, bool],
    item_id: str | None = None,
    force: bool = False,
) -> dict[str, Any]:
    """Run foreground metadata scraping for an entire catalog or single item."""
    if item_id:
        items = [it for it in items if it["id"] == item_id]

    scraped = 0
    skipped = 0
    failed = 0
    last_error: str | None = None
    seen_keys: set[str] = set()

    scrape_status.update(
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
            scrape_status["processed"] += 1
            continue
        if not item.get("structured") and not item_id:
            skipped += 1
            scrape_status["processed"] += 1
            continue
        key = normalize_cache_key(
            item["media_type"],
            item["title"],
            item.get("year"),
            item.get("tmdb_id"),
        )
        if key in seen_keys:
            skipped += 1
            scrape_status["processed"] += 1
            continue
        seen_keys.add(key)
        if not force and store.get_cached_metadata([key]) is not None:
            skipped += 1
            scrape_status["processed"] += 1
            continue
        scrape_jobs.append((item, key))

    client = create_client()
    try:
        async def _run_job(item: dict[str, Any], key: str) -> None:
            nonlocal scraped, skipped, failed, last_error
            async with sem:
                scrape_status["current_title"] = item["title"]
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
                        with store.batch_writes():
                            store.put_cached_metadata(key, result)
                            if item_id:
                                store.put_cached_metadata(f"item:{item_id}", result)
                            if result.get("tmdb_id"):
                                id_key = normalize_cache_key(
                                    item["media_type"], item["title"], item.get("year"), result["tmdb_id"]
                                )
                                store.put_cached_metadata(id_key, result)
                        await prewarm_poster(art_cache, result, client)
                        scraped += 1
                        scrape_status["scraped"] = scraped
                    else:
                        skipped += 1
                except Exception as exc:  # noqa: BLE001
                    failed += 1
                    last_error = str(exc)
                    scrape_status["failed"] = failed
                    scrape_status["last_error"] = last_error
                finally:
                    scrape_status["processed"] += 1

        with store.batch_writes():
            await asyncio.gather(*(_run_job(it, key) for it, key in scrape_jobs), return_exceptions=True)
    finally:
        if owns_client:
            await client.aclose()
        scrape_status["running"] = False
        scrape_status["current_title"] = None
        scrape_status["last_run_at"] = datetime.now(timezone.utc).isoformat()

    scraper_updated = store.update_scraper(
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
        "scrape_status": dict(scrape_status),
    }


async def search_scrape_candidates_for_store(
    store: CinemaStateStore,
    create_client: Callable[..., httpx.AsyncClient],
    owns_client: bool,
    query: str,
    media_type: str = "movie",
) -> list[dict[str, Any]]:
    """Search multi-engine metadata providers for manual visual poster selection."""
    scraper_cfg = store.get_scraper(redacted=False)
    plugin_states = store.list_plugin_states()
    client = create_client(timeout=10.0)
    try:
        return await search_scrape_candidates(
            query,
            media_type,
            scraper_cfg=scraper_cfg,
            plugin_states=plugin_states,
            client=client,
        )
    finally:
        if owns_client:
            await client.aclose()


async def apply_manual_scrape_match(
    store: CinemaStateStore,
    art_cache: CinemaArtCache,
    create_client: Callable[..., httpx.AsyncClient],
    owns_client: bool,
    item_id: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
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
    store.put_cached_metadata(f"item:{item_id}", entry)
    if entry["title"]:
        key = normalize_cache_key(
            str(payload.get("media_type") or "movie"),
            entry["title"],
            entry.get("year"),
            entry.get("tmdb_id"),
        )
        store.put_cached_metadata(key, entry)

    client = create_client(timeout=10.0)
    try:
        await prewarm_poster(art_cache, entry, client)
    finally:
        if owns_client:
            await client.aclose()
    return {"ok": True, "item_id": item_id, "applied": entry}
