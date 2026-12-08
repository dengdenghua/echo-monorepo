"""Storage pool, RAID, filesystem, and SMART desired-state validators."""

from __future__ import annotations

import re
from typing import Any

from appliance._omv_protocol_constants import (
    _EXT4_VOLUME_NAME_PATTERN,
    _MD_UUID_PATTERN,
    _MDRAID_NAME_PATTERN,
    _OMV_UUID_PATTERN,
    _ZFS_POOL_NAME_PATTERN,
    _ZFS_WHOLE_DISK_PATTERN,
    BTRFS_RAID1_DESIRED_SCHEMA,
    BTRFS_REPLACE_DESIRED_SCHEMA,
    BTRFS_SCRUB_DESIRED_SCHEMA,
    EXT4_CHECK_DESIRED_SCHEMA,
    EXT4_VOLUME_DESIRED_SCHEMA,
    MDRAID1_DESIRED_SCHEMA,
    MDRAID1_REPLACE_DESIRED_SCHEMA,
    MDRAID_CHECK_DESIRED_SCHEMA,
    SMART_SELF_TEST_DESIRED_SCHEMA,
    ZFS_MIRROR_DESIRED_SCHEMA,
    ZFS_MIRROR_REPLACE_DESIRED_SCHEMA,
    ZFS_POOL_EXPORT_DESIRED_SCHEMA,
    ZFS_POOL_IMPORT_DESIRED_SCHEMA,
    ZFS_SCRUB_DESIRED_SCHEMA,
    validate_devicefile,
    validate_omv_uuid,
)


