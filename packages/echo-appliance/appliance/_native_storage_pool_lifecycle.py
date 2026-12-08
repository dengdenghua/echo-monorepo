"""ZFS pool inventory, export, and read-only-inspected import workflows."""

from __future__ import annotations

import importlib
import re
import sys
from pathlib import Path
from typing import Any

from appliance.omv_protocol import (
    ZFS_POOL_EXPORT_PLAN_SCHEMA,
    ZFS_POOL_IMPORT_PLAN_SCHEMA,
    validate_zfs_pool_export_desired,
    validate_zfs_pool_import_desired,
)


def _facade() -> Any:
    return sys.modules.get("appliance.native_storage_pool") or importlib.import_module(
        "appliance.native_storage_pool"
    )


def _imported_pool_snapshots() -> list[dict[str, Any]]:
    """Read stable identities for pools currently imported into the kernel."""
    pool_mod = _facade()
    output = pool_mod._run_checked("zpool", "list", "-H", "-p", "-o", "name,guid,health,size")
    if not output.strip() or output.strip() == "no pools available":
        return []
    pools: list[dict[str, Any]] = []
    for line in output.splitlines():
        parts = line.split("\t")
        if len(parts) != 4:
            raise OSError("zpool returned an invalid imported-pool inventory")
        name, guid, health, raw_size = parts
        if (
            pool_mod._POOL_NAME_PATTERN.fullmatch(name) is None
            or not pool_mod._valid_pool_guid(guid)
            or health not in pool_mod._POOL_HEALTH
        ):
            raise OSError("zpool returned an unsafe imported-pool identity")
        try:
            size_bytes = int(raw_size)
        except ValueError as exc:
            raise OSError("zpool returned an invalid imported-pool size") from exc
        if size_bytes < 0:
            raise OSError("zpool returned an invalid imported-pool size")
        pools.append(
            {
                "name": name,
                "poolGuid": guid,
                "health": health,
                "sizeBytes": size_bytes,
            }
        )
    identities = [(pool["name"], pool["poolGuid"]) for pool in pools]
    if len(identities) != len(set(identities)):
        raise OSError("zpool returned duplicate imported-pool identities")
    return sorted(pools, key=lambda pool: (pool["name"], pool["poolGuid"]))


def _parse_importable_pools(output: str) -> list[dict[str, Any]]:
    """Parse the documented C-locale ``zpool import`` summary format."""
    pool_mod = _facade()
    if not output.strip() or "no pools available to import" in output.casefold():
        return []
    starts = list(re.finditer(r"(?m)^\s*pool:\s*(\S+)\s*$", output))
    if not starts:
        raise OSError("zpool import returned an unrecognized inventory")
    candidates: list[dict[str, Any]] = []
    for index, match in enumerate(starts):
        end = starts[index + 1].start() if index + 1 < len(starts) else len(output)
        block = output[match.start() : end]
        name = match.group(1)
        guid_match = re.search(r"(?m)^\s*id:\s*([0-9]+)\s*$", block)
        state_match = re.search(r"(?m)^\s*state:\s*(\S+)\s*$", block)
        config_match = re.search(r"(?m)^\s*config:\s*$", block)
        if (
            pool_mod._POOL_NAME_PATTERN.fullmatch(name) is None
            or guid_match is None
            or not pool_mod._valid_pool_guid(guid_match.group(1))
            or state_match is None
            or state_match.group(1) not in pool_mod._POOL_HEALTH
            or config_match is None
        ):
            raise OSError("zpool import returned an unsafe pool identity")
        action_is_safe = "can be imported using its name or numeric identifier" in block.casefold()
        config_lines = [
            line.rstrip() for line in block[config_match.end() :].splitlines() if line.strip()
        ]
        if not config_lines:
            raise OSError("zpool import omitted the pool configuration")
        config_text = "\n".join(config_lines)
        layout = (
            "raidz3"
            if re.search(r"(?m)^\s*raidz3(?:-\d+)?\s+", config_text)
            else "raidz2"
            if re.search(r"(?m)^\s*raidz2(?:-\d+)?\s+", config_text)
            else "raidz1"
            if re.search(r"(?m)^\s*raidz(?:1)?(?:-\d+)?\s+", config_text)
            else "mirror"
            if re.search(r"(?m)^\s*mirror(?:-\d+)?\s+", config_text)
            else "stripe"
        )
        candidates.append(
            {
                "name": name,
                "poolGuid": guid_match.group(1),
                "state": state_match.group(1),
                "layout": layout,
                "configHash": pool_mod._canonical_hash(config_text),
                "safeToImport": action_is_safe and state_match.group(1) == "ONLINE",
            }
        )
    guids = [candidate["poolGuid"] for candidate in candidates]
    if len(guids) != len(set(guids)):
        raise OSError("zpool import returned duplicate pool GUIDs")
    return sorted(candidates, key=lambda pool: (pool["name"], pool["poolGuid"]))


