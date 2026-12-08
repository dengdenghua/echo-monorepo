"""Shared models, exceptions, constants, and Agent semantic-index adapter for Echo Photos."""

from __future__ import annotations

import hashlib
import inspect
import os
import stat
import threading
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any, BinaryIO, Protocol

from appliance.agent_api.images import (
    agent_image_index_readiness,
    load_agent_image_index_module,
    search_agent_image_index,
)
from appliance.photos.safe_file import (
    is_link_or_reparse,
    open_safe_photo,
    safe_file_access_available,
)
from echo_runtime.resource_identity import PhotoAssetReference, photo_asset_reference

PHOTO_INDEX_SCHEMA = "echo.photos.index-plan.v1"
PHOTO_LIBRARY_SCHEMA = "echo.photos.library.v1"
PHOTO_STATUS_SCHEMA = "echo.photos.status.v1"
PHOTO_SEARCH_SCHEMA = "echo.photos.search.v1"
DEFAULT_INDEX_MAX_FILES = 4_000
DEFAULT_SCAN_MAX_FILES = 20_000
SCAN_CACHE_SECONDS = 2.0
MAX_SOURCE_BYTES = 256 * 1024 * 1024
HEIF_EXTENSIONS = frozenset({".heic", ".heif"})
IMAGE_EXTENSIONS = frozenset(
    {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tiff", ".tif", *HEIF_EXTENSIONS}
)
IMAGE_MEDIA_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".gif": "image/gif",
    ".tiff": "image/tiff",
    ".tif": "image/tiff",
    ".heic": "image/heic",
    ".heif": "image/heif",
}
_HEIF_PLUGIN_LOCK = threading.Lock()
_HEIF_PLUGIN_AVAILABLE: bool | None = None
_INTERNAL_NAMES = frozenset({".echo-trash", ".echo-upload-sessions"})
_IMAGE_RECORD_TABLES = (
    "image_clip",
    "image_faces",
    "image_meta",
    "image_tags",
    "image_ocr",
    "image_hashes",
    "image_quality",
    "image_fingerprints",
    "image_face_sources",
)


class PhotoPathError(ValueError):
    """A requested photo path is unsafe or outside the NAS root."""


class PhotoIndexConflict(RuntimeError):
    """The index plan changed or another index job already owns the worker."""

    def __init__(self, message: str, *, code: str = "photo_index_conflict") -> None:
        super().__init__(message)
        self.code = code


def _ensure_heif_opener() -> bool:
    """Register the bounded HEIF decoder lazily, without breaking JPEG-only recovery."""
    global _HEIF_PLUGIN_AVAILABLE
    if _HEIF_PLUGIN_AVAILABLE is not None:
        return _HEIF_PLUGIN_AVAILABLE
    with _HEIF_PLUGIN_LOCK:
        if _HEIF_PLUGIN_AVAILABLE is not None:
            return _HEIF_PLUGIN_AVAILABLE
        try:
            from pillow_heif import register_heif_opener

            # Embedded thumbnails are not used by Echo. Disabling them avoids
            # decoding a second untrusted image that will never be returned.
            register_heif_opener(thumbnails=False)
        except (ImportError, OSError, RuntimeError):
            _HEIF_PLUGIN_AVAILABLE = False
        else:
            _HEIF_PLUGIN_AVAILABLE = True
        return _HEIF_PLUGIN_AVAILABLE


def _accepts_keyword(function: Any, name: str) -> bool:
    """Require an explicit protocol parameter; **kwargs alone proves nothing."""
    try:
        parameter = inspect.signature(function).parameters.get(name)
    except (TypeError, ValueError):
        return False
    return parameter is not None and parameter.kind in {
        inspect.Parameter.POSITIONAL_OR_KEYWORD,
        inspect.Parameter.KEYWORD_ONLY,
    }


@dataclass(frozen=True)
class OpenedPhoto:
    stream: BinaryIO
    media_type: str
    size: int
    mtime_ns: int


@dataclass(frozen=True)
class PhotoFile:
    path: str
    name: str
    size: int
    mtime: float
    mtime_ns: int
    file_type: str

    def to_dict(
        self,
        metadata: dict[str, Any] | None = None,
        *,
        source_id: str | None = None,
    ) -> dict[str, Any]:
        meta = metadata or {}
        result = {
            "path": self.path,
            "name": self.name,
            "size": self.size,
            "mtime": self.mtime,
            "fileType": self.file_type,
            "width": meta.get("width"),
            "height": meta.get("height"),
            "capturedAt": meta.get("capturedAt") or None,
            "location": meta.get("location") or None,
            "indexed": bool(meta),
        }
        if source_id:
            reference: PhotoAssetReference = photo_asset_reference(
                source_id,
                self.path,
                size=self.size,
                mtime_ns=self.mtime_ns,
            )
            result.update(reference.to_dict())
        return result


