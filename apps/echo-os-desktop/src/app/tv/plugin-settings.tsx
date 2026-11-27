import { useContext, useDeferredValue, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AUTH_LABEL,
  CAPABILITY_CATEGORIES,
  DEFAULT_TYPE_META,
  TYPE_META,
  capabilityCategory,
  type CapabilityCategoryId,
} from "@/components/store/capability-categories";
import { useCapabilityMarketCatalog } from "@/components/store/use-capability-market-catalog";
import {
  HUB_APPLICATION_PLUGIN_IDS,
  filterStorePlugins,
  pluginTitle,
} from "@/components/workspace/agents/plugin-store-section";
import {
  getCapabilityInstallPlan,
  installCapability,
  setCapabilityEnabled,
  uninstallCapability,
  type CapabilityInfo,
} from "@/core/agents/agent-world-api";
import { ACCOUNT_FREE_TOKEN, currentActorId, getToken } from "@/core/auth/api";
import { I18nContext } from "@/core/i18n/context";
import { hubCopy } from "@/core/i18n/locales/hub";
import { pluginStoreCopy } from "@/core/i18n/locales/plugin-store";
import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";
import {
  hubChangeLifecycle,
  hubGetPluginConfig,
  hubListPlugins,
  type HubLifecycleAction,
} from "@/core/plugins/api";
import { CAPABILITY_SURFACE_QUERY_KEY } from "@/core/plugins/use-capability-surface";
import {
  TVCapabilityIcon,
  TVPluginConfig,
  TVPluginPermissionDialog,
  TVPluginUninstallDialog,
  capabilityNeedsWorkbenchAuth,
  selectFeaturedCapabilities,
  tvCapabilityBadge,
  tvPluginBadge,
  type PermissionReviewState,
  type UninstallConfirmTarget,
} from "./plugin-shared";
import { useTVAction } from "./settings-shared";
import { TVTextField } from "./text-field";

export { parseTVPluginConfig } from "./plugin-shared";

type PluginDirectoryView = "featured" | "all" | "installed";

