"""Blank-disk inspection and ZFS mirror pool creation workflows."""

from __future__ import annotations

import importlib
import json
import re
import stat as stat_module
import sys
from typing import Any

from appliance.omv_protocol import ZFS_MIRROR_PLAN_SCHEMA, validate_zfs_mirror_desired


def _facade() -> Any:
    return sys.modules.get("appliance.native_storage_pool") or importlib.import_module(
        "appliance.native_storage_pool"
    )


def _inspect_zfs_mirror_devices(devicefiles: list[str]) -> list[dict[str, Any]]:
    """Return stable identities after proving every requested disk is blank."""
    pool = _facade()
    for devicefile in devicefiles:
        if pool._WHOLE_DISK_PATTERN.fullmatch(devicefile) is None:
            raise ValueError(f"unsupported whole-disk device: {devicefile}")
    output = pool._run_checked(
        "lsblk",
        "-J",
        "-b",
        "-p",
        "-o",
        "PATH,TYPE,SIZE,FSTYPE,MOUNTPOINTS,SERIAL,WWN,MODEL,RO,RM,PTTYPE",
        *devicefiles,
    )
    try:
        payload = json.loads(output)
    except json.JSONDecodeError as exc:
        raise OSError("lsblk returned invalid JSON") from exc
    raw_devices = payload.get("blockdevices") if isinstance(payload, dict) else None
    if not isinstance(raw_devices, list):
        raise OSError("lsblk did not return a block-device inventory")
    by_path = {
        entry.get("path"): entry
        for entry in raw_devices
        if isinstance(entry, dict) and isinstance(entry.get("path"), str)
    }
    if set(by_path) != set(devicefiles):
        raise ValueError("one or more selected disks disappeared or resolved ambiguously")

    identities: list[dict[str, Any]] = []
    for devicefile in devicefiles:
        entry = by_path[devicefile]
        size = entry.get("size")
        if isinstance(size, bool):
            size = None
        try:
            size_bytes = int(size)
        except (TypeError, ValueError):
            size_bytes = 0
        if entry.get("type") != "disk" or size_bytes < pool._MIN_DISK_BYTES:
            raise ValueError(f"selected device is not a usable whole disk: {devicefile}")
        if entry.get("ro") in (True, 1, "1"):
            raise ValueError(f"selected disk is read-only: {devicefile}")
        if entry.get("rm") in (True, 1, "1"):
            raise ValueError(f"removable disks are not accepted for a native pool: {devicefile}")
        if entry.get("fstype") or entry.get("pttype") or entry.get("children"):
            raise ValueError(f"selected disk is not blank: {devicefile}")
        if pool._mountpoints(entry.get("mountpoints")):
            raise ValueError(f"selected disk is mounted: {devicefile}")
        serial = str(entry.get("serial") or "").strip()
        wwn = str(entry.get("wwn") or "").strip()
        if not serial and not wwn:
            raise ValueError(f"selected disk has no persistent serial or WWN: {devicefile}")
        signatures = pool._run_checked("wipefs", "--noheadings", "--output", "TYPE", devicefile)
        if signatures.strip():
            raise ValueError(
                f"selected disk still has a filesystem or RAID signature: {devicefile}"
            )
        identities.append(
            {
                "devicefile": devicefile,
                "sizeBytes": size_bytes,
                "serial": serial or None,
                "wwn": wwn or None,
                "model": str(entry.get("model") or "").strip() or None,
            }
        )
    stable_keys = [item["wwn"] or item["serial"] for item in identities]
    if len(set(stable_keys)) != len(stable_keys):
        raise ValueError("selected paths do not identify distinct physical disks")
    return identities


def inspect_blank_whole_disks(devicefiles: list[str]) -> list[dict[str, Any]]:
    """Inspect blank whole disks without granting authority to mutate them.

    mdraid and ZFS deliberately share the exact same fail-closed blank-disk
    identity gate.  Callers must repeat this inspection while holding their
    own mutation lock and bind the returned identities into a plan ID.
    """
    return _facade()._inspect_zfs_mirror_devices(devicefiles)


