import {
  GaugeIcon,
  Loader2Icon,
} from "lucide-react";
import type {
  OmvSharePrivilege,
  OmvSharingOverview,
  OmvStatus,
} from "@/appliance/omv";
import {
  MAX_SAFE_QUOTA_GIB,
  permissionLabel,
  nfsFieldLabel,
  planValue,
  quotaLimitLabel,
} from "@/appliance/sharing/sharing-helpers";
import type { SharingFolderState } from "@/appliance/sharing/use-sharing-folder-state";
import type { SharingProtocolState } from "@/appliance/sharing/use-sharing-protocol-state";

export function SharingAccessEditors({
  status,
  overview,
  folders,
  protocols,
}: {
  status: OmvStatus | null;
  overview: OmvSharingOverview;
  folders: SharingFolderState;
  protocols: SharingProtocolState;
}) {
  const {
    privileges,
    editingPrivilegeFolder,
    setEditingPrivilegeFolder,
    privilegeDesired,
    setPrivilegeDesired,
    privilegePlan,
    setPrivilegePlan,
    privilegePlanning,
    setPrivilegeApprovalOpen,
    selectPrivilegePrincipal,
    previewPrivilegeChange,
  } = folders;
  const {
    plan,
    editingNfsFolder,
    setEditingNfsFolder,
    nfsDesired,
    setNfsDesired,
    nfsPlan,
    setNfsPlan,
    nfsPlanning,
    setNfsApprovalOpen,
    setNfsRemoveDesired,
    nfsRemovePlan,
    setNfsRemovePlan,
    nfsRemovePlanning,
    setNfsRemoveApprovalOpen,
    quotaFilesystemUuid,
    setQuotaFilesystemUuid,
    quotaSubjectType,
    setQuotaSubjectType,
    quotaSubjectName,
    setQuotaSubjectName,
    quotaLimitGiB,
    setQuotaLimitGiB,
    quotaPlan,
    quotaPlanning,
    setQuotaApprovalOpen,
    updateNfsDesired,
    previewNfsChange,
    previewNfsRemove,
    clearQuotaPreview,
    previewQuotaChange,
    eligibleQuotaFilesystems,
    quotaSubjects,
  } = protocols;
  return (
    <>
          {editingNfsFolder && nfsDesired && (
            <section className="mt-4 rounded-2xl border border-core/30 bg-core/10 p-5 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-semibold">
                    NFS 私网规则 · {editingNfsFolder.name}
                  </h2>
                  <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
                    只允许一个 RFC1918 或 IPv6 ULA 网段，强制
                    root_squash、同步写入和
                    no_subtree_check；通配符、公网和高级参数不会被开放。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingNfsFolder(null);
                    setNfsDesired(null);
                    setNfsPlan(null);
                    setNfsRemoveDesired(null);
                    setNfsRemovePlan(null);
                  }}
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  关闭
                </button>
              </div>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
                <label className="text-xs font-medium text-muted-foreground">
                  允许挂载的私网 CIDR
                  <input
                    value={nfsDesired.clientCidr}
                    maxLength={64}
                    onChange={(event) =>
                      updateNfsDesired({
                        clientCidr: event.currentTarget.value,
                      })
                    }
                    className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                    placeholder="192.168.1.0/24"
                  />
                </label>
                <label className="flex items-end gap-2 pb-2 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={nfsDesired.readOnly}
                    onChange={(event) =>
                      updateNfsDesired({
                        readOnly: event.currentTarget.checked,
                      })
                    }
                    className="size-3.5 rounded border-border"
                  />
                  只读访问
                </label>
              </div>
              <label className="mt-3 block text-xs font-medium text-muted-foreground">
                备注
                <input
                  value={nfsDesired.comment}
                  maxLength={512}
                  onChange={(event) =>
                    updateNfsDesired({ comment: event.currentTarget.value })
                  }
                  className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                  placeholder="这个 NFS 规则用于什么"
                />
              </label>
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void previewNfsChange()}
                  disabled={nfsPlanning || !nfsDesired.clientCidr.trim()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-medium text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
                >
                  {nfsPlanning && (
                    <Loader2Icon className="size-3.5 animate-spin" />
                  )}
                  {nfsPlanning ? "正在预览…" : "预览 NFS 变更"}
                </button>
                <span className="text-[12px] text-muted-foreground">
                  预览不会修改系统配置
                </span>
                {status?.source === "native" &&
                  status.capabilities?.includes("nfs.share.remove.safe.v1") &&
                  overview?.nfs.shares.some(
                    (share) => share.sharedFolderRef === editingNfsFolder.uuid,
                  ) && (
                    <button
                      type="button"
                      onClick={() => void previewNfsRemove()}
                      disabled={nfsRemovePlanning}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-breach/30 bg-card px-3 text-xs font-medium text-breach transition hover:bg-breach/10 disabled:opacity-50"
                    >
                      {nfsRemovePlanning && (
                        <Loader2Icon className="size-3.5 animate-spin" />
                      )}
                      {nfsRemovePlanning ? "正在预览…" : "移除 NFS 规则"}
                    </button>
                  )}
              </div>
              {nfsPlan && (
                <div className="mt-4 rounded-xl border border-core/30 bg-card p-3">
                  <div className="flex items-center justify-between gap-3">
                    <strong className="text-xs text-foreground">
                      {nfsPlan.operation === "create"
                        ? "将创建 NFS 私网规则"
                        : nfsPlan.operation === "update"
                          ? "将更新 NFS 私网规则"
                          : "当前已经符合期望状态"}
                    </strong>
                    {nfsPlan.requiresApproval && (
                      <button
                        type="button"
                        onClick={() => setNfsApprovalOpen(true)}
                        className="h-8 rounded-lg bg-warning px-3 text-[12px] font-medium text-primary-foreground hover:bg-warning"
                      >
                        管理员确认并应用
                      </button>
                    )}
                  </div>
                  <div className="mt-2 space-y-1.5">
                    {nfsPlan.changes.map((change) => (
                      <div
                        key={change.field}
                        className="grid grid-cols-[90px_1fr_auto_1fr] items-center gap-2 rounded-lg bg-background px-2.5 py-2 text-[12px] text-muted-foreground"
                      >
                        <span className="font-medium text-foreground">
                          {nfsFieldLabel[change.field]}
                        </span>
                        <span className="truncate">
                          {planValue(change.before)}
                        </span>
                        <span>→</span>
                        <span className="truncate font-medium text-core">
                          {planValue(change.after)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {nfsRemovePlan && (
                <div className="mt-4 rounded-xl border border-breach/30 bg-card p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <strong className="block text-xs text-foreground">
                        {nfsRemovePlan.operation === "remove"
                          ? "将移除 NFS 私网规则"
                          : "NFS 私网规则已经不存在"}
                      </strong>
                      <span className="mt-1 block text-[12px] text-muted-foreground">
                        只移除 Echo 管理的 exports
                        规则；目录、文件和权限均保留。
                      </span>
                    </div>
                    {nfsRemovePlan.requiresApproval && (
                      <button
                        type="button"
                        onClick={() => setNfsRemoveApprovalOpen(true)}
                        className="h-8 shrink-0 rounded-lg bg-breach px-3 text-[12px] font-medium text-primary-foreground hover:bg-breach"
                      >
                        管理员确认并移除
                      </button>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          {status?.capabilities?.includes("filesystem.quota.user-group.v1") && (
            <section className="mt-4 rounded-2xl border border-core/30 bg-core/10 p-5 shadow-sm">
              <div className="flex items-start gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-core/10 text-core">
                  <GaugeIcon className="size-4.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-[15px] font-semibold">文件系统硬配额</h2>
                  <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
                    按这个卷上的文件所有者统计，限制同时作用于本机、SMB 和
                    NFS；这不是某个共享文件夹的独立空间上限。
                  </p>
                </div>
                <span className="rounded-full bg-card px-2 py-1 text-[12px] font-medium text-core ring-1 ring-core/30">
                  原生配额
                </span>
              </div>

              {eligibleQuotaFilesystems.length === 0 ? (
                <p className="mt-4 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2.5 text-[12px] leading-5 text-warning">
                  当前没有同时满足“已挂载、可写、支持配额”的文件系统。请先准备文件系统并启用配额能力。
                </p>
              ) : (
                <>
                  <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
                    <label className="text-[12px] font-medium text-muted-foreground sm:col-span-2">
                      文件系统
                      <select
                        value={quotaFilesystemUuid}
                        onChange={(event) => {
                          setQuotaFilesystemUuid(event.currentTarget.value);
                          clearQuotaPreview();
                        }}
                        className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                      >
                        {eligibleQuotaFilesystems.map((entry) => (
                          <option key={entry.uuid!} value={entry.uuid!}>
                            {entry.label || entry.devicefile} · {entry.type}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-[12px] font-medium text-muted-foreground">
                      对象类型
                      <select
                        value={quotaSubjectType}
                        onChange={(event) => {
                          const nextType = event.currentTarget.value as
                            | "user"
                            | "group";
                          const nextSubjects =
                            nextType === "user"
                              ? (overview?.users ?? [])
                              : (overview?.groups ?? []);
                          setQuotaSubjectType(nextType);
                          setQuotaSubjectName(nextSubjects[0]?.name ?? "");
                          clearQuotaPreview();
                        }}
                        className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                      >
                        <option value="user">用户</option>
                        <option value="group">用户组</option>
                      </select>
                    </label>
                    <label className="text-[12px] font-medium text-muted-foreground">
                      {quotaSubjectType === "user" ? "用户" : "用户组"}
                      <select
                        value={quotaSubjectName}
                        onChange={(event) => {
                          setQuotaSubjectName(event.currentTarget.value);
                          clearQuotaPreview();
                        }}
                        className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                      >
                        {quotaSubjects.map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="mt-3 flex flex-wrap items-end gap-3">
                    <label className="w-48 text-[12px] font-medium text-muted-foreground">
                      硬限制（GiB）
                      <input
                        type="number"
                        min={0}
                        max={MAX_SAFE_QUOTA_GIB}
                        step={1}
                        inputMode="numeric"
                        value={quotaLimitGiB}
                        onChange={(event) => {
                          setQuotaLimitGiB(event.currentTarget.value);
                          clearQuotaPreview();
                        }}
                        className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => void previewQuotaChange()}
                      disabled={quotaPlanning || !quotaSubjectName}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-medium text-primary-foreground transition hover:bg-primary disabled:opacity-50"
                    >
                      {quotaPlanning && (
                        <Loader2Icon className="size-3.5 animate-spin" />
                      )}
                      {quotaPlanning ? "正在预览…" : "预览配额变更"}
                    </button>
                    <span className="pb-2 text-[12px] text-muted-foreground">
                      输入 0 表示取消硬限制；预览不会修改系统配置
                    </span>
                  </div>

                  {quotaPlan && (
                    <div className="mt-4 rounded-xl border border-core/30 bg-card p-3">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <strong className="block text-xs text-foreground">
                            {quotaPlan.operation === "none"
                              ? "当前已经符合期望状态"
                              : [
                                  "将更新",
                                  quotaPlan.subject.type === "user"
                                    ? "用户"
                                    : "用户组",
                                  " ",
                                  quotaPlan.subject.name,
                                  " 的硬配额",
                                ].join("")}
                          </strong>
                          <span className="mt-0.5 block text-[12px] text-muted-foreground">
                            {quotaPlan.filesystem.label || "未命名卷"} ·
                            当前用量 {quotaPlan.subject.used}
                          </span>
                        </div>
                        {quotaPlan.requiresApproval && (
                          <button
                            type="button"
                            onClick={() => setQuotaApprovalOpen(true)}
                            className="h-8 rounded-lg bg-warning px-3 text-[12px] font-medium text-primary-foreground hover:bg-warning"
                          >
                            管理员确认并应用配额
                          </button>
                        )}
                      </div>
                      {quotaPlan.changes.map((change) => (
                        <div
                          key={change.field}
                          className="mt-2 grid grid-cols-[90px_1fr_auto_1fr] items-center gap-2 rounded-lg bg-background px-2.5 py-2 text-[12px] text-muted-foreground"
                        >
                          <span className="font-medium text-foreground">
                            文件系统硬限制
                          </span>
                          <span>{quotaLimitLabel(change.before)}</span>
                          <span>→</span>
                          <span className="font-medium text-core">
                            {quotaLimitLabel(change.after)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {editingPrivilegeFolder && privilegeDesired && (
            <section className="mt-4 rounded-2xl border border-warning/30 bg-warning/10 p-5 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-semibold">
                    用户/组访问权限 · {editingPrivilegeFolder.name}
                  </h2>
                  <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
                    不会创建账户、修改已有文件内容、递归权限或删除数据；OMV
                    更新共享配置，原生存储面只更新共享根目录的 POSIX 访问/默认
                    ACL。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingPrivilegeFolder(null);
                    setPrivilegeDesired(null);
                    setPrivilegePlan(null);
                  }}
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  关闭
                </button>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-[12px] font-medium text-muted-foreground">
                  已有用户或组
                  <select
                    value={(() => {
                      const selected = privileges[
                        editingPrivilegeFolder.uuid
                      ]?.find(
                        (entry) =>
                          entry.type === privilegeDesired.principalType &&
                          entry.name === privilegeDesired.principalName,
                      );
                      return selected ? `${selected.type}:${selected.id}` : "";
                    })()}
                    onChange={(event) =>
                      selectPrivilegePrincipal(event.currentTarget.value)
                    }
                    className="mt-1.5 h-9 w-full rounded-xl border border-warning/30 bg-card px-3 text-xs outline-none focus:border-warning/30"
                  >
                    {(privileges[editingPrivilegeFolder.uuid] ?? []).map(
                      (entry) => (
                        <option
                          key={`${entry.type}:${entry.id}`}
                          value={`${entry.type}:${entry.id}`}
                        >
                          {entry.type === "user" ? "用户" : "用户组"} ·{" "}
                          {entry.name}
                        </option>
                      ),
                    )}
                  </select>
                </label>
                <label className="text-[12px] font-medium text-muted-foreground">
                  共享访问
                  <select
                    value={privilegeDesired.permission}
                    onChange={(event) => {
                      const permission = event.currentTarget
                        .value as OmvSharePrivilege["permission"];
                      setPrivilegeDesired((current) =>
                        current
                          ? {
                              ...current,
                              permission,
                            }
                          : current,
                      );
                      setPrivilegePlan(null);
                    }}
                    className="mt-1.5 h-9 w-full rounded-xl border border-warning/30 bg-card px-3 text-xs outline-none focus:border-warning/30"
                  >
                    <option value="inherit">未单独设置</option>
                    <option value="none">禁止访问</option>
                    <option value="read">只读</option>
                    <option value="readWrite">读写</option>
                  </select>
                </label>
              </div>

              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void previewPrivilegeChange()}
                  disabled={privilegePlanning}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-warning px-4 text-xs font-medium text-primary-foreground transition hover:bg-warning disabled:opacity-50"
                >
                  {privilegePlanning && (
                    <Loader2Icon className="size-3.5 animate-spin" />
                  )}
                  {privilegePlanning ? "正在预览…" : "预览权限变更"}
                </button>
                <span className="text-[12px] text-muted-foreground">
                  预览不会修改系统配置或文件内容
                </span>
              </div>

              {privilegePlan && (
                <div className="mt-4 rounded-xl border border-warning/30 bg-card p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <strong className="block text-xs text-foreground">
                        {privilegePlan.operation === "none"
                          ? "当前已经符合期望状态"
                          : `将更新${privilegePlan.principal.type === "user" ? "用户" : "用户组"} ${privilegePlan.principal.name} 的访问权限`}
                      </strong>
                      <span className="mt-1 block text-[12px] text-muted-foreground">
                        {privilegePlan.safety.filesystemAcl ===
                        "accessAndDefaultOnly"
                          ? "只更新共享根目录的访问/默认 ACL；不递归修改已有文件权限"
                          : "只更新共享配置权限；文件系统 ACL 与现有文件权限保持不变"}
                      </span>
                    </div>
                    {privilegePlan.requiresApproval && (
                      <button
                        type="button"
                        onClick={() => setPrivilegeApprovalOpen(true)}
                        className="h-8 shrink-0 rounded-lg bg-warning px-3 text-[12px] font-medium text-primary-foreground hover:bg-warning"
                      >
                        管理员确认并应用权限
                      </button>
                    )}
                  </div>
                  {privilegePlan.changes.map((change) => (
                    <div
                      key={change.field}
                      className="mt-2 grid grid-cols-[90px_1fr_auto_1fr] items-center gap-2 rounded-lg bg-background px-2.5 py-2 text-[12px] text-muted-foreground"
                    >
                      <span className="font-medium text-foreground">
                        共享访问
                      </span>
                      <span>{permissionLabel[change.before]}</span>
                      <span>→</span>
                      <span className="font-medium text-warning">
                        {permissionLabel[change.after]}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
    </>
  );
}
