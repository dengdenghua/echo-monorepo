"""Trash, restore, and manifest persistence operations for FileManager."""

from __future__ import annotations

import contextlib
import json
import os
import shutil
import time
import uuid
from typing import TYPE_CHECKING, Any

from appliance.files.manager_models import _MANIFEST, FileEntry, PathAuthorization

if TYPE_CHECKING:
    from appliance.files.manager import FileManager


def read_manifest(manager: FileManager) -> list[dict[str, Any]]:
    # 读清单需与写加同一锁，避免竞态截断
    with manager._upload_lock:
        f = manager._trash_dir / _MANIFEST
        try:
            return json.loads(f.read_text())
        except (FileNotFoundError, json.JSONDecodeError):
            return []


def write_manifest(manager: FileManager, entries: list[dict[str, Any]]) -> None:
    with manager._upload_lock:
        trash_dir = manager._trash_dir
        payload = json.dumps(entries, indent=2)
        tmp = trash_dir / f".{_MANIFEST}.{uuid.uuid4().hex}.tmp"
        descriptor = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
                handle.write(payload)
                handle.flush()
                os.fsync(handle.fileno())
            tmp.chmod(0o600)
            os.replace(tmp, trash_dir / _MANIFEST)
            with contextlib.suppress(OSError):
                directory_fd = os.open(trash_dir, os.O_RDONLY)
                try:
                    os.fsync(directory_fd)
                finally:
                    os.close(directory_fd)
        finally:
            with contextlib.suppress(FileNotFoundError):
                tmp.unlink(missing_ok=True)


def trash_item(
    manager: FileManager,
    rel: str,
    *,
    authorize: PathAuthorization | None = None,
) -> dict[str, Any]:
    """移入回收站(非物理删除)。"""
    with manager._upload_lock:
        src = manager._resolve(rel)
        if src == manager.root:
            raise ValueError("cannot trash root")
        if not src.exists():
            raise FileNotFoundError(rel)
        if authorize is not None:
            authorize("write", manager._rel(src), src.is_dir())
        manager._assert_no_active_uploads(src)
        entry_id = uuid.uuid4().hex
        dest = manager._trash_dir / entry_id
        original = manager._rel(src)
        if src.stat().st_dev != dest.parent.stat().st_dev:
            logical_bytes = manager._logical_size(src)
            manager._assert_capacity(
                dest.parent,
                manager._reserved_upload_bytes(dest.parent) + logical_bytes,
            )
        shutil.move(str(src), str(dest))
        record = {
            "id": entry_id,
            "name": src.name,
            "original": original,
            "kind": "dir" if dest.is_dir() else "file",
            "trashed_at": time.time(),
        }
        manifest = read_manifest(manager)
        manifest.append(record)
        write_manifest(manager, manifest)
        return record


def list_trash(manager: FileManager) -> list[dict[str, Any]]:
    return sorted(
        read_manifest(manager),
        key=lambda r: r.get("trashed_at", 0),
        reverse=True,
    )


def restore_item(
    manager: FileManager,
    entry_id: str,
    *,
    authorize: PathAuthorization | None = None,
) -> FileEntry:
    with manager._upload_lock:
        manifest = read_manifest(manager)
        record = next((r for r in manifest if r["id"] == entry_id), None)
        if record is None:
            raise FileNotFoundError(entry_id)
        stored = manager._trash_dir / entry_id
        if not stored.exists():
            # 清单与磁盘不一致:剔除该条。
            write_manifest(manager, [r for r in manifest if r["id"] != entry_id])
            raise FileNotFoundError(entry_id)
        dest = manager._resolve(record["original"])
        if dest.exists():
            dest = dest.with_name(f"{dest.stem}-restored-{entry_id[:6]}{dest.suffix}")
        if authorize is not None:
            # Restoring a renamed collision target still needs permission
            # for the original tree and the actual destination tree.
            authorize("write", str(record["original"]), stored.is_dir())
            authorize("write", manager._rel(dest), stored.is_dir())
        if dest.exists():
            raise FileExistsError(manager._rel(dest))
        logical_bytes = manager._logical_size(stored)
        destination_parent = manager._existing_parent(dest.parent)
        manager._share_quota_reports(dest, logical_bytes)
        if stored.stat().st_dev != destination_parent.stat().st_dev:
            manager._assert_capacity(
                destination_parent,
                manager._reserved_upload_bytes(destination_parent) + logical_bytes,
            )
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(stored), str(dest))
        write_manifest(manager, [r for r in manifest if r["id"] != entry_id])
        return manager._entry(dest)


def empty_trash(manager: FileManager) -> int:
    """物理删除回收站全部内容(唯一不可逆路径)。返回清空条数。"""
    with manager._upload_lock:
        manifest = read_manifest(manager)
        count = len(manifest)
        failed: list[str] = []
        for record in manifest:
            stored = manager._trash_dir / record["id"]
            try:
                if stored.is_dir() and not stored.is_symlink():
                    shutil.rmtree(stored)
                elif stored.exists() and not stored.is_symlink():
                    stored.unlink()
                elif stored.is_symlink():
                    # 拒绝删除符号链接，避免被利用删除外部数据
                    stored.unlink()
            except OSError:
                failed.append(record["id"])
                continue
        if failed:
            # 部分失败时仅移除成功的条目，保留失败的以便重试审计
            remaining = [r for r in manifest if r["id"] in failed]
            write_manifest(manager, remaining)
            return count - len(remaining)
        write_manifest(manager, [])
        return count
