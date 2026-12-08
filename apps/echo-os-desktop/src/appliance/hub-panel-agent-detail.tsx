import {
  BotIcon,
  CheckCircle2Icon,
  FileTextIcon,
  LockKeyholeIcon,
  ShieldCheckIcon,
  XIcon,
} from "lucide-react";

import type { AgentHubAsset } from "@/appliance/agent-assets";
import { cn } from "@/lib/utils";
import { DetailSection } from "./hub-panel-app-detail";
import { HubAgentAssetIcon } from "./hub-panel-icons";
import {
  AGENT_ASSET_LABELS,
  AGENT_AUTH_LABELS,
  AGENT_PERMISSION_LABELS,
} from "./hub-panel-types";

export function AgentAssetDetailSheet({
  target,
  onClose,
  onManage,
  busy,
  onInstall,
  onAuthorize,
  onDisable,
  onConnect,
  onRollback,
  onUninstall,
}: {
  target: AgentHubAsset | null;
  onClose: () => void;
  onManage?: (asset: AgentHubAsset) => void;
  busy: boolean;
  onInstall: (asset: AgentHubAsset) => void;
  onAuthorize: (asset: AgentHubAsset) => void;
  onDisable: (asset: AgentHubAsset) => void;
  onConnect: (asset: AgentHubAsset) => void;
  onRollback: (asset: AgentHubAsset) => void;
  onUninstall: (asset: AgentHubAsset) => void;
}) {
  if (!target) return null;
  const trustLabel =
    target.trustLevel === "system"
      ? "随系统交付"
      : target.publisherVerified
        ? `发布者签名已验证${target.verifiedPublisher ? ` · ${target.verifiedPublisher}` : ""}`
        : target.integrityVerified
          ? "已校验本地内容完整性"
          : target.installed
            ? "已安装内容的来源尚未验证"
            : "目录声明，安装时会再验签";
  const compatibilityLabel =
    target.compatibility === "compatible"
      ? "与当前 Agent 兼容"
      : target.compatibility === "incompatible"
        ? "与当前 Agent 不兼容"
        : "安装前校验主机版本";
  const dependencyGroups = [
    { label: "包依赖", values: target.dependencies },
    { label: "随包运行依赖", values: target.runtimeDependencies },
    { label: "外部连接器", values: target.connectors },
  ].filter((group) => group.values.length > 0);
  return (
    <div
      data-desktop-interactive
      className="fixed inset-0 z-[145] flex justify-end bg-scrim/28 p-2 backdrop-blur-[4px] sm:p-3"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`${target.name} 详情`}
        className="flex h-full w-full max-w-[520px] flex-col overflow-hidden rounded-[24px] border border-border bg-card/96 text-foreground shadow-[var(--echo-shadow-window)]"
      >
        <header className="flex items-start gap-4 border-b border-border px-6 py-5">
          <HubAgentAssetIcon asset={target} />
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-medium text-muted-foreground">
              {AGENT_ASSET_LABELS[target.kind]} ·{" "}
              {target.author || target.source}
            </p>
            <h2 className="mt-1 truncate text-[20px] font-semibold tracking-[-0.02em]">
              {target.name}
            </h2>
            <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
              {target.description}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭 Agent 能力详情"
            className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground transition hover:bg-muted"
          >
            <XIcon className="size-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-6">
          <DetailSection icon={ShieldCheckIcon} title="安全与兼容">
            <div className="space-y-2">
              <p className="font-medium text-foreground">{trustLabel}</p>
              <p>{compatibilityLabel}</p>
              {target.hostApi && (
                <p className="font-mono text-[11px] text-muted-foreground">
                  Agent {target.hostApi}
                </p>
              )}
            </div>
          </DetailSection>

          <DetailSection icon={LockKeyholeIcon} title="需要的权限">
            {target.permissionReviewRequired ? (
              <p className="mb-3 rounded-xl bg-warning/10 px-3 py-2 font-medium text-warning">
                已安装但尚未授权；Agent 运行时会继续阻止它执行。
              </p>
            ) : target.permissionActive ? (
              <p className="mb-3 rounded-xl bg-core/10 px-3 py-2 font-medium text-core">
                当前签名版本的全部权限已确认并生效。
              </p>
            ) : null}
            {target.permissions.length ? (
              <ul className="grid gap-2 sm:grid-cols-2">
                {target.permissions.map((permission) => {
                  const granted =
                    target.permissionsGranted.includes(permission);
                  return (
                    <li
                      key={permission}
                      className={cn(
                        "flex items-center gap-2 rounded-xl px-3 py-2",
                        granted
                          ? "bg-core/10 text-core"
                          : "bg-core/10 text-core",
                      )}
                    >
                      <CheckCircle2Icon className="size-3.5 shrink-0" />
                      <span className="flex-1">
                        {AGENT_PERMISSION_LABELS[permission] || permission}
                      </span>
                      <span className="text-[12px] opacity-70">
                        {granted ? "已授权" : "待确认"}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p>目录未声明额外高权限能力。</p>
            )}
          </DetailSection>

          <DetailSection icon={BotIcon} title="认证与依赖">
            <div className="space-y-3">
              <div>
                <p className="font-medium text-foreground">认证方式</p>
                <p className="mt-1">
                  {target.authModes.length
                    ? target.authModes
                        .map((mode) => AGENT_AUTH_LABELS[mode] || mode)
                        .join("、")
                    : "无额外账户认证声明"}
                </p>
              </div>
              {dependencyGroups.length ? (
                dependencyGroups.map((group) => (
                  <div key={group.label}>
                    <p className="font-medium text-foreground">{group.label}</p>
                    <p className="mt-1 break-words text-muted-foreground">
                      {group.values.join("、")}
                    </p>
                  </div>
                ))
              ) : (
                <p>没有额外依赖声明。</p>
              )}
            </div>
          </DetailSection>

          <DetailSection icon={FileTextIcon} title="版本与恢复">
            <div className="space-y-2">
              <p>
                {target.version
                  ? `当前 v${target.version}`
                  : "当前版本由 Agent 管理"}
                {target.availableVersion &&
                target.availableVersion !== target.version
                  ? ` · 可更新至 v${target.availableVersion}`
                  : ""}
              </p>
              {target.releaseSummary && (
                <p className="rounded-xl bg-background px-3 py-2 text-muted-foreground">
                  {target.publisherVerified ? "已验证版本说明" : "目录版本说明"}
                  ：{target.releaseSummary}
                </p>
              )}
              <p className="text-muted-foreground">
                {target.rollbackAvailable
                  ? "已保留可回滚的上一代。"
                  : "当前没有可用回滚代际。"}
              </p>
            </div>
          </DetailSection>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background/80 px-6 py-4">
          <p className="max-w-[220px] text-[12px] leading-4 text-muted-foreground">
            {target.kind === "plugin" || target.kind === "connector"
              ? "设备安装由管理员确认；权限和账户仍按当前用户隔离。"
              : "这类能力暂时仍由 Agent 自有管理面负责。"}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            {target.kind === "plugin" || target.kind === "connector" ? (
              <>
                {!target.installed ||
                target.lifecycleState === "update_available" ? (
                  <button
                    type="button"
                    onClick={() => onInstall(target)}
                    disabled={busy || target.compatibility === "incompatible"}
                    className="h-9 rounded-full bg-primary px-4 text-[12px] font-semibold text-primary-foreground transition hover:bg-primary disabled:opacity-40"
                  >
                    {target.lifecycleState === "update_available"
                      ? "安全更新"
                      : "安装到设备"}
                  </button>
                ) : target.permissionReviewRequired || !target.enabled ? (
                  <button
                    type="button"
                    onClick={() => onAuthorize(target)}
                    disabled={busy}
                    className="h-9 rounded-full bg-primary px-4 text-[12px] font-semibold text-primary-foreground transition hover:bg-primary disabled:opacity-40"
                  >
                    确认权限并启用
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onDisable(target)}
                    disabled={busy}
                    className="h-9 rounded-full bg-muted px-4 text-[12px] font-semibold text-foreground transition hover:bg-foreground/10 disabled:opacity-40"
                  >
                    停用当前用户
                  </button>
                )}
                {target.rollbackAvailable && (
                  <button
                    type="button"
                    onClick={() => onRollback(target)}
                    disabled={busy}
                    className="h-9 rounded-full bg-warning/10 px-3 text-[12px] font-semibold text-warning transition hover:bg-warning/10 disabled:opacity-40"
                  >
                    回滚
                  </button>
                )}
                {target.installed && (
                  <button
                    type="button"
                    onClick={() => onUninstall(target)}
                    disabled={busy}
                    className="h-9 rounded-full bg-breach/10 px-3 text-[12px] font-semibold text-breach transition hover:bg-breach/10 disabled:opacity-40"
                  >
                    卸载
                  </button>
                )}
                {target.authModes.length > 0 && target.enabled && (
                  <button
                    type="button"
                    onClick={() => onConnect(target)}
                    disabled={busy}
                    className="h-9 rounded-full bg-primary px-4 text-[12px] font-semibold text-primary-foreground transition hover:bg-primary disabled:opacity-40"
                  >
                    连接账户
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={() => onManage?.(target)}
                disabled={!onManage || busy}
                className="h-9 rounded-full bg-primary px-4 text-[12px] font-semibold text-primary-foreground transition hover:bg-primary disabled:opacity-40"
              >
                前往 Agent 管理
              </button>
            )}
          </div>
        </footer>
      </section>
    </div>
  );
}
