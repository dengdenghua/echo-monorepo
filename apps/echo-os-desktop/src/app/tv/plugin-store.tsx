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
import type { HubPluginInfo } from "@/core/plugins/types";
import { CAPABILITY_SURFACE_QUERY_KEY } from "@/core/plugins/use-capability-surface";
import {
  fetchCinemaPlugins,
  toggleCinemaPlugin,
  type CinemaSourcePlugin,
} from "@/core/tv/cinema";
import { FALLBACK_PLUGINS } from "./cinema-sources-catalog";
import {
  TVPluginConfig,
  TVPluginPermissionDialog,
  TVPluginUninstallDialog,
  selectFeaturedCapabilities,
  type PermissionReviewState,
  type UninstallConfirmTarget,
} from "./plugin-shared";
import { TVPluginDetailDialog } from "./plugin-store-cards";
import {
  TVPluginStoreFeaturedTab,
  type TVSpotlightItem,
} from "./plugin-store-featured";
import { TVOfflinePackageImportDialog } from "./plugin-store-import-dialog";
import {
  TVPluginStoreAppsTab,
  TVPluginStoreCategoriesTab,
  TVPluginStoreInstalledTab,
  TVPluginStoreMediaTab,
  TVPluginStoreSearchTab,
} from "./plugin-store-tabs";
import {
  matchesCapabilityQuery,
  matchesCinemaPluginQuery,
  PAGE_SIZE,
  type InstalledSourceFilter,
  type SelectedPluginTarget,
  type StoreCategoryFilter,
  type StoreTab,
  type TVBuiltinAppItem,
} from "./plugin-store-types";
import { useTVAction } from "./settings-shared";
import {
  isTVRelevantCapability,
  isTVRelevantLocalPlugin,
  TV_BUILTIN_SMARTHOME_ITEMS,
  TV_STORE_CATEGORIES,
  tvCategoryForCapability,
  tvCategoryForCinemaPlugin,
  type TVStoreCategoryId,
} from "./tv-store-curation";
import "./plugin-store.css";

export type { StoreTab, TVBuiltinAppItem };

