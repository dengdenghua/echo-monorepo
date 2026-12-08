import { approvalHeader } from "@/appliance/approval";
import { postJson, readJson } from "./omv-http";
import type {
  OmvDlnaDesiredState,
  OmvDlnaPlan,
  OmvDlnaStatus,
  OmvGroupDesiredState,
  OmvGroupPlan,
  OmvNfsDesiredState,
  OmvNfsPlan,
  OmvNfsRemoveDesiredState,
  OmvNfsRemovePlan,
  OmvQuotaDesiredState,
  OmvQuotaPlan,
  OmvSharePrivilege,
  OmvSharePrivilegeDesiredState,
  OmvSharePrivilegePlan,
  OmvSharedFolderDeleteDesiredState,
  OmvSharedFolderDeletePlan,
  OmvSharedFolderDesiredState,
  OmvSharedFolderDetachDesiredState,
  OmvSharedFolderDetachPlan,
  OmvSharedFolderPlan,
  OmvSharedFolderRenameDesiredState,
  OmvSharedFolderRenamePlan,
  OmvSharingOverview,
  OmvSmbDesiredState,
  OmvSmbPlan,
  OmvTimeMachineDesiredState,
  OmvTimeMachinePlan,
  OmvTimeMachineStatus,
  OmvUserDesiredState,
  OmvUserPasswordDesiredState,
  OmvUserPasswordPlan,
  OmvUserPlan,
  OmvWebDavDesiredState,
  OmvWebDavPlan,
  OmvWebDavStatus,
} from "./omv-sharing-types";

export function fetchOmvSharingOverview(): Promise<OmvSharingOverview> {
  return readJson<OmvSharingOverview>(
    "/api/appliance/omv/sharing",
    "无法读取共享、用户和权限概览",
  );
}

export function planOmvGroup(
  desired: OmvGroupDesiredState,
): Promise<OmvGroupPlan> {
  return postJson(
    "/api/appliance/omv/accounts/groups/plan",
    desired,
    "无法生成用户组创建预览",
  );
}

