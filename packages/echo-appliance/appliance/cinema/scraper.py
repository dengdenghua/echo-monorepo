"""Zero-key multi-engine metadata scraper (Cinemeta, Bangumi, TVMaze, optional TMDB) and disk-cached artwork proxy."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import hashlib
import os
from pathlib import Path
import re
import threading
import time
from typing import Any
from urllib.parse import quote

import httpx

from .plugins import scrape_tvmaze_metadata
from .sources import (
    DEFAULT_TMDB_API_BASE,
    DEFAULT_TMDB_IMAGE_BASE,
    build_tmdb_auth,
    http_get_respecting_429,
    scrape_tmdb_metadata,
    validate_httpx_redirect_response,
    validate_remote_url,
    validate_response_history,
)

_CINEMETA_BASE = "https://v3-cinemeta.strem.io"
_BGM_BASE = "https://api.bgm.tv"
_USER_AGENT = "EchoTV/1.0 (+https://echo-os.local)"
_CJK_RE = re.compile(r"[\u4e00-\u9fff]")
_YEAR_RE = re.compile(r"((?:19|20)\d{2})")


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _normalize_title_key(value: str | None) -> str:
    return re.sub(r"[\W_]+", " ", (value or "").lower()).strip()


def _parse_year(raw: Any) -> int | None:
    if raw is None:
        return None
    m = _YEAR_RE.search(str(raw))
    return int(m.group(1)) if m else None


def _parse_rating(raw: Any) -> float | None:
    if raw is None or raw == "":
        return None
    try:
        val = float(raw)
        return round(val, 1) if 0 < val <= 10 else None
    except (TypeError, ValueError):
        return None


def _upgrade_poster_url(url: str | None) -> str | None:
    if not url:
        return None
    cleaned = str(url).strip()
    if cleaned.startswith("http://lain.bgm.tv/"):
        cleaned = "https://" + cleaned[len("http://") :]
    if "images.metahub.space/poster/small/" in cleaned:
        cleaned = cleaned.replace("/poster/small/", "/poster/medium/", 1)
    return cleaned


def build_proxied_art_url(
    raw_url: str | None,
    *,
    fallback_slug: str | None = None,
    kind: str = "poster",
) -> str | None:
    """Wrap an external HTTP(S) image URL into ECHO's same-origin cached art proxy."""
    if not raw_url:
        return None
    cleaned = str(raw_url).strip()
    if cleaned.startswith("/api/appliance/cinema/"):
        return cleaned
    try:
        validated = validate_remote_url(cleaned)
    except ValueError:
        return None
    target = f"/api/appliance/cinema/art-proxy?url={quote(validated, safe='')}"
    if fallback_slug:
        target += f"&fallback_slug={quote(fallback_slug, safe='')}&kind={quote(kind, safe='')}"
    return target


