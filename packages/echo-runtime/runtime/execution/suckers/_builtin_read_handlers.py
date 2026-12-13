"""Canonical read-only file and text handlers, independent of skill registration."""

from __future__ import annotations

import base64
import hashlib
from pathlib import Path
from typing import Any

MAX_READ_BYTES = 100 * 1024  # 100KB hard cap
MAX_READ_LINES_WITHOUT_RANGE = 2000

# Multimodal dispatch · 2026-05-30 · screenshots / PDFs / notebooks no longer
# fall through the text path and explode on UnicodeDecodeError.
_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
_DOCUMENT_EXTS = {".pptx", ".docx", ".xlsx", ".csv", ".tsv"}
_IMAGE_MEDIA_TYPES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}
_PDF_DEFAULT_MAX_PAGES_WITHOUT_RANGE = 10
# 25 MB cap on image / PDF bytes — these bypass MAX_READ_BYTES (which is the
# 100 KB text cap) but still need an upper bound to keep the wire reasonable.
_BINARY_READ_CAP = 25 * 1024 * 1024


def _parse_pages_spec(spec: str, total_pages: int) -> tuple[list[int] | None, str | None]:
    """Parse ``"1-5"`` / ``"3"`` / ``"1-3,7,10-12"`` to a sorted, deduped, 1-indexed list.

    Returns ``(pages, None)`` on success, ``(None, error_message)`` otherwise.
    Pages outside ``1..total_pages`` are an error so callers can't silently miss content.
    """
    if not isinstance(spec, str) or not spec.strip():
        return None, "pages spec must be a non-empty string"
    out: set[int] = set()
    for raw_part in spec.split(","):
        part = raw_part.strip()
        if not part:
            continue
        if "-" in part:
            lo_s, _, hi_s = part.partition("-")
            try:
                lo, hi = int(lo_s), int(hi_s)
            except ValueError:
                return None, f"invalid pages range: {part!r}"
            if lo < 1 or hi < lo:
                return None, f"invalid pages range: {part!r}"
            for n in range(lo, hi + 1):
                out.add(n)
        else:
            try:
                n = int(part)
            except ValueError:
                return None, f"invalid pages token: {part!r}"
            if n < 1:
                return None, f"invalid pages token: {part!r}"
            out.add(n)
    if not out:
        return None, "pages spec resolved to no pages"
    bad = [n for n in out if n > total_pages]
    if bad:
        return None, f"page out of range (total={total_pages}): {sorted(bad)}"
    return sorted(out), None


def _read_file_image(p: Path) -> dict[str, Any]:
    """Return a structured image record (base64 payload + media type)."""
    size = p.stat().st_size
    if size > _BINARY_READ_CAP:
        return {
            "error": f"image_too_large: {size} bytes (cap {_BINARY_READ_CAP})",
            "error_type": "too_large",
            "path": str(p.resolve()),
            "size_bytes": size,
        }
    media_type = _IMAGE_MEDIA_TYPES.get(p.suffix.lower(), "application/octet-stream")
    raw = p.read_bytes()
    return {
        "ok": True,
        "kind": "image",
        "path": str(p.resolve()),
        "media_type": media_type,
        "data_base64": base64.standard_b64encode(raw).decode("ascii"),
        "size_bytes": size,
    }


