"""Safe filesystem scan, image opening, thumbnail encoding, and index DB reads."""

from __future__ import annotations

import contextlib
import hashlib
import io
import os
import sqlite3
import stat
from collections.abc import Callable, Sequence
from pathlib import Path, PurePosixPath
from typing import TYPE_CHECKING, Any

from appliance.photos.adapter import (
    _IMAGE_RECORD_TABLES,
    _INTERNAL_NAMES,
    HEIF_EXTENSIONS,
    IMAGE_EXTENSIONS,
    IMAGE_MEDIA_TYPES,
    MAX_SOURCE_BYTES,
    OpenedPhoto,
    PhotoFile,
    PhotoPathError,
    PhotoScan,
    _ensure_heif_opener,
)
from appliance.photos.safe_file import is_link_or_reparse, open_safe_photo

if TYPE_CHECKING:
    from appliance.photos.service import PhotoLibraryService


def is_internal_name(name: str) -> bool:
    folded = name.casefold()
    return folded in _INTERNAL_NAMES or folded.startswith(".echo-")


def scan_uncached(
    service: PhotoLibraryService,
    *,
    path_visible: Callable[[str], bool] | None = None,
) -> PhotoScan:
    files: list[PhotoFile] = []
    unsafe_links = 0
    truncated = False
    errors = 0
    try:
        root_info = service.root.lstat()
        root_identity = (root_info.st_dev, root_info.st_ino)
        if (
            is_link_or_reparse(root_info)
            or not stat.S_ISDIR(root_info.st_mode)
            or root_identity != service._root_identity
        ):
            return PhotoScan((), 0, False, errors=1)
    except OSError:
        return PhotoScan((), 0, False, errors=1)
    directories = [service.root]
    while directories:
        directory = directories.pop()
        try:
            with os.scandir(directory) as iterator:
                entries = sorted(iterator, key=lambda item: item.name.casefold())
        except OSError:
            errors += 1
            continue
        child_directories: list[Path] = []
        for entry in entries:
            if is_internal_name(entry.name):
                continue
            try:
                relative = Path(entry.path).relative_to(service.root).as_posix()
            except ValueError:
                continue
            if path_visible is not None and not path_visible(relative):
                continue
            try:
                info = entry.stat(follow_symlinks=False)
            except OSError:
                errors += 1
                continue
            if is_link_or_reparse(info):
                if Path(entry.name).suffix.lower() in IMAGE_EXTENSIONS:
                    unsafe_links += 1
                continue
            if stat.S_ISDIR(info.st_mode):
                child_directories.append(Path(entry.path))
                continue
            if not stat.S_ISREG(info.st_mode):
                continue
            suffix = Path(entry.name).suffix.lower()
            if suffix not in IMAGE_EXTENSIONS:
                continue
            files.append(
                PhotoFile(
                    path=relative,
                    name=entry.name,
                    size=info.st_size,
                    mtime=info.st_mtime,
                    mtime_ns=info.st_mtime_ns,
                    file_type=suffix.lstrip("."),
                )
            )
            if len(files) >= service._scan_max_files:
                truncated = True
                directories.clear()
                child_directories.clear()
                break
        directories.extend(reversed(child_directories))
    files.sort(key=lambda item: (-item.mtime_ns, item.path.casefold()))
    try:
        final_root = service.root.lstat()
        if (
            is_link_or_reparse(final_root)
            or (final_root.st_dev, final_root.st_ino) != root_identity
        ):
            errors += 1
    except OSError:
        errors += 1
    return PhotoScan(tuple(files), unsafe_links, truncated, errors, root_identity)


def validated_image_parts(relative: str) -> tuple[str, ...]:
    if (
        not isinstance(relative, str)
        or not relative
        or len(relative) > 2_048
        or "\x00" in relative
        or "\\" in relative
    ):
        raise PhotoPathError("invalid photo path")
    pure = PurePosixPath(relative)
    if pure.is_absolute() or any(part in {"", ".", ".."} for part in pure.parts):
        raise PhotoPathError("invalid photo path")
    for part in pure.parts:
        if is_internal_name(part):
            raise PhotoPathError("reserved photo path")
    if Path(pure.name).suffix.lower() not in IMAGE_EXTENSIONS:
        raise PhotoPathError("unsupported image format")
    return tuple(pure.parts)


