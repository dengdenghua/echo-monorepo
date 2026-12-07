import { useState } from "react";
import { requestHighRiskApproval } from "@/appliance/approval";
import {
  applyOmvDlna,
  applyOmvFilesystemQuota,
  applyOmvNfsShare,
  applyOmvNfsShareRemove,
  applyOmvSmbShare,
  applyOmvTimeMachine,
  applyOmvWebDav,
  planOmvDlna,
  planOmvFilesystemQuota,
  planOmvNfsShare,
  planOmvNfsShareRemove,
  planOmvSmbShare,
  planOmvTimeMachine,
  planOmvWebDav,
  type OmvDlnaDesiredState,
  type OmvDlnaPlan,
  type OmvDlnaStatus,
  type OmvFilesystem,
  type OmvNfsDesiredState,
  type OmvNfsPlan,
  type OmvNfsRemoveDesiredState,
  type OmvNfsRemovePlan,
  type OmvQuotaDesiredState,
  type OmvQuotaPlan,
  type OmvSharedFolder,
  type OmvSharingOverview,
  type OmvStatus,
  type OmvSmbDesiredState,
  type OmvSmbPlan,
  type OmvTimeMachineDesiredState,
  type OmvTimeMachinePlan,
  type OmvTimeMachineStatus,
  type OmvWebDavDesiredState,
  type OmvWebDavPlan,
  type OmvWebDavStatus,
} from "@/appliance/omv";
import {
  GIB_BYTES,
  MAX_SAFE_QUOTA_GIB,
} from "@/appliance/sharing/sharing-helpers";