def validate_smart_self_test_desired(value: Any) -> dict[str, str]:
    expected = {"schema", "devicefile", "test"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("SMART self-test desired state has unexpected fields")
    if value.get("schema") != SMART_SELF_TEST_DESIRED_SCHEMA:
        raise ValueError("SMART self-test desired-state schema is unsupported")
    test = value.get("test")
    if test not in {"short", "long"}:
        raise ValueError("SMART self-test must be short or long")
    return {
        "schema": SMART_SELF_TEST_DESIRED_SCHEMA,
        "devicefile": validate_devicefile(value.get("devicefile")),
        "test": test,
    }


def validate_zfs_mirror_desired(value: Any) -> dict[str, Any]:
    expected = {"schema", "name", "devices", "dataLossConfirmed"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("ZFS mirror desired state has unexpected fields")
    if value.get("schema") != ZFS_MIRROR_DESIRED_SCHEMA:
        raise ValueError("ZFS mirror desired-state schema is unsupported")
    name = value.get("name")
    if not isinstance(name, str) or _ZFS_POOL_NAME_PATTERN.fullmatch(name) is None:
        raise ValueError("ZFS pool name must be a lowercase portable name of at most 32 characters")
    if name.startswith(("mirror", "raidz", "draid", "spare", "log")) or re.match(r"c\d", name):
        raise ValueError("ZFS pool name uses a reserved OpenZFS prefix")
    devices = value.get("devices")
    if not isinstance(devices, list) or len(devices) != 2:
        raise ValueError("ZFS mirror creation requires exactly two whole disks")
    if not all(isinstance(device, str) for device in devices):
        raise ValueError("ZFS mirror devices must be device paths")
    normalized = sorted(devices)
    if len(set(normalized)) != 2 or any(
        _ZFS_WHOLE_DISK_PATTERN.fullmatch(device) is None for device in normalized
    ):
        raise ValueError("ZFS mirror devices must be two distinct supported whole disks")
    if value.get("dataLossConfirmed") is not True:
        raise ValueError("ZFS mirror creation requires dataLossConfirmed=true")
    return {
        "schema": ZFS_MIRROR_DESIRED_SCHEMA,
        "name": name,
        "devices": normalized,
        "dataLossConfirmed": True,
    }


def validate_mdraid1_desired(value: Any) -> dict[str, Any]:
    expected = {"schema", "name", "devices", "dataLossConfirmed"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("md RAID1 desired state has unexpected fields")
    if value.get("schema") != MDRAID1_DESIRED_SCHEMA:
        raise ValueError("md RAID1 desired-state schema is unsupported")
    name = value.get("name")
    if not isinstance(name, str) or _MDRAID_NAME_PATTERN.fullmatch(name) is None:
        raise ValueError("md RAID1 name must be a lowercase portable name of at most 27 characters")
    devices = value.get("devices")
    if not isinstance(devices, list) or len(devices) != 2:
        raise ValueError("md RAID1 creation requires exactly two whole disks")
    if not all(isinstance(device, str) for device in devices):
        raise ValueError("md RAID1 devices must be device paths")
    normalized = sorted(devices)
    if len(set(normalized)) != 2 or any(
        _ZFS_WHOLE_DISK_PATTERN.fullmatch(device) is None for device in normalized
    ):
        raise ValueError("md RAID1 devices must be two distinct supported whole disks")
    if value.get("dataLossConfirmed") is not True:
        raise ValueError("md RAID1 creation requires dataLossConfirmed=true")
    return {
        "schema": MDRAID1_DESIRED_SCHEMA,
        "name": name,
        "devices": normalized,
        "dataLossConfirmed": True,
    }


def validate_mdraid1_replace_desired(value: Any) -> dict[str, Any]:
    expected = {"schema", "name", "arrayUuid", "replacementDevice", "dataPreserved"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("md RAID1 replacement desired state has unexpected fields")
    if value.get("schema") != MDRAID1_REPLACE_DESIRED_SCHEMA:
        raise ValueError("md RAID1 replacement desired-state schema is unsupported")
    name = value.get("name")
    if not isinstance(name, str) or _MDRAID_NAME_PATTERN.fullmatch(name) is None:
        raise ValueError("md RAID1 name must be a lowercase portable name of at most 27 characters")
    array_uuid = value.get("arrayUuid")
    if not isinstance(array_uuid, str) or _MD_UUID_PATTERN.fullmatch(array_uuid) is None:
        raise ValueError("md RAID1 replacement requires a canonical managed array UUID")
    replacement = value.get("replacementDevice")
    if not isinstance(replacement, str) or _ZFS_WHOLE_DISK_PATTERN.fullmatch(replacement) is None:
        raise ValueError("md RAID1 replacement must be a supported whole-disk path")
    if value.get("dataPreserved") is not True:
        raise ValueError("md RAID1 replacement requires dataPreserved=true")
    return {
        "schema": MDRAID1_REPLACE_DESIRED_SCHEMA,
        "name": name,
        "arrayUuid": array_uuid,
        "replacementDevice": replacement,
        "dataPreserved": True,
    }


def validate_mdraid_check_desired(value: Any) -> dict[str, Any]:
    expected = {"schema", "name", "arrayUuid", "operation"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("md RAID1 consistency desired state has unexpected fields")
    if value.get("schema") != MDRAID_CHECK_DESIRED_SCHEMA:
        raise ValueError("md RAID1 consistency desired-state schema is unsupported")
    name = value.get("name")
    if not isinstance(name, str) or _MDRAID_NAME_PATTERN.fullmatch(name) is None:
        raise ValueError("md RAID1 name must be a lowercase portable name of at most 27 characters")
    array_uuid = value.get("arrayUuid")
    if not isinstance(array_uuid, str) or _MD_UUID_PATTERN.fullmatch(array_uuid) is None:
        raise ValueError("md RAID1 consistency check requires a canonical managed array UUID")
    if value.get("operation") != "start":
        raise ValueError("md RAID1 consistency operation must be start")
    return {
        "schema": MDRAID_CHECK_DESIRED_SCHEMA,
        "name": name,
        "arrayUuid": array_uuid,
        "operation": "start",
    }


def validate_ext4_volume_desired(value: Any) -> dict[str, Any]:
    expected = {"schema", "arrayUuid", "name", "dataLossConfirmed"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("EXT4 volume desired state has unexpected fields")
    if value.get("schema") != EXT4_VOLUME_DESIRED_SCHEMA:
        raise ValueError("EXT4 volume desired-state schema is unsupported")
    array_uuid = value.get("arrayUuid")
    if not isinstance(array_uuid, str) or _MD_UUID_PATTERN.fullmatch(array_uuid) is None:
        raise ValueError("EXT4 volume requires a canonical managed md RAID UUID")
    name = value.get("name")
    if not isinstance(name, str) or _EXT4_VOLUME_NAME_PATTERN.fullmatch(name) is None:
        raise ValueError(
            "EXT4 volume name must be a lowercase portable name of at most 16 characters"
        )
    if value.get("dataLossConfirmed") is not True:
        raise ValueError("EXT4 volume creation requires dataLossConfirmed=true")
    return {
        "schema": EXT4_VOLUME_DESIRED_SCHEMA,
        "arrayUuid": array_uuid,
        "name": name,
        "dataLossConfirmed": True,
    }


def validate_ext4_check_desired(value: Any) -> dict[str, Any]:
    expected = {"schema", "filesystemUuid", "operation"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("EXT4 offline check desired state has unexpected fields")
    if value.get("schema") != EXT4_CHECK_DESIRED_SCHEMA:
        raise ValueError("EXT4 offline check desired-state schema is unsupported")
    filesystem_uuid = value.get("filesystemUuid")
    if not isinstance(filesystem_uuid, str):
        raise ValueError("EXT4 offline check filesystem UUID is invalid")
    if value.get("operation") != "check":
        raise ValueError("EXT4 offline check operation must be check")
    return {
        "schema": EXT4_CHECK_DESIRED_SCHEMA,
        "filesystemUuid": validate_omv_uuid(filesystem_uuid).lower(),
        "operation": "check",
    }


def validate_btrfs_raid1_desired(value: Any) -> dict[str, Any]:
    expected = {"schema", "name", "devices", "dataLossConfirmed"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("Btrfs RAID1 desired state has unexpected fields")
    if value.get("schema") != BTRFS_RAID1_DESIRED_SCHEMA:
        raise ValueError("Btrfs RAID1 desired-state schema is unsupported")
    name = value.get("name")
    if not isinstance(name, str) or _EXT4_VOLUME_NAME_PATTERN.fullmatch(name) is None:
        raise ValueError(
            "Btrfs RAID1 volume name must be a lowercase portable name of at most 16 characters"
        )
    devices = value.get("devices")
    if not isinstance(devices, list) or len(devices) != 2:
        raise ValueError("Btrfs RAID1 creation requires exactly two whole disks")
    if not all(isinstance(device, str) for device in devices):
        raise ValueError("Btrfs RAID1 devices must be device paths")
    normalized = sorted(devices)
    if len(set(normalized)) != 2 or any(
        _ZFS_WHOLE_DISK_PATTERN.fullmatch(device) is None for device in normalized
    ):
        raise ValueError("Btrfs RAID1 devices must be two distinct supported whole disks")
    if value.get("dataLossConfirmed") is not True:
        raise ValueError("Btrfs RAID1 creation requires dataLossConfirmed=true")
    return {
        "schema": BTRFS_RAID1_DESIRED_SCHEMA,
        "name": name,
        "devices": normalized,
        "dataLossConfirmed": True,
    }


def validate_btrfs_scrub_desired(value: Any) -> dict[str, str]:
    expected = {"schema", "filesystemUuid", "operation"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("Btrfs scrub desired state has unexpected fields")
    if value.get("schema") != BTRFS_SCRUB_DESIRED_SCHEMA:
        raise ValueError("Btrfs scrub desired-state schema is unsupported")
    filesystem_uuid = value.get("filesystemUuid")
    if not isinstance(filesystem_uuid, str) or _OMV_UUID_PATTERN.fullmatch(filesystem_uuid) is None:
        raise ValueError("Btrfs scrub requires a canonical filesystem UUID")
    if value.get("operation") != "start":
        raise ValueError("Btrfs scrub operation must be start")
    return {
        "schema": BTRFS_SCRUB_DESIRED_SCHEMA,
        "filesystemUuid": filesystem_uuid.lower(),
        "operation": "start",
    }


def validate_btrfs_replace_desired(value: Any) -> dict[str, Any]:
    expected = {
        "schema",
        "filesystemUuid",
        "missingDevid",
        "replacementDevice",
        "dataPreserved",
    }
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("Btrfs replacement desired state has unexpected fields")
    if value.get("schema") != BTRFS_REPLACE_DESIRED_SCHEMA:
        raise ValueError("Btrfs replacement desired-state schema is unsupported")
    filesystem_uuid = value.get("filesystemUuid")
    if not isinstance(filesystem_uuid, str) or _OMV_UUID_PATTERN.fullmatch(filesystem_uuid) is None:
        raise ValueError("Btrfs replacement requires a canonical filesystem UUID")
    missing_devid = value.get("missingDevid")
    if (
        isinstance(missing_devid, bool)
        or not isinstance(missing_devid, int)
        or not 1 <= missing_devid <= 2**32 - 1
    ):
        raise ValueError("Btrfs replacement requires a positive numeric missing device ID")
    replacement = value.get("replacementDevice")
    if not isinstance(replacement, str) or _ZFS_WHOLE_DISK_PATTERN.fullmatch(replacement) is None:
        raise ValueError("Btrfs replacement requires one supported whole disk")
    if value.get("dataPreserved") is not True:
        raise ValueError("Btrfs replacement requires dataPreserved=true")
    return {
        "schema": BTRFS_REPLACE_DESIRED_SCHEMA,
        "filesystemUuid": filesystem_uuid.lower(),
        "missingDevid": missing_devid,
        "replacementDevice": replacement,
        "dataPreserved": True,
    }


def _validate_zfs_pool_identity(value: Any, schema: str) -> tuple[str, str]:
    if not isinstance(value, dict) or value.get("schema") != schema:
        raise ValueError("ZFS pool lifecycle desired-state schema is unsupported")
    name = value.get("name")
    if not isinstance(name, str) or _ZFS_POOL_NAME_PATTERN.fullmatch(name) is None:
        raise ValueError("ZFS pool name must be a lowercase portable name of at most 32 characters")
    raw_guid = value.get("poolGuid")
    if not isinstance(raw_guid, str) or re.fullmatch(r"[1-9][0-9]{0,19}", raw_guid) is None:
        raise ValueError("ZFS pool GUID must be a canonical unsigned decimal identifier")
    if int(raw_guid) > 2**64 - 1:
        raise ValueError("ZFS pool GUID is outside the unsigned 64-bit range")
    return name, raw_guid


def validate_zfs_pool_export_desired(value: Any) -> dict[str, Any]:
    expected = {"schema", "name", "poolGuid", "dataPreserved"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("ZFS pool export desired state has unexpected fields")
    name, pool_guid = _validate_zfs_pool_identity(value, ZFS_POOL_EXPORT_DESIRED_SCHEMA)
    if value.get("dataPreserved") is not True:
        raise ValueError("ZFS pool export requires dataPreserved=true")
    return {
        "schema": ZFS_POOL_EXPORT_DESIRED_SCHEMA,
        "name": name,
        "poolGuid": pool_guid,
        "dataPreserved": True,
    }


def validate_zfs_pool_import_desired(value: Any) -> dict[str, Any]:
    expected = {"schema", "name", "poolGuid", "mountPolicy"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("ZFS pool import desired state has unexpected fields")
    name, pool_guid = _validate_zfs_pool_identity(value, ZFS_POOL_IMPORT_DESIRED_SCHEMA)
    if value.get("mountPolicy") != "echoDataRootOnly":
        raise ValueError("ZFS pool import requires the Echo data-root-only mount policy")
    return {
        "schema": ZFS_POOL_IMPORT_DESIRED_SCHEMA,
        "name": name,
        "poolGuid": pool_guid,
        "mountPolicy": "echoDataRootOnly",
    }


def validate_zfs_mirror_replace_desired(value: Any) -> dict[str, Any]:
    expected = {
        "schema",
        "name",
        "poolGuid",
        "oldVdevGuid",
        "replacementDevice",
        "dataPreserved",
    }
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("ZFS mirror replacement desired state has unexpected fields")
    name, pool_guid = _validate_zfs_pool_identity(value, ZFS_MIRROR_REPLACE_DESIRED_SCHEMA)
    old_vdev_guid = value.get("oldVdevGuid")
    if (
        not isinstance(old_vdev_guid, str)
        or re.fullmatch(r"[1-9][0-9]{0,19}", old_vdev_guid) is None
        or int(old_vdev_guid) > 2**64 - 1
    ):
        raise ValueError("ZFS old vdev GUID must be a canonical unsigned decimal identifier")
    replacement = value.get("replacementDevice")
    if not isinstance(replacement, str) or _ZFS_WHOLE_DISK_PATTERN.fullmatch(replacement) is None:
        raise ValueError("ZFS replacement must be a supported whole-disk path")
    if value.get("dataPreserved") is not True:
        raise ValueError("ZFS mirror replacement requires dataPreserved=true")
    return {
        "schema": ZFS_MIRROR_REPLACE_DESIRED_SCHEMA,
        "name": name,
        "poolGuid": pool_guid,
        "oldVdevGuid": old_vdev_guid,
        "replacementDevice": replacement,
        "dataPreserved": True,
    }


def validate_zfs_scrub_desired(value: Any) -> dict[str, Any]:
    expected = {"schema", "name", "poolGuid", "operation"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("ZFS scrub desired state has unexpected fields")
    name, pool_guid = _validate_zfs_pool_identity(value, ZFS_SCRUB_DESIRED_SCHEMA)
    if value.get("operation") != "start":
        raise ValueError("ZFS scrub operation must be start")
    return {
        "schema": ZFS_SCRUB_DESIRED_SCHEMA,
        "name": name,
        "poolGuid": pool_guid,
        "operation": "start",
    }
