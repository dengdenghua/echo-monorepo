"""Plugin marketplace, Quick Connect, watchlist, IPTV, and Stremio routes for Cinema."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Any
from urllib.parse import urlparse

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import Response, StreamingResponse
from starlette.background import BackgroundTask

from .open_protocols import (
    build_demo_stremio_catalog,
    build_demo_stremio_manifest,
    build_demo_stremio_meta,
    build_demo_stremio_streams,
    extract_m3u8_target_urls,
    render_demo_iptv_m3u,
    rewrite_m3u8_playlist,
    stremio_fetch_meta,
    stremio_fetch_streams,
)
from .plugins import (
    decode_cinema_plugin_package,
    encode_cinema_plugin_share_code,
    get_open_stream_url,
    get_plugin_definition,
)
from .router_media import spawn_ffmpeg_mp4_stream
from .schemas import (
    CinemaCustomPluginPayload,
    CinemaPluginImportPayload,
    CinemaPluginTogglePayload,
    CinemaQuickConnectInitiatePayload,
    CinemaQuickConnectPollPayload,
    CinemaWatchlistPayload,
    resolve_input_url,
)
from .service import CinemaLibraryService
from .sources import (
    jellyfin_quick_connect_initiate,
    jellyfin_quick_connect_poll,
    validate_remote_url,
)


def register_plugin_and_open_routes(
    router: APIRouter,
    *,
    service: CinemaLibraryService,
    require_auth: Any,
    require_operator: Any,
    run_source_test: Callable[[dict[str, Any]], Awaitable[dict[str, Any]]],
    ffmpeg_semaphore: asyncio.Semaphore,
) -> None:
    """Register Cinema discovery, plugin marketplace, Quick Connect, watchlist, IPTV, and Stremio routes."""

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
                payload["preset_url"] = resolve_input_url(str(payload["preset_url"]), request)
            saved = service.store.upsert_custom_plugin(
                payload,
                author_fallback=actor.split(":")[-1] or "社区创作者",
                default_origin="custom",
            )
            if (
                body.auto_connect
                and saved["source_kind"] in {"iptv", "stremio", "webdav", "emby", "jellyfin"}
                and saved.get("preset_url")
            ):
                target_url = resolve_input_url(str(saved["preset_url"]), request)
                service.store.upsert_source(
                    {
                        "plugin_id": saved["id"],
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
        raw_pkg: str | dict[str, Any] = (
            body.manifest if body.manifest is not None else (body.code or "")
        )
        try:
            decoded = decode_cinema_plugin_package(raw_pkg)
            if decoded.get("preset_url"):
                decoded["preset_url"] = resolve_input_url(str(decoded["preset_url"]), request)
            saved = service.store.upsert_custom_plugin(
                decoded,
                author_fallback=actor.split(":")[-1] or "社区导入",
                default_origin="community",
            )
            if (
                body.auto_connect
                and saved["source_kind"] in {"iptv", "stremio", "webdav", "emby", "jellyfin"}
                and saved.get("preset_url")
            ):
                target_url = resolve_input_url(str(saved["preset_url"]), request)
                service.store.upsert_source(
                    {
                        "plugin_id": saved["id"],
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
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="未找到对应的影院插件"
            )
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
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="未找到对应的影院来源插件"
            )

        kind = definition.get("source_kind")
        if kind == "channel" or plugin_id in {"open_cinema", "tvmaze_scraper"}:
            service.store.set_plugin_enabled(plugin_id, body.enabled)
            return {
                "ok": True,
                "plugins": service.list_plugins_with_status(actor_id=actor),
                "channels": service.list_enabled_channels(),
            }

        if kind in {"emby", "jellyfin", "webdav", "iptv", "stremio"}:
            if not body.enabled or not body.model_fields_set.difference({"enabled"}):
                found = service.store.set_plugin_sources_enabled(definition, body.enabled)
                if found or not body.enabled:
                    return {"ok": True, "plugins": service.list_plugins_with_status(actor_id=actor)}
            target_url = resolve_input_url(body.url or definition.get("preset_url") or "", request)
            if not target_url:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST, detail="请选择或填写服务器地址"
                )
            payload: dict[str, Any] = {
                "plugin_id": plugin_id,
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
                    test_info = await run_source_test(payload)
                    if test_info.get("user_id"):
                        payload["user_id"] = test_info["user_id"]
                saved = service.store.upsert_source(payload)
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
                ) from exc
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
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY, detail=f"IPTV 上游流连接失败: {exc}"
            ) from exc

        if upstream_resp.status_code >= 400:
            code = upstream_resp.status_code
            await stream_ctx.__aexit__(None, None, None)
            if service.owns_client:
                await client.aclose()
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY, detail=f"IPTV 上游返回 HTTP {code}"
            )

        ctype = (upstream_resp.headers.get("content-type") or "").lower()
        is_m3u8 = (
            "mpegurl" in ctype or ".m3u8" in (urlparse(target_url).path or "").lower()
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
        return await spawn_ffmpeg_mp4_stream(
            service=service,
            ffmpeg_semaphore=ffmpeg_semaphore,
            input_target=target_url,
            start=0.0,
        )

    @router.get("/stremio/meta/{source_id}/{media_type}/{item_id:path}")
    async def get_stremio_item_meta(
        source_id: str,
        media_type: str,
        item_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        source = service.store.get_source(source_id)
        if not source or source.get("kind") != "stremio":
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="未找到对应的 Stremio 插件来源"
            )
        client = service._create_client(timeout=12.0)
        try:
            meta = await stremio_fetch_meta(source, media_type, item_id, client)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY, detail=f"获取 Stremio 详情失败: {exc}"
            ) from exc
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
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="未找到对应的 Stremio 插件来源"
            )
        client = service._create_client(timeout=12.0)
        try:
            streams = await stremio_fetch_streams(source, media_type, item_id, client)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY, detail=f"获取 Stremio 播放流失败: {exc}"
            ) from exc
        finally:
            if service.owns_client:
                await client.aclose()
        return {"streams": streams}

    @router.get("/demo-iptv.m3u")
    async def get_demo_iptv_playlist(request: Request) -> Response:
        content = render_demo_iptv_m3u(str(request.base_url).rstrip("/"))
        return Response(
            content=content.encode("utf-8"), media_type="audio/x-mpegurl; charset=utf-8"
        )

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
