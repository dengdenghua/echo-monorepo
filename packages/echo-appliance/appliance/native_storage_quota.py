"""Native storage submodule extracted from ``appliance.native_storage``."""

from __future__ import annotations

import csv
import io
import posixpath
import re
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

from appliance import native_storage as _ns
from appliance.omv_protocol import (
    QUOTA_PLAN_SCHEMA,
    validate_quota_desired,
    validate_zfs_pool_export_desired,
)


def _mount_read_only(mountpoint: str) -> bool:
    """Read the kernel's current mount flag without trusting a config file."""
    if _ns.shutil.which("findmnt") is None:
        return False
    options = _ns._run("findmnt", "-n", "-o", "OPTIONS", "-T", mountpoint, timeout=10.0)
    tokens = {item.strip().casefold() for item in options.split(",") if item.strip()}
    return "ro" in tokens and "rw" not in tokens


def _native_quota_tools_available() -> bool:
    """Return whether the standard kernel-quota command pair is installed."""
    return all(_ns.shutil.which(binary) is not None for binary in ("repquota", "setquota"))


def _native_command_tools_available(*binaries: str) -> bool:
    """Return whether every host command needed by one native write slice exists."""
    return all(_ns.shutil.which(binary) is not None for binary in binaries)


def _native_mdraid_check_scheduler_available() -> bool:
    return _ns._mdraid_scheduler_installed()


def _native_btrfs_scrub_scheduler_available() -> bool:
    return _ns._btrfs_scrub_scheduler_installed()


def _native_btrfs_snapshot_scheduler_available() -> bool:
    return _ns._btrfs_snapshot_scheduler_installed()


def _native_disk_idle_service_available() -> bool:
    return _ns._disk_idle_service_installed()


def _native_nut_usb_driver_available() -> bool:
    return any(
        (root / driver).is_file()
        for root in (Path("/usr/lib/nut"), Path("/lib/nut"))
        for driver in (
            "usbhid-ups",
            "blazer_usb",
            "nutdrv_qx",
            "bcmxcp_usb",
            "richcomm_usb",
            "tripplite_usb",
        )
    )


def _native_data_mountpoint(value: Any) -> bool:
    """Return whether a mountpoint belongs to an explicitly managed NAS root."""
    if not isinstance(value, str) or not value:
        return False
    # ``df``/``findmnt`` always report POSIX paths, even when their output is
    # exercised by the Windows test suite. Keep that comparison independent of
    # the host running the Python process, while retaining host-path support
    # for isolated native-volume tests.
    if posixpath.isabs(value):
        normalized = posixpath.normpath(value)
        roots = tuple(posixpath.normpath(root) for root in _ns._NATIVE_DATA_MOUNT_ROOTS)
        commonpath = posixpath.commonpath
    elif _ns.os.path.isabs(value):
        normalized = _ns.os.path.normpath(value)
        roots = tuple(_ns.os.path.normpath(root) for root in _ns._NATIVE_DATA_MOUNT_ROOTS)
        commonpath = _ns.os.path.commonpath
    else:
        return False
    for normalized_root in roots:
        try:
            if commonpath((normalized, normalized_root)) == normalized_root:
                return True
        except ValueError:
            continue
    return False


def _kernel_quota_enabled(mountpoint: str, subject_type: str) -> bool:
    """Return whether the mounted filesystem advertises the requested quota mode.

    ``repquota`` exits with a generic command error when a supported filesystem
    has the quota package installed but was mounted without quota accounting.
    Checking the kernel mount options first lets the API report that expected
    configuration gap as a validation error while retaining a best-effort
    fallback on hosts without ``findmnt``.
    """
    if _ns.shutil.which("findmnt") is None:
        return True
    options = _ns._run("findmnt", "-n", "-o", "OPTIONS", "-T", mountpoint, timeout=10.0)
    if not options:
        return True
    tokens = {item.strip().casefold() for item in options.split(",") if item.strip()}
    if subject_type == "user":
        enabled = any(
            token in {"quota", "usrquota", "uquota"} or token.startswith("usrjquota=")
            for token in tokens
        )
    else:
        enabled = any(
            token in {"quota", "grpquota", "gquota"} or token.startswith("grpjquota=")
            for token in tokens
        )
    if not enabled:
        raise ValueError(f"kernel {subject_type} quotas are not enabled on this filesystem")
    return True


