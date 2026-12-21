"""Bounded, Zip-Slip-safe archive extraction for offline skill and plugin packages."""

from __future__ import annotations

import base64
import binascii
import io
import stat
import zipfile
from pathlib import Path, PurePosixPath

DEFAULT_MAX_ARCHIVE_BYTES = 16 * 1024 * 1024
DEFAULT_MAX_EXTRACTED_BYTES = 32 * 1024 * 1024
DEFAULT_MAX_ENTRIES = 512
_CHUNK_BYTES = 64 * 1024


def decode_base64_archive(
    content_base64: str,
    *,
    max_archive_bytes: int = DEFAULT_MAX_ARCHIVE_BYTES,
) -> bytes:
    """Decode a bounded base64-encoded zip payload."""
    text = str(content_base64 or "").strip()
    if not text:
        raise ValueError("content_base64 is required")
    # Base64 expands 3 bytes into 4 characters (+ small padding/newline slack).
    max_b64_chars = ((max_archive_bytes + 2) // 3) * 4 + 1024
    if len(text) > max_b64_chars:
        raise ValueError(
            f"offline archive exceeds maximum size ({max_archive_bytes // (1024 * 1024)} MiB)"
        )
    try:
        raw = base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("offline archive is not valid base64") from exc
    if not raw:
        raise ValueError("offline archive is empty")
    if len(raw) > max_archive_bytes:
        raise ValueError(
            f"offline archive exceeds maximum size ({max_archive_bytes // (1024 * 1024)} MiB)"
        )
    return raw


def _safe_relative_parts(raw_name: str) -> tuple[str, ...] | None:
    if "\x00" in raw_name:
        raise ValueError("archive entry path contains NUL byte")
    normalized = raw_name.replace("\\", "/")
    if normalized.startswith("/") or (len(normalized) >= 2 and normalized[1] == ":"):
        raise ValueError(f"archive entry path must be relative: {raw_name}")
    parts = [part for part in PurePosixPath(normalized).parts if part not in ("", ".")]
    if not parts:
        return None
    if parts[0] == "__MACOSX" or parts[-1] == ".DS_Store":
        return None
    if any(part == ".." for part in parts):
        raise ValueError(f"archive entry escapes destination directory: {raw_name}")
    return tuple(parts)


def _is_zip_symlink(info: zipfile.ZipInfo) -> bool:
    unix_mode = (info.external_attr >> 16) & 0o170000
    return stat.S_ISLNK(unix_mode)


def extract_bounded_zip(
    archive_bytes: bytes,
    dest_dir: Path,
    *,
    max_archive_bytes: int = DEFAULT_MAX_ARCHIVE_BYTES,
    max_extracted_bytes: int = DEFAULT_MAX_EXTRACTED_BYTES,
    max_entries: int = DEFAULT_MAX_ENTRIES,
) -> list[Path]:
    """Safely extract a zip archive into ``dest_dir`` with Zip-Slip and zip-bomb guards."""
    if not archive_bytes:
        raise ValueError("offline archive is empty")
    if len(archive_bytes) > max_archive_bytes:
        raise ValueError(
            f"offline archive exceeds maximum size ({max_archive_bytes // (1024 * 1024)} MiB)"
        )

    root = dest_dir.resolve(strict=False)
    root.mkdir(parents=True, exist_ok=True)
    extracted: list[Path] = []
    total_written = 0

    try:
        with zipfile.ZipFile(io.BytesIO(archive_bytes), "r") as zf:
            infos = zf.infolist()
            if not infos:
                raise ValueError("offline archive contains no entries")
            if len(infos) > max_entries:
                raise ValueError(f"offline archive exceeds maximum entry count ({max_entries})")

            for info in infos:
                if _is_zip_symlink(info):
                    raise ValueError(
                        f"offline archive must not contain symbolic links: {info.filename}"
                    )
                parts = _safe_relative_parts(info.filename)
                if parts is None:
                    continue
                target = (root.joinpath(*parts)).resolve(strict=False)
                try:
                    target.relative_to(root)
                except ValueError:
                    raise ValueError(
                        f"archive entry escapes destination directory: {info.filename}"
                    ) from None

                if info.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                    continue

                target.parent.mkdir(parents=True, exist_ok=True)
                with zf.open(info, "r") as src, target.open("wb") as dst:
                    while True:
                        chunk = src.read(_CHUNK_BYTES)
                        if not chunk:
                            break
                        total_written += len(chunk)
                        if total_written > max_extracted_bytes:
                            raise ValueError(
                                "offline archive exceeds maximum extracted size "
                                f"({max_extracted_bytes // (1024 * 1024)} MiB)"
                            )
                        dst.write(chunk)
                extracted.append(target)
    except zipfile.BadZipFile as exc:
        raise ValueError("offline archive is not a valid ZIP file") from exc

    if not extracted:
        raise ValueError("offline archive contains no installable files")
    return extracted


def locate_single_package_root(
    extracted_dir: Path,
    marker_relpaths: tuple[str, ...],
) -> Path:
    """Locate the root directory inside ``extracted_dir`` containing a required marker file."""
    for marker in marker_relpaths:
        if (extracted_dir / marker).is_file():
            return extracted_dir

    top_entries = [
        entry for entry in extracted_dir.iterdir() if entry.name not in ("__MACOSX", ".DS_Store")
    ]
    top_dirs = [entry for entry in top_entries if entry.is_dir()]
    if len(top_entries) == 1 and len(top_dirs) == 1:
        candidate = top_dirs[0]
        for marker in marker_relpaths:
            if (candidate / marker).is_file():
                return candidate

    markers_desc = " / ".join(marker_relpaths)
    raise ValueError(f"offline archive is missing required package file ({markers_desc})")
