"""Resumable and streaming upload session management for FileManager."""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import shutil
import stat
import threading
import time
import uuid
from pathlib import Path
from typing import TYPE_CHECKING, Any

from appliance.files.manager_models import (
    _INTERNAL_TEMP_PREFIXES,
    _UPLOAD_SESSION_DIRNAME,
    _UPLOAD_SESSION_VERSION,
    _UPLOAD_TEMP_PREFIX,
    _UPLOAD_TEMP_SUFFIX,
    DEFAULT_UPLOAD_CHUNK_BYTES,
    TRASH_DIRNAME,
    FileEntry,
    InsufficientStorage,
    PathEscape,
    UploadHashMismatch,
    UploadOffsetMismatch,
    UploadSessionLimit,
    UploadTooLarge,
    _replace_upload_metadata,
)

if TYPE_CHECKING:
    from appliance.files.manager import FileManager


def upload_destination(
    manager: FileManager,
    directory_rel: str,
    filename: str,
    *,
    overwrite: bool,
) -> tuple[Path, Path]:
    safe_name = Path((filename or "").replace("\\", "/")).name.strip()
    if safe_name in {"", ".", "..", TRASH_DIRNAME} or safe_name.casefold().startswith(
        _INTERNAL_TEMP_PREFIXES
    ):
        raise ValueError("invalid upload filename")
    directory = manager._resolve(directory_rel)
    if not directory.is_dir():
        raise NotADirectoryError(directory_rel)
    target = manager._resolve(manager._rel(directory / safe_name))
    if target.exists() and not overwrite:
        raise FileExistsError(manager._rel(target))
    if target.is_dir():
        raise FileExistsError(manager._rel(target))
    return directory, target


def check_expected_size(manager: FileManager, expected_bytes: int | None) -> None:
    if expected_bytes is None:
        return
    if expected_bytes < 0:
        raise ValueError("upload size must not be negative")
    if expected_bytes > manager.max_upload_bytes:
        raise UploadTooLarge("upload exceeds the configured maximum size")


def assert_capacity(
    manager: FileManager, directory: Path, incoming_bytes: int
) -> dict[str, int]:
    usage = shutil.disk_usage(directory)
    available = max(0, usage.free - manager.upload_reserve_bytes)
    if incoming_bytes > available:
        raise InsufficientStorage("upload would cross the reserved free-space floor")
    return {
        "freeBytes": usage.free,
        "reserveBytes": manager.upload_reserve_bytes,
        "availableBytes": available,
        "maxUploadBytes": manager.max_upload_bytes,
    }


def prepare_upload(
    manager: FileManager,
    directory_rel: str,
    filename: str,
    overwrite: bool = False,
    expected_bytes: int | None = None,
) -> tuple[Path, Path]:
    directory, target = upload_destination(
        manager,
        directory_rel,
        filename,
        overwrite=overwrite,
    )
    check_expected_size(manager, expected_bytes)
    if manager.share_quotas and expected_bytes is None:
        raise ValueError("upload size is required when share quotas are configured")
    with manager._upload_lock:
        assert_capacity(
            manager,
            directory,
            reserved_upload_bytes(manager, directory) + (expected_bytes or 0),
        )
        manager._share_quota_reports(target, expected_bytes or 0)
        cleanup_stale_in(manager, directory)
        temp = directory / f"{_UPLOAD_TEMP_PREFIX}{uuid.uuid4().hex}{_UPLOAD_TEMP_SUFFIX}"
        manager._active_uploads.add(temp)
        manager._multipart_uploads[temp] = {
            "target": manager._rel(target),
            "expectedBytes": expected_bytes,
        }
    return temp, target


def preflight_upload(
    manager: FileManager,
    directory_rel: str,
    filename: str,
    expected_bytes: int,
    overwrite: bool = False,
) -> dict[str, Any]:
    directory, target = upload_destination(
        manager,
        directory_rel,
        filename,
        overwrite=overwrite,
    )
    check_expected_size(manager, expected_bytes)
    with manager._upload_lock:
        capacity = assert_capacity(
            manager,
            directory,
            reserved_upload_bytes(manager, directory) + expected_bytes,
        )
        quota_reports = manager._share_quota_reports(target, expected_bytes)
    return {
        **capacity,
        "target": manager._rel(target),
        "expectedBytes": expected_bytes,
        "shareQuotas": quota_reports,
    }


