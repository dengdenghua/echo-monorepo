"""NAS 文件管理器核心逻辑(无 HTTP,便于单测)。

路径安全是第一要务:所有相对路径解析后必须落在 root 内,拒绝 `..` 越权与
符号链接逃逸。删除走回收站语义,物理删除仅 empty_trash。
"""

from __future__ import annotations

import json
import os
import shutil
import stat
import threading
from collections.abc import Callable, Mapping
from pathlib import Path, PurePosixPath
from typing import Any

from appliance.files.manager_models import (
    _INTERNAL_TEMP_PREFIXES,
    _MANIFEST,
    _ORGANIZE_TEMP_PREFIX,
    _UPLOAD_SESSION_DIRNAME,
    _UPLOAD_SESSION_VERSION,
    _UPLOAD_TEMP_PREFIX,
    _UPLOAD_TEMP_SUFFIX,
    _USAGE_EXTENSIONS,
    DEFAULT_MAX_UPLOAD_BYTES,
    DEFAULT_MAX_UPLOAD_SESSIONS,
    DEFAULT_STALE_UPLOAD_SECONDS,
    DEFAULT_UPLOAD_CHUNK_BYTES,
    DEFAULT_UPLOAD_RESERVE_BYTES,
    DEFAULT_USAGE_MAX_ENTRIES,
    MAX_SHARE_QUOTAS,
    TRASH_DIRNAME,
    USAGE_CACHE_SECONDS,
    FileEntry,
    InsufficientStorage,
    PathAuthorization,
    PathEscape,
    ShareQuota,
    ShareQuotaExceeded,
    UploadHashMismatch,
    UploadOffsetMismatch,
    UploadSessionLimit,
    UploadTooLarge,
    _replace_upload_metadata,
)
from appliance.files.manager_trash import (
    empty_trash as _trash_empty,
    list_trash as _trash_list,
    read_manifest as _trash_read_manifest,
    restore_item as _trash_restore,
    trash_item as _trash_item,
    write_manifest as _trash_write_manifest,
)
from appliance.files.manager_uploads import (
    append_upload_session_chunk as _upload_append_chunk,
    assert_capacity as _upload_assert_capacity,
    assert_upload_chunk as _upload_assert_chunk,
    assert_upload_temp as _upload_assert_temp,
    cancel_upload_session as _upload_cancel_session,
    check_expected_size as _upload_check_expected_size,
    cleanup_expired_upload_sessions as _upload_cleanup_expired_sessions,
    cleanup_stale_in as _upload_cleanup_stale_in,
    complete_upload_session as _upload_complete_session,
    create_upload_session as _upload_create_session,
    discard_upload as _upload_discard,
    ensure_upload_session_dir as _upload_ensure_session_dir,
    finalize_upload as _upload_finalize,
    get_upload_session as _upload_get_session,
    load_upload_sessions as _upload_load_sessions,
    preflight_upload as _upload_preflight,
    prepare_upload as _upload_prepare,
    public_upload_session as _upload_public_session,
    refresh_upload_session_quota_flags as _upload_refresh_quota_flags,
    reserved_upload_bytes as _upload_reserved_bytes,
    session_and_lock as _upload_session_and_lock,
    upload_destination as _upload_destination_helper,
    upload_session_meta_path as _upload_session_meta_path_helper,
    upload_session_temp as _upload_session_temp_helper,
    validate_upload_session as _upload_validate_session,
    write_upload_session as _upload_write_session,
)
from appliance.files.manager_usage import compute_storage_usage, usage_category
from echo_runtime.resource_identity import appliance_file_resource_id