@dataclass(frozen=True)
class PhotoScan:
    files: tuple[PhotoFile, ...]
    unsafe_links: int
    truncated: bool
    errors: int = 0
    root_identity: tuple[int, int] | None = None

    @property
    def fingerprint(self) -> str:
        digest = hashlib.sha256()
        for item in self.files[:DEFAULT_INDEX_MAX_FILES]:
            digest.update(item.path.encode("utf-8", errors="surrogatepass"))
            digest.update(b"\0")
            digest.update(str(item.size).encode("ascii"))
            digest.update(b"\0")
            digest.update(str(item.mtime_ns).encode("ascii"))
            digest.update(b"\n")
        digest.update(f"unsafe={self.unsafe_links};truncated={int(self.truncated)}".encode())
        digest.update(f";errors={self.errors};root={self.root_identity}".encode())
        return digest.hexdigest()


class ImageIndexBackend(Protocol):
    def available(self) -> bool: ...

    def build_index(
        self,
        root: Path,
        db_path: Path,
        image_paths: Sequence[str],
        *,
        include_faces: bool,
        max_files: int,
    ) -> dict[str, Any]: ...

    def search_by_text(
        self,
        query: str,
        *,
        top_k: int,
        db_path: Path,
    ) -> list[dict[str, Any]] | None: ...


