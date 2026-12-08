"""Shared constants, schemas, protocol helpers, and path validation for Device Sync."""

from __future__ import annotations

import hashlib
import re
from pathlib import PurePosixPath
from typing import Any, Literal

from pydantic import BaseModel, Field

from appliance.files.manager import DEFAULT_UPLOAD_CHUNK_BYTES

SYNC_SCHEMA = "echo.device-sync.v1"
SYNC_PROTOCOL_VERSION = 1
SYNC_VERSION_HEADER = "X-Echo-Sync-Version"
SYNC_DB_FILENAME = "device-sync.db"
SYNC_ROOT = "Mobile Uploads"
SYNC_SCOPES = frozenset({"photos", "files"})
MAX_CHANGE_PAGE = 500
MAX_PATH_DEPTH = 12
MAX_PATH_LENGTH = 1_024
MAX_SEGMENT_LENGTH = 180
_ASSET_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$")
_SHA256 = re.compile(r"^[0-9a-f]{64}$")
_DEVICE_FOLDER = re.compile(r"[^A-Za-z0-9._-]+")
_PHOTO_EXTENSIONS = frozenset(
    {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".heic", ".heif"}
)
_RESERVED_NAMES = frozenset({".echo-trash", ".echo-upload-sessions"})


def _protocol_fields() -> dict[str, Any]:
    """Return the stable capability contract exposed to device clients."""

    return {
        "schema": SYNC_SCHEMA,
        "protocolVersion": SYNC_PROTOCOL_VERSION,
        "minimumClientProtocolVersion": SYNC_PROTOCOL_VERSION,
        "capabilities": {
            "resumableUpload": True,
            "sha256Verification": True,
            "conflictPolicy": "keep-both",
            "ownDeviceCursor": True,
            "maxChunkBytes": DEFAULT_UPLOAD_CHUNK_BYTES,
            "maxChangePage": MAX_CHANGE_PAGE,
        },
    }


class SyncError(RuntimeError):
    def __init__(self, status_code: int, detail: str | dict[str, Any]) -> None:
        super().__init__(str(detail))
        self.status_code = status_code
        self.detail = detail


class _AssetBody(BaseModel):
    asset_id: str = Field(alias="assetId")
    scope: Literal["photos", "files"]
    path: str
    size: int = Field(ge=0)
    sha256: str
    modified_at: int | None = Field(default=None, alias="modifiedAt")


def _scope_action(scope: str, enabled: bool) -> str:
    return f"device-sync.{scope}.{'enable' if enabled else 'disable'}"


def _device_folder(device_id: str) -> str:
    readable = _DEVICE_FOLDER.sub("-", device_id).strip("-._")[:48] or "device"
    suffix = hashlib.sha256(device_id.encode("utf-8")).hexdigest()[:8]
    return f"{readable}-{suffix}"


def _normalized_source_path(raw: str, scope: str) -> str:
    if (
        not isinstance(raw, str)
        or not raw
        or len(raw) > MAX_PATH_LENGTH
        or "\x00" in raw
        or "\\" in raw
        or any(ord(character) < 32 or ord(character) == 127 for character in raw)
    ):
        raise SyncError(422, "invalid sync path")
    pure = PurePosixPath(raw)
    parts = pure.parts
    if (
        pure.is_absolute()
        or not parts
        or len(parts) > MAX_PATH_DEPTH
        or any(part in {"", ".", ".."} for part in parts)
        or any(len(part) > MAX_SEGMENT_LENGTH for part in parts)
        or any(part in _RESERVED_NAMES or part.startswith(".echo-") for part in parts)
    ):
        raise SyncError(422, "invalid sync path")
    normalized = "/".join(parts)
    if (
        scope == "photos"
        and PurePosixPath(normalized).suffix.casefold() not in _PHOTO_EXTENSIONS
    ):
        raise SyncError(422, "unsupported photo format")
    return normalized


def _validate_manifest(
    *, asset_id: str, scope: str, path: str, size: int, sha256: str
) -> tuple[str, str]:
    if _ASSET_ID.fullmatch(asset_id) is None:
        raise SyncError(422, "invalid asset id")
    if scope not in SYNC_SCOPES:
        raise SyncError(422, "invalid sync scope")
    digest = sha256.strip().lower()
    if _SHA256.fullmatch(digest) is None:
        raise SyncError(422, "invalid SHA-256")
    if not isinstance(size, int) or isinstance(size, bool) or size < 0:
        raise SyncError(422, "invalid asset size")
    return _normalized_source_path(path, scope), digest


def _session_payload(
    *, decision: str, session: dict[str, Any] | None, target: str, conflict: bool
) -> dict[str, Any]:
    return {
        **_protocol_fields(),
        "decision": decision,
        "target": target,
        "conflict": conflict,
        "session": session,
    }
