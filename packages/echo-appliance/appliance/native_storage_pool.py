"""Destructive native storage-pool operations with fail-closed disk binding.

Operations here are deliberately narrow: create a two-disk ZFS mirror from
whole blank disks, export an idle Echo-layout pool without force, or import
one exact exported pool by GUID after a no-mount read-only inspection.  Every
mutation is plan-bound and must pass the appliance approval/audit envelope.
Expansion, healthy-member or multi-vdev replacement, destroy, force-import,
recovery rewind, missing-log import, destroyed-pool import, and signature
wiping remain unsupported.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import stat as stat_module
import subprocess
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

_MIN_DISK_BYTES = 1024**3
_ZFS_MOUNT_ROOT = Path("/data")
_ZFS_LOCK_PATH = Path("/run/lock/echo-os-zfs-pool.lock")
_ZFS_THREAD_LOCK = threading.RLock()
_WHOLE_DISK_PATTERN = re.compile(r"/dev/(?:sd[a-z]+|vd[a-z]+|xvd[a-z]+|nvme\d+n\d+|mmcblk\d+)")
_POOL_NAME_PATTERN = re.compile(r"[a-z][a-z0-9_-]{0,31}")
_POOL_GUID_PATTERN = re.compile(r"[1-9][0-9]{0,19}")
_POOL_HEALTH = frozenset({"ONLINE", "DEGRADED", "FAULTED", "OFFLINE", "REMOVED", "UNAVAIL"})
_STATUS_ROW_PATTERN = re.compile(
    r"^(?P<indent>[ \t]+)(?P<name>\S+)\s+"
    r"(?P<state>ONLINE|DEGRADED|FAULTED|OFFLINE|REMOVED|UNAVAIL)\s+"
    r"(?P<read>\d+|-)\s+(?P<write>\d+|-)\s+(?P<cksum>\d+|-)"
    r"(?:\s+(?P<detail>.*))?$"
)
_REPLACEABLE_VDEV_STATES = frozenset({"DEGRADED", "FAULTED", "OFFLINE", "REMOVED", "UNAVAIL"})


def _require_tools() -> None:
    missing = [name for name in ("zpool", "zfs", "lsblk", "wipefs") if shutil.which(name) is None]
    if missing:
        raise OSError(f"native ZFS mirror tools are unavailable: {', '.join(missing)}")


def _require_lifecycle_tools() -> None:
    missing = [name for name in ("zpool", "zfs") if shutil.which(name) is None]
    if missing:
        raise OSError(f"native ZFS lifecycle tools are unavailable: {', '.join(missing)}")


def _canonical_hash(payload: Any) -> str:
    canonical = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _run_checked(*args: str, timeout: float = 30.0) -> str:
    try:
        completed = subprocess.run(
            list(args),
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
            env={**os.environ, "LC_ALL": "C"},
        )
    except (OSError, subprocess.SubprocessError) as exc:
        raise OSError(f"native command failed to start: {args[0]}") from exc
    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout).strip() or f"exit {completed.returncode}"
        raise OSError(f"{args[0]} failed: {detail}")
    return completed.stdout or ""


def _run_mutating(*args: str, timeout: float = 120.0) -> None:
    _run_checked(*args, timeout=timeout)


def _mountpoints(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        return [value] if value else []
    if isinstance(value, list) and all(item is None or isinstance(item, str) for item in value):
        return [item for item in value if item]
    raise OSError("lsblk returned an invalid mountpoint list")


@contextmanager
def _pool_transaction() -> Iterator[None]:
    with _ZFS_THREAD_LOCK:
        _ZFS_LOCK_PATH.parent.mkdir(parents=True, exist_ok=True)
        flags = os.O_RDWR | os.O_CREAT
        if hasattr(os, "O_CLOEXEC"):
            flags |= os.O_CLOEXEC
        if hasattr(os, "O_NOFOLLOW"):
            flags |= os.O_NOFOLLOW
        descriptor = os.open(_ZFS_LOCK_PATH, flags, 0o600)
        try:
            info = os.fstat(descriptor)
            if not stat_module.S_ISREG(info.st_mode):
                raise OSError("native ZFS lock is not a regular file")
            fchmod = getattr(os, "fchmod", None)
            if callable(fchmod):
                fchmod(descriptor, 0o600)
            try:
                import fcntl
            except ImportError:  # pragma: no cover - Windows tests use the thread lock
                fcntl = None  # type: ignore[assignment]
            if fcntl is not None:
                fcntl.flock(descriptor, fcntl.LOCK_EX)
            yield
        finally:
            os.close(descriptor)


def _valid_pool_guid(value: str) -> bool:
    return bool(_POOL_GUID_PATTERN.fullmatch(value) and 0 < int(value) <= 2**64 - 1)


from appliance._native_storage_pool_lifecycle import (  # noqa: E402
    _build_zfs_pool_export_plan,
    _build_zfs_pool_import_plan,
    _imported_pool_snapshots,
    _inspect_imported_pool_policy,
    _parse_importable_pools,
    apply_zfs_pool_export,
    apply_zfs_pool_import,
    exportable_zfs_pools,
    importable_zfs_pools,
    plan_zfs_pool_export,
    plan_zfs_pool_import,
)
from appliance._native_storage_pool_maintenance import (  # noqa: E402
    _build_zfs_mirror_replace_plan,
    _build_zfs_scrub_plan,
    _dataset_mount_policy,
    _dataset_snapshots,
    _device_size_bytes,
    _mirror_replacement_topology,
    _mount_target_is_safe,
    _pool_snapshot,
    _replacement_path_present,
    _status_config_rows,
    _verified_scrub_transition,
    _zfs_scan_snapshot,
    apply_zfs_mirror_replace,
    apply_zfs_scrub,
    plan_zfs_mirror_replace,
    plan_zfs_scrub,
    zfs_mirror_replacement_candidates,
    zfs_pool_maintenance,
    zfs_scan_snapshot,
)
from appliance._native_storage_pool_mirror import (  # noqa: E402
    _build_zfs_mirror_plan,
    _existing_zfs_pool_names,
    _inspect_zfs_mirror_devices,
    _mount_target_state,
    _pool_exists,
    _verify_created_pool,
    apply_zfs_mirror,
    inspect_blank_whole_disks,
    plan_zfs_mirror,
    zfs_mirror_candidates,
)

__all__ = [
    "apply_zfs_scrub",
    "apply_zfs_mirror_replace",
    "apply_zfs_mirror",
    "apply_zfs_pool_export",
    "apply_zfs_pool_import",
    "exportable_zfs_pools",
    "importable_zfs_pools",
    "inspect_blank_whole_disks",
    "plan_zfs_mirror",
    "plan_zfs_mirror_replace",
    "plan_zfs_pool_export",
    "plan_zfs_pool_import",
    "plan_zfs_scrub",
    "zfs_mirror_candidates",
    "zfs_mirror_replacement_candidates",
    "zfs_pool_maintenance",
    "zfs_scan_snapshot",
]
