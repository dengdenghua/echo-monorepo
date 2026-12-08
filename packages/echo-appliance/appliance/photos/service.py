"""Safe NAS photo projection with an isolated Agent semantic-index adapter.

The appliance owns filesystem trust, plan drift detection and job lifecycle.
Agent owns the expensive CLIP/face implementation and SQLite schema.  This
keeps Echo from copying model code while ensuring Agent never gets an
unfiltered view that includes recycle-bin contents, upload internals or links.
"""

from __future__ import annotations

import contextlib
import json
import stat
import threading
import time
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from appliance.photos.adapter import (
    _HEIF_PLUGIN_AVAILABLE,
    _HEIF_PLUGIN_LOCK,
    _IMAGE_RECORD_TABLES,
    _INTERNAL_NAMES,
    DEFAULT_INDEX_MAX_FILES,
    DEFAULT_SCAN_MAX_FILES,
    HEIF_EXTENSIONS,
    IMAGE_EXTENSIONS,
    IMAGE_MEDIA_TYPES,
    MAX_SOURCE_BYTES,
    PHOTO_INDEX_SCHEMA,
    PHOTO_LIBRARY_SCHEMA,
    PHOTO_SEARCH_SCHEMA,
    PHOTO_STATUS_SCHEMA,
    SCAN_CACHE_SECONDS,
    AgentImageIndexAdapter,
    ImageIndexBackend,
    OpenedPhoto,
    PhotoFile,
    PhotoIndexConflict,
    PhotoPathError,
    PhotoScan,
    _accepts_keyword,
    _ensure_heif_opener,
)
from appliance.photos.index_jobs import (
    build_index_plan,
    cancel_index as _cancel_index_job,
    index_outcome,
    load_job_with_lease,
    pause_index as _pause_index_job,
    receipt_for_job,
    refresh_job,
    resume_index as _resume_index_job,
    run_index as _run_index_job,
    run_index_owned as _run_index_owned_job,
    start_index as _start_index_job,
    start_index_claimed as _start_index_claimed_job,
    start_index_worker as _start_index_worker_job,
    supports_empty_cleanup,
    supports_pause,
)
from appliance.photos.job_store import PhotoJobStore, idle_job
from appliance.photos.scanner import (
    generate_thumbnail,
    is_internal_name,
    open_image,
    read_cleanup_record_count,
    read_db_revision,
    read_index_counts,
    read_photo_metadata,
    safe_image_path,
    scan_uncached,
    validated_image_parts,
)
from echo_runtime.resource_identity import photo_library_id, photo_source


