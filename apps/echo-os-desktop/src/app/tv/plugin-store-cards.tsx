import { useRef } from "react";
import {
  AUTH_LABEL,
  DEFAULT_TYPE_META,
  TYPE_META,
} from "@/components/store/capability-categories";
import { pluginTitle } from "@/components/workspace/agents/plugin-store-section";
import type { CapabilityInfo } from "@/core/agents/agent-world-api";
import type { pluginStoreCopy } from "@/core/i18n/locales/plugin-store";
import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";
import type { HubLifecycleAction } from "@/core/plugins/api";
import type { HubPluginInfo } from "@/core/plugins/types";
import {
  TVCapabilityIcon,
  capabilityNeedsWorkbenchAuth,
  tvCapabilityBadge,
  tvPluginBadge,
  type UninstallConfirmTarget,
} from "./plugin-shared";
import type { TVBuiltinAppItem } from "./plugin-store-types";
import { useTVDialogFocus } from "./use-tv-focus";

export function TVStoreCapabilityCard({
  capability: cap,
  copy,
  onSelect,
  onSpotlight,
}: {
  capability: CapabilityInfo;
  copy: ReturnType<typeof pluginStoreCopy>;
  onSelect: (id: string) => void;
  onSpotlight?: (id: string) => void;
}) {
  const title = cap.name_zh || cap.name;
  const description = cap.description_zh || cap.description || "";
  const typeMeta = TYPE_META[cap.type] ?? DEFAULT_TYPE_META;
  const badge = tvCapabilityBadge(cap, copy);
  const subParts = [
    cap.version ? `v${cap.version}` : "",
    cap.author ? `来自 ${cap.author}` : "",
  ].filter(Boolean);

  return (
    <button
      type="button"
      data-tv-focus
      data-testid={`tv-store-cap-${cap.id}`}
      className="tv-store-card"
      onFocus={() => onSpotlight?.(cap.id)}
      onPointerEnter={() => onSpotlight?.(cap.id)}
      onClick={() => onSelect(cap.id)}
    >
      <div className="tv-store-card-head">
        <TVCapabilityIcon
          capability={cap}
          title={title}
          className="tv-store-card-icon"
        />
        <div className="tv-store-card-title">
          <strong>{title}</strong>
          {subParts.length > 0 && (
            <span className="tv-store-card-sub">{subParts.join(" · ")}</span>
          )}
        </div>
      </div>
      {description && <p className="tv-store-card-desc">{description}</p>}
      <div className="tv-store-card-foot">
        <span className="tv-store-card-badges">
          <span className="tv-plugin-tag">{typeMeta.label}</span>
          {cap.skill_count > 0 && (
            <span className="tv-plugin-tag">技能 ×{cap.skill_count}</span>
          )}
        </span>
        <span className={`tv-plugin-status tv-plugin-status-${badge.tone}`}>
          <span className="tv-plugin-status-dot" aria-hidden="true" />
          {badge.label}
        </span>
      </div>
    </button>
  );
}

export function TVStoreLocalPluginCard({
  plugin,
  copy,
  onSelect,
}: {
  plugin: HubPluginInfo;
  copy: ReturnType<typeof pluginStoreCopy>;
  onSelect: (id: string) => void;
}) {
  const title = pluginTitle(plugin, copy);
  const description =
    copy.plugins[plugin.id]?.description || plugin.description || "";
  const badge = tvPluginBadge(plugin, copy);

  return (
    <button
      type="button"
      data-tv-focus
      data-testid={`tv-store-local-${plugin.id}`}
      className="tv-store-card"
      onClick={() => onSelect(plugin.id)}
    >
      <div className="tv-store-card-head">
        <EchoEntityIcon
          id={plugin.id || plugin.name}
          name={title}
          tags={description ? [description] : undefined}
          kind="plugin"
          size="xl"
          className="tv-store-card-icon"
        />
        <div className="tv-store-card-title">
          <strong>{title}</strong>
          <span className="tv-store-card-sub">
            v{plugin.version} · {copy.sectionTitle}
          </span>
        </div>
      </div>
      {description && <p className="tv-store-card-desc">{description}</p>}
      <div className="tv-store-card-foot">
        <span className="tv-store-card-badges">
          <span className="tv-plugin-tag">本地内置</span>
        </span>
        <span className={`tv-plugin-status tv-plugin-status-${badge.tone}`}>
          <span className="tv-plugin-status-dot" aria-hidden="true" />
          {badge.label}
        </span>
      </div>
    </button>
  );
}

