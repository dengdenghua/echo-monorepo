"""Read-only storage usage scanner and breakdown helper for FileManager."""

from __future__ import annotations

import os
import shutil
import stat
import time
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING, Any

from appliance.files.manager_models import (
    _MANIFEST,
    _USAGE_EXTENSIONS,
    DEFAULT_USAGE_MAX_ENTRIES,
    TRASH_DIRNAME,
    USAGE_CACHE_SECONDS,
)

if TYPE_CHECKING:
    from appliance.files.manager import FileManager


def usage_category(filename: str) -> str:
    suffix = Path(filename).suffix.lower()
    for category, extensions in _USAGE_EXTENSIONS.items():
        if suffix in extensions:
            return category
    return "other"


def compute_storage_usage(
    manager: FileManager,
    *,
    fresh: bool = False,
    max_entries: int = DEFAULT_USAGE_MAX_ENTRIES,
    path_visible: Callable[[str], bool] | None = None,
) -> dict[str, Any]:
    """Return a bounded, read-only view of NAS usage without following links."""
    now = time.monotonic()
    with manager._usage_lock:
        if (
            path_visible is None
            and not fresh
            and manager._usage_cache is not None
            and now - manager._usage_cache[0] <= USAGE_CACHE_SECONDS
        ):
            return manager._usage_cache[1]

        limit = max(1, min(int(max_entries), 1_000_000))
        categories = {
            category: {"bytes": 0, "files": 0} for category in (*_USAGE_EXTENSIONS, "other")
        }
        top_folders: dict[str, dict[str, int]] = {}
        quota_usage = {quota.path: 0 for quota in manager.share_quotas}
        trash_bytes = 0
        trash_files = 0
        file_count = 0
        directory_count = 0
        skipped_links = 0
        scanned_entries = 0
        truncated = False
        stack: list[tuple[Path, str | None, bool]] = [(manager.root, None, False)]

        while stack and not truncated:
            directory, top_folder, in_trash = stack.pop()
            try:
                iterator = os.scandir(directory)
            except OSError:
                continue
            with iterator:
                for entry in iterator:
                    scanned_entries += 1
                    if scanned_entries > limit:
                        truncated = True
                        break
                    is_root_entry = directory == manager.root
                    if is_root_entry and entry.name == TRASH_DIRNAME:
                        if path_visible is not None:
                            continue
                        try:
                            info = entry.stat(follow_symlinks=False)
                        except OSError:
                            continue
                        if stat.S_ISLNK(info.st_mode):
                            skipped_links += 1
                        elif stat.S_ISDIR(info.st_mode):
                            stack.append((Path(entry.path), None, True))
                        continue
                    if manager._is_internal_name(entry.name) or entry.name.startswith(".echo-"):
                        continue
                    if path_visible is not None:
                        try:
                            visible_path = manager._rel(Path(entry.path))
                        except ValueError:
                            continue
                        if not path_visible(visible_path):
                            continue
                    try:
                        info = entry.stat(follow_symlinks=False)
                    except OSError:
                        continue
                    if stat.S_ISLNK(info.st_mode):
                        skipped_links += 1
                        continue
                    next_top = top_folder
                    if is_root_entry and stat.S_ISDIR(info.st_mode):
                        next_top = entry.name
                    if stat.S_ISDIR(info.st_mode):
                        if not in_trash:
                            directory_count += 1
                        stack.append((Path(entry.path), next_top, in_trash))
                        continue
                    if not stat.S_ISREG(info.st_mode):
                        continue
                    if in_trash:
                        if entry.name != _MANIFEST:
                            trash_bytes += info.st_size
                            trash_files += 1
                        continue

                    file_count += 1
                    category = usage_category(entry.name)
                    categories[category]["bytes"] += info.st_size
                    categories[category]["files"] += 1
                    if next_top:
                        folder = top_folders.setdefault(
                            next_top,
                            {"bytes": 0, "files": 0},
                        )
                        folder["bytes"] += info.st_size
                        folder["files"] += 1

                    if quota_usage:
                        try:
                            relative = Path(entry.path).relative_to(manager.root)
                        except ValueError:
                            continue
                        if "" in quota_usage:
                            quota_usage[""] += info.st_size
                        prefix = ""
                        for part in relative.parts[:-1]:
                            prefix = f"{prefix}/{part}" if prefix else part
                            if prefix in quota_usage:
                                quota_usage[prefix] += info.st_size

        logical_bytes = sum(item["bytes"] for item in categories.values())
        disk = shutil.disk_usage(manager.root)
        with manager._upload_lock:
            if path_visible is None:
                reserved_upload_bytes = manager._reserved_upload_bytes(manager.root)
                active_uploads = len(manager._upload_sessions) + len(manager._multipart_uploads)
            else:
                reserved_upload_bytes = 0
                active_uploads = 0
                for session in manager._upload_sessions.values():
                    target = str(session["target"])
                    if not path_visible(target):
                        continue
                    active_uploads += 1
                    reserved_upload_bytes += max(
                        0,
                        int(session["expectedBytes"]) - int(session["uploadedBytes"]),
                    )
                for temp, reservation in manager._multipart_uploads.items():
                    target = str(reservation["target"])
                    if not path_visible(target):
                        continue
                    active_uploads += 1
                    expected = reservation["expectedBytes"]
                    if expected is not None:
                        try:
                            stored_bytes = temp.stat().st_size
                        except FileNotFoundError:
                            stored_bytes = 0
                        reserved_upload_bytes += max(0, int(expected) - stored_bytes)
            quotas = []
            for quota in manager.share_quotas:
                if path_visible is not None and not path_visible(quota.path):
                    continue
                reserved = manager._quota_reserved_bytes(quota)
                used = quota_usage.get(quota.path, 0)
                quotas.append(
                    {
                        "path": quota.path or ".",
                        "limitBytes": quota.limit_bytes,
                        "usedBytes": used,
                        "reservedBytes": reserved,
                        "availableBytes": max(0, quota.limit_bytes - used - reserved),
                        "estimated": truncated,
                    }
                )
        result = {
            "schema": "echo.storage.usage.v1",
            "readOnly": True,
            "generatedAt": time.time(),
            "disk": {
                "totalBytes": disk.total,
                "usedBytes": disk.used,
                "freeBytes": disk.free,
                "reserveBytes": manager.upload_reserve_bytes,
                "availableForUploadsBytes": max(
                    0,
                    disk.free - manager.upload_reserve_bytes - reserved_upload_bytes,
                ),
                "usedPercent": (round((disk.used / disk.total) * 100, 1) if disk.total else 0),
            },
            "library": {
                "logicalBytes": logical_bytes,
                "files": file_count,
                "directories": directory_count,
                "scannedEntries": min(scanned_entries, limit),
                "maxEntries": limit,
                "truncated": truncated,
                "skippedLinks": skipped_links,
            },
            "categories": [
                {"id": category, **values} for category, values in categories.items()
            ],
            "topFolders": [
                {"name": name, **values}
                for name, values in sorted(
                    top_folders.items(),
                    key=lambda item: (-item[1]["bytes"], item[0].casefold()),
                )[:12]
            ],
            "trash": {"bytes": trash_bytes, "files": trash_files},
            "uploads": {
                "reservedBytes": reserved_upload_bytes,
                "active": active_uploads,
            },
            "quotas": quotas,
        }
        if path_visible is not None:
            trash_bytes = 0
            trash_files = 0
            for record in manager.list_trash():
                original = str(record.get("original") or "")
                if not path_visible(original):
                    continue
                stored = manager._trash_dir / str(record.get("id") or "")
                try:
                    trash_bytes += manager._logical_size(stored)
                except OSError:
                    continue
                trash_files += 1
            result["trash"] = {"bytes": trash_bytes, "files": trash_files}
        else:
            manager._usage_cache = (time.monotonic(), result)
        return result