def _run_write(*args: str, timeout: float = 60.0) -> None:
    """Run a mutating command; raise OSError with stderr on any failure."""
    try:
        completed = _ns.subprocess.run(
            list(args), capture_output=True, text=True, timeout=timeout, check=False
        )
    except (OSError, _ns.subprocess.SubprocessError) as exc:
        raise OSError(f"native command failed to start: {' '.join(args)}") from exc
    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout).strip() or f"exit {completed.returncode}"
        raise OSError(f"{args[0]} failed: {detail}")


def _run_write_stdin(*args: str, input_text: str, timeout: float = 30.0) -> None:
    """Run a mutating command that reads a secret from stdin."""
    try:
        completed = _ns.subprocess.run(
            list(args),
            input=input_text,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
    except (OSError, _ns.subprocess.SubprocessError) as exc:
        raise OSError(f"native command failed to start: {' '.join(args)}") from exc
    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout).strip() or f"exit {completed.returncode}"
        raise OSError(f"{args[0]} failed: {detail}")


def _run_read_checked(*args: str, timeout: float = 30.0) -> str:
    """Run a required read-back command and fail closed on missing/invalid state."""
    try:
        completed = _ns.subprocess.run(
            list(args), capture_output=True, text=True, timeout=timeout, check=False
        )
    except (OSError, _ns.subprocess.SubprocessError) as exc:
        raise OSError(f"native command failed to start: {' '.join(args)}") from exc
    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout).strip() or f"exit {completed.returncode}"
        raise OSError(f"{args[0]} failed: {detail}")
    return completed.stdout or ""


def _validated_zfs_dataset(value: Any) -> str:
    if (
        not isinstance(value, str)
        or len(value) > 255
        or _ns._ZFS_DATASET_PATTERN.fullmatch(value) is None
    ):
        raise OSError("mounted ZFS dataset name is invalid")
    return value


def _quota_property(desired: dict[str, Any]) -> str:
    prefix = "userquota" if desired["subjectType"] == "user" else "groupquota"
    return f"{prefix}@{desired['subjectName']}"


def _read_zfs_quota(dataset: str, desired: dict[str, Any]) -> int:
    """Read one quota in bytes; ``none`` and an unset value mean unlimited."""
    output = _ns._run_read_checked(
        "zfs",
        "get",
        "-H",
        "-p",
        "-o",
        "value",
        _ns._quota_property(desired),
        dataset,
    )
    lines = [line.strip() for line in output.splitlines() if line.strip()]
    if len(lines) != 1:
        raise OSError("ZFS quota read-back returned an invalid value")
    value = lines[0]
    if value in {"none", "-"}:
        return 0
    if not value.isdigit():
        raise OSError("ZFS quota read-back returned an invalid value")
    limit = int(value)
    if limit < 0 or limit > 2**63 - 1:
        raise OSError("ZFS quota read-back is outside the supported range")
    return limit


def _validated_quota_mountpoint(value: Any) -> str:
    """Validate a kernel-reported mountpoint before passing it to quota tools."""
    if (
        not isinstance(value, str)
        or not value
        or len(value) > 4096
        or "\x00" in value
        or not posixpath.isabs(value)
    ):
        raise OSError("mounted quota filesystem path is invalid")
    return posixpath.normpath(value)


def _quota_report_bytes(value: str) -> int:
    """Convert repquota's raw KiB value (and compatible unit suffixes) to bytes."""
    text = value.strip()
    if text.casefold() in {"", "-", "none"}:
        return 0
    match = re.fullmatch(r"([0-9]+(?:\.[0-9]+)?)\s*([kmgt]?)", text, re.IGNORECASE)
    if match is None:
        raise OSError("kernel quota report contains an invalid numeric value")
    try:
        number = Decimal(match.group(1))
    except (InvalidOperation, ValueError) as exc:
        raise OSError("kernel quota report contains an invalid numeric value") from exc
    multiplier = {
        "": 1024,
        "k": 1024,
        "m": 1024**2,
        "g": 1024**3,
        "t": 1024**4,
    }[match.group(2).casefold()]
    exact = number * multiplier
    if not exact.is_finite() or exact != exact.to_integral_value():
        raise OSError("kernel quota report contains a fractional byte value")
    result = int(exact)
    if result < 0 or result > 2**63 - 1:
        raise OSError("kernel quota report is outside the supported range")
    return result