class AgentImageIndexAdapter:
    """Narrow compatibility layer around Agent's local image index.

    Current Agent releases discover files internally.  Echo temporarily swaps
    only that iterator while holding a process-wide lock, so the reused model
    code receives the appliance-vetted immutable path list.  If Agent changes
    this seam, the adapter fails closed instead of falling back to an unsafe
    recursive scan.
    """

    _adapter_lock = threading.RLock()

    def _module(self):
        return load_agent_image_index_module()

    def available(self) -> bool:
        return bool(self.readiness()["semantic"]["available"])

    @staticmethod
    def _safe_file_access_available() -> bool:
        return safe_file_access_available()

    def readiness(self) -> dict[str, Any]:
        readiness = agent_image_index_readiness(self._module())
        if not self._safe_file_access_available():
            # The appliance adapter intentionally requires descriptor-relative,
            # no-follow reads. Do not advertise PIL alone as a working preview.
            readiness["previewAvailable"] = False
            readiness["modelDownloadMayBeRequired"] = False
            for name in ("semantic", "faces"):
                capability = readiness[name]
                capability["available"] = False
                capability["modelsLoaded"] = False
                if capability["state"] != "disabled":
                    capability["state"] = "unavailable"
                capability["missingDependencies"].append("secure-file-access")
        return readiness

    def build_index(
        self,
        root: Path,
        db_path: Path,
        image_paths: Sequence[str],
        *,
        include_faces: bool,
        max_files: int,
        job_id: str | None = None,
        plan_id: str | None = None,
        should_cancel: Callable[[], bool] | None = None,
        should_pause: Callable[[], bool] | None = None,
        empty_only: bool = False,
    ) -> dict[str, Any]:
        if empty_only:
            if image_paths or not self.supports_empty_cleanup():
                return {"ok": False, "error": "empty_index_cleanup_unavailable"}
        else:
            readiness = self.readiness()
            if not readiness["semantic"]["available"]:
                return {"ok": False, "error": "agent_image_index_unavailable"}
            if include_faces and not readiness["faces"]["available"]:
                return {"ok": False, "error": "face_dependencies_unavailable"}
        module = self._module()
        if module is None or not callable(getattr(module, "build_index", None)):
            return {"ok": False, "error": "agent_image_index_unavailable"}
        original_iterator = getattr(module, "_iter_images", None)
        original_loader = getattr(module, "_load_image", None)
        original_mtime = getattr(module, "_mtime", None)
        if not all(callable(item) for item in (original_iterator, original_loader, original_mtime)):
            return {"ok": False, "error": "agent_image_index_incompatible"}
        bounded = tuple(str(item) for item in image_paths[: max(1, int(max_files))])
        allowed = frozenset(bounded)
        safe_root = Path(os.path.abspath(root))
        owner_thread = threading.get_ident()
        observed_mtimes: dict[str, float] = {}

        def vetted_relative(raw_path: str | Path) -> str | None:
            candidate = Path(raw_path)
            try:
                relative = candidate.relative_to(safe_root).as_posix()
            except ValueError:
                return None
            return relative if relative in allowed else None

        def vetted_iterator(scan_root: Path, max_files: int = DEFAULT_INDEX_MAX_FILES):
            candidate_root = Path(os.path.abspath(scan_root))
            if candidate_root != safe_root:
                if threading.get_ident() == owner_thread:
                    return []
                return original_iterator(scan_root, max_files=max_files)
            return [safe_root.joinpath(*PurePosixPath(item).parts) for item in bounded[:max_files]]

        def vetted_loader(raw_path: str | Path):
            relative = vetted_relative(raw_path)
            if relative is None:
                if threading.get_ident() == owner_thread:
                    return None
                return original_loader(raw_path)
            parts = PurePosixPath(relative).parts
            try:
                from PIL import Image

                if Path(parts[-1]).suffix.lower() in HEIF_EXTENSIONS and not _ensure_heif_opener():
                    return None
                source, info = open_safe_photo(safe_root, parts, max_bytes=MAX_SOURCE_BYTES)
                with source, Image.open(source) as opened:
                    if opened.width * opened.height > 100_000_000:
                        return None
                    image = opened.convert("RGB")
                observed_mtimes[str(Path(raw_path))] = info.st_mtime
                return image
            except (ImportError, OSError, ValueError):
                return None

        def vetted_mtime(raw_path: str | Path) -> float:
            if vetted_relative(raw_path) is None:
                if threading.get_ident() == owner_thread:
                    return 0.0
                return original_mtime(raw_path)
            return observed_mtimes.get(str(Path(raw_path)), 0.0)

        with self._adapter_lock:
            module._iter_images = vetted_iterator
            module._load_image = vetted_loader
            module._mtime = vetted_mtime
            try:
                optional = {
                    name: value
                    for name, value in {
                        "job_id": job_id,
                        "plan_id": plan_id,
                        "should_cancel": should_cancel,
                        "should_pause": should_pause,
                        "empty_only": empty_only,
                    }.items()
                    if _accepts_keyword(module.build_index, name)
                }
                result = module.build_index(
                    root,
                    db_path=db_path,
                    include_faces=include_faces,
                    max_files=max_files,
                    **optional,
                )
            finally:
                module._iter_images = original_iterator
                module._load_image = original_loader
                module._mtime = original_mtime
        return result if isinstance(result, dict) else {"ok": False, "error": "invalid_result"}

    def supports_cancellation(self) -> bool:
        module = self._module()
        return _accepts_keyword(getattr(module, "build_index", None), "should_cancel")

    def supports_pause(self) -> bool:
        module = self._module()
        return _accepts_keyword(getattr(module, "build_index", None), "should_pause")

    def supports_empty_cleanup(self) -> bool:
        # An old backend may ignore an empty iterator or load models first.
        # Only the explicit transactional protocol can authorize cleanup.
        module = self._module()
        return all(
            _accepts_keyword(getattr(module, "build_index", None), name)
            for name in ("empty_only", "job_id", "plan_id", "should_cancel")
        ) and callable(getattr(module, "index_job_receipt", None))

    def index_job_receipt(
        self,
        root: Path,
        *,
        db_path: Path,
        job_id: str,
        plan_id: str,
        include_faces: bool,
    ) -> dict[str, Any] | None:
        # Receipt reads do not need models or a writable schema initializer.
        # An old module has no recovery evidence and must remain compatible.
        try:
            info = db_path.lstat()
            if is_link_or_reparse(info) or not stat.S_ISREG(info.st_mode):
                return None
            reader = getattr(self._module(), "index_job_receipt", None)
            if not callable(reader) or not all(
                _accepts_keyword(reader, name)
                for name in ("db_path", "job_id", "plan_id", "include_faces")
            ):
                return None
            result = reader(
                root, db_path=db_path, job_id=job_id, plan_id=plan_id, include_faces=include_faces
            )
        except Exception:  # noqa: BLE001 — unreadable evidence cannot prove a commit
            return None
        return result if isinstance(result, dict) and result.get("ok") is True else None

    def search_by_text(
        self,
        query: str,
        *,
        top_k: int,
        db_path: Path,
    ) -> list[dict[str, Any]] | None:
        if not self.available():
            return None
        return search_agent_image_index(self._module(), query, top_k=top_k, db_path=db_path)

    def search_by_text_in_paths(
        self,
        query: str,
        *,
        top_k: int,
        db_path: Path,
        allowed_paths: Sequence[str],
    ) -> list[dict[str, Any]] | None:
        if not self.available():
            return None
        return search_agent_image_index(
            self._module(), query, top_k=top_k, db_path=db_path, allowed_paths=allowed_paths
        )