export function TVBuiltinAppsGrid({
  items,
}: {
  items: readonly TVBuiltinAppItem[];
}) {
  return (
    <div className="tv-app-grid tv-apps-page">
      {items.map((app) => (
        <button
          key={app.id}
          type="button"
          data-tv-focus
          data-testid={`tv-builtin-app-${app.id}`}
          className={`tv-app-card ${app.toneClass ?? ""}`.trim()}
          onClick={app.onOpen}
        >
          <span className="tv-app-card-icon" aria-hidden="true">
            <EchoAppIcon icon={app.icon} variant="square" />
          </span>
          <div>
            <strong>{app.title}</strong>
            <small>{app.subtitle}</small>
          </div>
        </button>
      ))}
    </div>
  );
}

export function TVPluginDetailDialog({
  capability,
  localPlugin,
  copy,
  busy,
  onClose,
  onInstallCapability,
  onReviewPermissions,
  onToggleCapability,
  onRequestUninstall,
  onLocalLifecycle,
  onOpenLocalConfig,
  onOpenWorkbenchHub,
}: {
  capability?: CapabilityInfo;
  localPlugin?: HubPluginInfo;
  copy: ReturnType<typeof pluginStoreCopy>;
  busy: boolean;
  onClose: () => void;
  onInstallCapability: (cap: CapabilityInfo) => void;
  onReviewPermissions: (cap: CapabilityInfo) => void;
  onToggleCapability: (cap: CapabilityInfo) => void;
  onRequestUninstall: (target: UninstallConfirmTarget) => void;
  onLocalLifecycle: (
    id: string,
    action: HubLifecycleAction,
    feedback: string,
  ) => void;
  onOpenLocalConfig: (id: string) => void;
  onOpenWorkbenchHub?: () => void;
}) {
  const root = useRef<HTMLElement>(null);
  useTVDialogFocus(root);

  if (capability) {
    const title = capability.name_zh || capability.name;
    const description =
      capability.description_zh || capability.description || "";
    const badge = tvCapabilityBadge(capability, copy);
    const typeMeta = TYPE_META[capability.type] ?? DEFAULT_TYPE_META;
    const authLabel =
      capability.auth_mode && capability.auth_mode !== "none"
        ? (AUTH_LABEL[capability.auth_mode] ?? capability.auth_mode)
        : null;
    const needsAuth =
      capability.installed && capabilityNeedsWorkbenchAuth(capability);
    const manageBlocked = capability.lifecycle_manageable === false;
    const examples = (capability.examples_zh ?? []).filter(Boolean).slice(0, 4);

    return (
      <div
        className="tv-store-detail-backdrop"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <section
          ref={root}
          data-tv-dialog
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className="tv-store-detail"
        >
          <div className="tv-store-detail-head">
            <TVCapabilityIcon
              capability={capability}
              title={title}
              className="tv-store-detail-icon"
            />
            <div className="tv-store-detail-meta">
              <h2>
                {title}
                {capability.version ? ` · v${capability.version}` : ""}
              </h2>
              <div className="tv-store-hero-tags">
                <span className="tv-plugin-tag">{typeMeta.label}</span>
                {authLabel && <span className="tv-plugin-tag">{authLabel}</span>}
                {capability.author && (
                  <span className="tv-plugin-tag">
                    来自 {capability.author}
                  </span>
                )}
                {capability.skill_count > 0 && (
                  <span className="tv-plugin-tag">
                    技能 ×{capability.skill_count}
                  </span>
                )}
                {capability.mcp_servers.length > 0 && (
                  <span className="tv-plugin-tag">
                    MCP ×{capability.mcp_servers.length}
                  </span>
                )}
                <span
                  className={`tv-plugin-status tv-plugin-status-${badge.tone}`}
                >
                  <span className="tv-plugin-status-dot" aria-hidden="true" />
                  {badge.label}
                </span>
              </div>
            </div>
          </div>

          {description && <p className="tv-store-detail-desc">{description}</p>}

          {examples.length > 0 && (
            <div className="tv-store-detail-examples">
              <strong>使用示例</strong>
              <ul>
                {examples.map((ex) => (
                  <li key={ex}>{ex}</li>
                ))}
              </ul>
            </div>
          )}

          {needsAuth && (
            <p className="tv-muted">
              该插件需使用账号授权或 API 密钥，可在工作模式 HUB 中完成连接。
            </p>
          )}

          <div className="tv-actions">
            <button
              data-tv-focus
              data-tv-back
              disabled={busy}
              onClick={onClose}
            >
              关闭
            </button>
            {!capability.installed ? (
              <button
                data-tv-focus
                data-tv-initial
                className="tv-primary"
                disabled={busy || capability.installable === false}
                onClick={() => onInstallCapability(capability)}
              >
                一键安装 {title}
              </button>
            ) : (
              <>
                {!capability.is_codex_marketplace &&
                capability.permission_review_required ? (
                  <button
                    data-tv-focus
                    data-tv-initial
                    className="tv-primary"
                    disabled={busy}
                    onClick={() => onReviewPermissions(capability)}
                  >
                    确认权限并启用
                  </button>
                ) : (
                  !capability.is_codex_marketplace && (
                    <button
                      data-tv-focus
                      data-tv-initial
                      className="tv-primary"
                      disabled={busy || manageBlocked}
                      onClick={() => onToggleCapability(capability)}
                    >
                      {capability.enabled ? copy.disable : copy.enable} {title}
                    </button>
                  )
                )}
                {needsAuth && onOpenWorkbenchHub && (
                  <button
                    data-tv-focus
                    disabled={busy}
                    onClick={onOpenWorkbenchHub}
                  >
                    前往工作模式 HUB 授权
                  </button>
                )}
                <button
                  data-tv-focus
                  data-tv-initial={
                    capability.is_codex_marketplace || undefined
                  }
                  disabled={busy || manageBlocked}
                  onClick={() =>
                    onRequestUninstall({
                      kind: "capability",
                      id: capability.id,
                      name: title,
                    })
                  }
                >
                  {copy.uninstall}
                </button>
              </>
            )}
          </div>
        </section>
      </div>
    );
  }

  if (!localPlugin) return null;
  const title = pluginTitle(localPlugin, copy);
  const description =
    copy.plugins[localPlugin.id]?.description || localPlugin.description || "";
  const badge = tvPluginBadge(localPlugin, copy);
  const installed = localPlugin.installed !== false;
  const configurable =
    installed &&
    (localPlugin.loaded ||
      Object.keys(localPlugin.config_schema ?? {}).length > 0);

  return (
    <div
      className="tv-store-detail-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={root}
        data-tv-dialog
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="tv-store-detail"
      >
        <div className="tv-store-detail-head">
          <EchoEntityIcon
            id={localPlugin.id || localPlugin.name}
            name={title}
            tags={description ? [description] : undefined}
            kind="plugin"
            size="xl"
            className="tv-store-detail-icon"
          />
          <div className="tv-store-detail-meta">
            <h2>
              {title} · v{localPlugin.version}
            </h2>
            <div className="tv-store-hero-tags">
              <span className="tv-plugin-tag">{copy.sectionTitle}</span>
              {localPlugin.author && (
                <span className="tv-plugin-tag">
                  来自 {localPlugin.author}
                </span>
              )}
              <span
                className={`tv-plugin-status tv-plugin-status-${badge.tone}`}
              >
                <span className="tv-plugin-status-dot" aria-hidden="true" />
                {badge.label}
              </span>
            </div>
          </div>
        </div>

        {description && <p className="tv-store-detail-desc">{description}</p>}
        <p className="tv-muted">{copy.sectionHint}</p>
        {localPlugin.error && (
          <p role="alert" className="tv-plugin-error">
            {localPlugin.error}
          </p>
        )}

        <div className="tv-actions">
          <button
            data-tv-focus
            data-tv-back
            disabled={busy}
            onClick={onClose}
          >
            关闭
          </button>
          {!installed ? (
            <button
              data-tv-focus
              data-tv-initial
              className="tv-primary"
              disabled={busy}
              onClick={() =>
                onLocalLifecycle(
                  localPlugin.id,
                  "install",
                  copy.installed(title),
                )
              }
            >
              一键安装 {title}
            </button>
          ) : (
            <>
              <button
                data-tv-focus
                data-tv-initial
                className="tv-primary"
                disabled={busy}
                onClick={() =>
                  onLocalLifecycle(
                    localPlugin.id,
                    localPlugin.enabled ? "disable" : "enable",
                    "插件状态已更新",
                  )
                }
              >
                {localPlugin.enabled ? copy.disable : copy.enable} {title}
              </button>
              {configurable && (
                <button
                  data-tv-focus
                  disabled={busy}
                  onClick={() => onOpenLocalConfig(localPlugin.id)}
                >
                  配置 {title}
                </button>
              )}
              <button
                data-tv-focus
                disabled={busy}
                onClick={() =>
                  onRequestUninstall({
                    kind: "local",
                    id: localPlugin.id,
                    name: title,
                  })
                }
              >
                {copy.uninstall}
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
