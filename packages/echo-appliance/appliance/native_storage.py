"""Native (OpenMediaVault-free) storage plane.

Storage source built exclusively on standard Linux tooling that
already ships with the appliance: ``zpool``, ``lsblk``, ``df`` and
``smartctl``. The kernel — not a third-party NAS panel — is the single source
of truth for device state, so no parallel storage state is ever maintained.

Payloads intentionally match the versioned OMV-compatible API contracts, so
the existing appliance UI works identically with or without OpenMediaVault
installed. The native runtime imports only the protocol definitions; it does
not load the optional bridge client or its HTTP transport:

    /status       -> OmvStatus
    /health       -> OmvHealthSnapshot
    /filesystems  -> OmvFilesystem[]
    /smart        -> OmvSmart
    /smart/devices-> OmvSmartDevice[]
    /topology     -> OmvStorageTopology

Write support is deliberately split into narrow desired/plan/apply slices.
Shared folders are limited to registered directories on mounted NAS volumes;
privileges only touch the selected directory's non-recursive POSIX ACL; NFS
only owns one generated file below ``/etc/exports.d``. Pool and volume writes
are limited to separately reviewed two-blank-disk ZFS, md RAID1, and Btrfs
RAID1 creators, Echo-layout ZFS export/import, and one-failed-member blank-disk
replacement for ZFS mirrors, md RAID1, and mounted Echo-managed Btrfs RAID1.
ZFS and Btrfs scrub start is exposed with read-back maintenance state. Pool deletion,
expansion, general replacement, recursive permission changes,
signature wiping, and arbitrary protocol options remain outside this module.
"""

from __future__ import annotations

