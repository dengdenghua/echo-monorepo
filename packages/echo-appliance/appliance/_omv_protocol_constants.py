"""Schema constants, exception types, and shared primitive validators for OMV contracts."""

from __future__ import annotations

import ipaddress
import re
from typing import Any

MAX_BRIDGE_RESPONSE_BYTES = 4 * 1024 * 1024
MAX_DEVICEFILE_LENGTH = 256
SHARED_FOLDER_DESIRED_SCHEMA = "echo.omv.shared-folder-desired.v1"
SHARED_FOLDER_PLAN_SCHEMA = "echo.omv.shared-folder-plan.v1"
SHARED_FOLDER_CONTROL_CAPABILITY = "shared-folder.create.simple.v1"
SHARED_FOLDER_DETACH_DESIRED_SCHEMA = "echo.omv.shared-folder-detach-desired.v1"
SHARED_FOLDER_DETACH_PLAN_SCHEMA = "echo.omv.shared-folder-detach-plan.v1"
SHARED_FOLDER_DETACH_CONTROL_CAPABILITY = "shared-folder.detach.safe.v1"
SHARED_FOLDER_DELETE_DESIRED_SCHEMA = "echo.omv.shared-folder-delete-desired.v1"
SHARED_FOLDER_DELETE_PLAN_SCHEMA = "echo.omv.shared-folder-delete-plan.v1"
SHARED_FOLDER_DELETE_CONTROL_CAPABILITY = "shared-folder.delete.empty.v1"
SHARED_FOLDER_RENAME_DESIRED_SCHEMA = "echo.omv.shared-folder-rename-desired.v1"
SHARED_FOLDER_RENAME_PLAN_SCHEMA = "echo.omv.shared-folder-rename-plan.v1"
SHARED_FOLDER_RENAME_CONTROL_CAPABILITY = "shared-folder.rename.safe.v1"
BTRFS_SNAPSHOT_DESIRED_SCHEMA = "echo.omv.btrfs-snapshot-desired.v1"
BTRFS_SNAPSHOT_PLAN_SCHEMA = "echo.omv.btrfs-snapshot-plan.v1"
BTRFS_SNAPSHOT_CONTROL_CAPABILITY = "shared-folder.snapshot.create.read-only.v1"
BTRFS_SNAPSHOT_DELETE_DESIRED_SCHEMA = "echo.omv.btrfs-snapshot-delete-desired.v1"
BTRFS_SNAPSHOT_DELETE_PLAN_SCHEMA = "echo.omv.btrfs-snapshot-delete-plan.v1"
BTRFS_SNAPSHOT_DELETE_CONTROL_CAPABILITY = "shared-folder.snapshot.delete.v1"
BTRFS_SNAPSHOT_RESTORE_COPY_DESIRED_SCHEMA = "echo.omv.btrfs-snapshot-restore-copy-desired.v1"
BTRFS_SNAPSHOT_RESTORE_COPY_PLAN_SCHEMA = "echo.omv.btrfs-snapshot-restore-copy-plan.v1"
BTRFS_SNAPSHOT_RESTORE_COPY_CONTROL_CAPABILITY = "shared-folder.snapshot.restore-copy.v1"
BTRFS_SNAPSHOT_LOCK_DESIRED_SCHEMA = "echo.btrfs-snapshot-lock-desired.v1"
BTRFS_SNAPSHOT_LOCK_PLAN_SCHEMA = "echo.btrfs-snapshot-lock-plan.v1"
BTRFS_SNAPSHOT_LOCK_CONTROL_CAPABILITY = "shared-folder.snapshot.lock.v1"
SHARE_PRIVILEGE_DESIRED_SCHEMA = "echo.omv.share-privilege-desired.v1"
SHARE_PRIVILEGE_PLAN_SCHEMA = "echo.omv.share-privilege-plan.v1"
SHARE_PRIVILEGE_CONTROL_CAPABILITY = "shared-folder.privilege.simple.v1"
SMB_DESIRED_SCHEMA = "echo.omv.smb-share-desired.v1"
SMB_PLAN_SCHEMA = "echo.omv.smb-share-plan.v1"
TIME_MACHINE_DESIRED_SCHEMA = "echo.storage.time-machine-desired.v1"
TIME_MACHINE_PLAN_SCHEMA = "echo.storage.time-machine-plan.v1"
DLNA_DESIRED_SCHEMA = "echo.storage.dlna-desired.v1"
DLNA_PLAN_SCHEMA = "echo.storage.dlna-plan.v1"
DLNA_CONTROL_CAPABILITY = "media.dlna-share.desired.v1"
WEBDAV_DESIRED_SCHEMA = "echo.storage.webdav-desired.v1"
WEBDAV_PLAN_SCHEMA = "echo.storage.webdav-plan.v1"
WEBDAV_CONTROL_CAPABILITY = "sharing.webdav.gateway.desired.v1"
SMB_CONTROL_CAPABILITY = "smb.share.desired.v1"
NFS_DESIRED_SCHEMA = "echo.omv.nfs-share-desired.v1"
NFS_PLAN_SCHEMA = "echo.omv.nfs-share-plan.v1"
NFS_CONTROL_CAPABILITY = "nfs.share.private-network.v1"
NFS_REMOVE_DESIRED_SCHEMA = "echo.omv.nfs-share-remove-desired.v1"
NFS_REMOVE_PLAN_SCHEMA = "echo.omv.nfs-share-remove-plan.v1"
NFS_REMOVE_CONTROL_CAPABILITY = "nfs.share.remove.safe.v1"
QUOTA_DESIRED_SCHEMA = "echo.omv.filesystem-quota-desired.v1"
QUOTA_PLAN_SCHEMA = "echo.omv.filesystem-quota-plan.v1"
QUOTA_CONTROL_CAPABILITY = "filesystem.quota.user-group.v1"
GROUP_DESIRED_SCHEMA = "echo.omv.group-desired.v1"
GROUP_PLAN_SCHEMA = "echo.omv.group-plan.v1"
GROUP_CONTROL_CAPABILITY = "account.group.create.v1"
USER_DESIRED_SCHEMA = "echo.omv.user-desired.v1"
USER_PLAN_SCHEMA = "echo.omv.user-plan.v1"
USER_CONTROL_CAPABILITY = "account.user.create.v1"
USER_PASSWORD_DESIRED_SCHEMA = "echo.omv.user-password-desired.v1"  # nosec B105
USER_PASSWORD_PLAN_SCHEMA = "echo.omv.user-password-plan.v1"  # nosec B105
USER_PASSWORD_CONTROL_CAPABILITY = "account.user.password.reset.v1"  # nosec B105
ZFS_MIRROR_DESIRED_SCHEMA = "echo.omv.zfs-mirror-desired.v1"
ZFS_MIRROR_PLAN_SCHEMA = "echo.omv.zfs-mirror-plan.v1"
ZFS_MIRROR_CONTROL_CAPABILITY = "storage.pool.zfs-mirror.create.v1"
MDRAID1_DESIRED_SCHEMA = "echo.omv.mdraid1-desired.v1"
MDRAID1_PLAN_SCHEMA = "echo.omv.mdraid1-plan.v1"
MDRAID1_CONTROL_CAPABILITY = "storage.array.mdraid1.create.v1"
MDRAID1_REPLACE_DESIRED_SCHEMA = "echo.omv.mdraid1-replace-desired.v1"
MDRAID1_REPLACE_PLAN_SCHEMA = "echo.omv.mdraid1-replace-plan.v1"
MDRAID1_REPLACE_CONTROL_CAPABILITY = "storage.array.mdraid1.replace-failed.blank.v1"
MDRAID_CHECK_DESIRED_SCHEMA = "echo.omv.mdraid-check-desired.v1"
MDRAID_CHECK_PLAN_SCHEMA = "echo.omv.mdraid-check-plan.v1"
MDRAID_CHECK_CONTROL_CAPABILITY = "storage.array.mdraid.check.start.v1"
EXT4_VOLUME_DESIRED_SCHEMA = "echo.omv.ext4-volume-desired.v1"
EXT4_VOLUME_PLAN_SCHEMA = "echo.omv.ext4-volume-plan.v1"
EXT4_VOLUME_CONTROL_CAPABILITY = "storage.volume.ext4.create-mount.v1"
EXT4_CHECK_DESIRED_SCHEMA = "echo.omv.ext4-check-desired.v1"
EXT4_CHECK_PLAN_SCHEMA = "echo.omv.ext4-check-plan.v1"
EXT4_CHECK_CONTROL_CAPABILITY = "storage.volume.ext4.offline-check.v1"
BTRFS_RAID1_DESIRED_SCHEMA = "echo.omv.btrfs-raid1-desired.v1"
BTRFS_RAID1_PLAN_SCHEMA = "echo.omv.btrfs-raid1-plan.v1"
BTRFS_RAID1_CONTROL_CAPABILITY = "storage.volume.btrfs-raid1.create-mount.v1"
BTRFS_SCRUB_DESIRED_SCHEMA = "echo.omv.btrfs-scrub-desired.v1"
BTRFS_SCRUB_PLAN_SCHEMA = "echo.omv.btrfs-scrub-plan.v1"
BTRFS_SCRUB_CONTROL_CAPABILITY = "storage.volume.btrfs.scrub.start.v1"
BTRFS_REPLACE_DESIRED_SCHEMA = "echo.omv.btrfs-replace-desired.v1"
BTRFS_REPLACE_PLAN_SCHEMA = "echo.omv.btrfs-replace-plan.v1"
BTRFS_REPLACE_CONTROL_CAPABILITY = "storage.volume.btrfs-raid1.replace-missing.blank.v1"
ZFS_POOL_EXPORT_DESIRED_SCHEMA = "echo.omv.zfs-pool-export-desired.v1"
ZFS_POOL_EXPORT_PLAN_SCHEMA = "echo.omv.zfs-pool-export-plan.v1"
ZFS_POOL_EXPORT_CONTROL_CAPABILITY = "storage.pool.zfs.export.safe.v1"
ZFS_POOL_IMPORT_DESIRED_SCHEMA = "echo.omv.zfs-pool-import-desired.v1"
ZFS_POOL_IMPORT_PLAN_SCHEMA = "echo.omv.zfs-pool-import-plan.v1"
ZFS_POOL_IMPORT_CONTROL_CAPABILITY = "storage.pool.zfs.import.echo-root.v1"
ZFS_MIRROR_REPLACE_DESIRED_SCHEMA = "echo.omv.zfs-mirror-replace-desired.v1"
ZFS_MIRROR_REPLACE_PLAN_SCHEMA = "echo.omv.zfs-mirror-replace-plan.v1"
ZFS_MIRROR_REPLACE_CONTROL_CAPABILITY = "storage.pool.zfs-mirror.replace.blank.v1"
ZFS_SCRUB_DESIRED_SCHEMA = "echo.omv.zfs-scrub-desired.v1"
ZFS_SCRUB_PLAN_SCHEMA = "echo.omv.zfs-scrub-plan.v1"
ZFS_SCRUB_CONTROL_CAPABILITY = "storage.pool.zfs.scrub.start.v1"
SMART_SELF_TEST_DESIRED_SCHEMA = "echo.omv.smart-self-test-desired.v1"
SMART_SELF_TEST_PLAN_SCHEMA = "echo.omv.smart-self-test-plan.v1"
SMART_SELF_TEST_CONTROL_CAPABILITY = "storage.smart.self-test.start.v1"
HMAC_SAFETY_CONTRACT = "hmacBoundNeverReturnedOrAudited"
MAX_QUOTA_BYTES = 2**63 - 1
MIN_TIME_MACHINE_BYTES = 64 * 1024**3
MAX_TIME_MACHINE_BYTES = 1024**5

