import {
  ExternalLinkIcon,
  ServerIcon,
} from "lucide-react";
import type {
  OmvDlnaStatus,
  OmvSharingOverview,
  OmvTimeMachineStatus,
  OmvWebDavStatus,
} from "@/appliance/omv";
import {
  quotaLimitLabel,
} from "@/appliance/sharing/sharing-helpers";

export function SharingOverviewCards({
  overview,
  timeMachine,
  dlna,
  webdav,
  beginWebDavControl,
}: {
  overview: OmvSharingOverview;
  timeMachine: OmvTimeMachineStatus | null;
  dlna: OmvDlnaStatus | null;
  webdav: OmvWebDavStatus | null;
  beginWebDavControl: () => void;
}) {

  return (
    <>
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
            {[
              {
                name: "SMB",
                enabled: overview.smb.enabled,
                count: overview.smb.shares.length,
              },
              {
                name: "NFS",
                enabled: overview.nfs.enabled,
                count: overview.nfs.shares.length,
              },
              ...(timeMachine
                ? [
                    {
                      name: "Time Machine",
                      enabled: timeMachine.enabled,
                      count: timeMachine.shares.length,
                    },
                  ]
                : []),
              ...(dlna
                ? [
                    {
                      name: "DLNA",
                      enabled: dlna.enabled && dlna.active,
                      count: dlna.shares.length,
                    },
                  ]
                : []),
              ...(webdav
                ? [
                    {
                      name: "WebDAV",
                      enabled: webdav.enabled && webdav.active,
                      count: webdav.publishedShares.length,
                    },
                  ]
                : []),
            ].map((service) => (
              <section
                key={service.name}
                className="rounded-2xl border border-border bg-card p-4 shadow-sm"
              >
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold">
                    <ServerIcon className="size-4 text-core" />
                    {service.name}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[12px] font-medium ${
                      service.enabled
                        ? "bg-core/10 text-core"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {service.enabled ? "已启用" : "未启用"}
                  </span>
                </div>
                <p className="mt-3 text-2xl font-semibold text-foreground">
                  {service.count}
                  <span className="ml-1 text-xs font-normal text-muted-foreground">
                    个共享规则
                  </span>
                </p>
              </section>
            ))}
          </div>

          <section className="mt-4 rounded-2xl border border-border bg-card p-5 shadow-sm">
            <div className="mb-3">
              <h2 className="text-[15px] font-semibold">共享协议规则</h2>
              <p className="mt-0.5 text-[12px] text-muted-foreground">
                只显示允许的连接范围和访问方式，不返回密码或额外配置字段
              </p>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
              <div className="rounded-xl border border-border bg-background p-3">
                <strong className="inline-flex items-center gap-1.5 text-xs text-foreground">
                  <ServerIcon className="size-3.5 text-core" />
                  SMB
                </strong>
                <div className="mt-2 space-y-1.5">
                  {overview.smb.shares.map((share) => (
                    <div
                      key={share.uuid}
                      className="rounded-lg bg-card px-2.5 py-2 text-[12px] text-muted-foreground ring-1 ring-border"
                    >
                      <span className="block truncate font-medium text-foreground">
                        {share.sharedFolderName || "未命名共享"}
                      </span>
                      <span>
                        {share.enabled ? "已启用" : "已停用"} ·{" "}
                        {share.readOnly ? "只读" : "读写"} · 访客{" "}
                        {share.guest === "no" ? "关闭" : share.guest || "继承"}
                      </span>
                    </div>
                  ))}
                  {overview.smb.shares.length === 0 && (
                    <span className="text-[12px] text-muted-foreground">
                      没有 SMB 共享规则
                    </span>
                  )}
                </div>
              </div>
              <div className="rounded-xl border border-border bg-background p-3">
                <strong className="inline-flex items-center gap-1.5 text-xs text-foreground">
                  <ServerIcon className="size-3.5 text-core" />
                  NFS
                </strong>
                <div className="mt-2 space-y-1.5">
                  {overview.nfs.shares.map((share) => (
                    <div
                      key={share.uuid}
                      className="rounded-lg bg-card px-2.5 py-2 text-[12px] text-muted-foreground ring-1 ring-border"
                    >
                      <span className="block truncate font-medium text-foreground">
                        {share.sharedFolderName || "未命名共享"}
                      </span>
                      <span className="block truncate">
                        客户端 {share.client || "未指定"} ·{" "}
                        {share.options || "默认选项"}
                      </span>
                    </div>
                  ))}
                  {overview.nfs.shares.length === 0 && (
                    <span className="text-[12px] text-muted-foreground">
                      没有 NFS 共享规则
                    </span>
                  )}
                </div>
              </div>
              {timeMachine && (
                <div className="rounded-xl border border-core/30 bg-core/10 p-3">
                  <strong className="inline-flex items-center gap-1.5 text-xs text-core">
                    <ServerIcon className="size-3.5 text-core" />
                    Time Machine
                  </strong>
                  <div className="mt-2 space-y-1.5">
                    {timeMachine.shares.map((share) => (
                      <div
                        key={share.sharedFolderRef}
                        className="rounded-lg bg-card px-2.5 py-2 text-[12px] text-muted-foreground ring-1 ring-core/30"
                      >
                        <span className="block truncate font-medium text-foreground">
                          {share.name}
                        </span>
                        <span>
                          {share.owner} · {quotaLimitLabel(share.maximumBytes)}{" "}
                          · {share.status}
                        </span>
                      </div>
                    ))}
                    {timeMachine.shares.length === 0 && (
                      <span className="text-[12px] text-muted-foreground">
                        没有 Time Machine 备份目的地
                      </span>
                    )}
                  </div>
                </div>
              )}
              {dlna && (
                <div className="rounded-xl border border-warning/30 bg-warning/10 p-3">
                  <strong className="inline-flex items-center gap-1.5 text-xs text-warning">
                    <ServerIcon className="size-3.5 text-warning" />
                    DLNA（只读）
                  </strong>
                  <div className="mt-2 space-y-1.5">
                    {dlna.shares.map((share) => (
                      <div
                        key={share.sharedFolderRef}
                        className="rounded-lg bg-card px-2.5 py-2 text-[12px] text-muted-foreground ring-1 ring-warning/30"
                      >
                        <span className="block truncate font-medium text-foreground">
                          {share.name}
                        </span>
                        <span>
                          {share.mediaType === "all"
                            ? "全部媒体"
                            : share.mediaType === "audio"
                              ? "仅音频"
                              : share.mediaType === "video"
                                ? "仅视频"
                                : "仅图片"}{" "}
                          · {share.status}
                        </span>
                      </div>
                    ))}
                    {dlna.shares.length === 0 && (
                      <span className="text-[12px] text-muted-foreground">
                        没有 DLNA 媒体目录
                      </span>
                    )}
                  </div>
                </div>
              )}
              {webdav && (
                <div className="rounded-xl border border-core/30 bg-core/10 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="inline-flex items-center gap-1.5 text-xs text-core">
                      <ServerIcon className="size-3.5 text-core" />
                      WebDAV（TLS）
                    </strong>
                    <button
                      type="button"
                      onClick={beginWebDavControl}
                      className="rounded-lg bg-primary px-2 py-1 text-[12px] font-medium text-primary-foreground hover:bg-primary/90"
                    >
                      配置
                    </button>
                  </div>
                  <div className="mt-2 space-y-1.5 text-[12px] text-muted-foreground">
                    <span className="block font-medium text-foreground">
                      {webdav.enabled && webdav.active
                        ? `已发布 ${webdav.publishedShares.length} 个 ACL 可读共享`
                        : "默认关闭，未发布共享"}
                    </span>
                    <span className="block">入口 {webdav.endpoint}</span>
                    <a
                      href={webdav.certificateEndpoint}
                      download="echo-os-device.crt"
                      className="inline-flex items-center gap-1 text-core hover:text-core"
                    >
                      下载设备证书
                      <ExternalLinkIcon className="size-3" />
                    </a>
                  </div>
                </div>
              )}
            </div>
          </section>
    </>
  );
}