import hashlib
import json
import os as os
import re
import shutil as shutil
import stat as _stat_module
import subprocess as subprocess
import tempfile as tempfile
import threading
import uuid as uuid_module
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from appliance import btrfs_scrub_schedule_policy as _btrfs_scrub_schedule_policy
from appliance import btrfs_snapshot_schedule_policy as _btrfs_snapshot_schedule_policy
from appliance import disk_idle_policy as _disk_idle_policy
from appliance import mdraid_check_schedule_policy as _mdraid_check_schedule_policy
from appliance import native_btrfs_health as _native_btrfs_health
from appliance import native_dlna as native_dlna
from appliance import native_firewall as native_firewall
from appliance import native_storage_pool as _native_storage_pool
from appliance import native_time_machine as native_time_machine
from appliance import native_webdav_control as native_webdav_control
from appliance.native_btrfs import apply_btrfs_raid1, btrfs_raid1_candidates, plan_btrfs_raid1
from appliance.native_btrfs_replace import (
    apply_btrfs_replace,
    btrfs_replacement_candidates,
    plan_btrfs_replace,
)
from appliance.native_btrfs_scrub import (
    apply_btrfs_scrub,
    btrfs_scrub_maintenance,
    plan_btrfs_scrub,
)
from appliance.native_ext4 import apply_ext4_volume, ext4_volume_candidates, plan_ext4_volume
from appliance.native_ext4_check import apply_ext4_check, ext4_check_inventory, plan_ext4_check
from appliance.native_mdraid import apply_mdraid1, mdraid1_candidates, plan_mdraid1
from appliance.native_mdraid_check import (
    apply_mdraid_check,
    mdraid_maintenance,
    plan_mdraid_check,
)
from appliance.native_mdraid_replace import (
    apply_mdraid1_replace,
    mdraid1_replacement_candidates,
    plan_mdraid1_replace,
)
from appliance.native_storage_accounts import (
    _ACL_TO_PERMISSION as _ACL_TO_PERMISSION,
)
from appliance.native_storage_accounts import (
    _PERMISSION_TO_ACL as _PERMISSION_TO_ACL,
)
from appliance.native_storage_accounts import (
    _acl_entries as _acl_entries,
)
from appliance.native_storage_accounts import (
    _acl_permission as _acl_permission,
)
from appliance.native_storage_accounts import (
    _build_group_plan as _build_group_plan,
)
from appliance.native_storage_accounts import (
    _build_share_privilege_plan as _build_share_privilege_plan,
)
from appliance.native_storage_accounts import (
    _build_user_password_plan as _build_user_password_plan,
)
from appliance.native_storage_accounts import (
    _build_user_plan as _build_user_plan,
)
from appliance.native_storage_accounts import (
    _constrained_user_snapshot as _constrained_user_snapshot,
)
from appliance.native_storage_accounts import (
    _group_exists as _group_exists,
)
from appliance.native_storage_accounts import (
    _native_folder_path as _native_folder_path,
)
from appliance.native_storage_accounts import (
    _native_registered_folder_status as _native_registered_folder_status,
)
from appliance.native_storage_accounts import (
    _posix_user_snapshot as _posix_user_snapshot,
)
from appliance.native_storage_accounts import (
    _principal_id as _principal_id,
)
from appliance.native_storage_accounts import (
    _read_acl as _read_acl,
)
from appliance.native_storage_accounts import (
    _require_posix_accounts as _require_posix_accounts,
)
from appliance.native_storage_accounts import (
    _set_user_secret as _set_user_secret,
)
from appliance.native_storage_accounts import (
    _share_privilege_context as _share_privilege_context,
)
from appliance.native_storage_accounts import (
    _user_exists as _user_exists,
)
from appliance.native_storage_accounts import (
    apply_group as apply_group,
)
from appliance.native_storage_accounts import (
    apply_share_privilege as apply_share_privilege,
)
from appliance.native_storage_accounts import (
    apply_user as apply_user,
)
from appliance.native_storage_accounts import (
    apply_user_password as apply_user_password,
)
from appliance.native_storage_accounts import (
    plan_group as plan_group,
)
from appliance.native_storage_accounts import (
    plan_share_privilege as plan_share_privilege,
)
from appliance.native_storage_accounts import (
    plan_user as plan_user,
)
from appliance.native_storage_accounts import (
    plan_user_password as plan_user_password,
)
from appliance.native_storage_accounts import (
    share_privileges as share_privileges,
)
from appliance.native_storage_folder_ops import (
    _atomic_text_save as _atomic_text_save,
)
from appliance.native_storage_folder_ops import (
    _build_shared_folder_delete_plan as _build_shared_folder_delete_plan,
)
from appliance.native_storage_folder_ops import (
    _build_shared_folder_detach_plan as _build_shared_folder_detach_plan,
)
from appliance.native_storage_folder_ops import (
    _build_shared_folder_rename_plan as _build_shared_folder_rename_plan,
)
from appliance.native_storage_folder_ops import (
    _directory_is_empty as _directory_is_empty,
)
from appliance.native_storage_folder_ops import (
    _make_private as _make_private,
)
from appliance.native_storage_folder_ops import (
    _read_regular_text as _read_regular_text,
)
from appliance.native_storage_folder_ops import (
    _registry_load as _registry_load,
)
from appliance.native_storage_folder_ops import (
    _registry_save as _registry_save,
)
from appliance.native_storage_folder_ops import (
    _registry_transaction as _registry_transaction,
)
from appliance.native_storage_folder_ops import (
    _restore_deleted_shared_folder as _restore_deleted_shared_folder,
)
from appliance.native_storage_folder_ops import (
    _restore_managed_text as _restore_managed_text,
)
from appliance.native_storage_folder_ops import (
    _shared_folder_detach_dependencies as _shared_folder_detach_dependencies,
)
from appliance.native_storage_folder_ops import (
    apply_shared_folder_delete as apply_shared_folder_delete,
)
from appliance.native_storage_folder_ops import (
    apply_shared_folder_detach as apply_shared_folder_detach,
)
from appliance.native_storage_folder_ops import (
    apply_shared_folder_rename as apply_shared_folder_rename,
)
from appliance.native_storage_folder_ops import (
    plan_shared_folder_delete as plan_shared_folder_delete,
)
from appliance.native_storage_folder_ops import (
    plan_shared_folder_detach as plan_shared_folder_detach,
)
from appliance.native_storage_folder_ops import (
    plan_shared_folder_rename as plan_shared_folder_rename,
)
from appliance.native_storage_folders import (
    _build_shared_folder_plan as _build_shared_folder_plan,
)
from appliance.native_storage_folders import (
    _configure_shared_folder as _configure_shared_folder,
)
from appliance.native_storage_folders import (
    _create_shared_folder_storage as _create_shared_folder_storage,
)
from appliance.native_storage_folders import (
    _delete_shared_folder_storage as _delete_shared_folder_storage,
)
from appliance.native_storage_folders import (
    _filesystem_ref as _filesystem_ref,
)
from appliance.native_storage_folders import (
    _filesystem_uuid as _filesystem_uuid,
)
from appliance.native_storage_folders import (
    _is_native_share_target as _is_native_share_target,
)
from appliance.native_storage_folders import (
    _public_devicefile as _public_devicefile,
)
from appliance.native_storage_folders import (
    _public_shared_folder_entry as _public_shared_folder_entry,
)
from appliance.native_storage_folders import (
    _registered_relative_name as _registered_relative_name,
)
from appliance.native_storage_folders import (
    _registered_storage_kind as _registered_storage_kind,
)
from appliance.native_storage_folders import (
    _registered_uuid as _registered_uuid,
)
from appliance.native_storage_folders import (
    _registry_folder_entry as _registry_folder_entry,
)
from appliance.native_storage_folders import (
    _share_uuid as _share_uuid,
)
from appliance.native_storage_folders import (
    _shared_folder_target_payload as _shared_folder_target_payload,
)
from appliance.native_storage_folders import (
    _smb_share_uuid as _smb_share_uuid,
)
from appliance.native_storage_folders import (
    _target_state as _target_state,
)
from appliance.native_storage_folders import (
    _users_group_gid as _users_group_gid,
)
from appliance.native_storage_folders import (
    _verify_btrfs_subvolume as _verify_btrfs_subvolume,
)
from appliance.native_storage_folders import (
    _verify_shared_folder as _verify_shared_folder,
)
from appliance.native_storage_folders import (
    _verify_shared_folder_storage as _verify_shared_folder_storage,
)
from appliance.native_storage_folders import (
    _writable_targets as _writable_targets,
)
from appliance.native_storage_folders import (
    apply_shared_folder as apply_shared_folder,
)
from appliance.native_storage_folders import (
    plan_shared_folder as plan_shared_folder,
)
from appliance.native_storage_nfs import (
    _NFS_EXPORT_OPTIONS as _NFS_EXPORT_OPTIONS,
)
from appliance.native_storage_nfs import (
    _build_nfs_plan as _build_nfs_plan,
)
from appliance.native_storage_nfs import (
    _build_nfs_remove_plan as _build_nfs_remove_plan,
)
from appliance.native_storage_nfs import (
    _native_protocol_firewall_desired as _native_protocol_firewall_desired,
)
from appliance.native_storage_nfs import (
    _native_protocol_firewall_enabled as _native_protocol_firewall_enabled,
)
from appliance.native_storage_nfs import (
    _native_registered_path as _native_registered_path,
)
from appliance.native_storage_nfs import (
    _native_samba_firewall_required as _native_samba_firewall_required,
)
from appliance.native_storage_nfs import (
    _nfs_exports_load as _nfs_exports_load,
)
from appliance.native_storage_nfs import (
    _nfs_registered_path as _nfs_registered_path,
)
from appliance.native_storage_nfs import (
    _nfs_removal_context as _nfs_removal_context,
)
from appliance.native_storage_nfs import (
    _nfs_rule_path as _nfs_rule_path,
)
from appliance.native_storage_nfs import (
    _nfs_uuid as _nfs_uuid,
)
from appliance.native_storage_nfs import (
    _render_nfs_exports as _render_nfs_exports,
)
from appliance.native_storage_nfs import (
    _sync_native_protocol_firewall as _sync_native_protocol_firewall,
)
from appliance.native_storage_nfs import (
    _validated_nfs_export_entries as _validated_nfs_export_entries,
)
from appliance.native_storage_nfs import (
    _verify_live_nfs as _verify_live_nfs,
)
from appliance.native_storage_nfs import (
    _verify_live_nfs_absent as _verify_live_nfs_absent,
)
from appliance.native_storage_nfs import (
    _verify_native_protocol_firewall as _verify_native_protocol_firewall,
)
from appliance.native_storage_nfs import (
    apply_nfs as apply_nfs,
)
from appliance.native_storage_nfs import (
    apply_nfs_remove as apply_nfs_remove,
)
from appliance.native_storage_nfs import (
    plan_nfs as plan_nfs,
)
from appliance.native_storage_nfs import (
    plan_nfs_remove as plan_nfs_remove,
)
from appliance.native_storage_pool import (
    apply_zfs_mirror,
    apply_zfs_mirror_replace,
    apply_zfs_pool_import,
    apply_zfs_scrub,
    importable_zfs_pools,
    plan_zfs_mirror,
    plan_zfs_mirror_replace,
    plan_zfs_pool_import,
    plan_zfs_scrub,
    zfs_mirror_candidates,
    zfs_mirror_replacement_candidates,
    zfs_pool_maintenance,
)
from appliance.native_storage_probe import (
    Probe as Probe,
)
from appliance.native_storage_probe import (
    evidence as evidence,
)
from appliance.native_storage_probe import (
    health_observation as health_observation,
)
from appliance.native_storage_probe import (
    observation as observation,
)
from appliance.native_storage_probe import (
    parsed as parsed,
)
from appliance.native_storage_probe import (
    run_readonly as run_readonly,
)
from appliance.native_storage_probes import (
    _NATIVE_WRITE_CAPABILITIES as _NATIVE_WRITE_CAPABILITIES,
)
from appliance.native_storage_probes import (
    _native_health_alert as _native_health_alert,
)
from appliance.native_storage_probes import (
    _native_write_capabilities as _native_write_capabilities,
)
from appliance.native_storage_probes import (
    _probe_block_devices as _probe_block_devices,
)
from appliance.native_storage_probes import (
    _probe_filesystems as _probe_filesystems,
)
from appliance.native_storage_probes import (
    _probe_md_arrays as _probe_md_arrays,
)
from appliance.native_storage_probes import (
    _probe_smart_device as _probe_smart_device,
)
from appliance.native_storage_probes import (
    _probe_smart_devices as _probe_smart_devices,
)
from appliance.native_storage_probes import (
    _probe_zfs_pools as _probe_zfs_pools,
)
from appliance.native_storage_probes import (
    _smart_json as _smart_json,
)
from appliance.native_storage_probes import (
    _usage_alerts as _usage_alerts,
)
from appliance.native_storage_probes import (
    _zfs_level as _zfs_level,
)
from appliance.native_storage_probes import (
    _zfs_maintenance_operation as _zfs_maintenance_operation,
)

