"""ZFS status parsing, dataset mount policy, mirror replacement, and scrub workflows."""

from __future__ import annotations

import importlib
import os
import re
import stat as stat_module
import sys
from pathlib import Path
from typing import Any

from appliance.omv_protocol import (
    ZFS_MIRROR_REPLACE_PLAN_SCHEMA,
    ZFS_SCRUB_PLAN_SCHEMA,
    validate_zfs_mirror_replace_desired,
    validate_zfs_scrub_desired,
)


def _facade() -> Any:
    return sys.modules.get("appliance.native_storage_pool") or importlib.import_module(
        "appliance.native_storage_pool"
    )


def _status_config_rows(output: str) -> list[dict[str, Any]]:
    pool = _facade()
    config_match = re.search(r"(?m)^config:\s*$", output)
    errors_match = re.search(r"(?m)^errors:\s*", output)
    if config_match is None or errors_match is None or errors_match.start() <= config_match.end():
        raise OSError("zpool status omitted a bounded configuration table")
    rows: list[dict[str, Any]] = []
    for raw_line in output[config_match.end() : errors_match.start()].splitlines():
        line = raw_line.expandtabs(8).rstrip()
        match = pool._STATUS_ROW_PATTERN.fullmatch(line)
        if match is None:
            continue
        rows.append(
            {
                "indent": len(match.group("indent")),
                "name": match.group("name"),
                "state": match.group("state"),
                "readErrors": int(match.group("read")) if match.group("read").isdigit() else None,
                "writeErrors": (
                    int(match.group("write")) if match.group("write").isdigit() else None
                ),
                "checksumErrors": (
                    int(match.group("cksum")) if match.group("cksum").isdigit() else None
                ),
                "detail": match.group("detail") or "",
            }
        )
    if not rows:
        raise OSError("zpool status returned no configuration rows")
    return rows


def _zfs_scan_snapshot(output: str) -> dict[str, Any]:
    """Parse only the bounded maintenance facts exposed by ``zpool status``."""
    pool = _facade()
    match = re.search(r"(?m)^\s*scan:\s*(?P<summary>[^\r\n]+)\s*$", output)
    if match is None:
        # OpenZFS 2.3 may omit the scan row entirely until the first scrub or
        # resilver. Only accept that version-specific idle form when the same
        # output still contains a complete bounded config/errors table.
        pool._status_config_rows(output)
        summary = "none reported"
    else:
        summary = match.group("summary").strip()
    folded = summary.casefold()
    kind = (
        "scrub"
        if "scrub" in folded
        else "resilver"
        if "resilver" in folded
        else "none"
        if folded in {"none requested", "none reported"}
        else "unknown"
    )
    state = (
        "idle"
        if kind == "none"
        else "inProgress"
        if "in progress" in folded
        else "completed"
        if kind in {"scrub", "resilver"}
        and any(marker in folded for marker in ("repaired", "resilvered"))
        else "unknown"
    )
    progress: float | None = None
    if state == "inProgress" and match is not None:
        scan_end = re.search(r"(?m)^(?:config:|errors:)\s*", output[match.end() :])
        block_end = match.end() + scan_end.start() if scan_end else len(output)
        progress_match = re.search(
            r"(?P<percent>\d+(?:\.\d+)?)%\s+done\b",
            output[match.end() : block_end],
            re.IGNORECASE,
        )
        if progress_match is not None:
            parsed = float(progress_match.group("percent"))
            # OpenZFS documents that live-pool churn may push progress above 100%.
            progress = min(parsed, 100.0)
    errors_match = re.search(r"\bwith\s+(?P<errors>\d+)\s+errors?\b", summary, re.IGNORECASE)
    return {
        "kind": kind,
        "state": state,
        "progressPercent": progress,
        "errors": int(errors_match.group("errors")) if errors_match else None,
        "summaryHash": pool._canonical_hash(summary),
    }


def zfs_scan_snapshot(output: str) -> dict[str, Any]:
    """Public bounded parser shared by read-only topology and write workflows."""
    return _facade()._zfs_scan_snapshot(output)


def _device_size_bytes(devicefile: str) -> int:
    pool = _facade()
    if (
        not devicefile.startswith("/dev/")
        or len(devicefile) > 128
        or any(character <= " " for character in devicefile)
    ):
        raise OSError("zpool status returned an unsafe online mirror device path")
    output = pool._run_checked("lsblk", "-b", "-d", "-n", "-o", "SIZE", devicefile).strip()
    if not output.isdigit() or int(output) < pool._MIN_DISK_BYTES:
        raise OSError("lsblk returned an invalid online mirror device size")
    return int(output)