function TVCapabilityCard({
  capability: cap,
  copy,
  busy,
  onInstall,
  onReviewPermissions,
  onToggleEnabled,
  onUninstall,
}: {
  capability: CapabilityInfo;
  copy: ReturnType<typeof pluginStoreCopy>;
  busy: boolean;
  onInstall: (cap: CapabilityInfo) => void;
  onReviewPermissions: (cap: CapabilityInfo) => void;
  onToggleEnabled: (cap: CapabilityInfo) => void;
  onUninstall: (cap: CapabilityInfo, title: string) => void;
}) {
  const title = cap.name_zh || cap.name;
  const description = cap.description_zh || cap.description;
  const badge = tvCapabilityBadge(cap, copy);
  const typeMeta = TYPE_META[cap.type] ?? DEFAULT_TYPE_META;
  const authLabel =
    cap.auth_mode && cap.auth_mode !== "none"
      ? (AUTH_LABEL[cap.auth_mode] ?? cap.auth_mode)
      : null;
  const needsWorkbenchAuth = cap.installed && capabilityNeedsWorkbenchAuth(cap);
  const manageBlocked = cap.lifecycle_manageable === false;
  return (
    <div
      className="tv-plugin-card"
      data-testid={`tv-capability-${cap.id}`}
      key={`${cap.source}:${cap.id}`}
    >
      <div className="tv-plugin-head">
        <TVCapabilityIcon capability={cap} title={title} />
        <div className="tv-plugin-meta">
          <div className="tv-plugin-title-row">
            <h4>
              {title}
              {cap.version ? ` · ${cap.version}` : ""}
            </h4>
            <span className="tv-plugin-tag">{typeMeta.label}</span>
            {authLabel && <span className="tv-plugin-tag">{authLabel}</span>}
            {cap.author && (
              <span className="tv-plugin-tag">来自 {cap.author}</span>
            )}
            <span
              className={`tv-plugin-status tv-plugin-status-${badge.tone}`}
            >
              <span className="tv-plugin-status-dot" aria-hidden="true" />
              {badge.label}
            </span>
          </div>
          {description && <p className="tv-plugin-desc">{description}</p>}
        </div>
      </div>
      <div className="tv-actions">
        {!cap.installed ? (
          <button
            data-tv-focus
            disabled={busy || cap.installable === false}
            onClick={() => onInstall(cap)}
          >
            {copy.install} {title}
          </button>
        ) : (
          <>
            {!cap.is_codex_marketplace && cap.permission_review_required ? (
              <button
                data-tv-focus
                disabled={busy}
                onClick={() => onReviewPermissions(cap)}
              >
                确认权限 {title}
              </button>
            ) : (
              !cap.is_codex_marketplace && (
                <button
                  data-tv-focus
                  disabled={busy || manageBlocked}
                  onClick={() => onToggleEnabled(cap)}
                >
                  {cap.enabled ? copy.disable : copy.enable} {title}
                </button>
              )
            )}
            <button
              data-tv-focus
              disabled={busy || manageBlocked}
              onClick={() => onUninstall(cap, title)}
            >
              {copy.uninstall}
            </button>
            {needsWorkbenchAuth && (
              <span className="tv-plugin-hint">
                需在工作模式 HUB 完成授权或密钥配置
              </span>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function TVPluginSettings({
  onOpenStore,
}: {
  onOpenStore?: () => void;
} = {}) {
  const actor = currentActorId(),
    cache = useQueryClient(),
    action = useTVAction(),
    locale = useContext(I18nContext)?.locale || "zh-CN",
    copy = pluginStoreCopy(locale),
    hubPluginsCopy = hubCopy(locale).plugins;
  const [view, setView] = useState<PluginDirectoryView>("featured"),
    [search, setSearch] = useState(""),
    [showManual, setShowManual] = useState(false),
    [confirm, setConfirm] = useState<UninstallConfirmTarget | null>(null),
    [permReview, setPermReview] = useState<PermissionReviewState | null>(null),
    [config, setConfig] = useState<{
      id: string;
      values: Record<string, unknown>;
    } | null>(null);
  const deferredSearch = useDeferredValue(search.trim());
  const isAccountFree = getToken() === ACCOUNT_FREE_TOKEN;
  const catalog = useCapabilityMarketCatalog({
    view,
    source: view === "installed" ? "" : "echo",
    showManual: view === "all" ? showManual : false,
    serverQuery: view === "all" ? deferredSearch : "",
    isAccountFree,
  });
  const plugins = useQuery({
    queryKey: ["tv-settings", actor, "plugins"],
    queryFn: hubListPlugins,
    retry: false,
  });

  const refresh = async () => {
    await Promise.all([
      cache.invalidateQueries({ queryKey: ["tv-settings", actor] }),
      cache.invalidateQueries({ queryKey: ["tv-plugin-store"] }),
      cache.invalidateQueries({ queryKey: ["plugins", "hub"] }),
      cache.invalidateQueries({ queryKey: ["hub", "capability-market"] }),
      cache.invalidateQueries({ queryKey: CAPABILITY_SURFACE_QUERY_KEY }),
    ]);
  };

  const runLifecycle = (
    id: string,
    lifecycleAction: HubLifecycleAction,
    feedback: string,
  ) =>
    void action.run(async () => {
      await hubChangeLifecycle(id, lifecycleAction);
      await refresh();
    }, feedback);

  const onInstallCapability = (cap: CapabilityInfo) => {
    const title = cap.name_zh || cap.name;
    if (cap.is_codex_marketplace) {
      void action.run(async () => {
        const res = await installCapability(cap.id);
        catalog.patchItem(cap.id, (item) => ({
          ...item,
          installed: res.installed ?? true,
          enabled: res.enabled ?? true,
        }));
        await refresh();
      }, copy.installed(title));
      return;
    }
    void action.run(async () => {
      const plan = await getCapabilityInstallPlan(cap.id);
      if (!plan.can_install) {
        throw new Error(plan.blockers.join("，") || "当前无法安装该插件");
      }
      if (plan.permissions.length > 0) {
        setPermReview({ capability: cap, mode: "install", plan });
        return;
      }
      const res = await installCapability(cap.id, plan.plan_id);
      const permissions = res.permissions ?? plan.permissions;
      let enabled = res.enabled ?? false;
      if (!cap.model_provider) {
        await setCapabilityEnabled(cap.id, true, permissions);
        enabled = true;
      }
      catalog.patchItem(cap.id, (item) => ({
        ...item,
        installed: true,
        enabled,
        permissions,
        permissions_granted: permissions,
        permission_review_required: false,
        permission_active: enabled,
      }));
      await refresh();
    }, "");
  };

  const onReviewCapabilityPermissions = (cap: CapabilityInfo) => {
    void action.run(async () => {
      const plan = await getCapabilityInstallPlan(cap.id);
      if (!plan.can_install) {
        throw new Error(plan.blockers.join("，") || "当前无法启用该插件");
      }
      setPermReview({ capability: cap, mode: "enable", plan });
    }, "");
  };

  const onToggleCapabilityEnabled = (cap: CapabilityInfo) => {
    const nextEnabled = !cap.enabled;
    void action.run(async () => {
      await setCapabilityEnabled(cap.id, nextEnabled);
      catalog.patchItem(cap.id, (item) => ({ ...item, enabled: nextEnabled }));
      await refresh();
    }, "插件状态已更新");
  };

  const confirmPermissionReview = () => {
    const review = permReview;
    if (!review) return;
    const title = review.capability.name_zh || review.capability.name;
    void action.run(async () => {
      const permissions = review.plan.permissions;
      if (review.mode === "install") {
        const res = await installCapability(
          review.capability.id,
          review.plan.plan_id,
        );
        const granted = res.permissions ?? permissions;
        let enabled = res.enabled ?? false;
        if (!review.capability.model_provider) {
          await setCapabilityEnabled(review.capability.id, true, granted);
          enabled = true;
        }
        catalog.patchItem(review.capability.id, (item) => ({
          ...item,
          installed: true,
          enabled,
          permissions: granted,
          permissions_granted: granted,
          permission_review_required: false,
          permission_active: enabled,
        }));
      } else {
        await setCapabilityEnabled(
          review.capability.id,
          true,
          permissions,
          review.plan.plan_id,
        );
        catalog.patchItem(review.capability.id, (item) => ({
          ...item,
          enabled: true,
          permissions,
          permissions_granted: permissions,
          permission_review_required: false,
          permission_active: true,
        }));
      }
      setPermReview(null);
      await refresh();
    }, copy.installed(title));
  };

  const storePlugins = filterStorePlugins(plugins.data ?? [], {
    excludeIds: HUB_APPLICATION_PLUGIN_IDS,
    installedOnly: view === "installed",
    searchQuery: view === "all" ? deferredSearch : "",
    copy,
  });

  const featuredCapabilities = useMemo(
    () => (view === "featured" ? selectFeaturedCapabilities(catalog.items) : []),
    [catalog.items, view],
  );

  const categorizedSections = useMemo(() => {
    if (view !== "all") return [];
    const buckets = new Map<CapabilityCategoryId, CapabilityInfo[]>();
    for (const category of CAPABILITY_CATEGORIES) buckets.set(category.id, []);
    for (const capability of catalog.items) {
      if (capability.installed) {
        buckets.get("installed")?.push(capability);
      } else {
        buckets.get(capabilityCategory(capability))?.push(capability);
      }
    }
    return CAPABILITY_CATEGORIES.map((category) => ({
      ...category,
      items: buckets.get(category.id) ?? [],
    })).filter((category) => category.items.length > 0);
  }, [catalog.items, view]);

  const installedCapabilities = useMemo(
    () => catalog.items.filter((cap) => cap.installed),
    [catalog.items],
  );

  const installedLocalCount = useMemo(
    () =>
      filterStorePlugins(plugins.data ?? [], {
        excludeIds: HUB_APPLICATION_PLUGIN_IDS,
        installedOnly: true,
        copy,
      }).length,
    [copy, plugins.data],
  );
  const installedCount = installedCapabilities.length + installedLocalCount;

  const viewHint =
    view === "featured"
      ? hubPluginsCopy.featuredHint
      : view === "all"
        ? hubPluginsCopy.allHint
        : "已安装的插件与本地扩展，可直接启停、配置或卸载。";

  const noResultsInAll =
    view === "all" &&
    !catalog.loading &&
    !catalog.queryError &&
    !isAccountFree &&
    categorizedSections.length === 0 &&
    storePlugins.length === 0;

  const noInstalledItems =
    view === "installed" &&
    !catalog.loading &&
    !plugins.isLoading &&
    !catalog.queryError &&
    !plugins.isError &&
    installedCapabilities.length === 0 &&
    storePlugins.length === 0;

  return (
    <section>
      <h3>{hubPluginsCopy.allHeading}</h3>
      {onOpenStore && (
        <div className="tv-actions" style={{ marginBottom: "0.9em" }}>
          <button
            data-tv-focus
            className="tv-primary"
            onClick={onOpenStore}
          >
            打开全屏应用市场
          </button>
        </div>
      )}
      <div
        className="tv-plugin-tabs"
        role="tablist"
        aria-label={hubPluginsCopy.viewLabel}
      >
        <button
          data-tv-focus
          role="tab"
          aria-selected={view === "featured"}
          onClick={() => setView("featured")}
        >
          {hubPluginsCopy.featured}
        </button>
        <button
          data-tv-focus
          role="tab"
          aria-selected={view === "all"}
          onClick={() => setView("all")}
        >
          {hubPluginsCopy.all}
          {!isAccountFree && catalog.total > 0 ? ` (${catalog.total})` : ""}
        </button>
        <button
          data-tv-focus
          role="tab"
          aria-selected={view === "installed"}
          onClick={() => setView("installed")}
        >
          {hubPluginsCopy.installed}
          {installedCount > 0 ? ` (${installedCount})` : ""}
        </button>
      </div>
      <p className="tv-muted">{viewHint}</p>

      {view === "all" && (
        <div className="tv-plugin-toolbar">
          <TVTextField
            label="搜索插件"
            value={search}
            onChange={setSearch}
            placeholder="搜索插件、连接器或 MCP…"
          />
          <div className="tv-plugin-toolbar-actions">
            {search && (
              <button data-tv-focus onClick={() => setSearch("")}>
                清空搜索
              </button>
            )}
            <button
              data-tv-focus
              aria-pressed={showManual}
              onClick={() => setShowManual((v) => !v)}
            >
              需手动配置密钥：{showManual ? "显示" : "隐藏"}
            </button>
          </div>
        </div>
      )}

      {isAccountFree && (
        <p role="status" className="tv-muted">
          {hubPluginsCopy.accountFreeHint}
        </p>
      )}
      {!isAccountFree && catalog.loading && (
        <p className="tv-muted">正在读取插件目录…</p>
      )}
      {!isAccountFree && catalog.queryError && (
        <p role="alert">
          {catalog.queryError}
          <button data-tv-focus onClick={() => void catalog.reload()}>
            重试
          </button>
        </p>
      )}

      {!isAccountFree &&
        view === "featured" &&
        featuredCapabilities.length > 0 && (
          <div className="tv-plugin-group">
            <div className="tv-plugin-group-head">
              <h4>{hubPluginsCopy.featuredHeading}</h4>
              <span className="tv-plugin-count">
                {featuredCapabilities.length}
              </span>
            </div>
            {featuredCapabilities.map((cap) => (
              <TVCapabilityCard
                key={`${cap.source}:${cap.id}`}
                capability={cap}
                copy={copy}
                busy={action.busy}
                onInstall={onInstallCapability}
                onReviewPermissions={onReviewCapabilityPermissions}
                onToggleEnabled={onToggleCapabilityEnabled}
                onUninstall={(target, title) =>
                  setConfirm({ kind: "capability", id: target.id, name: title })
                }
              />
            ))}
          </div>
        )}

      {!isAccountFree &&
        view === "all" &&
        categorizedSections.map((section) => (
          <div className="tv-plugin-group" key={section.id}>
            <div className="tv-plugin-group-head">
              <h4>{section.label}</h4>
              <span className="tv-plugin-count">{section.items.length}</span>
            </div>
            {section.items.map((cap) => (
              <TVCapabilityCard
                key={`${cap.source}:${cap.id}`}
                capability={cap}
                copy={copy}
                busy={action.busy}
                onInstall={onInstallCapability}
                onReviewPermissions={onReviewCapabilityPermissions}
                onToggleEnabled={onToggleCapabilityEnabled}
                onUninstall={(target, title) =>
                  setConfirm({ kind: "capability", id: target.id, name: title })
                }
              />
            ))}
          </div>
        ))}

      {!isAccountFree &&
        view === "all" &&
        !catalog.loading &&
        catalog.loadedOffset < catalog.total && (
          <div className="tv-plugin-more">
            <button
              data-tv-focus
              disabled={catalog.loadingMore}
              onClick={() => void catalog.loadMore()}
            >
              {catalog.loadingMore
                ? "加载中…"
                : `加载更多 (${catalog.total - catalog.loadedOffset})`}
            </button>
          </div>
        )}

      {!isAccountFree &&
        view === "installed" &&
        installedCapabilities.length > 0 && (
          <div className="tv-plugin-group">
            <div className="tv-plugin-group-head">
              <h4>已安装插件</h4>
              <span className="tv-plugin-count">
                {installedCapabilities.length}
              </span>
            </div>
            {installedCapabilities.map((cap) => (
              <TVCapabilityCard
                key={`${cap.source}:${cap.id}`}
                capability={cap}
                copy={copy}
                busy={action.busy}
                onInstall={onInstallCapability}
                onReviewPermissions={onReviewCapabilityPermissions}
                onToggleEnabled={onToggleCapabilityEnabled}
                onUninstall={(target, title) =>
                  setConfirm({ kind: "capability", id: target.id, name: title })
                }
              />
            ))}
          </div>
        )}

      {(plugins.isError || storePlugins.length > 0) && (
        <div className="tv-plugin-group" data-testid="tv-local-plugin-store">
          <div className="tv-plugin-group-head">
            <h4>{copy.sectionTitle}</h4>
            {storePlugins.length > 0 && (
              <span className="tv-plugin-count">{storePlugins.length}</span>
            )}
          </div>
          <p className="tv-muted">{copy.sectionHint}</p>
          {plugins.isError && (
            <p role="alert">
              {copy.unavailable}
              <button data-tv-focus onClick={() => void refresh()}>
                重试
              </button>
            </p>
          )}
          {storePlugins.map((p) => {
            const title = pluginTitle(p, copy);
            const description =
              copy.plugins[p.id]?.description || p.description || "";
            const badge = tvPluginBadge(p, copy);
            const installed = p.installed !== false;
            const configurable =
              installed &&
              (p.loaded || Object.keys(p.config_schema ?? {}).length > 0);
            return (
              <div
                className="tv-plugin-card"
                data-testid={`tv-optional-plugin-${p.id}`}
                key={p.id}
              >
                <div className="tv-plugin-head">
                  <EchoEntityIcon
                    id={p.id || p.name}
                    name={title}
                    tags={description ? [description] : undefined}
                    kind="plugin"
                    size="xl"
                    className="tv-plugin-icon"
                  />
                  <div className="tv-plugin-meta">
                    <div className="tv-plugin-title-row">
                      <h4>
                        {title} · {p.version}
                      </h4>
                      <span
                        className={`tv-plugin-status tv-plugin-status-${badge.tone}`}
                      >
                        <span
                          className="tv-plugin-status-dot"
                          aria-hidden="true"
                        />
                        {badge.label}
                      </span>
                    </div>
                    {description && (
                      <p className="tv-plugin-desc">{description}</p>
                    )}
                    {p.error && (
                      <p role="alert" className="tv-plugin-error">
                        {p.error}
                      </p>
                    )}
                  </div>
                </div>
                <div className="tv-actions">
                  {!installed ? (
                    <button
                      data-tv-focus
                      disabled={action.busy}
                      onClick={() =>
                        runLifecycle(p.id, "install", copy.installed(title))
                      }
                    >
                      {copy.install} {title}
                    </button>
                  ) : (
                    <>
                      <button
                        data-tv-focus
                        disabled={action.busy}
                        onClick={() =>
                          runLifecycle(
                            p.id,
                            p.enabled ? "disable" : "enable",
                            "插件状态已更新",
                          )
                        }
                      >
                        {p.enabled ? copy.disable : copy.enable} {title}
                      </button>
                      <button
                        data-tv-focus
                        disabled={action.busy}
                        onClick={() =>
                          setConfirm({ kind: "local", id: p.id, name: title })
                        }
                      >
                        {copy.uninstall}
                      </button>
                      {configurable && (
                        <button
                          data-tv-focus
                          disabled={action.busy}
                          onClick={() =>
                            void action.run(
                              async () =>
                                setConfig({
                                  id: p.id,
                                  values: await hubGetPluginConfig(p.id),
                                }),
                              "配置已读取",
                            )
                          }
                        >
                          配置 {title}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {noResultsInAll && (
        <p className="tv-muted">
          {deferredSearch
            ? `没有与“${deferredSearch}”匹配的插件。`
            : "当前没有可显示的插件。"}
        </p>
      )}
      {noInstalledItems && (
        <p className="tv-muted">
          还没有已安装的插件，可前往「{hubPluginsCopy.featured}」或「
          {hubPluginsCopy.all}」按需安装。
        </p>
      )}

      {config && (
        <TVPluginConfig
          id={config.id}
          values={config.values}
          onClose={() => setConfig(null)}
          onSaved={refresh}
        />
      )}
      {action.feedback}
      {permReview && (
        <TVPluginPermissionDialog
          review={permReview}
          busy={action.busy}
          onCancel={() => setPermReview(null)}
          onConfirm={confirmPermissionReview}
        />
      )}
      {confirm && (
        <TVPluginUninstallDialog
          target={confirm}
          busy={action.busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() =>
            void action.run(async () => {
              if (confirm.kind === "local") {
                await hubChangeLifecycle(confirm.id, "uninstall");
              } else {
                await uninstallCapability(confirm.id);
                catalog.patchItem(confirm.id, (item) => ({
                  ...item,
                  installed: false,
                  enabled: false,
                }));
              }
              setConfirm(null);
              await refresh();
            }, confirm.kind === "local" ? "插件实例已卸载" : "插件已卸载")
          }
        />
      )}
    </section>
  );
}