# Submodule re-exports preserved on the native_storage facade.
from appliance.native_storage_probes import (
    block_devices as block_devices,
)
from appliance.native_storage_probes import (
    filesystems as filesystems,
)
from appliance.native_storage_probes import (
    md_arrays as md_arrays,
)
from appliance.native_storage_probes import (
    smart_devices as smart_devices,
)
from appliance.native_storage_probes import (
    smart_report as smart_report,
)
from appliance.native_storage_probes import (
    status as status,
)
from appliance.native_storage_probes import (
    storage_health as storage_health,
)
from appliance.native_storage_probes import (
    storage_topology as storage_topology,
)
from appliance.native_storage_probes import (
    zfs_pools as zfs_pools,
)
from appliance.native_storage_quota import (
    _build_quota_plan as _build_quota_plan,
)
from appliance.native_storage_quota import (
    _kernel_quota_enabled as _kernel_quota_enabled,
)
from appliance.native_storage_quota import (
    _mount_read_only as _mount_read_only,
)
from appliance.native_storage_quota import (
    _native_btrfs_scrub_scheduler_available as _native_btrfs_scrub_scheduler_available,
)
from appliance.native_storage_quota import (
    _native_btrfs_snapshot_scheduler_available as _native_btrfs_snapshot_scheduler_available,
)
from appliance.native_storage_quota import (
    _native_command_tools_available as _native_command_tools_available,
)
from appliance.native_storage_quota import (
    _native_data_mountpoint as _native_data_mountpoint,
)
from appliance.native_storage_quota import (
    _native_disk_idle_service_available as _native_disk_idle_service_available,
)
from appliance.native_storage_quota import (
    _native_mdraid_check_scheduler_available as _native_mdraid_check_scheduler_available,
)
from appliance.native_storage_quota import (
    _native_nut_usb_driver_available as _native_nut_usb_driver_available,
)
from appliance.native_storage_quota import (
    _native_quota_context as _native_quota_context,
)
from appliance.native_storage_quota import (
    _native_quota_tools_available as _native_quota_tools_available,
)
from appliance.native_storage_quota import (
    _public_quota_filesystem as _public_quota_filesystem,
)
from appliance.native_storage_quota import (
    _quota_property as _quota_property,
)
from appliance.native_storage_quota import (
    _quota_report_bytes as _quota_report_bytes,
)
from appliance.native_storage_quota import (
    _quota_usage_text as _quota_usage_text,
)
from appliance.native_storage_quota import (
    _read_kernel_quota as _read_kernel_quota,
)
from appliance.native_storage_quota import (
    _read_zfs_quota as _read_zfs_quota,
)
from appliance.native_storage_quota import (
    _run_read_checked as _run_read_checked,
)
from appliance.native_storage_quota import (
    _run_write as _run_write,
)
from appliance.native_storage_quota import (
    _run_write_stdin as _run_write_stdin,
)
from appliance.native_storage_quota import (
    _set_kernel_quota as _set_kernel_quota,
)
from appliance.native_storage_quota import (
    _validated_quota_mountpoint as _validated_quota_mountpoint,
)
from appliance.native_storage_quota import (
    _validated_zfs_dataset as _validated_zfs_dataset,
)
from appliance.native_storage_quota import (
    _zfs_pool_managed_dependencies as _zfs_pool_managed_dependencies,
)
from appliance.native_storage_quota import (
    apply_quota as apply_quota,
)
from appliance.native_storage_quota import (
    apply_zfs_pool_export as apply_zfs_pool_export,
)
from appliance.native_storage_quota import (
    exportable_zfs_pools as exportable_zfs_pools,
)
from appliance.native_storage_quota import (
    plan_quota as plan_quota,
)
from appliance.native_storage_quota import (
    plan_zfs_pool_export as plan_zfs_pool_export,
)
from appliance.native_storage_smb import (
    _SYSTEM_UID_FLOOR as _SYSTEM_UID_FLOOR,
)
from appliance.native_storage_smb import (
    _build_smb_plan as _build_smb_plan,
)
from appliance.native_storage_smb import (
    _etc_entries as _etc_entries,
)
from appliance.native_storage_smb import (
    _is_visible_nas_group as _is_visible_nas_group,
)
from appliance.native_storage_smb import (
    _is_visible_nas_user as _is_visible_nas_user,
)
from appliance.native_storage_smb import (
    _native_nfs_shares as _native_nfs_shares,
)
from appliance.native_storage_smb import (
    _native_smb_users_group_available as _native_smb_users_group_available,
)
from appliance.native_storage_smb import (
    _nfs_service_available as _nfs_service_available,
)
from appliance.native_storage_smb import (
    _resolve_shared_folder as _resolve_shared_folder,
)
from appliance.native_storage_smb import (
    _restore_smb_usershare as _restore_smb_usershare,
)
from appliance.native_storage_smb import (
    _samba_service_available as _samba_service_available,
)
from appliance.native_storage_smb import (
    _samba_setting as _samba_setting,
)
from appliance.native_storage_smb import (
    _samba_usershares as _samba_usershares,
)
from appliance.native_storage_smb import (
    _smb_info_matches_acl as _smb_info_matches_acl,
)
from appliance.native_storage_smb import (
    _smb_info_read_only as _smb_info_read_only,
)
from appliance.native_storage_smb import (
    _smb_info_targets_path as _smb_info_targets_path,
)
from appliance.native_storage_smb import (
    _smb_users_group_sid as _smb_users_group_sid,
)
from appliance.native_storage_smb import (
    _smb_usershare_info as _smb_usershare_info,
)
from appliance.native_storage_smb import (
    apply_smb as apply_smb,
)
from appliance.native_storage_smb import (
    plan_smb as plan_smb,
)
from appliance.native_storage_smb import (
    sharing_overview as sharing_overview,
)
from appliance.omv_protocol import (
    validate_devicefile,
)