def ensure_upload_session_dir(manager: FileManager) -> Path:
    directory = manager._upload_session_dir
    directory.mkdir(mode=0o700, exist_ok=True)
    if directory.is_symlink() or directory.resolve() != directory:
        raise PathEscape("invalid upload session directory")
    return directory


def upload_session_meta_path(manager: FileManager, session_id: str) -> Path:
    if len(session_id) != 32 or any(c not in "0123456789abcdef" for c in session_id):
        raise ValueError("invalid upload session id")
    return manager._upload_session_dir / f"{session_id}.json"


def upload_session_temp(manager: FileManager, session_id: str, target: Path) -> Path:
    temp = target.parent / f"{_UPLOAD_TEMP_PREFIX}{session_id}{_UPLOAD_TEMP_SUFFIX}"
    assert_upload_temp(manager, temp)
    return temp


def write_upload_session(manager: FileManager, session: dict[str, Any]) -> None:
    directory = ensure_upload_session_dir(manager)
    destination = upload_session_meta_path(manager, str(session["id"]))
    temporary = directory / f".{session['id']}.{uuid.uuid4().hex}.tmp"
    payload = json.dumps(session, separators=(",", ":"), sort_keys=True)
    try:
        with temporary.open("x", encoding="utf-8") as output:
            os.chmod(temporary, 0o600)
            output.write(payload)
            output.flush()
            os.fsync(output.fileno())
        _replace_upload_metadata(temporary, destination)
    finally:
        temporary.unlink(missing_ok=True)


def validate_upload_session(manager: FileManager, raw: object) -> tuple[dict[str, Any], Path]:
    if not isinstance(raw, dict) or raw.get("version") != _UPLOAD_SESSION_VERSION:
        raise ValueError("unsupported upload session metadata")
    session_id = str(raw.get("id", ""))
    upload_session_meta_path(manager, session_id)
    directory_rel = str(raw.get("path", ""))
    filename = str(raw.get("filename", ""))
    expected_bytes = raw.get("expectedBytes")
    uploaded_bytes = raw.get("uploadedBytes")
    if (
        not isinstance(expected_bytes, int)
        or isinstance(expected_bytes, bool)
        or not isinstance(uploaded_bytes, int)
        or isinstance(uploaded_bytes, bool)
    ):
        raise ValueError("invalid upload session size")
    check_expected_size(manager, expected_bytes)
    if uploaded_bytes < 0 or uploaded_bytes > expected_bytes:
        raise ValueError("invalid upload session offset")
    expected_digest = raw.get("sha256")
    if expected_digest is not None and (
        not isinstance(expected_digest, str)
        or len(expected_digest) != 64
        or any(c not in "0123456789abcdef" for c in expected_digest)
    ):
        raise ValueError("invalid upload session SHA-256")
    fingerprint = raw.get("fingerprint")
    if fingerprint is not None and (
        not isinstance(fingerprint, str)
        or len(fingerprint) != 64
        or any(c not in "0123456789abcdef" for c in fingerprint)
    ):
        raise ValueError("invalid upload session fingerprint")
    overwrite = raw.get("overwrite")
    if not isinstance(overwrite, bool):
        raise ValueError("invalid upload session overwrite flag")
    directory = manager._resolve(directory_rel)
    if not directory.is_dir():
        raise NotADirectoryError(directory_rel)
    safe_name = Path(filename.replace("\\", "/")).name.strip()
    if safe_name != filename or safe_name in {"", ".", "..", TRASH_DIRNAME}:
        raise ValueError("invalid upload session filename")
    target = manager._resolve(manager._rel(directory / safe_name))
    temp = upload_session_temp(manager, session_id, target)
    info = temp.stat()
    if not stat.S_ISREG(info.st_mode) or info.st_size > expected_bytes:
        raise ValueError("invalid upload session temporary file")
    if uploaded_bytes > info.st_size:
        raise ValueError("upload session metadata is ahead of stored data")
    session = {
        "version": _UPLOAD_SESSION_VERSION,
        "id": session_id,
        "path": directory_rel,
        "filename": filename,
        "target": manager._rel(target),
        "expectedBytes": expected_bytes,
        "uploadedBytes": info.st_size,
        "sha256": expected_digest,
        "fingerprint": fingerprint,
        "overwrite": overwrite,
        "createdAt": float(raw.get("createdAt", info.st_mtime)),
        "updatedAt": float(raw.get("updatedAt", info.st_mtime)),
    }
    return session, temp