def _pool_snapshot(name: str, guid: str) -> dict[str, Any]:
    matches = [
        pool
        for pool in _facade()._imported_pool_snapshots()
        if pool["name"] == name and pool["poolGuid"] == guid
    ]
    if len(matches) != 1:
        raise ValueError("ZFS pool name/GUID does not match one imported pool")
    return matches[0]


def _dataset_snapshots(pool_name: str) -> list[dict[str, str]]:
    output = _facade()._run_checked(
        "zfs",
        "list",
        "-H",
        "-p",
        "-t",
        "filesystem",
        "-o",
        "name,mountpoint,canmount,mounted,encryption",
        "-r",
        pool_name,
    )
    datasets: list[dict[str, str]] = []
    for line in output.splitlines():
        parts = line.split("\t")
        if len(parts) != 5:
            raise OSError("zfs returned an invalid dataset inventory")
        name, mountpoint, canmount, mounted, encryption = parts
        if (
            not (name == pool_name or name.startswith(f"{pool_name}/"))
            or any(character < " " for character in mountpoint)
            or canmount not in {"on", "off", "noauto"}
            or mounted not in {"yes", "no"}
        ):
            raise OSError("zfs returned unsafe dataset metadata")
        datasets.append(
            {
                "name": name,
                "mountpoint": mountpoint,
                "canmount": canmount,
                "mounted": mounted,
                "encryption": encryption,
            }
        )
    if not datasets or sum(dataset["name"] == pool_name for dataset in datasets) != 1:
        raise OSError("ZFS pool root dataset is absent or ambiguous")
    return sorted(datasets, key=lambda dataset: (dataset["name"].count("/"), dataset["name"]))


def _mount_target_is_safe(path: Path) -> bool:
    try:
        info = path.lstat()
    except FileNotFoundError:
        return True
    if not stat_module.S_ISDIR(info.st_mode) or path.is_symlink() or os.path.ismount(path):
        return False
    try:
        return next(path.iterdir(), None) is None
    except OSError:
        return False


def _dataset_mount_policy(
    pool_name: str,
    datasets: list[dict[str, str]],
    *,
    check_targets: bool,
) -> dict[str, Any]:
    pool_mod = _facade()
    root = pool_mod._ZFS_MOUNT_ROOT / pool_name
    root_text = str(root)
    mountable: list[str] = []
    mounted = 0
    for dataset in datasets:
        if dataset["encryption"] != "off":
            raise ValueError("encrypted ZFS datasets require a separate key-management workflow")
        mountpoint = dataset["mountpoint"]
        if dataset["name"] == pool_name and mountpoint != root_text:
            raise ValueError("ZFS pool root mountpoint is outside the Echo data root")
        if mountpoint not in {"none", "legacy", "-"}:
            if not os.path.isabs(mountpoint) or os.path.normpath(mountpoint) != mountpoint:
                raise ValueError("ZFS dataset has a non-canonical mountpoint")
            if mountpoint != root_text and not mountpoint.startswith(f"{root_text}{os.sep}"):
                raise ValueError("ZFS dataset mountpoint is outside the Echo pool root")
            if dataset["canmount"] == "on":
                if check_targets and not pool_mod._mount_target_is_safe(Path(mountpoint)):
                    raise ValueError("ZFS dataset mountpoint is occupied or unsafe")
                mountable.append(dataset["name"])
        if dataset["mounted"] == "yes":
            mounted += 1
    policy_material = [
        {
            "name": dataset["name"],
            "mountpoint": dataset["mountpoint"],
            "canmount": dataset["canmount"],
            "encryption": dataset["encryption"],
        }
        for dataset in datasets
    ]
    return {
        "rootMountpoint": root_text,
        "datasetCount": len(datasets),
        "mountedCount": mounted,
        "mountableDatasets": mountable,
        "policyHash": pool_mod._canonical_hash(policy_material),
    }