stat_module = _stat_module
_btrfs_scrub_scheduler_installed = _btrfs_scrub_schedule_policy.scheduler_installed
_btrfs_snapshot_scheduler_installed = _btrfs_snapshot_schedule_policy.scheduler_installed
_disk_idle_service_installed = _disk_idle_policy.service_installed
_mdraid_scheduler_installed = _mdraid_check_schedule_policy.scheduler_installed
_probe_btrfs_filesystems = _native_btrfs_health.probe_btrfs_filesystems
_apply_zfs_pool_export = _native_storage_pool.apply_zfs_pool_export
_exportable_zfs_pools = _native_storage_pool.exportable_zfs_pools
_plan_zfs_pool_export = _native_storage_pool.plan_zfs_pool_export

SCHEMA_VERSION = 1


SHARED_FOLDER_PLAN_SCHEMA = "echo.omv.shared-folder-plan.v1"


_NATIVE_SHARE_REGISTRY = Path("/var/lib/echo-os/native-shared-folders.json")


_NATIVE_NFS_EXPORTS = Path("/etc/exports.d/echo-os.exports")


_NATIVE_ZFS_MOUNT_ROOT = Path("/data")


_STORAGE_UUID_NAMESPACE = uuid_module.UUID("6f1e0d5c-3a34-4f5e-9a52-1f65c3b07a11")