class FileManager:
    def __init__(
        self,
        root: str | Path,
        *,
        upload_reserve_bytes: int | None = None,
        max_upload_bytes: int | None = None,
        stale_upload_seconds: int | None = None,
        max_upload_sessions: int | None = None,
        share_quotas: Mapping[str, int] | str | None = None,
    ) -> None:
        self.root = Path(root).expanduser().resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.upload_reserve_bytes = self._setting(
            "ECHO_UPLOAD_RESERVE_BYTES",
            upload_reserve_bytes,
            DEFAULT_UPLOAD_RESERVE_BYTES,
            minimum=0,
        )
        self.max_upload_bytes = self._setting(
            "ECHO_UPLOAD_MAX_BYTES",
            max_upload_bytes,
            DEFAULT_MAX_UPLOAD_BYTES,
            minimum=1,
        )
        self.stale_upload_seconds = self._setting(
            "ECHO_UPLOAD_STALE_SECONDS",
            stale_upload_seconds,
            DEFAULT_STALE_UPLOAD_SECONDS,
            minimum=60,
        )
        self.max_upload_sessions = self._setting(
            "ECHO_UPLOAD_MAX_SESSIONS",
            max_upload_sessions,
            DEFAULT_MAX_UPLOAD_SESSIONS,
            minimum=1,
        )
        self.share_quotas = self._share_quota_setting(share_quotas)
        self._upload_lock = threading.RLock()
        self._active_uploads: set[Path] = set()
        self._multipart_uploads: dict[Path, dict[str, Any]] = {}
        self._upload_sessions: dict[str, dict[str, Any]] = {}
        self._upload_session_locks: dict[str, threading.Lock] = {}
        self._quota_blocked_sessions: set[str] = set()
        self._usage_lock = threading.RLock()
        self._usage_cache: tuple[float, dict[str, Any]] | None = None
        self._load_upload_sessions()
        self.cleanup_expired_upload_sessions()
        self._refresh_upload_session_quota_flags()
        self.cleanup_stale_uploads("")

    @staticmethod
    def _setting(
        environment_name: str,
        explicit: int | None,
        default: int,
        *,
        minimum: int,
    ) -> int:
        raw: int | str = (
            explicit if explicit is not None else os.environ.get(environment_name, default)
        )
        try:
            value = int(raw)
        except (TypeError, ValueError) as exc:
            raise ValueError(f"{environment_name} must be an integer") from exc
        if value < minimum:
            raise ValueError(f"{environment_name} must be at least {minimum}")
        return value

    def _share_quota_setting(
        self,
        explicit: Mapping[str, int] | str | None,
    ) -> tuple[ShareQuota, ...]:
        raw: object = (
            explicit if explicit is not None else os.environ.get("ECHO_SHARE_QUOTAS_JSON", "")
        )
        if raw is None or raw == "":
            return ()
        if isinstance(raw, str):
            try:
                raw = json.loads(raw)
            except json.JSONDecodeError as exc:
                raise ValueError("ECHO_SHARE_QUOTAS_JSON must be valid JSON") from exc
        if not isinstance(raw, Mapping):
            raise ValueError("ECHO_SHARE_QUOTAS_JSON must be a JSON object")
        if len(raw) > MAX_SHARE_QUOTAS:
            raise ValueError(f"at most {MAX_SHARE_QUOTAS} share quotas are supported")
        normalized: dict[str, int] = {}
        for raw_path, raw_limit in raw.items():
            if not isinstance(raw_path, str):
                raise ValueError("share quota paths must be strings")
            if not isinstance(raw_limit, int) or isinstance(raw_limit, bool) or raw_limit < 0:
                raise ValueError("share quota values must be non-negative integers")
            path = self._normalize_share_quota_path(raw_path)
            if path in normalized:
                raise ValueError(f"duplicate normalized share quota path: {path!r}")
            normalized[path] = raw_limit
        return tuple(
            ShareQuota(path=path, limit_bytes=limit)
            for path, limit in sorted(
                normalized.items(),
                key=lambda item: (len(PurePosixPath(item[0]).parts), item[0]),
            )
        )

    def _normalize_share_quota_path(self, raw_path: str) -> str:
        value = raw_path.strip()
        if value in {"", "."}:
            return ""
        if value.startswith("/") or "\\" in value or "\x00" in value:
            raise ValueError(f"invalid share quota path: {raw_path!r}")
        parts = PurePosixPath(value).parts
        if (
            not parts
            or any(part in {"", ".", "..", TRASH_DIRNAME} for part in parts)
            or any(part.casefold().startswith(_INTERNAL_TEMP_PREFIXES) for part in parts)
        ):
            raise ValueError(f"invalid share quota path: {raw_path!r}")
        normalized = "/".join(parts)
        candidate = self.root.joinpath(*parts)
        resolved = candidate.resolve()
        if resolved != candidate or (resolved != self.root and self.root not in resolved.parents):
            raise ValueError(f"share quota path must not traverse symbolic links: {raw_path!r}")
        return normalized

    # ── 路径安全 ────────────────────────────────────────────────
    def _resolve(self, rel: str) -> Path:
        # 归一化:去掉前导斜杠,空/"."视为 root。
        rel = (rel or "").strip().lstrip("/")
        if any(
            part in (TRASH_DIRNAME, _UPLOAD_SESSION_DIRNAME)
            or part.casefold().startswith(_INTERNAL_TEMP_PREFIXES)
            for part in Path(rel).parts
        ):
            raise PathEscape("reserved internal path")
        target = (self.root / rel).resolve()
        if target != self.root and self.root not in target.parents:
            raise PathEscape(f"path escapes root: {rel!r}")
        return target

    def _rel(self, path: Path) -> str:
        return path.resolve().relative_to(self.root).as_posix()

    @staticmethod
    def _quota_contains(quota_path: str, relative_path: str) -> bool:
        return (
            not quota_path
            or relative_path == quota_path
            or relative_path.startswith(f"{quota_path}/")
        )

    @staticmethod
    def _is_internal_name(name: str) -> bool:
        return name in (TRASH_DIRNAME, _UPLOAD_SESSION_DIRNAME) or name.casefold().startswith(
            _INTERNAL_TEMP_PREFIXES
        )

    def _logical_size(self, path: Path) -> int:
        """Return logical user-data bytes without following links or counting internals."""
        try:
            info = path.lstat()
        except FileNotFoundError:
            return 0
        if stat.S_ISLNK(info.st_mode):
            return 0
        if stat.S_ISREG(info.st_mode):
            return info.st_size
        if not stat.S_ISDIR(info.st_mode):
            return 0
        total = 0
        with os.scandir(path) as entries:
            for entry in entries:
                if self._is_internal_name(entry.name):
                    continue
                total += self._logical_size(Path(entry.path))
        return total

    @staticmethod
    def _existing_file_size(target: Path) -> int:
        try:
            info = target.lstat()
        except FileNotFoundError:
            return 0
        return info.st_size if stat.S_ISREG(info.st_mode) else 0

    def _quota_reserved_bytes(
        self,
        quota: ShareQuota,
        *,
        exclude_session_id: str | None = None,
        exclude_temp: Path | None = None,
    ) -> int:
        reserved = 0
        for session_id, session in self._upload_sessions.items():
            if session_id == exclude_session_id:
                continue
            target = self._resolve(str(session["target"]))
            target_rel = self._rel(target)
            if not self._quota_contains(quota.path, target_rel):
                continue
            reserved += max(
                0,
                int(session["expectedBytes"]) - self._existing_file_size(target),
            )
        for temp, reservation in self._multipart_uploads.items():
            if exclude_temp is not None and temp == exclude_temp:
                continue
            target = self._resolve(str(reservation["target"]))
            target_rel = self._rel(target)
            if not self._quota_contains(quota.path, target_rel):
                continue
            expected_bytes = reservation["expectedBytes"]
            final_bytes = int(expected_bytes) if expected_bytes is not None else temp.stat().st_size
            reserved += max(0, final_bytes - self._existing_file_size(target))
        return reserved

    def _share_quota_reports(
        self,
        target: Path,
        final_bytes: int,
        *,
        source: Path | None = None,
        exclude_session_id: str | None = None,
        exclude_temp: Path | None = None,
    ) -> list[dict[str, Any]]:
        if final_bytes < 0:
            raise ValueError("quota projection size must not be negative")
        target_rel = self._rel(target)
        source_rel = self._rel(source) if source is not None else None
        reports: list[dict[str, Any]] = []
        for quota in self.share_quotas:
            if not self._quota_contains(quota.path, target_rel):
                continue
            try:
                used_bytes = self._logical_size(self.root / quota.path)
                reserved_bytes = self._quota_reserved_bytes(
                    quota,
                    exclude_session_id=exclude_session_id,
                    exclude_temp=exclude_temp,
                )
            except OSError as exc:
                raise InsufficientStorage(
                    f"share quota usage is unavailable for {(quota.path or '.')!r}"
                ) from exc
            source_already_counted = source_rel is not None and self._quota_contains(
                quota.path,
                source_rel,
            )
            requested_growth = (
                0
                if source_already_counted
                else max(0, final_bytes - self._existing_file_size(target))
            )
            available_bytes = max(0, quota.limit_bytes - used_bytes - reserved_bytes)
            report = {
                "path": quota.path or ".",
                "limitBytes": quota.limit_bytes,
                "usedBytes": used_bytes,
                "reservedBytes": reserved_bytes,
                "availableBytes": available_bytes,
                "requestedGrowthBytes": requested_growth,
                "projectedBytes": used_bytes + reserved_bytes + requested_growth,
            }
            if requested_growth > available_bytes:
                raise ShareQuotaExceeded(report)
            reports.append(report)
        return reports

    @staticmethod
    def _copy_ignored_internal(_directory: str, names: list[str]) -> list[str]:
        return [name for name in names if FileManager._is_internal_name(name)]

    def _existing_parent(self, path: Path) -> Path:
        candidate = path
        while not candidate.exists() and candidate != self.root:
            candidate = candidate.parent
        if candidate != self.root and self.root not in candidate.parents:
            raise PathEscape("path escapes root")
        return candidate

    def _assert_no_active_uploads(self, path: Path) -> None:
        if any(temp == path or path in temp.parents for temp in self._active_uploads):
            raise ValueError("cannot move or trash a directory with active uploads")

    @property
    def _trash_dir(self) -> Path:
        d = self.root / TRASH_DIRNAME
        d.mkdir(exist_ok=True)
        return d

    def _read_manifest(self) -> list[dict[str, Any]]:
        return _trash_read_manifest(self)

    def _write_manifest(self, entries: list[dict[str, Any]]) -> None:
        _trash_write_manifest(self, entries)

    # ── 浏览 ────────────────────────────────────────────────────
    def list_dir(self, rel: str = "") -> list[FileEntry]:
        target = self._resolve(rel)
        if not target.is_dir():
            raise NotADirectoryError(rel)
        self._cleanup_stale_in(target)
        entries: list[FileEntry] = []
        for child in target.iterdir():
            # 隐藏回收站目录本身(仅在 root 层)。
            if child.parent == self.root and child.name == TRASH_DIRNAME:
                continue
            if child.name.casefold().startswith(_INTERNAL_TEMP_PREFIXES):
                continue
            try:
                st = child.stat()
                child_rel = self._rel(child)
            except (OSError, ValueError):
                continue
            entries.append(
                FileEntry(
                    name=child.name,
                    path=child_rel,
                    kind="dir" if child.is_dir() else "file",
                    size=st.st_size,
                    mtime=st.st_mtime,
                    resource_id=appliance_file_resource_id(self.root, child_rel),
                )
            )
        entries.sort(key=lambda e: (e.kind != "dir", e.name.lower()))
        return entries

    @staticmethod
    def _usage_category(filename: str) -> str:
        return usage_category(filename)

    def storage_usage(
        self,
        *,
        fresh: bool = False,
        max_entries: int = DEFAULT_USAGE_MAX_ENTRIES,
        path_visible: Callable[[str], bool] | None = None,
    ) -> dict[str, Any]:
        return compute_storage_usage(
            self, fresh=fresh, max_entries=max_entries, path_visible=path_visible
        )

    def mkdir(self, rel: str) -> FileEntry:
        target = self._resolve(rel)
        if target == self.root:
            raise ValueError("cannot mkdir root")
        target.mkdir(parents=True, exist_ok=False)
        return self._entry(target)

    def move(
        self, src_rel: str, dst_rel: str, *, authorize: PathAuthorization | None = None
    ) -> FileEntry:
        with self._upload_lock:
            src = self._resolve(src_rel)
            dst = self._resolve(dst_rel)
            if src == self.root:
                raise ValueError("cannot move root")
            if not src.exists():
                raise FileNotFoundError(src_rel)
            self._assert_no_active_uploads(src)
            # dst 是已存在目录 → 移动进该目录;否则视为重命名目标。
            if dst.is_dir():
                dst = dst / src.name
            if authorize is not None:
                authorize("write", self._rel(src), src.is_dir())
                authorize("write", self._rel(dst), src.is_dir())
            if dst.exists():
                raise FileExistsError(self._rel(dst))
            if src.is_dir() and (dst == src or src in dst.parents):
                raise ValueError("cannot move a directory into itself")
            logical_bytes = self._logical_size(src)
            self._share_quota_reports(dst, logical_bytes, source=src)
            destination_device = self._existing_parent(dst.parent).stat().st_dev
            if src.stat().st_dev != destination_device:
                self._assert_capacity(
                    self._existing_parent(dst.parent),
                    self._reserved_upload_bytes(self._existing_parent(dst.parent)) + logical_bytes,
                )
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(src), str(dst))
            return self._entry(dst)

    def copy(
        self, src_rel: str, dst_rel: str, *, authorize: PathAuthorization | None = None
    ) -> FileEntry:
        """复制文件或目录;不覆盖目标,也不复制符号链接树。"""
        with self._upload_lock:
            src = self._resolve(src_rel)
            dst = self._resolve(dst_rel)
            if src == self.root:
                raise ValueError("cannot copy root")
            if not src.exists():
                raise FileNotFoundError(src_rel)
            if dst.is_dir():
                dst = dst / src.name
            if authorize is not None:
                authorize("read", self._rel(src), src.is_dir())
                authorize("write", self._rel(dst), src.is_dir())
            if dst.exists():
                raise FileExistsError(self._rel(dst))
            if src.is_dir() and (dst == src or src in dst.parents):
                raise ValueError("cannot copy a directory into itself")
            if src.is_symlink() or (src.is_dir() and any(p.is_symlink() for p in src.rglob("*"))):
                raise ValueError("copying symbolic links is not supported")
            logical_bytes = self._logical_size(src)
            destination_parent = self._existing_parent(dst.parent)
            self._share_quota_reports(dst, logical_bytes)
            self._assert_capacity(
                destination_parent,
                self._reserved_upload_bytes(destination_parent) + logical_bytes,
            )
            dst.parent.mkdir(parents=True, exist_ok=True)
            if src.is_dir():
                shutil.copytree(src, dst, ignore=self._copy_ignored_internal)
            else:
                shutil.copy2(src, dst)
            return self._entry(dst)

    # ── 上传 / 下载 ────────────────────────────────────────────
    def prepare_upload(
        self,
        directory_rel: str,
        filename: str,
        overwrite: bool = False,
        expected_bytes: int | None = None,
    ) -> tuple[Path, Path]:
        """返回同目录临时路径与最终路径;调用方流式写临时文件后再 finalize。"""
        return _upload_prepare(
            self,
            directory_rel,
            filename,
            overwrite=overwrite,
            expected_bytes=expected_bytes,
        )

    def _upload_destination(
        self,
        directory_rel: str,
        filename: str,
        *,
        overwrite: bool,
    ) -> tuple[Path, Path]:
        return _upload_destination_helper(self, directory_rel, filename, overwrite=overwrite)

    def _check_expected_size(self, expected_bytes: int | None) -> None:
        _upload_check_expected_size(self, expected_bytes)

    def _assert_capacity(self, directory: Path, incoming_bytes: int) -> dict[str, int]:
        return _upload_assert_capacity(self, directory, incoming_bytes)

    def preflight_upload(
        self,
        directory_rel: str,
        filename: str,
        expected_bytes: int,
        overwrite: bool = False,
    ) -> dict[str, Any]:
        return _upload_preflight(
            self, directory_rel, filename, expected_bytes, overwrite=overwrite
        )

    @property
    def _upload_session_dir(self) -> Path:
        return self.root / _UPLOAD_SESSION_DIRNAME

    def _ensure_upload_session_dir(self) -> Path:
        return _upload_ensure_session_dir(self)

    def _upload_session_meta_path(self, session_id: str) -> Path:
        return _upload_session_meta_path_helper(self, session_id)

    def _upload_session_temp(self, session_id: str, target: Path) -> Path:
        return _upload_session_temp_helper(self, session_id, target)

    def _write_upload_session(self, session: dict[str, Any]) -> None:
        _upload_write_session(self, session)

    def _validate_upload_session(self, raw: object) -> tuple[dict[str, Any], Path]:
        return _upload_validate_session(self, raw)

    def _load_upload_sessions(self) -> None:
        _upload_load_sessions(self)

    def _public_upload_session(self, session: dict[str, Any]) -> dict[str, Any]:
        return _upload_public_session(self, session)

    def _refresh_upload_session_quota_flags(self) -> None:
        _upload_refresh_quota_flags(self)

    def _session_and_lock(self, session_id: str) -> tuple[dict[str, Any], threading.Lock]:
        return _upload_session_and_lock(self, session_id)

    def _reserved_upload_bytes(self, directory: Path) -> int:
        return _upload_reserved_bytes(self, directory)

    def create_upload_session(
        self,
        directory_rel: str,
        filename: str,
        expected_bytes: int,
        expected_sha256: str | None = None,
        overwrite: bool = False,
        fingerprint: str | None = None,
    ) -> dict[str, Any]:
        return _upload_create_session(
            self,
            directory_rel,
            filename,
            expected_bytes,
            expected_sha256=expected_sha256,
            overwrite=overwrite,
            fingerprint=fingerprint,
        )

    def get_upload_session(self, session_id: str) -> dict[str, Any]:
        return _upload_get_session(self, session_id)

    def append_upload_session_chunk(
        self,
        session_id: str,
        offset: int,
        data: bytes,
    ) -> dict[str, Any]:
        return _upload_append_chunk(self, session_id, offset, data)

    def complete_upload_session(self, session_id: str) -> tuple[FileEntry, str, bool]:
        return _upload_complete_session(self, session_id)

    def cancel_upload_session(self, session_id: str) -> dict[str, Any]:
        return _upload_cancel_session(self, session_id)

    def cleanup_expired_upload_sessions(self, *, now: float | None = None) -> dict[str, int]:
        return _upload_cleanup_expired_sessions(self, now=now)

    def assert_upload_chunk(
        self,
        temp: Path,
        written_bytes: int,
        incoming_bytes: int,
    ) -> None:
        _upload_assert_chunk(self, temp, written_bytes, incoming_bytes)

    def _assert_upload_temp(self, temp: Path) -> None:
        _upload_assert_temp(self, temp)

    def finalize_upload(
        self,
        temp: Path,
        target: Path,
        overwrite: bool = False,
        reservation_session_id: str | None = None,
    ) -> FileEntry:
        """原子提交上传;默认用硬链接保证并发重名时绝不覆盖。"""
        return _upload_finalize(
            self,
            temp,
            target,
            overwrite=overwrite,
            reservation_session_id=reservation_session_id,
        )

    def discard_upload(self, temp: Path) -> None:
        _upload_discard(self, temp)

    def cleanup_stale_uploads(
        self,
        directory_rel: str = "",
        *,
        now: float | None = None,
    ) -> dict[str, int]:
        directory = self._resolve(directory_rel)
        if not directory.is_dir():
            raise NotADirectoryError(directory_rel)
        return self._cleanup_stale_in(directory, now=now)

    def _cleanup_stale_in(
        self,
        directory: Path,
        *,
        now: float | None = None,
    ) -> dict[str, int]:
        return _upload_cleanup_stale_in(self, directory, now=now)

    def file_for_download(self, rel: str) -> Path:
        target = self._resolve(rel)
        # _resolve 已拦截内部目录，此处二次防御
        if target.name == _UPLOAD_SESSION_DIRNAME or target.name.casefold().startswith(
            _INTERNAL_TEMP_PREFIXES
        ):
            raise PathEscape("reserved internal path")
        if not target.exists():
            raise FileNotFoundError(rel)
        if not target.is_file():
            raise ValueError("only files can be downloaded")
        # 拒绝符号链接，避免通过链接逃逸
        try:
            if target.is_symlink() or not target.resolve().is_file():
                raise ValueError("symbolic links cannot be downloaded")
        except OSError as exc:
            raise ValueError("only files can be downloaded") from exc
        return target

    # ── 回收站语义 ──────────────────────────────────────────────
    def trash(self, rel: str, *, authorize: PathAuthorization | None = None) -> dict[str, Any]:
        """移入回收站(非物理删除)。"""
        return _trash_item(self, rel, authorize=authorize)

    def list_trash(self) -> list[dict[str, Any]]:
        return _trash_list(self)

    def restore(self, entry_id: str, *, authorize: PathAuthorization | None = None) -> FileEntry:
        return _trash_restore(self, entry_id, authorize=authorize)

    def empty_trash(self) -> int:
        """物理删除回收站全部内容(唯一不可逆路径)。返回清空条数。"""
        return _trash_empty(self)

    # ── helpers ─────────────────────────────────────────────────
    def _entry(self, path: Path) -> FileEntry:
        st = path.stat()
        return FileEntry(
            name=path.name,
            path=self._rel(path),
            kind="dir" if path.is_dir() else "file",
            size=st.st_size,
            mtime=st.st_mtime,
            resource_id=appliance_file_resource_id(self.root, self._rel(path)),
        )