def _quota_usage_text(value: int) -> str:
    for multiplier, suffix in (
        (1024**4, "TiB"),
        (1024**3, "GiB"),
        (1024**2, "MiB"),
        (1024, "KiB"),
    ):
        if value and value % multiplier == 0:
            return f"{value // multiplier} {suffix}"
    return f"{value} B"


def _read_kernel_quota(mountpoint: str, desired: dict[str, Any]) -> dict[str, Any]:
    """Read one existing user/group limit through the kernel quota report."""
    subject_type = desired["subjectType"]
    report = _ns._run_read_checked(
        "repquota",
        "-v",
        "-O",
        "csv",
        "-u" if subject_type == "user" else "-g",
        mountpoint,
        timeout=60.0,
    )
    if len(report.encode("utf-8", errors="replace")) > _ns._QUOTA_REPORT_MAX_BYTES:
        raise OSError("kernel quota report is too large")
    expected_header = "User" if subject_type == "user" else "Group"
    header_found = False
    matching: list[list[str]] = []
    try:
        rows = csv.reader(io.StringIO(report))
        for row in rows:
            if not row:
                continue
            if not header_found:
                if (
                    len(row) >= 11
                    and row[0].strip() == expected_header
                    and row[1].strip() in {"SpaceStatus", "BlockStatus"}
                ):
                    header_found = True
                continue
            if len(row) < 11:
                continue
            if row[0].strip() == desired["subjectName"]:
                matching.append(row)
    except csv.Error as exc:
        raise OSError("kernel quota report is not valid CSV") from exc
    if not header_found:
        raise OSError("kernel quota report has no recognized header")
    if len(matching) > 1:
        raise OSError("kernel quota subject is not unique")
    if not matching:
        return {
            "type": subject_type,
            "name": desired["subjectName"],
            "hardLimitBytes": 0,
            "used": "0 B",
        }
    row = matching[0]
    return {
        "type": subject_type,
        "name": desired["subjectName"],
        "hardLimitBytes": _ns._quota_report_bytes(row[5]),
        "used": _ns._quota_usage_text(_ns._quota_report_bytes(row[3])),
    }