class CinemaArtCache:
    """Thread-safe disk-backed remote artwork fetcher & bounded LRU cache under the state directory."""

    def __init__(
        self,
        cache_dir: Path,
        *,
        max_entries: int = 500,
        max_total_bytes: int = 128 * 1024 * 1024,
    ) -> None:
        self.cache_dir = cache_dir
        self.max_entries = max(1, int(max_entries))
        self.max_total_bytes = max(1, int(max_total_bytes))
        self._lock = threading.RLock()

    def _entry_paths(self, url: str) -> tuple[Path, Path]:
        digest = hashlib.sha256(url.encode("utf-8")).hexdigest()[:24]
        return (
            self.cache_dir / f"{digest}.bin",
            self.cache_dir / f"{digest}.mime",
        )

    def _evict_if_needed(self) -> None:
        if not self.cache_dir.exists():
            return
        entries: list[tuple[float, int, Path]] = []
        total_bytes = 0
        for bin_path in self.cache_dir.glob("*.bin"):
            try:
                st = bin_path.stat()
            except OSError:
                continue
            entries.append((st.st_mtime, st.st_size, bin_path))
            total_bytes += st.st_size
        if len(entries) <= self.max_entries and total_bytes <= self.max_total_bytes:
            return
        entries.sort(key=lambda row: row[0])
        remaining = len(entries)
        for _, size, bin_path in entries:
            if remaining <= self.max_entries and total_bytes <= self.max_total_bytes:
                break
            mime_path = bin_path.with_suffix(".mime")
            for p in (bin_path, mime_path):
                try:
                    p.unlink(missing_ok=True)
                except OSError:
                    pass
            remaining -= 1
            total_bytes -= size

    def get_cached(self, url: str) -> tuple[bytes, str] | None:
        bin_path, mime_path = self._entry_paths(url)
        with self._lock:
            if not bin_path.exists():
                return None
            try:
                data = bin_path.read_bytes()
                if not data:
                    return None
                try:
                    os.utime(bin_path, None)
                except OSError:
                    pass
                mime = (
                    mime_path.read_text(encoding="utf-8").strip()
                    if mime_path.exists()
                    else "image/jpeg"
                )
                return data, mime or "image/jpeg"
            except OSError:
                return None

    def put_cached(self, url: str, data: bytes, mime: str) -> None:
        if not data or len(data) > self.max_total_bytes:
            return
        bin_path, mime_path = self._entry_paths(url)
        with self._lock:
            self.cache_dir.mkdir(parents=True, exist_ok=True)
            bin_tmp = bin_path.with_suffix(".bin.tmp")
            mime_tmp = mime_path.with_suffix(".mime.tmp")
            bin_tmp.write_bytes(data)
            mime_tmp.write_text(mime, encoding="utf-8")
            os.replace(bin_tmp, bin_path)
            os.replace(mime_tmp, mime_path)
            self._evict_if_needed()

    async def fetch_or_get(
        self,
        url: str,
        *,
        client: httpx.AsyncClient,
        max_bytes: int = 8 * 1024 * 1024,
    ) -> tuple[bytes, str]:
        """Validate ``url``, serve from disk cache when warm, otherwise fetch and persist."""
        cleaned = validate_remote_url(url, require_public=True)
        cached = self.get_cached(cleaned)
        if cached is not None:
            return cached

        resp = await client.get(
            cleaned,
            headers={"User-Agent": _USER_AGENT, "Accept": "image/avif,image/webp,image/*,*/*;q=0.8"},
        )
        validate_httpx_redirect_response(resp, require_public=True)
        validate_response_history(resp, require_public=True)
        resp.raise_for_status()
        raw_mime = (resp.headers.get("content-type") or "").split(";")[0].strip().lower()
        if not raw_mime.startswith("image/"):
            raise ValueError(f"上游返回的资源不是有效图片类型 ({raw_mime or 'unknown'})")
        data = resp.content
        if not data or len(data) > max_bytes:
            raise ValueError("上游图片体积为空或超出上限")
        self.put_cached(cleaned, data, raw_mime)
        return data, raw_mime


def _title_match_score(cand_titles: list[str], query_title: str) -> float:
    """Return >0 only when a candidate title plausibly matches ``query_title``."""
    q_norm = _normalize_title_key(query_title)
    if not q_norm:
        return 0.0
    q_tokens = set(q_norm.split())
    best = 0.0
    for raw in cand_titles:
        t_norm = _normalize_title_key(raw)
        if not t_norm:
            continue
        if t_norm == q_norm:
            return 10.0
        if q_norm in t_norm or t_norm in q_norm:
            ratio = min(len(q_norm), len(t_norm)) / max(len(q_norm), len(t_norm))
            if ratio >= 0.45:
                best = max(best, 6.0)
                continue
        if q_tokens:
            t_tokens = set(t_norm.split())
            if t_tokens:
                union = len(q_tokens | t_tokens)
                if union and (len(q_tokens & t_tokens) / union) >= 0.5:
                    best = max(best, 4.0)
    return best


def _score_candidate(
    cand_titles: list[str],
    cand_year: int | None,
    query_title: str,
    target_year: int | None,
    *,
    bonus: float = 0.0,
) -> float:
    score = _title_match_score(cand_titles, query_title) + bonus
    if target_year and cand_year:
        if target_year == cand_year:
            score += 4.0
        elif abs(target_year - cand_year) <= 1:
            score += 1.5
        else:
            score -= 2.0
    return score