def importable_zfs_pools() -> list[dict[str, Any]]:
    """List exported ONLINE pools that do not require a forced import."""
    pool_mod = _facade()
    pool_mod._require_lifecycle_tools()
    candidates = pool_mod._parse_importable_pools(
        pool_mod._run_checked("zpool", "import", timeout=60.0)
    )
    return [candidate for candidate in candidates if candidate["safeToImport"]]


def exportable_zfs_pools() -> list[dict[str, Any]]:
    """List imported pools that satisfy the non-force Echo export policy."""
    pool_mod = _facade()
    pool_mod._require_lifecycle_tools()
    pools: list[dict[str, Any]] = []
    for pool in pool_mod._imported_pool_snapshots():
        if pool["health"] != "ONLINE":
            continue
        status = pool_mod._run_checked("zpool", "status", pool["name"])
        if "scrub in progress" in status or "resilver in progress" in status:
            continue
        try:
            policy = pool_mod._dataset_mount_policy(
                pool["name"],
                pool_mod._dataset_snapshots(pool["name"]),
                check_targets=False,
            )
        except ValueError:
            continue
        pools.append(
            {
                **pool,
                "rootMountpoint": policy["rootMountpoint"],
                "datasetCount": policy["datasetCount"],
                "mountedCount": policy["mountedCount"],
                "safeToExport": True,
            }
        )
    return pools


def _build_zfs_pool_export_plan(
    desired: dict[str, Any], managed_dependencies: list[dict[str, str]]
) -> dict[str, Any]:
    pool_mod = _facade()
    pool_mod._require_lifecycle_tools()
    pool = pool_mod._pool_snapshot(desired["name"], desired["poolGuid"])
    if pool["health"] != "ONLINE":
        raise ValueError("only an ONLINE ZFS pool can be safely exported")
    if managed_dependencies:
        raise ValueError("detach every Echo shared folder before exporting this ZFS pool")
    status = pool_mod._run_checked("zpool", "status", pool["name"])
    if "scrub in progress" in status or "resilver in progress" in status:
        raise ValueError("wait for the active ZFS maintenance operation before exporting")
    datasets = pool_mod._dataset_snapshots(pool["name"])
    policy = pool_mod._dataset_mount_policy(pool["name"], datasets, check_targets=False)
    dependencies = sorted(
        managed_dependencies, key=lambda item: (item.get("name", ""), item.get("uuid", ""))
    )
    base_revision = pool_mod._canonical_hash(
        {
            "pool": pool,
            "datasetPolicyHash": policy["policyHash"],
            "mountedCount": policy["mountedCount"],
            "dependencies": dependencies,
            "status": pool_mod._canonical_hash(status),
        }
    )
    plan_material = {
        "schema": ZFS_POOL_EXPORT_PLAN_SCHEMA,
        "baseRevision": base_revision,
        "operation": "export",
        "desired": desired,
        "pool": pool,
        "datasetCount": policy["datasetCount"],
        "mountedCount": policy["mountedCount"],
    }
    return {
        **plan_material,
        "planId": pool_mod._canonical_hash(plan_material),
        "requiresApproval": True,
        "changes": [{"field": "availability", "before": "imported", "after": "exported"}],
        "safety": {
            "data": "preserved",
            "force": False,
            "poolState": "onlineOnly",
            "mounts": "echoDataRootOnly",
            "dependentShares": "mustBeDetached",
            "activeMaintenance": "mustBeAbsent",
            "rollback": "notAttemptedAfterConfirmedExport",
        },
        "source": "native",
    }