def load_upload_sessions(manager: FileManager) -> None:
    directory = manager._upload_session_dir
    if not directory.exists():
        return
    if directory.is_symlink() or not directory.is_dir() or directory.resolve() != directory:
        raise PathEscape("invalid upload session directory")
    for metadata_path in directory.glob("*.json"):
        try:
            raw = json.loads(metadata_path.read_text(encoding="utf-8"))
            session, temp = validate_upload_session(manager, raw)
        except (OSError, TypeError, ValueError):
            continue
        session_id = str(session["id"])
        if session["uploadedBytes"] != raw.get("uploadedBytes"):
            write_upload_session(manager, session)
        manager._upload_sessions[session_id] = session
        manager._upload_session_locks[session_id] = threading.Lock()
        manager._active_uploads.add(temp)


def public_upload_session(manager: FileManager, session: dict[str, Any]) -> dict[str, Any]:
    return {
        "sessionId": session["id"],
        "target": session["target"],
        "expectedBytes": session["expectedBytes"],
        "uploadedBytes": session["uploadedBytes"],
        "chunkBytes": DEFAULT_UPLOAD_CHUNK_BYTES,
        "sha256Expected": bool(session["sha256"]),
        "fingerprint": session["fingerprint"],
        "updatedAt": session["updatedAt"],
        "quotaBlocked": session["id"] in manager._quota_blocked_sessions,
    }


def refresh_upload_session_quota_flags(manager: FileManager) -> None:
    manager._quota_blocked_sessions.clear()
    if not manager.share_quotas or not manager._upload_sessions:
        return
    with manager._upload_lock:
        for quota in manager.share_quotas:
            try:
                used_bytes = manager._logical_size(manager.root / quota.path)
                reserved_bytes = manager._quota_reserved_bytes(quota)
            except OSError:
                for session_id, session in manager._upload_sessions.items():
                    if manager._quota_contains(quota.path, str(session["target"])):
                        manager._quota_blocked_sessions.add(session_id)
                continue
            if used_bytes + reserved_bytes <= quota.limit_bytes:
                continue
            for session_id, session in manager._upload_sessions.items():
                if manager._quota_contains(quota.path, str(session["target"])):
                    manager._quota_blocked_sessions.add(session_id)


def session_and_lock(
    manager: FileManager, session_id: str
) -> tuple[dict[str, Any], threading.Lock]:
    upload_session_meta_path(manager, session_id)
    with manager._upload_lock:
        try:
            return manager._upload_sessions[session_id], manager._upload_session_locks[session_id]
        except KeyError as exc:
            raise FileNotFoundError(session_id) from exc


def reserved_upload_bytes(manager: FileManager, directory: Path) -> int:
    device = directory.stat().st_dev
    reserved = 0
    for session in manager._upload_sessions.values():
        try:
            target = manager._resolve(str(session["target"]))
            if target.parent.stat().st_dev != device:
                continue
        except OSError:
            continue
        reserved += max(
            0,
            int(session["expectedBytes"]) - int(session["uploadedBytes"]),
        )
    for temp, reservation in manager._multipart_uploads.items():
        expected_bytes = reservation["expectedBytes"]
        if expected_bytes is None:
            continue
        try:
            target = manager._resolve(str(reservation["target"]))
            if target.parent.stat().st_dev != device:
                continue
            stored_bytes = temp.stat().st_size
        except FileNotFoundError:
            stored_bytes = 0
        reserved += max(0, int(expected_bytes) - stored_bytes)
    return reserved