def _cinemeta_entry_to_meta(
    entry: dict[str, Any],
    *,
    fallback_title: str,
    fallback_year: int | None,
) -> dict[str, Any]:
    imdb_id = str(entry.get("imdb_id") or entry.get("id") or "").strip() or None
    poster = _upgrade_poster_url(entry.get("poster"))
    if not poster and imdb_id and imdb_id.startswith("tt"):
        poster = f"https://images.metahub.space/poster/medium/{imdb_id}/img"
    backdrop = _upgrade_poster_url(entry.get("background"))
    if not backdrop and imdb_id and imdb_id.startswith("tt"):
        backdrop = f"https://images.metahub.space/background/medium/{imdb_id}/img"

    runtime_val: int | None = None
    raw_runtime = entry.get("runtime")
    if isinstance(raw_runtime, (int, float)):
        runtime_val = int(raw_runtime)
    elif isinstance(raw_runtime, str):
        m = re.search(r"(\d+)", raw_runtime)
        if m:
            runtime_val = int(m.group(1))

    directors = (
        [str(d) for d in entry.get("director") if d]
        if isinstance(entry.get("director"), list)
        else []
    )[:4]
    cast = (
        [{"name": str(c), "role": ""} for c in entry.get("cast") if c]
        if isinstance(entry.get("cast"), list)
        else []
    )[:12]
    genres = [str(g) for g in (entry.get("genres") or []) if g][:6]

    return {
        "provider": "cinemeta",
        "tmdb_id": None,
        "imdb_id": imdb_id,
        "title": str(entry.get("name") or fallback_title),
        "original_title": str(entry.get("name") or fallback_title),
        "overview": str(entry.get("description") or ""),
        "tagline": "",
        "rating": _parse_rating(entry.get("imdbRating")),
        "year": _parse_year(entry.get("releaseInfo") or entry.get("year")) or fallback_year,
        "runtime_minutes": runtime_val,
        "genres": genres,
        "directors": directors,
        "cast": cast,
        "poster_path": poster,
        "backdrop_path": backdrop,
        "fetched_at": _utc_now_iso(),
    }


async def scrape_cinemeta_metadata(
    title: str,
    year: int | None,
    media_type: str,
    *,
    imdb_id: str | None = None,
    client: httpx.AsyncClient,
) -> dict[str, Any] | None:
    """Scrape movie or TV series metadata + MetaHub posters from Cinemeta (zero API key)."""
    kind = "series" if media_type in {"series", "episode", "tv"} else "movie"
    cleaned_imdb = (imdb_id or "").strip()
    if cleaned_imdb.startswith("tt"):
        resp = await http_get_respecting_429(client, f"{_CINEMETA_BASE}/meta/{kind}/{quote(cleaned_imdb, safe='')}.json")
        if resp.is_success:
            meta = (resp.json() or {}).get("meta")
            if isinstance(meta, dict) and meta.get("name"):
                return _cinemeta_entry_to_meta(
                    meta,
                    fallback_title=title or str(meta["name"]),
                    fallback_year=year,
                )

    cleaned_title = (title or "").strip()
    if not cleaned_title:
        return None
    search_resp = await http_get_respecting_429(
        client,
        f"{_CINEMETA_BASE}/catalog/{kind}/top/search={quote(cleaned_title, safe='')}.json",
    )
    search_resp.raise_for_status()
    metas = (search_resp.json() or {}).get("metas") or []
    if not metas:
        return None

    ranked = sorted(
        metas,
        key=lambda m: _score_candidate(
            [str(m.get("name") or "")],
            _parse_year(m.get("releaseInfo") or m.get("year")),
            cleaned_title,
            year,
            bonus=1.0 if m.get("poster") else 0.0,
        ),
        reverse=True,
    )
    best = ranked[0]
    best_name = str(best.get("name") or "")
    best_year = _parse_year(best.get("releaseInfo") or best.get("year"))
    if _title_match_score([best_name], cleaned_title) <= 0.0:
        # Cinemeta catalog search indexes localized AKA titles server-side but returns ASCII names.
        cross_script_aka = (
            bool(_CJK_RE.search(cleaned_title))
            and bool(best_name)
            and not _CJK_RE.search(best_name)
            and (year is None or (best_year is not None and abs(best_year - year) <= 1))
        )
        if not cross_script_aka:
            return None
    best_id = str(best.get("imdb_id") or best.get("id") or "").strip()
    if best_id:
        try:
            detail_resp = await client.get(f"{_CINEMETA_BASE}/meta/{kind}/{quote(best_id, safe='')}.json")
            if detail_resp.is_success:
                full_meta = (detail_resp.json() or {}).get("meta")
                if isinstance(full_meta, dict) and full_meta.get("name"):
                    return _cinemeta_entry_to_meta(
                        full_meta,
                        fallback_title=cleaned_title,
                        fallback_year=year,
                    )
        except Exception:  # noqa: BLE001
            pass

    return _cinemeta_entry_to_meta(best, fallback_title=cleaned_title, fallback_year=year)