def _mirror_replacement_topology(name: str, pool_guid: str) -> dict[str, Any]:
    pool_mod = _facade()
    pool = pool_mod._pool_snapshot(name, pool_guid)
    if pool["health"] not in {"ONLINE", "DEGRADED"}:
        raise ValueError("ZFS mirror is not healthy enough for an online replacement")
    normal_status = pool_mod._run_checked("zpool", "status", "-LP", name)
    guid_status = pool_mod._run_checked("zpool", "status", "-gP", name)
    if any(
        marker in normal_status
        for marker in ("scrub in progress", "resilver in progress", "replacing-")
    ):
        raise ValueError("wait for the active ZFS maintenance operation before replacing a disk")
    if re.search(r"(?m)^errors:\s+No known data errors\s*$", normal_status) is None:
        raise ValueError("ZFS mirror reports known data errors and needs manual recovery review")
    normal_rows = pool_mod._status_config_rows(normal_status)
    guid_rows = pool_mod._status_config_rows(guid_status)
    if len(normal_rows) != 4 or len(guid_rows) != 4:
        raise ValueError("only a single two-disk ZFS mirror can use this replacement workflow")
    if [row["indent"] for row in normal_rows] != [row["indent"] for row in guid_rows]:
        raise OSError("zpool status GUID and path topologies do not agree")
    if [row["state"] for row in normal_rows] != [row["state"] for row in guid_rows]:
        raise OSError("zpool status GUID and path health do not agree")
    root, mirror, first, second = normal_rows
    _guid_root, _guid_mirror, guid_first, guid_second = guid_rows
    if (
        root["name"] != name
        or root["state"] != pool["health"]
        or not mirror["name"].startswith("mirror-")
        or not root["indent"] < mirror["indent"] < first["indent"]
        or first["indent"] != second["indent"]
    ):
        raise ValueError("only a single two-disk ZFS mirror can use this replacement workflow")
    members: list[dict[str, Any]] = []
    for index, (normal, guid) in enumerate(((first, guid_first), (second, guid_second)), start=1):
        if not pool_mod._valid_pool_guid(guid["name"]):
            raise OSError("zpool status did not provide a canonical leaf vdev GUID")
        members.append(
            {
                "slot": index,
                "vdevGuid": guid["name"],
                "state": normal["state"],
            }
        )
    failed = [member for member in members if member["state"] in pool_mod._REPLACEABLE_VDEV_STATES]
    online = [member for member in members if member["state"] == "ONLINE"]
    if len(failed) != 1 or len(online) != 1:
        raise ValueError(
            "replacement requires exactly one failed mirror member and one ONLINE member"
        )
    online_path = (first, second)[online[0]["slot"] - 1]["name"]
    online_row = (first, second)[online[0]["slot"] - 1]
    if any(online_row[field] != 0 for field in ("readErrors", "writeErrors", "checksumErrors")):
        raise ValueError("the surviving ZFS mirror member has I/O errors")
    minimum_replacement_bytes = pool_mod._device_size_bytes(online_path)
    datasets = pool_mod._dataset_snapshots(name)
    policy = pool_mod._dataset_mount_policy(name, datasets, check_targets=False)
    return {
        "pool": pool,
        "layout": "twoDiskMirror",
        "members": members,
        "replaceableMember": failed[0],
        "minimumReplacementBytes": minimum_replacement_bytes,
        "datasetPolicyHash": policy["policyHash"],
        "topologyHash": pool_mod._canonical_hash(
            {
                "normalStatus": normal_status,
                "guidStatus": guid_status,
                "datasetPolicyHash": policy["policyHash"],
            }
        ),
    }


def zfs_mirror_replacement_candidates() -> list[dict[str, Any]]:
    """Return degraded two-disk mirrors and blank disks large enough to repair them."""
    pool_mod = _facade()
    pool_mod._require_tools()
    blank_devices = pool_mod.zfs_mirror_candidates()
    candidates: list[dict[str, Any]] = []
    for pool in pool_mod._imported_pool_snapshots():
        if pool["health"] not in {"ONLINE", "DEGRADED"}:
            continue
        try:
            topology = pool_mod._mirror_replacement_topology(pool["name"], pool["poolGuid"])
        except ValueError:
            continue
        compatible = [
            device
            for device in blank_devices
            if device["sizeBytes"] >= topology["minimumReplacementBytes"]
        ]
        candidates.append(
            {
                "pool": topology["pool"],
                "layout": topology["layout"],
                "replaceableMember": topology["replaceableMember"],
                "minimumReplacementBytes": topology["minimumReplacementBytes"],
                "replacementDevices": compatible,
            }
        )
    return candidates