def safe_image_path(service: PhotoLibraryService, relative: str) -> Path:
    parts = validated_image_parts(relative)
    current = service.root.joinpath(*parts)
    for offset in range(1, len(parts) + 1):
        candidate = service.root.joinpath(*parts[:offset])
        try:
            info = candidate.lstat()
        except FileNotFoundError:
            raise
        if is_link_or_reparse(info):
            raise PhotoPathError("symbolic links are not supported")
    try:
        final_info = current.lstat()
    except FileNotFoundError:
        raise
    if not stat.S_ISREG(final_info.st_mode):
        raise PhotoPathError("photo path is not a regular file")
    if final_info.st_size > MAX_SOURCE_BYTES:
        raise PhotoPathError("image is too large to preview")
    return current


def open_image(service: PhotoLibraryService, relative: str) -> OpenedPhoto:
    parts = validated_image_parts(relative)
    try:
        stream, info = open_safe_photo(service.root, parts, max_bytes=MAX_SOURCE_BYTES)
        media_type = IMAGE_MEDIA_TYPES[Path(parts[-1]).suffix.lower()]
        return OpenedPhoto(stream, media_type, info.st_size, info.st_mtime_ns)
    except (OSError, ValueError) as exc:
        if isinstance(exc, FileNotFoundError):
            raise
        raise PhotoPathError("photo path could not be opened safely") from exc


def generate_thumbnail(
    service: PhotoLibraryService,
    relative: str,
    *,
    size: int = 320,
    if_none_match: str | None = None,
) -> tuple[bytes | None, str, str]:
    opened_photo = open_image(service, relative)
    suffix = Path(PurePosixPath(relative).name).suffix.lower()
    size = max(64, min(int(size), 512))
    etag = hashlib.sha256(
        f"{relative}\0{opened_photo.size}\0{opened_photo.mtime_ns}\0{size}".encode()
    ).hexdigest()
    supplied = (if_none_match or "").strip()
    if supplied in {"*", etag, f'"{etag}"', f'W/"{etag}"'}:
        opened_photo.stream.close()
        return None, "image/webp", etag
    if suffix in HEIF_EXTENSIONS and not _ensure_heif_opener():
        opened_photo.stream.close()
        raise PhotoPathError("HEIC/HEIF preview service is unavailable")
    try:
        from PIL import Image, ImageOps, UnidentifiedImageError
    except ImportError as exc:
        opened_photo.stream.close()
        raise PhotoPathError("image preview service is unavailable") from exc

    try:
        with opened_photo.stream as source, Image.open(source) as opened:
            if opened.width * opened.height > 100_000_000:
                raise PhotoPathError("image dimensions are too large to preview")
            opened.load()
            image = ImageOps.exif_transpose(opened)
            image.thumbnail((size, size), Image.Resampling.LANCZOS)
            if image.mode not in {"RGB", "RGBA"}:
                image = image.convert("RGBA" if "transparency" in image.info else "RGB")
            output = io.BytesIO()
            image.save(output, format="WEBP", quality=82, method=4)
    except PhotoPathError:
        raise
    except (Image.DecompressionBombError, UnidentifiedImageError, OSError, ValueError) as exc:
        raise PhotoPathError("image preview could not be decoded") from exc
    return output.getvalue(), "image/webp", etag


def read_photo_metadata(service: PhotoLibraryService, paths: Sequence[str]) -> dict[str, dict[str, Any]]:
    if not paths or not service.db_path.is_file() or service.db_path.is_symlink():
        return {}
    result: dict[str, dict[str, Any]] = {}
    try:
        conn = sqlite3.connect(str(service.db_path), timeout=1.0)
        try:
            for start in range(0, len(paths), 400):
                batch = paths[start : start + 400]
                placeholders = ",".join("?" for _ in batch)
                rows = conn.execute(
                    "SELECT path, width, height, exif_time, file_type, location "
                    f"FROM image_meta WHERE path IN ({placeholders})",  # nosec B608 - placeholders is ",".join("?" for _ in batch); the paths are bound parameters
                    tuple(batch),
                ).fetchall()
                for path, width, height, captured_at, file_type, location in rows:
                    result[str(path)] = {
                        "width": int(width) if width is not None else None,
                        "height": int(height) if height is not None else None,
                        "capturedAt": str(captured_at or ""),
                        "fileType": str(file_type or ""),
                        "location": str(location or ""),
                    }
        finally:
            conn.close()
    except sqlite3.Error:
        return {}
    return result


