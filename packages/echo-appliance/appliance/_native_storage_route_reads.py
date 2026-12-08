"""Read-only native storage FastAPI route registration."""

from __future__ import annotations

import importlib
import sys
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from starlette.concurrency import run_in_threadpool

from appliance import (
    btrfs_scrub_schedule_policy,
    btrfs_snapshot_lock_policy,
    btrfs_snapshot_schedule_policy,
    disk_idle_policy,
    mdraid_check_schedule_policy,
    native_btrfs_snapshot,
    native_dlna,
    native_storage,
    native_time_machine,
    native_webdav_control,
    nut_device_config,
    smart_schedule_policy,
)
from appliance._native_storage_route_helpers import _read_native_storage
from appliance.native_smart import smart_self_test_status
from appliance.ups_shutdown_policy import policy_status


def _routes_facade() -> Any:
    return sys.modules.get("appliance.native_storage_routes") or importlib.import_module(
        "appliance.native_storage_routes"
    )


def register_native_storage_routes(router: APIRouter) -> None:
    """Attach native read-only routes to an already-authenticated router."""

    @router.get("/status")
    async def status() -> dict[str, Any]:
        return await run_in_threadpool(native_storage.status)

    @router.get("/health")
    async def health() -> dict[str, Any]:
        try:
            return await run_in_threadpool(native_storage.storage_health)
        except OSError as exc:  # pragma: no cover - defensive
            raise HTTPException(status_code=503, detail="native storage read failed") from exc

    @router.get("/power/ups")
    async def power_ups() -> dict[str, Any]:
        return await run_in_threadpool(_routes_facade().ups_status)

    @router.get("/power/ups/config")
    async def power_ups_config() -> dict[str, Any]:
        try:
            return await run_in_threadpool(nut_device_config.config_status)
        except OSError as exc:
            raise HTTPException(status_code=503, detail="本机 UPS 配置读取失败") from exc

    @router.get("/power/ups/shutdown-policy")
    async def power_ups_shutdown_policy() -> dict[str, Any]:
        try:
            return await run_in_threadpool(policy_status)
        except OSError as exc:
            raise HTTPException(status_code=503, detail="UPS 自动关机策略读取失败") from exc

    @router.get("/filesystems")
    async def filesystems() -> dict[str, Any]:
        return {
            "filesystems": await run_in_threadpool(native_storage.filesystems),
            "readOnly": True,
        }

    @router.get("/topology")
    async def topology() -> dict[str, Any]:
        return await run_in_threadpool(native_storage.storage_topology)

    @router.get("/pools/zfs-mirror/candidates")
    async def zfs_mirror_candidates() -> dict[str, Any]:
        try:
            devices = await run_in_threadpool(native_storage.zfs_mirror_candidates)
        except OSError as exc:
            raise HTTPException(status_code=503, detail="原生 ZFS 候选磁盘探测不可用") from exc
        return {"devices": devices, "readOnly": True, "source": "native"}

    @router.get("/arrays/mdraid1/candidates")
    async def mdraid1_candidates() -> dict[str, Any]:
        try:
            devices = await run_in_threadpool(native_storage.mdraid1_candidates)
        except OSError as exc:
            raise HTTPException(status_code=503, detail="原生 md RAID1 候选磁盘探测不可用") from exc
        return {"devices": devices, "readOnly": True, "source": "native"}

    @router.get("/arrays/mdraid1/replacement-candidates")
    async def mdraid1_replacement_candidates() -> dict[str, Any]:
        try:
            replacements = await run_in_threadpool(native_storage.mdraid1_replacement_candidates)
        except OSError as exc:
            raise HTTPException(status_code=503, detail="原生 md RAID1 换盘候选探测不可用") from exc
        return {"replacements": replacements, "readOnly": True, "source": "native"}

    @router.get("/arrays/mdraid1/maintenance")
    async def mdraid1_maintenance() -> dict[str, Any]:
        try:
            arrays = await run_in_threadpool(native_storage.mdraid_maintenance)
        except (OSError, ValueError) as exc:
            raise HTTPException(status_code=503, detail="原生 md RAID1 校验状态不可用") from exc
        return {"arrays": arrays, "readOnly": True, "source": "native"}

    @router.get("/arrays/mdraid1/check/schedule")
    async def mdraid1_check_schedule() -> dict[str, Any]:
        try:
            return await run_in_threadpool(mdraid_check_schedule_policy.policy_status)
        except OSError as exc:
            raise HTTPException(status_code=503, detail="md RAID1 定时校验策略读取失败") from exc

    @router.get("/volumes/ext4/candidates")
    async def ext4_volume_candidates() -> dict[str, Any]:
        try:
            arrays = await run_in_threadpool(native_storage.ext4_volume_candidates)
        except OSError as exc:
            raise HTTPException(status_code=503, detail="原生 EXT4 候选阵列探测不可用") from exc
        return {"arrays": arrays, "readOnly": True, "source": "native"}

    @router.get("/volumes/ext4/checks")
    async def ext4_checks() -> dict[str, Any]:
        try:
            filesystems = await run_in_threadpool(native_storage.ext4_check_inventory)
        except (OSError, ValueError) as exc:
            raise HTTPException(status_code=503, detail="原生 EXT4 离线检查状态不可用") from exc
        return {"filesystems": filesystems, "readOnly": True, "source": "native"}

    @router.get("/volumes/btrfs-raid1/candidates")
    async def btrfs_raid1_candidates() -> dict[str, Any]:
        try:
            devices = await run_in_threadpool(native_storage.btrfs_raid1_candidates)
        except OSError as exc:
            raise HTTPException(
                status_code=503, detail="原生 Btrfs RAID1 候选磁盘探测不可用"
            ) from exc
        return {"devices": devices, "readOnly": True, "source": "native"}

    @router.get("/volumes/btrfs-raid1/maintenance")
    async def btrfs_scrub_maintenance() -> dict[str, Any]:
        try:
            filesystems = await run_in_threadpool(native_storage.btrfs_scrub_maintenance)
        except OSError as exc:
            raise HTTPException(status_code=503, detail="原生 Btrfs 维护状态不可用") from exc
        return {"filesystems": filesystems, "readOnly": True, "source": "native"}

    @router.get("/volumes/btrfs-raid1/scrub/schedule")
    async def btrfs_scrub_schedule() -> dict[str, Any]:
        try:
            return await run_in_threadpool(btrfs_scrub_schedule_policy.policy_status)
        except OSError as exc:
            raise HTTPException(status_code=503, detail="Btrfs scrub 定时策略读取失败") from exc

    @router.get("/volumes/btrfs-raid1/replacement-candidates")
    async def btrfs_replacement_candidates() -> dict[str, Any]:
        try:
            replacements = await run_in_threadpool(native_storage.btrfs_replacement_candidates)
        except (OSError, ValueError) as exc:
            raise HTTPException(status_code=503, detail="原生 Btrfs 换盘候选探测不可用") from exc
        return {"replacements": replacements, "readOnly": True, "source": "native"}

    @router.get("/pools/zfs-mirror/replacement-candidates")
    async def zfs_mirror_replacement_candidates() -> dict[str, Any]:
        try:
            replacements = await run_in_threadpool(native_storage.zfs_mirror_replacement_candidates)
        except OSError as exc:
            raise HTTPException(status_code=503, detail="原生 ZFS 换盘候选探测不可用") from exc
        return {"replacements": replacements, "readOnly": True, "source": "native"}

    @router.get("/pools/zfs/import-candidates")
    async def zfs_pool_import_candidates() -> dict[str, Any]:
        try:
            pools = await run_in_threadpool(native_storage.importable_zfs_pools)
        except OSError as exc:
            raise HTTPException(status_code=503, detail="原生 ZFS 导入候选探测不可用") from exc
        return {"pools": pools, "readOnly": True, "source": "native"}

    @router.get("/pools/zfs")
    async def zfs_pools() -> dict[str, Any]:
        try:
            pools = await run_in_threadpool(native_storage.exportable_zfs_pools)
        except OSError as exc:
            raise HTTPException(status_code=503, detail="原生 ZFS 存储池探测不可用") from exc
        return {"pools": pools, "readOnly": True, "source": "native"}

    @router.get("/pools/zfs/maintenance")
    async def zfs_pool_maintenance() -> dict[str, Any]:
        try:
            pools = await run_in_threadpool(native_storage.zfs_pool_maintenance)
        except OSError as exc:
            raise HTTPException(status_code=503, detail="原生 ZFS 维护状态探测不可用") from exc
        return {"pools": pools, "readOnly": True, "source": "native"}

    @router.get("/smart/devices")
    async def smart_devices() -> dict[str, Any]:
        return {"devices": await run_in_threadpool(native_storage.smart_devices), "readOnly": True}

    @router.get("/sharing")
    async def sharing() -> dict[str, Any]:
        return {
            **await run_in_threadpool(_read_native_storage, native_storage.sharing_overview, {}),
            "readOnly": True,
        }

    @router.get("/sharing/time-machine")
    async def time_machine_status() -> dict[str, Any]:
        try:
            return await run_in_threadpool(native_time_machine.status)
        except OSError as exc:
            raise HTTPException(status_code=503, detail="Time Machine 配置读取失败") from exc

    @router.get("/sharing/dlna")
    async def dlna_status() -> dict[str, Any]:
        try:
            return await run_in_threadpool(native_dlna.status)
        except OSError as exc:
            raise HTTPException(status_code=503, detail="DLNA 配置读取失败") from exc

    @router.get("/sharing/webdav")
    async def webdav_status() -> dict[str, Any]:
        try:
            return await run_in_threadpool(native_webdav_control.status)
        except OSError as exc:
            raise HTTPException(status_code=503, detail="WebDAV 配置读取失败") from exc

    @router.get("/sharing/{share_uuid}/privileges")
    async def share_privileges(share_uuid: str) -> dict[str, Any]:
        try:
            privileges = await run_in_threadpool(
                _read_native_storage,
                native_storage.share_privileges,
                {"shareUuid": share_uuid},
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except OSError as exc:
            raise HTTPException(status_code=503, detail="原生共享权限读取失败") from exc
        return {"privileges": privileges, "readOnly": True}

    @router.get("/smart")
    async def smart(
        devicefile: str = Query(min_length=5, max_length=256),
    ) -> dict[str, Any]:
        try:
            validated = native_storage.validated_devicefile(devicefile)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        return {
            "smart": await run_in_threadpool(native_storage.smart_report, validated),
            "readOnly": True,
        }

    @router.get("/smart/self-test")
    async def smart_self_test(
        devicefile: str = Query(min_length=5, max_length=256),
    ) -> dict[str, Any]:
        try:
            return await run_in_threadpool(smart_self_test_status, devicefile)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except OSError as exc:
            raise HTTPException(status_code=503, detail="SMART 自检状态读取失败") from exc

    @router.get("/smart/self-test/schedule")
    async def smart_self_test_schedule() -> dict[str, Any]:
        try:
            return await run_in_threadpool(smart_schedule_policy.policy_status)
        except OSError as exc:
            raise HTTPException(status_code=503, detail="SMART 定时自检策略读取失败") from exc

    @router.get("/disks/idle")
    async def disk_idle_status() -> dict[str, Any]:
        try:
            return await run_in_threadpool(disk_idle_policy.policy_status)
        except OSError as exc:
            raise HTTPException(status_code=503, detail="磁盘休眠策略读取失败") from exc