class PhotoLibraryService:
    def __init__(
        self,
        root: str | Path,
        data_dir: str | Path,
        *,
        backend: ImageIndexBackend | None = None,
        scan_max_files: int = DEFAULT_SCAN_MAX_FILES,
        index_max_files: int = DEFAULT_INDEX_MAX_FILES,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self.root = Path(root).expanduser().resolve()
        if not self.root.is_dir():
            raise OSError(f"NAS root is not a directory: {self.root}")
        # The source id is derived from the canonical library root, matching
        # the Agent image-library identity without publishing the host path.
        self.library_id = photo_library_id(self.root)
        root_info = self.root.stat()
        self._root_identity = (root_info.st_dev, root_info.st_ino)
        data_root = Path(data_dir).expanduser().resolve()
        self.index_dir = data_root / "media"
        if self.index_dir.is_symlink():
            raise OSError("photo index directory must not be a symbolic link")
        self.index_dir.mkdir(parents=True, exist_ok=True)
        index_info = self.index_dir.lstat()
        if not stat.S_ISDIR(index_info.st_mode) or stat.S_ISLNK(index_info.st_mode):
            raise OSError("photo index directory is not a safe directory")
        with contextlib.suppress(OSError):
            self.index_dir.chmod(0o700)
        self.db_path = self.index_dir / "image_index.db"
        self._backend = backend or AgentImageIndexAdapter()
        self._scan_max_files = max(1, min(int(scan_max_files), 100_000))
        self._index_max_files = max(1, min(int(index_max_files), self._scan_max_files))
        self._clock = clock
        self._lock = threading.RLock()
        self._scan_lock = threading.RLock()
        self._scan_cache: tuple[float, PhotoScan] | None = None
        self._job_store = PhotoJobStore(self.index_dir)
        self._job = idle_job()
        self._job_lease: Any = None
        self._job_busy = False
        self._unpersisted_job: dict[str, Any] | None = None
        self._worker: threading.Thread | None = None
        self._cancel_event: threading.Event | None = None
        self._pause_event: threading.Event | None = None
        self._worker_job_id: str | None = None
        self._refresh_job()

    def _receipt_for_job(self, job: dict[str, Any]) -> dict[str, Any] | None:
        return receipt_for_job(self, job)

    @staticmethod
    def _index_outcome(
        result: dict[str, Any], *, include_faces: bool
    ) -> tuple[str, dict[str, Any] | None, str | None]:
        return index_outcome(result, include_faces=include_faces)

    def _load_job_with_lease(self) -> None:
        load_job_with_lease(self)

    def _refresh_job(self) -> None:
        refresh_job(self)

    @staticmethod
    def _is_internal(name: str) -> bool:
        return is_internal_name(name)

    def scan(
        self,
        *,
        fresh: bool = False,
        path_visible: Callable[[str], bool] | None = None,
    ) -> PhotoScan:
        now = time.monotonic()
        with self._scan_lock:
            if (
                path_visible is None
                and not fresh
                and self._scan_cache is not None
                and now - self._scan_cache[0] <= SCAN_CACHE_SECONDS
            ):
                return self._scan_cache[1]
            scan = self._scan_uncached(path_visible=path_visible)
            if path_visible is None:
                self._scan_cache = (time.monotonic(), scan)
            return scan

    def invalidate_scan_cache(self) -> None:
        """Make a newly committed backup visible without forcing an inline scan."""
        with self._scan_lock:
            self._scan_cache = None

    def _scan_uncached(
        self,
        *,
        path_visible: Callable[[str], bool] | None = None,
    ) -> PhotoScan:
        return scan_uncached(self, path_visible=path_visible)

    def _safe_image_path(self, relative: str) -> Path:
        return safe_image_path(self, relative)

    def _validated_image_parts(self, relative: str) -> tuple[str, ...]:
        return validated_image_parts(relative)

    def _open_image(self, relative: str) -> OpenedPhoto:
        return open_image(self, relative)

    def _metadata(self, paths: Sequence[str]) -> dict[str, dict[str, Any]]:
        return read_photo_metadata(self, paths)

    def library(
        self,
        *,
        offset: int = 0,
        limit: int = 120,
        search: str | None = None,
        path_visible: Callable[[str], bool] | None = None,
    ) -> dict[str, Any]:
        scan = self.scan(path_visible=path_visible)
        files = [item for item in scan.files if path_visible is None or path_visible(item.path)]
        needle = (search or "").strip().casefold()
        if needle:
            files = [item for item in files if needle in item.path.casefold()]
        offset = max(0, int(offset))
        limit = max(1, min(int(limit), 500))
        page = files[offset : offset + limit]
        metadata = self._metadata([item.path for item in page])
        return {
            "schema": PHOTO_LIBRARY_SCHEMA,
            "source": photo_source(self.library_id, revision=scan.fingerprint),
            "total": len(files),
            "offset": offset,
            "limit": limit,
            "scanTruncated": scan.truncated,
            "scanErrors": scan.errors,
            "unsafeLinksSkipped": scan.unsafe_links,
            "items": [
                item.to_dict(metadata.get(item.path), source_id=self.library_id) for item in page
            ],
        }

    def thumbnail(
        self,
        relative: str,
        *,
        size: int = 320,
        if_none_match: str | None = None,
    ) -> tuple[bytes | None, str, str]:
        return generate_thumbnail(
            self, relative, size=size, if_none_match=if_none_match
        )

    def original(self, relative: str) -> OpenedPhoto:
        return self._open_image(relative)

    def _db_revision(self) -> dict[str, Any]:
        return read_db_revision(self)

    def _index_counts(self, paths: Sequence[str] | None = None) -> dict[str, Any]:
        return read_index_counts(self, paths)

    def _cleanup_record_count(self) -> int | None:
        return read_cleanup_record_count(self)

    def _supports_empty_cleanup(self) -> bool:
        return supports_empty_cleanup(self)

    def plan_index(
        self, *, include_faces: bool = False, _include_active_job: bool = True
    ) -> dict[str, Any]:
        return build_index_plan(
            self,
            include_faces=include_faces,
            _include_active_job=_include_active_job,
        )

    def _job_view(self) -> dict[str, Any]:
        self._refresh_job()
        with self._lock:
            return json.loads(json.dumps(self._job))

    def _readiness(self) -> dict[str, Any]:
        probe = getattr(self._backend, "readiness", None)
        if callable(probe):
            return probe()
        # Preserve the small injected-backend contract used by integrations.
        # Only the production Agent adapter claims detailed dependency checks.
        available = bool(self._backend.available())
        capability = {
            "available": available,
            "state": "dependencies-ready" if available else "unavailable",
            "missingDependencies": [],
            "modelsLoaded": False,
        }
        return {
            "schema": "echo.photos.readiness.v1",
            "browseAvailable": True,
            "previewAvailable": True,
            "semantic": dict(capability),
            "faces": dict(capability),
            "modelDownloadMayBeRequired": False,
        }

    def status(
        self,
        *,
        path_visible: Callable[[str], bool] | None = None,
    ) -> dict[str, Any]:
        scan = self.scan(path_visible=path_visible)
        files = [item for item in scan.files if path_visible is None or path_visible(item.path)]
        revision = self._db_revision()
        readiness = self._readiness()
        return {
            "schema": PHOTO_STATUS_SCHEMA,
            "source": photo_source(self.library_id, revision=scan.fingerprint),
            "library": {
                "imageCount": len(files),
                "scanTruncated": scan.truncated,
                "unsafeLinksSkipped": scan.unsafe_links,
                "scanErrors": scan.errors,
            },
            "index": {
                "canManage": path_visible is None,
                "backendAvailable": readiness["semantic"]["available"],
                "cleanupAvailable": (
                    path_visible is None
                    and not scan.files
                    and not scan.errors
                    and not scan.truncated
                    and bool(self._cleanup_record_count())
                    and self._supports_empty_cleanup()
                ),
                "readiness": readiness,
                "databaseExists": revision["exists"],
                "maxFiles": self._index_max_files,
                **self._index_counts(
                    None if path_visible is None else [item.path for item in files]
                ),
            },
            "job": self._job_view() if path_visible is None else idle_job(),
        }

    def search(
        self,
        query: str,
        *,
        limit: int = 24,
        path_visible: Callable[[str], bool] | None = None,
    ) -> dict[str, Any]:
        query = query.strip()
        if not query:
            raise ValueError("search query is required")
        limit = max(1, min(int(limit), 50))
        scan = self.scan(path_visible=path_visible)
        safe = {
            item.path: item
            for item in scan.files
            if path_visible is None or path_visible(item.path)
        }
        semantic: list[dict[str, Any]] | None = None
        if self._db_revision()["exists"] and self._backend.available():
            if path_visible is None:
                semantic = self._backend.search_by_text(
                    query, top_k=limit * 2, db_path=self.db_path
                )
            else:
                scoped_search = getattr(self._backend, "search_by_text_in_paths", None)
                # Old backends cannot guarantee scoped ranking. Use the existing
                # filename fallback rather than silently truncate the member's set.
                if safe and callable(scoped_search):
                    semantic = scoped_search(
                        query,
                        top_k=limit * 2,
                        db_path=self.db_path,
                        allowed_paths=tuple(safe),
                    )
        results: list[tuple[PhotoFile, float | None]] = []
        if semantic:
            seen: set[str] = set()
            for raw in semantic:
                path = str(raw.get("path") or "")
                item = safe.get(path)
                if item is None or path in seen:
                    continue
                seen.add(path)
                try:
                    score = float(raw.get("score"))
                except (TypeError, ValueError):
                    score = None
                results.append((item, score))
                if len(results) >= limit:
                    break
            mode = "semantic"
        else:
            needle = query.casefold()
            results = [
                (item, None)
                for item in scan.files
                if (path_visible is None or path_visible(item.path))
                and needle in item.path.casefold()
            ][:limit]
            mode = "filename"
        metadata = self._metadata([item.path for item, _ in results])
        return {
            "schema": PHOTO_SEARCH_SCHEMA,
            "source": photo_source(self.library_id, revision=scan.fingerprint),
            "query": query,
            "mode": mode,
            "total": len(results),
            "items": [
                {
                    **item.to_dict(metadata.get(item.path), source_id=self.library_id),
                    "score": score,
                }
                for item, score in results
            ],
        }

    def start_index(
        self,
        *,
        plan_id: str,
        include_faces: bool,
        on_complete: Callable[[dict[str, Any]], None] | None = None,
    ) -> dict[str, Any]:
        return _start_index_job(
            self,
            plan_id=plan_id,
            include_faces=include_faces,
            on_complete=on_complete,
        )

    def _start_index_claimed(
        self,
        *,
        plan_id: str,
        include_faces: bool,
        on_complete: Callable[[dict[str, Any]], None] | None,
    ) -> dict[str, Any]:
        return _start_index_claimed_job(
            self,
            plan_id=plan_id,
            include_faces=include_faces,
            on_complete=on_complete,
        )

    def _start_index_worker(
        self,
        safe_paths: Sequence[str],
        include_faces: bool,
        on_complete: Callable[[dict[str, Any]], None] | None,
    ) -> None:
        _start_index_worker_job(self, safe_paths, include_faces, on_complete)

    def _supports_pause(self) -> bool:
        return supports_pause(self)

    def pause_index(self, job_id: str) -> dict[str, Any]:
        """Request a safe checkpoint pause without discarding the old index."""
        return _pause_index_job(self, job_id)

    def resume_index(
        self,
        job_id: str,
        *,
        on_complete: Callable[[dict[str, Any]], None] | None = None,
    ) -> dict[str, Any]:
        """Resume a paused job by rebuilding from its last committed snapshot."""
        return _resume_index_job(self, job_id, on_complete=on_complete)

    def cancel_index(self, job_id: str) -> dict[str, Any]:
        """Request cooperative cancellation of exactly this process-owned job."""
        return _cancel_index_job(self, job_id)

    def _run_index(
        self,
        safe_paths: Sequence[str],
        include_faces: bool,
        on_complete: Callable[[dict[str, Any]], None] | None,
    ) -> None:
        _run_index_job(self, safe_paths, include_faces, on_complete)

    def _run_index_owned(
        self,
        safe_paths: Sequence[str],
        include_faces: bool,
        on_complete: Callable[[dict[str, Any]], None] | None,
    ) -> None:
        _run_index_owned_job(self, safe_paths, include_faces, on_complete)

    def wait_for_idle(self, timeout: float = 5.0) -> dict[str, Any]:
        """Test/deployment helper; the HTTP API never blocks on model work."""
        with self._lock:
            worker = self._worker
        if worker is not None:
            worker.join(timeout=max(0.0, timeout))
        return self._job_view()


__all__ = [
    "AgentImageIndexAdapter",
    "DEFAULT_INDEX_MAX_FILES",
    "IMAGE_EXTENSIONS",
    "IMAGE_MEDIA_TYPES",
    "OpenedPhoto",
    "PhotoIndexConflict",
    "PhotoLibraryService",
    "PhotoPathError",
]