def _build_zfs_mirror_replace_plan(desired: dict[str, Any]) -> dict[str, Any]:
    pool_mod = _facade()
    pool_mod._require_tools()
    topology = pool_mod._mirror_replacement_topology(desired["name"], desired["poolGuid"])
    if topology["replaceableMember"]["vdevGuid"] != desired["oldVdevGuid"]:
        raise ValueError("the selected failed ZFS vdev no longer matches this mirror")
    replacement = pool_mod._inspect_zfs_mirror_devices([desired["replacementDevice"]])[0]
    if replacement["sizeBytes"] < topology["minimumReplacementBytes"]:
        raise ValueError("replacement disk is smaller than the ONLINE mirror member")
    base_revision = pool_mod._canonical_hash(
        {
            "pool": topology["pool"],
            "topologyHash": topology["topologyHash"],
            "replacement": replacement,
        }
    )
    plan_material = {
        "schema": ZFS_MIRROR_REPLACE_PLAN_SCHEMA,
        "baseRevision": base_revision,
        "operation": "replace",
        "desired": desired,
        "pool": topology["pool"],
        "failedMember": topology["replaceableMember"],
        "replacement": replacement,
        "minimumReplacementBytes": topology["minimumReplacementBytes"],
    }
    return {
        **plan_material,
        "planId": pool_mod._canonical_hash(plan_material),
        "requiresApproval": True,
        "changes": [
            {
                "field": "mirrorMember",
                "before": topology["replaceableMember"]["vdevGuid"],
                "after": replacement["devicefile"],
            }
        ],
        "safety": {
            "data": "preservedDuringResilver",
            "scope": "singleTwoDiskMirrorOnly",
            "target": "failedLeafVdevGuid",
            "replacement": "wholeBlankNonRemovableWithPersistentIdentity",
            "minimumSize": "onlineSiblingDeviceSize",
            "force": False,
            "sequentialReconstruction": False,
            "wait": False,
            "activeMaintenance": "mustBeAbsent",
            "rollback": "noneAfterReplacementAccepted",
        },
        "source": "native",
    }


def plan_zfs_mirror_replace(desired_state: dict[str, Any]) -> dict[str, Any]:
    desired = validate_zfs_mirror_replace_desired(dict(desired_state))
    pool_mod = _facade()
    with pool_mod._pool_transaction():
        return pool_mod._build_zfs_mirror_replace_plan(desired)


def _replacement_path_present(status: str, devicefile: str) -> bool:
    pattern = re.compile(rf"^{re.escape(devicefile)}(?:p?[0-9]+)?$")
    return any(pattern.fullmatch(row["name"]) for row in _facade()._status_config_rows(status))


def apply_zfs_mirror_replace(desired_state: dict[str, Any], plan_id: str) -> dict[str, Any]:
    pool_mod = _facade()
    desired = validate_zfs_mirror_replace_desired(dict(desired_state))
    with pool_mod._pool_transaction():
        plan = pool_mod._build_zfs_mirror_replace_plan(desired)
        if plan["planId"] != plan_id:
            raise ValueError("ZFS mirror replacement plan is stale; preview the change again")
        try:
            pool_mod._run_mutating(
                "zpool",
                "replace",
                desired["name"],
                desired["oldVdevGuid"],
                desired["replacementDevice"],
            )
        except Exception:
            try:
                status = pool_mod._run_checked("zpool", "status", "-LP", desired["name"])
            except Exception as state_exc:
                raise OSError(
                    "ZFS replacement command failed and the resulting pool state is unknown"
                ) from state_exc
            if not pool_mod._replacement_path_present(status, desired["replacementDevice"]):
                raise
        else:
            status = pool_mod._run_checked("zpool", "status", "-LP", desired["name"])
        if not pool_mod._replacement_path_present(status, desired["replacementDevice"]):
            raise OSError("ZFS did not retain the planned replacement disk")
        pool = pool_mod._pool_snapshot(desired["name"], desired["poolGuid"])
        maintenance = "resilvering" if "resilver in progress" in status else "acceptedOrCompleted"
        return {
            **plan,
            "applied": True,
            "verified": True,
            "dataPreserved": True,
            "maintenanceState": maintenance,
            "pool": pool,
        }


def zfs_pool_maintenance() -> list[dict[str, Any]]:
    """Return scrub/resilver state for imported pools using the Echo mount policy."""
    pool_mod = _facade()
    pool_mod._require_lifecycle_tools()
    maintenance: list[dict[str, Any]] = []
    for pool in pool_mod._imported_pool_snapshots():
        try:
            policy = pool_mod._dataset_mount_policy(
                pool["name"],
                pool_mod._dataset_snapshots(pool["name"]),
                check_targets=False,
            )
        except ValueError:
            continue
        status = pool_mod._run_checked("zpool", "status", "-P", pool["name"])
        scan = pool_mod._zfs_scan_snapshot(status)
        maintenance.append(
            {
                "pool": pool,
                "rootMountpoint": policy["rootMountpoint"],
                "scan": scan,
                "canStartScrub": pool["health"] == "ONLINE"
                and scan["state"] in {"idle", "completed"},
            }
        )
    return maintenance