def create_upload_session(
    manager: FileManager,
    directory_rel: str,
    filename: str,
    expected_bytes: int,
    expected_sha256: str | None = None,
    overwrite: bool = False,
    fingerprint: str | None = None,
) -> dict[str, Any]:
    directory, target = upload_destination(
        manager,
        directory_rel,
        filename,
        overwrite=overwrite,
    )
    check_expected_size(manager, expected_bytes)
    expected_digest = expected_sha256.lower() if expected_sha256 else None
    if expected_digest is not None and (
        len(expected_digest) != 64 or any(c not in "0123456789abcdef" for c in expected_digest)
    ):
        raise ValueError("invalid expected SHA-256")
    normalized_fingerprint = fingerprint.lower() if fingerprint else None
    if normalized_fingerprint is not None and (
        len(normalized_fingerprint) != 64
        or any(c not in "0123456789abcdef" for c in normalized_fingerprint)
    ):
        raise ValueError("invalid upload fingerprint")
    with manager._upload_lock:
        cleanup_expired_upload_sessions(manager)
        if len(manager._upload_sessions) >= manager.max_upload_sessions:
            raise UploadSessionLimit("too many active upload sessions")
        assert_capacity(
            manager,
            directory,
            reserved_upload_bytes(manager, directory) + expected_bytes,
        )
        manager._share_quota_reports(target, expected_bytes)
        session_id = uuid.uuid4().hex
        temp = upload_session_temp(manager, session_id, target)
        now = time.time()
        session: dict[str, Any] = {
            "version": _UPLOAD_SESSION_VERSION,
            "id": session_id,
            "path": directory_rel,
            "filename": filename,
            "target": manager._rel(target),
            "expectedBytes": expected_bytes,
            "uploadedBytes": 0,
            "sha256": expected_digest,
            "fingerprint": normalized_fingerprint,
            "overwrite": overwrite,
            "createdAt": now,
            "updatedAt": now,
        }
        try:
            with temp.open("xb"):
                os.chmod(temp, 0o600)
            write_upload_session(manager, session)
        except Exception:
            temp.unlink(missing_ok=True)
            raise
        manager._upload_sessions[session_id] = session
        manager._upload_session_locks[session_id] = threading.Lock()
        manager._active_uploads.add(temp)
        return public_upload_session(manager, session)


def get_upload_session(manager: FileManager, session_id: str) -> dict[str, Any]:
    session, lock = session_and_lock(manager, session_id)
    with lock, manager._upload_lock:
        if session_id not in manager._upload_sessions:
            raise FileNotFoundError(session_id)
        return public_upload_session(manager, session)


def append_upload_session_chunk(
    manager: FileManager,
    session_id: str,
    offset: int,
    data: bytes,
) -> dict[str, Any]:
    if not data:
        raise ValueError("upload chunk must not be empty")
    if len(data) > DEFAULT_UPLOAD_CHUNK_BYTES:
        raise UploadTooLarge("upload chunk exceeds the configured maximum size")
    session, lock = session_and_lock(manager, session_id)
    with lock:
        with manager._upload_lock:
            if session_id not in manager._upload_sessions:
                raise FileNotFoundError(session_id)
            current_offset = int(session["uploadedBytes"])
            if offset != current_offset:
                raise UploadOffsetMismatch(current_offset)
            if offset + len(data) > int(session["expectedBytes"]):
                raise UploadTooLarge("upload chunk exceeds the declared file size")
            if session_id in manager._quota_blocked_sessions:
                target = manager._resolve(str(session["target"]))
                manager._share_quota_reports(
                    target,
                    int(session["expectedBytes"]),
                    exclude_session_id=session_id,
                )
                manager._quota_blocked_sessions.discard(session_id)
            assert_capacity(
                manager,
                manager._resolve(str(session["path"])),
                reserved_upload_bytes(manager, manager._resolve(str(session["path"]))),
            )
        target = manager._resolve(str(session["target"]))
        temp = upload_session_temp(manager, session_id, target)
        try:
            with temp.open("r+b") as output:
                if output.seek(0, os.SEEK_END) != current_offset:
                    raise UploadOffsetMismatch(temp.stat().st_size)
                output.write(data)
                output.flush()
                os.fsync(output.fileno())
        finally:
            stored_bytes = temp.stat().st_size
            with manager._upload_lock:
                session["uploadedBytes"] = stored_bytes
                session["updatedAt"] = time.time()
                write_upload_session(manager, session)
        return public_upload_session(manager, session)


