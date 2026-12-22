"""Response hardening for user/agent-generated files served inline.

Thread uploads, workspace outputs, deployments and design assets are written
by users or (potentially prompt-injected) agents, yet they are served from
the same origin as the API.  Rendered inline, an ``.html``/``.svg``/``.xml``
file would run script with the app's origin — reading
``sessionStorage.echo_auth_token`` or calling admin APIs with the session
cookie.

Every inline response for such content therefore carries a
``Content-Security-Policy: sandbox`` header.  The browser renders the
document in an *opaque* origin, so even when scripts are allowed (agent-built
web apps, interactive HTML reports) they cannot touch the app's storage,
cookies or same-origin APIs.  ``allow-same-origin`` is never granted.

``application/pdf`` is the one exemption: browsers refuse to run their PDF
viewer inside a sandboxed document, and the viewer never executes with the
serving origin anyway.  Downloads (``Content-Disposition: attachment``) never
become documents, so they only get ``nosniff``.
"""

from __future__ import annotations

import mimetypes
import re
from os import PathLike
from typing import Any

# Same-origin framing stays allowed (the workspace previews iframe these
# URLs); cross-origin clickjacking stays blocked, matching the app-wide
# ``frame-ancestors 'self'`` default this header replaces.
_FRAME_ANCESTORS = "frame-ancestors 'self'"

#: Opaque origin, no script: plain file / artifact views (SVG, XML, unknown).
SANDBOX_CSP = f"sandbox; {_FRAME_ANCESTORS}"

#: Opaque origin with script: interactive HTML documents that the product
#: legitimately runs (HTML artifact previews, deployed agent-built sites).
#: Never combined with ``allow-same-origin``.
SANDBOX_SCRIPTS_CSP = (
    f"sandbox allow-scripts allow-forms allow-popups allow-modals; {_FRAME_ANCESTORS}"
)

# The only types that may run script under ``SANDBOX_SCRIPTS_CSP``.  SVG,
# XML/XSLT and every other active type stay script-free.
_HTML_MEDIA_TYPES = frozenset({"text/html", "application/xhtml+xml"})

# Types that break inside a sandboxed document and never execute with the
# serving origin.  Everything else — active types (HTML, XHTML, SVG, XML,
# XSLT) as well as unknown types browsers might sniff — gets the sandbox;
# for passive media (images, audio, video, text) it is a harmless no-op.
_SANDBOX_EXEMPT_MEDIA_TYPES = frozenset({"application/pdf"})


_EXTRA_MEDIA_TYPES: dict[str, str] = {
    # Images
    ".webp": "image/webp",
    ".avif": "image/avif",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".bmp": "image/bmp",
    ".jfif": "image/jpeg",
    # Video
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".ogv": "video/ogg",
    # Audio
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".oga": "audio/ogg",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".flac": "audio/flac",
    ".opus": "audio/opus",
    ".weba": "audio/webm",
    # Archives
    ".zip": "application/zip",
    ".whl": "application/zip",
    ".jar": "application/java-archive",
    # Text / Code / Shaders
    ".jsonl": "application/x-ndjson",
    ".ndjson": "application/x-ndjson",
    ".frag": "text/plain",
    ".vert": "text/plain",
    ".glsl": "text/plain",
    ".wgsl": "text/plain",
    ".hlsl": "text/plain",
    ".yaml": "text/yaml",
    ".yml": "text/yaml",
    ".toml": "application/toml",
    ".ts": "text/typescript",
    ".tsx": "text/typescript",
    ".mjs": "text/javascript",
    ".cjs": "text/javascript",
}

_PREFERRED_EXTRA_SUFFIXES = frozenset(
    {
        ".webp",
        ".avif",
        ".svg",
        ".m4a",
        ".flac",
        ".opus",
        ".webm",
        ".jsonl",
        ".ndjson",
        ".zip",
    }
)


def _essence(media_type: str | None) -> str:
    return str(media_type or "").split(";", 1)[0].strip().lower()


def is_html_media_type(media_type: str | None) -> bool:
    return _essence(media_type) in _HTML_MEDIA_TYPES


def guess_media_type(path: str | PathLike[str]) -> str:
    """Mirror Starlette's ``FileResponse`` guess so headers match the body."""
    from pathlib import Path

    suffix = Path(str(path)).suffix.lower()
    if suffix in _PREFERRED_EXTRA_SUFFIXES:
        return _EXTRA_MEDIA_TYPES[suffix]
    guessed = mimetypes.guess_type(str(path))[0]
    if guessed:
        return guessed
    return _EXTRA_MEDIA_TYPES.get(suffix) or "text/plain"


