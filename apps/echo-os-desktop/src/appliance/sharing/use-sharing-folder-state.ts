import { useState } from "react";
import { requestHighRiskApproval } from "@/appliance/approval";
import {
  applyOmvSharedFolder,
  applyOmvSharedFolderDelete,
  applyOmvSharedFolderDetach,
  applyOmvSharedFolderRename,
  applyOmvSharePrivilege,
  fetchOmvSharePrivileges,
  planOmvSharedFolder,
  planOmvSharedFolderDelete,
  planOmvSharedFolderDetach,
  planOmvSharedFolderRename,
  planOmvSharePrivilege,
  type OmvSharedFolder,
  type OmvSharedFolderDeleteDesiredState,
  type OmvSharedFolderDeletePlan,
  type OmvSharedFolderDesiredState,
  type OmvSharedFolderDetachDesiredState,
  type OmvSharedFolderDetachPlan,
  type OmvSharedFolderRenameDesiredState,
  type OmvSharedFolderRenamePlan,
  type OmvSharedFolderPlan,
  type OmvSharePrivilege,
  type OmvSharePrivilegeDesiredState,
  type OmvSharePrivilegePlan,
  type OmvSharingOverview,
  type OmvStatus,
} from "@/appliance/omv";
import {
  PORTABLE_SHARE_NAME,
} from "@/appliance/sharing/sharing-helpers";