def complete_upload_session(
    manager: FileManager, session_id: str
) -> tuple[FileEntry, str, bool]:
    session, lock = session_and_lock(manager, session_id)
    with lock:
        with manager._upload_lock:
            if session_id not in manager._upload_sessions:
                raise FileNotFoundError(session_id)
            if session["uploadedBytes"] != session["expectedBytes"]:
                raise ValueError("upload is incomplete")
        target = manager._resolve(str(session["target"]))
        temp = upload_session_temp(manager, session_id, target)
        digest = hashlib.sha256()
        with temp.open("rb") as uploaded:
            while chunk := uploaded.read(1024 * 1024):
                digest.update(chunk)
        actual_digest = digest.hexdigest()
        expected_digest = session["sha256"]
        if expected_digest and actual_digest != expected_digest:
            raise UploadHashMismatch("upload SHA-256 does not match")
        directory, current_target = upload_destination(
            manager,
            str(session["path"]),
            str(session["filename"]),
            overwrite=bool(session["overwrite"]),
        )
        if directory != target.parent or current_target != target:
            raise PathEscape("upload target changed")
        entry = finalize_upload(
            manager,
            temp,
            target,
            bool(session["overwrite"]),
            reservation_session_id=session_id,
        )
        with manager._upload_lock:
            manager._upload_sessions.pop(session_id, None)
            manager._upload_session_locks.pop(session_id, None)
            manager._quota_blocked_sessions.discard(session_id)
            with contextlib.suppress(OSError):
                upload_session_meta_path(manager, session_id).unlink(missing_ok=True)
        return entry, actual_digest, bool(expected_digest)


def cancel_upload_session(manager: FileManager, session_id: str) -> dict[str, Any]:
    session, lock = session_and_lock(manager, session_id)
    with lock:
        target = manager._resolve(str(session["target"]))
        temp = upload_session_temp(manager, session_id, target)
        with manager._upload_lock:
            if session_id not in manager._upload_sessions:
                raise FileNotFoundError(session_id)
            manager._upload_sessions.pop(session_id, None)
            manager._upload_session_locks.pop(session_id, None)
            manager._quota_blocked_sessions.discard(session_id)
            with contextlib.suppress(OSError):
                upload_session_meta_path(manager, session_id).unlink(missing_ok=True)
        discard_upload(manager, temp)
        return {"sessionId": session_id, "cancelled": True}


def cleanup_expired_upload_sessions(
    manager: FileManager, *, now: float | None = None
) -> dict[str, int]:
    cutoff = (time.time() if now is None else now) - manager.stale_upload_seconds
    removed = 0
    removed_bytes = 0
    with manager._upload_lock:
        expired = [
            session_id
            for session_id, session in manager._upload_sessions.items()
            if float(session["updatedAt"]) <= cutoff
        ]
        for session_id in expired:
            session_lock = manager._upload_session_locks[session_id]
            if not session_lock.acquire(blocking=False):
                continue
            session = manager._upload_sessions.pop(session_id)
            try:
                manager._upload_session_locks.pop(session_id, None)
                manager._quota_blocked_sessions.discard(session_id)
                with contextlib.suppress(OSError, PathEscape, ValueError):
                    target = manager._resolve(str(session["target"]))
                    temp = upload_session_temp(manager, session_id, target)
                    with contextlib.suppress(OSError):
                        removed_bytes += temp.stat().st_size
                    temp.unlink(missing_ok=True)
                    manager._active_uploads.discard(temp)
                with contextlib.suppress(OSError):
                    upload_session_meta_path(manager, session_id).unlink(missing_ok=True)
                removed += 1
            finally:
                session_lock.release()
    return {"removed": removed, "removedBytes": removed_bytes}