def _read_file_pdf(
    p: Path,
    *,
    pages: str | None = None,
    max_pages_without_range: int = _PDF_DEFAULT_MAX_PAGES_WITHOUT_RANGE,
) -> dict[str, Any]:
    """Extract PDF text via pdfplumber, falling back to pypdf.

    Returns a refusal when ``pages`` is omitted and the PDF has more than
    ``max_pages_without_range`` pages.
    """
    size = p.stat().st_size
    if size > _BINARY_READ_CAP:
        return {
            "error": f"pdf_too_large: {size} bytes (cap {_BINARY_READ_CAP})",
            "error_type": "too_large",
            "path": str(p.resolve()),
            "size_bytes": size,
        }

    backend: str
    page_texts: list[tuple[int, str]] = []
    total_pages = 0
    try:
        import pdfplumber  # type: ignore[import-not-found]

        backend = "pdfplumber"
    except ImportError:
        pdfplumber = None  # type: ignore[assignment]
    if pdfplumber is None:
        try:
            import pypdf  # type: ignore[import-not-found]

            backend = "pypdf"
        except ImportError:
            return {
                "error": "no PDF backend available — install pdfplumber or pypdf",
                "error_type": "dependency_missing",
                "path": str(p.resolve()),
                "hint": "pip install pdfplumber  (or)  pip install pypdf",
            }

    try:
        if backend == "pdfplumber":
            with pdfplumber.open(str(p)) as pdf:
                total_pages = len(pdf.pages)
                if pages is None:
                    if total_pages > max_pages_without_range:
                        return {
                            "error": "pdf_too_large_without_pages",
                            "error_type": "invalid_argument",
                            "path": str(p.resolve()),
                            "total_pages": total_pages,
                            "hint": (f"Pass pages='1-{max_pages_without_range}' to read a slice."),
                        }
                    wanted = list(range(1, total_pages + 1))
                else:
                    parsed, err = _parse_pages_spec(pages, total_pages)
                    if err:
                        return {
                            "error": err,
                            "error_type": "invalid_argument",
                            "path": str(p.resolve()),
                            "total_pages": total_pages,
                        }
                    wanted = parsed or []
                for n in wanted:
                    page = pdf.pages[n - 1]
                    page_texts.append((n, page.extract_text() or ""))
        else:  # pypdf
            import pypdf  # type: ignore[import-not-found]

            reader = pypdf.PdfReader(str(p))
            total_pages = len(reader.pages)
            if pages is None:
                if total_pages > max_pages_without_range:
                    return {
                        "error": "pdf_too_large_without_pages",
                        "error_type": "invalid_argument",
                        "path": str(p.resolve()),
                        "total_pages": total_pages,
                        "hint": (f"Pass pages='1-{max_pages_without_range}' to read a slice."),
                    }
                wanted = list(range(1, total_pages + 1))
            else:
                parsed, err = _parse_pages_spec(pages, total_pages)
                if err:
                    return {
                        "error": err,
                        "error_type": "invalid_argument",
                        "path": str(p.resolve()),
                        "total_pages": total_pages,
                    }
                wanted = parsed or []
            for n in wanted:
                page_obj = reader.pages[n - 1]
                page_texts.append((n, page_obj.extract_text() or ""))
    except (OSError, ValueError) as exc:
        return {
            "error": f"pdf_parse_failed: {exc}",
            "error_type": "parse_failed",
            "path": str(p.resolve()),
            "backend": backend,
        }

    joined = "\n\n".join(f"--- page {n} ---\n{txt}" for n, txt in page_texts)
    return {
        "ok": True,
        "kind": "pdf",
        "path": str(p.resolve()),
        "pages_extracted": [n for n, _ in page_texts],
        "total_pages": total_pages,
        "text": joined,
        "backend": backend,
    }


def _read_file_notebook(
    p: Path,
    *,
    sandbox_dir: str | None = None,
    allow_sensitive: bool = False,
) -> dict[str, Any]:
    """Delegate to ``notebook_skills._notebook_read`` so .ipynb stays in one place."""
    from .notebook_skills import _notebook_read

    return _notebook_read(
        path=str(p),
        sandbox_dir=sandbox_dir,
        allow_sensitive=allow_sensitive,
    )


def _read_file_document(p: Path, *, max_bytes: int) -> dict[str, Any]:
    """Extract bounded text from an Office or delimited document."""

    size = p.stat().st_size
    if size > _BINARY_READ_CAP:
        return {
            "error": f"document_too_large: {size} bytes (cap {_BINARY_READ_CAP})",
            "error_type": "too_large",
            "path": str(p.resolve()),
            "size_bytes": size,
        }
    from runtime.execution.misc.document_text_extractor import extract_document_path

    try:
        extracted = extract_document_path(p, max_chars=max_bytes)
    except OSError as exc:
        return {
            "error": f"document_read_failed: {exc}",
            "error_type": "read_failed",
            "path": str(p.resolve()),
        }
    if extracted is None:
        return {
            "error": f"document_parse_failed: unsupported or invalid {p.suffix.lower()} file",
            "error_type": "parse_failed",
            "path": str(p.resolve()),
        }
    return {
        "ok": True,
        "kind": "document",
        "format": extracted.format,
        "path": str(p.resolve()),
        "size_bytes": size,
        "truncated": extracted.truncated,
        "text": extracted.text,
    }


