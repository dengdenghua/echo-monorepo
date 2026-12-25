import { useRef } from "react";
import { Smartphone } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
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
import type { CinemaSourcePlugin } from "@/core/tv/cinema";
import { uniformCardBackdrop } from "@/core/tv/circadian-ambience";
import {
  TVCapabilityIcon,
  capabilityNeedsWorkbenchAuth,
  tvCapabilityBadge,
  tvPluginBadge,
  type UninstallConfirmTarget,
} from "./plugin-shared";
import type { TVBuiltinAppItem } from "./plugin-store-types";
import { TVCinemaBrandIcon } from "./tv-cinema-brand-icon";
import {
  isTVRelevantCapability,
  tvCategoryForCapability,
  tvCategoryLabel,
  tvCinemaCategoryBadge,
} from "./tv-store-curation";
import { useTVCompanionUrl } from "./use-tv-companion-url";
import { useTVDialogFocus } from "./use-tv-focus";

export function TVCinemaPluginCard({
  plugin,
  onSelect,
  onSpotlight,
}: {
  plugin: CinemaSourcePlugin;
  onSelect: (id: string) => void;
  onSpotlight?: (key: string) => void;
}) {
  const badgeLabel = tvCinemaCategoryBadge(plugin);
  const statusTone = plugin.enabled ? "running" : "idle";
  const statusLabel = plugin.enabled
    ? plugin.connected_count > 0
      ? `已连接 · ${plugin.connected_count}`
      : "已启用"
    : plugin.zero_config
      ? "一键启用"
      : "扫码接入";

  const backdrop = uniformCardBackdrop(plugin.id);

  return (
    <button
      type="button"
      data-tv-focus
      data-testid={`tv-store-cinema-${plugin.id}`}
      className="tv-store-card"
      style={{
        backgroundImage: `linear-gradient(155deg, ${backdrop.glow} 0%, transparent 48%)`,
      }}
      onFocus={() => onSpotlight?.(`cinema:${plugin.id}`)}
      onPointerEnter={() => onSpotlight?.(`cinema:${plugin.id}`)}
      onClick={() => onSelect(plugin.id)}
    >
      <div className="tv-store-card-head">
        <TVCinemaBrandIcon plugin={plugin} className="tv-store-card-icon" />
        <div className="tv-store-card-title">
          <strong>{plugin.name}</strong>
          <span className="tv-store-card-sub">{badgeLabel}</span>
        </div>
      </div>
      {plugin.summary && <p className="tv-store-card-desc">{plugin.summary}</p>}
      <div className="tv-store-card-foot">
        <span className="tv-store-card-badges">
          <span className="tv-plugin-tag">
            {plugin.zero_config ? "免配置" : "支持扫码"}
          </span>
        </span>
        <span className={`tv-plugin-status tv-plugin-status-${statusTone}`}>
          <span className="tv-plugin-status-dot" aria-hidden="true" />
          {statusLabel}
        </span>
      </div>
    </button>
  );
}

