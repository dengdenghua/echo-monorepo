import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusCircle, Share2, Sparkles, X } from "lucide-react";
import { currentActorId } from "@/core/auth/api";
import {
  deleteCinemaSource,
  deleteCustomCinemaPlugin,
  discoverCinemaSources,
  fetchCinemaPlugins,
  fetchCinemaScraper,
  initiateJellyfinQuickConnect,
  listCinemaSources,
  pollJellyfinQuickConnect,
  saveCinemaSource,
  toggleCinemaPlugin,
  toggleCinemaPluginStar,
  type CinemaDiscoveryResult,
  type CinemaPluginCategory,
  type CinemaSource,
  type CinemaSourcePlugin,
  type DiscoveredServer,
} from "@/core/tv/cinema";
import { TVConfirm, useTVAction } from "./settings-shared";
import { useTVDialogFocus } from "./use-tv-focus";
import {
  CATEGORY_TABS,
  FALLBACK_PLUGINS,
  type CinemaHubTab,
  type PluginFilterCategory,
} from "./cinema-sources-catalog";
import {
  CinemaSourcesSharePanel,
  CinemaSourcesStudioPanel,
} from "./cinema-sources-community";
import {
  PluginCard,
  PluginShareInlinePanel,
  PluginShelfRow,
} from "./cinema-sources-cards";
import {
  CinemaConnectedSourcesSection,
  CinemaScraperSection,
} from "./cinema-sources-scraper";
import {
  CinemaDiscoverySection,
  CinemaPluginConnectPanel,
  QuickConnectBanner,
  type ConfirmDialogRequest,
  type QuickConnectState,
} from "./cinema-sources-sections";

export type { CinemaHubTab };

