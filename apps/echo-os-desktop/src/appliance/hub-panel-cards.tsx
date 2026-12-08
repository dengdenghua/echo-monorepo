import {
  ExternalLinkIcon,
  InfoIcon,
  Loader2Icon,
  PowerIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  Trash2Icon,
} from "lucide-react";

import type { AgentHubAsset } from "@/appliance/agent-assets";
import type { HubApp } from "@/appliance/hub";
import {
  APP_PRESENTATION_LABELS,
  type AppPresentation,
} from "@/core/apps/app-presentation";
import { cn } from "@/lib/utils";
import { HubAgentAssetIcon, HubDeviceAppIcon } from "./hub-panel-icons";
import {
  AGENT_ASSET_LABELS,
  AGENT_PERMISSION_LABELS,
  BLOCKER_LABELS,
  CATEGORY_LABELS,
  appStatus,
  usesHostLan,
} from "./hub-panel-types";

export function AppCard({
  app,
  planning,
  onOpen,
  onStart,
  onStop,
  onRestart,
  onInstall,
  onUpdate,
  onUninstall,
  onDetails,
}: {
  app: HubApp;
  planning: boolean;
  onOpen?: (app: HubApp) => void;
  onStart: (app: HubApp) => void;
  onStop: (app: HubApp) => void;
  onRestart: (app: HubApp) => void;
  onInstall: (app: HubApp) => void;
  onUpdate: (app: HubApp) => void;
  onUninstall: (app: HubApp) => void;
  onDetails: (app: HubApp) => void;
}) {
  const status = appStatus(app);
  const installedVersion = app.installation.version;
  const versionLabel = app.installation.installed
    ? app.updateAvailable && installedVersion
      ? `v${installedVersion} → v${app.version}`
      : installedVersion
        ? `v${installedVersion}`
        : "版本待识别"
    : `v${app.version}`;
  const primaryBlocker = app.installBlockers[0];
  const pendingIntegration = app.integrationStatus === "integration-pending";
  const unavailableAction = pendingIntegration
    ? "接入中"
    : app.installBlockers.includes("DOCKER_RUNTIME_UNAVAILABLE")
      ? "服务离线"
      : "暂不可用";
  return (
    <article className="group flex min-h-[194px] flex-col rounded-[18px] bg-card/66 p-4 shadow-[0_1px_0_rgba(255,255,255,.9),0_10px_30px_rgba(51,65,85,.07)] transition hover:-translate-y-0.5 hover:bg-card/82 hover:shadow-[0_16px_36px_rgba(51,65,85,.12)]">
      <div className="flex items-start gap-3">
        <HubDeviceAppIcon app={app} />
        <div className="min-w-0 flex-1 pt-0.5">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-[15px] font-semibold text-foreground">
              {app.nameZh}
            </h3>
            <span
              className={cn(
                "shrink-0 rounded-full px-2 py-0.5 text-[12px] font-medium",
                status.className,
              )}
            >
              {status.label}
            </span>
            <span className="shrink-0 rounded-full bg-core/10 px-2 py-0.5 text-[12px] font-medium text-core">
              {APP_PRESENTATION_LABELS.standalone}
            </span>
          </div>
          <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
            {app.name}
          </p>
        </div>
      </div>
      <p className="mt-3 line-clamp-2 text-[12px] leading-5 text-muted-foreground">
        {app.summary}
      </p>
      <div className="mt-auto flex items-end justify-between gap-3 pt-3">
        <div className="min-w-0">
          <div className="text-[12px] font-medium text-muted-foreground">
            {versionLabel} ·{" "}
            {usesHostLan(app)
              ? "局域网发现 · 无硬件直通"
              : (CATEGORY_LABELS[app.category] ?? app.category)}
          </div>
          {primaryBlocker && !app.installation.installed && (
            <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
              {pendingIntegration && app.bundle
                ? "多容器合同已锁定"
                : BLOCKER_LABELS[primaryBlocker]}
            </p>
          )}
          {app.installation.installed && (
            <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
              {app.installation.status || "已就绪"}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => onDetails(app)}
            aria-label={`查看 ${app.nameZh} 详情`}
            title="应用详情"
            className="grid size-8 place-items-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-core"
          >
            <InfoIcon className="size-3.5" />
          </button>
          <a
            href={app.sourceUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={`查看 ${app.nameZh} 项目主页`}
            className="grid size-8 place-items-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground"
          >
            <ExternalLinkIcon className="size-3.5" />
          </a>
          {app.installation.installed && app.updateAvailable && (
            <button
              type="button"
              disabled={planning}
              onClick={() => onUpdate(app)}
              className="inline-flex h-8 min-w-[58px] items-center justify-center gap-1.5 rounded-full bg-warning px-3 text-[12px] font-semibold text-primary-foreground shadow-sm transition hover:bg-warning disabled:opacity-60"
            >
              {planning && <Loader2Icon className="size-3 animate-spin" />}
              {planning ? "检查中" : "更新"}
            </button>
          )}
          {app.installation.installed && (
            <button
              type="button"
              disabled={
                planning || (app.installation.state === "running" && !onOpen)
              }
              onClick={() =>
                app.installation.state === "running"
                  ? onOpen?.(app)
                  : onStart(app)
              }
              className="inline-flex h-8 min-w-[52px] items-center justify-center rounded-full bg-primary px-3 text-[12px] font-semibold text-primary-foreground shadow-sm transition hover:bg-primary disabled:opacity-50"
            >
              {app.installation.state === "running" ? "打开" : "启动"}
            </button>
          )}
          {app.installation.installed &&
            app.installation.state === "running" && (
              <button
                type="button"
                disabled={planning}
                onClick={() => onRestart(app)}
                aria-label={`安全重启 ${app.nameZh}`}
                title="安全重启整组服务"
                className="grid size-8 place-items-center rounded-full text-muted-foreground transition hover:bg-core/10 hover:text-core disabled:opacity-40"
              >
                <RefreshCwIcon className="size-3.5" />
              </button>
            )}
          {app.installation.installed &&
            app.installation.state === "running" && (
              <button
                type="button"
                disabled={planning}
                onClick={() => onStop(app)}
                aria-label={`停止 ${app.nameZh}`}
                title="停止应用"
                className="grid size-8 place-items-center rounded-full text-muted-foreground transition hover:bg-warning/10 hover:text-warning disabled:opacity-40"
              >
                <PowerIcon className="size-3.5" />
              </button>
            )}
          <button
            type="button"
            disabled={
              planning ||
              (!app.installation.installed && !app.installable) ||
              app.installBlockers.includes("INSTALLATION_AMBIGUOUS")
            }
            onClick={() =>
              app.installation.installed ? onUninstall(app) : onInstall(app)
            }
            aria-label={
              app.installation.installed ? `卸载 ${app.nameZh}` : undefined
            }
            title={app.installation.installed ? "卸载并保留数据" : undefined}
            className={cn(
              "inline-flex h-8 items-center justify-center gap-1.5 rounded-full text-[12px] font-semibold transition",
              app.installation.installed
                ? "w-8 text-muted-foreground hover:bg-breach/10 hover:text-breach disabled:opacity-50"
                : app.installable
                  ? "min-w-[68px] bg-primary px-3 text-primary-foreground shadow-sm hover:bg-primary disabled:opacity-60"
                  : "min-w-[68px] cursor-default bg-muted px-3 text-muted-foreground",
            )}
          >
            {planning && <Loader2Icon className="size-3 animate-spin" />}
            {app.installation.installed ? (
              <Trash2Icon className="size-3.5" />
            ) : planning ? (
              "检查中"
            ) : app.installable ? (
              "安装"
            ) : (
              unavailableAction
            )}
          </button>
        </div>
      </div>
    </article>
  );
}

export function AgentAssetCard({
  asset,
  onManage,
  onDetails,
  presentation,
  primaryBusy = false,
  onPrimaryAction,
}: {
  asset: AgentHubAsset;
  onManage?: (asset: AgentHubAsset) => void;
  onDetails: (asset: AgentHubAsset) => void;
  presentation?: AppPresentation;
  primaryBusy?: boolean;
  onPrimaryAction?: (asset: AgentHubAsset) => void;
}) {
  const stateBadge = asset.permissionReviewRequired
    ? { label: "待确认权限", tone: "bg-warning/10 text-warning" }
    : asset.lifecycleState === "update_available"
      ? { label: "可更新", tone: "bg-core/10 text-core" }
      : asset.lifecycleState === "broken"
        ? { label: "需处理", tone: "bg-breach/10 text-breach" }
        : asset.lifecycleState === "disabled"
          ? { label: "已停用", tone: "bg-warning/10 text-warning" }
          : asset.installed
            ? { label: "已启用", tone: "bg-core/10 text-core" }
            : null;
  const trustBadge =
    asset.trustLevel === "system"
      ? { label: "系统内置", tone: "bg-core/10 text-core" }
      : asset.trustLevel === "publisher"
        ? { label: "发布者已验证", tone: "bg-core/10 text-core" }
        : asset.trustLevel === "local_integrity"
          ? { label: "完整性已验证", tone: "bg-core/10 text-core" }
          : asset.trustLevel === "unverified"
            ? { label: "来源未验证", tone: "bg-warning/10 text-warning" }
            : { label: "Agent 目录", tone: "bg-muted text-muted-foreground" };
  const compatibilityBadge =
    asset.compatibility === "compatible"
      ? { label: "当前兼容", tone: "bg-core/10 text-core" }
      : asset.compatibility === "incompatible"
        ? { label: "当前不兼容", tone: "bg-breach/10 text-breach" }
        : { label: "安装时校验", tone: "bg-muted text-muted-foreground" };
  const dependencyCount =
    asset.dependencies.length +
    asset.runtimeDependencies.length +
    asset.connectors.length;
  return (
    <article className="group flex min-h-[196px] flex-col rounded-[18px] bg-card/66 p-4 shadow-[0_1px_0_rgba(255,255,255,.9),0_10px_30px_rgba(51,65,85,.07)] transition hover:-translate-y-0.5 hover:bg-card/82 hover:shadow-[0_16px_36px_rgba(51,65,85,.12)]">
      <div className="flex items-start gap-3">
        <HubAgentAssetIcon asset={asset} />
        <div className="min-w-0 flex-1 pt-0.5">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-[15px] font-semibold text-foreground">
              {asset.name}
            </h3>
            {stateBadge && (
              <span
                className={cn(
                  "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium",
                  stateBadge.tone,
                )}
              >
                {stateBadge.label}
              </span>
            )}
            {presentation && (
              <span className="shrink-0 rounded-full bg-resonance/10 px-2 py-0.5 text-[11px] font-medium text-resonance">
                {APP_PRESENTATION_LABELS[presentation]}
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
            {AGENT_ASSET_LABELS[asset.kind]} · {asset.author || asset.source}
          </p>
        </div>
      </div>
      <p className="mt-2.5 line-clamp-2 text-[12px] leading-5 text-muted-foreground">
        {asset.description}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
        <span
          title={
            asset.publisherVerified && asset.verifiedPublisher
              ? `由 ${asset.verifiedPublisher} 的受信密钥验证`
              : asset.trustLevel === "unverified"
                ? "Agent 尚未提供可验证的内容签名"
                : undefined
          }
          className={cn(
            "inline-flex items-center gap-1 rounded-full px-2 py-0.5",
            trustBadge.tone,
          )}
        >
          <ShieldCheckIcon className="size-3" />
          {trustBadge.label}
        </span>
        {asset.kind !== "skill" && (
          <span
            title={asset.hostApi ? `需要 Agent ${asset.hostApi}` : undefined}
            className={cn("rounded-full px-2 py-0.5", compatibilityBadge.tone)}
          >
            {compatibilityBadge.label}
          </span>
        )}
        {asset.permissions.length > 0 && (
          <span
            title={asset.permissions
              .map(
                (permission) =>
                  AGENT_PERMISSION_LABELS[permission] || permission,
              )
              .join("、")}
            className="rounded-full bg-core/10 px-2 py-0.5 text-core"
          >
            {asset.permissions.length} 项权限
          </span>
        )}
        {asset.authModes.length > 0 && (
          <span
            title={`认证方式：${asset.authModes.join("、")}`}
            className="rounded-full bg-warning/10 px-2 py-0.5 text-warning"
          >
            需认证
          </span>
        )}
        {dependencyCount > 0 && (
          <span
            title={[
              ...asset.dependencies,
              ...asset.runtimeDependencies,
              ...asset.connectors,
            ].join("、")}
            className="rounded-full bg-core/10 px-2 py-0.5 text-core"
          >
            {dependencyCount} 个依赖
          </span>
        )}
      </div>
      {asset.releaseSummary && (
        <p
          title={asset.releaseSummary}
          className="mt-2 line-clamp-1 text-[12px] leading-4 text-muted-foreground"
        >
          <span className="font-medium text-muted-foreground">
            {asset.publisherVerified ? "版本说明（已验证）" : "目录版本说明"}
          </span>{" "}
          · {asset.releaseSummary}
        </p>
      )}
      <div className="mt-auto flex items-center justify-between gap-3 pt-3">
        <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
          <span className="truncate">
            {asset.version
              ? asset.lifecycleState === "update_available" &&
                asset.availableVersion
                ? `v${asset.version} → v${asset.availableVersion}`
                : `v${asset.version}`
              : "由 Agent 运行时管理"}
          </span>
          {asset.rollbackAvailable && (
            <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5">
              可回滚
            </span>
          )}
          {asset.recoveryCount > 0 && (
            <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5">
              {asset.recoveryCount} 个恢复点
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => onDetails(asset)}
            aria-label={`查看“${asset.name}”详情`}
            className="h-8 rounded-full bg-card/80 px-3 text-[12px] font-semibold text-muted-foreground ring-1 ring-inset ring-border transition hover:bg-card"
          >
            详情
          </button>
          {onPrimaryAction ? (
            <button
              type="button"
              onClick={() => onPrimaryAction(asset)}
              disabled={primaryBusy}
              aria-label={`${
                asset.lifecycleState === "update_available"
                  ? "更新"
                  : !asset.installed
                    ? "安装"
                    : asset.permissionReviewRequired
                      ? "确认权限"
                      : asset.enabled
                        ? "打开"
                        : "启用"
              }“${asset.name}”`}
              className="h-8 rounded-full bg-primary px-3 text-[12px] font-semibold text-primary-foreground transition hover:bg-primary disabled:cursor-wait disabled:opacity-50"
            >
              {primaryBusy
                ? "处理中…"
                : asset.lifecycleState === "update_available"
                  ? "更新"
                  : !asset.installed
                    ? "安装"
                    : asset.permissionReviewRequired
                      ? "确认权限"
                      : asset.enabled
                        ? "打开"
                        : "启用"}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onManage?.(asset)}
              disabled={!onManage}
              aria-label={`在 Agent 中管理“${asset.name}”`}
              className="h-8 rounded-full bg-muted px-3 text-[12px] font-semibold text-muted-foreground transition hover:bg-muted disabled:cursor-default disabled:opacity-50"
            >
              Agent 中管理
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