def zfs_mirror_candidates() -> list[dict[str, Any]]:
    """List only disks that currently pass the same checks used by ``plan``.

    Returning an allow-list instead of every host disk keeps the UI from
    presenting the system disk as a plausible destructive target. Plan/apply
    still repeat all checks and bind identities; this inventory grants no
    authority by itself.
    """
    pool = _facade()
    pool._require_tools()
    output = pool._run_checked("lsblk", "-J", "-p", "-o", "PATH,TYPE")
    try:
        payload = json.loads(output)
    except json.JSONDecodeError as exc:
        raise OSError("lsblk returned invalid JSON") from exc
    raw_devices = payload.get("blockdevices") if isinstance(payload, dict) else None
    if not isinstance(raw_devices, list):
        raise OSError("lsblk did not return a block-device inventory")
    candidates: list[dict[str, Any]] = []
    for entry in raw_devices:
        if not isinstance(entry, dict) or entry.get("type") != "disk":
            continue
        devicefile = entry.get("path")
        if not isinstance(devicefile, str) or pool._WHOLE_DISK_PATTERN.fullmatch(devicefile) is None:
            continue
        try:
            identities = pool._inspect_zfs_mirror_devices([devicefile])
        except ValueError:
            continue
        candidates.extend(identities)
    return sorted(candidates, key=lambda item: item["devicefile"])


def _existing_zfs_pool_names() -> list[str]:
    output = _facade()._run_checked("zpool", "list", "-H", "-o", "name")
    names = [line.strip() for line in output.splitlines() if line.strip()]
    if any(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:-]*", name) is None for name in names):
        raise OSError("zpool returned an invalid pool name")
    return sorted(names)


def _mount_target_state(pool_name: str) -> dict[str, Any]:
    root = _facade()._ZFS_MOUNT_ROOT
    try:
        root_info = root.lstat()
    except FileNotFoundError as exc:
        raise OSError(f"native pool mount root does not exist: {root}") from exc
    if not stat_module.S_ISDIR(root_info.st_mode) or root.is_symlink():
        raise OSError(f"native pool mount root is not a safe directory: {root}")
    target = root / pool_name
    try:
        info = target.lstat()
    except FileNotFoundError:
        return {"path": str(target), "kind": "absent"}
    return {
        "path": str(target),
        "kind": "directory" if stat_module.S_ISDIR(info.st_mode) else "other",
    }


def _build_zfs_mirror_plan(desired: dict[str, Any]) -> dict[str, Any]:
    pool = _facade()
    pool._require_tools()
    identities = pool._inspect_zfs_mirror_devices(desired["devices"])
    pools = pool._existing_zfs_pool_names()
    if desired["name"] in pools:
        raise ValueError("a ZFS pool with this name already exists")
    mount_target = pool._mount_target_state(desired["name"])
    if mount_target["kind"] != "absent":
        raise ValueError("the derived ZFS mountpoint already exists")
    base_revision = pool._canonical_hash(
        {"devices": identities, "pools": pools, "mountTarget": mount_target}
    )
    plan_material = {
        "schema": ZFS_MIRROR_PLAN_SCHEMA,
        "baseRevision": base_revision,
        "operation": "create",
        "desired": desired,
        "devices": identities,
        "mountpoint": mount_target["path"],
    }
    return {
        **plan_material,
        "planId": pool._canonical_hash(plan_material),
        "requiresApproval": True,
        "changes": [
            {
                "operation": "create",
                "resource": "zfsMirrorPool",
                "name": desired["name"],
            }
        ],
        "safety": {
            "destructive": True,
            "dataLossConfirmed": True,
            "layout": "twoDiskMirrorOnly",
            "devices": "wholeBlankNonRemovableWithPersistentIdentity",
            "force": False,
            "rollback": "bestEffortPoolDestroyBeforeHandoff",
            "unsupported": [
                "expand",
                "generalReplace",
                "destroy",
                "forceImport",
                "signatureWipe",
            ],
        },
        "source": "native",
    }