_REGISTRY_THREAD_LOCK = threading.RLock()


_NATIVE_DATA_MOUNT_ROOTS = ("/data", "/mnt", "/srv", "/fs", "/volume")


_ZFS_DATASET_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]*(?:/[A-Za-z0-9][A-Za-z0-9._:-]*)*")


_NATIVE_KERNEL_QUOTA_FILESYSTEMS = frozenset({"ext2", "ext3", "ext4", "xfs"})


_QUOTA_REPORT_MAX_BYTES = 1024 * 1024


_PSEUDO_FS = {
    "tmpfs",
    "devtmpfs",
    "proc",
    "sysfs",
    "cgroup",
    "cgroup2",
    "devpts",
    "securityfs",
    "pstore",
    "bpf",
    "tracefs",
    "debugfs",
    "configfs",
    "fusectl",
    "ramfs",
    "hugetlbfs",
    "mqueue",
    "autofs",
    "binfmt_misc",
    "efivarfs",
    "nsfs",
    "overlay",
}


_ZFS_HEALTH_TO_STATE = {
    "ONLINE": "healthy",
    "DEGRADED": "degraded",
    "FAULTED": "critical",
    "OFFLINE": "critical",
    "UNAVAIL": "critical",
    "REMOVED": "warning",
    "SUSPENDED": "warning",
}


