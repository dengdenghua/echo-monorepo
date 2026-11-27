"""Security validation & zip-bomb-safe asset-pack extraction for Design Studio."""

from __future__ import annotations

import io
import json
import re
import shutil
import stat
import zipfile
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import quote
from uuid import uuid4

from fastapi import HTTPException

_COMFY_PROMPT_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,160}$")


def validate_comfyui_prompt_id(prompt_id: str) -> str:
    """Restrict ComfyUI prompt IDs against path-traversal / query injection."""
    if not _COMFY_PROMPT_ID_RE.fullmatch(prompt_id or "") or ".." in (prompt_id or ""):
        raise HTTPException(404, "prompt not found")
    return prompt_id


def _read_zip_member_bounded(
    archive: zipfile.ZipFile,
    info: zipfile.ZipInfo,
    *,
    max_entry_bytes: int,
    remaining_total_bytes: int,
) -> bytes:
    """Decompress a single entry while enforcing actual byte budgets (anti zip-bomb)."""
    out = bytearray()
    with archive.open(info, "r") as stream:
        while True:
            chunk = stream.read(65536)
            if not chunk:
                break
            out.extend(chunk)
            if len(out) > max_entry_bytes:
                raise HTTPException(413, f"asset is too large: {info.filename}")
            if len(out) > remaining_total_bytes:
                raise HTTPException(413, "asset pack expands beyond the size limit")
    return bytes(out)


def extract_design_asset_pack_sync(
    raw_zip: bytes,
    *,
    owner_dir: Path,
    source_pack_name: str,
    persona_id: str | None,
    max_asset_bytes: int,
    asset_categories: set[str] | frozenset[str],
    safe_name_re: re.Pattern[str],
    asset_kind_fn: Callable[[str, str | None], str],
    write_metadata_fn: Callable[[Path, dict[str, Any]], None],
) -> list[dict[str, Any]]:
    """Validate and extract a design asset pack zip on a worker thread."""
    total_limit = max_asset_bytes * 2
    try:
        archive = zipfile.ZipFile(io.BytesIO(raw_zip))
    except zipfile.BadZipFile as exc:
        raise HTTPException(422, "asset pack must be a valid zip archive") from exc
    with archive:
        infos = archive.infolist()
        if not 1 <= len(infos) <= 220:
            raise HTTPException(422, "asset pack entry count must be 1-220")
        declared_total = 0
        safe_files: dict[str, zipfile.ZipInfo] = {}
        for info in infos:
            normalized = info.filename.replace("\\", "/").strip("/")
            parts = [part for part in normalized.split("/") if part]
            mode = (info.external_attr >> 16) & 0o170000
            if (
                not normalized
                or any(part in {".", ".."} for part in parts)
                or info.filename.startswith(("/", "\\"))
                or stat.S_ISLNK(mode)
                or info.flag_bits & 0x1
            ):
                raise HTTPException(422, "asset pack contains an unsafe entry")
            if not info.is_dir() and normalized in safe_files:
                raise HTTPException(422, "asset pack contains duplicate paths")
            declared_total += int(info.file_size)
            if declared_total > total_limit:
                raise HTTPException(413, "asset pack expands beyond the size limit")
            if not info.is_dir():
                safe_files[normalized] = info
        manifest_info = safe_files.get("manifest.json")
        if manifest_info is None or manifest_info.file_size > 1024 * 1024:
            raise HTTPException(422, "asset pack requires manifest.json")
        manifest_bytes = _read_zip_member_bounded(
            archive,
            manifest_info,
            max_entry_bytes=1024 * 1024,
            remaining_total_bytes=total_limit,
        )
        try:
            manifest = json.loads(manifest_bytes.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise HTTPException(422, "asset pack manifest is invalid") from exc
        entries = manifest.get("assets") if isinstance(manifest, dict) else None
        if not isinstance(entries, list) or not 1 <= len(entries) <= 100:
            raise HTTPException(422, "asset pack must describe 1-100 assets")
        staging = owner_dir / f".import-{uuid4().hex}"
        staging.mkdir(parents=False, exist_ok=False)
        created: list[dict[str, Any]] = []
        actual_total = len(manifest_bytes)
        try:
            for index, entry in enumerate(entries):
                if not isinstance(entry, dict):
                    raise HTTPException(422, f"asset {index + 1} metadata is invalid")
                source_path = str(entry.get("path") or "").replace("\\", "/").strip("/")
                entry_info = safe_files.get(source_path)
                category = str(entry.get("category") or "自定义")
                name = str(entry.get("name") or "").strip()
                if entry_info is None or source_path == "manifest.json":
                    raise HTTPException(422, f"asset file is missing: {source_path}")
                if category not in asset_categories or not 1 <= len(name) <= 120:
                    raise HTTPException(422, f"asset metadata is invalid: {source_path}")
                content = _read_zip_member_bounded(
                    archive,
                    entry_info,
                    max_entry_bytes=max_asset_bytes,
                    remaining_total_bytes=max(0, total_limit - actual_total),
                )
                actual_total += len(content)
                original = Path(source_path).name
                safe_name = safe_name_re.sub("-", original).strip(".-")[:180] or "asset"
                asset_id = f"asset-{uuid4().hex[:16]}"
                directory = staging / asset_id
                directory.mkdir()
                (directory / safe_name).write_bytes(content)
                raw_tags = entry.get("tags") or []
                tags = (
                    [str(tag).strip()[:32] for tag in raw_tags]
                    if isinstance(raw_tags, list)
                    else []
                )
                asset: dict[str, Any] = {
                    "id": asset_id,
                    "name": name,
                    "category": category,
                    "description": str(entry.get("description") or "").strip()[:1200],
                    "tags": list(dict.fromkeys(tag for tag in tags if tag))[:12],
                    "kind": asset_kind_fn(safe_name, None),
                    "filename": original[:240] or safe_name,
                    "size": len(content),
                    "created_at": datetime.now(UTC).isoformat(),
                    "source_pack": source_pack_name[:240],
                    "url": (
                        f"/api/design/assets/{asset_id}/content"
                        + (f"?persona_id={quote(persona_id)}" if persona_id else "")
                    ),
                }
                write_metadata_fn(directory / "metadata.json", asset)
                created.append(asset)
            committed: list[Path] = []
            try:
                for asset in created:
                    committed_asset_id = str(asset["id"])
                    target = owner_dir / committed_asset_id
                    (staging / committed_asset_id).replace(target)
                    committed.append(target)
            except Exception:
                for target in committed:
                    shutil.rmtree(target, ignore_errors=True)
                raise
        finally:
            shutil.rmtree(staging, ignore_errors=True)
        return created