export function applyOmvGroup(
  desired: OmvGroupDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvGroupPlan> {
  return postJson(
    "/api/appliance/omv/accounts/groups/apply",
    { desired, planId },
    "无法创建用户组",
    approvalHeader(approvalToken),
  );
}

export function planOmvUser(
  desired: OmvUserDesiredState,
): Promise<OmvUserPlan> {
  return postJson(
    "/api/appliance/omv/accounts/users/plan",
    desired,
    "无法生成家庭成员创建预览",
  );
}

export function applyOmvUser(
  desired: OmvUserDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvUserPlan> {
  return postJson(
    "/api/appliance/omv/accounts/users/apply",
    { desired, planId },
    "无法创建家庭成员",
    approvalHeader(approvalToken),
  );
}

export function planOmvUserPassword(
  desired: OmvUserPasswordDesiredState,
): Promise<OmvUserPasswordPlan> {
  return postJson(
    "/api/appliance/omv/accounts/users/password/plan",
    desired,
    "无法生成成员密码重置预览",
  );
}

export function applyOmvUserPassword(
  desired: OmvUserPasswordDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvUserPasswordPlan> {
  return postJson(
    "/api/appliance/omv/accounts/users/password/apply",
    { desired, planId },
    "无法重置成员密码",
    approvalHeader(approvalToken),
  );
}

export function planOmvSharedFolder(
  desired: OmvSharedFolderDesiredState,
): Promise<OmvSharedFolderPlan> {
  return postJson(
    "/api/appliance/omv/sharing/folders/plan",
    desired,
    "无法生成共享文件夹预览",
  );
}

export function applyOmvSharedFolder(
  desired: OmvSharedFolderDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvSharedFolderPlan> {
  return postJson(
    "/api/appliance/omv/sharing/folders/apply",
    { desired, planId },
    "无法应用共享文件夹变更",
    approvalHeader(approvalToken),
  );
}

export function planOmvSharedFolderRename(
  desired: OmvSharedFolderRenameDesiredState,
): Promise<OmvSharedFolderRenamePlan> {
  return postJson(
    "/api/appliance/omv/sharing/folders/rename/plan",
    desired,
    "无法生成共享文件夹重命名预览",
  );
}

export function applyOmvSharedFolderRename(
  desired: OmvSharedFolderRenameDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvSharedFolderRenamePlan> {
  return postJson(
    "/api/appliance/omv/sharing/folders/rename/apply",
    { desired, planId },
    "无法重命名共享文件夹",
    approvalHeader(approvalToken),
  );
}

export function planOmvSharedFolderDetach(
  desired: OmvSharedFolderDetachDesiredState,
): Promise<OmvSharedFolderDetachPlan> {
  return postJson(
    "/api/appliance/omv/sharing/folders/detach/plan",
    desired,
    "无法生成共享文件夹解除登记预览",
  );
}

export function applyOmvSharedFolderDetach(
  desired: OmvSharedFolderDetachDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvSharedFolderDetachPlan> {
  return postJson(
    "/api/appliance/omv/sharing/folders/detach/apply",
    { desired, planId },
    "无法解除共享文件夹登记",
    approvalHeader(approvalToken),
  );
}

export function planOmvSharedFolderDelete(
  desired: OmvSharedFolderDeleteDesiredState,
): Promise<OmvSharedFolderDeletePlan> {
  return postJson(
    "/api/appliance/omv/sharing/folders/delete/plan",
    desired,
    "无法生成空目录删除预览",
  );
}

export function applyOmvSharedFolderDelete(
  desired: OmvSharedFolderDeleteDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvSharedFolderDeletePlan> {
  return postJson(
    "/api/appliance/omv/sharing/folders/delete/apply",
    { desired, planId },
    "无法删除空共享文件夹",
    approvalHeader(approvalToken),
  );
}

export async function fetchOmvSharePrivileges(
  shareUuid: string,
): Promise<OmvSharePrivilege[]> {
  const result = await readJson<{ privileges: OmvSharePrivilege[] }>(
    `/api/appliance/omv/sharing/${encodeURIComponent(shareUuid)}/privileges`,
    "无法读取共享权限",
  );
  return result.privileges;
}

export function planOmvSharePrivilege(
  desired: OmvSharePrivilegeDesiredState,
): Promise<OmvSharePrivilegePlan> {
  return postJson(
    "/api/appliance/omv/sharing/privileges/plan",
    desired,
    "无法生成共享权限变更预览",
  );
}

export function applyOmvSharePrivilege(
  desired: OmvSharePrivilegeDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvSharePrivilegePlan> {
  return postJson(
    "/api/appliance/omv/sharing/privileges/apply",
    { desired, planId },
    "无法应用共享权限",
    approvalHeader(approvalToken),
  );
}

export function planOmvSmbShare(
  desired: OmvSmbDesiredState,
): Promise<OmvSmbPlan> {
  return postJson(
    "/api/appliance/omv/sharing/smb/plan",
    desired,
    "无法生成 SMB 变更预览",
  );
}

export function applyOmvSmbShare(
  desired: OmvSmbDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvSmbPlan> {
  return postJson(
    "/api/appliance/omv/sharing/smb/apply",
    { desired, planId },
    "无法应用 SMB 配置",
    approvalHeader(approvalToken),
  );
}

export function fetchOmvTimeMachineStatus(): Promise<OmvTimeMachineStatus> {
  return readJson<OmvTimeMachineStatus>(
    "/api/appliance/omv/sharing/time-machine",
    "无法读取 Time Machine 状态",
  );
}

export function planOmvTimeMachine(
  desired: OmvTimeMachineDesiredState,
): Promise<OmvTimeMachinePlan> {
  return postJson(
    "/api/appliance/omv/sharing/time-machine/plan",
    desired,
    "无法生成 Time Machine 变更预览",
  );
}

export function applyOmvTimeMachine(
  desired: OmvTimeMachineDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvTimeMachinePlan> {
  return postJson(
    "/api/appliance/omv/sharing/time-machine/apply",
    { desired, planId },
    "无法应用 Time Machine 配置",
    approvalHeader(approvalToken),
  );
}

export function fetchOmvDlnaStatus(): Promise<OmvDlnaStatus> {
  return readJson<OmvDlnaStatus>(
    "/api/appliance/omv/sharing/dlna",
    "无法读取 DLNA 状态",
  );
}

export function planOmvDlna(
  desired: OmvDlnaDesiredState,
): Promise<OmvDlnaPlan> {
  return postJson(
    "/api/appliance/omv/sharing/dlna/plan",
    desired,
    "无法生成 DLNA 变更预览",
  );
}

export function applyOmvDlna(
  desired: OmvDlnaDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvDlnaPlan> {
  return postJson(
    "/api/appliance/omv/sharing/dlna/apply",
    { desired, planId },
    "无法应用 DLNA 配置",
    approvalHeader(approvalToken),
  );
}

export function fetchOmvWebDavStatus(): Promise<OmvWebDavStatus> {
  return readJson<OmvWebDavStatus>(
    "/api/appliance/omv/sharing/webdav",
    "无法读取 WebDAV 状态",
  );
}

export function planOmvWebDav(
  desired: OmvWebDavDesiredState,
): Promise<OmvWebDavPlan> {
  return postJson(
    "/api/appliance/omv/sharing/webdav/plan",
    desired,
    "无法生成 WebDAV 变更预览",
  );
}

export function applyOmvWebDav(
  desired: OmvWebDavDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvWebDavPlan> {
  return postJson(
    "/api/appliance/omv/sharing/webdav/apply",
    { desired, planId },
    "无法应用 WebDAV 配置",
    approvalHeader(approvalToken),
  );
}

export function planOmvNfsShare(
  desired: OmvNfsDesiredState,
): Promise<OmvNfsPlan> {
  return postJson(
    "/api/appliance/omv/sharing/nfs/plan",
    desired,
    "无法生成 NFS 变更预览",
  );
}

export function applyOmvNfsShare(
  desired: OmvNfsDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvNfsPlan> {
  return postJson(
    "/api/appliance/omv/sharing/nfs/apply",
    { desired, planId },
    "无法应用 NFS 配置",
    approvalHeader(approvalToken),
  );
}

export function planOmvNfsShareRemove(
  desired: OmvNfsRemoveDesiredState,
): Promise<OmvNfsRemovePlan> {
  return postJson(
    "/api/appliance/omv/sharing/nfs/remove/plan",
    desired,
    "无法生成 NFS 规则移除预览",
  );
}

export function applyOmvNfsShareRemove(
  desired: OmvNfsRemoveDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvNfsRemovePlan> {
  return postJson(
    "/api/appliance/omv/sharing/nfs/remove/apply",
    { desired, planId },
    "无法移除 NFS 规则",
    approvalHeader(approvalToken),
  );
}

export function planOmvFilesystemQuota(
  desired: OmvQuotaDesiredState,
): Promise<OmvQuotaPlan> {
  return postJson(
    "/api/appliance/omv/quota/plan",
    desired,
    "无法生成文件系统配额预览",
  );
}

export function applyOmvFilesystemQuota(
  desired: OmvQuotaDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvQuotaPlan> {
  return postJson(
    "/api/appliance/omv/quota/apply",
    { desired, planId },
    "无法应用文件系统配额",
    approvalHeader(approvalToken),
  );
}
