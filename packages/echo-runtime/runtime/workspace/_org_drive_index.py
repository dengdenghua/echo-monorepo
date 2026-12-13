"""Enterprise Cloud Drive preview text extraction & full-text/RAG index helpers."""

from __future__ import annotations

import io
import mimetypes
import sqlite3
import time
import xml.etree.ElementTree as ET
import zipfile
from collections.abc import Callable
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from runtime.workspace._org_drive_semantic import (
    chunk_text,
    cosine_similarity_blobs,
    embed_query_for_model,
    embed_texts_hybrid,
)
from runtime.workspace.org_drive_store import (
    DriveScope,
    OrgDriveStore,
    sanitize_drive_rel_path,
)

_MAX_INDEX_CHARS = 200_000
_MAX_INDEX_FILE_BYTES = 10 * 1024 * 1024
_SEMANTIC_MIN_COSINE = 0.20

_TEXT_EXTENSIONS = frozenset(
    {
        ".txt",
        ".md",
        ".markdown",
        ".json",
        ".jsonl",
        ".csv",
        ".tsv",
        ".yaml",
        ".yml",
        ".xml",
        ".html",
        ".htm",
        ".sql",
        ".log",
        ".ini",
        ".cfg",
        ".conf",
        ".toml",
        ".env",
        ".sh",
        ".bash",
        ".ps1",
        ".py",
        ".ts",
        ".tsx",
        ".js",
        ".jsx",
        ".mjs",
        ".cjs",
        ".css",
        ".scss",
        ".less",
        ".java",
        ".go",
        ".rs",
        ".c",
        ".cpp",
        ".cc",
        ".h",
        ".hpp",
        ".rb",
        ".php",
        ".swift",
        ".kt",
    }
)
_IMAGE_EXTENSIONS = frozenset({".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".svg"})


@dataclass
class OrgDriveSearchHit:
    """Full-text / RAG search result with snippet and ACL provenance."""

    drive_id: str
    space: DriveScope
    scope_id: str
    rel_path: str
    file_name: str
    mime_type: str
    snippet: str
    score: float
    size: int
    uploaded_by: str
    updated_at: float
    semantic_score: float = 0.0
    lexical_score: float = 0.0
    match_mode: str = "hybrid"
    embedding_model: str = "local-ngram-v1"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def scope_value(raw: Any) -> DriveScope:
    val = str(raw or "shared")
    if val in ("shared", "department", "channel"):
        return val  # type: ignore[return-value]
    return "shared"


def _decode_text_bytes(data: bytes) -> str:
    for enc in ("utf-8", "utf-8-sig", "gb18030"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("latin-1", errors="replace")


def _extract_docx_text(data: bytes) -> str:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            xml_bytes = zf.read("word/document.xml")
        root = ET.fromstring(xml_bytes)
        paragraphs: list[str] = []
        for elem in root.iter():
            if elem.tag.endswith("}p"):
                texts = [t.text for t in elem.iter() if t.tag.endswith("}t") and t.text]
                if texts:
                    paragraphs.append("".join(texts))
        return "\n".join(paragraphs)
    except Exception:  # noqa: BLE001
        return ""


def _extract_pdf_text(data: bytes) -> str:
    try:
        import pypdf

        reader = pypdf.PdfReader(io.BytesIO(data))
        parts: list[str] = []
        for page in reader.pages[:50]:
            txt = page.extract_text() or ""
            if txt:
                parts.append(txt)
        return "\n".join(parts)
    except Exception:  # noqa: BLE001
        return ""


def extract_preview_and_text(
    filename: str, data: bytes, *, max_chars: int = _MAX_INDEX_CHARS
) -> dict[str, Any]:
    """Classify file for preview and extract searchable plain text safely."""
    ext = Path(filename or "").suffix.lower()
    mime, _ = mimetypes.guess_type(filename or "")
    mime_type = mime or "application/octet-stream"

    if ext in _IMAGE_EXTENSIONS:
        return {
            "kind": "image",
            "mime_type": mime_type,
            "text": "",
            "truncated": False,
            "docx_extracted": False,
        }
    if ext == ".pdf":
        text = _extract_pdf_text(data)
        return {
            "kind": "pdf",
            "mime_type": "application/pdf",
            "text": text[:max_chars],
            "truncated": len(text) > max_chars,
            "docx_extracted": False,
        }
    if ext == ".docx":
        text = _extract_docx_text(data)
        return {
            "kind": "text",
            "mime_type": mime_type,
            "text": text[:max_chars],
            "truncated": len(text) > max_chars,
            "docx_extracted": True,
        }
    if ext in _TEXT_EXTENSIONS or mime_type.startswith("text/"):
        text = _decode_text_bytes(data)
        return {
            "kind": "text",
            "mime_type": mime_type,
            "text": text[:max_chars],
            "truncated": len(text) > max_chars,
            "docx_extracted": False,
        }
    return {
        "kind": "binary",
        "mime_type": mime_type,
        "text": "",
        "truncated": False,
        "docx_extracted": False,
    }


def _build_snippet(content: str, terms: list[str], *, radius: int = 60) -> str:
    if not content:
        return ""
    lowered = content.lower()
    hit_pos = -1
    for term in terms:
        pos = lowered.find(term)
        if pos >= 0:
            hit_pos = pos
            break
    if hit_pos < 0:
        collapsed = " ".join(content[: radius * 2].split())
        return collapsed + ("..." if len(content) > len(collapsed) else "")
    start = max(0, hit_pos - radius)
    end = min(len(content), hit_pos + radius)
    raw = " ".join(content[start:end].split())
    prefix = "..." if start > 0 else ""
    suffix = "..." if end < len(content) else ""
    return f"{prefix}{raw}{suffix}"


def index_file_bytes(
    store: OrgDriveStore,
    org_id: str,
    *,
    drive_id: str,
    space: str,
    scope_id: str,
    rel_path: str,
    data: bytes,
    conn: sqlite3.Connection | None = None,
) -> None:
    clean_path = sanitize_drive_rel_path(rel_path)
    if not clean_path or len(data) > _MAX_INDEX_FILE_BYTES:
        return
    file_name = Path(clean_path).name
    extracted = extract_preview_and_text(file_name, data, max_chars=_MAX_INDEX_CHARS)
    text_body = str(extracted["text"] or "")
    chunk_source = f"{file_name} ({clean_path})\n{text_body}".strip()
    chunks = chunk_text(chunk_source) or [f"{file_name} ({clean_path})"]
    vec_model, vec_blobs = embed_texts_hybrid(chunks)
    now = time.time()
    with store.write_transaction(conn) as conn:
        conn.execute(
            "INSERT INTO org_drive_index ("
            "org_id, drive_id, space, scope_id, rel_path, file_name, mime_type, content_text, indexed_at"
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) "
            "ON CONFLICT(org_id, drive_id, space, scope_id, rel_path) DO UPDATE SET "
            "file_name=excluded.file_name, mime_type=excluded.mime_type, "
            "content_text=excluded.content_text, indexed_at=excluded.indexed_at",
            (
                org_id,
                drive_id,
                space,
                scope_id,
                clean_path,
                file_name,
                str(extracted["mime_type"]),
                text_body,
                now,
            ),
        )
        conn.execute(
            "DELETE FROM org_drive_chunks "
            "WHERE org_id=? AND drive_id=? AND space=? AND scope_id=? AND rel_path=?",
            (org_id, drive_id, space, scope_id, clean_path),
        )
        for idx, (chunk_str, blob) in enumerate(zip(chunks, vec_blobs, strict=True)):
            conn.execute(
                "INSERT INTO org_drive_chunks ("
                "org_id, drive_id, space, scope_id, rel_path, chunk_idx, "
                "chunk_text, vec_model, vec_blob, indexed_at"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    org_id,
                    drive_id,
                    space,
                    scope_id,
                    clean_path,
                    idx,
                    chunk_str,
                    vec_model,
                    blob,
                    now,
                ),
            )


def remove_index(
    store: OrgDriveStore, org_id: str, *, drive_id: str, space: str, scope_id: str, rel_path: str
) -> None:
    clean_path = sanitize_drive_rel_path(rel_path)
    prefix = f"{clean_path}/" if clean_path else ""
    with store.lock, store.connect() as conn:
        conn.execute(
            "DELETE FROM org_drive_index "
            "WHERE org_id=? AND drive_id=? AND space=? AND scope_id=? "
            "AND (rel_path=? OR rel_path LIKE ?)",
            (org_id, drive_id, space, scope_id, clean_path, f"{prefix}%"),
        )
        conn.execute(
            "DELETE FROM org_drive_chunks "
            "WHERE org_id=? AND drive_id=? AND space=? AND scope_id=? "
            "AND (rel_path=? OR rel_path LIKE ?)",
            (org_id, drive_id, space, scope_id, clean_path, f"{prefix}%"),
        )


def rename_index(
    store: OrgDriveStore,
    org_id: str,
    *,
    drive_id: str,
    space: str,
    scope_id: str,
    old_rel_path: str,
    new_rel_path: str,
    conn: sqlite3.Connection | None = None,
) -> None:
    old_clean = sanitize_drive_rel_path(old_rel_path)
    new_clean = sanitize_drive_rel_path(new_rel_path)
    if not old_clean or not new_clean or old_clean == new_clean:
        return
    old_prefix = f"{old_clean}/"
    now = time.time()
    with store.write_transaction(conn) as conn:
        rows = conn.execute(
            "SELECT rel_path FROM org_drive_index "
            "WHERE org_id=? AND drive_id=? AND space=? AND scope_id=? "
            "AND (rel_path=? OR instr(rel_path, ?)=1)",
            (org_id, drive_id, space, scope_id, old_clean, old_prefix),
        ).fetchall()
        for (rel_item,) in rows:
            rel_str = str(rel_item)
            target_rel = (
                new_clean if rel_str == old_clean else f"{new_clean}/{rel_str[len(old_prefix) :]}"
            )
            conn.execute(
                "UPDATE org_drive_index SET rel_path=?, file_name=?, indexed_at=? "
                "WHERE org_id=? AND drive_id=? AND space=? AND scope_id=? AND rel_path=?",
                (
                    target_rel,
                    Path(target_rel).name,
                    now,
                    org_id,
                    drive_id,
                    space,
                    scope_id,
                    rel_str,
                ),
            )
            conn.execute(
                "UPDATE org_drive_chunks SET rel_path=?, indexed_at=? "
                "WHERE org_id=? AND drive_id=? AND space=? AND scope_id=? AND rel_path=?",
                (target_rel, now, org_id, drive_id, space, scope_id, rel_str),
            )


def count_indexed(store: OrgDriveStore, org_id: str) -> int:
    with store.lock, store.connect() as conn:
        row = conn.execute(
            "SELECT COUNT(*) FROM org_drive_index WHERE org_id=?",
            (org_id,),
        ).fetchone()
    return int(row[0]) if row else 0


def reindex_builtin_org(store: OrgDriveStore, org_id: str) -> int:
    base = store.builtin_root(org_id)
    indexed = 0
    spaces: list[tuple[DriveScope, str, Path]] = [("shared", "", base / "shared")]
    for dept_dir in sorted((base / "departments").iterdir()):
        if dept_dir.is_dir():
            spaces.append(("department", dept_dir.name, dept_dir))
    for chan_dir in sorted((base / "channels").iterdir()):
        if chan_dir.is_dir():
            spaces.append(("channel", chan_dir.name, chan_dir))

    for space, scope_id, root_dir in spaces:
        if not root_dir.exists():
            continue
        for fp in root_dir.rglob("*"):
            if not fp.is_file() or fp.name.endswith(".lock"):
                continue
            rel_parts = fp.relative_to(root_dir).parts
            if any(part in (".versions", ".trash") for part in rel_parts):
                continue
            if fp.stat().st_size > _MAX_INDEX_FILE_BYTES:
                continue
            index_file_bytes(
                store,
                org_id,
                drive_id="builtin",
                space=space,
                scope_id=scope_id,
                rel_path="/".join(rel_parts),
                data=fp.read_bytes(),
            )
            indexed += 1
    return indexed


def search_index_files(
    store: OrgDriveStore,
    org_id: str,
    *,
    query: str,
    space: str = "",
    scope_id: str = "",
    allowed_channel_check: Callable[[str], bool] | None = None,
    limit: int = 30,
    mode: str = "hybrid",
) -> list[OrgDriveSearchHit]:
    terms = [t for t in (query or "").strip().lower().split() if t]
    if not terms:
        return []
    search_mode = (mode or "hybrid").strip().lower()
    if search_mode not in ("hybrid", "semantic", "lexical"):
        search_mode = "hybrid"

    clauses = ["idx.org_id=?"]
    chunk_clauses = ["org_id=?"]
    params: list[Any] = [org_id]
    if space:
        clauses.append("idx.space=?")
        chunk_clauses.append("space=?")
        params.append(space)
    if scope_id:
        clauses.append("idx.scope_id=?")
        chunk_clauses.append("scope_id=?")
        params.append(scope_id)

    sql = (
        "SELECT idx.drive_id, idx.space, idx.scope_id, idx.rel_path, idx.file_name, "
        "idx.mime_type, idx.content_text, idx.indexed_at, "
        "COALESCE(f.uploaded_by, ''), COALESCE(f.size, 0), COALESCE(f.updated_at, idx.indexed_at) "
        "FROM org_drive_index idx "
        "LEFT JOIN org_drive_files f "
        "ON idx.org_id=f.org_id AND idx.drive_id=f.drive_id "
        "AND idx.space=f.space AND idx.scope_id=f.scope_id AND idx.rel_path=f.rel_path "
        f"WHERE {' AND '.join(clauses)}"
    )
    chunk_sql = (
        "SELECT drive_id, space, scope_id, rel_path, chunk_text, vec_model, vec_blob "
        f"FROM org_drive_chunks WHERE {' AND '.join(chunk_clauses)}"
    )
    with store.lock, store.connect() as conn:
        rows = conn.execute(sql, tuple(params)).fetchall()
        chunk_rows = (
            conn.execute(chunk_sql, tuple(params)).fetchall()
            if search_mode in ("hybrid", "semantic")
            else []
        )

    # Group file metadata records filtered by channel ACL first.
    files_by_key: dict[tuple[str, DriveScope, str, str], dict[str, Any]] = {}
    lex_scores: dict[tuple[str, DriveScope, str, str], float] = {}
    for row in rows:
        row_space = scope_value(row[1])
        row_scope_id = str(row[2] or "")
        if (
            row_space == "channel"
            and allowed_channel_check is not None
            and not allowed_channel_check(row_scope_id)
        ):
            continue
        key = (str(row[0]), row_space, row_scope_id, str(row[3]))
        file_name = str(row[4])
        rel_path = str(row[3])
        content_text = str(row[6] or "")
        files_by_key[key] = {
            "drive_id": str(row[0]),
            "space": row_space,
            "scope_id": row_scope_id,
            "rel_path": rel_path,
            "file_name": file_name,
            "mime_type": str(row[5] or ""),
            "content_text": content_text,
            "size": int(row[9] or 0),
            "uploaded_by": str(row[8] or ""),
            "updated_at": float(row[10] or 0.0),
        }

        if search_mode in ("hybrid", "lexical"):
            fname_low = file_name.lower()
            path_low = rel_path.lower()
            body_low = content_text.lower()
            score = 0.0
            matched_terms = 0
            for term in terms:
                in_name = term in fname_low
                in_path = term in path_low
                body_hits = body_low.count(term) if body_low else 0
                if in_name or in_path or body_hits > 0:
                    matched_terms += 1
                    if in_name:
                        score += 5.0
                    if in_path:
                        score += 2.0
                    score += float(min(body_hits, 10))
            if matched_terms == len(terms):
                lex_scores[key] = score

    # Score semantic chunks per file key
    sem_scores: dict[tuple[str, DriveScope, str, str], tuple[float, str, str]] = {}
    if chunk_rows:
        query_vecs: dict[str, bytes | None] = {}
        raw_query = (query or "").strip()
        for ch_row in chunk_rows:
            ch_space = scope_value(ch_row[1])
            ch_scope = str(ch_row[2] or "")
            if (
                ch_space == "channel"
                and allowed_channel_check is not None
                and not allowed_channel_check(ch_scope)
            ):
                continue
            key = (str(ch_row[0]), ch_space, ch_scope, str(ch_row[3]))
            if key not in files_by_key:
                continue
            vec_model = str(ch_row[5] or "local-ngram-v1")
            if vec_model not in query_vecs:
                query_vecs[vec_model] = embed_query_for_model(raw_query, vec_model)
            q_blob = query_vecs[vec_model]
            if not q_blob:
                continue
            sim = cosine_similarity_blobs(q_blob, bytes(ch_row[6]))
            if sim < _SEMANTIC_MIN_COSINE:
                continue
            prev = sem_scores.get(key)
            if prev is None or sim > prev[0]:
                sem_scores[key] = (sim, str(ch_row[4] or ""), vec_model)

    # Reciprocal Rank Fusion (RRF) across lexical and semantic lists
    lex_order = [k for k, _ in sorted(lex_scores.items(), key=lambda kv: -kv[1])]
    sem_order = [k for k, _ in sorted(sem_scores.items(), key=lambda kv: -kv[1][0])]
    lex_rank = {k: i + 1 for i, k in enumerate(lex_order)}
    sem_rank = {k: i + 1 for i, k in enumerate(sem_order)}

    candidate_keys = set(lex_scores.keys()) | set(sem_scores.keys())
    hits: list[OrgDriveSearchHit] = []
    for key in candidate_keys:
        meta = files_by_key[key]
        l_score = lex_scores.get(key, 0.0)
        sem_info = sem_scores.get(key)
        s_score = sem_info[0] if sem_info else 0.0
        embed_model = sem_info[2] if sem_info else "local-ngram-v1"
        if l_score > 0 and sem_info is not None:
            match_mode = "hybrid"
        elif sem_info is not None:
            match_mode = "semantic"
        else:
            match_mode = "lexical"

        rrf = 0.0
        if key in lex_rank:
            rrf += 1.0 / (60.0 + lex_rank[key])
        if key in sem_rank:
            rrf += 1.0 / (60.0 + sem_rank[key])

        snippet = (
            _build_snippet(meta["content_text"], terms)
            if l_score > 0
            else _build_snippet(sem_info[1] if sem_info else meta["content_text"], terms)
        )
        hits.append(
            OrgDriveSearchHit(
                drive_id=meta["drive_id"],
                space=meta["space"],
                scope_id=meta["scope_id"],
                rel_path=meta["rel_path"],
                file_name=meta["file_name"],
                mime_type=meta["mime_type"],
                snippet=snippet,
                score=round(rrf * 100.0, 4),
                size=meta["size"],
                uploaded_by=meta["uploaded_by"],
                updated_at=meta["updated_at"],
                semantic_score=round(s_score, 4),
                lexical_score=round(l_score, 4),
                match_mode=match_mode,
                embedding_model=embed_model,
            )
        )

    hits.sort(key=lambda h: (-h.score, -h.semantic_score, -h.updated_at))
    return hits[: max(1, limit)]


def list_recent_indexed_files(
    store: OrgDriveStore,
    org_id: str,
    *,
    allowed_channel_check: Callable[[str], bool] | None = None,
    limit: int = 15,
) -> list[OrgDriveSearchHit]:
    sql = (
        "SELECT idx.drive_id, idx.space, idx.scope_id, idx.rel_path, idx.file_name, "
        "idx.mime_type, idx.content_text, idx.indexed_at, "
        "COALESCE(f.uploaded_by, ''), COALESCE(f.size, 0), COALESCE(f.updated_at, idx.indexed_at) "
        "FROM org_drive_index idx "
        "LEFT JOIN org_drive_files f "
        "ON idx.org_id=f.org_id AND idx.drive_id=f.drive_id "
        "AND idx.space=f.space AND idx.scope_id=f.scope_id AND idx.rel_path=f.rel_path "
        "WHERE idx.org_id=? "
        "ORDER BY COALESCE(f.updated_at, idx.indexed_at) DESC"
    )
    with store.lock, store.connect() as conn:
        rows = conn.execute(sql, (org_id,)).fetchall()
    out: list[OrgDriveSearchHit] = []
    for row in rows:
        sp = scope_value(row[1])
        sid = str(row[2] or "")
        if sp == "channel" and allowed_channel_check is not None and not allowed_channel_check(sid):
            continue
        out.append(
            OrgDriveSearchHit(
                drive_id=str(row[0]),
                space=sp,
                scope_id=sid,
                rel_path=str(row[3]),
                file_name=str(row[4]),
                mime_type=str(row[5] or ""),
                snippet=_build_snippet(str(row[6] or ""), []),
                score=1.0,
                size=int(row[9] or 0),
                uploaded_by=str(row[8] or ""),
                updated_at=float(row[10] or 0.0),
                match_mode="recent",
                embedding_model="",
            )
        )
        if len(out) >= max(1, limit):
            break
    return out