def untrusted_content_headers(
    media_type: str | None,
    *,
    allow_scripts: bool = False,
    download: bool = False,
) -> dict[str, str]:
    """Headers for serving untrusted file bytes from the app origin.

    ``allow_scripts`` only relaxes the sandbox for HTML/XHTML documents; SVG,
    XML and unknown types stay script-free regardless.
    """
    headers = {"X-Content-Type-Options": "nosniff"}
    if download or _essence(media_type) in _SANDBOX_EXEMPT_MEDIA_TYPES:
        return headers
    scripted = allow_scripts and is_html_media_type(media_type)
    headers["Content-Security-Policy"] = SANDBOX_SCRIPTS_CSP if scripted else SANDBOX_CSP
    return headers


def untrusted_file_response(
    path: str | PathLike[str],
    *,
    filename: str | None = None,
    download: bool = False,
    media_type: str | None = None,
    allow_scripts: bool = False,
    headers: dict[str, str] | None = None,
    storage_shim: bool = False,
    **kwargs: Any,
) -> Any:
    """``FileResponse`` for user/agent-generated content with sandbox headers.

    ``storage_shim`` (documents only) prepends :data:`SANDBOX_STORAGE_SHIM` to
    scripted HTML so pages that read ``localStorage`` keep working inside the
    opaque origin instead of dying on the first ``SecurityError``.
    """
    from fastapi.responses import FileResponse

    resolved_type = media_type or guess_media_type(filename or path)
    merged = dict(headers or {})
    merged.update(
        untrusted_content_headers(
            resolved_type,
            allow_scripts=allow_scripts,
            download=download,
        )
    )
    if storage_shim and allow_scripts and not download and is_html_media_type(resolved_type):
        shimmed = _read_with_storage_shim(path)
        if shimmed is not None:
            from fastapi.responses import Response

            merged.setdefault("Cache-Control", "no-store")
            return Response(shimmed, media_type=resolved_type, headers=merged)
    return FileResponse(
        path,
        media_type=resolved_type,
        filename=filename,
        headers=merged,
        **kwargs,
    )


#: Opaque-origin documents throw ``SecurityError`` on Web Storage access.
#: Agent-built pages commonly persist a theme or tab in ``localStorage`` at
#: start-up; without this in-memory stand-in the whole script aborts and the
#: page renders with empty charts and dead buttons. Nothing is persisted and
#: no origin privilege is granted.
SANDBOX_STORAGE_SHIM = (
    "<script>(function(){function m(){var d=new Map();return{get length(){return d.size},"
    "key:function(i){return Array.from(d.keys())[i]||null},"
    "getItem:function(k){k=String(k);return d.has(k)?d.get(k):null},"
    "setItem:function(k,v){d.set(String(k),String(v))},"
    "removeItem:function(k){d.delete(String(k))},clear:function(){d.clear()}}}"
    '["localStorage","sessionStorage"].forEach(function(n){try{window[n].getItem("_")}'
    "catch(e){try{Object.defineProperty(window,n,{configurable:true,value:m()})}catch(_){}}})})();"
    "</script>"
)

_SHIM_MAX_BYTES = 8 * 1024 * 1024
_HEAD_OPEN = re.compile(rb"<head(?:\s[^>]*)?>", re.IGNORECASE)
_HTML_OPEN = re.compile(rb"<html(?:\s[^>]*)?>", re.IGNORECASE)
_DOCTYPE = re.compile(rb"^\s*<!doctype[^>]*>", re.IGNORECASE)


def inject_storage_shim(document: bytes) -> bytes:
    """Insert :data:`SANDBOX_STORAGE_SHIM` before any page script runs."""
    shim = SANDBOX_STORAGE_SHIM.encode()
    for pattern in (_HEAD_OPEN, _HTML_OPEN, _DOCTYPE):
        match = pattern.search(document)
        if match:
            return document[: match.end()] + shim + document[match.end() :]
    return shim + document


def _read_with_storage_shim(path: str | PathLike[str]) -> bytes | None:
    from pathlib import Path

    try:
        target = Path(path)
        if target.stat().st_size > _SHIM_MAX_BYTES:
            return None
        return inject_storage_shim(target.read_bytes())
    except OSError:
        return None


__all__ = [
    "SANDBOX_CSP",
    "SANDBOX_SCRIPTS_CSP",
    "SANDBOX_STORAGE_SHIM",
    "guess_media_type",
    "inject_storage_shim",
    "is_html_media_type",
    "untrusted_content_headers",
    "untrusted_file_response",
]
