"""FastAPI endpoints for ECHO TV Cinema catalog, media sources, TMDB scraping, subtitles, and streaming."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
import httpx
from starlette.concurrency import run_in_threadpool

from ..data_access import DataAccessDenied, DataAccessPolicy, DataAccessScope, DataAccessUnavailable
from ..security import ApplianceAuthenticator
from .open_protocols import iptv_test_connection, stremio_test_connection
from .router_media import register_media_routes
from .router_plugins_open import register_plugin_and_open_routes
from .schemas import (
    CinemaCustomPluginPayload,
    CinemaItemStatePayload,
    CinemaPluginImportPayload,
    CinemaPluginTogglePayload,
    CinemaProgressPayload,
    CinemaQuickConnectInitiatePayload,
    CinemaQuickConnectPollPayload,
    CinemaScrapeApplyPayload,
    CinemaScrapeTriggerPayload,
    CinemaScraperPayload,
    CinemaSourcePayload,
    CinemaTmdbTestPayload,
    CinemaWatchlistPayload,
    _media_type_for_image,
    resolve_input_url,
)
from .service import CinemaLibraryService
from .sources import (
    emby_authenticate,
    test_tmdb_api_key,
    validate_remote_url,
    webdav_test_connection,
)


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
        offset: int = Query(0, ge=0),
        limit: int | None = Query(None, ge=1, le=2000),
    ) -> dict[str, Any]:
        return await service.build_catalog(
            actor_id=actor,
            can_read=scope.can_read,
            refresh_remote=refresh,
            offset=offset,
            limit=limit,
        )

    @router.get("/sources")
    async def list_sources(actor: str = Depends(require_auth)) -> dict[str, Any]:
        _ = actor
        return {"sources": service.store.list_sources(redacted=True)}

    @router.post("/sources/test")
    async def test_source(
        body: CinemaSourcePayload,
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        _ = actor
        try:
            payload = body.model_dump()
            payload["url"] = resolve_input_url(str(payload.get("url") or ""), request)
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
            payload["url"] = resolve_input_url(str(payload.get("url") or ""), request)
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
        service.remote_sync_store.delete_source(source_id)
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

    register_media_routes(
        router,
        service=service,
        require_auth=require_auth,
        access_scope=access_scope,
        require_local_path=_require_local_path,
        ffmpeg_semaphore=ffmpeg_semaphore,
    )
    register_plugin_and_open_routes(
        router,
        service=service,
        require_auth=require_auth,
        require_operator=require_operator,
        run_source_test=_run_source_test,
        ffmpeg_semaphore=ffmpeg_semaphore,
    )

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


__all__ = [
    "CinemaCustomPluginPayload",
    "CinemaItemStatePayload",
    "CinemaPluginImportPayload",
    "CinemaPluginTogglePayload",
    "CinemaProgressPayload",
    "CinemaQuickConnectInitiatePayload",
    "CinemaQuickConnectPollPayload",
    "CinemaScrapeApplyPayload",
    "CinemaScrapeTriggerPayload",
    "CinemaScraperPayload",
    "CinemaSourcePayload",
    "CinemaTmdbTestPayload",
    "CinemaWatchlistPayload",
    "_media_type_for_image",
    "create_cinema_router",
]