export function TVStoreCapabilityCard({
  capability: cap,
  copy,
  onSelect,
  onSpotlight,
}: {
  capability: CapabilityInfo;
  copy: ReturnType<typeof pluginStoreCopy>;
  onSelect: (id: string) => void;
  onSpotlight?: (key: string) => void;
}) {
  const title = cap.name_zh || cap.name;
  const description = cap.description_zh || cap.description || "";
  const badge = tvCapabilityBadge(cap, copy);
  const tvRelevant = isTVRelevantCapability(cap);
  const categoryLabel = tvRelevant
    ? tvCategoryLabel(tvCategoryForCapability(cap))
    : "桌面能力";

  return (
    <button
      type="button"
      data-tv-focus
      data-testid={`tv-store-cap-${cap.id}`}
      className="tv-store-card"
      onFocus={() => onSpotlight?.(`capability:${cap.id}`)}
      onPointerEnter={() => onSpotlight?.(`capability:${cap.id}`)}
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
          <span className="tv-store-card-sub">{categoryLabel}</span>
        </div>
      </div>
      {description && <p className="tv-store-card-desc">{description}</p>}
      <div className="tv-store-card-foot">
        <span className="tv-store-card-badges">
          <span className="tv-plugin-tag">
            {tvRelevant ? "大屏适配" : "需工作台"}
          </span>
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
          <span className="tv-store-card-sub">{copy.sectionTitle}</span>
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

function TVCompanionQRConfigPanel({
  kind,
  id,
  title,
  hint,
}: {
  kind: "capability" | "local" | "cinema";
  id: string;
  title: string;
  hint: string;
}) {
  const { url, hint: addressHint } = useTVCompanionUrl({ kind, id });
  return (
    <div className="tv-store-qr-panel" data-testid="tv-store-qr-config">
      {url && (
        <div className="tv-store-qr-code" aria-hidden="true">
          <QRCodeSVG value={url} size={112} bgColor="#ffffff" fgColor="#0f172a" />
        </div>
      )}
      <div className="tv-store-qr-copy">
        <strong>
          <Smartphone aria-hidden="true" />
          手机扫码完成 {title} 配置
        </strong>
        <p>{url ? hint : addressHint}</p>
        {url && <small>{url}</small>}
      </div>
    </div>
  );
}

export function TVPluginDetailDialog({
  cinemaPlugin,
  capability,
  localPlugin,
  copy,
  busy,
  onClose,
  onToggleCinemaPlugin,
  onInstallCapability,
  onReviewPermissions,
  onToggleCapability,
  onRequestUninstall,
  onLocalLifecycle,
  onOpenLocalConfig,
  onOpenWorkbenchHub,
}: {
  cinemaPlugin?: CinemaSourcePlugin;
  capability?: CapabilityInfo;
  localPlugin?: HubPluginInfo;
  copy: ReturnType<typeof pluginStoreCopy>;
  busy: boolean;
  onClose: () => void;
  onToggleCinemaPlugin: (plugin: CinemaSourcePlugin) => void;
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

  if (cinemaPlugin) {
    const categoryBadge = tvCinemaCategoryBadge(cinemaPlugin);
    const statusTone = cinemaPlugin.enabled ? "running" : "idle";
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
          aria-label={cinemaPlugin.name}
          className="tv-store-detail"
        >
          <div className="tv-store-detail-head">
            <TVCinemaBrandIcon
              plugin={cinemaPlugin}
              className="tv-store-detail-icon"
            />
            <div className="tv-store-detail-meta">
              <h2>{cinemaPlugin.name}</h2>
              <div className="tv-store-hero-tags">
                <span className="tv-plugin-tag">{categoryBadge}</span>
                <span className="tv-plugin-tag">
                  {cinemaPlugin.zero_config ? "零配置即开即看" : "支持手机扫码接入"}
                </span>
                <span
                  className={`tv-plugin-status tv-plugin-status-${statusTone}`}
                >
                  <span className="tv-plugin-status-dot" aria-hidden="true" />
                  {cinemaPlugin.enabled ? "已启用" : "未启用"}
                </span>
              </div>
            </div>
          </div>

          {cinemaPlugin.summary && (
            <p className="tv-store-detail-desc">{cinemaPlugin.summary}</p>
          )}

          {!cinemaPlugin.zero_config && (
            <TVCompanionQRConfigPanel
              kind="cinema"
              id={cinemaPlugin.id}
              title={cinemaPlugin.name}
              hint="无需用遥控器输入地址或账号，微信/手机浏览器扫码即可填入 NAS、网盘或片源配置并自动同步到电视。"
            />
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
            <button
              data-tv-focus
              data-tv-initial
              className="tv-primary"
              disabled={busy}
              onClick={() => onToggleCinemaPlugin(cinemaPlugin)}
            >
              {cinemaPlugin.enabled
                ? `停用 ${cinemaPlugin.name}`
                : `一键启用 ${cinemaPlugin.name}`}
            </button>
          </div>
        </section>
      </div>
    );
  }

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
    const needsAuth = capabilityNeedsWorkbenchAuth(capability);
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
                <span className="tv-plugin-tag">
                  {isTVRelevantCapability(capability)
                    ? tvCategoryLabel(tvCategoryForCapability(capability))
                    : "桌面能力"}
                </span>
                <span className="tv-plugin-tag">{typeMeta.label}</span>
                {authLabel && <span className="tv-plugin-tag">{authLabel}</span>}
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
              <strong>对着遥控器这样说</strong>
              <ul>
                {examples.map((ex) => (
                  <li key={ex}>{ex}</li>
                ))}
              </ul>
            </div>
          )}

          {needsAuth && (
            <TVCompanionQRConfigPanel
              kind="capability"
              id={capability.id}
              title={title}
              hint="该扩展需要账号授权或密钥，建议用手机扫码或切回桌面工作台一键完成连接，大屏会自动生效。"
            />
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
                    前往工作台授权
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

        {configurable && (
          <TVCompanionQRConfigPanel
            kind="local"
            id={localPlugin.id}
            title={title}
            hint="推荐用手机扫码调整参数，避免在电视上逐字输入复杂配置。"
          />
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
