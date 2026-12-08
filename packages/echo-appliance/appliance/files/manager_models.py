"""Shared constants, exceptions, dataclasses, and metadata helpers for FileManager."""

from __future__ import annotations

import os
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

TRASH_DIRNAME = ".echo-trash"
_MANIFEST = "manifest.json"
_UPLOAD_TEMP_PREFIX = ".echo-upload-"
_ORGANIZE_TEMP_PREFIX = ".echo-organize-"
_INTERNAL_TEMP_PREFIXES = (_UPLOAD_TEMP_PREFIX, _ORGANIZE_TEMP_PREFIX)
_UPLOAD_TEMP_SUFFIX = ".part"
_UPLOAD_SESSION_DIRNAME = ".echo-upload-sessions"
_UPLOAD_SESSION_VERSION = 1
DEFAULT_UPLOAD_RESERVE_BYTES = 512 * 1024 * 1024
DEFAULT_MAX_UPLOAD_BYTES = 50 * 1024**3
DEFAULT_STALE_UPLOAD_SECONDS = 24 * 3600
DEFAULT_UPLOAD_CHUNK_BYTES = 8 * 1024**2
DEFAULT_MAX_UPLOAD_SESSIONS = 64
MAX_SHARE_QUOTAS = 256
PathAuthorization = Callable[[str, str, bool], None]
DEFAULT_USAGE_MAX_ENTRIES = 200_000
USAGE_CACHE_SECONDS = 10.0

_USAGE_EXTENSIONS = {
    "photos": frozenset(
        {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".heic", ".heif"}
    ),
    "videos": frozenset({".mp4", ".mov", ".mkv", ".avi", ".webm", ".m4v", ".mts", ".m2ts", ".ts"}),
    "audio": frozenset({".mp3", ".flac", ".wav", ".aac", ".m4a", ".ogg", ".opus", ".wma"}),
    "documents": frozenset(
        {
            ".txt",
            ".md",
            ".pdf",
            ".doc",
            ".docx",
            ".xls",
            ".xlsx",
            ".ppt",
            ".pptx",
            ".csv",
            ".epub",
        }
    ),
    "archives": frozenset(
        {".zip", ".rar", ".7z", ".tar", ".gz", ".bz2", ".xz", ".iso", ".dmg", ".pkg"}
    ),
}


class PathEscape(ValueError):
    """相对路径解析后逃出了 root。"""


def _replace_upload_metadata(source: Path, destination: Path) -> None:
    """Publish already-fsynced metadata using the platform's rename boundary."""
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes

        move = ctypes.WinDLL("kernel32", use_last_error=True).MoveFileExW
        move.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD]
        move.restype = wintypes.BOOL
        # REPLACE_EXISTING | WRITE_THROUGH; no cross-volume copy fallback.
        # CRT os.open cannot open a directory for the POSIX fsync below.
        if not move(str(source), str(destination), 0x1 | 0x8):
            raise ctypes.WinError(ctypes.get_last_error())
        return
    os.replace(source, destination)
    directory_fd = os.open(destination.parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
    try:
        os.fsync(directory_fd)
    finally:
        os.close(directory_fd)


class UploadTooLarge(ValueError):
    """Declared or streamed upload exceeds the appliance safety limit."""


class InsufficientStorage(RuntimeError):
    """The NAS would cross its reserved free-space floor."""


class UploadOffsetMismatch(ValueError):
    """A resumable chunk did not start at the server's committed offset."""

    def __init__(self, expected_offset: int) -> None:
        super().__init__(f"upload offset must be {expected_offset}")
        self.expected_offset = expected_offset


class UploadHashMismatch(ValueError):
    """The completed upload does not match its declared SHA-256."""


class UploadSessionLimit(RuntimeError):
    """Too many resumable uploads are retaining storage reservations."""


class ShareQuotaExceeded(InsufficientStorage):
    """A managed shared directory would exceed its logical byte quota."""

    def __init__(self, report: dict[str, Any]) -> None:
        path = str(report["path"])
        super().__init__(f"share quota exceeded for {path!r}")
        self.report = report


@dataclass(frozen=True)
class ShareQuota:
    path: str
    limit_bytes: int


@dataclass
class FileEntry:
    name: str
    path: str  # root 相对路径(posix 风格)
    kind: str  # "dir" | "file"
    size: int
    mtime: float
    resource_id: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "path": self.path,
            "kind": self.kind,
            "size": self.size,
            "mtime": self.mtime,
            "resource_id": self.resource_id,
        }