_DEVICEFILE_PATTERN = re.compile(r"/dev/[A-Za-z0-9._/+:-]+")
_OMV_UUID_PATTERN = re.compile(
    r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-"
    r"[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
)
_PORTABLE_SHARE_NAME_PATTERN = re.compile(
    r"(?=.{1,64}\Z)[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9_-])?"
)
_ACCOUNT_NAME_PATTERN = re.compile(r"[a-z][a-z0-9_-]{0,31}")
_PROTECTED_ACCOUNT_NAMES = {
    "adm",
    "admin",
    "daemon",
    "docker",
    "echo",
    "echo-omv",
    "nobody",
    "openmediavault",
    "root",
    "ssh",
    "sudo",
    "users",
    "www-data",
}
_WINDOWS_RESERVED_NAMES = {
    "aux",
    "con",
    "nul",
    "prn",
    *(f"com{index}" for index in range(1, 10)),
    *(f"lpt{index}" for index in range(1, 10)),
}
_ZFS_POOL_NAME_PATTERN = re.compile(r"[a-z][a-z0-9_-]{0,31}")
_ZFS_WHOLE_DISK_PATTERN = re.compile(r"/dev/(?:sd[a-z]+|vd[a-z]+|xvd[a-z]+|nvme\d+n\d+|mmcblk\d+)")
_MDRAID_NAME_PATTERN = re.compile(r"[a-z][a-z0-9_-]{0,26}")
_EXT4_VOLUME_NAME_PATTERN = re.compile(r"[a-z][a-z0-9_-]{0,15}")
_MD_UUID_PATTERN = re.compile(r"[0-9a-f]{8}(?::[0-9a-f]{8}){3}")


