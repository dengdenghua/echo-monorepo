import {
  ExternalLinkIcon,
  FolderKeyIcon,
  FolderPlusIcon,
  Loader2Icon,
  PencilIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
} from "lucide-react";
import { BtrfsSnapshotPanel } from "@/appliance/btrfs-snapshot-panel";
import type {
  OmvDlnaStatus,
  OmvSharedFolder,
  OmvSharingOverview,
  OmvStatus,
  OmvTimeMachineStatus,
} from "@/appliance/omv";
import {
  GIB_BYTES,
  permissionLabel,
} from "@/appliance/sharing/sharing-helpers";
import type { SharingFolderState } from "@/appliance/sharing/use-sharing-folder-state";
import type { SharingProtocolState } from "@/appliance/sharing/use-sharing-protocol-state";

export function SharingFoldersSection({
  status,
  overview,
  timeMachine,
  dlna,
  setReloadKey,
  folders,
  protocols,
}: {
  status: OmvStatus | null;
  overview: OmvSharingOverview;
  timeMachine: OmvTimeMachineStatus | null;
  dlna: OmvDlnaStatus | null;
  setReloadKey: (updater: (value: number) => number) => void;
  folders: SharingFolderState;
  protocols: SharingProtocolState;
}) {
  const {
    privileges,
    privilegeLoading,
    folderCreateOpen,
    setFolderCreateOpen,
    folderMountRef,
    setFolderMountRef,
    folderName,
    setFolderName,
    folderComment,
    setFolderComment,
    folderPlan,
    folderPlanning,
    setFolderApprovalOpen,
    folderDetachDesired,
    folderDetachPlan,
    folderDetachPlanning,
    setFolderDetachApprovalOpen,
    folderRenameTarget,
    setFolderRenameTarget,
    folderRenameName,
    setFolderRenameName,
    setFolderRenameDesired,
    folderRenamePlan,
    setFolderRenamePlan,
    folderRenamePlanning,
    setFolderRenameApprovalOpen,
    folderDeleteDesired,
    folderDeletePlan,
    folderDeletePlanning,
    setFolderDeleteApprovalOpen,
    beginPrivilegeControl,
    clearFolderPreview,
    previewSharedFolder,
    beginSharedFolderRename,
    previewSharedFolderRename,
    previewSharedFolderDetach,
    previewSharedFolderDelete,
  } = folders;
  const {
    beginSmbControl,
    beginTimeMachineControl,
    beginDlnaControl,
    beginNfsControl,
  } = protocols;
  return (
    <>
          <section className="mt-4 rounded-2xl border border-border bg-card p-5 shadow-sm">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-semibold">共享文件夹</h2>
                <p className="mt-0.5 text-[12px] text-muted-foreground">
                  名称直接生成相对目录；不展开文件内容或绝对宿主路径
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[12px] text-muted-foreground">
                  {overview.sharedFolders.length} 个
                </span>
                {status?.capabilities?.includes(
                  "shared-folder.create.simple.v1",
                ) &&
                  overview.sharedFolderTargets.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setFolderCreateOpen((open) => !open);
                        clearFolderPreview();
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-3 text-[12px] font-medium text-primary-foreground transition hover:bg-primary/90"
                    >
                      <FolderPlusIcon className="size-3.5" />
                      新建共享文件夹
                    </button>
                  )}
              </div>
            </div>

            {status?.capabilities?.includes("shared-folder.create.simple.v1") &&
              overview.sharedFolderTargets.length === 0 && (
                <p className="mb-4 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2.5 text-[12px] leading-5 text-warning">
                  当前没有可用于新建共享文件夹的已挂载可写卷。请先准备文件系统并完成挂载。
                </p>
              )}

            {folderCreateOpen && (
              <div className="mb-4 rounded-xl border border-core/30 bg-core/10 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <strong className="text-xs text-foreground">
                      在现有可写卷上创建
                    </strong>
                    <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
                      Echo
                      只按名称创建同名相对目录；已有登记目录仅允许更新备注，
                      不改名、不移动、不修改权限或删除数据。新目录固定为 users
                      组 可读写的 2770 权限。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFolderCreateOpen(false);
                      clearFolderPreview();
                    }}
                    className="text-[12px] text-muted-foreground hover:text-foreground"
                  >
                    关闭
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="text-[12px] font-medium text-muted-foreground">
                    目标卷
                    <select
                      value={folderMountRef}
                      onChange={(event) => {
                        setFolderMountRef(event.currentTarget.value);
                        clearFolderPreview();
                      }}
                      className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                    >
                      {overview.sharedFolderTargets.map((target) => (
                        <option
                          key={target.mountPointRef}
                          value={target.mountPointRef}
                        >
                          {target.label || "未命名卷"} · {target.type} · 可用{" "}
                          {Math.floor(
                            target.availableBytes / GIB_BYTES,
                          ).toLocaleString("zh-CN")}{" "}
                          GiB
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-[12px] font-medium text-muted-foreground">
                    文件夹名称
                    <input
                      value={folderName}
                      maxLength={64}
                      autoComplete="off"
                      onChange={(event) => {
                        setFolderName(event.currentTarget.value);
                        clearFolderPreview();
                      }}
                      className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                      placeholder="例如 Family_Photos"
                    />
                  </label>
                </div>
                <label className="mt-3 block text-[12px] font-medium text-muted-foreground">
                  备注
                  <input
                    value={folderComment}
                    maxLength={512}
                    onChange={(event) => {
                      setFolderComment(event.currentTarget.value);
                      clearFolderPreview();
                    }}
                    className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                    placeholder="这个共享文件夹用于什么"
                  />
                </label>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void previewSharedFolder()}
                    disabled={
                      folderPlanning || !folderMountRef || !folderName.trim()
                    }
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-medium text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
                  >
                    {folderPlanning && (
                      <Loader2Icon className="size-3.5 animate-spin" />
                    )}
                    {folderPlanning ? "正在预览…" : "预览创建/更新"}
                  </button>
                  <span className="text-[12px] text-muted-foreground">
                    预览不会创建目录
                  </span>
                </div>
                {folderPlan && (
                  <div className="mt-3 rounded-xl border border-core/30 bg-card p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <strong className="block text-xs text-foreground">
                          {folderPlan.operation === "create"
                            ? `将创建 ${folderPlan.desired.name}/`
                            : folderPlan.operation === "update"
                              ? `将更新 ${folderPlan.desired.name}/ 的备注`
                              : "同名共享文件夹已经符合要求"}
                        </strong>
                        <span className="mt-1 block text-[12px] text-muted-foreground">
                          {folderPlan.target.label || "未命名卷"} · 目录权限
                          2770 · users 组 · 不管理 ACL
                        </span>
                      </div>
                      {folderPlan.requiresApproval && (
                        <button
                          type="button"
                          onClick={() => setFolderApprovalOpen(true)}
                          className="h-8 shrink-0 rounded-lg bg-warning px-3 text-[12px] font-medium text-primary-foreground hover:bg-warning"
                        >
                          {folderPlan.operation === "update"
                            ? "管理员确认并更新"
                            : "管理员确认并创建"}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
            <div className="space-y-2">
              {overview.sharedFolders.map((folder) => {
                const entries = privileges[folder.uuid];
                const smbRule = overview.smb.shares.find(
                  (share) => share.sharedFolderRef === folder.uuid,
                );
                const nfsRule = overview.nfs.shares.find(
                  (share) => share.sharedFolderRef === folder.uuid,
                );
                const timeMachineRule = timeMachine?.shares.find(
                  (share) => share.sharedFolderRef === folder.uuid,
                );
                const dlnaRule = dlna?.shares.find(
                  (share) => share.sharedFolderRef === folder.uuid,
                );
                const folderControlsAllowed =
                  status?.source !== "native" ||
                  !folder.relativePath.startsWith("/");
                const canControlSmb =
                  folderControlsAllowed &&
                  overview.smb.enabled &&
                  status?.capabilities?.includes("smb.share.desired.v1");
                const canControlNfs =
                  folderControlsAllowed &&
                  overview.nfs.enabled &&
                  status?.capabilities?.includes(
                    "nfs.share.private-network.v1",
                  );
                const canControlTimeMachine =
                  folderControlsAllowed &&
                  timeMachine?.available &&
                  status?.capabilities?.includes("smb.time-machine.desired.v1");
                const canControlDlna =
                  folderControlsAllowed &&
                  dlna?.available &&
                  status?.capabilities?.includes("media.dlna-share.desired.v1");
                const canControlPrivileges =
                  folderControlsAllowed &&
                  status?.capabilities?.includes(
                    "shared-folder.privilege.simple.v1",
                  );
                const canRename =
                  status?.source === "native" &&
                  folderControlsAllowed &&
                  status.capabilities?.includes("shared-folder.rename.safe.v1");
                const renameBlockedByShare = Boolean(
                  smbRule || nfsRule || timeMachineRule || dlnaRule,
                );
                const canDetach =
                  status?.source === "native" &&
                  folderControlsAllowed &&
                  status.capabilities?.includes("shared-folder.detach.safe.v1");
                const canDeleteEmptyFolder =
                  status?.source === "native" &&
                  folderControlsAllowed &&
                  status.capabilities?.includes(
                    "shared-folder.delete.empty.v1",
                  );
                const snapshotCapable = Boolean(
                  (
                    folder as OmvSharedFolder & {
                      snapshotCapable?: boolean;
                    }
                  ).snapshotCapable,
                );
                const canCreateSnapshot =
                  snapshotCapable &&
                  Boolean(
                    status?.capabilities?.includes(
                      "shared-folder.snapshot.create.read-only.v1",
                    ),
                  );
                const canDeleteSnapshot =
                  snapshotCapable &&
                  Boolean(
                    status?.capabilities?.includes(
                      "shared-folder.snapshot.delete.v1",
                    ),
                  );
                const canScheduleSnapshot =
                  snapshotCapable &&
                  Boolean(
                    status?.capabilities?.includes(
                      "shared-folder.snapshot.schedule.retention.v2",
                    ),
                  );
                const canRestoreSnapshot =
                  snapshotCapable &&
                  Boolean(
                    status?.capabilities?.includes(
                      "shared-folder.snapshot.restore-copy.v1",
                    ),
                  );
                const canLockSnapshot =
                  snapshotCapable &&
                  Boolean(
                    status?.capabilities?.includes(
                      "shared-folder.snapshot.lock.v1",
                    ),
                  );
                return (
                  <article
                    key={folder.uuid}
                    className="rounded-xl border border-border bg-background p-3"
                  >
                    <div className="flex items-start gap-3">
                      <FolderKeyIcon className="mt-0.5 size-4 shrink-0 text-core" />
                      <div className="min-w-0 flex-1">
                        <strong className="block truncate text-xs text-foreground">
                          {folder.name}
                        </strong>
                        <span className="mt-0.5 block truncate text-[12px] text-muted-foreground">
                          {folder.relativePath || "/"} ·{" "}
                          {folder.device || "设备未知"}
                        </span>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[12px] font-medium ${
                          folder.status === "OK"
                            ? "bg-core/10 text-core"
                            : "bg-warning/10 text-warning"
                        }`}
                      >
                        {folder.status}
                      </span>
                      <span className="rounded-full bg-card px-2 py-0.5 text-[12px] text-muted-foreground ring-1 ring-border">
                        {folder.supportsAcl ? "支持 POSIX ACL" : "基础权限"}
                      </span>
                      {canControlSmb && (
                        <button
                          type="button"
                          onClick={() => beginSmbControl(folder)}
                          disabled={Boolean(timeMachineRule)}
                          title={
                            timeMachineRule
                              ? "请先停用这个文件夹的 Time Machine 目的地"
                              : undefined
                          }
                          className="inline-flex h-7 items-center gap-1 rounded-lg bg-primary px-2.5 text-[12px] font-medium text-primary-foreground transition hover:bg-primary"
                        >
                          <SlidersHorizontalIcon className="size-3" />
                          {smbRule ? "管理 SMB" : "启用 SMB"}
                        </button>
                      )}
                      {canControlNfs && (
                        <button
                          type="button"
                          onClick={() => beginNfsControl(folder)}
                          disabled={Boolean(timeMachineRule)}
                          title={
                            timeMachineRule
                              ? "请先停用这个文件夹的 Time Machine 目的地"
                              : undefined
                          }
                          className="inline-flex h-7 items-center gap-1 rounded-lg bg-primary px-2.5 text-[12px] font-medium text-primary-foreground transition hover:bg-primary/90"
                        >
                          <SlidersHorizontalIcon className="size-3" />
                          {nfsRule ? "管理 NFS" : "启用 NFS"}
                        </button>
                      )}
                      {canControlTimeMachine && (
                        <button
                          type="button"
                          onClick={() => beginTimeMachineControl(folder)}
                          disabled={
                            !timeMachineRule && Boolean(smbRule || nfsRule)
                          }
                          title={
                            !timeMachineRule && (smbRule || nfsRule)
                              ? "请先停用这个文件夹的普通 SMB/NFS 规则"
                              : "通过 SMB3 vfs_fruit 供 macOS 备份"
                          }
                          className="inline-flex h-7 items-center gap-1 rounded-lg bg-primary px-2.5 text-[12px] font-medium text-primary-foreground transition hover:bg-primary disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <SlidersHorizontalIcon className="size-3" />
                          {timeMachineRule
                            ? "管理 Time Machine"
                            : "启用 Time Machine"}
                        </button>
                      )}
                      {canControlDlna && (
                        <button
                          type="button"
                          onClick={() => beginDlnaControl(folder)}
                          title="以只读方式发布到私有 IPv4 局域网"
                          className="inline-flex h-7 items-center gap-1 rounded-lg bg-warning px-2.5 text-[12px] font-medium text-primary-foreground transition hover:bg-warning"
                        >
                          <SlidersHorizontalIcon className="size-3" />
                          {dlnaRule ? "管理 DLNA" : "启用 DLNA"}
                        </button>
                      )}
                      {canRename && (
                        <button
                          type="button"
                          onClick={() => beginSharedFolderRename(folder)}
                          disabled={renameBlockedByShare}
                          title={
                            renameBlockedByShare
                              ? "请先停用这个文件夹的 SMB/NFS/Time Machine/DLNA 规则"
                              : "保留数据和 UUID，仅修改目录名称"
                          }
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-core/30 bg-card px-2.5 text-[12px] font-medium text-core transition hover:bg-core/10 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <PencilIcon className="size-3" />
                          重命名
                        </button>
                      )}
                      {canDetach && (
                        <button
                          type="button"
                          onClick={() => void previewSharedFolderDetach(folder)}
                          disabled={
                            folderDetachPlanning &&
                            folderDetachDesired?.sharedFolderRef === folder.uuid
                          }
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-breach/30 bg-card px-2.5 text-[12px] font-medium text-breach transition hover:bg-breach/10 disabled:opacity-50"
                        >
                          {folderDetachPlanning &&
                          folderDetachDesired?.sharedFolderRef ===
                            folder.uuid ? (
                            <Loader2Icon className="size-3 animate-spin" />
                          ) : (
                            <ExternalLinkIcon className="size-3" />
                          )}
                          解除登记
                        </button>
                      )}
                      {canDeleteEmptyFolder && (
                        <button
                          type="button"
                          onClick={() => void previewSharedFolderDelete(folder)}
                          disabled={
                            folderDeletePlanning &&
                            folderDeleteDesired?.sharedFolderRef === folder.uuid
                          }
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-breach/30 bg-card px-2.5 text-[12px] font-medium text-breach transition hover:bg-breach/10 disabled:opacity-50"
                        >
                          {folderDeletePlanning &&
                          folderDeleteDesired?.sharedFolderRef ===
                            folder.uuid ? (
                            <Loader2Icon className="size-3 animate-spin" />
                          ) : (
                            <Trash2Icon className="size-3" />
                          )}
                          删除空目录
                        </button>
                      )}
                    </div>
                    {folderRenameTarget?.uuid === folder.uuid && (
                      <div className="mt-2 rounded-lg border border-core/30 bg-core/10 px-3 py-2 text-[12px] text-core">
                        <div className="flex flex-wrap items-end gap-2">
                          <label className="min-w-[180px] flex-1 font-medium">
                            新名称
                            <input
                              value={folderRenameName}
                              maxLength={64}
                              autoComplete="off"
                              onChange={(event) => {
                                setFolderRenameName(event.currentTarget.value);
                                setFolderRenameDesired(null);
                                setFolderRenamePlan(null);
                              }}
                              className="mt-1 h-8 w-full rounded-lg border border-core/30 bg-card px-2.5 text-[12px] outline-none focus:border-core/30"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => void previewSharedFolderRename()}
                            disabled={
                              folderRenamePlanning || !folderRenameName.trim()
                            }
                            className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-3 text-[12px] font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                          >
                            {folderRenamePlanning && (
                              <Loader2Icon className="size-3 animate-spin" />
                            )}
                            {folderRenamePlanning ? "正在预览…" : "预览重命名"}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setFolderRenameTarget(null);
                              setFolderRenameDesired(null);
                              setFolderRenamePlan(null);
                            }}
                            className="h-8 px-2 text-[12px] text-muted-foreground hover:text-foreground"
                          >
                            取消
                          </button>
                        </div>
                        {folderRenamePlan && (
                          <div className="mt-2 flex items-center justify-between gap-3 border-t border-core/30 pt-2">
                            <span>
                              {folderRenamePlan.operation === "rename"
                                ? `${folder.name}/ → ${folderRenamePlan.desired.name}/；数据、UUID 与 ACL 保留`
                                : "名称没有变化，无需应用"}
                            </span>
                            {folderRenamePlan.requiresApproval && (
                              <button
                                type="button"
                                onClick={() =>
                                  setFolderRenameApprovalOpen(true)
                                }
                                className="h-7 shrink-0 rounded-lg bg-warning px-2.5 text-[12px] font-medium text-primary-foreground hover:bg-warning"
                              >
                                管理员确认
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                    {folderDetachPlan?.sharedFolder.uuid === folder.uuid && (
                      <div className="mt-2 rounded-lg border border-breach/30 bg-breach/10 px-3 py-2 text-[12px] text-breach">
                        <div className="flex items-center justify-between gap-3">
                          <span>
                            将解除 Echo 登记；目录、文件和现有 POSIX ACL
                            均保留。 SMB/NFS/Time Machine 规则需先停用。
                          </span>
                          <button
                            type="button"
                            onClick={() => setFolderDetachApprovalOpen(true)}
                            className="h-7 shrink-0 rounded-lg bg-breach px-2.5 text-[12px] font-medium text-primary-foreground hover:bg-breach"
                          >
                            管理员确认
                          </button>
                        </div>
                      </div>
                    )}
                    {folderDeletePlan?.sharedFolder.uuid === folder.uuid && (
                      <div className="mt-2 rounded-lg border border-breach/30 bg-breach/10 px-3 py-2 text-[12px] text-breach">
                        <div className="flex items-center justify-between gap-3">
                          <span>
                            已确认目录为空且没有 SMB/NFS/Time Machine
                            依赖；将删除目录和 Echo 登记，不递归删除任何文件。
                          </span>
                          <button
                            type="button"
                            onClick={() => setFolderDeleteApprovalOpen(true)}
                            className="h-7 shrink-0 rounded-lg bg-breach px-2.5 text-[12px] font-medium text-primary-foreground hover:bg-breach"
                          >
                            管理员确认删除
                          </button>
                        </div>
                      </div>
                    )}
                    {snapshotCapable &&
                      (canCreateSnapshot ||
                        canDeleteSnapshot ||
                        canLockSnapshot ||
                        canRestoreSnapshot ||
                        canScheduleSnapshot) && (
                        <BtrfsSnapshotPanel
                          sharedFolderRef={folder.uuid}
                          sharedFolderName={folder.name}
                          canCreate={canCreateSnapshot}
                          canDelete={canDeleteSnapshot}
                          canLock={canLockSnapshot}
                          canRestore={canRestoreSnapshot}
                          canSchedule={canScheduleSnapshot}
                          onRecovered={() => setReloadKey((value) => value + 1)}
                        />
                      )}
                    {entries ? (
                      <div className="mt-2 flex flex-wrap gap-1.5 border-t border-border pt-2">
                        {entries.map((entry) => (
                          <span
                            key={`${entry.type}:${entry.id}`}
                            className="rounded-md bg-card px-2 py-1 text-[12px] text-muted-foreground ring-1 ring-border"
                          >
                            {entry.type === "user" ? "用户" : "组"} {entry.name}{" "}
                            · {permissionLabel[entry.permission]}
                          </span>
                        ))}
                        {entries.length === 0 && (
                          <span className="text-[12px] text-muted-foreground">
                            没有可管理的用户或组
                          </span>
                        )}
                        {canControlPrivileges && entries.length > 0 && (
                          <button
                            type="button"
                            onClick={() => void beginPrivilegeControl(folder)}
                            className="inline-flex items-center gap-1 rounded-md bg-warning/10 px-2 py-1 text-[12px] font-medium text-warning hover:bg-warning/20"
                          >
                            <SlidersHorizontalIcon className="size-3" />
                            管理权限
                          </button>
                        )}
                      </div>
                    ) : !folderControlsAllowed ? (
                      <span className="mt-2 block text-[12px] text-muted-foreground">
                        原生卷根目录不提供目录权限管理
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={privilegeLoading === folder.uuid}
                        onClick={() => void beginPrivilegeControl(folder)}
                        className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-core disabled:text-muted-foreground"
                      >
                        {privilegeLoading === folder.uuid ? (
                          <Loader2Icon className="size-3 animate-spin" />
                        ) : (
                          <ShieldCheckIcon className="size-3" />
                        )}
                        {privilegeLoading === folder.uuid
                          ? "正在读取…"
                          : canControlPrivileges
                            ? "管理用户/组权限"
                            : "查看用户/组权限"}
                      </button>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
    </>
  );
}
