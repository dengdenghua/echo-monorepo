"""Index planning, job lease lifecycle, and background worker orchestration."""

from __future__ import annotations

import contextlib
import hashlib
import json
import secrets
import stat
import threading
from collections.abc import Callable, Sequence
from typing import TYPE_CHECKING, Any

from appliance.photos.adapter import (
    PHOTO_INDEX_SCHEMA,
    PhotoIndexConflict,
    _accepts_keyword,
)
from appliance.photos.job_store import idle_job
from appliance.photos.safe_file import is_link_or_reparse
from echo_runtime.resource_identity import photo_source

if TYPE_CHECKING:
    from appliance.photos.service import PhotoLibraryService


def receipt_for_job(service: PhotoLibraryService, job: dict[str, Any]) -> dict[str, Any] | None:
    reader = getattr(service._backend, "index_job_receipt", None)
    if not callable(reader) or not job.get("jobId") or not job.get("planId"):
        return None
    if not all(
        _accepts_keyword(reader, name)
        for name in ("db_path", "job_id", "plan_id", "include_faces")
    ):
        return None
    try:
        if not service._db_revision()["exists"]:
            return None
        result = reader(
            service.root,
            db_path=service.db_path,
            job_id=job["jobId"],
            plan_id=job["planId"],
            include_faces=job["includeFaces"],
        )
    except Exception:  # noqa: BLE001 — no evidence, never infer successful indexing
        return None
    return result if isinstance(result, dict) and result.get("ok") is True else None


def index_outcome(
    result: dict[str, Any], *, include_faces: bool
) -> tuple[str, dict[str, Any] | None, str | None]:
    if result.get("paused") is True:
        return "paused", result, None
    # A committed success wins over a cancellation request arriving too late.
    if result.get("ok") is True:
        if include_faces and result.get("face_capable") is False:
            return "failed", {**result, "partial": True}, "face_model_unavailable"
        return "succeeded", result, None
    if result.get("cancelled") is True:
        return "cancelled", result, "index_cancelled"
    if include_faces and result.get("face_capable") is False:
        return "failed", None, "face_model_unavailable"
    return "failed", None, str(result.get("error") or "index_build_failed")[:160]


def load_job_with_lease(service: PhotoLibraryService) -> None:
    observed = service._job_store.load()
    if service._unpersisted_job is not None and observed == service._unpersisted_job:
        return
    service._unpersisted_job = None
    if observed["state"] in {"running", "pausing", "cancelling"}:
        receipt = service._receipt_for_job(observed)
        state, result, error = (
            service._index_outcome(receipt, include_faces=observed["includeFaces"])
            if receipt is not None
            else ("failed", None, "service_restart_interrupted")
        )
        observed = service._job_store.save(
            {
                **observed,
                "state": state,
                "completedAt": service._clock(),
                "result": result,
                "error": error,
            }
        )
    service._job = observed


def refresh_job(service: PhotoLibraryService) -> None:
    with service._lock:
        if service._job_lease is not None:
            return
        lease = None
        try:
            lease = service._job_store.try_lease()
            service._job_busy = lease is None
            if lease is None:
                # Another process owns the writer; reading its atomic
                # journal must never mark its live task as interrupted.
                service._job = service._job_store.load()
            else:
                service._load_job_with_lease()
        except (OSError, ValueError):
            service._job = {**idle_job(), "state": "failed", "error": "job_state_unreadable"}
            service._job_busy = True
        finally:
            if lease is not None:
                lease.release()


def supports_empty_cleanup(service: PhotoLibraryService) -> bool:
    supported = getattr(service._backend, "supports_empty_cleanup", None)
    if not callable(supported) or not _accepts_keyword(service._backend.build_index, "empty_only"):
        return False
    try:
        return bool(supported())
    except Exception:  # noqa: BLE001 — do not infer capability from an unavailable adapter
        return False


