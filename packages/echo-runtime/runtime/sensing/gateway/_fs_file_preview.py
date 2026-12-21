"""Passive, scoped file previews for conversation references."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any
from urllib.parse import quote

from fastapi import HTTPException, Request
from starlette.responses import FileResponse, HTMLResponse, Response

from runtime.execution.misc.office_fidelity_preview import render_office_fidelity_preview
from runtime.execution.misc.office_pdf_preview import render_office_pdf
from runtime.execution.misc.office_preview import render_office_preview

from ._fs_reference_resolution import resolve_conversation_file
from ._fs_router_helpers import _assert_local_request_scope, _FsContext
from ._untrusted_content import untrusted_file_response

_OFFICE_PREVIEW_CSP = (
    "default-src 'none'; style-src 'unsafe-inline'; "
    "img-src data:; object-src 'none'; base-uri 'none'; "
    "form-action 'none'"
)

_DEFAULT_PREVIEW_MAX_BYTES = 24 * 1024 * 1024
_MEDIA_PREVIEW_MAX_BYTES = 128 * 1024 * 1024

_INLINE_MEDIA_TYPES: dict[str, str] = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".jfif": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
    ".ico": "image/x-icon",
    ".avif": "image/avif",
    ".svg": "image/svg+xml",
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".ogv": "video/ogg",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".oga": "audio/ogg",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".flac": "audio/flac",
    ".opus": "audio/opus",
    ".weba": "audio/webm",
    ".pdf": "application/pdf",
}

_STREAMED_MEDIA_SUFFIXES = frozenset(
    {
        ".mp4",
        ".m4v",
        ".webm",
        ".mov",
        ".ogv",
        ".mp3",
        ".wav",
        ".ogg",
        ".oga",
        ".m4a",
        ".aac",
        ".flac",
        ".opus",
        ".weba",
    }
)


async def _serve_fs_file_preview(
    ctx: _FsContext,
    request: Request,
    *,
    path: str,
    thread_id: str | None = None,
    reference: str | None = None,
    office_preview: bool = False,
    office_fidelity_preview: bool = False,
    download: bool = False,
) -> Response:
    _assert_local_request_scope(ctx, request, thread_id=thread_id, workspace_path=None)
    file_path = await asyncio.to_thread(
        resolve_conversation_file,
        ctx,
        Path(path),
        thread_id=thread_id,
        reference=reference,
    )
    suffix = file_path.suffix.lower()
    size_limit = (
        _MEDIA_PREVIEW_MAX_BYTES
        if (download or suffix in _STREAMED_MEDIA_SUFFIXES)
        else _DEFAULT_PREVIEW_MAX_BYTES
    )
    if file_path.stat().st_size > size_limit:
        limit_mb = size_limit // (1024 * 1024)
        raise HTTPException(413, f"file exceeds the {limit_mb} MB preview limit")
    base_headers = {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Echo-File-Path": quote(str(file_path), safe=""),
    }
    if not download and office_fidelity_preview and suffix != ".pdf":
        fidelity_html = await asyncio.to_thread(render_office_fidelity_preview, file_path)
        if fidelity_html is not None:
            return HTMLResponse(
                fidelity_html,
                headers={
                    **base_headers,
                    "Content-Security-Policy": _OFFICE_PREVIEW_CSP,
                    "X-Echo-Office-Preview": "fidelity",
                },
            )
    if not download and office_preview:
        preview_html = await asyncio.to_thread(
            render_office_preview,
            file_path,
            script_nonce=None,
        )
        if preview_html is not None:
            return HTMLResponse(
                preview_html,
                headers={
                    **base_headers,
                    "Content-Security-Policy": _OFFICE_PREVIEW_CSP,
                    "X-Echo-Office-Preview": "structured",
                },
            )
        converted_pdf = await asyncio.to_thread(render_office_pdf, file_path)
        if converted_pdf is not None and converted_pdf.is_file():
            return FileResponse(
                converted_pdf,
                media_type="application/pdf",
                filename=f"{file_path.stem}.pdf",
                content_disposition_type="inline",
                headers={
                    **base_headers,
                    "X-Echo-Office-Preview": "pdf",
                },
            )
    # Active documents (SVG/HTML/XML) stay sandboxed without scripts; media files
    # stream via FileResponse (supporting HTTP Range requests natively).
    media_type = _INLINE_MEDIA_TYPES.get(suffix)
    if media_type is None:
        media_type = "application/zip" if suffix in {".zip", ".whl"} else "application/octet-stream"
    force_download = download or media_type == "application/octet-stream"
    if suffix == ".pdf" and not force_download:
        return FileResponse(
            file_path,
            media_type="application/pdf",
            filename=file_path.name,
            content_disposition_type="inline",
            headers=base_headers,
        )
    return untrusted_file_response(
        file_path,
        media_type=media_type,
        filename=file_path.name if force_download else None,
        download=force_download,
        allow_scripts=False,
        headers=base_headers,
    )


def register_file_preview_endpoint(router: Any, ctx: _FsContext) -> None:
    @router.get("/api/fs/preview")
    async def api_fs_preview(
        request: Request,
        path: str,
        thread_id: str | None = None,
        reference: str | None = None,
        office_preview: bool = False,
        office_fidelity_preview: bool = False,
        rev: int | str | None = None,
    ) -> Response:
        del rev
        return await _serve_fs_file_preview(
            ctx,
            request,
            path=path,
            thread_id=thread_id,
            reference=reference,
            office_preview=office_preview,
            office_fidelity_preview=office_fidelity_preview,
            download=False,
        )

    @router.get("/api/fs/content")
    async def api_fs_content(
        request: Request,
        path: str,
        thread_id: str | None = None,
        reference: str | None = None,
        download: bool = False,
    ) -> Response:
        return await _serve_fs_file_preview(
            ctx,
            request,
            path=path,
            thread_id=thread_id,
            reference=reference,
            download=download,
        )