def _bangumi_entry_to_meta(
    entry: dict[str, Any],
    *,
    fallback_title: str,
    fallback_year: int | None,
) -> dict[str, Any]:
    images = entry.get("images") or {}
    poster = _upgrade_poster_url(
        images.get("large") or images.get("common") or images.get("medium")
    )
    rating_obj = entry.get("rating") or {}
    display_title = str(entry.get("name_cn") or entry.get("name") or fallback_title)
    orig_title = str(entry.get("name") or display_title)
    return {
        "provider": "bangumi",
        "tmdb_id": None,
        "imdb_id": None,
        "bangumi_id": str(entry.get("id") or "") or None,
        "title": display_title,
        "original_title": orig_title,
        "overview": str(entry.get("summary") or "").strip(),
        "tagline": "",
        "rating": _parse_rating(rating_obj.get("score")),
        "year": _parse_year(entry.get("air_date")) or fallback_year,
        "runtime_minutes": None,
        "genres": [],
        "directors": [],
        "cast": [],
        "poster_path": poster,
        "backdrop_path": None,
        "fetched_at": _utc_now_iso(),
    }


async def scrape_bangumi_metadata(
    title: str,
    year: int | None,
    media_type: str,
    *,
    client: httpx.AsyncClient,
) -> dict[str, Any] | None:
    """Scrape Chinese movie/drama/anime posters and synopses from Bangumi without API keys."""
    cleaned = (title or "").strip()
    if not cleaned:
        return None
    resp = await client.get(
        f"{_BGM_BASE}/search/subject/{quote(cleaned, safe='')}?responseGroup=medium&max_results=6",
        headers={"User-Agent": _USER_AGENT, "Accept": "application/json"},
    )
    resp.raise_for_status()
    items = (resp.json() or {}).get("list") or []
    video_items = [
        it for it in items if isinstance(it, dict) and int(it.get("type") or 0) in {2, 6}
    ] or [it for it in items if isinstance(it, dict)]
    if not video_items:
        return None

    def _bgm_bonus(entry: dict[str, Any]) -> float:
        subj_type = int(entry.get("type") or 0)
        bonus = 1.5 if (media_type == "movie" and subj_type == 6) or subj_type in {2, 6} else 0.0
        if (entry.get("images") or {}).get("large"):
            bonus += 1.0
        return bonus

    ranked = sorted(
        video_items,
        key=lambda m: _score_candidate(
            [str(m.get("name_cn") or ""), str(m.get("name") or "")],
            _parse_year(m.get("air_date")),
            cleaned,
            year,
            bonus=_bgm_bonus(m),
        ),
        reverse=True,
    )
    best = ranked[0]
    if _title_match_score(
        [str(best.get("name_cn") or ""), str(best.get("name") or "")],
        cleaned,
    ) <= 0.0:
        return None
    return _bangumi_entry_to_meta(best, fallback_title=cleaned, fallback_year=year)