def supports_pause(service: PhotoLibraryService) -> bool:
    supported = getattr(service._backend, "supports_pause", None)
    capable = _accepts_keyword(service._backend.build_index, "should_pause")
    if capable and callable(supported):
        try:
            capable = bool(supported())
        except Exception:  # noqa: BLE001 - unavailable protocol cannot promise a pause
            capable = False
    return capable


def build_index_plan(
    service: PhotoLibraryService,
    *,
    include_faces: bool = False,
    _include_active_job: bool = True,
) -> dict[str, Any]:
    service._refresh_job()
    scan = service.scan(fresh=True)
    with service._lock:
        running = _include_active_job and (
            service._job["state"] in {"running", "pausing", "paused", "cancelling"}
            or service._job_busy
        )
    blockers: list[dict[str, str]] = []
    warnings: list[dict[str, str]] = []
    records = service._cleanup_record_count() if not scan.files else 0
    cleanup_only = not scan.files and records is not None and records > 0
    include_faces = bool(include_faces) and not cleanup_only
    if scan.errors or (cleanup_only and scan.truncated):
        blockers.append(
            {
                "code": "PHOTO_SCAN_INCOMPLETE",
                "message": "无法完整读取图库，请检查存储连接和读取权限后重新预览；旧索引已保留",
            }
        )
    if not scan.files and not cleanup_only:
        blockers.append({"code": "NO_IMAGES", "message": "NAS 中还没有可索引的照片"})
    if records is None:
        blockers.append(
            {"code": "INDEX_UNREADABLE", "message": "无法读取现有索引，请检查索引数据库后重试"}
        )
    if cleanup_only:
        if not service._supports_empty_cleanup():
            blockers.append(
                {
                    "code": "EMPTY_INDEX_CLEANUP_UNAVAILABLE",
                    "message": "当前索引组件不支持安全清理空图库，请更新设备组件后重试",
                }
            )
        warnings.append(
            {
                "code": "EMPTY_LIBRARY_CLEANUP",
                "message": "图库已空，本次仅清除失效的图片索引和图片关联记录，保留人物名称、类别与适用库设置，不删除原图",
            }
        )
    readiness = service._readiness()
    semantic = readiness["semantic"]
    if not cleanup_only and not semantic["available"]:
        code = (
            "SEMANTIC_DISABLED"
            if semantic["state"] == "disabled"
            else "SEMANTIC_DEPENDENCIES_MISSING"
            if semantic["missingDependencies"]
            else "AGENT_INDEX_UNAVAILABLE"
        )
        blockers.append(
            {
                "code": code,
                "message": (
                    "智能图片索引已在设备配置中关闭"
                    if code == "SEMANTIC_DISABLED"
                    else "智能图片索引组件尚未就绪，照片浏览和文件名搜索仍可使用"
                ),
            }
        )
    if include_faces and not readiness["faces"]["available"]:
        blockers.append(
            {
                "code": "FACE_DEPENDENCIES_MISSING",
                "message": "人物分组组件尚未就绪，可关闭人物分组后建立语义索引",
            }
        )
    if not cleanup_only and (
        readiness["modelDownloadMayBeRequired"]
        or (
            include_faces
            and readiness["faces"]["available"]
            and not readiness["faces"]["modelsLoaded"]
        )
    ):
        warnings.append(
            {
                "code": "MODEL_DOWNLOAD_MAY_BE_REQUIRED",
                "message": "模型尚未在当前进程中加载，首次使用可能需要联网下载；加载失败会明确报告",
            }
        )
    if scan.unsafe_links:
        warnings.append(
            {
                "code": "UNSAFE_LINKS_PRESENT",
                "message": "已跳过图片符号链接，不会读取链接目标",
            }
        )
    if running:
        blockers.append({"code": "INDEX_RUNNING", "message": "智能索引正在建立"})
    current = service._db_revision()
    counts = service._index_counts()
    changes = [
        {
            "field": "indexedPhotos",
            "before": counts["indexed"],
            "after": min(len(scan.files), service._index_max_files),
        }
    ]
    if cleanup_only:
        changes.extend(
            [
                {"field": "faceRecords", "before": counts["faces"], "after": 0},
                {"field": "derivedRecords", "before": records, "after": 0},
            ]
        )
    else:
        changes.append({"field": "faceGrouping", "before": None, "after": bool(include_faces)})
    identity = {
        "schema": PHOTO_INDEX_SCHEMA,
        "operation": "build",
        "cleanupOnly": cleanup_only,
        "libraryFingerprint": scan.fingerprint,
        "imageCount": len(scan.files),
        "unsafeLinks": scan.unsafe_links,
        "scanTruncated": scan.truncated,
        "scanErrors": scan.errors,
        "maxFiles": service._index_max_files,
        "includeFaces": bool(include_faces),
        "current": current,
        "blockers": [item["code"] for item in blockers],
        "changes": changes,
    }
    canonical = json.dumps(identity, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    plan_id = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    return {
        **identity,
        "planId": plan_id,
        "source": photo_source(service.library_id, revision=scan.fingerprint),
        "ready": not blockers,
        "blockers": blockers,
        "warnings": warnings,
        "readiness": readiness,
        "requiresApproval": True,
        "approvalAction": "photos.index.build",
        "approvalTarget": plan_id,
    }


def start_index(
    service: PhotoLibraryService,
    *,
    plan_id: str,
    include_faces: bool,
    on_complete: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    with service._lock:
        if service._job_lease is not None:
            raise PhotoIndexConflict("photo index is already running")
        try:
            lease = service._job_store.try_lease()
        except OSError as exc:
            raise PhotoIndexConflict("photo index job lock is unavailable") from exc
        if lease is None:
            raise PhotoIndexConflict("photo index is already running")
        service._job_lease = lease
        try:
            service._job_busy = False
            try:
                service._load_job_with_lease()
            except (OSError, ValueError) as exc:
                raise PhotoIndexConflict("photo index job state is unavailable") from exc
            return service._start_index_claimed(
                plan_id=plan_id, include_faces=include_faces, on_complete=on_complete
            )
        except BaseException:
            service._job_lease = None
            lease.release()
            raise


def start_index_claimed(
    service: PhotoLibraryService,
    *,
    plan_id: str,
    include_faces: bool,
    on_complete: Callable[[dict[str, Any]], None] | None,
) -> dict[str, Any]:
    plan = service.plan_index(include_faces=include_faces)
    include_faces = plan["includeFaces"]
    if plan["planId"] != plan_id:
        raise PhotoIndexConflict("photo index plan changed; review again")
    if not plan["ready"]:
        raise PhotoIndexConflict("photo index is currently blocked")
    scan = service.scan(fresh=True)
    if scan.fingerprint != plan["libraryFingerprint"]:
        raise PhotoIndexConflict("photo library changed; review a new index plan")
    safe_paths = tuple(item.path for item in scan.files[: service._index_max_files])
    with service._lock:
        if service._job["state"] in {"running", "pausing", "paused", "cancelling"}:
            raise PhotoIndexConflict("photo index is already running")
        job_id = secrets.token_hex(12)
        pending_job = {
            "state": "running",
            "jobId": job_id,
            "planId": plan_id,
            "includeFaces": bool(include_faces),
            "cleanupOnly": plan["cleanupOnly"],
            "startedAt": service._clock(),
            "completedAt": None,
            "result": None,
            "error": None,
        }
        try:
            service._job = service._job_store.save(pending_job)
            service._unpersisted_job = None
        except (OSError, ValueError) as exc:
            service._job = {
                **pending_job,
                "state": "failed",
                "completedAt": service._clock(),
                "error": "job_state_unavailable",
            }
            with contextlib.suppress(OSError, ValueError):
                service._unpersisted_job = service._job_store.load()
            raise PhotoIndexConflict("photo index job state could not be saved") from exc
        service._cancel_event = threading.Event()
        service._pause_event = threading.Event()
        service._worker_job_id = job_id
        service._start_index_worker(safe_paths, include_faces, on_complete)
        return service._job_view()


def start_index_worker(
    service: PhotoLibraryService,
    safe_paths: Sequence[str],
    include_faces: bool,
    on_complete: Callable[[dict[str, Any]], None] | None,
) -> None:
    worker = threading.Thread(
        target=service._run_index,
        args=(safe_paths, include_faces, on_complete),
        name="echo-photo-index",
        daemon=True,
    )
    service._worker = worker
    try:
        worker.start()
    except RuntimeError as exc:
        service._cancel_event = None
        service._pause_event = None
        service._worker_job_id = None
        service._job = {
            **service._job,
            "state": "failed",
            "completedAt": service._clock(),
            "error": "index_worker_unavailable",
        }
        with contextlib.suppress(OSError, ValueError):
            service._job_store.save(service._job)
        raise PhotoIndexConflict("photo index worker could not start") from exc


def pause_index(service: PhotoLibraryService, job_id: str) -> dict[str, Any]:
    """Request a safe checkpoint pause without discarding the old index."""
    with service._lock:
        service._refresh_job()
        if service._job.get("jobId") != job_id:
            raise PhotoIndexConflict(
                "photo index job changed; refresh its status", code="photo_index_job_changed"
            )
        if service._job["state"] in {"succeeded", "failed", "cancelled", "paused"}:
            return service._job_view()
        if service._job["state"] == "pausing":
            return service._job_view()
        if service._job["state"] != "running":
            raise PhotoIndexConflict(
                "photo index job cannot be paused in its current state",
                code="photo_index_pause_unavailable",
            )
        if (
            service._job_lease is None
            or service._cancel_event is None
            or service._pause_event is None
            or service._worker_job_id != job_id
        ):
            raise PhotoIndexConflict(
                "photo index job belongs to another worker process",
                code="photo_index_not_owner",
            )
        if not service._supports_pause():
            raise PhotoIndexConflict(
                "photo index backend does not support safe pause",
                code="photo_index_pause_unavailable",
            )
        try:
            service._job = service._job_store.save({**service._job, "state": "pausing"})
        except (OSError, ValueError) as exc:
            raise PhotoIndexConflict(
                "photo index pause could not be saved",
                code="photo_index_job_state_unavailable",
            ) from exc
        service._pause_event.set()
        return service._job_view()


def resume_index(
    service: PhotoLibraryService,
    job_id: str,
    *,
    on_complete: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    """Resume a paused job by rebuilding from its last committed snapshot."""
    lease_acquired = False
    with service._lock:
        service._refresh_job()
        if service._job.get("jobId") != job_id:
            raise PhotoIndexConflict(
                "photo index job changed; refresh its status", code="photo_index_job_changed"
            )
        state = service._job["state"]
        if state in {"succeeded", "failed", "cancelled"}:
            return service._job_view()
        if state == "running":
            return service._job_view()
        if state != "paused":
            raise PhotoIndexConflict(
                "photo index job cannot be resumed in its current state",
                code="photo_index_resume_unavailable",
            )

        if service._job_lease is None:
            try:
                lease = service._job_store.try_lease()
            except OSError as exc:
                raise PhotoIndexConflict(
                    "photo index job lock is unavailable", code="photo_index_not_owner"
                ) from exc
            if lease is None:
                raise PhotoIndexConflict(
                    "photo index is already running", code="photo_index_not_owner"
                )
            service._job_lease = lease
            lease_acquired = True
            try:
                service._job_busy = False
                service._load_job_with_lease()
            except (OSError, ValueError) as exc:
                service._job_lease = None
                lease.release()
                raise PhotoIndexConflict(
                    "photo index job state is unavailable",
                    code="photo_index_job_state_unavailable",
                ) from exc
            if service._job.get("jobId") != job_id or service._job["state"] != "paused":
                service._job_lease = None
                lease.release()
                raise PhotoIndexConflict(
                    "photo index job changed; refresh its status",
                    code="photo_index_job_changed",
                )

        try:
            plan = service.plan_index(
                include_faces=bool(service._job["includeFaces"]),
                _include_active_job=False,
            )
            if plan["planId"] != service._job["planId"] or not plan["ready"]:
                raise PhotoIndexConflict(
                    "photo library or index dependencies changed; review a new plan",
                    code="photo_index_resume_unavailable",
                )
            scan = service.scan(fresh=True)
            if scan.fingerprint != plan["libraryFingerprint"]:
                raise PhotoIndexConflict(
                    "photo library changed; review a new index plan",
                    code="photo_index_resume_unavailable",
                )
            safe_paths = tuple(item.path for item in scan.files[: service._index_max_files])
            service._job = service._job_store.save(
                {
                    **service._job,
                    "state": "running",
                    "completedAt": None,
                    "result": None,
                    "error": None,
                }
            )
            service._cancel_event = threading.Event()
            service._pause_event = threading.Event()
            service._worker_job_id = job_id
            service._start_index_worker(safe_paths, bool(plan["includeFaces"]), on_complete)
            return service._job_view()
        except BaseException:
            if lease_acquired and service._job_lease is not None:
                lease = service._job_lease
                service._job_lease = None
                service._cancel_event = None
                service._pause_event = None
                service._worker_job_id = None
                lease.release()
            raise


def cancel_index(service: PhotoLibraryService, job_id: str) -> dict[str, Any]:
    """Request cooperative cancellation of exactly this process-owned job."""
    with service._lock:
        service._refresh_job()
        if service._job.get("jobId") != job_id:
            raise PhotoIndexConflict(
                "photo index job changed; refresh its status", code="photo_index_job_changed"
            )
        if service._job["state"] in {"succeeded", "failed", "cancelled"}:
            return service._job_view()
        if service._job["state"] == "paused" and service._job_lease is None:
            try:
                lease = service._job_store.try_lease()
            except OSError as exc:
                raise PhotoIndexConflict(
                    "photo index job lock is unavailable", code="photo_index_not_owner"
                ) from exc
            if lease is None:
                raise PhotoIndexConflict(
                    "photo index is already running", code="photo_index_not_owner"
                )
            service._job_lease = lease
            try:
                service._job_busy = False
                service._load_job_with_lease()
                if service._job.get("jobId") != job_id or service._job["state"] != "paused":
                    raise PhotoIndexConflict(
                        "photo index job changed; refresh its status",
                        code="photo_index_job_changed",
                    )
                service._job = service._job_store.save(
                    {
                        **service._job,
                        "state": "cancelled",
                        "completedAt": service._clock(),
                        "result": {
                            "cancelled": True,
                            "retained_previous": True,
                        },
                        "error": "index_cancelled",
                    }
                )
                return service._job_view()
            finally:
                lease = service._job_lease
                service._job_lease = None
                if lease is not None:
                    lease.release()
        if (
            service._job_lease is None
            or service._cancel_event is None
            or service._worker_job_id != job_id
        ):
            raise PhotoIndexConflict(
                "photo index job belongs to another worker process",
                code="photo_index_not_owner",
            )
        supports = getattr(service._backend, "supports_cancellation", None)
        cancellable = _accepts_keyword(service._backend.build_index, "should_cancel")
        if cancellable and callable(supports):
            try:
                cancellable = bool(supports())
            except Exception:  # noqa: BLE001 — unavailable protocol cannot promise a stop
                cancellable = False
        if not cancellable:
            raise PhotoIndexConflict(
                "photo index backend does not support cooperative cancellation",
                code="photo_index_cancel_unavailable",
            )
        if service._job["state"] != "cancelling":
            try:
                service._job = service._job_store.save({**service._job, "state": "cancelling"})
            except (OSError, ValueError) as exc:
                raise PhotoIndexConflict(
                    "photo index cancellation could not be saved",
                    code="photo_index_job_state_unavailable",
                ) from exc
        service._cancel_event.set()
        if service._pause_event is not None:
            service._pause_event.clear()
        return service._job_view()


def run_index(
    service: PhotoLibraryService,
    safe_paths: Sequence[str],
    include_faces: bool,
    on_complete: Callable[[dict[str, Any]], None] | None,
) -> None:
    try:
        service._run_index_owned(safe_paths, include_faces, on_complete)
    finally:
        with service._lock:
            lease = service._job_lease
            service._job_lease = None
            service._cancel_event = None
            service._pause_event = None
            service._worker_job_id = None
            service._worker = None
            if lease is not None:
                lease.release()


def run_index_owned(
    service: PhotoLibraryService,
    safe_paths: Sequence[str],
    include_faces: bool,
    on_complete: Callable[[dict[str, Any]], None] | None,
) -> None:
    state = "failed"
    result: dict[str, Any] | None = None
    error: str | None = None
    with service._lock:
        running_job = dict(service._job)
        cancel_event = service._cancel_event
        pause_event = service._pause_event
    try:
        try:
            index_info = service.db_path.lstat()
        except FileNotFoundError:
            index_info = None
        if index_info is not None and (
            is_link_or_reparse(index_info) or not stat.S_ISREG(index_info.st_mode)
        ):
            raise OSError("unsafe photo index database")
        cleanup_only = running_job.get("cleanupOnly") is True
        if cleanup_only:
            # Recheck after worker acquisition too: a dropped/replaced root,
            # unreadable directory or newly arrived photo is not an empty library.
            scan = service.scan(fresh=True)
            if scan.files or scan.errors or scan.truncated or safe_paths:
                raise PhotoIndexConflict("empty photo library changed before cleanup")
            if not service._supports_empty_cleanup():
                raise PhotoIndexConflict("empty photo index cleanup is unavailable")
        optional = {
            name: value
            for name, value in {
                "job_id": running_job["jobId"],
                "plan_id": running_job["planId"],
                "should_cancel": cancel_event.is_set if cancel_event is not None else None,
                "should_pause": pause_event.is_set if pause_event is not None else None,
                "empty_only": cleanup_only,
            }.items()
            if _accepts_keyword(service._backend.build_index, name)
        }
        raw_result = service._backend.build_index(
            service.root,
            service.db_path,
            safe_paths,
            include_faces=include_faces,
            max_files=service._index_max_files,
            **optional,
        )
        if not isinstance(raw_result, dict):
            raise ValueError("invalid index result")
        state, result, error = service._index_outcome(raw_result, include_faces=include_faces)
        if state == "succeeded":
            with contextlib.suppress(OSError):
                service.db_path.chmod(0o600)
    except Exception as exc:  # noqa: BLE001 - worker must publish a safe failure state
        error = type(exc).__name__
    if state != "succeeded":
        receipt = service._receipt_for_job(running_job)
        if receipt is not None:
            state, result, error = service._index_outcome(receipt, include_faces=include_faces)
    with service._lock:
        service._job = {
            **service._job,
            "state": state,
            "completedAt": None if state == "paused" else service._clock(),
            "result": result,
            "error": error,
        }
        try:
            service._job = service._job_store.save(service._job)
        except (OSError, ValueError):
            service._job = {
                **service._job,
                "state": "failed",
                "result": None,
                "error": "job_state_unavailable",
            }
            with contextlib.suppress(OSError, ValueError):
                service._unpersisted_job = service._job_store.load()
        completed = service._job_view()
    if on_complete is not None and completed["state"] != "paused":
        with contextlib.suppress(Exception):
            on_complete(completed)
