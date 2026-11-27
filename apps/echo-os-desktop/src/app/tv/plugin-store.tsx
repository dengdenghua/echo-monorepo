import {
  useContext,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Briefcase,
  Code2,
  Grid2X2,
  Layers,
  Palette,
  PackageCheck,
  Puzzle,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import {
  AUTH_LABEL,
  CAPABILITY_CATEGORIES,
  DEFAULT_TYPE_META,
  TYPE_META,
  capabilityCategory,
  type CapabilityCategoryId,
} from "@/components/store/capability-categories";
import {
  HUB_APPLICATION_PLUGIN_IDS,
  filterStorePlugins,
  pluginTitle,
} from "@/components/workspace/agents/plugin-store-section";
import {
  getCapabilityInstallPlan,
  installCapability,
  listCapabilities,
  setCapabilityEnabled,
  uninstallCapability,
  type CapabilityInfo,
  type CapabilityListResponse,
} from "@/core/agents/agent-world-api";
import { ACCOUNT_FREE_TOKEN, currentActorId, getToken } from "@/core/auth/api";
import { I18nContext } from "@/core/i18n/context";
import { hubCopy } from "@/core/i18n/locales/hub";
import { pluginStoreCopy } from "@/core/i18n/locales/plugin-store";
import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";
import type { EchoGlassIconId } from "@/core/icons/echo-glass-icons";
import {
  hubChangeLifecycle,
  hubGetPluginConfig,
  hubListPlugins,
  type HubLifecycleAction,
} from "@/core/plugins/api";
import type { HubPluginInfo } from "@/core/plugins/types";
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
import { useTVDialogFocus } from "./use-tv-focus";
import "./plugin-store.css";

export type StoreTab =
  | "featured"
  | "apps"
  | "categories"
  | "installed"
  | "search";

export type TVBuiltinAppItem = {
  id: string;
  title: string;
  subtitle: string;
  icon: EchoGlassIconId;
  toneClass?: string;
  onOpen: () => void;
};

type StoreCategoryFilter =
  | "all"
  | Exclude<CapabilityCategoryId, "installed">
  | "local";
type InstalledSourceFilter = "all" | "marketplace" | "local";
type SelectedPluginTarget =
  | { kind: "capability"; id: string }
  | { kind: "local"; id: string };

const PAGE_SIZE = 24;
const HOT_SEARCH_TERMS = [
  "飞书",
  "钉钉",
  "企业微信",
  "腾讯文档",
  "Figma",
  "GitHub",
  "Notion",
  "Linear",
  "安卓控制",
  "腾讯会议",
  "剪辑",
] as const;

const CATEGORY_ICONS: Record<StoreCategoryFilter, typeof Grid2X2> = {
  all: Grid2X2,
  featured: Sparkles,
  productivity: Briefcase,
  creative: Palette,
  developer: Code2,
  business: TrendingUp,
  other: Layers,
  local: Puzzle,
};

function matchesCapabilityQuery(cap: CapabilityInfo, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  return [
    cap.id,
    cap.name,
    cap.name_zh,
    cap.description,
    cap.description_zh,
    cap.author,
    cap.category,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .includes(q);
}

function TVStoreCapabilityCard({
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

function TVStoreLocalPluginCard({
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

function TVPluginDetailDialog({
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

function TVBuiltinAppsGrid({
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

export function TVPluginStore({
  builtinApps = [],
  initialTab = "featured",
  initialTabSeq = 0,
  onOpenWorkbenchHub,
}: {
  builtinApps?: readonly TVBuiltinAppItem[];
  initialTab?: StoreTab;
  initialTabSeq?: number;
  onOpenWorkbenchHub?: () => void;
}) {
  const actor = currentActorId(),
    cache = useQueryClient(),
    action = useTVAction(),
    locale = useContext(I18nContext)?.locale || "zh-CN",
    copy = pluginStoreCopy(locale),
    hubPluginsCopy = hubCopy(locale).plugins;

  const [tab, setTab] = useState<StoreTab>(initialTab),
    [category, setCategory] = useState<StoreCategoryFilter>("all"),
    [installedFilter, setInstalledFilter] =
      useState<InstalledSourceFilter>("all"),
    [showManual, setShowManual] = useState(false),
    [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE),
    [search, setSearch] = useState(""),
    [spotlightId, setSpotlightId] = useState<string>(""),
    [selected, setSelected] = useState<SelectedPluginTarget | null>(null),
    [permReview, setPermReview] = useState<PermissionReviewState | null>(null),
    [confirm, setConfirm] = useState<UninstallConfirmTarget | null>(null),
    [config, setConfig] = useState<{
      id: string;
      values: Record<string, unknown>;
    } | null>(null);

  const deferredSearch = useDeferredValue(search.trim());

  useEffect(() => {
    setTab(initialTab);
    if (initialTab === "categories") setVisibleLimit(PAGE_SIZE);
  }, [initialTab, initialTabSeq]);

  const isAccountFree = getToken() === ACCOUNT_FREE_TOKEN;
  const catalogQueryKey = [
    "tv-plugin-store",
    actor,
    showManual,
  ] as const;

  const catalogQuery = useQuery<CapabilityListResponse>({
    queryKey: catalogQueryKey,
    enabled: !isAccountFree,
    staleTime: 60_000,
    retry: false,
    queryFn: () =>
      listCapabilities({
        source: "echo",
        limit: 500,
        offset: 0,
        includeManual: showManual,
      }),
  });

  const pluginsQuery = useQuery({
    queryKey: ["tv-settings", actor, "plugins"],
    queryFn: hubListPlugins,
    retry: false,
  });

  const allCapabilities = useMemo(
    () => (isAccountFree ? [] : (catalogQuery.data?.capabilities ?? [])),
    [catalogQuery.data?.capabilities, isAccountFree],
  );

  const localPlugins = useMemo(
    () =>
      filterStorePlugins(pluginsQuery.data ?? [], {
        excludeIds: HUB_APPLICATION_PLUGIN_IDS,
        copy,
      }),
    [copy, pluginsQuery.data],
  );

  const featuredCapabilities = useMemo(
    () => selectFeaturedCapabilities(allCapabilities),
    [allCapabilities],
  );

  const spotlightCap = useMemo(
    () =>
      featuredCapabilities.find((cap) => cap.id === spotlightId) ??
      featuredCapabilities[0],
    [featuredCapabilities, spotlightId],
  );

  const categoryBuckets = useMemo(() => {
    const out: Record<Exclude<CapabilityCategoryId, "installed">, CapabilityInfo[]> =
      {
        featured: [],
        productivity: [],
        creative: [],
        developer: [],
        business: [],
        other: [],
      };
    for (const cap of allCapabilities) {
      const cat = capabilityCategory(cap);
      if (cat !== "installed") out[cat].push(cap);
    }
    return out;
  }, [allCapabilities]);

  const installedCapabilities = useMemo(
    () => allCapabilities.filter((cap) => cap.installed),
    [allCapabilities],
  );
  const installedLocalPlugins = useMemo(
    () =>
      filterStorePlugins(pluginsQuery.data ?? [], {
        excludeIds: HUB_APPLICATION_PLUGIN_IDS,
        installedOnly: true,
        copy,
      }),
    [copy, pluginsQuery.data],
  );
  const installedCount =
    installedCapabilities.length + installedLocalPlugins.length;

  const patchCapability = (
    capabilityId: string,
    updater: (cap: CapabilityInfo) => CapabilityInfo,
  ) => {
    cache.setQueryData<CapabilityListResponse>(catalogQueryKey, (current) =>
      current
        ? {
            ...current,
            capabilities: current.capabilities.map((cap) =>
              cap.id === capabilityId ? updater(cap) : cap,
            ),
          }
        : current,
    );
  };

  const refresh = async () => {
    await Promise.all([
      cache.invalidateQueries({ queryKey: ["tv-plugin-store"] }),
      cache.invalidateQueries({ queryKey: ["tv-settings", actor] }),
      cache.invalidateQueries({ queryKey: ["plugins", "hub"] }),
      cache.invalidateQueries({ queryKey: ["hub", "capability-market"] }),
      cache.invalidateQueries({ queryKey: CAPABILITY_SURFACE_QUERY_KEY }),
    ]);
  };

  const openCategory = (next: StoreCategoryFilter) => {
    setCategory(next);
    setVisibleLimit(PAGE_SIZE);
    setTab("categories");
  };

  const onInstallCapability = (cap: CapabilityInfo) => {
    const title = cap.name_zh || cap.name;
    if (cap.is_codex_marketplace) {
      void action.run(async () => {
        const res = await installCapability(cap.id);
        patchCapability(cap.id, (item) => ({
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
      patchCapability(cap.id, (item) => ({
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

  const onReviewPermissions = (cap: CapabilityInfo) => {
    void action.run(async () => {
      const plan = await getCapabilityInstallPlan(cap.id);
      if (!plan.can_install) {
        throw new Error(plan.blockers.join("，") || "当前无法启用该插件");
      }
      setPermReview({ capability: cap, mode: "enable", plan });
    }, "");
  };

  const onToggleCapability = (cap: CapabilityInfo) => {
    const nextEnabled = !cap.enabled;
    void action.run(async () => {
      await setCapabilityEnabled(cap.id, nextEnabled);
      patchCapability(cap.id, (item) => ({ ...item, enabled: nextEnabled }));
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
        patchCapability(review.capability.id, (item) => ({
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
        patchCapability(review.capability.id, (item) => ({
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

  const runLocalLifecycle = (
    id: string,
    lifecycleAction: HubLifecycleAction,
    feedback: string,
  ) =>
    void action.run(async () => {
      await hubChangeLifecycle(id, lifecycleAction);
      await refresh();
    }, feedback);

  const openLocalConfig = (id: string) =>
    void action.run(async () => {
      setConfig({ id, values: await hubGetPluginConfig(id) });
    }, "");

  const categoryEntries: ReadonlyArray<{
    id: StoreCategoryFilter;
    label: string;
    count: number;
  }> = [
    { id: "all", label: "全部", count: allCapabilities.length },
    ...CAPABILITY_CATEGORIES.filter(
      (c): c is { id: Exclude<CapabilityCategoryId, "installed">; label: string } =>
        c.id !== "installed",
    ).map((c) => ({
      id: c.id,
      label: c.label,
      count: categoryBuckets[c.id].length,
    })),
    { id: "local", label: copy.sectionTitle, count: localPlugins.length },
  ];

  const activeCategoryItems = useMemo(() => {
    if (category === "all") return allCapabilities;
    if (category === "local") return [];
    return categoryBuckets[category];
  }, [allCapabilities, category, categoryBuckets]);

  const searchedCapabilities = useMemo(
    () =>
      allCapabilities.filter((cap) =>
        matchesCapabilityQuery(cap, deferredSearch),
      ),
    [allCapabilities, deferredSearch],
  );
  const searchedBuiltinApps = useMemo(() => {
    const q = deferredSearch.toLowerCase();
    if (!q) return builtinApps;
    return builtinApps.filter((app) =>
      `${app.id} ${app.title} ${app.subtitle}`.toLowerCase().includes(q),
    );
  }, [builtinApps, deferredSearch]);
  const searchedLocalPlugins = useMemo(
    () =>
      filterStorePlugins(pluginsQuery.data ?? [], {
        excludeIds: HUB_APPLICATION_PLUGIN_IDS,
        searchQuery: deferredSearch,
        copy,
      }),
    [copy, deferredSearch, pluginsQuery.data],
  );

  const selectedCapability =
    selected?.kind === "capability"
      ? allCapabilities.find((cap) => cap.id === selected.id)
      : undefined;
  const selectedLocalPlugin =
    selected?.kind === "local"
      ? localPlugins.find((plugin) => plugin.id === selected.id)
      : undefined;

  const totalCatalogCount =
    allCapabilities.length + localPlugins.length + builtinApps.length;

  return (
    <section className="tv-section tv-library tv-store" aria-label="应用市场">
      <div className="tv-store-head">
        <div>
          <p className="tv-eyebrow">ECHO OS · 应用与插件市场</p>
          <h1>应用市场</h1>
        </div>
        <div className="tv-store-stats" aria-live="polite">
          {isAccountFree ? (
            <span>
              {builtinApps.length > 0 ? `${builtinApps.length} 项应用 · ` : ""}
              {localPlugins.length} 项本地内置 · {installedLocalPlugins.length}{" "}
              项已安装
            </span>
          ) : (
            <span>
              共 {catalogQuery.isPending ? "…" : totalCatalogCount} 项 ·{" "}
              {builtinApps.length > 0 ? `${builtinApps.length} 项应用 · ` : ""}
              {catalogQuery.isPending ? "…" : installedCount} 项已装 ·{" "}
              {localPlugins.length} 项本地内置
            </span>
          )}
        </div>
      </div>

      <div
        className="tv-store-tabs"
        role="tablist"
        aria-label="应用市场分区"
      >
        {(
          [
            ["featured", "精选"],
            ["apps", builtinApps.length > 0 ? `应用 (${builtinApps.length})` : "本地内置"],
            ["categories", "分类"],
            [
              "installed",
              installedCount > 0 ? `管理 (${installedCount})` : "管理",
            ],
            ["search", "搜索"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            data-tv-focus
            data-tv-initial={tab === id || undefined}
            aria-selected={tab === id}
            onClick={() => {
              setTab(id);
              if (id === "categories") setVisibleLimit(PAGE_SIZE);
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {isAccountFree && (
        <p role="status" className="tv-muted">
          {hubPluginsCopy.accountFreeHint}
        </p>
      )}
      {!isAccountFree && catalogQuery.isPending && (
        <p className="tv-muted">正在读取插件市场目录…</p>
      )}
      {!isAccountFree && catalogQuery.isError && (
        <p role="alert">
          读取插件市场失败。
          <button data-tv-focus onClick={() => void catalogQuery.refetch()}>
            重试
          </button>
        </p>
      )}

      {tab === "featured" && (
        <>
          <div className="tv-store-bento">
            <div className="tv-store-hero">
              {spotlightCap ? (
                <>
                  <div className="tv-store-hero-top">
                    <TVCapabilityIcon
                      capability={spotlightCap}
                      title={spotlightCap.name_zh || spotlightCap.name}
                      className="tv-store-hero-icon"
                    />
                    <div className="tv-store-hero-meta">
                      <span className="tv-store-hero-eyebrow">精选推荐</span>
                      <h2>
                        {spotlightCap.name_zh || spotlightCap.name}
                        {spotlightCap.version
                          ? ` · v${spotlightCap.version}`
                          : ""}
                      </h2>
                      <div className="tv-store-hero-tags">
                        <span className="tv-plugin-tag">
                          {(TYPE_META[spotlightCap.type] ?? DEFAULT_TYPE_META)
                            .label}
                        </span>
                        {spotlightCap.author && (
                          <span className="tv-plugin-tag">
                            来自 {spotlightCap.author}
                          </span>
                        )}
                        {(() => {
                          const badge = tvCapabilityBadge(spotlightCap, copy);
                          return (
                            <span
                              className={`tv-plugin-status tv-plugin-status-${badge.tone}`}
                            >
                              <span
                                className="tv-plugin-status-dot"
                                aria-hidden="true"
                              />
                              {badge.label}
                            </span>
                          );
                        })()}
                      </div>
                    </div>
                  </div>
                  {(spotlightCap.description_zh ||
                    spotlightCap.description) && (
                    <p className="tv-store-hero-desc">
                      {spotlightCap.description_zh || spotlightCap.description}
                    </p>
                  )}
                  <div className="tv-actions">
                    {!spotlightCap.installed ? (
                      <button
                        type="button"
                        data-tv-focus
                        className="tv-primary"
                        disabled={
                          action.busy || spotlightCap.installable === false
                        }
                        onClick={() => onInstallCapability(spotlightCap)}
                      >
                        立即安装
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-tv-focus
                        className="tv-primary"
                        onClick={() =>
                          setSelected({
                            kind: "capability",
                            id: spotlightCap.id,
                          })
                        }
                      >
                        管理 / 查看详情
                      </button>
                    )}
                    <button
                      type="button"
                      data-tv-focus
                      onClick={() =>
                        setSelected({
                          kind: "capability",
                          id: spotlightCap.id,
                        })
                      }
                    >
                      查看详情
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="tv-store-hero-meta">
                    <span className="tv-store-hero-eyebrow">
                      {copy.sectionTitle}
                    </span>
                    <h2>按需扩展大屏与智能体工具</h2>
                  </div>
                  <p className="tv-store-hero-desc">{copy.sectionHint}</p>
                  <div className="tv-actions">
                    <button
                      type="button"
                      data-tv-focus
                      className="tv-primary"
                      onClick={() => openCategory("local")}
                    >
                      浏览本地内置插件
                    </button>
                  </div>
                </>
              )}
            </div>

            <div className="tv-store-metro" aria-label="快捷分类入口">
              <button
                type="button"
                data-tv-focus
                className="tv-store-metro-tile tv-store-metro-blue"
                onClick={() => openCategory("all")}
              >
                <Grid2X2 aria-hidden="true" />
                <span>
                  <strong>全部插件</strong>
                  <small>{allCapabilities.length} 项完整目录</small>
                </span>
              </button>
              <button
                type="button"
                data-tv-focus
                className="tv-store-metro-tile tv-store-metro-cyan"
                onClick={() => openCategory("productivity")}
              >
                <Briefcase aria-hidden="true" />
                <span>
                  <strong>效率办公</strong>
                  <small>
                    {categoryBuckets.productivity.length} 项 · 飞书/钉钉/文档
                  </small>
                </span>
              </button>
              <button
                type="button"
                data-tv-focus
                className="tv-store-metro-tile tv-store-metro-violet"
                onClick={() => openCategory("creative")}
              >
                <Palette aria-hidden="true" />
                <span>
                  <strong>创意设计</strong>
                  <small>
                    {categoryBuckets.creative.length} 项 · Figma/Canva/创作
                  </small>
                </span>
              </button>
              <button
                type="button"
                data-tv-focus
                className="tv-store-metro-tile tv-store-metro-emerald"
                onClick={() => openCategory("developer")}
              >
                <Code2 aria-hidden="true" />
                <span>
                  <strong>开发工具</strong>
                  <small>
                    {categoryBuckets.developer.length} 项 · GitHub/Linear/云
                  </small>
                </span>
              </button>
              <button
                type="button"
                data-tv-focus
                className="tv-store-metro-tile tv-store-metro-amber"
                onClick={() =>
                  builtinApps.length > 0 ? setTab("apps") : openCategory("local")
                }
              >
                <Puzzle aria-hidden="true" />
                <span>
                  {builtinApps.length > 0 ? (
                    <>
                      <strong>大屏应用</strong>
                      <small>{builtinApps.length} 项 · 点开即用</small>
                    </>
                  ) : (
                    <>
                      <strong>本地内置</strong>
                      <small>
                        {localPlugins.length} 项 · 剪辑/ComfyUI/3D
                      </small>
                    </>
                  )}
                </span>
              </button>
              <button
                type="button"
                data-tv-focus
                className="tv-store-metro-tile tv-store-metro-rose"
                onClick={() => setTab("installed")}
              >
                <PackageCheck aria-hidden="true" />
                <span>
                  <strong>我的已装</strong>
                  <small>{installedCount} 项已装 · 启停管理</small>
                </span>
              </button>
            </div>
          </div>

          {builtinApps.length > 0 && (
            <div className="tv-store-section">
              <div className="tv-store-section-head">
                <div className="tv-store-section-title">
                  <h2>大屏常用应用</h2>
                  <span className="tv-plugin-count">{builtinApps.length}</span>
                </div>
              </div>
              <TVBuiltinAppsGrid items={builtinApps} />
            </div>
          )}

          {!isAccountFree && featuredCapabilities.length > 0 && (
            <div className="tv-store-section">
              <div className="tv-store-section-head">
                <div className="tv-store-section-title">
                  <h2>热门精选</h2>
                  <span className="tv-plugin-count">
                    {featuredCapabilities.length}
                  </span>
                </div>
              </div>
              <div className="tv-store-grid">
                {featuredCapabilities.map((cap) => (
                  <TVStoreCapabilityCard
                    key={`${cap.source}:${cap.id}`}
                    capability={cap}
                    copy={copy}
                    onSpotlight={setSpotlightId}
                    onSelect={(id) => setSelected({ kind: "capability", id })}
                  />
                ))}
              </div>
            </div>
          )}

          {localPlugins.length > 0 && (
            <div className="tv-store-section">
              <div className="tv-store-section-head">
                <div className="tv-store-section-title">
                  <h2>{copy.sectionTitle}</h2>
                  <span className="tv-plugin-count">{localPlugins.length}</span>
                </div>
              </div>
              <p className="tv-muted">{copy.sectionHint}</p>
              <div className="tv-store-grid">
                {localPlugins.map((plugin) => (
                  <TVStoreLocalPluginCard
                    key={plugin.id}
                    plugin={plugin}
                    copy={copy}
                    onSelect={(id) => setSelected({ kind: "local", id })}
                  />
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {tab === "apps" && (
        <div className="tv-store-section">
          {builtinApps.length > 0 && (
            <div className="tv-store-section">
              <div className="tv-store-section-head">
                <div className="tv-store-section-title">
                  <h2>大屏常用应用</h2>
                  <span className="tv-plugin-count">{builtinApps.length}</span>
                </div>
              </div>
              <TVBuiltinAppsGrid items={builtinApps} />
            </div>
          )}
          <div className="tv-store-section-head">
            <div className="tv-store-section-title">
              <h2>{copy.sectionTitle}</h2>
              <span className="tv-plugin-count">{localPlugins.length}</span>
            </div>
          </div>
          <p className="tv-muted">{copy.sectionHint}</p>
          {pluginsQuery.isError && (
            <p role="alert">
              {copy.unavailable}
              <button data-tv-focus onClick={() => void refresh()}>
                重试
              </button>
            </p>
          )}
          {localPlugins.length > 0 ? (
            <div className="tv-store-grid">
              {localPlugins.map((plugin) => (
                <TVStoreLocalPluginCard
                  key={plugin.id}
                  plugin={plugin}
                  copy={copy}
                  onSelect={(id) => setSelected({ kind: "local", id })}
                />
              ))}
            </div>
          ) : (
            !pluginsQuery.isLoading && (
              <p className="tv-muted">暂无本地内置插件。</p>
            )
          )}
        </div>
      )}

      {tab === "categories" && (
        <div className="tv-store-split">
          <div
            className="tv-store-rail"
            role="tablist"
            aria-label="插件分类"
          >
            {categoryEntries.map((entry) => {
              const Icon = CATEGORY_ICONS[entry.id];
              return (
                <button
                  key={entry.id}
                  type="button"
                  role="tab"
                  data-tv-focus
                  aria-selected={category === entry.id}
                  onClick={() => openCategory(entry.id)}
                >
                  <Icon aria-hidden="true" />
                  <span>{entry.label}</span>
                  <span className="tv-store-rail-count">
                    {!isAccountFree && catalogQuery.isPending && entry.id !== "local"
                      ? "…"
                      : entry.count}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="tv-store-pane">
            <div className="tv-store-section-head">
              <div className="tv-store-section-title">
                <h2>
                  {categoryEntries.find((c) => c.id === category)?.label ??
                    "全部"}
                </h2>
                <span className="tv-plugin-count">
                  {!isAccountFree && catalogQuery.isPending && category !== "local"
                    ? "…"
                    : category === "local"
                      ? localPlugins.length
                      : activeCategoryItems.length}
                </span>
              </div>
              {category !== "local" && (
                <button
                  type="button"
                  data-tv-focus
                  aria-pressed={showManual}
                  onClick={() => setShowManual((v) => !v)}
                >
                  需手动配置密钥：{showManual ? "显示" : "隐藏"}
                </button>
              )}
            </div>

            {category === "local" ? (
              localPlugins.length > 0 ? (
                <div className="tv-store-grid">
                  {localPlugins.map((plugin) => (
                    <TVStoreLocalPluginCard
                      key={plugin.id}
                      plugin={plugin}
                      copy={copy}
                      onSelect={(id) => setSelected({ kind: "local", id })}
                    />
                  ))}
                </div>
              ) : (
                <p className="tv-muted">暂无可显示的本地内置插件。</p>
              )
            ) : activeCategoryItems.length > 0 ? (
              <>
                <div className="tv-store-grid">
                  {activeCategoryItems.slice(0, visibleLimit).map((cap) => (
                    <TVStoreCapabilityCard
                      key={`${cap.source}:${cap.id}`}
                      capability={cap}
                      copy={copy}
                      onSelect={(id) => setSelected({ kind: "capability", id })}
                    />
                  ))}
                </div>
                {activeCategoryItems.length > visibleLimit && (
                  <div className="tv-plugin-more">
                    <button
                      type="button"
                      data-tv-focus
                      onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
                    >
                      展开更多（剩余 {activeCategoryItems.length - visibleLimit}{" "}
                      项）
                    </button>
                  </div>
                )}
              </>
            ) : (
              !catalogQuery.isPending && (
                <p className="tv-muted">当前分类暂无插件。</p>
              )
            )}
          </div>
        </div>
      )}

      {tab === "installed" && (
        <div className="tv-store-section">
          <div className="tv-store-section-head">
            <div className="tv-store-section-title">
              <h2>已安装插件</h2>
              <span className="tv-plugin-count">{installedCount}</span>
            </div>
            <div
              className="tv-store-tabs"
              role="group"
              aria-label="筛选已安装插件"
            >
              {(
                [
                  ["all", `全部已装 (${installedCount})`],
                  ["marketplace", `插件市场 (${installedCapabilities.length})`],
                  ["local", `本地内置 (${installedLocalPlugins.length})`],
                ] as const
              ).map(([filterId, label]) => (
                <button
                  key={filterId}
                  type="button"
                  data-tv-focus
                  aria-selected={installedFilter === filterId}
                  onClick={() => setInstalledFilter(filterId)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {installedCount === 0 ? (
            <div className="tv-empty">
              <Puzzle />
              <h2>还没有已安装的插件</h2>
              <p>前往精选或分类频道挑选常用插件，装好即可在大屏使用。</p>
              <button
                type="button"
                data-tv-focus
                className="tv-primary"
                onClick={() => setTab("featured")}
              >
                去精选市场看看
              </button>
            </div>
          ) : (
            <div className="tv-store-grid">
              {installedFilter !== "local" &&
                installedCapabilities.map((cap) => (
                  <TVStoreCapabilityCard
                    key={`${cap.source}:${cap.id}`}
                    capability={cap}
                    copy={copy}
                    onSelect={(id) => setSelected({ kind: "capability", id })}
                  />
                ))}
              {installedFilter !== "marketplace" &&
                installedLocalPlugins.map((plugin) => (
                  <TVStoreLocalPluginCard
                    key={plugin.id}
                    plugin={plugin}
                    copy={copy}
                    onSelect={(id) => setSelected({ kind: "local", id })}
                  />
                ))}
            </div>
          )}
        </div>
      )}

      {tab === "search" && (
        <div className="tv-store-section">
          <div className="tv-plugin-toolbar">
            <TVTextField
              label="搜索应用与插件"
              value={search}
              onChange={setSearch}
              placeholder="输入应用名、插件名或关键词…"
            />
            <div className="tv-plugin-toolbar-actions">
              {search && (
                <button
                  type="button"
                  data-tv-focus
                  onClick={() => setSearch("")}
                >
                  清空搜索
                </button>
              )}
              <button
                type="button"
                data-tv-focus
                aria-pressed={showManual}
                onClick={() => setShowManual((v) => !v)}
              >
                需手动配置密钥：{showManual ? "显示" : "隐藏"}
              </button>
            </div>
          </div>

          <div className="tv-store-chips" aria-label="热门搜索">
            <span className="tv-store-chips-label">热门搜索：</span>
            {HOT_SEARCH_TERMS.map((term) => (
              <button
                key={term}
                type="button"
                data-tv-focus
                onClick={() => setSearch(term)}
              >
                {term}
              </button>
            ))}
          </div>

          {searchedBuiltinApps.length > 0 && deferredSearch && (
            <div className="tv-store-section">
              <div className="tv-store-section-head">
                <div className="tv-store-section-title">
                  <h2>匹配的大屏应用</h2>
                  <span className="tv-plugin-count">
                    {searchedBuiltinApps.length}
                  </span>
                </div>
              </div>
              <TVBuiltinAppsGrid items={searchedBuiltinApps} />
            </div>
          )}

          {searchedCapabilities.length +
            searchedLocalPlugins.length +
            (deferredSearch ? searchedBuiltinApps.length : 0) >
          0 ? (
            <div className="tv-store-grid">
              {searchedCapabilities.slice(0, 36).map((cap) => (
                <TVStoreCapabilityCard
                  key={`${cap.source}:${cap.id}`}
                  capability={cap}
                  copy={copy}
                  onSelect={(id) => setSelected({ kind: "capability", id })}
                />
              ))}
              {searchedLocalPlugins.map((plugin) => (
                <TVStoreLocalPluginCard
                  key={plugin.id}
                  plugin={plugin}
                  copy={copy}
                  onSelect={(id) => setSelected({ kind: "local", id })}
                />
              ))}
            </div>
          ) : (
            <p className="tv-muted">
              {deferredSearch
                ? `没有与“${deferredSearch}”匹配的应用或插件。`
                : "输入关键词或点选上方热门词开始搜索。"}
            </p>
          )}
        </div>
      )}

      {action.feedback}

      {selected && (selectedCapability || selectedLocalPlugin) && (
        <TVPluginDetailDialog
          capability={selectedCapability}
          localPlugin={selectedLocalPlugin}
          copy={copy}
          busy={action.busy}
          onClose={() => setSelected(null)}
          onInstallCapability={onInstallCapability}
          onReviewPermissions={onReviewPermissions}
          onToggleCapability={onToggleCapability}
          onRequestUninstall={setConfirm}
          onLocalLifecycle={runLocalLifecycle}
          onOpenLocalConfig={openLocalConfig}
          onOpenWorkbenchHub={onOpenWorkbenchHub}
        />
      )}

      {config && (
        <TVPluginConfig
          id={config.id}
          values={config.values}
          onClose={() => setConfig(null)}
          onSaved={refresh}
        />
      )}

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
                patchCapability(confirm.id, (item) => ({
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