export function useSharingProtocolState({
  status,
  overview,
  filesystems,
  timeMachine,
  dlna,
  webdav,
  setError,
  setReloadKey,
}: {
  status: OmvStatus | null;
  overview: OmvSharingOverview | null;
  filesystems: OmvFilesystem[];
  timeMachine: OmvTimeMachineStatus | null;
  dlna: OmvDlnaStatus | null;
  webdav: OmvWebDavStatus | null;
  setError: (msg: string | null) => void;
  setReloadKey: (updater: (value: number) => number) => void;
}) {
  const [editingFolder, setEditingFolder] = useState<OmvSharedFolder | null>(
    null,
  );
  const [desired, setDesired] = useState<OmvSmbDesiredState | null>(null);
  const [plan, setPlan] = useState<OmvSmbPlan | null>(null);
  const [planning, setPlanning] = useState(false);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [editingTimeMachineFolder, setEditingTimeMachineFolder] =
    useState<OmvSharedFolder | null>(null);
  const [timeMachineDesired, setTimeMachineDesired] =
    useState<OmvTimeMachineDesiredState | null>(null);
  const [timeMachinePlan, setTimeMachinePlan] =
    useState<OmvTimeMachinePlan | null>(null);
  const [timeMachinePlanning, setTimeMachinePlanning] = useState(false);
  const [timeMachineApprovalOpen, setTimeMachineApprovalOpen] = useState(false);
  const [editingDlnaFolder, setEditingDlnaFolder] =
    useState<OmvSharedFolder | null>(null);
  const [dlnaDesired, setDlnaDesired] = useState<OmvDlnaDesiredState | null>(
    null,
  );
  const [dlnaPlan, setDlnaPlan] = useState<OmvDlnaPlan | null>(null);
  const [dlnaPlanning, setDlnaPlanning] = useState(false);
  const [dlnaApprovalOpen, setDlnaApprovalOpen] = useState(false);
  const [webdavDesired, setWebDavDesired] =
    useState<OmvWebDavDesiredState | null>(null);
  const [webdavPlan, setWebDavPlan] = useState<OmvWebDavPlan | null>(null);
  const [webdavPlanning, setWebDavPlanning] = useState(false);
  const [webdavApprovalOpen, setWebDavApprovalOpen] = useState(false);
  const [editingNfsFolder, setEditingNfsFolder] =
    useState<OmvSharedFolder | null>(null);
  const [nfsDesired, setNfsDesired] = useState<OmvNfsDesiredState | null>(null);
  const [nfsPlan, setNfsPlan] = useState<OmvNfsPlan | null>(null);
  const [nfsPlanning, setNfsPlanning] = useState(false);
  const [nfsApprovalOpen, setNfsApprovalOpen] = useState(false);
  const [nfsRemoveDesired, setNfsRemoveDesired] =
    useState<OmvNfsRemoveDesiredState | null>(null);
  const [nfsRemovePlan, setNfsRemovePlan] = useState<OmvNfsRemovePlan | null>(
    null,
  );
  const [nfsRemovePlanning, setNfsRemovePlanning] = useState(false);
  const [nfsRemoveApprovalOpen, setNfsRemoveApprovalOpen] = useState(false);
  const [quotaFilesystemUuid, setQuotaFilesystemUuid] = useState("");
  const [quotaSubjectType, setQuotaSubjectType] = useState<"user" | "group">(
    "user",
  );
  const [quotaSubjectName, setQuotaSubjectName] = useState("");
  const [quotaLimitGiB, setQuotaLimitGiB] = useState("10");
  const [quotaDesired, setQuotaDesired] = useState<OmvQuotaDesiredState | null>(
    null,
  );
  const [quotaPlan, setQuotaPlan] = useState<OmvQuotaPlan | null>(null);
  const [quotaPlanning, setQuotaPlanning] = useState(false);
  const [quotaApprovalOpen, setQuotaApprovalOpen] = useState(false);

  const beginSmbControl = (folder: OmvSharedFolder) => {
    const existing = overview?.smb.shares.find(
      (share) => share.sharedFolderRef === folder.uuid,
    );
    setEditingFolder(folder);
    setPlan(null);
    setDesired({
      schema: "echo.omv.smb-share-desired.v1",
      sharedFolderRef: folder.uuid,
      enabled: existing?.enabled ?? true,
      readOnly: existing?.readOnly ?? true,
      browseable: existing?.browseable ?? true,
      recycleBin:
        existing?.recycleBin ?? (status?.source === "native" ? false : true),
      comment: existing?.comment ?? folder.comment ?? "",
    });
  };

  const previewSmbChange = async () => {
    if (!desired) return;
    setPlanning(true);
    setError(null);
    try {
      setPlan(await planOmvSmbShare(desired));
    } catch (reason) {
      setPlan(null);
      setError(
        reason instanceof Error ? reason.message : "无法生成 SMB 变更预览",
      );
    } finally {
      setPlanning(false);
    }
  };

  const confirmSmbChange = async (password: string) => {
    if (!desired || !plan) return;
    const approval = await requestHighRiskApproval(
      "omv.smb.apply",
      plan.planId,
      password,
    );
    await applyOmvSmbShare(desired, plan.planId, approval.approvalToken);
    setApprovalOpen(false);
    setEditingFolder(null);
    setDesired(null);
    setPlan(null);
    setReloadKey((value) => value + 1);
  };

  const updateDesired = (change: Partial<OmvSmbDesiredState>) => {
    setDesired((current) => (current ? { ...current, ...change } : current));
    setPlan(null);
  };

  const beginTimeMachineControl = (folder: OmvSharedFolder) => {
    const existing = timeMachine?.shares.find(
      (share) => share.sharedFolderRef === folder.uuid,
    );
    setEditingTimeMachineFolder(folder);
    setTimeMachinePlan(null);
    setTimeMachineDesired({
      schema: "echo.storage.time-machine-desired.v1",
      sharedFolderRef: folder.uuid,
      enabled: true,
      owner: existing?.owner ?? overview?.users[0]?.name ?? "",
      maximumBytes: existing?.maximumBytes ?? 256 * GIB_BYTES,
    });
  };

  const updateTimeMachineDesired = (
    change: Partial<OmvTimeMachineDesiredState>,
  ) => {
    setTimeMachineDesired((current) =>
      current ? { ...current, ...change } : current,
    );
    setTimeMachinePlan(null);
  };

  const previewTimeMachineChange = async () => {
    if (!timeMachineDesired) return;
    setTimeMachinePlanning(true);
    setError(null);
    try {
      setTimeMachinePlan(await planOmvTimeMachine(timeMachineDesired));
    } catch (reason) {
      setTimeMachinePlan(null);
      setError(
        reason instanceof Error
          ? reason.message
          : "无法生成 Time Machine 变更预览",
      );
    } finally {
      setTimeMachinePlanning(false);
    }
  };

  const confirmTimeMachineChange = async (password: string) => {
    if (!timeMachineDesired || !timeMachinePlan) return;
    const approval = await requestHighRiskApproval(
      "storage.time-machine.apply",
      timeMachinePlan.planId,
      password,
    );
    await applyOmvTimeMachine(
      timeMachineDesired,
      timeMachinePlan.planId,
      approval.approvalToken,
    );
    setTimeMachineApprovalOpen(false);
    setEditingTimeMachineFolder(null);
    setTimeMachineDesired(null);
    setTimeMachinePlan(null);
    setReloadKey((value) => value + 1);
  };

  const beginDlnaControl = (folder: OmvSharedFolder) => {
    const existing = dlna?.shares.find(
      (share) => share.sharedFolderRef === folder.uuid,
    );
    setEditingDlnaFolder(folder);
    setDlnaPlan(null);
    setDlnaDesired({
      schema: "echo.storage.dlna-desired.v1",
      sharedFolderRef: folder.uuid,
      enabled: true,
      mediaType: existing?.mediaType ?? "all",
    });
  };

  const updateDlnaDesired = (change: Partial<OmvDlnaDesiredState>) => {
    setDlnaDesired((current) =>
      current ? { ...current, ...change } : current,
    );
    setDlnaPlan(null);
  };

  const previewDlnaChange = async () => {
    if (!dlnaDesired) return;
    setDlnaPlanning(true);
    setError(null);
    try {
      setDlnaPlan(await planOmvDlna(dlnaDesired));
    } catch (reason) {
      setDlnaPlan(null);
      setError(
        reason instanceof Error ? reason.message : "无法生成 DLNA 变更预览",
      );
    } finally {
      setDlnaPlanning(false);
    }
  };

  const confirmDlnaChange = async (password: string) => {
    if (!dlnaDesired || !dlnaPlan) return;
    const approval = await requestHighRiskApproval(
      "storage.dlna.apply",
      dlnaPlan.planId,
      password,
    );
    await applyOmvDlna(dlnaDesired, dlnaPlan.planId, approval.approvalToken);
    setDlnaApprovalOpen(false);
    setEditingDlnaFolder(null);
    setDlnaDesired(null);
    setDlnaPlan(null);
    setReloadKey((value) => value + 1);
  };

  const beginWebDavControl = () => {
    setWebDavPlan(null);
    setWebDavDesired({
      schema: "echo.storage.webdav-desired.v1",
      enabled: webdav?.enabled ?? false,
    });
  };

  const previewWebDavChange = async () => {
    if (!webdavDesired) return;
    setWebDavPlanning(true);
    setError(null);
    try {
      setWebDavPlan(await planOmvWebDav(webdavDesired));
    } catch (reason) {
      setWebDavPlan(null);
      setError(
        reason instanceof Error ? reason.message : "无法生成 WebDAV 变更预览",
      );
    } finally {
      setWebDavPlanning(false);
    }
  };

  const confirmWebDavChange = async (password: string) => {
    if (!webdavDesired || !webdavPlan) return;
    const approval = await requestHighRiskApproval(
      "storage.webdav.apply",
      webdavPlan.planId,
      password,
    );
    await applyOmvWebDav(
      webdavDesired,
      webdavPlan.planId,
      approval.approvalToken,
    );
    setWebDavApprovalOpen(false);
    setWebDavDesired(null);
    setWebDavPlan(null);
    setReloadKey((value) => value + 1);
  };

  const beginNfsControl = (folder: OmvSharedFolder) => {
    const existing = overview?.nfs.shares.find(
      (share) => share.sharedFolderRef === folder.uuid,
    );
    setEditingNfsFolder(folder);
    setNfsPlan(null);
    setNfsDesired({
      schema: "echo.omv.nfs-share-desired.v1",
      sharedFolderRef: folder.uuid,
      clientCidr: existing?.client ?? "192.168.1.0/24",
      readOnly: existing?.options === "ro" || !existing,
      comment: existing?.comment ?? folder.comment ?? "",
    });
  };

  const updateNfsDesired = (change: Partial<OmvNfsDesiredState>) => {
    setNfsDesired((current) => (current ? { ...current, ...change } : current));
    setNfsPlan(null);
  };

  const previewNfsChange = async () => {
    if (!nfsDesired) return;
    setNfsPlanning(true);
    setError(null);
    try {
      setNfsPlan(await planOmvNfsShare(nfsDesired));
    } catch (reason) {
      setNfsPlan(null);
      setError(
        reason instanceof Error ? reason.message : "无法生成 NFS 变更预览",
      );
    } finally {
      setNfsPlanning(false);
    }
  };

  const confirmNfsChange = async (password: string) => {
    if (!nfsDesired || !nfsPlan) return;
    const approval = await requestHighRiskApproval(
      "omv.nfs.apply",
      nfsPlan.planId,
      password,
    );
    await applyOmvNfsShare(nfsDesired, nfsPlan.planId, approval.approvalToken);
    setNfsApprovalOpen(false);
    setEditingNfsFolder(null);
    setNfsDesired(null);
    setNfsPlan(null);
    setReloadKey((value) => value + 1);
  };

  const previewNfsRemove = async () => {
    if (
      !editingNfsFolder ||
      status?.source !== "native" ||
      !status.capabilities?.includes("nfs.share.remove.safe.v1")
    ) {
      return;
    }
    const existing = overview?.nfs.shares.find(
      (share) => share.sharedFolderRef === editingNfsFolder.uuid,
    );
    if (!existing) return;
    const nextDesired: OmvNfsRemoveDesiredState = {
      schema: "echo.omv.nfs-share-remove-desired.v1",
      sharedFolderRef: existing.sharedFolderRef,
      clientCidr: existing.client,
    };
    setNfsRemovePlanning(true);
    setNfsRemoveDesired(nextDesired);
    setNfsRemovePlan(null);
    setError(null);
    try {
      setNfsRemovePlan(await planOmvNfsShareRemove(nextDesired));
    } catch (reason) {
      setNfsRemovePlan(null);
      setError(
        reason instanceof Error ? reason.message : "无法生成 NFS 规则移除预览",
      );
    } finally {
      setNfsRemovePlanning(false);
    }
  };

  const confirmNfsRemove = async (password: string) => {
    if (!nfsRemoveDesired || !nfsRemovePlan) return;
    const approval = await requestHighRiskApproval(
      "omv.nfs.remove",
      nfsRemovePlan.planId,
      password,
    );
    await applyOmvNfsShareRemove(
      nfsRemoveDesired,
      nfsRemovePlan.planId,
      approval.approvalToken,
    );
    setNfsRemoveApprovalOpen(false);
    setNfsRemoveDesired(null);
    setNfsRemovePlan(null);
    setEditingNfsFolder(null);
    setNfsDesired(null);
    setNfsPlan(null);
    setReloadKey((value) => value + 1);
  };

  const clearQuotaPreview = () => {
    setQuotaDesired(null);
    setQuotaPlan(null);
  };

  const previewQuotaChange = async () => {
    const gib = Number(quotaLimitGiB);
    if (
      !Number.isSafeInteger(gib) ||
      gib < 0 ||
      gib > MAX_SAFE_QUOTA_GIB ||
      !quotaFilesystemUuid ||
      !quotaSubjectName
    ) {
      setError(`硬限制必须是 0–${MAX_SAFE_QUOTA_GIB} 之间的整数 GiB`);
      setQuotaPlan(null);
      return;
    }
    const nextDesired: OmvQuotaDesiredState = {
      schema: "echo.omv.filesystem-quota-desired.v1",
      filesystemUuid: quotaFilesystemUuid,
      subjectType: quotaSubjectType,
      subjectName: quotaSubjectName,
      hardLimitBytes: gib * GIB_BYTES,
    };
    setQuotaPlanning(true);
    setError(null);
    setQuotaDesired(nextDesired);
    try {
      setQuotaPlan(await planOmvFilesystemQuota(nextDesired));
    } catch (reason) {
      setQuotaPlan(null);
      setError(
        reason instanceof Error ? reason.message : "无法生成文件系统配额预览",
      );
    } finally {
      setQuotaPlanning(false);
    }
  };

  const confirmQuotaChange = async (password: string) => {
    if (!quotaDesired || !quotaPlan) return;
    const approval = await requestHighRiskApproval(
      "omv.quota.apply",
      quotaPlan.planId,
      password,
    );
    await applyOmvFilesystemQuota(
      quotaDesired,
      quotaPlan.planId,
      approval.approvalToken,
    );
    setQuotaApprovalOpen(false);
    clearQuotaPreview();
    setReloadKey((value) => value + 1);
  };

  const resetProtocolState = () => {
    setQuotaPlan(null);
    setQuotaDesired(null);
    setNfsPlan(null);
    setTimeMachinePlan(null);
    setTimeMachineDesired(null);
    setEditingTimeMachineFolder(null);
    setDlnaPlan(null);
    setDlnaDesired(null);
    setEditingDlnaFolder(null);
    setWebDavPlan(null);
    setWebDavDesired(null);
  };

  const syncQuotaDefaults = (
    nextFilesystems: OmvFilesystem[],
    nextOverview: OmvSharingOverview,
  ) => {
    const firstQuotaFilesystem = nextFilesystems.find(
      (entry) => entry.uuid && entry.supportsQuota && !entry.readOnly,
    );
    setQuotaFilesystemUuid(firstQuotaFilesystem?.uuid ?? "");
    setQuotaSubjectType("user");
    setQuotaSubjectName(nextOverview.users[0]?.name ?? "");
  };

  const eligibleQuotaFilesystems = filesystems.filter(
    (entry) => entry.uuid && entry.supportsQuota && !entry.readOnly,
  );
  const quotaSubjects =
    quotaSubjectType === "user"
      ? (overview?.users.map((entry) => entry.name) ?? [])
      : (overview?.groups.map((entry) => entry.name) ?? []);
  const nativeSmb = status?.source === "native";

  return {
    editingFolder, setEditingFolder, desired, setDesired, plan, setPlan, planning, approvalOpen, setApprovalOpen, editingTimeMachineFolder, setEditingTimeMachineFolder, timeMachineDesired, setTimeMachineDesired, timeMachinePlan, setTimeMachinePlan, timeMachinePlanning, timeMachineApprovalOpen, setTimeMachineApprovalOpen, editingDlnaFolder, setEditingDlnaFolder, dlnaDesired, setDlnaDesired, dlnaPlan, setDlnaPlan, dlnaPlanning, dlnaApprovalOpen, setDlnaApprovalOpen, webdavDesired, setWebDavDesired, webdavPlan, setWebDavPlan, webdavPlanning, webdavApprovalOpen, setWebDavApprovalOpen, editingNfsFolder, setEditingNfsFolder, nfsDesired, setNfsDesired, nfsPlan, setNfsPlan, nfsPlanning, nfsApprovalOpen, setNfsApprovalOpen, nfsRemoveDesired, setNfsRemoveDesired, nfsRemovePlan, setNfsRemovePlan, nfsRemovePlanning, nfsRemoveApprovalOpen, setNfsRemoveApprovalOpen, quotaFilesystemUuid, setQuotaFilesystemUuid, quotaSubjectType, setQuotaSubjectType, quotaSubjectName, setQuotaSubjectName, quotaLimitGiB, setQuotaLimitGiB, quotaPlan, quotaPlanning, quotaApprovalOpen, setQuotaApprovalOpen, beginSmbControl, previewSmbChange, confirmSmbChange, updateDesired, beginTimeMachineControl, updateTimeMachineDesired, previewTimeMachineChange, confirmTimeMachineChange, beginDlnaControl, updateDlnaDesired, previewDlnaChange, confirmDlnaChange, beginWebDavControl, previewWebDavChange, confirmWebDavChange, beginNfsControl, updateNfsDesired, previewNfsChange, confirmNfsChange, previewNfsRemove, confirmNfsRemove, clearQuotaPreview, previewQuotaChange, confirmQuotaChange, eligibleQuotaFilesystems, quotaSubjects, nativeSmb, resetProtocolState, syncQuotaDefaults,
  };
}

export type SharingProtocolState = ReturnType<typeof useSharingProtocolState>;