def _list_cwd(path: str = ".", cwd: str | None = None, **_kw: Any) -> dict[str, Any]:
    p = Path(path)
    if cwd and not p.is_absolute():
        p = Path(cwd) / p
    if not p.exists():
        return {"error": f"not found: {path}"}
    if not p.is_dir():
        return {"error": f"not a directory: {path}"}
    items = sorted(
        (
            {
                "name": e.name,
                "is_dir": e.is_dir(),
                "size": e.stat().st_size if e.is_file() else None,
            }
            for e in p.iterdir()
            if not e.name.startswith(".")
        ),
        key=lambda x: str(x["name"]),
    )
    return {"path": str(p.resolve()), "items": items, "count": len(items)}


def _read_file_text(
    p: Path,
    *,
    max_bytes: int = MAX_READ_BYTES,
    offset: int = 0,
    limit: int | None = None,
) -> dict[str, Any]:
    """Original UTF-8 text reader — preserved verbatim, just under a new name."""
    # Normalize numeric arguments: subagents sometimes serialize ints as strings
    # (e.g. limit="100"), which would otherwise crash the comparisons below
    # with "TypeError: '<' not supported between str and int".
    try:
        max_bytes = int(max_bytes)
    except (TypeError, ValueError):
        return {"error": "max_bytes must be an integer"}
    try:
        offset = int(offset)
    except (TypeError, ValueError):
        return {"error": "offset must be an integer"}
    if limit is not None:
        try:
            limit = int(limit)
        except (TypeError, ValueError):
            return {"error": "limit must be an integer"}
    if offset < 0:
        return {"error": "offset must be >= 0"}
    if limit is not None and limit < 0:
        return {"error": "limit must be >= 0"}
    requested_limit = limit
    if limit is not None:
        limit = min(limit, MAX_READ_LINES_WITHOUT_RANGE)
    size = p.stat().st_size

    if offset or limit is not None:
        collected: list[str] = []
        line_count = 0
        try:
            with p.open("r", encoding="utf-8") as f:
                for idx, line in enumerate(f):
                    line_count = idx + 1
                    if idx < offset:
                        continue
                    if limit is not None and len(collected) >= limit:
                        break
                    collected.append(line)
        except UnicodeDecodeError:
            return {"error": "non-utf8 content", "size": size}
        except OSError as exc:
            return {"error": f"read_failed: {exc}", "size": size}
        truncated = bool(limit is not None and line_count > offset + limit)
        result = {
            "path": str(p.resolve()),
            "size": size,
            "truncated": truncated,
            "content": "".join(collected),
            "offset": offset,
            "limit": limit,
            "lines_read": len(collected),
        }
        if requested_limit != limit:
            result["requested_limit"] = requested_limit
            result["limit_clamped"] = True
        return result

    try:
        with p.open("r", encoding="utf-8") as f:
            for line_idx, _line in enumerate(f, start=1):
                if line_idx > MAX_READ_LINES_WITHOUT_RANGE:
                    # Do not force a second model round merely to discover the
                    # pagination contract. Return a useful, bounded first page
                    # on both the ReAct and native tool paths.
                    first_page = _read_file_text(
                        p,
                        max_bytes=max_bytes,
                        offset=0,
                        limit=400,
                    )
                    first_page.update(
                        {
                            "auto_bounded": True,
                            "line_limit": MAX_READ_LINES_WITHOUT_RANGE,
                            "total_lines_at_least": line_idx,
                            "pagination_hint": ("continue with offset=400 and an explicit limit"),
                        }
                    )
                    return first_page
    except UnicodeDecodeError:
        return {"error": "non-utf8 content", "size": size}
    except OSError:  # noqa: BLE001 — best-effort line-count probe; the byte-read path below surfaces real I/O errors
        pass

    to_read = min(size, max_bytes)
    content = p.read_bytes()[:to_read]
    try:
        text = content.decode("utf-8")
    except UnicodeDecodeError:
        return {"error": "non-utf8 content", "size": size}
    return {
        "path": str(p.resolve()),
        "size": size,
        "truncated": size > max_bytes,
        "content": text,
    }


