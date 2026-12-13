"""Media delivery, artwork proxy, subtitle conversion, and ffmpeg streaming routes for Cinema."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from pathlib import Path, PurePosixPath
import shutil
import subprocess
from typing import Any, Callable
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import FileResponse, Response, StreamingResponse
import httpx
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool

from ..data_access import DataAccessScope
from .parser import (
    IMAGE_EXTENSIONS,
    SUBTITLE_EXTENSIONS,
    convert_subtitle_to_webvtt,
    parse_ass_styled_events,
)
from .plugins import (
    get_open_stream_url,
    render_channel_artwork_svg,
    render_custom_plugin_artwork_svg,
    render_open_cinema_artwork_svg,
)
from .schemas import _media_type_for_image
from .service import CinemaLibraryService
from .sources import (
    _emby_headers,
    _join_webdav_url,
    _webdav_auth,
    emby_authenticate,
    emby_fetch_series_episodes,
    invalidate_emby_auth_cache,
    validate_remote_url,
)


_HW_ENCODER_PRIORITY = (
    "h264_nvenc",
    "h264_qsv",
    "h264_vaapi",
    "h264_videotoolbox",
)
_PIPELINE_CACHE: dict[str, Any] | None = None


def select_transcode_video_encoder(hw_encoders: list[str] | tuple[str, ...]) -> str:
    """Choose highest-priority hardware encoder when present, else software libx264."""
    available = {str(enc).strip() for enc in hw_encoders}
    for candidate in _HW_ENCODER_PRIORITY:
        if candidate in available:
            return candidate
    return "libx264"


def probe_cinema_media_pipeline(*, refresh: bool = False) -> dict[str, Any]:
    """Detect local MPV/FFmpeg tooling and available hardware H.264 encoders."""
    global _PIPELINE_CACHE
    if _PIPELINE_CACHE is not None and not refresh:
        return dict(_PIPELINE_CACHE)

    mpv_bin = shutil.which("mpv")
    ffmpeg_bin = shutil.which("ffmpeg")
    ffprobe_bin = shutil.which("ffprobe")
    hw_encoders: list[str] = []
    if ffmpeg_bin:
        try:
            proc = subprocess.run(
                [ffmpeg_bin, "-hide_banner", "-encoders"],
                capture_output=True,
                text=True,
                timeout=3,
                check=False,
            )
            out = (proc.stdout or "") + "\n" + (proc.stderr or "")
            for enc in _HW_ENCODER_PRIORITY:
                if enc in out:
                    hw_encoders.append(enc)
        except Exception:  # noqa: BLE001
            hw_encoders = []

    active_encoder = select_transcode_video_encoder(hw_encoders)
    recommended_mode = (
        "mpv_hardware"
        if mpv_bin
        else "ffmpeg_hw_transcode"
        if hw_encoders
        else "ffmpeg_sw_transcode"
        if ffmpeg_bin
        else "browser_native"
    )
    payload: dict[str, Any] = {
        "mpv_available": bool(mpv_bin),
        "ffmpeg_available": bool(ffmpeg_bin),
        "ffprobe_available": bool(ffprobe_bin),
        "hw_encoders": hw_encoders,
        "recommended_mode": recommended_mode,
        "active_encoder": active_encoder,
        "webcodecs_supported_hint": True,
    }
    _PIPELINE_CACHE = dict(payload)
    return payload


async def spawn_ffmpeg_mp4_stream(
    *,
    service: CinemaLibraryService,
    ffmpeg_semaphore: asyncio.Semaphore,
    input_target: str,
    start: float = 0.0,
    stdin_source: tuple[str, tuple[str, str] | None] | None = None,
) -> StreamingResponse:
    """Spawn an ffmpeg fragmented-MP4 remux/transcode stream bounded by ``ffmpeg_semaphore``."""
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


def register_media_routes(
    router: APIRouter,
    *,
    service: CinemaLibraryService,
    require_auth: Any,
    access_scope: Any,
    require_local_path: Callable[[DataAccessScope, str], Path],
    ffmpeg_semaphore: asyncio.Semaphore,
) -> None:
    """Register Cinema artwork, subtitle, stream proxy, transcode, and open-cinema routes."""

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
        target = require_local_path(scope, path)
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
            target = require_local_path(scope, path)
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

    @router.get("/local-transcode")
    async def transcode_local_video(
        path: str = Query(..., min_length=1),
        start: float = Query(0.0, ge=0.0),
        scope: DataAccessScope = Depends(access_scope),
    ) -> StreamingResponse:
        target = require_local_path(scope, path)
        return await spawn_ffmpeg_mp4_stream(
            service=service,
            ffmpeg_semaphore=ffmpeg_semaphore,
            input_target=str(target),
            start=start,
        )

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
            return await spawn_ffmpeg_mp4_stream(
                service=service,
                ffmpeg_semaphore=ffmpeg_semaphore,
                input_target=upstream_url,
                start=start,
                stdin_source=(upstream_url, auth),
            )
        return await spawn_ffmpeg_mp4_stream(
            service=service,
            ffmpeg_semaphore=ffmpeg_semaphore,
            input_target=upstream_url,
            start=start,
        )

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

    @router.get("/pipeline/capabilities")
    async def get_media_pipeline_capabilities(
        refresh: bool = Query(False),
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        return await run_in_threadpool(probe_cinema_media_pipeline, refresh=refresh)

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

    @router.get("/pipeline/capabilities")
    async def get_media_pipeline_capabilities(
        refresh: bool = Query(False),
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        _ = actor
        return await run_in_threadpool(probe_cinema_media_pipeline, refresh=refresh)