def assert_upload_chunk(
    manager: FileManager,
    temp: Path,
    written_bytes: int,
    incoming_bytes: int,
) -> None:
    assert_upload_temp(manager, temp)
    if written_bytes + incoming_bytes > manager.max_upload_bytes:
        raise UploadTooLarge("upload exceeds the configured maximum size")
    with manager._upload_lock:
        reservation = manager._multipart_uploads.get(temp)
        # 未声明大小的流式上传需按累计大小预检，避免单 chunk 8MiB 绕过 reserve
        if reservation is None or reservation["expectedBytes"] is None:
            unreserved_incoming = written_bytes + incoming_bytes
            # 已写入部分已占磁盘，但需保证“累计”仍在可用空间内
            # 扣除已写入后，增量为 incoming_bytes，需同时校验累计上限
            assert_capacity(
                manager,
                temp.parent,
                reserved_upload_bytes(manager, temp.parent) + unreserved_incoming,
            )
            # 二次校验增量，避免 free 已接近 reserve 时被打满
            assert_capacity(
                manager,
                temp.parent,
                reserved_upload_bytes(manager, temp.parent) + incoming_bytes,
            )
        else:
            assert_capacity(
                manager,
                temp.parent,
                reserved_upload_bytes(manager, temp.parent),
            )


def assert_upload_temp(manager: FileManager, temp: Path) -> None:
    if (
        temp.parent.resolve() != temp.parent
        or manager.root != temp.parent.resolve()
        and manager.root not in temp.parent.resolve().parents
        or not temp.name.startswith(_UPLOAD_TEMP_PREFIX)
        or not temp.name.endswith(_UPLOAD_TEMP_SUFFIX)
    ):
        raise PathEscape("invalid upload temporary path")


def finalize_upload(
    manager: FileManager,
    temp: Path,
    target: Path,
    overwrite: bool = False,
    reservation_session_id: str | None = None,
) -> FileEntry:
    """原子提交上传;默认用硬链接保证并发重名时绝不覆盖。"""
    assert_upload_temp(manager, temp)
    committed = False
    try:
        with manager._upload_lock:
            file_size = temp.stat().st_size
            manager._share_quota_reports(
                target,
                file_size,
                exclude_session_id=reservation_session_id,
                exclude_temp=temp,
            )
            # 最终提交前再做一次容量检查，防止并发预留耗尽
            assert_capacity(
                manager,
                target.parent,
                reserved_upload_bytes(manager, target.parent) + file_size,
            )
            if overwrite:
                if target.is_dir():
                    raise FileExistsError(manager._rel(target))
                try:
                    os.replace(temp, target)
                except OSError as exc:
                    # 跨设备场景下 fallback 为 copy+unlink
                    if getattr(exc, "errno", None) == 18:  # EXDEV
                        if target.exists() and not overwrite:
                            raise FileExistsError(manager._rel(target)) from exc
                        shutil.copy2(temp, target)
                        temp.unlink(missing_ok=True)
                    else:
                        raise
            else:
                try:
                    os.link(temp, target)
                except OSError as exc:
                    if getattr(exc, "errno", None) == 18:  # EXDEV 跨文件系统
                        if target.exists():
                            raise FileExistsError(manager._rel(target)) from exc
                        shutil.copy2(temp, target)
                    else:
                        raise
                with contextlib.suppress(FileNotFoundError):
                    temp.unlink(missing_ok=True)
            committed = True
            return manager._entry(target)
    finally:
        if committed:
            with manager._upload_lock:
                manager._active_uploads.discard(temp)
                manager._multipart_uploads.pop(temp, None)


def discard_upload(manager: FileManager, temp: Path) -> None:
    assert_upload_temp(manager, temp)
    try:
        temp.unlink(missing_ok=True)
    finally:
        with manager._upload_lock:
            manager._active_uploads.discard(temp)
            manager._multipart_uploads.pop(temp, None)


def cleanup_stale_in(
    manager: FileManager,
    directory: Path,
    *,
    now: float | None = None,
) -> dict[str, int]:
    cutoff = (time.time() if now is None else now) - manager.stale_upload_seconds
    removed = 0
    removed_bytes = 0
    with manager._upload_lock:
        active = set(manager._active_uploads)
    for candidate in directory.iterdir():
        if (
            candidate in active
            or not candidate.name.startswith(_UPLOAD_TEMP_PREFIX)
            or not candidate.name.endswith(_UPLOAD_TEMP_SUFFIX)
        ):
            continue
        try:
            info = candidate.lstat()
            if not stat.S_ISREG(info.st_mode) or info.st_mtime > cutoff:
                continue
            candidate.unlink()
        except OSError:
            continue
        removed += 1
        removed_bytes += info.st_size
    return {"removed": removed, "removedBytes": removed_bytes}
