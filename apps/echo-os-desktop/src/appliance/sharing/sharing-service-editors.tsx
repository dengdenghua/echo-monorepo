import {
  Loader2Icon,
} from "lucide-react";
import type {
  OmvDlnaDesiredState,
  OmvSharingOverview,
  OmvSmbDesiredState,
  OmvWebDavStatus,
} from "@/appliance/omv";
import {
  GIB_BYTES,
  smbFieldLabel,
  smbBooleanFields,
  planValue,
} from "@/appliance/sharing/sharing-helpers";
import type { SharingProtocolState } from "@/appliance/sharing/use-sharing-protocol-state";

export function SharingServiceEditors({
  overview,
  webdav,
  protocols,
}: {
  overview: OmvSharingOverview;
  webdav: OmvWebDavStatus | null;
  protocols: SharingProtocolState;
}) {
  const {
    editingFolder,
    setEditingFolder,
    desired,
    setDesired,
    plan,
    setPlan,
    planning,
    setApprovalOpen,
    editingTimeMachineFolder,
    setEditingTimeMachineFolder,
    timeMachineDesired,
    setTimeMachineDesired,
    timeMachinePlan,
    setTimeMachinePlan,
    timeMachinePlanning,
    setTimeMachineApprovalOpen,
    editingDlnaFolder,
    setEditingDlnaFolder,
    dlnaDesired,
    setDlnaDesired,
    dlnaPlan,
    setDlnaPlan,
    dlnaPlanning,
    setDlnaApprovalOpen,
    webdavDesired,
    setWebDavDesired,
    webdavPlan,
    setWebDavPlan,
    webdavPlanning,
    setWebDavApprovalOpen,
    previewSmbChange,
    updateDesired,
    updateTimeMachineDesired,
    previewTimeMachineChange,
    updateDlnaDesired,
    previewDlnaChange,
    previewWebDavChange,
    nativeSmb,
  } = protocols;
  return (
    <>
          {webdavDesired && (
            <section className="mt-4 rounded-2xl border border-core/30 bg-core/10 p-5 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-semibold">
                    WebDAV 网关期望状态
                  </h2>
                  <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
                    默认关闭。启用后只通过 HTTPS 发布已登记、且当前账号 ACL
                    可读的共享；不会复用 NAS 系统密码，也不会开放明文端口。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setWebDavDesired(null);
                    setWebDavPlan(null);
                  }}
                  className="shrink-0 whitespace-nowrap text-xs text-muted-foreground hover:text-foreground"
                >
                  关闭
                </button>
              </div>
              <label className="mt-4 flex items-center gap-2 rounded-xl border border-core/30 bg-card px-3 py-2.5 text-xs text-foreground">
                <input
                  type="checkbox"
                  checked={webdavDesired.enabled}
                  onChange={(event) => {
                    setWebDavDesired({
                      ...webdavDesired,
                      enabled: event.currentTarget.checked,
                    });
                    setWebDavPlan(null);
                  }}
                  className="size-3.5 rounded border-border"
                />
                启用经认证的 WebDAV TLS 网关
              </label>
              <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
                当前已登记 {webdav?.registeredShareCount ?? 0}{" "}
                个共享。停用会撤销 rclone、SFTP chroot、刷新 watcher 和现有 bind
                mount，不删除任何文件。
              </p>
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void previewWebDavChange()}
                  disabled={webdavPlanning}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-medium text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
                >
                  {webdavPlanning && (
                    <Loader2Icon className="size-3.5 animate-spin" />
                  )}
                  {webdavPlanning ? "正在预览…" : "预览 WebDAV 变更"}
                </button>
                <span className="text-[12px] text-muted-foreground">
                  预览不会启动或停止服务
                </span>
              </div>
              {webdavPlan && (
                <div className="mt-4 rounded-xl border border-core/30 bg-card p-3">
                  <div className="flex items-center justify-between gap-3">
                    <strong className="text-xs text-foreground">
                      {webdavPlan.operation === "enable"
                        ? `将通过 WebDAV 发布 ${webdavPlan.publishedShareCount} 个已挂载共享`
                        : webdavPlan.operation === "disable"
                          ? "将停用 WebDAV（数据保留）"
                          : "当前已经符合期望状态"}
                    </strong>
                    {webdavPlan.requiresApproval && (
                      <button
                        type="button"
                        onClick={() => setWebDavApprovalOpen(true)}
                        className="h-8 rounded-lg bg-warning px-3 text-[12px] font-medium text-primary-foreground hover:bg-warning"
                      >
                        管理员确认并应用
                      </button>
                    )}
                  </div>
                  {webdavPlan.changes.map((change) => (
                    <div
                      key={change.field}
                      className="mt-2 grid grid-cols-[90px_1fr_auto_1fr] items-center gap-2 rounded-lg bg-background px-2.5 py-2 text-[12px] text-muted-foreground"
                    >
                      <span className="font-medium text-foreground">启用</span>
                      <span>{planValue(change.before)}</span>
                      <span>→</span>
                      <span className="font-medium text-core">
                        {planValue(change.after)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {editingFolder && desired && (
            <section className="mt-4 rounded-2xl border border-core/30 bg-core/10 p-5 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-semibold">
                    SMB 期望状态 · {editingFolder.name}
                  </h2>
                  <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
                    只管理简单私有规则；访客、ACL、用户和高级 Samba
                    选项不会被开放。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingFolder(null);
                    setDesired(null);
                    setPlan(null);
                  }}
                  className="shrink-0 whitespace-nowrap text-xs text-muted-foreground hover:text-foreground"
                >
                  关闭
                </button>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {smbBooleanFields.map(({ field, label }) => (
                  <label
                    key={field}
                    className="flex items-center gap-2 rounded-xl border border-core/30 bg-card px-3 py-2.5 text-xs text-foreground"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(
                        desired[field as keyof OmvSmbDesiredState],
                      )}
                      onChange={(event) =>
                        updateDesired({ [field]: event.currentTarget.checked })
                      }
                      disabled={
                        nativeSmb &&
                        (field === "browseable" || field === "recycleBin")
                      }
                      className="size-3.5 rounded border-border"
                    />
                    {label}
                  </label>
                ))}
              </div>
              {nativeSmb && (
                <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
                  原生 usershare 固定为可发现；回收站由文件面管理，当前不在 SMB
                  写面内。
                </p>
              )}
              <label className="mt-3 block text-xs font-medium text-muted-foreground">
                备注
                <input
                  value={desired.comment}
                  maxLength={512}
                  onChange={(event) =>
                    updateDesired({ comment: event.currentTarget.value })
                  }
                  className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                  placeholder="这个共享用于什么"
                />
              </label>
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void previewSmbChange()}
                  disabled={planning}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-medium text-primary-foreground transition hover:bg-primary disabled:opacity-50"
                >
                  {planning && (
                    <Loader2Icon className="size-3.5 animate-spin" />
                  )}
                  {planning ? "正在预览…" : "预览变更"}
                </button>
                <span className="text-[12px] text-muted-foreground">
                  预览不会修改系统配置
                </span>
              </div>

              {plan && (
                <div className="mt-4 rounded-xl border border-core/30 bg-card p-3">
                  <div className="flex items-center justify-between gap-3">
                    <strong className="text-xs text-foreground">
                      {plan.operation === "create"
                        ? "将创建 SMB 规则"
                        : plan.operation === "update"
                          ? "将更新 SMB 规则"
                          : plan.operation === "remove"
                            ? "将停用 SMB 规则"
                            : "当前已经符合期望状态"}
                    </strong>
                    {plan.requiresApproval && (
                      <button
                        type="button"
                        onClick={() => setApprovalOpen(true)}
                        className="h-8 rounded-lg bg-warning px-3 text-[12px] font-medium text-primary-foreground hover:bg-warning"
                      >
                        管理员确认并应用
                      </button>
                    )}
                  </div>
                  {plan.changes.length > 0 && (
                    <div className="mt-2 space-y-1.5">
                      {plan.changes.map((change) => (
                        <div
                          key={change.field}
                          className="grid grid-cols-[90px_1fr_auto_1fr] items-center gap-2 rounded-lg bg-background px-2.5 py-2 text-[12px] text-muted-foreground"
                        >
                          <span className="font-medium text-foreground">
                            {smbFieldLabel[change.field]}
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
                  )}
                </div>
              )}
            </section>
          )}

          {editingTimeMachineFolder && timeMachineDesired && (
            <section className="mt-4 rounded-2xl border border-core/30 bg-core/10 p-5 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-semibold">
                    Time Machine 备份目的地 · {editingTimeMachineFolder.name}
                  </h2>
                  <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
                    仅供一位 NAS 成员通过 SMB3
                    访问；首次启用必须是空的专用目录。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingTimeMachineFolder(null);
                    setTimeMachineDesired(null);
                    setTimeMachinePlan(null);
                  }}
                  className="shrink-0 whitespace-nowrap text-xs text-muted-foreground hover:text-foreground"
                >
                  关闭
                </button>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <label className="flex items-center gap-2 rounded-xl border border-core/30 bg-card px-3 py-2.5 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={timeMachineDesired.enabled}
                    onChange={(event) =>
                      updateTimeMachineDesired({
                        enabled: event.currentTarget.checked,
                      })
                    }
                    className="size-3.5 rounded border-border"
                  />
                  启用 Time Machine
                </label>
                <label className="text-xs font-medium text-muted-foreground">
                  备份所有者
                  <select
                    value={timeMachineDesired.owner}
                    onChange={(event) =>
                      updateTimeMachineDesired({
                        owner: event.currentTarget.value,
                      })
                    }
                    disabled={!timeMachineDesired.enabled}
                    className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30 disabled:opacity-60"
                  >
                    {overview?.users.map((user) => (
                      <option key={user.name} value={user.name}>
                        {user.comment || user.name} ({user.name})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-medium text-muted-foreground">
                  最大备份空间 (GiB)
                  <input
                    type="number"
                    min={64}
                    max={1024 ** 2}
                    step={1}
                    value={timeMachineDesired.maximumBytes / GIB_BYTES}
                    onChange={(event) =>
                      updateTimeMachineDesired({
                        maximumBytes:
                          Number(event.currentTarget.value) * GIB_BYTES,
                      })
                    }
                    disabled={!timeMachineDesired.enabled}
                    className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30 disabled:opacity-60"
                  />
                </label>
              </div>
              <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
                空间上限由 Samba 按 sparsebundle
                大小估算；请不要在这个目录中存放其他文件。停用只移除共享，不删除备份。
              </p>
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void previewTimeMachineChange()}
                  disabled={
                    timeMachinePlanning ||
                    (timeMachineDesired.enabled &&
                      (!timeMachineDesired.owner ||
                        timeMachineDesired.maximumBytes < 64 * GIB_BYTES ||
                        timeMachineDesired.maximumBytes >
                          1024 ** 2 * GIB_BYTES ||
                        timeMachineDesired.maximumBytes % GIB_BYTES !== 0))
                  }
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-medium text-primary-foreground transition hover:bg-primary disabled:opacity-50"
                >
                  {timeMachinePlanning && (
                    <Loader2Icon className="size-3.5 animate-spin" />
                  )}
                  {timeMachinePlanning ? "正在预览…" : "预览 Time Machine 变更"}
                </button>
                <span className="text-[12px] text-muted-foreground">
                  预览不会修改 Samba
                </span>
              </div>
              {timeMachinePlan && (
                <div className="mt-4 rounded-xl border border-core/30 bg-card p-3">
                  <div className="flex items-center justify-between gap-3">
                    <strong className="text-xs text-foreground">
                      {timeMachinePlan.operation === "create"
                        ? "将创建 Time Machine 目的地"
                        : timeMachinePlan.operation === "update"
                          ? "将更新 Time Machine 目的地"
                          : timeMachinePlan.operation === "remove"
                            ? "将停用 Time Machine（备份保留）"
                            : "当前已经符合期望状态"}
                    </strong>
                    {timeMachinePlan.requiresApproval && (
                      <button
                        type="button"
                        onClick={() => setTimeMachineApprovalOpen(true)}
                        className="h-8 rounded-lg bg-warning px-3 text-[12px] font-medium text-primary-foreground hover:bg-warning"
                      >
                        管理员确认并应用
                      </button>
                    )}
                  </div>
                  {timeMachinePlan.changes.map((change) => (
                    <div
                      key={change.field}
                      className="mt-2 grid grid-cols-[90px_1fr_auto_1fr] items-center gap-2 rounded-lg bg-background px-2.5 py-2 text-[12px] text-muted-foreground"
                    >
                      <span className="font-medium text-foreground">
                        {change.field === "enabled"
                          ? "启用"
                          : change.field === "owner"
                            ? "所有者"
                            : "空间上限"}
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
              )}
            </section>
          )}

          {editingDlnaFolder && dlnaDesired && (
            <section className="mt-4 rounded-2xl border border-warning/30 bg-warning/10 p-5 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-semibold">
                    DLNA 媒体目录 · {editingDlnaFolder.name}
                  </h2>
                  <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
                    仅把选中的共享目录以只读方式发布到私有 IPv4
                    局域网；不会开放写入、任意路径或自定义端口。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingDlnaFolder(null);
                    setDlnaDesired(null);
                    setDlnaPlan(null);
                  }}
                  className="shrink-0 whitespace-nowrap text-xs text-muted-foreground hover:text-foreground"
                >
                  关闭
                </button>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <label className="flex items-center gap-2 rounded-xl border border-warning/30 bg-card px-3 py-2.5 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={dlnaDesired.enabled}
                    onChange={(event) =>
                      updateDlnaDesired({
                        enabled: event.currentTarget.checked,
                      })
                    }
                    className="size-3.5 rounded border-border"
                  />
                  启用 DLNA 只读发布
                </label>
                <label className="text-xs font-medium text-muted-foreground">
                  媒体类型
                  <select
                    aria-label="DLNA 媒体类型"
                    value={dlnaDesired.mediaType}
                    onChange={(event) =>
                      updateDlnaDesired({
                        mediaType: event.currentTarget
                          .value as OmvDlnaDesiredState["mediaType"],
                      })
                    }
                    disabled={!dlnaDesired.enabled}
                    className="mt-1.5 h-9 w-full rounded-xl border border-warning/30 bg-card px-3 text-xs outline-none focus:border-warning/30 disabled:opacity-60"
                  >
                    <option value="all">全部媒体</option>
                    <option value="audio">仅音频</option>
                    <option value="video">仅视频</option>
                    <option value="pictures">仅图片</option>
                  </select>
                </label>
              </div>
              <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
                ReadyMedia 使用固定 TCP 8200 / UDP
                1900；停用只撤销服务、只读挂载和防火墙规则，不删除媒体文件。
              </p>
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void previewDlnaChange()}
                  disabled={dlnaPlanning}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-warning px-4 text-xs font-medium text-primary-foreground transition hover:bg-warning disabled:opacity-50"
                >
                  {dlnaPlanning && (
                    <Loader2Icon className="size-3.5 animate-spin" />
                  )}
                  {dlnaPlanning ? "正在预览…" : "预览 DLNA 变更"}
                </button>
                <span className="text-[12px] text-muted-foreground">
                  预览不会启动服务
                </span>
              </div>
              {dlnaPlan && (
                <div className="mt-4 rounded-xl border border-warning/30 bg-card p-3">
                  <div className="flex items-center justify-between gap-3">
                    <strong className="text-xs text-foreground">
                      {dlnaPlan.operation === "create"
                        ? "将发布 DLNA 媒体目录"
                        : dlnaPlan.operation === "update"
                          ? "将更新 DLNA 媒体类型"
                          : dlnaPlan.operation === "remove"
                            ? "将停用 DLNA（媒体保留）"
                            : "当前已经符合期望状态"}
                    </strong>
                    {dlnaPlan.requiresApproval && (
                      <button
                        type="button"
                        onClick={() => setDlnaApprovalOpen(true)}
                        className="h-8 rounded-lg bg-warning px-3 text-[12px] font-medium text-primary-foreground hover:bg-warning"
                      >
                        管理员确认并应用
                      </button>
                    )}
                  </div>
                  {dlnaPlan.changes.map((change) => (
                    <div
                      key={change.field}
                      className="mt-2 grid grid-cols-[90px_1fr_auto_1fr] items-center gap-2 rounded-lg bg-background px-2.5 py-2 text-[12px] text-muted-foreground"
                    >
                      <span className="font-medium text-foreground">
                        {change.field === "enabled" ? "启用" : "媒体类型"}
                      </span>
                      <span className="truncate">
                        {planValue(change.before)}
                      </span>
                      <span>→</span>
                      <span className="truncate font-medium text-warning">
                        {planValue(change.after)}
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
