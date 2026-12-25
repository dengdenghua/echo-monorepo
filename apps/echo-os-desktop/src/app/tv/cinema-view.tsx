import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Cpu,
  Library,
  PanelLeftOpen,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import {
  aggregateCinemaItems,
  fetchCinemaPipelineCapabilities,
  resolveCinemaUrl,
  saveCinemaItemState,
  toggleCinemaPlugin,
  triggerCinemaScrape,
  type AggregatedCinemaEntry,
  type CinemaItem,
  type CinemaMediaPipelineCapabilities,
  type CinemaPluginCategory,
  type CinemaStreamingChannel,
} from "@/core/tv/cinema";
import { TVCinemaSourcesDialog, type CinemaHubTab } from "./cinema-sources-hub";
import { FamilyMovieNightDialog } from "./family-movie-night-dialog";
import { TVStreamingTheater } from "./streaming-theater";
import { TVCinemaDetailDialog } from "./cinema-view-detail";
import {
  TVCinemaChannelsAndWatchlist,
  TVCinemaPosterWall,
  TVCinemaSpotlightHero,
} from "./cinema-view-rails";
import {
  ContinueCard,
  type CinemaFilter,
  type CinemaSort,
  type TVCinemaViewProps,
} from "./cinema-view-shared";
import { TVCinemaSidebar } from "./cinema-view-sidebar";
import "./tv-overlay-glass.css";
import "./cinema.css";

export type { CinemaFilter };
export { TVCinemaDetailDialog };

