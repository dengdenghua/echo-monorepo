"""Native storage routes (no OpenMediaVault required).

Exposed under ``/api/appliance/storage`` with the same payload shapes as
``/api/appliance/omv`` so the appliance UI can fall back to the native plane
whenever a host has no OMV installed — which is the case for the p3-provision
installer route, which never deployed OMV.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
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
    omv_models,
    smart_schedule_policy,
)
from appliance._native_storage_route_helpers import (
    WriteAuditHelper,
    _apply_native_write,
    _plan_native_write,
    _read_native_storage,
    exec_plan,
    register_write_slice,
)
from appliance._native_storage_route_reads import register_native_storage_routes
from appliance.native_smart import apply_smart_self_test, plan_smart_self_test
from appliance.native_ups import ups_status
from appliance.security import ApplianceAuthenticator, resolve_authenticator
from appliance.ups_shutdown_policy import apply_policy, plan_policy


def create_native_storage_router(
    *,
    jwt_secret: str | None = None,
    authenticator: ApplianceAuthenticator | None = None,
) -> APIRouter:
    """Standalone router with the same operator guard as the OMV router."""
    auth = resolve_authenticator(jwt_secret=jwt_secret, authenticator=authenticator)
    require_operator = auth.operator_dependency()
    router = APIRouter(
        prefix="/api/appliance/storage",
        tags=["appliance", "storage"],
        dependencies=[Depends(require_operator)],
    )
    register_native_storage_routes(router)
    return router


def create_omv_alias_router(
    *,
    jwt_secret: str | None = None,
    authenticator: ApplianceAuthenticator | None = None,
    approval: Any | None = None,
    audit: Any | None = None,
) -> APIRouter:
    """Serve the legacy ``/api/appliance/omv`` paths from the native plane.

    Read paths answer from the host. Mutation routes expose only implemented,
    narrow desired/plan/apply slices and retain the OMV-compatible URL and
    approval contract used by the appliance UI.
    """
    auth = resolve_authenticator(jwt_secret=jwt_secret, authenticator=authenticator)
    require_operator = auth.operator_dependency()
    router = APIRouter(
        prefix="/api/appliance/omv",
        tags=["appliance", "storage"],
        dependencies=[Depends(require_operator)],
    )
    register_native_storage_routes(router)
    writes = WriteAuditHelper(auth_required=auth.required, approval=approval, audit=audit)

    def _slice(**kwargs: Any) -> None:
        register_write_slice(router, require_operator=require_operator, writes=writes, **kwargs)

    # --- Shared folders --------------------------------------------------
    _slice(
        path="/sharing/folders",
        desired_model=omv_models.SharedFolderDesiredState,
        apply_model=omv_models.SharedFolderApplyRequest,
        action=lambda p: (
            "omv.shared-folder.update" if p.get("operation") == "update" else "omv.shared-folder.create"
        ),
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_storage.plan_shared_folder, d),
        plan_fn=native_storage.plan_shared_folder,
        apply_fn=native_storage.apply_shared_folder,
        stale_detail="shared folder plan is stale; preview again",
        metadata_fn=lambda d: {"mountPointRef": d.mount_point_ref, "name": d.name},
    )
    _slice(
        path="/sharing/folders/rename",
        desired_model=omv_models.SharedFolderRenameDesiredState,
        apply_model=omv_models.SharedFolderRenameApplyRequest,
        action="omv.shared-folder.update",
        plan_call=lambda d: run_in_threadpool(
            _plan_native_write, native_storage.plan_shared_folder_rename, d
        ),
        plan_fn=native_storage.plan_shared_folder_rename,
        apply_fn=native_storage.apply_shared_folder_rename,
        metadata_fn=lambda d: {"sharedFolderRef": d.shared_folder_ref, "name": d.name, "dataPreserved": True},
    )
    _slice(
        path="/sharing/folders/detach",
        desired_model=omv_models.SharedFolderDetachDesiredState,
        apply_model=omv_models.SharedFolderDetachApplyRequest,
        action="omv.shared-folder.detach",
        plan_call=lambda d: run_in_threadpool(
            _plan_native_write, native_storage.plan_shared_folder_detach, d
        ),
        plan_fn=native_storage.plan_shared_folder_detach,
        apply_fn=native_storage.apply_shared_folder_detach,
        metadata_fn=lambda d: {"sharedFolderRef": d.shared_folder_ref, "preserveData": d.preserve_data},
    )
    _slice(
        path="/sharing/folders/delete",
        desired_model=omv_models.SharedFolderDeleteDesiredState,
        apply_model=omv_models.SharedFolderDeleteApplyRequest,
        action="omv.shared-folder.delete",
        plan_call=lambda d: run_in_threadpool(
            _plan_native_write, native_storage.plan_shared_folder_delete, d
        ),
        plan_fn=native_storage.plan_shared_folder_delete,
        apply_fn=native_storage.apply_shared_folder_delete,
        metadata_fn=lambda d: {"sharedFolderRef": d.shared_folder_ref, "emptyOnly": d.empty_only},
    )

    # --- Btrfs snapshots -------------------------------------------------
    @router.get("/sharing/{shared_folder_ref}/snapshots")
    async def list_btrfs_snapshots(shared_folder_ref: str) -> dict[str, Any]:
        return await exec_plan(
            lambda: run_in_threadpool(native_btrfs_snapshot.list_snapshots, shared_folder_ref),
            "原生 Btrfs 快照暂不可用",
        )

    _slice(
        path="/sharing/snapshots",
        desired_model=omv_models.BtrfsSnapshotDesiredState,
        apply_model=omv_models.BtrfsSnapshotApplyRequest,
        action="omv.btrfs-snapshot.create",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_btrfs_snapshot.plan_snapshot, d),
        plan_fn=native_btrfs_snapshot.plan_snapshot,
        apply_fn=native_btrfs_snapshot.apply_snapshot,
        unavailable_detail="原生 Btrfs 快照暂不可用",
        metadata_fn=lambda d: {"sharedFolderRef": d.shared_folder_ref, "snapshotName": d.name, "readOnly": True},
    )
    _slice(
        path="/sharing/snapshots/delete",
        desired_model=omv_models.BtrfsSnapshotDeleteDesiredState,
        apply_model=omv_models.BtrfsSnapshotDeleteApplyRequest,
        action="omv.btrfs-snapshot.delete",
        plan_call=lambda d: run_in_threadpool(
            _plan_native_write, native_btrfs_snapshot.plan_snapshot_delete, d
        ),
        plan_fn=native_btrfs_snapshot.plan_snapshot_delete,
        apply_fn=native_btrfs_snapshot.apply_snapshot_delete,
        unavailable_detail="原生 Btrfs 快照暂不可用",
        metadata_fn=lambda d: {"sharedFolderRef": d.shared_folder_ref, "snapshotId": d.snapshot_id},
    )
    _slice(
        path="/sharing/snapshots/restore-copy",
        desired_model=omv_models.BtrfsSnapshotRestoreCopyDesiredState,
        apply_model=omv_models.BtrfsSnapshotRestoreCopyApplyRequest,
        action="omv.btrfs-snapshot.restore-copy",
        plan_call=lambda d: run_in_threadpool(
            _plan_native_write, native_btrfs_snapshot.plan_snapshot_restore_copy, d
        ),
        plan_fn=native_btrfs_snapshot.plan_snapshot_restore_copy,
        apply_fn=native_btrfs_snapshot.apply_snapshot_restore_copy,
        unavailable_detail="Btrfs 快照恢复副本暂不可用",
        metadata_fn=lambda d: {
            "sharedFolderRef": d.shared_folder_ref,
            "snapshotId": d.snapshot_id,
            "recoveredShareName": d.name,
            "sourceUntouched": True,
        },
    )
    _slice(
        path="/sharing/snapshots/lock",
        desired_model=omv_models.BtrfsSnapshotLockDesiredState,
        apply_model=omv_models.BtrfsSnapshotLockApplyRequest,
        action="omv.btrfs-snapshot.lock",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, btrfs_snapshot_lock_policy.plan_lock, d),
        plan_fn=btrfs_snapshot_lock_policy.plan_lock,
        apply_fn=btrfs_snapshot_lock_policy.apply_lock,
        unavailable_detail="Btrfs 快照锁定状态暂不可用",
        metadata_fn=lambda d: {
            "sharedFolderRef": d.shared_folder_ref,
            "snapshotId": d.snapshot_id,
            "locked": d.locked,
        },
    )

    @router.get("/sharing/{shared_folder_ref}/snapshots/schedule")
    async def btrfs_snapshot_schedule(shared_folder_ref: str) -> dict[str, Any]:
        return await exec_plan(
            lambda: run_in_threadpool(btrfs_snapshot_schedule_policy.policy_status, shared_folder_ref),
            "Btrfs 快照定时策略暂不可用",
        )

    _slice(
        path="/sharing/snapshots/schedule",
        desired_model=omv_models.BtrfsSnapshotSchedulePolicyDesiredState,
        apply_model=omv_models.BtrfsSnapshotSchedulePolicyApplyRequest,
        action="storage.btrfs.snapshot.schedule",
        plan_call=lambda d: run_in_threadpool(
            _plan_native_write, btrfs_snapshot_schedule_policy.plan_policy, d
        ),
        plan_fn=btrfs_snapshot_schedule_policy.plan_policy,
        apply_fn=btrfs_snapshot_schedule_policy.apply_policy,
        unavailable_detail="Btrfs 快照定时策略暂不可用",
        serialize_fn=lambda item: item.model_dump(by_alias=True, exclude_none=True),
        metadata_fn=lambda d: {
            "sharedFolderRef": d.shared_folder_ref,
            "enabled": d.enabled,
            "retention": d.normalized_retention(),
            "scope": "automaticSnapshotsOnly",
            "schedule": "dailyLocal",
        },
    )

    # --- Group & user accounts -------------------------------------------
    _slice(
        path="/accounts/groups",
        desired_model=omv_models.GroupDesiredState,
        apply_model=omv_models.GroupApplyRequest,
        action="omv.group.create",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_storage.plan_group, d),
        plan_fn=native_storage.plan_group,
        apply_fn=native_storage.apply_group,
    )
    _slice(
        path="/accounts/users",
        desired_model=omv_models.UserDesiredState,
        apply_model=omv_models.UserApplyRequest,
        action="omv.user.create",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_storage.plan_user, d),
        plan_fn=native_storage.plan_user,
        apply_fn=native_storage.apply_user,
        serialize_fn=lambda item: item.to_wire(),
    )
    _slice(
        path="/accounts/users/password",
        desired_model=omv_models.UserPasswordDesiredState,
        apply_model=omv_models.UserPasswordApplyRequest,
        action="omv.user.password.reset",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_storage.plan_user_password, d),
        plan_fn=native_storage.plan_user_password,
        apply_fn=native_storage.apply_user_password,
        serialize_fn=lambda item: item.to_wire(),
    )

    # --- Share privileges & protocols ------------------------------------
    _slice(
        path="/sharing/privileges",
        desired_model=omv_models.SharePrivilegeDesiredState,
        apply_model=omv_models.SharePrivilegeApplyRequest,
        action="omv.share-privilege.apply",
        plan_call=lambda d: run_in_threadpool(
            _plan_native_write, native_storage.plan_share_privilege, d
        ),
        plan_fn=native_storage.plan_share_privilege,
        apply_fn=native_storage.apply_share_privilege,
        metadata_fn=lambda d: {
            "sharedFolderRef": d.shared_folder_ref,
            "principalType": d.principal_type,
            "principalName": d.principal_name,
            "permission": d.permission,
        },
    )
    _slice(
        path="/sharing/smb",
        desired_model=omv_models.SmbDesiredState,
        apply_model=omv_models.SmbApplyRequest,
        action="omv.smb.apply",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_storage.plan_smb, d),
        plan_fn=native_storage.plan_smb,
        apply_fn=native_storage.apply_smb,
    )
    _slice(
        path="/sharing/time-machine",
        desired_model=omv_models.TimeMachineDesiredState,
        apply_model=omv_models.TimeMachineApplyRequest,
        action="storage.time-machine.apply",
        plan_call=lambda d: run_in_threadpool(
            _plan_native_write, native_time_machine.plan_time_machine, d
        ),
        plan_fn=native_time_machine.plan_time_machine,
        apply_fn=native_time_machine.apply_time_machine,
        unavailable_detail="Time Machine 配置暂不可用",
        metadata_fn=lambda d: {
            "sharedFolderRef": d.shared_folder_ref,
            "enabled": d.enabled,
            "owner": d.owner,
            "maximumBytes": d.maximum_bytes,
        },
    )
    _slice(
        path="/sharing/dlna",
        desired_model=omv_models.DlnaDesiredState,
        apply_model=omv_models.DlnaApplyRequest,
        action="storage.dlna.apply",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_dlna.plan_dlna, d),
        plan_fn=native_dlna.plan_dlna,
        apply_fn=native_dlna.apply_dlna,
        unavailable_detail="DLNA 配置暂不可用",
        metadata_fn=lambda d: {
            "sharedFolderRef": d.shared_folder_ref,
            "enabled": d.enabled,
            "mediaType": d.media_type,
        },
    )
    _slice(
        path="/sharing/webdav",
        desired_model=omv_models.WebDavDesiredState,
        apply_model=omv_models.WebDavApplyRequest,
        action="storage.webdav.apply",
        plan_call=lambda d: run_in_threadpool(
            _plan_native_write, native_webdav_control.plan_webdav, d
        ),
        plan_fn=native_webdav_control.plan_webdav,
        apply_fn=native_webdav_control.apply_webdav,
        unavailable_detail="WebDAV 配置暂不可用",
        metadata_fn=lambda d: {"enabled": d.enabled},
    )
    _slice(
        path="/sharing/nfs",
        desired_model=omv_models.NfsDesiredState,
        apply_model=omv_models.NfsApplyRequest,
        action="omv.nfs.apply",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_storage.plan_nfs, d),
        plan_fn=native_storage.plan_nfs,
        apply_fn=native_storage.apply_nfs,
        metadata_fn=lambda d: {
            "sharedFolderRef": d.shared_folder_ref,
            "clientCidr": d.client_cidr,
            "readOnly": d.read_only,
        },
    )
    _slice(
        path="/sharing/nfs/remove",
        desired_model=omv_models.NfsRemoveDesiredState,
        apply_model=omv_models.NfsRemoveApplyRequest,
        action="omv.nfs.remove",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_storage.plan_nfs_remove, d),
        plan_fn=native_storage.plan_nfs_remove,
        apply_fn=native_storage.apply_nfs_remove,
        metadata_fn=lambda d: {"sharedFolderRef": d.shared_folder_ref, "clientCidr": d.client_cidr},
    )
    _slice(
        path="/quota",
        desired_model=omv_models.QuotaDesiredState,
        apply_model=omv_models.QuotaApplyRequest,
        action="omv.quota.apply",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_storage.plan_quota, d),
        plan_fn=native_storage.plan_quota,
        apply_fn=native_storage.apply_quota,
    )

    # --- Pools, RAID, volumes & maintenance ------------------------------
    _slice(
        path="/pools/zfs-mirror",
        desired_model=omv_models.ZfsMirrorDesiredState,
        apply_model=omv_models.ZfsMirrorApplyRequest,
        action="omv.zfs-mirror.create",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_storage.plan_zfs_mirror, d),
        plan_fn=native_storage.plan_zfs_mirror,
        apply_fn=native_storage.apply_zfs_mirror,
        unavailable_detail="原生 ZFS 存储池暂不可用",
        metadata_fn=lambda d: {"name": d.name, "devices": d.devices},
    )
    _slice(
        path="/arrays/mdraid1",
        desired_model=omv_models.MdRaid1DesiredState,
        apply_model=omv_models.MdRaid1ApplyRequest,
        action="omv.mdraid1.create",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_storage.plan_mdraid1, d),
        plan_fn=native_storage.plan_mdraid1,
        apply_fn=native_storage.apply_mdraid1,
        unavailable_detail="原生 md RAID1 暂不可用",
        metadata_fn=lambda d: {"name": d.name, "devices": d.devices},
    )
    _slice(
        path="/arrays/mdraid1/replace",
        desired_model=omv_models.MdRaid1ReplaceDesiredState,
        apply_model=omv_models.MdRaid1ReplaceApplyRequest,
        action="omv.mdraid1.replace",
        plan_call=lambda d: run_in_threadpool(
            _plan_native_write, native_storage.plan_mdraid1_replace, d
        ),
        plan_fn=native_storage.plan_mdraid1_replace,
        apply_fn=native_storage.apply_mdraid1_replace,
        unavailable_detail="原生 md RAID1 换盘暂不可用",
        metadata_fn=lambda d: {
            "name": d.name,
            "arrayUuid": d.array_uuid,
            "replacementDevice": d.replacement_device,
            "dataPreserved": True,
        },
    )
    _slice(
        path="/arrays/mdraid1/check",
        desired_model=omv_models.MdRaidCheckDesiredState,
        apply_model=omv_models.MdRaidCheckApplyRequest,
        action="omv.mdraid.check.start",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_storage.plan_mdraid_check, d),
        plan_fn=native_storage.plan_mdraid_check,
        apply_fn=native_storage.apply_mdraid_check,
        unavailable_detail="原生 md RAID1 校验暂不可用",
        metadata_fn=lambda d: {
            "name": d.name,
            "arrayUuid": d.array_uuid,
            "operation": "start",
            "repair": False,
        },
    )
    _slice(
        path="/arrays/mdraid1/check/schedule",
        desired_model=omv_models.MdRaidCheckSchedulePolicyDesiredState,
        apply_model=omv_models.MdRaidCheckSchedulePolicyApplyRequest,
        action="storage.mdraid.check.schedule",
        plan_call=lambda d: run_in_threadpool(
            _plan_native_write, mdraid_check_schedule_policy.plan_policy, d
        ),
        plan_fn=mdraid_check_schedule_policy.plan_policy,
        apply_fn=mdraid_check_schedule_policy.apply_policy,
        unavailable_detail="md RAID1 定时校验策略暂不可用",
        metadata_fn=lambda d: {
            "enabled": d.enabled,
            "operation": "check",
            "explicitRepair": False,
            "scope": "echoManagedHealthyRaid1Only",
            "schedule": "monthlyFirstSundayLocal",
        },
    )
    _slice(
        path="/volumes/ext4",
        desired_model=omv_models.Ext4VolumeDesiredState,
        apply_model=omv_models.Ext4VolumeApplyRequest,
        action="omv.ext4-volume.create",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_storage.plan_ext4_volume, d),
        plan_fn=native_storage.plan_ext4_volume,
        apply_fn=native_storage.apply_ext4_volume,
        unavailable_detail="原生 EXT4 卷暂不可用",
        metadata_fn=lambda d: {"arrayUuid": d.array_uuid, "name": d.name},
    )
    _slice(
        path="/volumes/ext4/check",
        desired_model=omv_models.Ext4CheckDesiredState,
        apply_model=omv_models.Ext4CheckApplyRequest,
        action="omv.ext4.offline-check",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_storage.plan_ext4_check, d),
        plan_fn=native_storage.plan_ext4_check,
        apply_fn=native_storage.apply_ext4_check,
        unavailable_detail="原生 EXT4 离线检查暂不可用",
        metadata_fn=lambda d: {
            "filesystemUuid": d.filesystem_uuid,
            "operation": "offlineReadOnlyCheck",
            "automaticUnmount": False,
            "repair": False,
        },
    )
    _slice(
        path="/volumes/btrfs-raid1",
        desired_model=omv_models.BtrfsRaid1DesiredState,
        apply_model=omv_models.BtrfsRaid1ApplyRequest,
        action="omv.btrfs-raid1.create",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_storage.plan_btrfs_raid1, d),
        plan_fn=native_storage.plan_btrfs_raid1,
        apply_fn=native_storage.apply_btrfs_raid1,
        unavailable_detail="原生 Btrfs RAID1 卷暂不可用",
        metadata_fn=lambda d: {
            "name": d.name,
            "devices": d.devices,
            "dataProfile": "raid1",
            "metadataProfile": "raid1",
        },
    )
    _slice(
        path="/volumes/btrfs-raid1/scrub",
        desired_model=omv_models.BtrfsScrubDesiredState,
        apply_model=omv_models.BtrfsScrubApplyRequest,
        action="omv.btrfs.scrub.start",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_storage.plan_btrfs_scrub, d),
        plan_fn=native_storage.plan_btrfs_scrub,
        apply_fn=native_storage.apply_btrfs_scrub,
        unavailable_detail="原生 Btrfs scrub 暂不可用",
        metadata_fn=lambda d: {
            "filesystemUuid": d.filesystem_uuid,
            "operation": "start",
            "repairFromRedundantCopy": True,
            "force": False,
        },
    )
    _slice(
        path="/volumes/btrfs-raid1/scrub/schedule",
        desired_model=omv_models.BtrfsScrubSchedulePolicyDesiredState,
        apply_model=omv_models.BtrfsScrubSchedulePolicyApplyRequest,
        action="storage.btrfs.scrub.schedule",
        plan_call=lambda d: run_in_threadpool(
            _plan_native_write, btrfs_scrub_schedule_policy.plan_policy, d
        ),
        plan_fn=btrfs_scrub_schedule_policy.plan_policy,
        apply_fn=btrfs_scrub_schedule_policy.apply_policy,
        unavailable_detail="Btrfs scrub 定时策略暂不可用",
        metadata_fn=lambda d: {
            "enabled": d.enabled,
            "operation": "scrub",
            "replicaRepair": True,
            "scope": "echoManagedHealthyBtrfsRaid1Only",
            "schedule": "monthlyFirstSundayLocal",
        },
    )
    _slice(
        path="/volumes/btrfs-raid1/replace",
        desired_model=omv_models.BtrfsReplaceDesiredState,
        apply_model=omv_models.BtrfsReplaceApplyRequest,
        action="omv.btrfs-raid1.replace",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_storage.plan_btrfs_replace, d),
        plan_fn=native_storage.plan_btrfs_replace,
        apply_fn=native_storage.apply_btrfs_replace,
        unavailable_detail="原生 Btrfs RAID1 换盘暂不可用",
        metadata_fn=lambda d: {
            "filesystemUuid": d.filesystem_uuid,
            "missingDevid": d.missing_devid,
            "replacementDevice": d.replacement_device,
            "dataPreserved": True,
            "force": False,
        },
    )
    _slice(
        path="/pools/zfs-mirror/replace",
        desired_model=omv_models.ZfsMirrorReplaceDesiredState,
        apply_model=omv_models.ZfsMirrorReplaceApplyRequest,
        action="omv.zfs-mirror.replace",
        plan_call=lambda d: run_in_threadpool(
            _plan_native_write, native_storage.plan_zfs_mirror_replace, d
        ),
        plan_fn=native_storage.plan_zfs_mirror_replace,
        apply_fn=native_storage.apply_zfs_mirror_replace,
        unavailable_detail="原生 ZFS 镜像换盘暂不可用",
        metadata_fn=lambda d: {
            "name": d.name,
            "poolGuid": d.pool_guid,
            "oldVdevGuid": d.old_vdev_guid,
            "replacementDevice": d.replacement_device,
            "dataPreserved": True,
        },
    )
    _slice(
        path="/pools/zfs/export",
        desired_model=omv_models.ZfsPoolExportDesiredState,
        apply_model=omv_models.ZfsPoolExportApplyRequest,
        action="omv.zfs-pool.export",
        plan_call=lambda d: run_in_threadpool(
            _plan_native_write, native_storage.plan_zfs_pool_export, d
        ),
        plan_fn=native_storage.plan_zfs_pool_export,
        apply_fn=native_storage.apply_zfs_pool_export,
        unavailable_detail="原生 ZFS 存储池暂不可用",
        metadata_fn=lambda d: {"name": d.name, "poolGuid": d.pool_guid, "dataPreserved": True},
    )
    _slice(
        path="/pools/zfs/import",
        desired_model=omv_models.ZfsPoolImportDesiredState,
        apply_model=omv_models.ZfsPoolImportApplyRequest,
        action="omv.zfs-pool.import",
        plan_call=lambda d: run_in_threadpool(
            _plan_native_write, native_storage.plan_zfs_pool_import, d
        ),
        plan_fn=native_storage.plan_zfs_pool_import,
        apply_fn=native_storage.apply_zfs_pool_import,
        unavailable_detail="原生 ZFS 存储池暂不可用",
        metadata_fn=lambda d: {
            "name": d.name,
            "poolGuid": d.pool_guid,
            "mountPolicy": d.mount_policy,
        },
    )
    _slice(
        path="/pools/zfs/scrub",
        desired_model=omv_models.ZfsScrubDesiredState,
        apply_model=omv_models.ZfsScrubApplyRequest,
        action="omv.zfs.scrub.start",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, native_storage.plan_zfs_scrub, d),
        plan_fn=native_storage.plan_zfs_scrub,
        apply_fn=native_storage.apply_zfs_scrub,
        unavailable_detail="原生 ZFS 校验暂不可用",
        metadata_fn=lambda d: {"name": d.name, "poolGuid": d.pool_guid, "operation": "start"},
    )

    # --- Power, disks & SMART --------------------------------------------
    _slice(
        path="/power/ups/config",
        desired_model=omv_models.NutLocalUpsDesiredState,
        apply_model=omv_models.NutLocalUpsApplyRequest,
        action="power.ups.local-usb.configure",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, nut_device_config.plan_config, d),
        plan_fn=nut_device_config.plan_config,
        apply_fn=nut_device_config.apply_config,
        unavailable_detail="本机 UPS 配置暂不可用",
        metadata_fn=lambda d: {
            "enabled": d.enabled,
            "driver": d.driver,
            "port": "auto",
            "server": "loopbackOnly",
            "shutdownOwner": "echo-ups-shutdown-guard",
        },
    )
    _slice(
        path="/power/ups/shutdown-policy",
        desired_model=omv_models.UpsShutdownPolicyDesiredState,
        apply_model=omv_models.UpsShutdownPolicyApplyRequest,
        action="power.ups-shutdown-policy.set",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, plan_policy, d),
        plan_fn=plan_policy,
        apply_fn=apply_policy,
        unavailable_detail="UPS 自动关机策略暂不可用",
        metadata_fn=lambda d: {
            "enabled": d.enabled,
            "requiredConsecutiveSamples": d.required_consecutive_samples,
            "trigger": "FSD or persistent OB+LB",
        },
    )
    _slice(
        path="/disks/idle",
        desired_model=omv_models.DiskIdlePolicyDesiredState,
        apply_model=omv_models.DiskIdlePolicyApplyRequest,
        action="storage.disk.idle.configure",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, disk_idle_policy.plan_policy, d),
        plan_fn=disk_idle_policy.plan_policy,
        apply_fn=disk_idle_policy.apply_policy,
        unavailable_detail="磁盘休眠策略暂不可用",
        metadata_fn=lambda d: {
            "idleMinutes": d.idle_minutes,
            "scope": "stableInternalRotationalAtaSataNonSystemWholeDisksOnly",
            "hardwareVerification": "commandAcceptanceOnly",
        },
    )
    _slice(
        path="/smart/self-test/schedule",
        desired_model=omv_models.SmartSchedulePolicyDesiredState,
        apply_model=omv_models.SmartSchedulePolicyApplyRequest,
        action="storage.smart.self-test.schedule",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, smart_schedule_policy.plan_policy, d),
        plan_fn=smart_schedule_policy.plan_policy,
        apply_fn=smart_schedule_policy.apply_policy,
        unavailable_detail="SMART 定时自检策略暂不可用",
        metadata_fn=lambda d: {"enabled": d.enabled, "test": "short", "schedule": "weeklySundayLocal"},
    )
    _slice(
        path="/smart/self-test",
        desired_model=omv_models.SmartSelfTestDesiredState,
        apply_model=omv_models.SmartSelfTestApplyRequest,
        action="storage.smart.self-test.start",
        plan_call=lambda d: run_in_threadpool(_plan_native_write, plan_smart_self_test, d),
        plan_fn=plan_smart_self_test,
        apply_fn=apply_smart_self_test,
        unavailable_detail="SMART 自检暂不可用",
        metadata_fn=lambda d: {
            "devicefile": d.devicefile,
            "test": d.test,
            "captive": False,
            "abort": False,
        },
    )

    return router


__all__ = [
    "_apply_native_write",
    "_plan_native_write",
    "_read_native_storage",
    "create_native_storage_router",
    "create_omv_alias_router",
    "register_native_storage_routes",
    "ups_status",
]
