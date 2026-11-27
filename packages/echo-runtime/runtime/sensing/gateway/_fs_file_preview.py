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

_OFFICE_PREVIEW_CSP = (
    "default-src 'none'; style-src 'unsafe-inline'; "
    "img-src data:; object-src 'none'; base-uri 'none'; "
    "form-action 'none'"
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
        _assert_local_request_scope(ctx, request, thread_id=thread_id, workspace_path=None)
        file_path = await asyncio.to_thread(
            resolve_conversation_file,
            ctx,
            Path(path),
            thread_id=thread_id,
            reference=reference,
        )
        if file_path.stat().st_size > 24 * 1024 * 1024:
            raise HTTPException(413, "file exceeds the 24 MB preview limit")
        base_headers = {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "X-Echo-File-Path": quote(str(file_path), safe=""),
        }
        suffix = file_path.suffix.lower()
        if office_fidelity_preview and suffix != ".pdf":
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
        if office_preview:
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
        # Active documents are downloaded, never executed in the app origin.
        media_types = {
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".webp": "image/webp",
            ".gif": "image/gif",
            ".pdf": "application/pdf",
        }
        media_type = media_types.get(suffix, "application/octet-stream")
        return FileResponse(
            file_path,
            media_type=media_type,
            filename=file_path.name,
            content_disposition_type="inline"
            if media_type != "application/octet-stream"
            else "attachment",
            headers=base_headers,
        )