async def scrape_unified_metadata(
    title: str,
    year: int | None,
    media_type: str,
    *,
    original_title: str | None = None,
    tmdb_id: str | None = None,
    imdb_id: str | None = None,
    scraper_cfg: dict[str, Any],
    plugin_states: dict[str, bool],
    client: httpx.AsyncClient,
) -> dict[str, Any] | None:
    """Resolve rich metadata + posters using TMDB (when keyed) and zero-key Cinemeta/Bangumi/TVMaze."""
    api_key = str(scraper_cfg.get("tmdb_api_key") or "").strip()
    if api_key:
        try:
            tmdb_res = await scrape_tmdb_metadata(
                title,
                year,
                media_type,
                api_key,
                language=str(scraper_cfg.get("language") or "zh-CN"),
                tmdb_id=tmdb_id,
                client=client,
            )
            if tmdb_res:
                tmdb_res["provider"] = "tmdb"
                return tmdb_res
        except Exception:  # noqa: BLE001
            pass

    if not bool(plugin_states.get("tvmaze_scraper", True)):
        return None

    has_cjk = bool(_CJK_RE.search(title or ""))
    query_for_cm = (original_title or "").strip() or title

    async def _try_cm(q: str) -> dict[str, Any] | None:
        try:
            return await scrape_cinemeta_metadata(
                q,
                year,
                media_type,
                imdb_id=imdb_id,
                client=client,
            )
        except Exception:  # noqa: BLE001
            return None

    async def _try_bgm(q: str) -> dict[str, Any] | None:
        if not has_cjk:
            return None
        try:
            return await scrape_bangumi_metadata(q, year, media_type, client=client)
        except Exception:  # noqa: BLE001
            return None

    cm_res, bgm_res = await asyncio.gather(_try_cm(query_for_cm), _try_bgm(title))
    if cm_res is None and original_title and original_title.strip() != title.strip():
        cm_res = await _try_cm(title)

    if cm_res and bgm_res:
        return {
            **cm_res,
            "provider": "cinemeta+bangumi",
            "title": bgm_res["title"] if has_cjk else cm_res["title"],
            "original_title": cm_res.get("original_title") or bgm_res.get("original_title"),
            "overview": bgm_res["overview"] or cm_res.get("overview") or "",
            "rating": cm_res.get("rating") or bgm_res.get("rating"),
            "year": bgm_res.get("year") or cm_res.get("year"),
            "poster_path": (bgm_res.get("poster_path") if has_cjk else None)
            or cm_res.get("poster_path")
            or bgm_res.get("poster_path"),
            "backdrop_path": cm_res.get("backdrop_path") or bgm_res.get("poster_path"),
        }
    if bgm_res and has_cjk:
        return bgm_res
    if cm_res:
        if imdb_id and has_cjk and title.strip():
            return {**cm_res, "title": title.strip()}
        return cm_res

    if media_type == "series":
        try:
            tvm = await scrape_tvmaze_metadata(title, client=client)
            if tvm:
                tvm["provider"] = "tvmaze"
                return tvm
        except Exception:  # noqa: BLE001
            pass

    return None


def _candidate_from_meta(
    meta: dict[str, Any],
    *,
    image_base: str = DEFAULT_TMDB_IMAGE_BASE,
) -> dict[str, Any]:
    raw_poster = meta.get("poster_path")
    raw_backdrop = meta.get("backdrop_path")
    if raw_poster and not str(raw_poster).startswith(("http://", "https://", "/api/")):
        raw_poster = f"{image_base.rstrip('/')}/w500/{str(raw_poster).lstrip('/')}"
    if raw_backdrop and not str(raw_backdrop).startswith(("http://", "https://", "/api/")):
        raw_backdrop = f"{image_base.rstrip('/')}/w1280/{str(raw_backdrop).lstrip('/')}"
    return {
        "provider": str(meta.get("provider") or "cinemeta"),
        "title": str(meta.get("title") or ""),
        "original_title": meta.get("original_title"),
        "year": meta.get("year"),
        "rating": meta.get("rating"),
        "runtime_minutes": meta.get("runtime_minutes"),
        "overview": str(meta.get("overview") or ""),
        "genres": list(meta.get("genres") or []),
        "directors": list(meta.get("directors") or []),
        "cast": list(meta.get("cast") or []),
        "tmdb_id": meta.get("tmdb_id"),
        "imdb_id": meta.get("imdb_id"),
        "poster_path": raw_poster,
        "backdrop_path": raw_backdrop,
        "poster_url": build_proxied_art_url(raw_poster),
        "backdrop_url": build_proxied_art_url(raw_backdrop or raw_poster),
    }