def _set_kernel_quota(
    mountpoint: str,
    desired: dict[str, Any],
    hard_limit_bytes: int,
) -> None:
    """Set only the block hard limit; inode and soft limits remain unlimited."""
    _ns._run_write(
        "setquota",
        "-u" if desired["subjectType"] == "user" else "-g",
        desired["subjectName"],
        "0",
        str(hard_limit_bytes // 1024),
        "0",
        "0",
        mountpoint,
    )


def _native_quota_context(
    desired: dict[str, Any],
) -> tuple[dict[str, Any], tuple[str, str], dict[str, Any]]:
    filesystem = next(
        (
            entry
            for entry in _ns.filesystems()
            if _ns._filesystem_ref(entry) == desired["filesystemUuid"]
        ),
        None,
    )
    if filesystem is None:
        raise ValueError("filesystemUuid does not match any mounted filesystem")
    if filesystem.get("readOnly"):
        raise ValueError("quota filesystem is read-only")
    if filesystem.get("mountOptionsKnown") is False:
        raise ValueError("quota filesystem mount options are unavailable")
    if not _ns._native_data_mountpoint(filesystem.get("mountpoint")):
        raise ValueError("quota filesystem is outside the managed NAS data roots")
    filesystem_type = str(filesystem.get("type") or "").casefold()
    if filesystem_type == "zfs":
        if filesystem.get("supportsQuota") is False:
            raise ValueError("native quota is not enabled on this ZFS dataset")
        dataset = _ns._validated_zfs_dataset(filesystem.get("devicefile"))
        _ns._principal_id(desired["subjectType"], desired["subjectName"])
        current = {
            "type": desired["subjectType"],
            "name": desired["subjectName"],
            "hardLimitBytes": _ns._read_zfs_quota(dataset, desired),
            "used": "unknown",
        }
        return filesystem, ("zfs", dataset), current
    if filesystem_type in _ns._NATIVE_KERNEL_QUOTA_FILESYSTEMS:
        if not _ns._native_quota_tools_available():
            raise ValueError("native kernel quota tools are not installed on this host")
        mountpoint = _ns._validated_quota_mountpoint(filesystem.get("mountpoint"))
        if _ns._mount_read_only(mountpoint):
            raise ValueError("quota filesystem is read-only")
        _ns._principal_id(desired["subjectType"], desired["subjectName"])
        _ns._kernel_quota_enabled(mountpoint, desired["subjectType"])
        return filesystem, ("kernel", mountpoint), _ns._read_kernel_quota(mountpoint, desired)
    raise ValueError("native quota requires a ZFS dataset or ext2/3/4/XFS kernel quota")


def _public_quota_filesystem(filesystem: dict[str, Any], filesystem_ref: str) -> dict[str, Any]:
    label = filesystem.get("label")
    if not isinstance(label, str) or any(character < " " for character in label):
        label = ""
    return {
        "uuid": filesystem_ref,
        "label": label[:256],
        "type": str(filesystem.get("type") or "")[:64],
        "readOnly": bool(filesystem.get("readOnly")),
        "supportsQuota": True,
    }


def _build_quota_plan(desired: dict[str, Any]) -> dict[str, Any]:
    desired = validate_quota_desired(dict(desired))
    filesystem, backend, current = _ns._native_quota_context(desired)
    backend_kind, backend_target = backend
    filesystem_ref = _ns._filesystem_ref(filesystem)
    changed = current["hardLimitBytes"] != desired["hardLimitBytes"]
    base_revision = _ns._canonical_hash(
        {
            "filesystem": {
                "uuid": filesystem_ref,
                "backend": backend_kind,
                "target": backend_target,
                "type": filesystem.get("type"),
                "readOnly": filesystem.get("readOnly", False),
                "supportsQuota": filesystem.get("supportsQuota", True),
            },
            "subject": current,
        }
    )
    plan_id = _ns._canonical_hash(
        {
            "schema": QUOTA_PLAN_SCHEMA,
            "baseRevision": base_revision,
            "desired": desired,
        }
    )
    changes = (
        [
            {
                "field": "hardLimitBytes",
                "before": current["hardLimitBytes"],
                "after": desired["hardLimitBytes"],
            }
        ]
        if changed
        else []
    )
    return {
        "schema": QUOTA_PLAN_SCHEMA,
        "planId": plan_id,
        "baseRevision": base_revision,
        "operation": "update" if changed else "none",
        "requiresApproval": changed,
        "filesystem": _ns._public_quota_filesystem(filesystem, filesystem_ref),
        "subject": current,
        "desired": desired,
        "changes": changes,
        "safety": {
            "scope": "filesystemUserOrGroup",
            "protocolCoverage": ["local", "SMB", "NFS"],
            "sharedFolderQuota": "notSupportedByOmvQuotaRpc",
            "adapter": "zfs-userquota" if backend_kind == "zfs" else "kernel-setquota",
            "minimumUnitBytes": 1024,
        },
        "source": "native",
    }


def plan_quota(desired_state: dict[str, Any]) -> dict[str, Any]:
    """Preview a user/group quota on a mounted ZFS or kernel-quota filesystem."""
    desired = validate_quota_desired(dict(desired_state))
    return _ns._build_quota_plan(desired)


def apply_quota(desired_state: dict[str, Any], plan_id: str) -> dict[str, Any]:
    """Apply a user/group quota through the filesystem's native quota adapter."""
    desired = validate_quota_desired(dict(desired_state))
    plan = _ns._build_quota_plan(desired)
    if plan["planId"] != plan_id:
        raise ValueError("quota plan is stale; preview the change again")
    if plan["operation"] == "none":
        return {**plan, "applied": False, "verified": True}

    _filesystem, backend, current = _ns._native_quota_context(desired)
    backend_kind, backend_target = backend
    original_limit = current["hardLimitBytes"]
    failure_label = "ZFS quota" if backend_kind == "zfs" else "kernel quota"
    try:
        if backend_kind == "zfs":
            subject = _ns._quota_property(desired)
            limit = "none" if desired["hardLimitBytes"] == 0 else str(desired["hardLimitBytes"])
            _ns._run_write("zfs", "set", f"{subject}={limit}", backend_target)
            observed_limit = _ns._read_zfs_quota(backend_target, desired)
            verification_error = "ZFS quota write-back verification failed"
        else:
            _ns._set_kernel_quota(backend_target, desired, desired["hardLimitBytes"])
            observed_limit = _ns._read_kernel_quota(backend_target, desired)["hardLimitBytes"]
            verification_error = "kernel quota write-back verification failed"
        if observed_limit != desired["hardLimitBytes"]:
            raise OSError(verification_error)
    except Exception as exc:
        try:
            if backend_kind == "zfs":
                rollback = "none" if original_limit == 0 else str(original_limit)
                _ns._run_write("zfs", "set", f"{subject}={rollback}", backend_target)
                restored_limit = _ns._read_zfs_quota(backend_target, desired)
                rollback_error = "ZFS quota rollback was not verified"
            else:
                _ns._set_kernel_quota(backend_target, desired, original_limit)
                restored_limit = _ns._read_kernel_quota(backend_target, desired)["hardLimitBytes"]
                rollback_error = "kernel quota rollback was not verified"
            if restored_limit != original_limit:
                raise OSError(rollback_error)
        except Exception as rollback_exc:
            raise OSError(
                f"{failure_label} update failed and rollback also failed; inspect the filesystem immediately"
            ) from rollback_exc
        if isinstance(exc, (OSError, ValueError)):
            raise
        raise OSError(f"{failure_label} update failed") from exc
    return {
        **plan,
        "applied": True,
        "verified": True,
        "quota": {
            "filesystemUuid": desired["filesystemUuid"],
            "subjectType": desired["subjectType"],
            "subjectName": desired["subjectName"],
            "hardLimitBytes": desired["hardLimitBytes"],
        },
    }


def _zfs_pool_managed_dependencies(pool_name: str) -> list[dict[str, str]]:
    """Return managed shares rooted anywhere inside one Echo ZFS pool."""
    pool_root = _ns._NATIVE_ZFS_MOUNT_ROOT / pool_name
    dependencies: list[dict[str, str]] = []
    for entry in _ns._registry_load(strict=True):
        path = _ns._native_registered_path(entry)
        try:
            path.relative_to(pool_root)
        except ValueError:
            continue
        folder_uuid = _ns._registered_uuid(entry, strict=True)
        folder_name = _ns._registered_relative_name(entry, strict=True)
        assert folder_uuid is not None
        assert folder_name is not None
        dependencies.append({"uuid": folder_uuid, "name": folder_name})
    return sorted(dependencies, key=lambda item: (item["name"], item["uuid"]))


def exportable_zfs_pools() -> list[dict[str, Any]]:
    """List Echo-layout pools with no managed share dependency."""
    with _ns._registry_transaction():
        return [
            pool
            for pool in _ns._exportable_zfs_pools()
            if not _ns._zfs_pool_managed_dependencies(pool["name"])
        ]


def plan_zfs_pool_export(desired_state: dict[str, Any]) -> dict[str, Any]:
    """Preview a non-force export after proving managed shares are detached."""
    desired = validate_zfs_pool_export_desired(dict(desired_state))
    with _ns._registry_transaction():
        dependencies = _ns._zfs_pool_managed_dependencies(desired["name"])
        return _ns._plan_zfs_pool_export(desired, dependencies)


def apply_zfs_pool_export(desired_state: dict[str, Any], plan_id: str) -> dict[str, Any]:
    """Export one exact pool while holding the share registry snapshot stable."""
    desired = validate_zfs_pool_export_desired(dict(desired_state))
    with _ns._registry_transaction():
        dependencies = _ns._zfs_pool_managed_dependencies(desired["name"])
        return _ns._apply_zfs_pool_export(desired, plan_id, dependencies)