def plan_zfs_pool_export(
    desired_state: dict[str, Any], managed_dependencies: list[dict[str, str]]
) -> dict[str, Any]:
    desired = validate_zfs_pool_export_desired(dict(desired_state))
    pool_mod = _facade()
    with pool_mod._pool_transaction():
        return pool_mod._build_zfs_pool_export_plan(desired, managed_dependencies)


def apply_zfs_pool_export(
    desired_state: dict[str, Any],
    plan_id: str,
    managed_dependencies: list[dict[str, str]],
) -> dict[str, Any]:
    pool_mod = _facade()
    desired = validate_zfs_pool_export_desired(dict(desired_state))
    with pool_mod._pool_transaction():
        plan = pool_mod._build_zfs_pool_export_plan(desired, managed_dependencies)
        if plan["planId"] != plan_id:
            raise ValueError("ZFS pool export plan is stale; preview the change again")
        pool_mod._run_mutating("zpool", "sync", desired["name"])
        pool_mod._run_mutating("zpool", "export", desired["name"])
        if any(
            pool["poolGuid"] == desired["poolGuid"] for pool in pool_mod._imported_pool_snapshots()
        ):
            raise OSError("ZFS pool remained imported after export")
        candidates = pool_mod.importable_zfs_pools()
        if not any(
            candidate["name"] == desired["name"] and candidate["poolGuid"] == desired["poolGuid"]
            for candidate in candidates
        ):
            raise OSError("exported ZFS pool was not rediscovered by GUID")
        return {
            **plan,
            "applied": True,
            "verified": True,
            "dataPreserved": True,
            "pool": {
                **plan["pool"],
                "availability": "exported",
            },
        }


def _build_zfs_pool_import_plan(desired: dict[str, Any]) -> dict[str, Any]:
    pool_mod = _facade()
    pool_mod._require_lifecycle_tools()
    imported = pool_mod._imported_pool_snapshots()
    if any(
        pool["name"] == desired["name"] or pool["poolGuid"] == desired["poolGuid"]
        for pool in imported
    ):
        raise ValueError("the requested ZFS pool name or GUID is already imported")
    matches = [
        candidate
        for candidate in pool_mod.importable_zfs_pools()
        if candidate["name"] == desired["name"] and candidate["poolGuid"] == desired["poolGuid"]
    ]
    if len(matches) != 1:
        raise ValueError("ZFS pool name/GUID does not match one safe import candidate")
    candidate = matches[0]
    base_revision = pool_mod._canonical_hash(
        {
            "candidate": candidate,
            "imported": [{"name": pool["name"], "poolGuid": pool["poolGuid"]} for pool in imported],
        }
    )
    plan_material = {
        "schema": ZFS_POOL_IMPORT_PLAN_SCHEMA,
        "baseRevision": base_revision,
        "operation": "import",
        "desired": desired,
        "candidate": candidate,
    }
    return {
        **plan_material,
        "planId": pool_mod._canonical_hash(plan_material),
        "requiresApproval": True,
        "changes": [{"field": "availability", "before": "exported", "after": "imported"}],
        "safety": {
            "data": "preserved",
            "identity": "guidBound",
            "force": False,
            "recoveryFlags": False,
            "destroyedPools": False,
            "inspection": "readOnlyNoMountBeforeWritableImport",
            "mounts": "echoDataRootOnly",
            "encryption": "notYetSupported",
            "rollback": "exportOnFailure",
        },
        "source": "native",
    }


def plan_zfs_pool_import(desired_state: dict[str, Any]) -> dict[str, Any]:
    desired = validate_zfs_pool_import_desired(dict(desired_state))
    pool_mod = _facade()
    with pool_mod._pool_transaction():
        return pool_mod._build_zfs_pool_import_plan(desired)


def _inspect_imported_pool_policy(
    desired: dict[str, Any], *, check_targets: bool
) -> dict[str, Any]:
    pool_mod = _facade()
    pool = pool_mod._pool_snapshot(desired["name"], desired["poolGuid"])
    if pool["health"] != "ONLINE":
        raise ValueError("imported ZFS pool is not ONLINE")
    datasets = pool_mod._dataset_snapshots(pool["name"])
    return {
        "pool": pool,
        "datasets": datasets,
        "policy": pool_mod._dataset_mount_policy(
            pool["name"], datasets, check_targets=check_targets
        ),
    }