export function TVCinemaView({
  section = "library",
  catalog,
  loading,
  error,
  partial = false,
  resumeMessage = "",
  returnToDesktop = false,
  onReturnToDesktop,
  query,
  onQueryChange,
  filter,
  onFilterChange,
  onPlay,
  onOpenSettings,
  onRefresh,
  onOpenFile,
  onAskEcho,
  onCatalogRefresh,
  frames,
  kidsMode = false,
}: TVCinemaViewProps) {
  const [detailEntry, setDetailEntry] = useState<AggregatedCinemaEntry | null>(null);
  const [sourcesHubOpen, setSourcesHubOpen] = useState(false);
  const [movieNightOpen, setMovieNightOpen] = useState(false);
  const [sourcesHubFocusTmdb, setSourcesHubFocusTmdb] = useState(false);
  const [sourcesHubInitialTab, setSourcesHubInitialTab] = useState<CinemaHubTab>("all");
  const [sourcesHubInitialCategory, setSourcesHubInitialCategory] = useState<
    "all" | CinemaPluginCategory
  >("all");
  const [channelRegion, setChannelRegion] = useState<"cn" | "global" | "all">("cn");
  const channelSectionRef = useRef<HTMLElement>(null);
  const [pendingScrollToChannels, setPendingScrollToChannels] = useState(false);
  const [enablingDemo, setEnablingDemo] = useState(false);
  const [scrapingAll, setScrapingAll] = useState(false);
  const [scrapeNotice, setScrapeNotice] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<CinemaSort>("default");
  const [selectedGenre, setSelectedGenre] = useState<string | null>(null);
  const [heroIndex, setHeroIndex] = useState(0);
  const [heroPaused, setHeroPaused] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [pipelineCaps, setPipelineCaps] = useState<CinemaMediaPipelineCapabilities | null>(null);
  const [hoveredBackdrop, setHoveredBackdrop] = useState<string | null>(null);
  const [itemOverrides, setItemOverrides] = useState<
    Record<string, { is_favorite?: boolean; completed?: boolean }>
  >({});
  const [theaterState, setTheaterState] = useState<{
    channel: CinemaStreamingChannel;
    url?: string;
    title?: string;
  } | null>(null);

  const channels = catalog.channels ?? [];
  const cnChannels = useMemo(
    () => channels.filter((ch) => (ch.region ?? "cn") === "cn"),
    [channels],
  );
  const globalChannels = useMemo(
    () => channels.filter((ch) => ch.region === "global"),
    [channels],
  );
  const visibleChannels = useMemo(() => {
    if (channelRegion === "all" || globalChannels.length === 0 || cnChannels.length === 0) {
      return channels;
    }
    return channelRegion === "global" ? globalChannels : cnChannels;
  }, [channelRegion, channels, cnChannels, globalChannels]);
  const watchlist = catalog.watchlist ?? [];
  const scrapeStatus = catalog.scrape_status;

  const openSourcesHub = (opts?: {
    tab?: CinemaHubTab;
    category?: "all" | CinemaPluginCategory;
    focusTmdb?: boolean;
  }) => {
    setSourcesHubInitialTab(opts?.tab ?? "all");
    setSourcesHubInitialCategory(opts?.category ?? "all");
    setSourcesHubFocusTmdb(Boolean(opts?.focusTmdb));
    setSourcesHubOpen(true);
  };

  useEffect(() => {
    setItemOverrides({});
  }, [catalog.items]);

  useEffect(() => {
    let cancelled = false;
    void fetchCinemaPipelineCapabilities().then((caps) => {
      if (!cancelled && caps) {
        setPipelineCaps(caps);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (section === "search") {
      setSidebarOpen(true);
    }
  }, [section]);

  useEffect(() => {
    if (!pendingScrollToChannels) return;
    setPendingScrollToChannels(false);
    channelSectionRef.current?.scrollIntoView?.({
      behavior: "smooth",
      block: "nearest",
    });
  }, [pendingScrollToChannels, visibleChannels.length]);

  useEffect(() => {
    if (!scrapeStatus?.running || !onCatalogRefresh) return;
    const timer = window.setInterval(() => {
      onCatalogRefresh();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [scrapeStatus?.running, onCatalogRefresh]);

  const effectiveItems = useMemo(
    () =>
      catalog.items.map((it) => {
        const patch = itemOverrides[it.id];
        return patch ? { ...it, ...patch } : it;
      }),
    [catalog.items, itemOverrides],
  );

  const effectiveContinue = useMemo(
    () =>
      catalog.continue_watching
        .map((it) => {
          const patch = itemOverrides[it.id];
          return patch ? { ...it, ...patch } : it;
        })
        .filter((it) => !it.completed),
    [catalog.continue_watching, itemOverrides],
  );

  const handleToggleItemState = async (
    target: CinemaItem,
    patch: { favorite?: boolean; watched?: boolean },
  ) => {
    setItemOverrides((prev) => ({
      ...prev,
      [target.id]: {
        is_favorite: patch.favorite ?? prev[target.id]?.is_favorite ?? target.is_favorite,
        completed: patch.watched ?? prev[target.id]?.completed ?? target.completed,
      },
    }));
    try {
      const res = await saveCinemaItemState({ item_id: target.id, ...patch });
      setItemOverrides((prev) => ({
        ...prev,
        [target.id]: {
          is_favorite: res.is_favorite,
          completed: res.completed,
        },
      }));
      onCatalogRefresh?.();
    } catch {
      /* Preserve optimistic UI while avoiding noisy modal failures */
    }
  };

  const handleQuickScrape = () => {
    setScrapingAll(true);
    setScrapeNotice(null);
    void triggerCinemaScrape({ force: false })
      .then((res) => {
        if (res.scraped > 0) {
          setScrapeNotice(`已自动刮削 ${res.scraped} 部作品的高清真海报与简介`);
        } else if (res.error) {
          setScrapeNotice(res.error);
        } else {
          setScrapeNotice("当前片库海报已是最新（支持在详情页点击「重新匹配海报」微调）");
        }
        onCatalogRefresh?.();
      })
      .catch(() => setScrapeNotice("海报刮削请求失败，请检查网络连接"))
      .finally(() => setScrapingAll(false));
  };

  const genreOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of effectiveItems) {
      if (item.is_live) continue;
      for (const g of item.genres) {
        const trimmed = g.trim();
        if (trimmed) counts.set(trimmed, (counts.get(trimmed) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name]) => name);
  }, [effectiveItems]);

  const visibleItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return effectiveItems.filter((item) => {
      if (filter === "continue" && !(item.resume_seconds > 0 && !item.completed)) return false;
      if (filter === "favorites" && !item.is_favorite) return false;
      if (filter === "movie" && (item.media_type !== "movie" || item.is_live)) return false;
      if (filter === "series" && item.media_type !== "series") return false;
      if (filter === "emby" && item.source_kind !== "emby" && item.source_kind !== "jellyfin") {
        return false;
      }
      if (filter === "webdav" && item.source_kind !== "webdav") return false;
      if (filter === "plugin" && item.source_kind !== "plugin") return false;
      if (filter === "iptv" && item.source_kind !== "iptv") return false;
      if (filter === "stremio" && item.source_kind !== "stremio") return false;
      if (selectedGenre && !item.genres.some((g) => g.trim() === selectedGenre)) return false;
      if (!q) return true;
      const haystack = [
        item.title,
        item.original_title,
        item.path,
        item.overview,
        ...item.genres,
        ...item.directors,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [effectiveItems, filter, query, selectedGenre]);

  const aggregatedAll = useMemo(() => aggregateCinemaItems(visibleItems), [visibleItems]);

  const separateLiveRail =
    section === "library" &&
    !query.trim() &&
    (filter === "all" || filter === "iptv") &&
    !selectedGenre;

  const sidebarCounts = useMemo(() => {
    const allItems: CinemaItem[] = [];
    const favItems: CinemaItem[] = [];
    const movieItems: CinemaItem[] = [];
    const seriesItems: CinemaItem[] = [];
    const embyItems: CinemaItem[] = [];
    const webdavItems: CinemaItem[] = [];
    const pluginItems: CinemaItem[] = [];
    const iptvItems: CinemaItem[] = [];
    const stremioItems: CinemaItem[] = [];
    for (const it of effectiveItems) {
      if (!it.is_live) allItems.push(it);
      if (it.is_favorite) favItems.push(it);
      if (it.media_type === "movie" && !it.is_live) movieItems.push(it);
      if (it.media_type === "series") seriesItems.push(it);
      if (it.source_kind === "emby" || it.source_kind === "jellyfin") embyItems.push(it);
      else if (it.source_kind === "webdav") webdavItems.push(it);
      else if (it.source_kind === "plugin") pluginItems.push(it);
      else if (it.source_kind === "iptv") iptvItems.push(it);
      else if (it.source_kind === "stremio") stremioItems.push(it);
    }
    const count = (items: CinemaItem[]) =>
      items.length === 0 ? 0 : aggregateCinemaItems(items).length;
    return {
      all: count(allItems),
      continue: effectiveContinue.length,
      favorites: count(favItems),
      movie: count(movieItems),
      series: count(seriesItems),
      emby: count(embyItems),
      webdav: count(webdavItems),
      plugin: count(pluginItems),
      iptv: count(iptvItems),
      stremio: count(stremioItems),
    };
  }, [effectiveItems, effectiveContinue]);

  const liveEntries = useMemo(
    () => (separateLiveRail ? aggregatedAll.filter((e) => e.primary.is_live) : []),
    [aggregatedAll, separateLiveRail],
  );

  const wallEntries = useMemo(() => {
    const base = separateLiveRail
      ? aggregatedAll.filter((e) => !e.primary.is_live)
      : aggregatedAll;
    if (sortBy === "rating") {
      return [...base].sort((a, b) => (b.primary.rating ?? 0) - (a.primary.rating ?? 0));
    }
    if (sortBy === "year") {
      return [...base].sort((a, b) => (b.primary.year ?? 0) - (a.primary.year ?? 0));
    }
    if (sortBy === "title") {
      return [...base].sort((a, b) => a.primary.title.localeCompare(b.primary.title, "zh-CN"));
    }
    return base;
  }, [aggregatedAll, separateLiveRail, sortBy]);

  const spotlightEntries = useMemo(() => {
    if (query.trim() || filter !== "all" || selectedGenre) return [];
    const pool = aggregateCinemaItems(effectiveItems).filter(
      (e) => e.primary.structured && !e.primary.is_live && (e.primary.backdrop_url || e.primary.poster_url || e.primary.overview),
    );
    if (pool.length === 0) return [];
    const cwIds = new Set(effectiveContinue.map((it) => it.id));
    const sorted = [...pool].sort((a, b) => {
      const aCw = a.versions.some((v) => cwIds.has(v.id)) ? 1 : 0;
      const bCw = b.versions.some((v) => cwIds.has(v.id)) ? 1 : 0;
      if (aCw !== bCw) return bCw - aCw;
      return 0;
    });
    return sorted.slice(0, 5);
  }, [effectiveItems, effectiveContinue, filter, query, selectedGenre]);

  const activeHeroIdx = spotlightEntries.length > 0 ? heroIndex % spotlightEntries.length : 0;
  const spotlightItem = spotlightEntries[activeHeroIdx]?.primary ?? null;

  useEffect(() => {
    if (
      spotlightEntries.length <= 1 ||
      heroPaused ||
      Boolean(detailEntry) ||
      sourcesHubOpen ||
      Boolean(theaterState)
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setHeroIndex((prev) => (prev + 1) % spotlightEntries.length);
    }, 9000);
    return () => window.clearInterval(timer);
  }, [spotlightEntries.length, heroPaused, detailEntry, sourcesHubOpen, theaterState]);

  const ambientBackdropUrl = useMemo(() => {
    if (hoveredBackdrop) return hoveredBackdrop;
    if (!spotlightItem) return null;
    return resolveCinemaUrl(spotlightItem.backdrop_url ?? spotlightItem.poster_url);
  }, [hoveredBackdrop, spotlightItem]);

  const showContinueRail =
    !query.trim() &&
    filter === "all" &&
    !selectedGenre &&
    effectiveContinue.length > 0 &&
    (effectiveItems.length >= 4 || effectiveContinue.some((it) => it.structured));

  const hasFavorites = effectiveItems.some((it) => it.is_favorite);
  const hasRemoteEmby = effectiveItems.some(
    (it) => it.source_kind === "emby" || it.source_kind === "jellyfin",
  );
  const hasRemoteWebdav = effectiveItems.some((it) => it.source_kind === "webdav");
  const hasPluginShowcase = effectiveItems.some((it) => it.source_kind === "plugin");
  const hasIptv = effectiveItems.some((it) => it.source_kind === "iptv");
  const hasStremio = effectiveItems.some((it) => it.source_kind === "stremio");
  const hasSeries = effectiveItems.some((it) => it.media_type === "series");

  const handleEnableOpenCinema = () => {
    setEnablingDemo(true);
    void toggleCinemaPlugin("open_cinema", { enabled: true })
      .then(() => {
        onCatalogRefresh?.();
      })
      .finally(() => setEnablingDemo(false));
  };

  const handleCardSelect = (entry: AggregatedCinemaEntry) => {
    const target = entry.primary;
    if (!target.structured && entry.versions.length === 1 && target.media_type === "movie" && target.stream_url) {
      onPlay(target);
      return;
    }
    setDetailEntry(entry);
  };

  const selectFilter = (next: CinemaFilter) => {
    setSelectedGenre(null);
    onFilterChange(next);
  };

  const applyTagFilter = (tag: string) => {
    if (genreOptions.includes(tag)) {
      onQueryChange("");
      onFilterChange("all");
      setSelectedGenre(tag);
      return;
    }
    setSelectedGenre(null);
    onQueryChange(tag);
  };

  const wallHeading = selectedGenre
    ? `${selectedGenre}片单海报墙`
    : filter === "continue"
      ? "继续观看"
      : filter === "favorites"
        ? "我的收藏"
        : filter === "movie"
          ? "电影片库"
          : filter === "series"
            ? "剧集片库"
            : filter === "emby"
              ? "Emby / Jellyfin 片库"
              : filter === "webdav"
                ? "WebDAV / 网盘片库"
                : filter === "plugin"
                  ? "开源影院"
                  : filter === "stremio"
                    ? "Stremio 插件片库"
                    : "全部影片海报墙";

  return (
    <section className="tv-section tv-library">
      {ambientBackdropUrl && (
        <div
          className="tv-cinema-ambient-glow"
          style={{ backgroundImage: `url("${ambientBackdropUrl}")` }}
          aria-hidden="true"
        />
      )}

      <div
        className="tv-cinema-shell"
        data-sidebar={sidebarOpen ? "open" : "collapsed"}
      >
        {sidebarOpen && (
          <TVCinemaSidebar
            section={section}
            totalItemsCount={effectiveItems.length}
            wallCount={wallEntries.length}
            continueCount={effectiveContinue.length}
            query={query}
            onQueryChange={onQueryChange}
            filter={filter}
            selectedGenre={selectedGenre}
            channelRegion={channelRegion}
            sidebarCounts={sidebarCounts}
            hasFavorites={hasFavorites}
            hasSeries={hasSeries}
            hasRemoteEmby={hasRemoteEmby}
            hasRemoteWebdav={hasRemoteWebdav}
            hasPluginShowcase={hasPluginShowcase}
            hasIptv={hasIptv}
            hasStremio={hasStremio}
            globalChannelsCount={globalChannels.length}
            genreOptions={genreOptions}
            scrapingAll={scrapingAll}
            onCollapse={() => setSidebarOpen(false)}
            onSelectFilter={selectFilter}
            onSelectGenre={setSelectedGenre}
            onResetChannelRegion={() => setChannelRegion("cn")}
            onSelectOverseasChannels={() => {
              if (query.trim()) onQueryChange("");
              selectFilter("all");
              setChannelRegion("global");
              setPendingScrollToChannels(true);
            }}
            onOpenSourcesHub={openSourcesHub}
            onQuickScrape={handleQuickScrape}
            onOpenSettings={onOpenSettings}
            onRefresh={onRefresh}
            onOpenFile={onOpenFile}
          />
        )}

        <div className="tv-cinema-stage">
          {!sidebarOpen && (
            <div className="tv-sidebar-reopen-bar">
              <button
                type="button"
                data-tv-focus
                className="tv-sidebar-reopen-btn"
                aria-label="展开侧边栏"
                onClick={() => setSidebarOpen(true)}
              >
                <PanelLeftOpen size={15} />
                展开侧边栏 · {section === "search" ? "找到想看的" : "我的影视库"}
              </button>
            </div>
          )}

          {kidsMode && (
            <div className="tv-kids-banner" role="status" data-testid="tv-kids-banner">
              <Sparkles size={15} />
              <span>儿童守护模式已开启 · 已自动过滤非适宜内容与外部自由浏览器</span>
            </div>
          )}

          <div className="tv-cinema-action-bar">
            {pipelineCaps ? (
              <div
                className="inline-flex w-fit flex-wrap items-center gap-2 rounded-full border border-white/15 bg-black/35 px-3 py-1 text-micro text-white/80 backdrop-blur-sm"
                role="status"
                data-testid="tv-cinema-pipeline-posture"
              >
                <Cpu size={13} className="text-cyan-300" />
                <span>
                  {pipelineCaps.recommended_mode === "mpv_hardware"
                    ? "MPV 原生硬解就绪"
                    : pipelineCaps.recommended_mode === "mpv_software"
                      ? "MPV 软解模式"
                      : pipelineCaps.recommended_mode === "ffmpeg_hw_transcode"
                        ? `FFmpeg 硬件转码 (${pipelineCaps.active_encoder})`
                        : pipelineCaps.recommended_mode === "ffmpeg_sw_transcode"
                          ? "FFmpeg 软解兼容"
                          : "浏览器直出播放器"}
                </span>
                {pipelineCaps.hdr_passthrough_supported && (
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-micro text-amber-300">
                    HDR 直通
                  </span>
                )}
                {pipelineCaps.audio_passthrough_supported && (
                  <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-micro text-cyan-200">
                    音频直通
                  </span>
                )}
                {Array.isArray(pipelineCaps.hw_encoders) && pipelineCaps.hw_encoders.length > 0 && (
                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-micro text-emerald-300">
                    GPU: {pipelineCaps.hw_encoders.slice(0, 2).join(" / ")}
                  </span>
                )}
              </div>
            ) : (
              <span />
            )}
            <button
              type="button"
              data-tv-focus
              data-testid="tv-family-cinema-open-btn"
              onClick={() => setMovieNightOpen(true)}
              className="tv-cinema-movie-night-cta"
            >
              <Sparkles size={14} />
              家庭影院夜
            </button>
          </div>

          {(scrapeStatus?.running || scrapeNotice) && (
            <div className="tv-scrape-live-bar" role="status">
              <Wand2 size={15} />
              <span>
                {scrapeStatus?.running
                  ? `正在后台自动刮削海报 (${scrapeStatus.processed}/${scrapeStatus.total})${
                      scrapeStatus.current_title ? ` · 当前：《${scrapeStatus.current_title}》` : ""
                    }…`
                  : scrapeNotice}
              </span>
              {!scrapeStatus?.running && scrapeNotice && (
                <button
                  type="button"
                  data-tv-focus
                  aria-label="关闭刮削提示"
                  onClick={() => setScrapeNotice(null)}
                >
                  <X size={13} />
                </button>
              )}
            </div>
          )}

          {resumeMessage && (
            <div>
              <p role="status" className="tv-muted">
                {resumeMessage}
              </p>
              {returnToDesktop && onReturnToDesktop && (
                <button data-tv-focus onClick={onReturnToDesktop}>
                  <ArrowLeft />
                  返回办公模式
                </button>
              )}
            </div>
          )}

          {partial && !loading && !error && (
            <p className="tv-muted">当前显示部分视频。可在来源管理中选择更具体的目录。</p>
          )}

          {loading ? (
            <div role="status" className="tv-empty">
              正在读取你的媒体库…
            </div>
          ) : error ? (
            <div role="alert" className="tv-empty">
              <Library />
              <h2>连接你的媒体库</h2>
              <p>{error}</p>
              <button data-tv-focus onClick={onOpenSettings}>
                管理媒体来源
              </button>
            </div>
          ) : (
            <>
              <TVCinemaSpotlightHero
                spotlightEntries={spotlightEntries}
                activeHeroIdx={activeHeroIdx}
                frames={frames}
                onSetHeroPaused={setHeroPaused}
                onSetHeroIndex={setHeroIndex}
                onOpenDetail={setDetailEntry}
                onPlay={onPlay}
                onToggleFavorite={(item) =>
                  void handleToggleItemState(item, { favorite: !item.is_favorite })
                }
                onAskEcho={onAskEcho}
              />

              {showContinueRail && (
                <section style={{ marginBottom: "1.4em" }} aria-label="继续观看列表">
                  <div className="tv-cinema-section-head">
                    <h2>继续观看</h2>
                    <span className="tv-cinema-section-sub">断点接力 · 支持多设备进度同步</span>
                  </div>
                  <div className="tv-rail">
                    {effectiveContinue.map((item) => (
                      <ContinueCard
                        key={`cw-${item.id}`}
                        item={item}
                        frames={frames}
                        onSelect={() => onPlay(item, item.active_episode)}
                      />
                    ))}
                  </div>
                </section>
              )}

              <TVCinemaChannelsAndWatchlist
                query={query}
                filter={filter}
                channels={channels}
                cnChannelsCount={cnChannels.length}
                globalChannelsCount={globalChannels.length}
                visibleChannels={visibleChannels}
                channelRegion={channelRegion}
                setChannelRegion={setChannelRegion}
                channelSectionRef={channelSectionRef}
                watchlist={watchlist}
                onOpenTheater={setTheaterState}
                onCatalogRefresh={onCatalogRefresh}
              />

              <TVCinemaPosterWall
                section={section}
                query={query}
                filter={filter}
                selectedGenre={selectedGenre}
                visibleItemsCount={visibleItems.length}
                wallHeading={wallHeading}
                wallEntries={wallEntries}
                liveEntries={liveEntries}
                separateLiveRail={separateLiveRail}
                showContinueRail={showContinueRail}
                sortBy={sortBy}
                enablingDemo={enablingDemo}
                frames={frames}
                onSetSortBy={setSortBy}
                onClearFilters={() => {
                  onQueryChange("");
                  onFilterChange("all");
                  setSelectedGenre(null);
                }}
                onOpenSourcesHub={() => openSourcesHub()}
                onEnableOpenCinema={handleEnableOpenCinema}
                onOpenFile={onOpenFile}
                onSelectEntry={handleCardSelect}
                onHoverBackdrop={setHoveredBackdrop}
              />
            </>
          )}
        </div>
      </div>

      {detailEntry && (
        <TVCinemaDetailDialog
          item={detailEntry.primary}
          versions={detailEntry.versions}
          tmdbConfigured={catalog.stats.tmdb_configured}
          onClose={() => setDetailEntry(null)}
          onPlay={(targetItem, episode) => {
            setDetailEntry(null);
            onPlay(targetItem, episode);
          }}
          onAskEcho={(prompt) => {
            setDetailEntry(null);
            onAskEcho(prompt);
          }}
          onCatalogRefresh={onCatalogRefresh}
          onOpenTmdbSetup={() => {
            setDetailEntry(null);
            openSourcesHub({ tab: "scraper", focusTmdb: true });
          }}
          onFilterByTag={applyTagFilter}
          onToggleState={handleToggleItemState}
        />
      )}

      {sourcesHubOpen && (
        <TVCinemaSourcesDialog
          initialFocusTmdb={sourcesHubFocusTmdb}
          initialTab={sourcesHubInitialTab}
          initialCategory={sourcesHubInitialCategory}
          onClose={() => {
            setSourcesHubOpen(false);
            setSourcesHubFocusTmdb(false);
            setSourcesHubInitialTab("all");
            setSourcesHubInitialCategory("all");
          }}
          onChanged={onCatalogRefresh}
        />
      )}

      {theaterState && (
        <TVStreamingTheater
          channels={channels}
          initialChannel={theaterState.channel}
          initialUrl={theaterState.url}
          initialTitle={theaterState.title}
          onClose={() => setTheaterState(null)}
          onWatchlistChanged={onCatalogRefresh}
          onAskEcho={(prompt) => {
            setTheaterState(null);
            onAskEcho(prompt);
          }}
        />
      )}

      <FamilyMovieNightDialog
        open={movieNightOpen}
        onClose={() => setMovieNightOpen(false)}
        catalogItems={effectiveItems}
        kidsMode={kidsMode}
      />
    </section>
  );
}