export function TVCinemaSourcesHub({
  onChanged,
  initialFocusTmdb = false,
  initialTab,
  initialCategory,
}: {
  onChanged?: () => void;
  initialFocusTmdb?: boolean;
  initialTab?: CinemaHubTab;
  initialCategory?: "all" | CinemaPluginCategory;
}) {
  const actor = currentActorId();
  const cache = useQueryClient();
  const action = useTVAction();
  const tmdbSectionRef = useRef<HTMLDivElement>(null);

  const [hubTab, setHubTab] = useState<CinemaHubTab>(
    initialFocusTmdb ? "scraper" : (initialTab ?? "all"),
  );
  const [category, setCategory] = useState<PluginFilterCategory>(
    initialCategory ?? "all",
  );
  const [activePlugin, setActivePlugin] = useState<CinemaSourcePlugin | null>(null);
  const [sharePlugin, setSharePlugin] = useState<CinemaSourcePlugin | null>(null);
  const [starOverrides, setStarOverrides] = useState<
    Record<string, { starred: boolean; count: number }>
  >({});
  const [selectedUrl, setSelectedUrl] = useState("");
  const [selectedPath, setSelectedPath] = useState("/");
  const [showManual, setShowManual] = useState(false);
  const [showTmdbConfig, setShowTmdbConfig] = useState(initialFocusTmdb);
  const [shareNote, setShareNote] = useState<string | null>(null);

  const [manualName, setManualName] = useState("");
  const [manualUser, setManualUser] = useState("");
  const [manualPassword, setManualPassword] = useState("");
  const [manualApiKey, setManualApiKey] = useState("");

  const [quickCode, setQuickCode] = useState<QuickConnectState | null>(null);
  const [confirm, setConfirm] = useState<ConfirmDialogRequest | null>(null);

  const openTmdbConfigPanel = () => {
    setShowTmdbConfig(true);
    if (hubTab !== "all" && hubTab !== "scraper") {
      setHubTab("scraper");
    }
    tmdbSectionRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  };

  useEffect(() => {
    if (!initialFocusTmdb) return;
    setHubTab("scraper");
    setShowTmdbConfig(true);
    tmdbSectionRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }, [initialFocusTmdb]);

  useEffect(() => {
    if (initialFocusTmdb) return;
    if (initialTab) setHubTab(initialTab);
    if (initialCategory) setCategory(initialCategory);
  }, [initialTab, initialCategory, initialFocusTmdb]);

  const pluginsQuery = useQuery({
    queryKey: ["tv-cinema-plugins", actor],
    queryFn: async () => {
      try {
        const list = await fetchCinemaPlugins();
        return list.length > 0 ? list : FALLBACK_PLUGINS;
      } catch {
        return FALLBACK_PLUGINS;
      }
    },
    retry: false,
  });

  const discoveryQuery = useQuery({
    queryKey: ["tv-cinema-discovery", actor],
    enabled: hubTab === "all" || hubTab === "discover",
    queryFn: async (): Promise<CinemaDiscoveryResult> => {
      try {
        return await discoverCinemaSources();
      } catch {
        return { servers: [], folders: [], scanned_at: "" };
      }
    },
    retry: false,
  });

  const sourcesQuery = useQuery({
    queryKey: ["tv-cinema-sources", actor],
    queryFn: async () => {
      try {
        return await listCinemaSources();
      } catch {
        return [] as CinemaSource[];
      }
    },
    retry: false,
  });

  const scraperQuery = useQuery({
    queryKey: ["tv-cinema-scraper", actor],
    queryFn: async () => {
      try {
        return await fetchCinemaScraper();
      } catch {
        return null;
      }
    },
    retry: false,
  });

  const refreshAll = () => {
    void cache.invalidateQueries({ queryKey: ["tv-cinema-plugins", actor] });
    void cache.invalidateQueries({ queryKey: ["tv-cinema-sources", actor] });
    void cache.invalidateQueries({ queryKey: ["tv-cinema-scraper", actor] });
    void cache.invalidateQueries({ queryKey: ["tv-cinema-catalog"] });
    void cache.invalidateQueries({ queryKey: ["tv-library"] });
    onChanged?.();
  };

  useEffect(() => {
    if (!quickCode) return;
    let inFlight = false;
    let polls = 0;
    const timer = window.setInterval(async () => {
      if (inFlight) return;
      polls += 1;
      if (polls > 60) {
        window.clearInterval(timer);
        setQuickCode(null);
        return;
      }
      inFlight = true;
      try {
        const res = await pollJellyfinQuickConnect(
          quickCode.url,
          quickCode.secret,
          quickCode.name,
        );
        if (res.authenticated) {
          setQuickCode(null);
          setActivePlugin(null);
          refreshAll();
        }
      } catch {
        /* Keep polling cleanly on transient timeout */
      } finally {
        inFlight = false;
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [quickCode]);

  const plugins = pluginsQuery.data ?? FALLBACK_PLUGINS;
  const discoveredServers = discoveryQuery.data?.servers ?? [];
  const discoveredFolders = discoveryQuery.data?.folders ?? [];
  const savedSources = sourcesQuery.data ?? [];

  const filteredPlugins = useMemo(() => {
    if (category === "all") return plugins;
    if (category === "community") {
      return plugins.filter(
        (p) => Boolean(p.is_custom) || p.community_origin === "community" || p.community_origin === "custom",
      );
    }
    return plugins.filter((p) => p.category === category);
  }, [plugins, category]);

  const enabledPluginsCount = useMemo(
    () => plugins.filter((p) => p.enabled).length,
    [plugins],
  );
  const communityPlugins = useMemo(
    () =>
      plugins.filter(
        (p) => Boolean(p.is_custom) || p.community_origin === "community" || p.community_origin === "custom",
      ),
    [plugins],
  );
  const categoryCounts = useMemo<Record<PluginFilterCategory, number>>(() => {
    const counts: Record<PluginFilterCategory, number> = {
      all: plugins.length,
      streaming: 0,
      instant: 0,
      server: 0,
      cloud: 0,
      open: 0,
      scraper: 0,
      community: communityPlugins.length,
    };
    for (const p of plugins) {
      if (p.category in counts) {
        counts[p.category] += 1;
      }
    }
    return counts;
  }, [plugins, communityPlugins.length]);

  const pluginShelves = useMemo(() => {
    const placed = new Set<string>();
    const take = (predicate: (p: CinemaSourcePlugin) => boolean) =>
      plugins.filter((p) => {
        if (placed.has(p.id) || !predicate(p)) return false;
        placed.add(p.id);
        return true;
      });

    const featured = take(
      (p) =>
        Boolean(p.is_custom) ||
        p.community_origin === "custom" ||
        p.community_origin === "community" ||
        p.category === "instant" ||
        p.category === "open",
    );
    const streaming = take((p) => p.category === "streaming");
    const server = take((p) => p.category === "server");
    const cloud = take((p) => p.category === "cloud");
    const scraper = take((p) => p.category === "scraper");
    const leftovers = take(() => true);
    const featuredItems = leftovers.length > 0 ? [...featured, ...leftovers] : featured;

    return [
      {
        id: "featured",
        title: "社区创作 & 即点即看",
        targetCategory: (communityPlugins.length > 0 ? "community" : "instant") as PluginFilterCategory,
        items: featuredItems,
      },
      {
        id: "streaming",
        title: "国内 & 海外正版流媒体",
        targetCategory: "streaming" as PluginFilterCategory,
        items: streaming,
      },
      {
        id: "server",
        title: "NAS & 媒体服务器",
        targetCategory: "server" as PluginFilterCategory,
        items: server,
      },
      {
        id: "cloud",
        title: "网盘 & 海外云盘",
        targetCategory: "cloud" as PluginFilterCategory,
        items: cloud,
      },
      {
        id: "scraper",
        title: "海报刮削 & 元数据",
        targetCategory: "scraper" as PluginFilterCategory,
        items: scraper,
      },
    ].filter((shelf) => shelf.items.length > 0);
  }, [plugins, communityPlugins.length]);

  const copyTextSafely = async (text: string, notice: string) => {
    try {
      await navigator.clipboard?.writeText?.(text);
      setShareNote(notice);
    } catch {
      setShareNote("已生成内容，可直接选中复制上方代码");
    }
  };

  const handleToggleStar = async (plugin: CinemaSourcePlugin) => {
    const prevStar = starOverrides[plugin.id] ?? {
      starred: Boolean(plugin.starred),
      count: plugin.star_count ?? 0,
    };
    const nextStarred = !prevStar.starred;
    const nextCount = Math.max(0, prevStar.count + (nextStarred ? 1 : -1));
    setStarOverrides((prev) => ({
      ...prev,
      [plugin.id]: { starred: nextStarred, count: nextCount },
    }));
    try {
      const res = await toggleCinemaPluginStar(plugin.id);
      setStarOverrides((prev) => ({
        ...prev,
        [plugin.id]: { starred: res.starred, count: res.star_count },
      }));
      void cache.invalidateQueries({ queryKey: ["tv-cinema-plugins", actor] });
    } catch {
      /* Preserve optimistic toggle in offline/fallback previews */
    }
  };

  const openPluginConnectPanel = (plugin: CinemaSourcePlugin) => {
    setActivePlugin(plugin);
    setShowManual(false);
    setQuickCode(null);
    const matchedServer = discoveredServers.find(
      (srv) =>
        srv.plugin_id === plugin.id ||
        srv.kind === plugin.source_kind ||
        (plugin.category === "cloud" && srv.kind === "webdav"),
    );
    setSelectedUrl(
      matchedServer?.url ?? plugin.preset_urls[0]?.url ?? plugin.preset_url ?? "",
    );
    setSelectedPath(plugin.preset_base_path || matchedServer?.base_path || "/");
    setManualName(plugin.name);
    setManualUser("");
    setManualPassword("");
    setManualApiKey("");
  };

  const handleOneClickZeroConfig = (plugin: CinemaSourcePlugin) => {
    void action.run(async () => {
      await toggleCinemaPlugin(plugin.id, { enabled: !plugin.enabled });
      refreshAll();
    }, plugin.enabled ? `已关闭「${plugin.name}」` : `已启用「${plugin.name}」`);
  };

  const handleConnectDiscovered = (srv: DiscoveredServer) => {
    if (srv.kind === "plex") {
      const plexPlugin = plugins.find((p) => p.id === "plex");
      if (plexPlugin) {
        openPluginConnectPanel(plexPlugin);
        setSelectedUrl(srv.url);
      }
      return;
    }
    const connectKind = srv.kind;
    void action.run(async () => {
      await saveCinemaSource({
        name: srv.name,
        kind: connectKind,
        url: srv.url,
        base_path: srv.base_path || "/",
        enabled: true,
        verify: false,
      });
      refreshAll();
    }, `已一键接入「${srv.name}」`);
  };

  const handleStartQuickConnect = (url: string, name?: string) => {
    const cleanUrl = url.trim();
    if (!cleanUrl) return;
    void action.run(async () => {
      const res = await initiateJellyfinQuickConnect(cleanUrl, name);
      setQuickCode({
        url: cleanUrl,
        secret: res.secret,
        code: res.code,
        name: name || "Jellyfin 媒体库",
      });
    }, "已生成 6 位电视配对码，请在 Jellyfin 客户端确认");
  };

  const handlePluginConnect = () => {
    if (!activePlugin) return;
    const url = selectedUrl.trim();
    if (!url) return;
    void action.run(async () => {
      await toggleCinemaPlugin(activePlugin.id, {
        enabled: true,
        url,
        name: manualName.trim() || activePlugin.name,
        username: manualUser.trim(),
        password: manualPassword,
        api_key: manualApiKey.trim(),
        base_path: selectedPath.trim() || "/",
        verify: showManual,
      });
      setActivePlugin(null);
      setShowManual(false);
      refreshAll();
    }, `已添加并启用「${activePlugin.name}」`);
  };

  const renderPluginCard = (plugin: CinemaSourcePlugin) => {
    const starState = starOverrides[plugin.id] ?? {
      starred: Boolean(plugin.starred),
      count: plugin.star_count ?? 0,
    };
    return (
      <PluginCard
        key={plugin.id}
        plugin={plugin}
        starState={starState}
        hasTmdbApiKey={Boolean(scraperQuery.data?.scraper?.has_tmdb_api_key)}
        busy={action.busy}
        onToggleStar={(p) => void handleToggleStar(p)}
        onShare={(p) => {
          setShareNote(null);
          setSharePlugin(p);
        }}
        onOpenTmdbConfig={openTmdbConfigPanel}
        onOneClickZeroConfig={handleOneClickZeroConfig}
        onOpenConnect={openPluginConnectPanel}
        onRequestDelete={(p) =>
          setConfirm({
            title: `删除“${p.name}”`,
            text: "将从本地影院插件列表中移除此自制或导入插件。",
            run: async () => {
              await deleteCustomCinemaPlugin(p.id);
              if (sharePlugin?.id === p.id) setSharePlugin(null);
              refreshAll();
            },
          })
        }
      />
    );
  };

  return (
    <div className="tv-cinema-hub">
      <div className="tv-hub-tabs" role="tablist" aria-label="来源中心视图">
        {(
          [
            { id: "all", label: "总览" },
            { id: "plugins", label: "插件市场" },
            { id: "studio", label: "创作工坊" },
            { id: "share", label: "导入与分享" },
            { id: "discover", label: "局域网发现" },
            {
              id: "sources",
              label: savedSources.length > 0 ? `已连片源 (${savedSources.length})` : "已连片源",
            },
            { id: "scraper", label: "刮削与 TMDB" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            data-tv-focus
            data-tv-initial={hubTab === tab.id ? true : undefined}
            role="tab"
            aria-selected={hubTab === tab.id}
            onClick={() => setHubTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {hubTab === "all" && (
        <div className="tv-hub-banner">
          <div className="tv-hub-banner-left">
            <Sparkles size={15} />
            <span>发现、创作并分享你的影院片源插件</span>
            <span className="tv-cinema-badge">已启用 {enabledPluginsCount}</span>
          </div>
          <div className="tv-chip-row">
            <button
              type="button"
              data-tv-focus
              className="tv-primary"
              onClick={() => setHubTab("studio")}
            >
              <PlusCircle size={14} /> 创作插件
            </button>
            <button
              type="button"
              data-tv-focus
              onClick={() => setHubTab("share")}
            >
              <Share2 size={14} /> 导入分享
            </button>
          </div>
        </div>
      )}

      <CinemaDiscoverySection
        hubTab={hubTab}
        discoveredServers={discoveredServers}
        discoveredFolders={discoveredFolders}
        isFetching={discoveryQuery.isFetching}
        busy={action.busy}
        onRescan={() => void discoveryQuery.refetch()}
        onStartQuickConnect={handleStartQuickConnect}
        onConnectDiscovered={handleConnectDiscovered}
      />

      {(hubTab === "all" || hubTab === "discover" || hubTab === "plugins") && quickCode && (
        <QuickConnectBanner
          quickCode={quickCode}
          action={action}
          onClear={() => setQuickCode(null)}
          onAuthenticated={() => {
            setQuickCode(null);
            setActivePlugin(null);
            refreshAll();
          }}
        />
      )}

      {(hubTab === "all" || hubTab === "plugins") && activePlugin && (
        <CinemaPluginConnectPanel
          activePlugin={activePlugin}
          discoveredServers={discoveredServers}
          selectedUrl={selectedUrl}
          setSelectedUrl={setSelectedUrl}
          selectedPath={selectedPath}
          setSelectedPath={setSelectedPath}
          showManual={showManual}
          setShowManual={setShowManual}
          manualName={manualName}
          setManualName={setManualName}
          manualUser={manualUser}
          setManualUser={setManualUser}
          manualPassword={manualPassword}
          setManualPassword={setManualPassword}
          manualApiKey={manualApiKey}
          setManualApiKey={setManualApiKey}
          action={action}
          onClose={() => setActivePlugin(null)}
          onStartQuickConnect={handleStartQuickConnect}
          onPluginConnect={handlePluginConnect}
          onSavedManual={() => {
            setActivePlugin(null);
            refreshAll();
          }}
        />
      )}

      {(hubTab === "all" || hubTab === "plugins") && (
        <div className="tv-setting-card tv-catalog-card">
          <div className="tv-catalog-filter-bar">
            <div className="tv-library-filters" role="group" aria-label="插件分类">
              {CATEGORY_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  data-tv-focus
                  aria-pressed={category === tab.id}
                  onClick={() => setCategory(tab.id)}
                >
                  {tab.label}
                  <span className="tv-cat-count" aria-hidden="true">
                    {categoryCounts[tab.id]}
                  </span>
                </button>
              ))}
            </div>
            {hubTab === "plugins" && (
              <div className="tv-chip-row">
                <button
                  type="button"
                  data-tv-focus
                  onClick={() => setHubTab("studio")}
                >
                  <PlusCircle size={14} /> 制作插件
                </button>
                <button
                  type="button"
                  data-tv-focus
                  onClick={() => setHubTab("share")}
                >
                  <Share2 size={14} /> 导入与分享
                </button>
              </div>
            )}
          </div>

          {sharePlugin && (
            <PluginShareInlinePanel
              plugin={sharePlugin}
              shareNote={shareNote}
              onClose={() => setSharePlugin(null)}
              copyTextSafely={copyTextSafely}
            />
          )}

          {category === "all" ? (
            <div className="tv-plugin-shelves">
              {pluginShelves.map((shelf) => (
                <PluginShelfRow
                  key={shelf.id}
                  title={shelf.title}
                  count={shelf.items.length}
                  onSeeAll={() => setCategory(shelf.targetCategory)}
                >
                  {shelf.items.map(renderPluginCard)}
                </PluginShelfRow>
              ))}
            </div>
          ) : (
            <div className="tv-plugin-grid">
              {filteredPlugins.length === 0 ? (
                <p className="tv-setting-hint" style={{ gridColumn: "1 / -1", margin: "0.8em 0" }}>
                  当前暂无自制或导入的社区插件；点击右上角「制作插件」或「导入与分享」即可创建并分享第一款插件。
                </p>
              ) : (
                filteredPlugins.map(renderPluginCard)
              )}
            </div>
          )}
        </div>
      )}

      {hubTab === "studio" && (
        <CinemaSourcesStudioPanel
          action={action}
          onShareNote={setShareNote}
          copyTextSafely={copyTextSafely}
          onPublished={(plugin) => {
            setSharePlugin(plugin);
            setCategory("all");
            refreshAll();
          }}
        />
      )}

      {hubTab === "share" && (
        <CinemaSourcesSharePanel
          action={action}
          plugins={plugins}
          communityPlugins={communityPlugins}
          shareNote={shareNote}
          onShareNote={setShareNote}
          copyTextSafely={copyTextSafely}
          onImported={(plugin) => {
            setSharePlugin(plugin);
            refreshAll();
          }}
        />
      )}

      {(hubTab === "all" ? savedSources.length > 0 : hubTab === "sources") && (
        <CinemaConnectedSourcesSection
          savedSources={savedSources}
          busy={action.busy}
          onRequestRemove={(src) =>
            setConfirm({
              title: `移除“${src.name}”`,
              text: "仅解除电视影院聚合，不会删除远程服务器中的任何影片文件。",
              run: async () => {
                await deleteCinemaSource(src.id);
                refreshAll();
              },
            })
          }
        />
      )}

      {(hubTab === "all" || hubTab === "scraper") && (
        <CinemaScraperSection
          sectionRef={tmdbSectionRef}
          scraperData={scraperQuery.data}
          showTmdbConfig={showTmdbConfig}
          setShowTmdbConfig={setShowTmdbConfig}
          action={action}
          refreshAll={refreshAll}
        />
      )}

      {action.feedback}
      {confirm && (
        <TVConfirm
          title={confirm.title}
          busy={action.busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() =>
            void action.run(async () => {
              await confirm.run();
              setConfirm(null);
            }, "操作已完成")
          }
        >
          {confirm.text}
        </TVConfirm>
      )}
    </div>
  );
}

export function TVCinemaSourcesDialog({
  onClose,
  onChanged,
  initialFocusTmdb = false,
  initialTab,
  initialCategory,
}: {
  onClose: () => void;
  onChanged?: () => void;
  initialFocusTmdb?: boolean;
  initialTab?: CinemaHubTab;
  initialCategory?: "all" | CinemaPluginCategory;
}) {
  const root = useRef<HTMLDivElement>(null);
  useTVDialogFocus(root);

  return (
    <div
      className="tv-cinema-detail-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="影视来源插件中心"
    >
      <div ref={root} data-tv-dialog className="tv-cinema-detail-dialog tv-plugin-hub-modal">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: "0.55em",
          }}
        >
          <h2 style={{ margin: 0 }}>影视来源插件中心</h2>
          <button
            type="button"
            data-tv-focus
            data-tv-back
            data-tv-initial
            aria-label="关闭插件来源中心"
            onClick={onClose}
          >
            <X /> 完成
          </button>
        </div>
        <TVCinemaSourcesHub
          onChanged={onChanged}
          initialFocusTmdb={initialFocusTmdb}
          initialTab={initialTab}
          initialCategory={initialCategory}
        />
      </div>
    </div>
  );
}