_MD_STATE_MAP = {
    "UU": "healthy",
    "UUU": "healthy",
    "clean": "healthy",
    "active": "healthy",
    "recovering": "recovering",
    "resync": "recovering",
    "resyncing": "recovering",
    "check": "checking",
    "checking": "checking",
    "repair": "checking",
    "degraded": "degraded",
    "inactive": "inactive",
}


_USAGE_WARN_PERCENT = 85


_USAGE_CRITICAL_PERCENT = 95


_MIN_DISK_BYTES = 1024**3


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _run(*args: str, timeout: float = 20.0) -> str:
    """Return read-only stdout with failure evidence retained on the string."""
    return run_readonly(args, timeout=timeout)


class _SmartPayload(dict[str, Any]):
    probe_evidence: dict[str, Any]


def _run_json(*args: str, timeout: float = 25.0) -> dict[str, Any]:
    """Preserve usable SMART JSON and distinguish exit-status health bits."""
    output = run_readonly(args, timeout=timeout, smart=True)
    probe_evidence = evidence("smart", _now(), output, target=args[-1])
    try:
        payload = json.loads(output or getattr(output, "partial_stdout", ""))
    except (json.JSONDecodeError, ValueError):
        payload = None
    if not isinstance(payload, dict):
        parsed(probe_evidence, 0, invalid=True)
        payload = {}
    result = _SmartPayload(payload)
    result.probe_evidence = probe_evidence
    return result


def _int(value: Any) -> int | None:
    try:
        return int(value)
    except (TypeError, ValueError, OverflowError):
        return None


def _percent(used: int | None, total: int | None) -> int | None:
    if used is None or not total or total <= 0:
        return None
    return max(0, min(100, int(round(used * 100.0 / total))))