def _build_zfs_scrub_plan(desired: dict[str, Any]) -> dict[str, Any]:
    pool_mod = _facade()
    pool_mod._require_lifecycle_tools()
    pool = pool_mod._pool_snapshot(desired["name"], desired["poolGuid"])
    if pool["health"] != "ONLINE":
        raise ValueError("only an ONLINE ZFS pool can start a scrub")
    policy = pool_mod._dataset_mount_policy(
        pool["name"],
        pool_mod._dataset_snapshots(pool["name"]),
        check_targets=False,
    )
    status = pool_mod._run_checked("zpool", "status", "-P", pool["name"])
    scan = pool_mod._zfs_scan_snapshot(status)
    if scan["state"] not in {"idle", "completed"}:
        raise ValueError("wait for the active or unknown ZFS maintenance operation")
    status_hash = pool_mod._canonical_hash(status)
    base_revision = pool_mod._canonical_hash(
        {
            "pool": pool,
            "datasetPolicyHash": policy["policyHash"],
            "statusHash": status_hash,
        }
    )
    plan_material = {
        "schema": ZFS_SCRUB_PLAN_SCHEMA,
        "baseRevision": base_revision,
        "operation": "start",
        "desired": desired,
        "pool": pool,
        "before": scan,
    }
    return {
        **plan_material,
        "planId": pool_mod._canonical_hash(plan_material),
        "requiresApproval": True,
        "changes": [{"field": "maintenance", "before": scan["state"], "after": "scrub"}],
        "safety": {
            "data": "checksummedAndRepairableReplicasMayBeRepaired",
            "poolState": "onlineOnly",
            "mounts": "echoDataRootOnly",
            "activeMaintenance": "mustBeAbsent",
            "ioLoad": "high",
            "wait": False,
            "pause": False,
            "stop": False,
            "rollback": "noneAfterScrubAccepted",
        },
        "source": "native",
        "_statusHash": status_hash,
    }


def plan_zfs_scrub(desired_state: dict[str, Any]) -> dict[str, Any]:
    desired = validate_zfs_scrub_desired(dict(desired_state))
    pool_mod = _facade()
    with pool_mod._pool_transaction():
        plan = pool_mod._build_zfs_scrub_plan(desired)
        plan.pop("_statusHash", None)
        return plan


def _verified_scrub_transition(
    status: str, *, previous_status_hash: str
) -> tuple[dict[str, Any], str] | None:
    pool_mod = _facade()
    if pool_mod._canonical_hash(status) == previous_status_hash:
        return None
    scan = pool_mod._zfs_scan_snapshot(status)
    if scan["kind"] != "scrub" or scan["state"] not in {"inProgress", "completed"}:
        return None
    return scan, "scrubbing" if scan["state"] == "inProgress" else "completed"


def apply_zfs_scrub(desired_state: dict[str, Any], plan_id: str) -> dict[str, Any]:
    pool_mod = _facade()
    desired = validate_zfs_scrub_desired(dict(desired_state))
    with pool_mod._pool_transaction():
        plan = pool_mod._build_zfs_scrub_plan(desired)
        if plan["planId"] != plan_id:
            raise ValueError("ZFS scrub plan is stale; preview the change again")
        previous_status_hash = plan.pop("_statusHash")
        command_error: Exception | None = None
        try:
            pool_mod._run_mutating("zpool", "scrub", desired["name"])
        except Exception as exc:
            command_error = exc
        try:
            status = pool_mod._run_checked("zpool", "status", "-P", desired["name"])
            transition = pool_mod._verified_scrub_transition(
                status,
                previous_status_hash=previous_status_hash,
            )
        except Exception as state_exc:
            if command_error is not None:
                raise OSError(
                    "ZFS scrub command failed and the resulting pool state is unknown"
                ) from state_exc
            raise
        if transition is None:
            if command_error is not None:
                raise command_error
            raise OSError("ZFS did not report the planned scrub after accepting the command")
        scan, maintenance_state = transition
        return {
            **plan,
            "applied": True,
            "verified": True,
            "maintenanceState": maintenance_state,
            "scan": scan,
            "pool": pool_mod._pool_snapshot(desired["name"], desired["poolGuid"]),
        }