async def search_scrape_candidates(
    query: str,
    media_type: str,
    *,
    scraper_cfg: dict[str, Any],
    plugin_states: dict[str, bool],
    client: httpx.AsyncClient,
    limit: int = 8,
) -> list[dict[str, Any]]:
    """Search TMDB, Cinemeta, Bangumi, and TVMaze in parallel and return selectable poster candidates."""
    cleaned = (query or "").strip()
    if not cleaned:
        return []
    image_base = str(scraper_cfg.get("image_base") or DEFAULT_TMDB_IMAGE_BASE)
    api_key = str(scraper_cfg.get("tmdb_api_key") or "").strip()
    kind = "series" if media_type in {"series", "episode", "tv"} else "movie"

    async def _search_tmdb() -> list[dict[str, Any]]:
        auth_params, auth_headers, auth_mode = build_tmdb_auth(api_key)
        if auth_mode == "none":
            return []
        tmdb_kind = "tv" if kind == "series" else "movie"
        resp = await http_get_respecting_429(
            client,
            f"{DEFAULT_TMDB_API_BASE}/search/{tmdb_kind}",
            params={
                **auth_params,
                "query": cleaned,
                "language": str(scraper_cfg.get("language") or "zh-CN"),
            },
            headers=auth_headers,
        )
        if not resp.is_success:
            return []
        out: list[dict[str, Any]] = []
        for row in ((resp.json() or {}).get("results") or [])[:4]:
            date_str = str(row.get("release_date") or row.get("first_air_date") or "")
            out.append(
                _candidate_from_meta(
                    {
                        "provider": "tmdb",
                        "tmdb_id": str(row.get("id") or "") or None,
                        "title": row.get("title") or row.get("name") or cleaned,
                        "original_title": row.get("original_title") or row.get("original_name"),
                        "overview": row.get("overview") or "",
                        "rating": _parse_rating(row.get("vote_average")),
                        "year": _parse_year(date_str),
                        "genres": [],
                        "directors": [],
                        "cast": [],
                        "poster_path": row.get("poster_path"),
                        "backdrop_path": row.get("backdrop_path"),
                    },
                    image_base=image_base,
                )
            )
        return out

    async def _search_cinemeta() -> list[dict[str, Any]]:
        types_order = ["series", "movie"] if kind == "series" else ["movie", "series"]

        async def _fetch_ctype(ctype: str) -> list[dict[str, Any]]:
            resp = await http_get_respecting_429(
                client,
                f"{_CINEMETA_BASE}/catalog/{ctype}/top/search={quote(cleaned, safe='')}.json",
            )
            if not resp.is_success:
                return []
            items_out: list[dict[str, Any]] = []
            for entry in ((resp.json() or {}).get("metas") or [])[:4]:
                meta = _cinemeta_entry_to_meta(
                    entry,
                    fallback_title=cleaned,
                    fallback_year=None,
                )
                items_out.append(_candidate_from_meta(meta, image_base=image_base))
            return items_out

        batches = await asyncio.gather(*(_fetch_ctype(ct) for ct in types_order), return_exceptions=True)
        out: list[dict[str, Any]] = []
        for batch in batches:
            if isinstance(batch, list):
                out.extend(batch)
        return out

    async def _search_bgm() -> list[dict[str, Any]]:
        resp = await http_get_respecting_429(
            client,
            f"{_BGM_BASE}/search/subject/{quote(cleaned, safe='')}?responseGroup=medium&max_results=5",
            headers={"User-Agent": _USER_AGENT, "Accept": "application/json"},
        )
        if not resp.is_success:
            return []
        out: list[dict[str, Any]] = []
        for entry in (resp.json() or {}).get("list") or []:
            if not isinstance(entry, dict) or int(entry.get("type") or 0) not in {2, 6}:
                continue
            meta = _bangumi_entry_to_meta(entry, fallback_title=cleaned, fallback_year=None)
            if meta.get("poster_path"):
                out.append(_candidate_from_meta(meta, image_base=image_base))
        return out

    async def _search_tvmaze() -> list[dict[str, Any]]:
        if kind != "series" or not bool(plugin_states.get("tvmaze_scraper", True)):
            return []
        tvm = await scrape_tvmaze_metadata(cleaned, client=client)
        if not tvm:
            return []
        tvm["provider"] = "tvmaze"
        return [_candidate_from_meta(tvm, image_base=image_base)]

    batches = await asyncio.gather(
        _search_tmdb(),
        _search_cinemeta(),
        _search_bgm(),
        _search_tvmaze(),
        return_exceptions=True,
    )

    dedup: list[dict[str, Any]] = []
    seen: set[tuple[str, str, int | None]] = set()
    for batch in batches:
        if not isinstance(batch, list):
            continue
        for cand in batch:
            key = (
                str(cand.get("provider") or ""),
                _normalize_title_key(cand.get("title")),
                cand.get("year"),
            )
            if key in seen or not cand.get("poster_url"):
                continue
            seen.add(key)
            dedup.append(cand)
            if len(dedup) >= limit:
                return dedup
    return dedup
