import type { ReactNode } from "react";
import {
  ActivityIcon,
  CpuIcon,
  ExternalLinkIcon,
  HardDriveIcon,
  Loader2Icon,
  LockKeyholeIcon,
  NetworkIcon,
  RefreshCwIcon,
  ServerIcon,
  UnplugIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";

import type { HubApp, HubAppDetailResponse } from "@/appliance/hub";
import { cn } from "@/lib/utils";
import { HubDeviceAppIcon } from "./hub-panel-icons";
import {
  INCIDENT_LABELS,
  appArchitectures,
  appPublicPorts,
  appStatus,
  appStorageRows,
  architectureLabel,
  formatMemoryLimit,
  formatStorageBytes,
  publicService,
  runtimeServiceState,
  runtimeStatus,
  serviceSummary,
  usesHostLan,
} from "./hub-panel-types";

export function DetailSection({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-3 border-t border-border py-5 sm:grid-cols-[132px_minmax(0,1fr)]">
      <h3 className="flex items-center gap-2 text-[12px] font-semibold text-muted-foreground">
        <Icon className="size-3.5" />
        {title}
      </h3>
      <div className="min-w-0 text-[12px] leading-5 text-muted-foreground">
        {children}
      </div>
    </section>
  );
}

export function AppDetailSheet({
  target,
  detail,
  loading,
  error,
  planning,
  onClose,
  onRetry,
  onStart,
  onStop,
  onRestart,
}: {
  target: HubApp | null;
  detail: HubAppDetailResponse | null;
  loading: boolean;
  error: string | null;
  planning: boolean;
  onClose: () => void;
  onRetry: () => void;
  onStart: (app: HubApp) => void;
  onStop: (app: HubApp) => void;
  onRestart: (app: HubApp) => void;
}) {
  if (!target) return null;
  const app = detail?.app ?? target;
  const preflight = detail?.resourcePreflight;
  const appRuntime = detail?.appRuntime;
  const diagnostics = detail?.diagnostics;
  const status = appStatus(app);
  const ports =
    preflight?.network.ports ??
    appPublicPorts(app).map((port) => ({
      ...port,
      status: "available" as const,
    }));
  const storage = appStorageRows(app);
  const hostLan = usesHostLan(app);
  const providers = app.bundle?.providers ?? [];
  const architectures = appArchitectures(app);
  const currentArchitecture = detail?.architecture;
  const compatible = currentArchitecture
    ? architectures.includes(currentArchitecture)
    : null;
  const imageCount = app.package ? 1 : (app.bundle?.services.length ?? 0);
  const publicAppService = publicService(app);
  const revealOnceSecrets =
    app.bundle?.secrets.filter((secret) => secret.revealOnce).length ?? 0;
  const snapshotCount =
    preflight?.storage.snapshotVolumes ??
    app.bundle?.volumes.filter((volume) => volume.snapshotOnUpdate).length ??
    0;

  return (
    <div
      data-desktop-interactive
      className="fixed inset-0 z-[128] flex justify-end bg-scrim/24 p-2 backdrop-blur-[3px] sm:p-3"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`${app.nameZh} 应用详情`}
        aria-busy={loading}
        className="flex h-full w-[min(570px,100%)] flex-col overflow-hidden rounded-[26px] border border-border bg-card/96 text-foreground shadow-[var(--echo-shadow-window)] backdrop-blur-3xl"
      >
        <header className="flex h-14 shrink-0 items-center border-b border-border px-5">
          <span className="text-[12px] font-semibold text-muted-foreground">
            应用详情
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭应用详情"
            className="ml-auto grid size-8 place-items-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground"
          >
            <XIcon className="size-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-7 pt-6 sm:px-7">
          <div className="flex items-start gap-4">
            <HubDeviceAppIcon app={app} className="size-16" />
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-semibold tracking-tight text-foreground">
                  {app.nameZh}
                </h2>
                <span
                  className={cn(
                    "rounded-full px-2.5 py-1 text-[12px] font-semibold",
                    status.className,
                  )}
                >
                  {status.label}
                </span>
              </div>
              <p className="mt-0.5 text-[12px] text-muted-foreground">
                {app.name} · v{app.version}
              </p>
              <p className="mt-3 text-[13px] leading-5 text-muted-foreground">
                {app.summary}
              </p>
            </div>
          </div>

          {loading && !detail ? (
            <div className="grid min-h-56 place-items-center text-sm text-muted-foreground">
              <span className="flex items-center gap-2">
                <Loader2Icon className="size-4 animate-spin" />
                正在核对安装范围…
              </span>
            </div>
          ) : error ? (
            <div className="grid min-h-56 place-items-center text-center">
              <div>
                <UnplugIcon className="mx-auto size-7 text-muted-foreground" />
                <p className="mt-3 text-sm font-medium text-foreground">
                  {error}
                </p>
                <button
                  type="button"
                  onClick={onRetry}
                  className="mt-4 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
                >
                  重新读取
                </button>
              </div>
            </div>
          ) : detail ? (
            <div className="mt-7">
              {app.installation.installed && appRuntime && (
                <DetailSection icon={ActivityIcon} title="运行健康">
                  {(() => {
                    const health = runtimeStatus(appRuntime);
                    const summary = appRuntime.summary;
                    return (
                      <>
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={cn(
                              "rounded-full px-2.5 py-1 text-[12px] font-semibold",
                              health.className,
                            )}
                          >
                            {health.label}
                          </span>
                          <span className="font-medium text-foreground">
                            {health.description}
                          </span>
                        </div>
                        {appRuntime.status === "unavailable" ? (
                          <p className="mt-2 text-muted-foreground">
                            Echo
                            已停止读取更深层信息；原始日志、环境变量、挂载路径和网络地址不会显示在商城中。
                          </p>
                        ) : (
                          <>
                            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                              <div className="rounded-xl bg-background px-3 py-2">
                                <p className="text-[12px] text-muted-foreground">
                                  服务
                                </p>
                                <p className="mt-0.5 font-semibold text-foreground">
                                  {summary.runningServices}/
                                  {summary.serviceCount}
                                </p>
                              </div>
                              <div className="rounded-xl bg-background px-3 py-2">
                                <p className="text-[12px] text-muted-foreground">
                                  CPU
                                </p>
                                <p className="mt-0.5 font-semibold text-foreground">
                                  {summary.cpuPercent === null
                                    ? "—"
                                    : `${summary.cpuPercent.toFixed(1)}%`}
                                </p>
                              </div>
                              <div className="rounded-xl bg-background px-3 py-2">
                                <p className="text-[12px] text-muted-foreground">
                                  内存
                                </p>
                                <p className="mt-0.5 font-semibold text-foreground">
                                  {summary.memoryUsageBytes === null
                                    ? "—"
                                    : formatStorageBytes(
                                        summary.memoryUsageBytes,
                                      )}
                                </p>
                              </div>
                              <div className="rounded-xl bg-background px-3 py-2">
                                <p className="text-[12px] text-muted-foreground">
                                  进程
                                </p>
                                <p className="mt-0.5 font-semibold text-foreground">
                                  {summary.pids ?? "—"}
                                </p>
                              </div>
                            </div>
                            {appRuntime.services.length > 1 && (
                              <ul className="mt-3 space-y-1.5">
                                {appRuntime.services.map((service) => (
                                  <li
                                    key={service.id}
                                    className="flex items-center justify-between gap-3 rounded-lg bg-background/70 px-3 py-1.5"
                                  >
                                    <span className="truncate text-muted-foreground">
                                      {service.id}
                                      {service.public ? " · 对外服务" : ""}
                                    </span>
                                    <span
                                      className={cn(
                                        "shrink-0 text-[12px] font-semibold",
                                        runtimeServiceState(service) === "异常"
                                          ? "text-breach"
                                          : service.state === "running"
                                            ? "text-core"
                                            : "text-warning",
                                      )}
                                    >
                                      {runtimeServiceState(service)}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            )}
                            {diagnostics &&
                              diagnostics.incidents.length > 0 && (
                                <ul className="mt-3 space-y-1.5">
                                  {diagnostics.incidents.map(
                                    (incident, index) => (
                                      <li
                                        key={`${incident.serviceId}-${incident.code}-${index}`}
                                        className={cn(
                                          "rounded-xl px-3 py-2",
                                          incident.severity === "warning"
                                            ? "bg-warning/10 text-warning"
                                            : "bg-breach/10 text-breach",
                                        )}
                                      >
                                        <p className="font-semibold">
                                          {INCIDENT_LABELS[incident.code]}
                                        </p>
                                        <p className="mt-0.5 text-[12px] opacity-75">
                                          {incident.serviceId} ·
                                          {incident.recovery === "restart"
                                            ? " 可执行安全重启"
                                            : " 需要先在 Docker 管理页确认状态"}
                                        </p>
                                      </li>
                                    ),
                                  )}
                                </ul>
                              )}
                            {summary.restartCount > 0 && (
                              <p className="mt-2 text-[12px] text-warning">
                                {`受管服务累计重启 ${summary.restartCount} 次；若持续增加，建议检查应用状态。`}
                              </p>
                            )}
                            <p className="mt-2 text-[12px] text-muted-foreground">
                              仅显示容器健康与聚合资源；不读取应用内容和原始日志。
                            </p>
                            <div className="mt-3 flex flex-wrap gap-2">
                              {appRuntime.status === "stopped" ? (
                                <button
                                  type="button"
                                  disabled={planning}
                                  onClick={() => onStart(app)}
                                  className="rounded-full bg-primary px-3.5 py-2 text-[12px] font-semibold text-primary-foreground transition hover:bg-primary disabled:opacity-50"
                                >
                                  启动全部服务
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    disabled={planning}
                                    onClick={() => onRestart(app)}
                                    className="rounded-full bg-primary px-3.5 py-2 text-[12px] font-semibold text-primary-foreground transition hover:bg-primary disabled:opacity-50"
                                  >
                                    安全重启
                                  </button>
                                  <button
                                    type="button"
                                    disabled={planning}
                                    onClick={() => onStop(app)}
                                    className="rounded-full bg-muted px-3.5 py-2 text-[12px] font-semibold text-muted-foreground transition hover:bg-muted disabled:opacity-50"
                                  >
                                    停止全部服务
                                  </button>
                                </>
                              )}
                            </div>
                          </>
                        )}
                      </>
                    );
                  })()}
                </DetailSection>
              )}
              <DetailSection icon={CpuIcon} title="设备兼容">
                <p className="font-medium text-foreground">
                  {architectures.length
                    ? architectures.map(architectureLabel).join("、")
                    : "安装合同尚未发布"}
                </p>
                {currentArchitecture && (
                  <p className="mt-1 text-muted-foreground">
                    当前设备：{architectureLabel(currentArchitecture)} ·{" "}
                    {compatible ? "已兼容" : "暂不兼容"}
                  </p>
                )}
                <p className="mt-1 text-muted-foreground">
                  {serviceSummary(app)}
                </p>
                {preflight && preflight.runtime.serviceCount > 0 && (
                  <>
                    <p className="mt-2 font-medium text-foreground">
                      {`运行上限：${formatMemoryLimit(preflight.runtime.memoryLimitMiB)} 内存 · ${preflight.runtime.pidsLimit} 个进程`}
                    </p>
                    <p className="mt-0.5 text-[12px] text-muted-foreground">
                      这是系统强制的合计上限，不代表应用会持续占满。
                    </p>
                  </>
                )}
              </DetailSection>

              <DetailSection icon={NetworkIcon} title="端口与网络">
                <p className="font-medium text-foreground">
                  {hostLan
                    ? "直接接入家庭局域网，用于 mDNS/SSDP 设备发现"
                    : providers.includes("lan-discovery")
                      ? "应用保持隔离，通过受控发现服务接入局域网发现"
                      : "使用隔离网络，只开放下列固定端口"}
                </p>
                {ports.length ? (
                  <ul className="mt-2 space-y-1">
                    {ports.map((port) => (
                      <li
                        key={`${port.host}-${port.container}-${port.protocol}`}
                      >
                        <span className="font-mono font-semibold text-foreground">
                          {port.host}/{port.protocol.toUpperCase()}
                        </span>
                        {!hostLan && port.host !== port.container
                          ? ` → 应用内部 ${port.container}`
                          : " · 设备访问端口"}
                        <span
                          className={cn(
                            "ml-1.5 text-[12px] font-semibold",
                            port.status === "conflict"
                              ? "text-breach"
                              : "text-core",
                          )}
                        >
                          {port.status === "conflict"
                            ? "已被占用"
                            : port.status === "owned"
                              ? "当前应用使用中"
                              : "可用"}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-muted-foreground">
                    不直接公开宿主端口
                  </p>
                )}
                {app.bundle && (
                  <p className="mt-2 text-muted-foreground">
                    仅“{publicAppService?.id ?? app.bundle.publicService}
                    ”服务可对外提供网页，其余数据库、缓存和后台服务不公开端口。
                  </p>
                )}
              </DetailSection>

              <DetailSection icon={HardDriveIcon} title="存储权限">
                {storage.length ? (
                  <ul className="divide-y divide-border">
                    {storage.map((volume) => (
                      <li
                        key={volume.key}
                        className="py-2.5 first:pt-0 last:pb-0"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <span className="font-medium text-foreground">
                            {volume.location}
                          </span>
                          <span
                            className={cn(
                              "text-[12px] font-semibold",
                              volume.access === "只读"
                                ? "text-core"
                                : "text-core",
                            )}
                          >
                            {volume.access}
                          </span>
                        </div>
                        <p className="mt-0.5 break-all font-mono text-[10px] text-muted-foreground">
                          {volume.name} · {volume.target}
                        </p>
                        {volume.snapshotOnUpdate && (
                          <p className="mt-0.5 text-[12px] text-muted-foreground">
                            更新前创建回退快照
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted-foreground">没有请求持久存储目录</p>
                )}
                {preflight?.storage.nasCapacity.status === "observed" &&
                preflight.storage.nasCapacity.freeBytes !== null &&
                preflight.storage.nasCapacity.totalBytes !== null ? (
                  <p className="mt-3 font-medium text-foreground">
                    {`NAS 当前可用 ${formatStorageBytes(
                      preflight.storage.nasCapacity.freeBytes,
                    )}，总容量 ${formatStorageBytes(
                      preflight.storage.nasCapacity.totalBytes,
                    )}`}
                  </p>
                ) : preflight && preflight.storage.nasVolumes > 0 ? (
                  <p className="mt-3 font-medium text-warning">
                    当前无法读取 NAS 剩余容量，未用估算值替代。
                  </p>
                ) : null}
                {preflight && (
                  <div className="mt-3 border-t border-border pt-3">
                    {preflight.storage.imageStorage.status === "sufficient" &&
                    preflight.storage.imageStorage.capacity.freeBytes !==
                      null &&
                    preflight.storage.imageStorage.requiredFreeBytes !==
                      null ? (
                      <p className="font-medium text-core">
                        {`Docker 数据盘可用 ${formatStorageBytes(
                          preflight.storage.imageStorage.capacity.freeBytes,
                        )}，本次保守预留 ${formatStorageBytes(
                          preflight.storage.imageStorage.requiredFreeBytes,
                        )}`}
                      </p>
                    ) : preflight.storage.imageStorage.status ===
                      "insufficient" ? (
                      <p className="font-medium text-breach">
                        Docker 数据盘余量不足，安装已停止。
                      </p>
                    ) : preflight.storage.imageStorage.status === "mismatch" ? (
                      <p className="font-medium text-breach">
                        Docker 数据根与只读观察挂载不一致，安装已停止。
                      </p>
                    ) : (
                      <p className="font-medium text-warning">
                        当前无法核对 Docker 数据盘余量，安装已停止。
                      </p>
                    )}
                    {preflight.storage.imageStorage.downloadBytes !== null && (
                      <p className="mt-1 text-[12px] text-muted-foreground">
                        {`受信 OCI 清单下载量 ${formatStorageBytes(
                          preflight.storage.imageStorage.downloadBytes,
                        )} · ${preflight.storage.imageStorage.blobCount} 个去重分层。解压与元数据空间按“下载量 3 倍或额外 512 MB，取较大值”预留；Docker 拉取仍执行最终校验。`}
                      </p>
                    )}
                  </div>
                )}
              </DetailSection>

              <DetailSection icon={LockKeyholeIcon} title="安全边界">
                <ul className="space-y-1.5">
                  <li>
                    {imageCount
                      ? `固定摘要镜像 ${imageCount} 个，版本内容不可静默漂移`
                      : "固定摘要镜像尚未发布，当前不会开放安装"}
                  </li>
                  <li>移除全部容器 capability，并禁止进程再次提权</li>
                  <li>不挂载 Docker 管理接口、宿主设备或 D-Bus</li>
                  {hostLan && (
                    <li>当前不开放 USB、Bluetooth 或 Zigbee 硬件直通</li>
                  )}
                  {revealOnceSecrets > 0 && (
                    <li>
                      {revealOnceSecrets} 项初始凭据仅在安装完成时显示一次
                    </li>
                  )}
                </ul>
              </DetailSection>

              <DetailSection icon={RefreshCwIcon} title="数据与更新">
                <p className="font-medium text-foreground">
                  卸载只移除受管容器，应用配置和 NAS 文件继续保留。
                </p>
                <p className="mt-1 text-muted-foreground">
                  {snapshotCount > 0
                    ? `更新前会快照 ${snapshotCount} 个配置卷；候选版本验证失败时恢复旧容器。`
                    : "更新复用原数据卷；候选版本验证失败时继续保留旧容器。"}
                </p>
                {app.updateAvailable && app.installation.version && (
                  <p className="mt-2 font-medium text-warning">
                    当前 v{app.installation.version}，可更新至 v{app.version}
                  </p>
                )}
              </DetailSection>

              <DetailSection icon={ServerIcon} title="Echo 验证">
                <p>{app.integrationNote}</p>
                <a
                  href={app.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-flex items-center gap-1.5 font-semibold text-core hover:text-core"
                >
                  查看开源项目主页
                  <ExternalLinkIcon className="size-3.5" />
                </a>
              </DetailSection>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
