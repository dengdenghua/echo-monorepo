import {
  useContext,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CAPABILITY_CATEGORIES,
  capabilityCategory,
  type CapabilityCategoryId,
} from "@/components/store/capability-categories";
import {
  HUB_APPLICATION_PLUGIN_IDS,
  filterStorePlugins,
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
import {
  hubChangeLifecycle,
  hubGetPluginConfig,
  hubListPlugins,
  type HubLifecycleAction,
} from "@/core/plugins/api";
import { CAPABILITY_SURFACE_QUERY_KEY } from "@/core/plugins/use-capability-surface";
import {
  TVPluginConfig,
  TVPluginPermissionDialog,
  TVPluginUninstallDialog,
  selectFeaturedCapabilities,
  type PermissionReviewState,
  type UninstallConfirmTarget,
} from "./plugin-shared";
import { TVPluginDetailDialog } from "./plugin-store-cards";
import { TVPluginStoreFeaturedTab } from "./plugin-store-featured";
import {
  TVPluginStoreAppsTab,
  TVPluginStoreCategoriesTab,
  TVPluginStoreInstalledTab,
  TVPluginStoreSearchTab,
} from "./plugin-store-tabs";
import {
  matchesCapabilityQuery,
  PAGE_SIZE,
  type InstalledSourceFilter,
  type SelectedPluginTarget,
  type StoreCategoryFilter,
  type StoreTab,
  type TVBuiltinAppItem,
} from "./plugin-store-types";
import { useTVAction } from "./settings-shared";
import "./plugin-store.css";

export type { StoreTab, TVBuiltinAppItem };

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
            [
              "apps",
              builtinApps.length > 0
                ? `应用 (${builtinApps.length})`
                : "本地内置",
            ],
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
        <TVPluginStoreFeaturedTab
          spotlightCap={spotlightCap}
          allCapabilities={allCapabilities}
          categoryBuckets={categoryBuckets}
          builtinApps={builtinApps}
          localPlugins={localPlugins}
          featuredCapabilities={featuredCapabilities}
          installedCount={installedCount}
          isAccountFree={isAccountFree}
          busy={action.busy}
          copy={copy}
          setSpotlightId={setSpotlightId}
          setSelected={setSelected}
          openCategory={openCategory}
          setTab={setTab}
          onInstallCapability={onInstallCapability}
        />
      )}

      {tab === "apps" && (
        <TVPluginStoreAppsTab
          builtinApps={builtinApps}
          localPlugins={localPlugins}
          isError={pluginsQuery.isError}
          isLoading={pluginsQuery.isLoading}
          copy={copy}
          refresh={refresh}
          setSelected={setSelected}
        />
      )}

      {tab === "categories" && (
        <TVPluginStoreCategoriesTab
          category={category}
          categoryEntries={categoryEntries}
          activeCategoryItems={activeCategoryItems}
          localPlugins={localPlugins}
          visibleLimit={visibleLimit}
          setVisibleLimit={setVisibleLimit}
          showManual={showManual}
          setShowManual={setShowManual}
          isAccountFree={isAccountFree}
          isCatalogPending={catalogQuery.isPending}
          copy={copy}
          openCategory={openCategory}
          setSelected={setSelected}
        />
      )}

      {tab === "installed" && (
        <TVPluginStoreInstalledTab
          installedCount={installedCount}
          installedFilter={installedFilter}
          setInstalledFilter={setInstalledFilter}
          installedCapabilities={installedCapabilities}
          installedLocalPlugins={installedLocalPlugins}
          copy={copy}
          setTab={setTab}
          setSelected={setSelected}
        />
      )}

      {tab === "search" && (
        <TVPluginStoreSearchTab
          search={search}
          setSearch={setSearch}
          deferredSearch={deferredSearch}
          showManual={showManual}
          setShowManual={setShowManual}
          searchedBuiltinApps={searchedBuiltinApps}
          searchedCapabilities={searchedCapabilities}
          searchedLocalPlugins={searchedLocalPlugins}
          copy={copy}
          setSelected={setSelected}
        />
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