class OmvUnavailable(RuntimeError):
    """The optional host bridge is not configured, reachable, or trustworthy."""


class OmvControlRejected(RuntimeError):
    """A valid constrained OMV control request cannot safely proceed."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def _bounded_text(value: Any, maximum: int) -> str | None:
    if not isinstance(value, str) or len(value) > maximum:
        return None
    if any(character < " " for character in value):
        return None
    return value


def _optional_text(value: Any, maximum: int) -> str | None:
    if value is None:
        return None
    return _bounded_text(value, maximum)


def _integer(value: Any, *, maximum: int = 2**63 - 1) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= maximum:
        return None
    return value


def validate_devicefile(devicefile: str) -> str:
    if (
        not devicefile
        or len(devicefile) > MAX_DEVICEFILE_LENGTH
        or _DEVICEFILE_PATTERN.fullmatch(devicefile) is None
    ):
        raise ValueError("invalid OMV device path")
    return devicefile


def validate_omv_uuid(value: str) -> str:
    if _OMV_UUID_PATTERN.fullmatch(value) is None:
        raise ValueError("invalid OMV object UUID")
    return value


def validate_account_name(value: Any, kind: str) -> str:
    if not isinstance(value, str) or _ACCOUNT_NAME_PATTERN.fullmatch(value) is None:
        raise ValueError(
            f"{kind} name must start with a lowercase letter and use at most 32 lowercase letters, numbers, dash or underscore"
        )
    if value in _PROTECTED_ACCOUNT_NAMES or value.startswith("echo-"):
        raise ValueError(f"{kind} name is reserved by the NAS")
    return value


def validate_private_network(value: Any) -> str:
    text = _bounded_text(value, 64)
    if text is None:
        raise ValueError("NFS client must be one private network in CIDR form")
    try:
        network = ipaddress.ip_network(text.strip(), strict=True)
    except ValueError as exc:
        raise ValueError("NFS client must be one canonical private network in CIDR form") from exc
    allowed = (
        network.subnet_of(ipaddress.ip_network("10.0.0.0/8"))
        or network.subnet_of(ipaddress.ip_network("172.16.0.0/12"))
        or network.subnet_of(ipaddress.ip_network("192.168.0.0/16"))
        if network.version == 4
        else network.subnet_of(ipaddress.ip_network("fc00::/7"))
    )
    if not allowed:
        raise ValueError("NFS client network must be RFC1918 or IPv6 ULA")
    return network.with_prefixlen