def volume_uuid(mountpoint: str) -> str:
    """Deterministic UUID for a mountpoint (stable across reboots)."""
    return str(uuid_module.uuid5(_STORAGE_UUID_NAMESPACE, f"echo-storage:{mountpoint}"))


def _canonical_hash(payload: Any) -> str:
    canonical = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


class NativeStorageAuthority:
    """Storage-provider surface used by the account and data-access layers.

    The active native provider is backed by the host itself (system users,
    mounts, and Samba usershares). It keeps the same duck-typed read contract
    as the optional OMV compatibility provider without importing that client.
    """

    configured = True
    admin_url = None

    def ping(self) -> bool:
        return bool(block_devices())

    def sharing_overview(self) -> dict[str, Any]:
        socket_path = os.environ.get("ECHO_NATIVE_STORAGE_BROKER_SOCKET", "").strip()
        if socket_path:
            from appliance.native_storage_broker import NativeStorageBrokerClient

            return NativeStorageBrokerClient(socket_path).read(
                "native_storage.sharing_overview", {}
            )
        return sharing_overview()

    def share_privileges(self, share_uuid: str) -> list[dict[str, Any]]:
        socket_path = os.environ.get("ECHO_NATIVE_STORAGE_BROKER_SOCKET", "").strip()
        if socket_path:
            from appliance.native_storage_broker import NativeStorageBrokerClient

            return NativeStorageBrokerClient(socket_path).read(
                "native_storage.share_privileges", {"shareUuid": share_uuid}
            )
        return share_privileges(share_uuid)


def validated_devicefile(devicefile: str) -> str:
    """Validate a device path before it reaches any subprocess."""
    try:
        return validate_devicefile(devicefile)
    except ValueError as exc:
        raise ValueError(str(exc)) from exc


__all__ = [
    "NativeStorageAuthority",
    "apply_btrfs_raid1",
    "apply_btrfs_replace",
    "apply_btrfs_scrub",
    "apply_group",
    "apply_mdraid1",
    "apply_mdraid1_replace",
    "apply_mdraid_check",
    "apply_ext4_volume",
    "apply_ext4_check",
    "apply_nfs",
    "apply_nfs_remove",
    "apply_quota",
    "apply_share_privilege",
    "apply_shared_folder",
    "apply_shared_folder_delete",
    "apply_shared_folder_rename",
    "apply_smb",
    "apply_user",
    "apply_user_password",
    "apply_zfs_mirror",
    "apply_zfs_mirror_replace",
    "apply_zfs_pool_export",
    "apply_zfs_pool_import",
    "apply_zfs_scrub",
    "block_devices",
    "btrfs_raid1_candidates",
    "btrfs_replacement_candidates",
    "btrfs_scrub_maintenance",
    "filesystems",
    "ext4_volume_candidates",
    "ext4_check_inventory",
    "exportable_zfs_pools",
    "md_arrays",
    "mdraid1_candidates",
    "mdraid1_replacement_candidates",
    "mdraid_maintenance",
    "plan_group",
    "plan_btrfs_raid1",
    "plan_btrfs_replace",
    "plan_btrfs_scrub",
    "plan_ext4_volume",
    "plan_ext4_check",
    "plan_mdraid1",
    "plan_mdraid1_replace",
    "plan_mdraid_check",
    "plan_nfs",
    "plan_nfs_remove",
    "plan_quota",
    "plan_share_privilege",
    "plan_shared_folder",
    "plan_shared_folder_delete",
    "plan_shared_folder_rename",
    "plan_smb",
    "plan_user",
    "plan_user_password",
    "plan_zfs_mirror",
    "plan_zfs_mirror_replace",
    "plan_zfs_pool_export",
    "plan_zfs_pool_import",
    "plan_zfs_scrub",
    "sharing_overview",
    "share_privileges",
    "smart_devices",
    "smart_report",
    "status",
    "storage_health",
    "storage_topology",
    "validated_devicefile",
    "volume_uuid",
    "importable_zfs_pools",
    "zfs_mirror_candidates",
    "zfs_mirror_replacement_candidates",
    "zfs_pool_maintenance",
    "zfs_pools",
]