def _read_file(
    path: str,
    max_bytes: int = MAX_READ_BYTES,
    offset: int = 0,
    limit: int | None = None,
    *,
    pages: str | None = None,
    cwd: str | None = None,
    sandbox_dir: str | None = None,
    allow_sensitive: bool = False,
    **_kw: Any,
) -> dict[str, Any]:
    """Read a file, dispatching to the right handler by extension.

    Supported kinds:
    - text → ``_read_file_text`` (default; honours ``offset`` / ``limit`` / ``max_bytes``)
    - image (.png / .jpg / .jpeg / .webp / .gif) → ``_read_file_image``
    - .pdf → ``_read_file_pdf`` (requires ``pages`` if total > 10)
    - .ipynb → ``_read_file_notebook`` (delegates to notebook_skills)
    - Office/delimited documents → bounded structured text extraction
    """
    if cwd and not Path(path).is_absolute():
        path = str(Path(cwd) / path)
    from runtime.safety.auth.path_guard import check_path

    verdict = check_path(
        path,
        sandbox_dir=sandbox_dir,
        allow_sensitive=allow_sensitive,
    )
    if not verdict.allow:
        return {"error": f"path_blocked: {verdict.reason}", "path": path}

    p = Path(verdict.resolved) if verdict.resolved else Path(path)
    if not p.exists():
        return {"error": f"not found: {path}"}
    if not p.is_file():
        return {"error": f"not a file: {path}"}

    suffix = p.suffix.lower()
    if suffix in _IMAGE_EXTS:
        return _read_file_image(p)
    if suffix == ".pdf":
        return _read_file_pdf(p, pages=pages)
    if suffix == ".ipynb":
        return _read_file_notebook(
            p,
            sandbox_dir=sandbox_dir,
            allow_sensitive=allow_sensitive,
        )
    if suffix in _DOCUMENT_EXTS:
        return _read_file_document(p, max_bytes=max_bytes)
    return _read_file_text(p, max_bytes=max_bytes, offset=offset, limit=limit)


def _count_words(text: str = "", **_kw: Any) -> dict[str, Any]:
    words = text.split()
    return {
        "chars": len(text),
        "words": len(words),
        "lines": len(text.splitlines()),
    }


def _hash_text(text: str = "", algorithm: str = "blake2b", **_kw: Any) -> dict[str, Any]:
    if algorithm == "blake2b":
        h = hashlib.blake2b(text.encode("utf-8"), digest_size=16).hexdigest()
    elif algorithm == "sha256":
        h = hashlib.sha256(text.encode("utf-8")).hexdigest()
    else:
        return {"error": f"unknown algorithm: {algorithm}"}
    return {"algorithm": algorithm, "hash": h, "length": len(text)}


def _file_stats(
    path: str,
    *,
    cwd: str | None = None,
    sandbox_dir: str | None = None,
    allow_sensitive: bool = False,
    **_kw: Any,
) -> dict[str, Any]:
    if cwd and not Path(path).is_absolute():
        path = str(Path(cwd) / path)
    from runtime.safety.auth.path_guard import check_path

    verdict = check_path(
        path,
        sandbox_dir=sandbox_dir,
        allow_sensitive=allow_sensitive,
    )
    if not verdict.allow:
        return {"error": f"path_blocked: {verdict.reason}", "path": path}
    p = Path(verdict.resolved) if verdict.resolved else Path(path)
    if not p.exists():
        return {"error": f"not found: {path}"}
    st = p.stat()
    return {
        "path": str(p.resolve()),
        "size": st.st_size,
        "mtime": st.st_mtime,
        "is_file": p.is_file(),
        "is_dir": p.is_dir(),
    }