def apply_zfs_pool_import(desired_state: dict[str, Any], plan_id: str) -> dict[str, Any]:
    pool_mod = _facade()
    desired = validate_zfs_pool_import_desired(dict(desired_state))
    with pool_mod._pool_transaction():
        plan = pool_mod._build_zfs_pool_import_plan(desired)
        if plan["planId"] != plan_id:
            raise ValueError("ZFS pool import plan is stale; preview the change again")

        readonly_imported = False
        try:
            try:
                pool_mod._run_mutating(
                    "zpool",
                    "import",
                    "-N",
                    "-o",
                    "readonly=on",
                    desired["poolGuid"],
                )
            except Exception:
                try:
                    readonly_imported = any(
                        pool["poolGuid"] == desired["poolGuid"]
                        for pool in pool_mod._imported_pool_snapshots()
                    )
                except Exception as state_exc:
                    raise OSError(
                        "ZFS read-only import failed and the resulting pool state is unknown"
                    ) from state_exc
                raise
            readonly_imported = True
            inspection = pool_mod._inspect_imported_pool_policy(desired, check_targets=True)
        finally:
            if readonly_imported:
                try:
                    pool_mod._run_mutating("zpool", "export", desired["name"])
                    if any(
                        pool["poolGuid"] == desired["poolGuid"]
                        for pool in pool_mod._imported_pool_snapshots()
                    ):
                        raise OSError("read-only inspected pool remained imported")
                except Exception as export_exc:
                    raise OSError(
                        "ZFS read-only import inspection could not restore the exported state"
                    ) from export_exc

        refreshed = pool_mod._build_zfs_pool_import_plan(desired)
        if refreshed["planId"] != plan_id:
            raise ValueError("ZFS pool import candidate changed during inspection; preview again")

        imported = False
        try:
            pool_mod._run_mutating("zpool", "import", "-N", desired["poolGuid"])
            imported = True
            current = pool_mod._inspect_imported_pool_policy(desired, check_targets=True)
            if current["policy"]["policyHash"] != inspection["policy"]["policyHash"]:
                raise ValueError("ZFS dataset mount policy changed during import")
            mountpoints = {
                dataset["name"]: dataset["mountpoint"] for dataset in current["datasets"]
            }
            for dataset in current["policy"]["mountableDatasets"]:
                if not pool_mod._mount_target_is_safe(Path(mountpoints[dataset])):
                    raise ValueError("ZFS dataset mountpoint became occupied during ordered import")
                pool_mod._run_mutating("zfs", "mount", dataset)
            verified = pool_mod._inspect_imported_pool_policy(desired, check_targets=False)
            mounted_by_name = {
                dataset["name"]: dataset["mounted"] for dataset in verified["datasets"]
            }
            if any(
                mounted_by_name.get(dataset) != "yes"
                for dataset in current["policy"]["mountableDatasets"]
            ):
                raise OSError("one or more ZFS datasets failed mount verification")
        except Exception as exc:
            if not imported:
                try:
                    imported = any(
                        pool["poolGuid"] == desired["poolGuid"]
                        for pool in pool_mod._imported_pool_snapshots()
                    )
                except Exception as state_exc:
                    raise OSError(
                        "ZFS pool import failed and the resulting pool state is unknown"
                    ) from state_exc
            if imported:
                try:
                    pool_mod._run_mutating("zpool", "export", desired["name"])
                    if any(
                        pool["poolGuid"] == desired["poolGuid"]
                        for pool in pool_mod._imported_pool_snapshots()
                    ):
                        raise OSError("failed import rollback left the pool imported")
                except Exception as rollback_exc:
                    raise OSError(
                        "ZFS pool import failed and export rollback also failed"
                    ) from rollback_exc
            if isinstance(exc, (OSError, ValueError)):
                raise
            raise OSError("ZFS pool import failed") from exc

        return {
            **plan,
            "applied": True,
            "verified": True,
            "dataPreserved": True,
            "pool": {
                **verified["pool"],
                "availability": "imported",
                "datasetCount": verified["policy"]["datasetCount"],
                "mountedCount": len(current["policy"]["mountableDatasets"]),
            },
        }
