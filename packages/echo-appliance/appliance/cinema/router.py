"""FastAPI endpoints for ECHO TV Cinema catalog, media sources, TMDB scraping, subtitles, and streaming."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
import mimetypes
from pathlib import Path, PurePosixPath
import shutil
from typing import Any
from urllib.parse import quote, urlparse

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import FileResponse, Response, StreamingResponse
import httpx
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool

from ..data_access import DataAccessDenied, DataAccessPolicy, DataAccessScope, DataAccessUnavailable
from ..security import ApplianceAuthenticator
from .open_protocols import (
    build_demo_stremio_catalog,
    build_demo_stremio_manifest,
    build_demo_stremio_meta,
    build_demo_stremio_streams,
    extract_m3u8_target_urls,
    iptv_test_connection,
    render_demo_iptv_m3u,
    rewrite_m3u8_playlist,
    stremio_fetch_meta,
    stremio_fetch_streams,
    stremio_test_connection,
)
from .parser import (
    IMAGE_EXTENSIONS,
    SUBTITLE_EXTENSIONS,
    convert_subtitle_to_webvtt,
    parse_ass_styled_events,
)
from .plugins import (
    decode_cinema_plugin_package,
    encode_cinema_plugin_share_code,
    get_open_stream_url,
    get_plugin_definition,
    render_channel_artwork_svg,
    render_custom_plugin_artwork_svg,
    render_open_cinema_artwork_svg,
)
from .service import CinemaLibraryService
from .sources import (
    _emby_headers,
    _join_webdav_url,
    _webdav_auth,
    emby_authenticate,
    emby_fetch_series_episodes,
    invalidate_emby_auth_cache,
    jellyfin_quick_connect_initiate,
    jellyfin_quick_connect_poll,
    test_tmdb_api_key,
    validate_remote_url,
    webdav_test_connection,
)


class CinemaSourcePayload(BaseModel):
    """Create, update, or test an Emby/Jellyfin/WebDAV/IPTV/Stremio media source."""

    id: str | None = None
    name: str = Field(..., min_length=1, max_length=80)
    kind: str = Field(..., pattern="^(emby|jellyfin|webdav|iptv|stremio)$")
    url: str = Field(..., min_length=1, max_length=500)
    username: str = ""
    password: str = ""
    api_key: str = ""
    user_id: str = ""
    base_path: str = "/"
    enabled: bool = True
    verify: bool = True


class CinemaWatchlistPayload(BaseModel):
    """Bookmark a title/channel URL for official streaming platforms."""

    title: str = Field(..., min_length=1, max_length=160)
    channel_id: str = Field(..., min_length=1, max_length=60)
    channel_name: str = Field("", max_length=80)
    url: str = Field(..., min_length=1, max_length=500)
    note: str = Field("", max_length=240)


class CinemaScraperPayload(BaseModel):
    """Update scraper & TMDB settings."""

    enabled: bool | None = None
    auto_scrape: bool | None = None
    language: str | None = None
    tmdb_api_key: str | None = None
    clear_tmdb_api_key: bool = False


class CinemaTmdbTestPayload(BaseModel):
    """Test an incoming or stored TMDB v3 API Key or v4 Bearer Read Access Token."""

    tmdb_api_key: str = Field("", max_length=2048)


class CinemaScrapeTriggerPayload(BaseModel):
    """Trigger metadata scraping across library or single item."""

    item_id: str | None = None
    force: bool = False


class CinemaScrapeApplyPayload(BaseModel):
    """Apply a user-selected poster/metadata match candidate to an item."""

    item_id: str = Field(..., min_length=1, max_length=500)
    media_type: str = Field("movie", pattern="^(movie|series)$")
    provider: str = Field("manual", max_length=60)
    title: str = Field("", max_length=200)
    original_title: str | None = Field(None, max_length=200)
    overview: str = Field("", max_length=4000)
    year: int | None = None
    rating: float | None = None
    runtime_minutes: int | None = None
    genres: list[str] = Field(default_factory=list)
    directors: list[str] = Field(default_factory=list)
    cast: list[dict[str, Any]] = Field(default_factory=list)
    tmdb_id: str | None = None
    imdb_id: str | None = None
    poster_path: str | None = None
    backdrop_path: str | None = None


class CinemaProgressPayload(BaseModel):
    """Save watch progress for local or remote media."""

    media_id: str = Field(..., min_length=1, max_length=500)
    position: float = Field(..., ge=0.0)
    duration: float = Field(0.0, ge=0.0)
    completed: bool | None = None
    source_id: str | None = None
    remote_item_id: str | None = None


class CinemaItemStatePayload(BaseModel):
    """Toggle per-actor favorite or watched state on a cinema item."""

    item_id: str = Field(..., min_length=1, max_length=500)
    favorite: bool | None = None
    watched: bool | None = None


class CinemaPluginTogglePayload(BaseModel):
    """Toggle a zero-config plugin or one-click connect a preset/discovered source plugin."""

    enabled: bool = True
    url: str | None = None
    name: str | None = None
    username: str = ""
    password: str = ""
    api_key: str = ""
    base_path: str | None = None
    verify: bool = False


class CinemaQuickConnectInitiatePayload(BaseModel):
    """Initiate a 6-digit Jellyfin Quick Connect TV pairing session."""

    url: str = Field(..., min_length=1, max_length=500)
    name: str | None = None


class CinemaQuickConnectPollPayload(BaseModel):
    """Poll Jellyfin Quick Connect status and persist source once approved."""

    url: str = Field(..., min_length=1, max_length=500)
    secret: str = Field(..., min_length=1, max_length=500)
    name: str | None = None


class CinemaCustomPluginPayload(BaseModel):
    """Create or update a community/user-authored cinema plugin."""

    id: str | None = None
    name: str = Field(..., min_length=1, max_length=80)
    source_kind: str = Field("channel", pattern="^(channel|iptv|stremio|webdav|emby|jellyfin)$")
    region: str = Field("cn", pattern="^(cn|global)$")
    summary: str = Field("", max_length=300)
    author: str = Field("", max_length=48)
    version: str = Field("1.0.0", max_length=24)
    accent: str = Field("#38bdf8", max_length=16)
    badge: str = Field("", max_length=24)
    tags: list[str] = Field(default_factory=list)
    home_url: str = Field("", max_length=500)
    search_url_template: str = Field("", max_length=500)
    preset_url: str = Field("", max_length=500)
    preset_base_path: str = Field("/", max_length=200)
    auto_connect: bool = True


class CinemaPluginImportPayload(BaseModel):
    """Import a shared cinema plugin via share code or JSON manifest."""

    code: str | None = Field(None, max_length=20000)
    manifest: dict[str, Any] | None = None
    auto_connect: bool = True


def _media_type_for_image(path: str) -> str:
    guessed, _ = mimetypes.guess_type(path)
    return guessed or "image/jpeg"


def create_cinema_router(
    *,
    service: CinemaLibraryService,
    authenticator: ApplianceAuthenticator,
    data_access: DataAccessPolicy | None = None,
) -> APIRouter:
    """Create the ``/api/appliance/cinema`` FastAPI router."""
    router = APIRouter(prefix="/api/appliance/cinema", tags=["appliance-cinema"])
    require_auth = authenticator.dependency()
    require_operator = authenticator.operator_dependency()
    ffmpeg_semaphore = asyncio.Semaphore(3)

    async def access_scope(actor: str = Depends(require_auth)) -> DataAccessScope:
        if data_access is None:
            return DataAccessScope.unrestricted(actor)
        try:
            return await run_in_threadpool(data_access.scope_for_actor, actor)
        except DataAccessDenied as exc:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
        except DataAccessUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc

    def _require_local_path(scope: DataAccessScope, rel_path: str) -> Path:
        cleaned = (rel_path or "").replace("\\", "/").lstrip("/")
        try:
            scope.require_read(cleaned)
        except DataAccessDenied as exc:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
        try:
            return service.resolve_local_path(cleaned)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    async def _run_source_test(payload: dict[str, Any]) -> dict[str, Any]:
        url = validate_remote_url(str(payload.get("url") or ""))
        source_stub = {**payload, "url": url}
        client = service._create_client(timeout=10.0)
        try:
            if source_stub["kind"] in {"emby", "jellyfin"}:
                token, user_id, info = await emby_authenticate(source_stub, client)
                return {
                    "ok": True,
                    "kind": source_stub["kind"],
                    "server_name": info.get("ServerName") or source_stub["name"],
                    "version": info.get("Version") or "",
                    "user_id": user_id,
                    "has_token": bool(token),
                }
            if source_stub["kind"] == "iptv":
                return await iptv_test_connection(source_stub, client)
            if source_stub["kind"] == "stremio":
                return await stremio_test_connection(source_stub, client)
            res = await webdav_test_connection(source_stub, client)
            return {
                "ok": True,
                "kind": "webdav",
                "server_name": source_stub["name"],
                "status_code": res["status_code"],
            }
        finally:
            if service.owns_client:
                await client.aclose()

    @router.get("/catalog")
    async def get_catalog(
        actor: str = Depends(require_auth),
        scope: DataAccessScope = Depends(access_scope),
        refresh: bool = Query(True),
    ) -> dict[str, Any]:
        return await service.build_catalog(
            actor_id=actor,
            can_read=scope.can_read,
            refresh_remote=refresh,
        )

    @router.get("/sources")
    async def list_sources(actor: str = Depends(require_auth)) -> dict[str, Any]:
        _ = actor
        return {"sources": service.store.list_sources(redacted=True)}

    def _resolve_input_url(raw_url: str, request: Request) -> str:
        cleaned = (raw_url or "").strip()
        if cleaned.startswith("/"):
            return f"{str(request.base_url).rstrip('/')}{cleaned}"
        return cleaned

    @router.post("/sources/test")
    async def test_source(
        body: CinemaSourcePayload,
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        _ = actor
        try:
            payload = body.model_dump()
            payload["url"] = _resolve_input_url(str(payload.get("url") or ""), request)
            if body.id and (not body.password or not body.api_key):
                existing = service.store.get_source(body.id)
                if existing:
                    if not body.password:
                        payload["password"] = existing.get("password") or ""
                    if not body.api_key:
                        payload["api_key"] = existing.get("api_key") or ""
            return await _run_source_test(payload)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"连接媒体服务器失败: {exc}",
            ) from exc

    @router.post("/sources")
    async def save_source(
        body: CinemaSourcePayload,
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        _ = actor
        try:
            payload = body.model_dump()
            payload["url"] = _resolve_input_url(str(payload.get("url") or ""), request)
            if body.id and (not body.password or not body.api_key):
                existing = service.store.get_source(body.id)
                if existing:
                    if not body.password:
                        payload["password"] = existing.get("password") or ""
                    if not body.api_key:
                        payload["api_key"] = existing.get("api_key") or ""
            test_info: dict[str, Any] | None = None
            if body.verify:
                test_info = await _run_source_test(payload)
                if test_info.get("user_id") and not payload.get("user_id"):
                    payload["user_id"] = test_info["user_id"]
            saved = service.store.upsert_source(payload)
            return {"ok": True, "source": saved, "test": test_info}
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"媒体服务器校验失败: {exc}",
            ) from exc

    @router.delete("/sources/{source_id}")
    async def delete_source(
        source_id: str,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        _ = actor
        if not service.store.delete_source(source_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="媒体来源不存在")
        return {"ok": True, "deleted": source_id}

    @router.get("/scraper")
    async def get_scraper(actor: str = Depends(require_auth)) -> dict[str, Any]:
        _ = actor
        return {
            "scraper": service.store.get_scraper(redacted=True),
            "ffmpeg_available": service.ffmpeg_available(),
        }

    @router.post("/scraper")
    async def update_scraper(
        body: CinemaScraperPayload,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        _ = actor
        try:
            updated = service.store.update_scraper(body.model_dump(exclude_none=True))
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        return {
            "ok": True,
            "scraper": updated,
            "ffmpeg_available": service.ffmpeg_available(),
        }

    @router.post("/scraper/test-tmdb")
    async def test_scraper_tmdb(
        body: CinemaTmdbTestPayload,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        _ = actor
        candidate_key = body.tmdb_api_key.strip()
        if not candidate_key:
            candidate_key = str(service.store.get_scraper(redacted=False).get("tmdb_api_key") or "").strip()
        client = service._create_client(timeout=10.0)
        try:
            res = await test_tmdb_api_key(candidate_key, client=client)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"连接 TMDB 验证服务失败: {exc}",
            ) from exc
        finally:
            if service.owns_client:
                await client.aclose()

        mode_label = "v4 读访问令牌 (Bearer)" if res["auth_mode"] == "bearer" else "v3 API Key"
        return {
            "ok": True,
            "auth_mode": res["auth_mode"],
            "image_base": res["image_base"],
            "message": f"TMDB {mode_label} 验证通过，可用作高清中文海报刮削源",
        }

    @router.post("/scrape")
    async def trigger_scrape(
        body: CinemaScrapeTriggerPayload,
        actor: str = Depends(require_operator),
        scope: DataAccessScope = Depends(access_scope),
    ) -> dict[str, Any]:
        return await service.scrape_metadata(
            actor_id=actor,
            can_read=scope.can_read,
            item_id=body.item_id,
            force=body.force,
        )

    @router.get("/scrape/status")
    async def get_scrape_status(actor: str = Depends(require_auth)) -> dict[str, Any]:
        _ = actor
        return {"scrape_status": service.get_scrape_status()}

    @router.get("/scrape/search")
    async def search_scrape_matches(
        q: str = Query(..., min_length=1, max_length=200),
        media_type: str = Query("movie", pattern="^(movie|series)$"),
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        candidates = await service.search_scrape_matches(q, media_type)
        return {"candidates": candidates}

    @router.post("/scrape/apply")
    async def apply_scrape_match(
        body: CinemaScrapeApplyPayload,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        _ = actor
        return await service.apply_scrape_match(body.item_id, body.model_dump())

    @router.get("/art-proxy")
    async def proxy_cached_artwork(
        url: str = Query(..., min_length=1),
        fallback_slug: str | None = Query(None),
        kind: str = Query("poster"),
        actor: str = Depends(require_auth),
    ) -> Response:
        _ = actor
        try:
            validated = validate_remote_url(url, require_public=True)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

        client = service._create_client(timeout=10.0, require_public_redirects=True)
        try:
            data, mime = await service.art_cache.fetch_or_get(validated, client=client)
            return Response(
                content=data,
                media_type=mime,
                headers={"Cache-Control": "private, max-age=604800"},
            )
        except ValueError as exc:
            msg = str(exc)
            if "禁止" in msg or "不支持" in msg:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=msg) from exc
            if fallback_slug:
                svg = render_open_cinema_artwork_svg(fallback_slug, kind)
                if svg:
                    return Response(
                        content=svg.encode("utf-8"),
                        media_type="image/svg+xml; charset=utf-8",
                        headers={"Cache-Control": "private, max-age=300"},
                    )
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"拉取远程海报失败: {exc}",
            ) from exc
        except httpx.HTTPError as exc:
            if fallback_slug:
                svg = render_open_cinema_artwork_svg(fallback_slug, kind)
                if svg:
                    return Response(
                        content=svg.encode("utf-8"),
                        media_type="image/svg+xml; charset=utf-8",
                        headers={"Cache-Control": "private, max-age=300"},
                    )
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"拉取远程海报失败: {exc}",
            ) from exc
        finally:
            if service.owns_client:
                await client.aclose()

    @router.get("/episodes/{source_id}/{series_id}")
    async def get_remote_episodes(
        source_id: str,
        series_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        source = service.store.get_source(source_id)
        if not source or source.get("kind") not in {"emby", "jellyfin"}:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到对应的 Emby/Jellyfin 来源")
        client = service._create_client(timeout=12.0)
        try:
            episodes = await emby_fetch_series_episodes(source, series_id, client)
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"拉取剧集列表失败: {exc}") from exc
        finally:
            if service.owns_client:
                await client.aclose()

        progress_map = service.store.get_actor_progress(actor)
        for ep in episodes:
            p = progress_map.get(ep["id"])
            if p:
                ep["resume_seconds"] = p["position"]
                if p.get("duration", 0) > 0:
                    ep["duration_seconds"] = p["duration"]
        return {"episodes": episodes}

    @router.get("/local-art")
    async def get_local_art(
        path: str = Query(..., min_length=1),
        scope: DataAccessScope = Depends(access_scope),
    ) -> FileResponse:
        target = _require_local_path(scope, path)
        if target.suffix.lower() not in IMAGE_EXTENSIONS:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="仅支持本地海报与剧照图片文件")
        return FileResponse(
            path=target,
            media_type=_media_type_for_image(target.name),
            headers={"Cache-Control": "private, max-age=3600"},
        )

    @router.get("/subtitles", response_model=None)
    async def get_subtitle_vtt(
        path: str = Query(..., min_length=1),
        source_id: str | None = Query(None),
        format: str = Query("vtt", pattern="^(vtt|ass-json)$"),  # noqa: A002
        scope: DataAccessScope = Depends(access_scope),
    ) -> Response | dict[str, Any]:
        ext = PurePosixPath(path).suffix.lower()
        if ext not in SUBTITLE_EXTENSIONS:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="不支持的字幕文件格式")

        if source_id and source_id != "local":
            source = service.store.get_source(source_id)
            if not source or source.get("kind") != "webdav":
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="WebDAV 字幕来源不存在")
            if ".." in PurePosixPath(path).parts:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="无效字幕路径")
            base_url = validate_remote_url(source["url"])
            url = _join_webdav_url(base_url, path)
            client = service._create_client(timeout=10.0)
            try:
                resp = await client.get(url, auth=_webdav_auth(source))
                resp.raise_for_status()
                raw_bytes = resp.content
            except httpx.HTTPError as exc:
                raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"读取远程字幕失败: {exc}") from exc
            finally:
                if service.owns_client:
                    await client.aclose()
        else:
            target = _require_local_path(scope, path)
            raw_bytes = await run_in_threadpool(target.read_bytes)

        if format == "ass-json":
            if ext not in {".ass", ".ssa"}:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="仅 ASS/SSA 字幕支持特效样式 JSON 输出",
                )
            try:
                styled = parse_ass_styled_events(raw_bytes)
            except ValueError as exc:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
            return {"format": "ass-json", **styled}

        try:
            vtt = convert_subtitle_to_webvtt(raw_bytes, ext)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        return Response(
            content=vtt.encode("utf-8"),
            media_type="text/vtt; charset=utf-8",
            headers={"Cache-Control": "private, max-age=300"},
        )

    @router.get("/proxy/subtitle/{source_id}")
    async def proxy_emby_subtitle(
        source_id: str,
        item_id: str = Query(...),
        media_source_id: str = Query(...),
        index: int = Query(...),
        actor: str = Depends(require_auth),
    ) -> Response:
        _ = actor
        source = service.store.get_source(source_id)
        if not source or source.get("kind") not in {"emby", "jellyfin"}:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="媒体来源不存在")
        base_url = validate_remote_url(source["url"])
        client = service._create_client(timeout=12.0)
        try:
            token, _, _ = await emby_authenticate(source, client)
            headers = _emby_headers(token)
            vtt_url = f"{base_url}/Videos/{quote(item_id)}/{quote(media_source_id)}/Subtitles/{index}/0/Stream.vtt"
            resp = await client.get(vtt_url, headers=headers)
            if resp.status_code == 401:
                invalidate_emby_auth_cache(base_url)
                token, _, _ = await emby_authenticate(source, client, force_refresh=True)
                headers = _emby_headers(token)
                resp = await client.get(vtt_url, headers=headers)
            if resp.is_success:
                vtt_text = convert_subtitle_to_webvtt(resp.content, "vtt")
            else:
                srt_url = f"{base_url}/Videos/{quote(item_id)}/{quote(media_source_id)}/Subtitles/{index}/0/Stream.srt"
                srt_resp = await client.get(srt_url, headers=headers)
                srt_resp.raise_for_status()
                vtt_text = convert_subtitle_to_webvtt(srt_resp.content, "srt")
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"加载服务器字幕失败: {exc}") from exc
        finally:
            if service.owns_client:
                await client.aclose()
        return Response(content=vtt_text.encode("utf-8"), media_type="text/vtt; charset=utf-8")

    @router.get("/proxy/image/{source_id}")
    async def proxy_remote_image(
        source_id: str,
        item_id: str | None = Query(None),
        type: str = Query("Primary"),  # noqa: A002
        path: str | None = Query(None),
        actor: str = Depends(require_auth),
    ) -> Response:
        _ = actor
        source = service.store.get_source(source_id)
        if not source:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="媒体来源不存在")
        base_url = validate_remote_url(source["url"])
        client = service._create_client(timeout=12.0)
        try:
            if source["kind"] in {"emby", "jellyfin"}:
                if not item_id:
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="缺少 item_id")
                token, _, _ = await emby_authenticate(source, client)
                img_type = "Backdrop" if type.lower() == "backdrop" else "Primary"
                max_w = 1280 if img_type == "Backdrop" else 560
                img_url = f"{base_url}/Items/{quote(item_id)}/Images/{img_type}"
                resp = await client.get(img_url, headers=_emby_headers(token), params={"maxWidth": max_w})
                if resp.status_code == 401:
                    invalidate_emby_auth_cache(base_url)
                    token, _, _ = await emby_authenticate(source, client, force_refresh=True)
                    resp = await client.get(img_url, headers=_emby_headers(token), params={"maxWidth": max_w})
            else:
                if not path or ".." in PurePosixPath(path).parts:
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="无效远程图片路径")
                resp = await client.get(_join_webdav_url(base_url, path), auth=_webdav_auth(source))
            resp.raise_for_status()
            content_type = resp.headers.get("content-type") or "image/jpeg"
            content = resp.content
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"代理封面失败: {exc}") from exc
        finally:
            if service.owns_client:
                await client.aclose()

        return Response(
            content=content,
            media_type=content_type,
            headers={"Cache-Control": "private, max-age=3600"},
        )

    @router.get("/proxy/stream/{source_id}")
    async def proxy_remote_stream(
        source_id: str,
        request: Request,
        item_id: str | None = Query(None),
        path: str | None = Query(None),
        actor: str = Depends(require_auth),
    ) -> StreamingResponse:
        _ = actor
        source = service.store.get_source(source_id)
        if not source:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="媒体来源不存在")
        base_url = validate_remote_url(source["url"])
        req_headers: dict[str, str] = {}
        range_header = request.headers.get("range")
        if range_header:
            req_headers["Range"] = range_header

        client = service._create_client(timeout=None)  # noqa: S113
        try:
            if source["kind"] in {"emby", "jellyfin"}:
                if not item_id:
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="缺少 item_id")
                token, _, _ = await emby_authenticate(source, client)
                req_headers.update(_emby_headers(token))
                upstream_url = f"{base_url}/Videos/{quote(item_id)}/stream"
                stream_ctx = client.stream("GET", upstream_url, headers=req_headers, params={"Static": "true"})
                upstream_resp = await stream_ctx.__aenter__()
                if upstream_resp.status_code == 401:
                    await stream_ctx.__aexit__(None, None, None)
                    invalidate_emby_auth_cache(base_url)
                    token, _, _ = await emby_authenticate(source, client, force_refresh=True)
                    req_headers.update(_emby_headers(token))
                    stream_ctx = client.stream("GET", upstream_url, headers=req_headers, params={"Static": "true"})
                    upstream_resp = await stream_ctx.__aenter__()
            else:
                if not path or ".." in PurePosixPath(path).parts:
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="无效远程媒体路径")
                upstream_url = _join_webdav_url(base_url, path)
                stream_ctx = client.stream("GET", upstream_url, headers=req_headers, auth=_webdav_auth(source))
                upstream_resp = await stream_ctx.__aenter__()
        except HTTPException:
            if service.owns_client:
                await client.aclose()
            raise
        except httpx.HTTPError as exc:
            if service.owns_client:
                await client.aclose()
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"媒体流代理连接失败: {exc}") from exc

        if upstream_resp.status_code >= 400:
            code = upstream_resp.status_code
            await stream_ctx.__aexit__(None, None, None)
            if service.owns_client:
                await client.aclose()
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"上游媒体服务返回 HTTP {code}")

        forward_headers: dict[str, str] = {}
        for key in ("content-length", "content-range", "accept-ranges"):
            val = upstream_resp.headers.get(key)
            if val:
                forward_headers[key.title()] = val
        forward_headers.setdefault("Accept-Ranges", "bytes")
        media_type = upstream_resp.headers.get("content-type") or "video/mp4"

        async def _cleanup() -> None:
            await stream_ctx.__aexit__(None, None, None)
            if service.owns_client:
                await client.aclose()

        async def _iter_chunks() -> AsyncIterator[bytes]:
            async for chunk in upstream_resp.aiter_bytes(chunk_size=128 * 1024):
                yield chunk

        return StreamingResponse(
            _iter_chunks(),
            status_code=upstream_resp.status_code,
            media_type=media_type,
            headers=forward_headers,
            background=BackgroundTask(_cleanup),
        )

    async def _spawn_ffmpeg_mp4_stream(
        input_target: str,
        start: float = 0.0,
        *,
        stdin_source: tuple[str, tuple[str, str] | None] | None = None,
    ) -> StreamingResponse:
        ffmpeg_bin = shutil.which("ffmpeg")
        if not ffmpeg_bin:
            raise HTTPException(status_code=status.HTTP_501_NOT_IMPLEMENTED, detail="本机未检测到 ffmpeg，无法开启兼容转码")

        await ffmpeg_semaphore.acquire()
        released = False

        def _release_sem() -> None:
            nonlocal released
            if not released:
                released = True
                ffmpeg_semaphore.release()

        cmd = [ffmpeg_bin, "-hide_banner", "-loglevel", "error"]
        if start > 0 and stdin_source is None:
            cmd.extend(["-ss", f"{start:.2f}"])
        cmd.extend(
            [
                "-i",
                "pipe:0" if stdin_source is not None else input_target,
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-ac",
                "2",
                "-movflags",
                "frag_keyframe+empty_moov+default_base_moof",
                "-f",
                "mp4",
                "pipe:1",
            ]
        )
        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdin=asyncio.subprocess.PIPE if stdin_source is not None else None,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.DEVNULL,
            )
        except Exception:
            _release_sem()
            raise

        feed_task: asyncio.Task[None] | None = None
        if stdin_source is not None and proc.stdin is not None:
            upstream_url, upstream_auth = stdin_source

            async def _feed_stdin() -> None:
                client = service._create_client(timeout=None)  # noqa: S113
                try:
                    async with client.stream("GET", upstream_url, auth=upstream_auth) as resp:
                        if resp.status_code < 400:
                            async for chunk in resp.aiter_bytes(chunk_size=64 * 1024):
                                if proc.returncode is not None:
                                    break
                                proc.stdin.write(chunk)
                                await proc.stdin.drain()
                except Exception:  # noqa: BLE001
                    pass
                finally:
                    try:
                        proc.stdin.close()
                    except Exception:  # noqa: BLE001
                        pass
                    if service.owns_client:
                        await client.aclose()

            feed_task = asyncio.create_task(_feed_stdin())

        async def _stop_proc() -> None:
            try:
                if feed_task is not None and not feed_task.done():
                    feed_task.cancel()
                    try:
                        await feed_task
                    except BaseException:
                        pass
                if proc.returncode is None:
                    proc.terminate()
                    try:
                        await asyncio.wait_for(proc.wait(), timeout=2.0)
                    except asyncio.TimeoutError:
                        proc.kill()
            finally:
                _release_sem()

        async def _stream_stdout() -> AsyncIterator[bytes]:
            assert proc.stdout is not None
            while True:
                chunk = await proc.stdout.read(64 * 1024)
                if not chunk:
                    break
                yield chunk

        return StreamingResponse(
            _stream_stdout(),
            media_type="video/mp4",
            background=BackgroundTask(_stop_proc),
        )

    @router.get("/local-transcode")
    async def transcode_local_video(
        path: str = Query(..., min_length=1),
        start: float = Query(0.0, ge=0.0),
        scope: DataAccessScope = Depends(access_scope),
    ) -> StreamingResponse:
        target = _require_local_path(scope, path)
        return await _spawn_ffmpeg_mp4_stream(str(target), start)

    @router.get("/proxy/remux/{source_id}")
    async def remux_webdav_video(
        source_id: str,
        path: str = Query(..., min_length=1),
        start: float = Query(0.0, ge=0.0),
        actor: str = Depends(require_auth),
    ) -> StreamingResponse:
        _ = actor
        source = service.store.get_source(source_id)
        if not source or source.get("kind") != "webdav":
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="WebDAV 来源不存在")
        if ".." in PurePosixPath(path).parts:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="无效远程媒体路径")
        base_url = validate_remote_url(source["url"])
        upstream_url = _join_webdav_url(base_url, path)
        auth = _webdav_auth(source)
        if auth is not None:
            return await _spawn_ffmpeg_mp4_stream(upstream_url, start, stdin_source=(upstream_url, auth))
        return await _spawn_ffmpeg_mp4_stream(upstream_url, start)

    @router.get("/discover")
    async def discover_sources(actor: str = Depends(require_auth)) -> dict[str, Any]:
        _ = actor
        return await service.discover_environment()

    @router.get("/plugins")
    async def list_plugins(actor: str = Depends(require_auth)) -> dict[str, Any]:
        return {"plugins": service.list_plugins_with_status(actor_id=actor)}

    @router.post("/plugins/custom")
    async def save_custom_plugin(
        body: CinemaCustomPluginPayload,
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        try:
            payload = body.model_dump()
            if payload.get("preset_url"):
                payload["preset_url"] = _resolve_input_url(str(payload["preset_url"]), request)
            saved = service.store.upsert_custom_plugin(
                payload,
                author_fallback=actor.split(":")[-1] or "社区创作者",
                default_origin="custom",
            )
            if body.auto_connect and saved["source_kind"] in {"iptv", "stremio", "webdav", "emby", "jellyfin"} and saved.get("preset_url"):
                target_url = _resolve_input_url(str(saved["preset_url"]), request)
                service.store.upsert_source(
                    {
                        "name": saved["name"],
                        "kind": saved["source_kind"],
                        "url": target_url,
                        "base_path": saved.get("preset_base_path") or "/",
                        "enabled": True,
                    }
                )
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

        return {
            "ok": True,
            "plugin": saved,
            "share_code": encode_cinema_plugin_share_code(saved),
            "plugins": service.list_plugins_with_status(actor_id=actor),
            "channels": service.list_enabled_channels(),
        }

    @router.post("/plugins/import")
    async def import_custom_plugin(
        body: CinemaPluginImportPayload,
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        raw_pkg: str | dict[str, Any] = body.manifest if body.manifest is not None else (body.code or "")
        try:
            decoded = decode_cinema_plugin_package(raw_pkg)
            if decoded.get("preset_url"):
                decoded["preset_url"] = _resolve_input_url(str(decoded["preset_url"]), request)
            saved = service.store.upsert_custom_plugin(
                decoded,
                author_fallback=actor.split(":")[-1] or "社区导入",
                default_origin="community",
            )
            if body.auto_connect and saved["source_kind"] in {"iptv", "stremio", "webdav", "emby", "jellyfin"} and saved.get("preset_url"):
                target_url = _resolve_input_url(str(saved["preset_url"]), request)
                service.store.upsert_source(
                    {
                        "name": saved["name"],
                        "kind": saved["source_kind"],
                        "url": target_url,
                        "base_path": saved.get("preset_base_path") or "/",
                        "enabled": True,
                    }
                )
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

        return {
            "ok": True,
            "plugin": saved,
            "share_code": encode_cinema_plugin_share_code(saved),
            "plugins": service.list_plugins_with_status(actor_id=actor),
            "channels": service.list_enabled_channels(),
        }

    @router.delete("/plugins/custom/{plugin_id}")
    async def delete_custom_plugin(
        plugin_id: str,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        if not service.store.delete_custom_plugin(plugin_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="自定义插件不存在")
        return {
            "ok": True,
            "deleted": plugin_id,
            "plugins": service.list_plugins_with_status(actor_id=actor),
            "channels": service.list_enabled_channels(),
        }

    @router.post("/plugins/{plugin_id}/star")
    async def toggle_plugin_star(
        plugin_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        definition = get_plugin_definition(plugin_id) or service.store.get_custom_plugin(plugin_id)
        if not definition:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到对应的影院插件")
        starred, star_count = service.store.toggle_actor_plugin_star(actor, plugin_id)
        return {
            "ok": True,
            "plugin_id": plugin_id,
            "starred": starred,
            "star_count": star_count,
        }

    @router.post("/plugins/{plugin_id}/toggle")
    async def toggle_plugin(
        plugin_id: str,
        body: CinemaPluginTogglePayload,
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        definition = get_plugin_definition(plugin_id) or service.store.get_custom_plugin(plugin_id)
        if not definition:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到对应的影院来源插件")

        kind = definition.get("source_kind")
        if kind == "channel" or plugin_id in {"open_cinema", "tvmaze_scraper"}:
            service.store.set_plugin_enabled(plugin_id, body.enabled)
            return {
                "ok": True,
                "plugins": service.list_plugins_with_status(actor_id=actor),
                "channels": service.list_enabled_channels(),
            }

        if body.enabled and kind in {"emby", "jellyfin", "webdav", "iptv", "stremio"}:
            target_url = _resolve_input_url(body.url or definition.get("preset_url") or "", request)
            if not target_url:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="请选择或填写服务器地址")
            payload: dict[str, Any] = {
                "name": (body.name or definition["name"]).strip(),
                "kind": kind,
                "url": target_url,
                "username": body.username,
                "password": body.password,
                "api_key": body.api_key,
                "base_path": body.base_path or definition.get("preset_base_path") or "/",
                "enabled": True,
            }
            try:
                if body.verify:
                    test_info = await _run_source_test(payload)
                    if test_info.get("user_id"):
                        payload["user_id"] = test_info["user_id"]
                saved = service.store.upsert_source(payload)
            except ValueError as exc:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
            except httpx.HTTPError as exc:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail=f"连接插件来源失败: {exc}",
                ) from exc
            return {
                "ok": True,
                "source": saved,
                "plugins": service.list_plugins_with_status(actor_id=actor),
            }

        service.store.set_plugin_enabled(plugin_id, body.enabled)
        return {"ok": True, "plugins": service.list_plugins_with_status(actor_id=actor)}

    @router.post("/quick-connect/initiate")
    async def initiate_quick_connect(
        body: CinemaQuickConnectInitiatePayload,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        _ = actor
        client = service._create_client(timeout=10.0)
        try:
            res = await jellyfin_quick_connect_initiate(body.url, client)
            return {"ok": True, **res}
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"发起 Jellyfin Quick Connect 配对失败: {exc}",
            ) from exc
        finally:
            if service.owns_client:
                await client.aclose()

    @router.post("/quick-connect/poll")
    async def poll_quick_connect(
        body: CinemaQuickConnectPollPayload,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        _ = actor
        client = service._create_client(timeout=10.0)
        try:
            res = await jellyfin_quick_connect_poll(body.url, body.secret, client)
            if not res.get("authenticated"):
                return {"authenticated": False, "source": None}
            saved = service.store.upsert_source(
                {
                    "name": (body.name or res.get("server_name") or "Jellyfin 媒体库").strip(),
                    "kind": "jellyfin",
                    "url": body.url,
                    "api_key": res["access_token"],
                    "user_id": res["user_id"],
                    "base_path": "/",
                    "enabled": True,
                }
            )
            return {
                "authenticated": True,
                "source": saved,
                "plugins": service.list_plugins_with_status(actor_id=actor),
            }
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"检查 Jellyfin 配对状态失败: {exc}",
            ) from exc
        finally:
            if service.owns_client:
                await client.aclose()

    @router.get("/open-art/{slug}")
    async def get_open_cinema_art(
        slug: str,
        kind: str = Query("poster"),
        actor: str = Depends(require_auth),
    ) -> Response:
        _ = actor
        svg = render_open_cinema_artwork_svg(slug, kind)
        if not svg:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到示范影院封面")
        return Response(
            content=svg.encode("utf-8"),
            media_type="image/svg+xml; charset=utf-8",
            headers={"Cache-Control": "private, max-age=300, must-revalidate"},
        )

    @router.get("/open-stream/{slug}")
    async def proxy_open_cinema_stream(
        slug: str,
        request: Request,
        actor: str = Depends(require_auth),
    ) -> StreamingResponse:
        _ = actor
        target_url = get_open_stream_url(slug)
        if not target_url:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到示范片源")
        req_headers: dict[str, str] = {}
        range_header = request.headers.get("range")
        if range_header:
            req_headers["Range"] = range_header
        client = service._create_client(timeout=None)  # noqa: S113
        try:
            stream_ctx = client.stream("GET", target_url, headers=req_headers)
            upstream_resp = await stream_ctx.__aenter__()
        except httpx.HTTPError as exc:
            if service.owns_client:
                await client.aclose()
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"开源片源暂时不可达: {exc}") from exc

        if upstream_resp.status_code >= 400:
            code = upstream_resp.status_code
            await stream_ctx.__aexit__(None, None, None)
            if service.owns_client:
                await client.aclose()
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"开源片源返回 HTTP {code}")

        forward_headers: dict[str, str] = {}
        for key in ("content-length", "content-range", "accept-ranges"):
            val = upstream_resp.headers.get(key)
            if val:
                forward_headers[key.title()] = val
        forward_headers.setdefault("Accept-Ranges", "bytes")
        media_type = upstream_resp.headers.get("content-type") or "video/mp4"

        async def _cleanup() -> None:
            await stream_ctx.__aexit__(None, None, None)
            if service.owns_client:
                await client.aclose()

        async def _iter_chunks() -> AsyncIterator[bytes]:
            async for chunk in upstream_resp.aiter_bytes(chunk_size=128 * 1024):
                yield chunk

        return StreamingResponse(
            _iter_chunks(),
            status_code=upstream_resp.status_code,
            media_type=media_type,
            headers=forward_headers,
            background=BackgroundTask(_cleanup),
        )

    @router.get("/channel-art/{channel_id}")
    async def get_channel_art(
        channel_id: str,
        actor: str = Depends(require_auth),
    ) -> Response:
        _ = actor
        svg = render_channel_artwork_svg(channel_id)
        if not svg:
            custom_plugin = service.store.get_custom_plugin(channel_id)
            if custom_plugin:
                svg = render_custom_plugin_artwork_svg(custom_plugin)
        if not svg:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到对应的流媒体频道封面")
        return Response(
            content=svg.encode("utf-8"),
            media_type="image/svg+xml; charset=utf-8",
            headers={"Cache-Control": "private, max-age=300, must-revalidate"},
        )

    @router.get("/watchlist")
    async def list_watchlist(actor: str = Depends(require_auth)) -> dict[str, Any]:
        _ = actor
        return {"watchlist": service.store.list_watchlist()}

    @router.post("/watchlist")
    async def add_watchlist(
        body: CinemaWatchlistPayload,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        _ = actor
        try:
            saved = service.store.add_watchlist_item(body.model_dump())
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        return {"ok": True, "item": saved, "watchlist": service.store.list_watchlist()}

    @router.delete("/watchlist/{item_id}")
    async def delete_watchlist(
        item_id: str,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        _ = actor
        if not service.store.delete_watchlist_item(item_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="追剧书签不存在")
        return {"ok": True, "deleted": item_id, "watchlist": service.store.list_watchlist()}

    def _resolve_iptv_upstream_url(source: dict[str, Any], raw_url: str) -> str:
        validated = validate_remote_url(raw_url)
        parsed_target = urlparse(validated)
        if parsed_target.path.startswith("/api/appliance/cinema/open-stream/"):
            slug = parsed_target.path.rsplit("/", 1)[-1]
            mapped = get_open_stream_url(slug)
            if mapped:
                return validate_remote_url(mapped)
        if not service.is_iptv_url_allowed(source, validated):
            raise ValueError("该视频流地址未在当前 IPTV 来源允许列表中")
        return validated

    @router.get("/proxy/iptv/{source_id}")
    async def proxy_iptv_stream(
        source_id: str,
        request: Request,
        url: str = Query(..., min_length=1),
        actor: str = Depends(require_auth),
    ) -> Response:
        _ = actor
        source = service.store.get_source(source_id)
        if not source or source.get("kind") != "iptv":
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="IPTV 来源不存在")
        try:
            target_url = _resolve_iptv_upstream_url(source, url)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

        req_headers: dict[str, str] = {}
        range_header = request.headers.get("range")
        if range_header:
            req_headers["Range"] = range_header

        client = service._create_client(timeout=None)  # noqa: S113
        try:
            stream_ctx = client.stream("GET", target_url, headers=req_headers)
            upstream_resp = await stream_ctx.__aenter__()
        except httpx.HTTPError as exc:
            if service.owns_client:
                await client.aclose()
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"IPTV 上游流连接失败: {exc}") from exc

        if upstream_resp.status_code >= 400:
            code = upstream_resp.status_code
            await stream_ctx.__aexit__(None, None, None)
            if service.owns_client:
                await client.aclose()
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"IPTV 上游返回 HTTP {code}")

        ctype = (upstream_resp.headers.get("content-type") or "").lower()
        is_m3u8 = (
            "mpegurl" in ctype
            or ".m3u8" in (urlparse(target_url).path or "").lower()
        ) and not range_header

        if is_m3u8:
            try:
                raw_bytes = await upstream_resp.aread()
            finally:
                await stream_ctx.__aexit__(None, None, None)
                if service.owns_client:
                    await client.aclose()
            base_m3u8_url = str(upstream_resp.url or target_url)
            decoded_m3u8 = raw_bytes.decode("utf-8", errors="replace")
            service.register_iptv_allowed_targets(
                source_id,
                extract_m3u8_target_urls(decoded_m3u8, base_url=base_m3u8_url),
            )
            rewritten = rewrite_m3u8_playlist(
                decoded_m3u8,
                base_url=base_m3u8_url,
                source_id=source_id,
            )
            return Response(
                content=rewritten.encode("utf-8"),
                media_type="application/vnd.apple.mpegurl; charset=utf-8",
                headers={"Cache-Control": "no-store"},
            )

        forward_headers: dict[str, str] = {}
        for key in ("content-length", "content-range", "accept-ranges"):
            val = upstream_resp.headers.get(key)
            if val:
                forward_headers[key.title()] = val
        forward_headers.setdefault("Accept-Ranges", "bytes")
        media_type = upstream_resp.headers.get("content-type") or "video/mp4"

        async def _cleanup() -> None:
            await stream_ctx.__aexit__(None, None, None)
            if service.owns_client:
                await client.aclose()

        async def _iter_chunks() -> AsyncIterator[bytes]:
            async for chunk in upstream_resp.aiter_bytes(chunk_size=128 * 1024):
                yield chunk

        return StreamingResponse(
            _iter_chunks(),
            status_code=upstream_resp.status_code,
            media_type=media_type,
            headers=forward_headers,
            background=BackgroundTask(_cleanup),
        )

    @router.get("/proxy/iptv-remux/{source_id}")
    async def proxy_iptv_remux(
        source_id: str,
        url: str = Query(..., min_length=1),
        actor: str = Depends(require_auth),
    ) -> StreamingResponse:
        _ = actor
        source = service.store.get_source(source_id)
        if not source or source.get("kind") != "iptv":
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="IPTV 来源不存在")
        try:
            target_url = _resolve_iptv_upstream_url(source, url)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        return await _spawn_ffmpeg_mp4_stream(target_url, 0.0)

    @router.get("/stremio/meta/{source_id}/{media_type}/{item_id:path}")
    async def get_stremio_item_meta(
        source_id: str,
        media_type: str,
        item_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        source = service.store.get_source(source_id)
        if not source or source.get("kind") != "stremio":
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到对应的 Stremio 插件来源")
        client = service._create_client(timeout=12.0)
        try:
            meta = await stremio_fetch_meta(source, media_type, item_id, client)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"获取 Stremio 详情失败: {exc}") from exc
        finally:
            if service.owns_client:
                await client.aclose()

        progress_map = service.store.get_actor_progress(actor)
        for ep in meta.get("episodes") or []:
            p = progress_map.get(ep["id"])
            if p:
                ep["resume_seconds"] = p["position"]
                if p.get("duration", 0) > 0:
                    ep["duration_seconds"] = p["duration"]
        return {"meta": meta, "episodes": meta.get("episodes") or []}

    @router.get("/stremio/streams/{source_id}/{media_type}/{item_id:path}")
    async def get_stremio_item_streams(
        source_id: str,
        media_type: str,
        item_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        source = service.store.get_source(source_id)
        if not source or source.get("kind") != "stremio":
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到对应的 Stremio 插件来源")
        client = service._create_client(timeout=12.0)
        try:
            streams = await stremio_fetch_streams(source, media_type, item_id, client)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"获取 Stremio 播放流失败: {exc}") from exc
        finally:
            if service.owns_client:
                await client.aclose()
        return {"streams": streams}

    @router.get("/demo-iptv.m3u")
    async def get_demo_iptv_playlist(request: Request) -> Response:
        content = render_demo_iptv_m3u(str(request.base_url).rstrip("/"))
        return Response(content=content.encode("utf-8"), media_type="audio/x-mpegurl; charset=utf-8")

    @router.get("/demo-stremio/manifest.json")
    async def get_demo_stremio_manifest() -> dict[str, Any]:
        return build_demo_stremio_manifest()

    @router.get("/demo-stremio/catalog/{media_type}/{catalog_id}.json")
    async def get_demo_stremio_catalog(
        media_type: str,
        catalog_id: str,
        request: Request,
    ) -> dict[str, Any]:
        return build_demo_stremio_catalog(media_type, catalog_id, str(request.base_url).rstrip("/"))

    @router.get("/demo-stremio/meta/{media_type}/{item_id}.json")
    async def get_demo_stremio_meta(
        media_type: str,
        item_id: str,
        request: Request,
    ) -> dict[str, Any]:
        return build_demo_stremio_meta(media_type, item_id, str(request.base_url).rstrip("/"))

    @router.get("/demo-stremio/stream/{media_type}/{item_id}.json")
    async def get_demo_stremio_streams(
        media_type: str,
        item_id: str,
        request: Request,
    ) -> dict[str, Any]:
        return build_demo_stremio_streams(media_type, item_id, str(request.base_url).rstrip("/"))

    @router.post("/progress")
    async def save_progress(
        body: CinemaProgressPayload,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        saved = service.store.save_actor_progress(
            actor,
            body.media_id,
            body.position,
            body.duration,
            body.completed,
        )
        if body.source_id and body.remote_item_id:
            await service.sync_remote_progress(
                source_id=body.source_id,
                remote_item_id=body.remote_item_id,
                position=body.position,
                completed=saved["completed"],
            )
        return {"ok": True, "progress": saved}

    @router.post("/item-state")
    async def update_item_state(
        body: CinemaItemStatePayload,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        is_favorite = body.item_id in service.store.get_actor_favorites(actor)
        if body.favorite is not None:
            is_favorite = service.store.set_actor_favorite(actor, body.item_id, body.favorite)
        completed = bool((service.store.get_actor_progress(actor).get(body.item_id) or {}).get("completed"))
        if body.watched is not None:
            saved = service.store.set_actor_watched(actor, body.item_id, body.watched)
            completed = bool(saved.get("completed"))
        return {
            "ok": True,
            "item_id": body.item_id,
            "is_favorite": is_favorite,
            "completed": completed,
        }

    return router