export function useSharingFolderState({
  status,
  setError,
  setReloadKey,
}: {
  status: OmvStatus | null;
  setError: (msg: string | null) => void;
  setReloadKey: (updater: (value: number) => number) => void;
}) {
  const [privileges, setPrivileges] = useState<
    Record<string, OmvSharePrivilege[]>
  >({});
  const [privilegeLoading, setPrivilegeLoading] = useState<string | null>(null);
  const [editingPrivilegeFolder, setEditingPrivilegeFolder] =
    useState<OmvSharedFolder | null>(null);
  const [privilegeDesired, setPrivilegeDesired] =
    useState<OmvSharePrivilegeDesiredState | null>(null);
  const [privilegePlan, setPrivilegePlan] =
    useState<OmvSharePrivilegePlan | null>(null);
  const [privilegePlanning, setPrivilegePlanning] = useState(false);
  const [privilegeApprovalOpen, setPrivilegeApprovalOpen] = useState(false);
  const [folderCreateOpen, setFolderCreateOpen] = useState(false);
  const [folderMountRef, setFolderMountRef] = useState("");
  const [folderName, setFolderName] = useState("");
  const [folderComment, setFolderComment] = useState("");
  const [folderDesired, setFolderDesired] =
    useState<OmvSharedFolderDesiredState | null>(null);
  const [folderPlan, setFolderPlan] = useState<OmvSharedFolderPlan | null>(
    null,
  );
  const [folderPlanning, setFolderPlanning] = useState(false);
  const [folderApprovalOpen, setFolderApprovalOpen] = useState(false);
  const [folderDetachDesired, setFolderDetachDesired] =
    useState<OmvSharedFolderDetachDesiredState | null>(null);
  const [folderDetachPlan, setFolderDetachPlan] =
    useState<OmvSharedFolderDetachPlan | null>(null);
  const [folderDetachPlanning, setFolderDetachPlanning] = useState(false);
  const [folderDetachApprovalOpen, setFolderDetachApprovalOpen] =
    useState(false);
  const [folderRenameTarget, setFolderRenameTarget] =
    useState<OmvSharedFolder | null>(null);
  const [folderRenameName, setFolderRenameName] = useState("");
  const [folderRenameDesired, setFolderRenameDesired] =
    useState<OmvSharedFolderRenameDesiredState | null>(null);
  const [folderRenamePlan, setFolderRenamePlan] =
    useState<OmvSharedFolderRenamePlan | null>(null);
  const [folderRenamePlanning, setFolderRenamePlanning] = useState(false);
  const [folderRenameApprovalOpen, setFolderRenameApprovalOpen] =
    useState(false);
  const [folderDeleteDesired, setFolderDeleteDesired] =
    useState<OmvSharedFolderDeleteDesiredState | null>(null);
  const [folderDeletePlan, setFolderDeletePlan] =
    useState<OmvSharedFolderDeletePlan | null>(null);
  const [folderDeletePlanning, setFolderDeletePlanning] = useState(false);
  const [folderDeleteApprovalOpen, setFolderDeleteApprovalOpen] =
    useState(false);

  const readPrivileges = async (
    uuid: string,
  ): Promise<OmvSharePrivilege[] | null> => {
    setPrivilegeLoading(uuid);
    setError(null);
    try {
      const entries = await fetchOmvSharePrivileges(uuid);
      setPrivileges((current) => ({ ...current, [uuid]: entries }));
      return entries;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "无法读取共享权限");
      return null;
    } finally {
      setPrivilegeLoading(null);
    }
  };

  const beginPrivilegeControl = async (folder: OmvSharedFolder) => {
    const folderControlsAllowed =
      status?.source !== "native" || !folder.relativePath.startsWith("/");
    if (!folderControlsAllowed) return;
    const entries =
      privileges[folder.uuid] ?? (await readPrivileges(folder.uuid));
    const first = entries?.[0];
    if (
      !first ||
      !status?.capabilities?.includes("shared-folder.privilege.simple.v1")
    ) {
      return;
    }
    setEditingPrivilegeFolder(folder);
    setPrivilegePlan(null);
    setPrivilegeDesired({
      schema: "echo.omv.share-privilege-desired.v1",
      sharedFolderRef: folder.uuid,
      principalType: first.type,
      principalName: first.name,
      permission: first.permission,
    });
  };

  const selectPrivilegePrincipal = (identity: string) => {
    if (!editingPrivilegeFolder) return;
    const entry = privileges[editingPrivilegeFolder.uuid]?.find(
      (candidate) => `${candidate.type}:${candidate.id}` === identity,
    );
    if (!entry) return;
    setPrivilegeDesired({
      schema: "echo.omv.share-privilege-desired.v1",
      sharedFolderRef: editingPrivilegeFolder.uuid,
      principalType: entry.type,
      principalName: entry.name,
      permission: entry.permission,
    });
    setPrivilegePlan(null);
  };

  const previewPrivilegeChange = async () => {
    if (!privilegeDesired) return;
    setPrivilegePlanning(true);
    setError(null);
    try {
      setPrivilegePlan(await planOmvSharePrivilege(privilegeDesired));
    } catch (reason) {
      setPrivilegePlan(null);
      setError(
        reason instanceof Error ? reason.message : "无法生成共享权限变更预览",
      );
    } finally {
      setPrivilegePlanning(false);
    }
  };

  const confirmPrivilegeChange = async (password: string) => {
    if (!privilegeDesired || !privilegePlan) return;
    const approval = await requestHighRiskApproval(
      "omv.share-privilege.apply",
      privilegePlan.planId,
      password,
    );
    await applyOmvSharePrivilege(
      privilegeDesired,
      privilegePlan.planId,
      approval.approvalToken,
    );
    const folderUuid = privilegeDesired.sharedFolderRef;
    setPrivilegeApprovalOpen(false);
    setEditingPrivilegeFolder(null);
    setPrivilegeDesired(null);
    setPrivilegePlan(null);
    await readPrivileges(folderUuid);
  };

  const clearFolderPreview = () => {
    setFolderDesired(null);
    setFolderPlan(null);
  };

  const previewSharedFolder = async () => {
    const name = folderName.trim();
    if (
      !folderMountRef ||
      !PORTABLE_SHARE_NAME.test(name) ||
      name.includes("..")
    ) {
      setError(
        "文件夹名称只能用 1–64 位英文、数字、点、短横线或下划线，不能以点开头/结尾或包含连续两点",
      );
      setFolderPlan(null);
      return;
    }
    const nextDesired: OmvSharedFolderDesiredState = {
      schema: "echo.omv.shared-folder-desired.v1",
      mountPointRef: folderMountRef,
      name,
      comment: folderComment,
    };
    setFolderPlanning(true);
    setFolderDesired(nextDesired);
    setError(null);
    try {
      setFolderPlan(await planOmvSharedFolder(nextDesired));
    } catch (reason) {
      setFolderPlan(null);
      setError(
        reason instanceof Error ? reason.message : "无法生成共享文件夹预览",
      );
    } finally {
      setFolderPlanning(false);
    }
  };

  const confirmSharedFolder = async (password: string) => {
    if (!folderDesired || !folderPlan) return;
    const action =
      folderPlan.operation === "update"
        ? "omv.shared-folder.update"
        : "omv.shared-folder.create";
    const approval = await requestHighRiskApproval(
      action,
      folderPlan.planId,
      password,
    );
    await applyOmvSharedFolder(
      folderDesired,
      folderPlan.planId,
      approval.approvalToken,
    );
    setFolderApprovalOpen(false);
    setFolderCreateOpen(false);
    setFolderName("");
    setFolderComment("");
    clearFolderPreview();
    setReloadKey((value) => value + 1);
  };

  const beginSharedFolderRename = (folder: OmvSharedFolder) => {
    if (
      status?.source !== "native" ||
      !status.capabilities?.includes("shared-folder.rename.safe.v1") ||
      folder.relativePath.startsWith("/")
    ) {
      return;
    }
    setFolderRenameTarget(folder);
    setFolderRenameName(folder.name);
    setFolderRenameDesired(null);
    setFolderRenamePlan(null);
    setFolderDetachDesired(null);
    setFolderDetachPlan(null);
    setFolderDeleteDesired(null);
    setFolderDeletePlan(null);
  };

  const previewSharedFolderRename = async () => {
    if (!folderRenameTarget) return;
    const name = folderRenameName.trim();
    if (!PORTABLE_SHARE_NAME.test(name) || name.includes("..")) {
      setError(
        "文件夹名称只能用 1–64 位英文、数字、点、短横线或下划线，不能以点开头/结尾或包含连续两点",
      );
      setFolderRenamePlan(null);
      return;
    }
    const nextDesired: OmvSharedFolderRenameDesiredState = {
      schema: "echo.omv.shared-folder-rename-desired.v1",
      sharedFolderRef: folderRenameTarget.uuid,
      name,
    };
    setFolderRenamePlanning(true);
    setFolderRenameDesired(nextDesired);
    setFolderRenamePlan(null);
    setError(null);
    try {
      setFolderRenamePlan(await planOmvSharedFolderRename(nextDesired));
    } catch (reason) {
      setFolderRenamePlan(null);
      setError(
        reason instanceof Error
          ? reason.message
          : "无法生成共享文件夹重命名预览",
      );
    } finally {
      setFolderRenamePlanning(false);
    }
  };

  const confirmSharedFolderRename = async (password: string) => {
    if (!folderRenameDesired || !folderRenamePlan) return;
    const approval = await requestHighRiskApproval(
      "omv.shared-folder.update",
      folderRenamePlan.planId,
      password,
    );
    await applyOmvSharedFolderRename(
      folderRenameDesired,
      folderRenamePlan.planId,
      approval.approvalToken,
    );
    setFolderRenameApprovalOpen(false);
    setFolderRenameTarget(null);
    setFolderRenameName("");
    setFolderRenameDesired(null);
    setFolderRenamePlan(null);
    setReloadKey((value) => value + 1);
  };

  const previewSharedFolderDetach = async (folder: OmvSharedFolder) => {
    if (
      status?.source !== "native" ||
      !status.capabilities?.includes("shared-folder.detach.safe.v1") ||
      folder.relativePath.startsWith("/")
    ) {
      return;
    }
    const nextDesired: OmvSharedFolderDetachDesiredState = {
      schema: "echo.omv.shared-folder-detach-desired.v1",
      sharedFolderRef: folder.uuid,
      preserveData: true,
    };
    setFolderDetachPlanning(true);
    setFolderDetachDesired(nextDesired);
    setFolderDetachPlan(null);
    setFolderDeleteDesired(null);
    setFolderDeletePlan(null);
    setError(null);
    try {
      setFolderDetachPlan(await planOmvSharedFolderDetach(nextDesired));
    } catch (reason) {
      setFolderDetachPlan(null);
      setError(
        reason instanceof Error
          ? reason.message
          : "无法生成共享文件夹解除登记预览",
      );
    } finally {
      setFolderDetachPlanning(false);
    }
  };

  const confirmSharedFolderDetach = async (password: string) => {
    if (!folderDetachDesired || !folderDetachPlan) return;
    const approval = await requestHighRiskApproval(
      "omv.shared-folder.detach",
      folderDetachPlan.planId,
      password,
    );
    await applyOmvSharedFolderDetach(
      folderDetachDesired,
      folderDetachPlan.planId,
      approval.approvalToken,
    );
    setFolderDetachApprovalOpen(false);
    setFolderDetachDesired(null);
    setFolderDetachPlan(null);
    setReloadKey((value) => value + 1);
  };

  const previewSharedFolderDelete = async (folder: OmvSharedFolder) => {
    if (
      status?.source !== "native" ||
      !status.capabilities?.includes("shared-folder.delete.empty.v1") ||
      folder.relativePath.startsWith("/")
    ) {
      return;
    }
    const nextDesired: OmvSharedFolderDeleteDesiredState = {
      schema: "echo.omv.shared-folder-delete-desired.v1",
      sharedFolderRef: folder.uuid,
      emptyOnly: true,
    };
    setFolderDeletePlanning(true);
    setFolderDeleteDesired(nextDesired);
    setFolderDeletePlan(null);
    setFolderDetachDesired(null);
    setFolderDetachPlan(null);
    setError(null);
    try {
      setFolderDeletePlan(await planOmvSharedFolderDelete(nextDesired));
    } catch (reason) {
      setFolderDeletePlan(null);
      setError(
        reason instanceof Error ? reason.message : "无法生成空目录删除预览",
      );
    } finally {
      setFolderDeletePlanning(false);
    }
  };

  const confirmSharedFolderDelete = async (password: string) => {
    if (!folderDeleteDesired || !folderDeletePlan) return;
    const approval = await requestHighRiskApproval(
      "omv.shared-folder.delete",
      folderDeletePlan.planId,
      password,
    );
    await applyOmvSharedFolderDelete(
      folderDeleteDesired,
      folderDeletePlan.planId,
      approval.approvalToken,
    );
    setFolderDeleteApprovalOpen(false);
    setFolderDeleteDesired(null);
    setFolderDeletePlan(null);
    setReloadKey((value) => value + 1);
  };

  const resetFolderAndPrivilegeState = () => {
    setPrivileges({});
    setEditingPrivilegeFolder(null);
    setPrivilegeDesired(null);
    setPrivilegePlan(null);
    setFolderPlan(null);
    setFolderDesired(null);
    setFolderDeletePlan(null);
    setFolderDeleteDesired(null);
    setFolderDeleteApprovalOpen(false);
    setFolderRenameTarget(null);
    setFolderRenameName("");
    setFolderRenameDesired(null);
    setFolderRenamePlan(null);
    setFolderRenameApprovalOpen(false);
  };

  const syncFolderMountRef = (nextOverview: OmvSharingOverview) => {
    setFolderMountRef(
      (current) =>
        nextOverview.sharedFolderTargets.find(
          (entry) => entry.mountPointRef === current,
        )?.mountPointRef ??
        nextOverview.sharedFolderTargets[0]?.mountPointRef ??
        "",
    );
  };

  return {
    privileges, privilegeLoading, editingPrivilegeFolder, setEditingPrivilegeFolder, privilegeDesired, setPrivilegeDesired, privilegePlan, setPrivilegePlan, privilegePlanning, privilegeApprovalOpen, setPrivilegeApprovalOpen, folderCreateOpen, setFolderCreateOpen, folderMountRef, setFolderMountRef, folderName, setFolderName, folderComment, setFolderComment, folderPlan, folderPlanning, folderApprovalOpen, setFolderApprovalOpen, folderDetachDesired, folderDetachPlan, folderDetachPlanning, folderDetachApprovalOpen, setFolderDetachApprovalOpen, folderRenameTarget, setFolderRenameTarget, folderRenameName, setFolderRenameName, folderRenameDesired, setFolderRenameDesired, folderRenamePlan, setFolderRenamePlan, folderRenamePlanning, folderRenameApprovalOpen, setFolderRenameApprovalOpen, folderDeleteDesired, folderDeletePlan, folderDeletePlanning, folderDeleteApprovalOpen, setFolderDeleteApprovalOpen, beginPrivilegeControl, selectPrivilegePrincipal, previewPrivilegeChange, confirmPrivilegeChange, clearFolderPreview, previewSharedFolder, confirmSharedFolder, beginSharedFolderRename, previewSharedFolderRename, confirmSharedFolderRename, previewSharedFolderDetach, confirmSharedFolderDetach, previewSharedFolderDelete, confirmSharedFolderDelete, resetFolderAndPrivilegeState, syncFolderMountRef,
  };
}

export type SharingFolderState = ReturnType<typeof useSharingFolderState>;