def _verify_created_pool(plan: dict[str, Any]) -> dict[str, Any]:
    pool = _facade()
    name = plan["desired"]["name"]
    health = pool._run_checked("zpool", "list", "-H", "-o", "health", name).strip()
    if health != "ONLINE":
        raise OSError(f"new ZFS mirror is not ONLINE: {health or 'unknown'}")
    status = pool._run_checked("zpool", "status", "-P", "-L", name)
    if "mirror-0" not in status:
        raise OSError("new ZFS pool is not a mirror")
    for device in plan["devices"]:
        devicefile = device["devicefile"]
        partition_suffix = (
            "p1" if re.fullmatch(r"/dev/(?:nvme\d+n\d+|mmcblk\d+)", devicefile) else "1"
        )
        accepted_paths = (devicefile, f"{devicefile}{partition_suffix}")
        if not any(
            re.search(rf"^\s*{re.escape(path)}\s+ONLINE\b", status, re.MULTILINE)
            for path in accepted_paths
        ):
            raise OSError("new ZFS mirror did not retain every planned disk")
    properties = {
        prop: pool._run_checked("zfs", "get", "-H", "-o", "value", prop, name).strip()
        for prop in ("mountpoint", "compression", "atime", "xattr", "acltype", "dnodesize")
    }
    expected = {
        "mountpoint": plan["mountpoint"],
        "compression": "lz4",
        "atime": "off",
        "acltype": "posix",
        "dnodesize": "auto",
    }
    # OpenZFS 2.3 canonicalizes xattr=sa to "on" because SA-backed xattrs
    # became the default and the two values are aliases. Older supported
    # releases may still report the explicit value as "sa".
    if properties.get("xattr") not in {"on", "sa"} or any(
        properties.get(prop) != value for prop, value in expected.items()
    ):
        raise OSError("new ZFS pool properties failed read-back verification")
    return {"name": name, "health": health, "layout": "mirror", **properties}


def _pool_exists(name: str) -> bool:
    return name in _facade()._existing_zfs_pool_names()


def plan_zfs_mirror(desired_state: dict[str, Any]) -> dict[str, Any]:
    desired = validate_zfs_mirror_desired(dict(desired_state))
    pool_mod = _facade()
    with pool_mod._pool_transaction():
        return pool_mod._build_zfs_mirror_plan(desired)


def apply_zfs_mirror(desired_state: dict[str, Any], plan_id: str) -> dict[str, Any]:
    pool_mod = _facade()
    desired = validate_zfs_mirror_desired(dict(desired_state))
    with pool_mod._pool_transaction():
        plan = pool_mod._build_zfs_mirror_plan(desired)
        if plan["planId"] != plan_id:
            raise ValueError("ZFS mirror plan is stale; preview the change again")
        created = False
        try:
            pool_mod._run_mutating(
                "zpool",
                "create",
                "-o",
                "ashift=12",
                "-O",
                "compression=lz4",
                "-O",
                "atime=off",
                "-O",
                "xattr=sa",
                "-O",
                "dnodesize=auto",
                "-O",
                "acltype=posixacl",
                "-O",
                f"mountpoint={plan['mountpoint']}",
                desired["name"],
                "mirror",
                *desired["devices"],
            )
            created = True
            pool = pool_mod._verify_created_pool(plan)
        except Exception as exc:
            pool_exists = created
            if not pool_exists:
                try:
                    pool_exists = pool_mod._pool_exists(desired["name"])
                except Exception as state_exc:
                    raise OSError(
                        "ZFS mirror creation failed and the resulting pool state is unknown"
                    ) from state_exc
            if pool_exists:
                try:
                    pool_mod._run_mutating("zpool", "destroy", desired["name"])
                    if pool_mod._pool_exists(desired["name"]):
                        raise OSError("ZFS pool rollback was not verified")
                except Exception as rollback_exc:
                    raise OSError(
                        "ZFS mirror creation failed and automatic pool rollback also failed"
                    ) from rollback_exc
            if isinstance(exc, (OSError, ValueError)):
                raise
            raise OSError("ZFS mirror creation failed") from exc
        return {**plan, "applied": True, "verified": True, "pool": pool}