export function TVPluginStore({
  builtinApps = [],
  initialTab = "featured",
  initialTabSeq = 0,
  onOpenWorkbenchHub,
  onOpenSmartHome,
}: {
  builtinApps?: readonly TVBuiltinAppItem[];
  initialTab?: StoreTab;
  initialTabSeq?: number;
  onOpenWorkbenchHub?: () => void;
  onOpenSmartHome?: (target?: "home-assistant" | "cinema-scenes") => void;
}) {
  const actor = currentActorId(),
    cache = useQueryClient(),
    action = useTVAction(),
    storeRef = useRef<HTMLElement>(null),
    locale = useContext(I18nContext)?.locale || "zh-CN",
    copy = pluginStoreCopy(locale),
    hubPluginsCopy = hubCopy(locale).plugins;

  const [tab, setTab] = useState<StoreTab>(initialTab),
    [category, setCategory] = useState<StoreCategoryFilter>("all"),
    [installedFilter, setInstalledFilter] =
      useState<InstalledSourceFilter>("all"),
    [showDesktopExtras, setShowDesktopExtras] = useState(false),
    [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE),
    [search, setSearch] = useState(""),
    [spotlightKey, setSpotlightKey] = useState<string>(""),
    [selected, setSelected] = useState<SelectedPluginTarget | null>(null),
    [permReview, setPermReview] = useState<PermissionReviewState | null>(null),
    [importOpen, setImportOpen] = useState(false),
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

  useEffect(() => {
    const contentHost = storeRef.current?.closest(".tv-content");
    if (contentHost && "scrollTop" in contentHost) {
      (contentHost as HTMLElement).scrollTop = 0;
    }
    if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
      try {
        window.scrollTo(0, 0);
      } catch {
        /* jsdom without scrollTo layout */
      }
    }
  }, [tab, category]);

  const isAccountFree = getToken() === ACCOUNT_FREE_TOKEN;
  const catalogQueryKey = [
    "tv-plugin-store",
    actor,
    showDesktopExtras,
  ] as const;

  const catalogQuery = useQuery<CapabilityListResponse>({
    queryKey: catalogQueryKey,
    enabled: !isAccountFree,
    staleTime: 60_000,
    retry: false,
    queryFn: ({ signal }) => {
      const timeoutSignal =
        typeof AbortSignal !== "undefined" &&
        typeof AbortSignal.timeout === "function"
          ? AbortSignal.timeout(10_000)
          : undefined;
      const combinedSignal =
        timeoutSignal && typeof AbortSignal.any === "function"
          ? AbortSignal.any([signal, timeoutSignal])
          : signal;
      return listCapabilities({
        source: "echo",
        limit: 500,
        offset: 0,
        includeManual: showDesktopExtras,
        signal: combinedSignal,
      });
    },
  });

  const pluginsQuery = useQuery({
    queryKey: ["tv-settings", actor, "plugins"],
    queryFn: hubListPlugins,
    retry: false,
  });

  const cinemaQueryKey = ["tv-plugin-store", actor, "cinema-plugins"] as const;
  const cinemaQuery = useQuery<CinemaSourcePlugin[]>({
    queryKey: cinemaQueryKey,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      try {
        const list = await fetchCinemaPlugins();
        return list.length > 0 ? list : FALLBACK_PLUGINS;
      } catch {
        return FALLBACK_PLUGINS;
      }
    },
  });

  const cinemaPlugins = useMemo(
    () => cinemaQuery.data ?? [],
    [cinemaQuery.data],
  );

  const rawCapabilities = useMemo(
    () => (isAccountFree ? [] : (catalogQuery.data?.capabilities ?? [])),
    [catalogQuery.data?.capabilities, isAccountFree],
  );

  const tvCuratedCapabilities = useMemo(
    () => rawCapabilities.filter(isTVRelevantCapability),
    [rawCapabilities],
  );

  const desktopOnlyCapabilities = useMemo(
    () => rawCapabilities.filter((cap) => !isTVRelevantCapability(cap)),
    [rawCapabilities],
  );

  const visibleCapabilities = useMemo(
    () => (showDesktopExtras ? rawCapabilities : tvCuratedCapabilities),
    [rawCapabilities, showDesktopExtras, tvCuratedCapabilities],
  );

  const allLocalPlugins = useMemo(
    () =>
      filterStorePlugins(pluginsQuery.data ?? [], {
        excludeIds: HUB_APPLICATION_PLUGIN_IDS,
        copy,
      }),
    [copy, pluginsQuery.data],
  );

  const tvLocalPlugins = useMemo(
    () => allLocalPlugins.filter(isTVRelevantLocalPlugin),
    [allLocalPlugins],
  );

  const desktopOnlyLocalPlugins = useMemo(
    () => allLocalPlugins.filter((p) => !isTVRelevantLocalPlugin(p)),
    [allLocalPlugins],
  );

  const visibleLocalPlugins = useMemo(
    () => (showDesktopExtras ? allLocalPlugins : tvLocalPlugins),
    [allLocalPlugins, showDesktopExtras, tvLocalPlugins],
  );

  const hiddenDesktopCount =
    desktopOnlyCapabilities.length + desktopOnlyLocalPlugins.length;

  const featuredCapabilities = useMemo(() => {
    const curated = selectFeaturedCapabilities(tvCuratedCapabilities);
    if (curated.length > 0) return curated;
    return tvCuratedCapabilities.slice(0, 9);
  }, [tvCuratedCapabilities]);

  // Living-room-first Hero Spotlight: prioritize TV cinema/NAS plugins, then TV-curated AI skills.
  const spotlight = useMemo<TVSpotlightItem | undefined>(() => {
    if (spotlightKey.startsWith("cinema:")) {
      const id = spotlightKey.slice("cinema:".length);
      const match = cinemaPlugins.find((p) => p.id === id);
      if (match) return { kind: "cinema", plugin: match };
    }
    if (spotlightKey.startsWith("capability:")) {
      const id = spotlightKey.slice("capability:".length);
      const match = visibleCapabilities.find((c) => c.id === id);
      if (match) return { kind: "capability", capability: match };
    }
    if (featuredCapabilities[0]) {
      return { kind: "capability", capability: featuredCapabilities[0] };
    }
    if (cinemaPlugins[0]) {
      return { kind: "cinema", plugin: cinemaPlugins[0] };
    }
    return undefined;
  }, [cinemaPlugins, featuredCapabilities, spotlightKey, visibleCapabilities]);

  const categoryBuckets = useMemo(() => {
    const cinema: Record<TVStoreCategoryId, CinemaSourcePlugin[]> = {
      media: [],
      nas: [],
      smarthome: [],
      voice_ai: [],
      connect: [],
    };
    const caps: Record<TVStoreCategoryId, CapabilityInfo[]> = {
      media: [],
      nas: [],
      smarthome: [],
      voice_ai: [],
      connect: [],
    };
    for (const plugin of cinemaPlugins) {
      cinema[tvCategoryForCinemaPlugin(plugin)].push(plugin);
    }
    for (const cap of tvCuratedCapabilities) {
      caps[tvCategoryForCapability(cap)].push(cap);
    }
    return { cinema, caps };
  }, [cinemaPlugins, tvCuratedCapabilities]);

  const smarthomeApps = useMemo<TVBuiltinAppItem[]>(
    () =>
      TV_BUILTIN_SMARTHOME_ITEMS.map((item) => ({
        id: item.id,
        title: item.title,
        subtitle: item.subtitle,
        icon: item.id === "home-assistant" ? "pulse" : "play",
        onOpen: () => {
          if (onOpenSmartHome) {
            onOpenSmartHome(
              item.id === "home-assistant" ? "home-assistant" : "cinema-scenes",
            );
            return;
          }
          void action.run(
            async () => {},
            `请前往电视「设置 → 智能家居」${item.actionLabel}`,
          );
        },
      })),
    [action, onOpenSmartHome],
  );

  const categoryCounts = useMemo<Record<TVStoreCategoryId, number>>(
    () => ({
      media:
        categoryBuckets.cinema.media.length + categoryBuckets.caps.media.length,
      nas: categoryBuckets.cinema.nas.length + categoryBuckets.caps.nas.length,
      smarthome: categoryBuckets.caps.smarthome.length + smarthomeApps.length,
      voice_ai: categoryBuckets.caps.voice_ai.length + tvLocalPlugins.length,
      connect: builtinApps.length + categoryBuckets.caps.connect.length,
    }),
    [builtinApps.length, categoryBuckets, smarthomeApps.length, tvLocalPlugins.length],
  );

  const enabledCinemaPlugins = useMemo(
    () => cinemaPlugins.filter((p) => p.enabled),
    [cinemaPlugins],
  );

  // Installed tab always shows ALL installed capabilities/plugins (even desktop ones already installed)
  // so users can manage or uninstall anything on the host.
  const installedCapabilities = useMemo(
    () => rawCapabilities.filter((cap) => cap.installed),
    [rawCapabilities],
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
    enabledCinemaPlugins.length +
    installedCapabilities.length +
    installedLocalPlugins.length;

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
    if (next === "desktop_extra") {
      setShowDesktopExtras(true);
    }
    setCategory(next);
    setVisibleLimit(PAGE_SIZE);
    setTab("categories");
  };

  const onToggleCinemaPlugin = (plugin: CinemaSourcePlugin) => {
    const nextEnabled = !plugin.enabled;
    void action.run(async () => {
      const res = await toggleCinemaPlugin(plugin.id, { enabled: nextEnabled });
      const saved = res.plugins?.find((item) => item.id === plugin.id);
      if (res.ok === false || (saved && saved.enabled !== nextEnabled)) {
        throw new Error(`${plugin.name} 的启用状态未更新，请检查片源配置`);
      }
      cache.setQueryData<CinemaSourcePlugin[]>(cinemaQueryKey, (current) => {
        if (Array.isArray(res?.plugins) && res.plugins.length > 0) {
          return res.plugins;
        }
        return (current ?? cinemaPlugins).map((item) =>
          item.id === plugin.id ? { ...item, enabled: nextEnabled } : item,
        );
      });
      await refresh();
    }, nextEnabled ? `已启用 ${plugin.name}` : `已停用 ${plugin.name}`);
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

  const tvCatalogTotal =
    cinemaPlugins.length +
    tvCuratedCapabilities.length +
    tvLocalPlugins.length +
    builtinApps.length +
    smarthomeApps.length;

  const categoryEntries: ReadonlyArray<{
    id: StoreCategoryFilter;
    label: string;
    count: number;
  }> = [
    { id: "all", label: "全部大屏推荐", count: tvCatalogTotal },
    ...TV_STORE_CATEGORIES.map((c) => ({
      id: c.id as StoreCategoryFilter,
      label: c.label,
      count: categoryCounts[c.id],
    })),
    ...(showDesktopExtras || hiddenDesktopCount > 0
      ? [
          {
            id: "desktop_extra" as StoreCategoryFilter,
            label: "桌面能力（高级）",
            count: hiddenDesktopCount,
          },
        ]
      : []),
  ];

  const activeCategoryData = useMemo(() => {
    if (category === "all") {
      return {
        cinema: cinemaPlugins,
        caps: tvCuratedCapabilities,
        apps: [...builtinApps, ...smarthomeApps],
        locals: tvLocalPlugins,
      };
    }
    if (category === "desktop_extra") {
      return {
        cinema: [] as CinemaSourcePlugin[],
        caps: desktopOnlyCapabilities,
        apps: [] as TVBuiltinAppItem[],
        locals: desktopOnlyLocalPlugins,
      };
    }
    return {
      cinema: categoryBuckets.cinema[category],
      caps: categoryBuckets.caps[category],
      apps:
        category === "connect"
          ? builtinApps
          : category === "smarthome"
            ? smarthomeApps
            : ([] as TVBuiltinAppItem[]),
      locals: category === "voice_ai" ? tvLocalPlugins : ([] as HubPluginInfo[]),
    };
  }, [
    builtinApps,
    category,
    categoryBuckets,
    cinemaPlugins,
    desktopOnlyCapabilities,
    desktopOnlyLocalPlugins,
    smarthomeApps,
    tvCuratedCapabilities,
    tvLocalPlugins,
  ]);

  const searchedCinemaPlugins = useMemo(
    () =>
      cinemaPlugins.filter((plugin) =>
        matchesCinemaPluginQuery(plugin, deferredSearch),
      ),
    [cinemaPlugins, deferredSearch],
  );
  const searchedCapabilities = useMemo(
    () =>
      visibleCapabilities.filter((cap) =>
        matchesCapabilityQuery(cap, deferredSearch),
      ),
    [deferredSearch, visibleCapabilities],
  );
  const hiddenDesktopMatchCount = useMemo(() => {
    if (showDesktopExtras || !deferredSearch) return 0;
    const capMatches = desktopOnlyCapabilities.filter((cap) =>
      matchesCapabilityQuery(cap, deferredSearch),
    ).length;
    const localMatches = desktopOnlyLocalPlugins.filter((p) =>
      `${p.id} ${p.name} ${p.description}`.toLowerCase().includes(deferredSearch.toLowerCase()),
    ).length;
    return capMatches + localMatches;
  }, [
    deferredSearch,
    desktopOnlyCapabilities,
    desktopOnlyLocalPlugins,
    showDesktopExtras,
  ]);
  const searchedBuiltinApps = useMemo(() => {
    const q = deferredSearch.toLowerCase();
    const combined = [...builtinApps, ...smarthomeApps];
    if (!q) return builtinApps;
    if (q.includes("智能家居") || q.includes("家居") || q.includes("米家")) {
      return [
        ...smarthomeApps,
        ...builtinApps.filter((app) =>
          `${app.id} ${app.title} ${app.subtitle}`.toLowerCase().includes(q),
        ),
      ];
    }
    return combined.filter((app) =>
      `${app.id} ${app.title} ${app.subtitle}`.toLowerCase().includes(q),
    );
  }, [builtinApps, deferredSearch, smarthomeApps]);
  const searchedLocalPlugins = useMemo(
    () =>
      filterStorePlugins(visibleLocalPlugins, {
        searchQuery: deferredSearch,
        copy,
      }),
    [copy, deferredSearch, visibleLocalPlugins],
  );

  const selectedCinemaPlugin =
    selected?.kind === "cinema"
      ? cinemaPlugins.find((plugin) => plugin.id === selected.id)
      : undefined;
  const selectedCapability =
    selected?.kind === "capability"
      ? rawCapabilities.find((cap) => cap.id === selected.id)
      : undefined;
  const selectedLocalPlugin =
    selected?.kind === "local"
      ? allLocalPlugins.find((plugin) => plugin.id === selected.id)
      : undefined;

  return (
    <section
      ref={storeRef}
      className="tv-section tv-library tv-store"
      aria-label="应用市场"
    >
      <div className="tv-store-head">
        <div>
          <p className="tv-eyebrow">ECHO OS · 客厅大屏应用市场</p>
          <h1>应用市场</h1>
        </div>
        <div className="tv-store-head-actions">
          <div className="tv-store-stats" aria-live="polite">
            <span>
              大屏精选{" "}
              {tvCatalogTotal > 0
                ? tvCatalogTotal
                : catalogQuery.isPending && !isAccountFree
                  ? "…"
                  : 0}{" "}
              项 · {installedCount} 项已启用
              {hiddenDesktopCount > 0 ? ` · 已过滤 ${hiddenDesktopCount} 项桌面工具` : ""}
              {!isAccountFree && catalogQuery.isPending && tvCatalogTotal > 0
                ? " · 同步在线目录中"
                : ""}
            </span>
          </div>
          <button
            type="button"
            data-tv-focus
            className="tv-store-import-btn"
            onClick={() => setImportOpen(true)}
          >
            导入离线包
          </button>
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
            ["media", `影音与 NAS (${cinemaPlugins.length})`],
            [
              "apps",
              builtinApps.length > 0
                ? `大屏应用 (${builtinApps.length})`
                : "大屏应用",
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
      {!isAccountFree && catalogQuery.isPending && tvCatalogTotal === 0 && (
        <p className="tv-muted">正在读取客厅应用与技能目录…</p>
      )}
      {!isAccountFree && catalogQuery.isError && (
        <p role="alert">
          读取在线能力目录失败，本地影音与大屏扩展仍可正常使用。
          <button data-tv-focus onClick={() => void catalogQuery.refetch()}>
            重试
          </button>
        </p>
      )}

      {tab === "featured" && (
        <TVPluginStoreFeaturedTab
          spotlight={spotlight}
          cinemaPlugins={cinemaPlugins}
          categoryCounts={categoryCounts}
          builtinApps={builtinApps}
          localPlugins={visibleLocalPlugins}
          featuredCapabilities={featuredCapabilities}
          installedCount={installedCount}
          hiddenDesktopCount={hiddenDesktopCount}
          isAccountFree={isAccountFree}
          busy={action.busy}
          copy={copy}
          setSpotlightKey={setSpotlightKey}
          setSelected={setSelected}
          openCategory={openCategory}
          setTab={setTab}
          onToggleCinemaPlugin={onToggleCinemaPlugin}
          onInstallCapability={onInstallCapability}
        />
      )}

      {tab === "media" && (
        <TVPluginStoreMediaTab
          cinemaPlugins={cinemaPlugins}
          setSelected={setSelected}
        />
      )}

      {tab === "apps" && (
        <TVPluginStoreAppsTab
          builtinApps={builtinApps}
          localPlugins={visibleLocalPlugins}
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
          activeCinemaItems={activeCategoryData.cinema}
          activeCategoryItems={activeCategoryData.caps}
          activeBuiltinApps={activeCategoryData.apps}
          activeLocalPlugins={activeCategoryData.locals}
          visibleLimit={visibleLimit}
          setVisibleLimit={setVisibleLimit}
          showDesktopExtras={showDesktopExtras}
          setShowDesktopExtras={setShowDesktopExtras}
          hiddenDesktopCount={hiddenDesktopCount}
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
          enabledCinemaPlugins={enabledCinemaPlugins}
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
          showDesktopExtras={showDesktopExtras}
          setShowDesktopExtras={setShowDesktopExtras}
          hiddenDesktopMatchCount={hiddenDesktopMatchCount}
          searchedCinemaPlugins={searchedCinemaPlugins}
          searchedBuiltinApps={searchedBuiltinApps}
          searchedCapabilities={searchedCapabilities}
          searchedLocalPlugins={searchedLocalPlugins}
          copy={copy}
          setSelected={setSelected}
        />
      )}

      {action.feedback}

      {selected &&
        (selectedCinemaPlugin || selectedCapability || selectedLocalPlugin) && (
          <TVPluginDetailDialog
            cinemaPlugin={selectedCinemaPlugin}
            capability={selectedCapability}
            localPlugin={selectedLocalPlugin}
            copy={copy}
            busy={action.busy}
            onClose={() => setSelected(null)}
            onToggleCinemaPlugin={onToggleCinemaPlugin}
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

      {importOpen && (
        <TVOfflinePackageImportDialog
          onClose={() => setImportOpen(false)}
          onImported={async (message) => {
            await action.run(async () => {
              await refresh();
            }, message);
          }}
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