def read_db_revision(service: PhotoLibraryService) -> dict[str, Any]:
    try:
        info = service.db_path.lstat()
    except FileNotFoundError:
        return {"exists": False, "size": 0, "mtimeNs": 0}
    if is_link_or_reparse(info) or not stat.S_ISREG(info.st_mode):
        return {"exists": False, "size": 0, "mtimeNs": 0}
    return {"exists": True, "size": info.st_size, "mtimeNs": info.st_mtime_ns}


def read_index_counts(
    service: PhotoLibraryService, paths: Sequence[str] | None = None
) -> dict[str, Any]:
    counts: dict[str, Any] = {
        "indexed": 0,
        "faces": 0,
        "duplicateGroups": 0,
        "blurry": 0,
    }
    if not read_db_revision(service)["exists"]:
        return counts
    try:
        conn = sqlite3.connect(str(service.db_path), timeout=1.0)
        try:
            if paths is not None:
                hash_counts: dict[str, int] = {}
                for start in range(0, len(paths), 400):
                    batch = paths[start : start + 400]
                    placeholders = ",".join("?" for _ in batch)
                    if not batch:
                        continue
                    counts["indexed"] += int(
                        conn.execute(
                            f"SELECT COUNT(*) FROM image_clip WHERE path IN ({placeholders})",  # nosec B608 - placeholders is ",".join("?" for _ in batch); the paths are bound parameters
                            tuple(batch),
                        ).fetchone()[0]
                    )
                    counts["faces"] += int(
                        conn.execute(
                            f"SELECT COUNT(*) FROM image_faces WHERE path IN ({placeholders})",  # nosec B608 - placeholders is ",".join("?" for _ in batch); the paths are bound parameters
                            tuple(batch),
                        ).fetchone()[0]
                    )
                    counts["blurry"] += int(
                        conn.execute(
                            "SELECT COUNT(*) FROM image_quality WHERE sharpness < ? "
                            f"AND path IN ({placeholders})",  # nosec B608 - placeholders is ",".join("?" for _ in batch); the paths are bound parameters
                            (50.0, *batch),
                        ).fetchone()[0]
                    )
                    for (digest,) in conn.execute(
                        "SELECT dhash FROM image_hashes WHERE dhash != '' "
                        f"AND path IN ({placeholders})",  # nosec B608 - placeholders is ",".join("?" for _ in batch); the paths are bound parameters
                        tuple(batch),
                    ):
                        value = str(digest)
                        hash_counts[value] = hash_counts.get(value, 0) + 1
                counts["duplicateGroups"] = sum(
                    1 for count in hash_counts.values() if count > 1
                )
                return counts
            counts["indexed"] = int(
                conn.execute("SELECT COUNT(*) FROM image_clip").fetchone()[0]
            )
            counts["faces"] = int(
                conn.execute("SELECT COUNT(*) FROM image_faces").fetchone()[0]
            )
            counts["duplicateGroups"] = int(
                conn.execute(
                    "SELECT COUNT(*) FROM (SELECT dhash FROM image_hashes "
                    "WHERE dhash != '' GROUP BY dhash HAVING COUNT(*) > 1)"
                ).fetchone()[0]
            )
            counts["blurry"] = int(
                conn.execute(
                    "SELECT COUNT(*) FROM image_quality WHERE sharpness < ?",
                    (50.0,),
                ).fetchone()[0]
            )
        finally:
            conn.close()
    except sqlite3.Error:
        counts["error"] = "index_unreadable"
    return counts


def read_cleanup_record_count(service: PhotoLibraryService) -> int | None:
    """Count only image-associated rows; never count retained named prototypes."""
    if not read_db_revision(service)["exists"]:
        return 0
    try:
        with contextlib.closing(
            sqlite3.connect(service.db_path.as_uri() + "?mode=ro", uri=True, timeout=1.0)
        ) as conn:
            tables = {
                row[0]
                for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
            }
            return sum(
                conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]  # nosec B608 - {table} is filtered by `if table in tables`, where tables comes from sqlite_master
                for table in _IMAGE_RECORD_TABLES
                if table in tables
            )
    except (OSError, sqlite3.Error):
        return None
