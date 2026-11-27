import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpDown,
  Bookmark,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Film,
  FolderOpen,
  Globe,
  HardDrive,
  Heart,
  Info,
  Layers,
  Library,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Radio,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Star,
  Trash2,
  Tv,
  Wand2,
  X,
} from "lucide-react";
import {
  aggregateCinemaItems,
  applyCinemaScrapeMatch,
  buildChannelSearchUrl,
  deleteCinemaWatchlistItem,
  fetchRemoteSeriesEpisodes,
  fetchStremioMeta,
  fetchStremioStreams,
  formatCinemaTime,
  resolveCinemaUrl,
  saveCinemaItemState,
  searchCinemaScrapeMatches,
  toggleCinemaPlugin,
  triggerCinemaScrape,
  type AggregatedCinemaEntry,
  type CinemaCatalog,
  type CinemaEpisode,
  type CinemaItem,
  type CinemaPluginCategory,
  type CinemaScrapeCandidate,
  type CinemaStremioStream,
  type CinemaStreamingChannel,
} from "@/core/tv/cinema";
import { TVCinemaSourcesDialog, type CinemaHubTab } from "./cinema-sources-hub";
import { TVStreamingTheater } from "./streaming-theater";
import { TVTextField } from "@/app/tv/text-field";
import { useTVDialogFocus } from "./use-tv-focus";
import "./cinema.css";

export type CinemaFilter =
  | "all"
  | "continue"
  | "favorites"
  | "movie"
  | "series"
  | "emby"
  | "webdav"
  | "plugin"
  | "iptv"
  | "stremio";

type CinemaSort = "default" | "rating" | "year" | "title";

type TVCinemaViewProps = {
  section?: "library" | "search";
  catalog: CinemaCatalog;
  loading: boolean;
  error: string | null;
  partial?: boolean;
  resumeMessage?: string;
  returnToDesktop?: boolean;
  onReturnToDesktop?: () => void;
  query: string;
  onQueryChange: (next: string) => void;
  filter: CinemaFilter;
  onFilterChange: (next: CinemaFilter) => void;
  onPlay: (item: CinemaItem, episode?: CinemaEpisode | null) => void;
  onOpenSettings: () => void;
  onRefresh?: () => void;
  onOpenFile?: () => void;
  onAskEcho: (prompt: string) => void;
  onCatalogRefresh?: () => void;
  frames?: ReadonlyMap<string, string>;
  kidsMode?: boolean;
};

function SourceBadgeLabel(kind: CinemaItem["source_kind"]): string {
  if (kind === "emby") return "Emby";
  if (kind === "jellyfin") return "Jellyfin";
  if (kind === "webdav") return "WebDAV";
  if (kind === "plugin") return "开源影院";
  if (kind === "iptv") return "IPTV 直播";
  if (kind === "stremio") return "Stremio";
  if (kind === "channel") return "正版频道";
  return "本地 NAS";
}

function parseStremioRef(item: CinemaItem): { type: "movie" | "series"; id: string } {
  const raw = item.remote_item_id || item.id;
  const colonIdx = raw.indexOf(":");
  if (colonIdx > 0) {
    const prefix = raw.slice(0, colonIdx);
    const rest = raw.slice(colonIdx + 1);
    if (prefix === "movie" || prefix === "series") {
      return { type: prefix, id: rest };
    }
  }
  return { type: item.media_type, id: raw };
}

function openExternalStreamUrl(url: string) {
  if (typeof window !== "undefined" && window.echo?.isElectron && window.echo.app?.openExternal) {
    void window.echo.app.openExternal(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

function resolveStillFallback(
  item: CinemaItem,
  frames?: ReadonlyMap<string, string>,
): string | null {
  if (!frames || !item.stream_url) return null;
  const resolved = resolveCinemaUrl(item.stream_url);
  return frames.get(item.stream_url) ?? (resolved ? frames.get(resolved) : undefined) ?? null;
}

function PosterArtwork({
  item,
  posterUrl,
}: {
  item: CinemaItem;
  posterUrl: string | null;
}) {
  const [broken, setBroken] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setBroken(false);
    setLoaded(false);
  }, [posterUrl]);

  if (posterUrl && !broken) {
    return (
      <>
        {!loaded && <span className="tv-poster-skeleton" aria-hidden="true" />}
        <img
          src={posterUrl}
          alt={item.title}
          loading="lazy"
          className={loaded ? "tv-poster-img is-loaded" : "tv-poster-img"}
          onLoad={() => setLoaded(true)}
          onError={() => setBroken(true)}
        />
      </>
    );
  }

  return (
    <div className="tv-poster-fallback">
      <div style={{ display: "flex", flexDirection: "column", gap: "0.45em", marginTop: "auto" }}>
        {item.media_type === "series" ? (
          <Tv size={28} strokeWidth={1.6} style={{ opacity: 0.78 }} />
        ) : (
          <Film size={28} strokeWidth={1.6} style={{ opacity: 0.78 }} />
        )}
        {item.badges.length > 1 && (
          <div className="tv-cinema-badges">
            {item.badges.slice(1, 3).map((b) => (
              <span
                key={b}
                className={`tv-cinema-badge ${b === "Dolby Vision" || b === "Atmos" ? "tv-cinema-badge-dolby" : ""}`}
              >
                {b}
              </span>
            ))}
          </div>
        )}
        {(item.year || item.runtime_minutes) && (
          <div className="tv-poster-sub">
            {[item.year, item.runtime_minutes ? `${item.runtime_minutes} 分钟` : null]
              .filter(Boolean)
              .join(" · ")}
          </div>
        )}
      </div>
    </div>
  );
}

function ContinueCard({
  item,
  frames,
  onSelect,
}: {
  item: CinemaItem;
  frames?: ReadonlyMap<string, string>;
  onSelect: () => void;
}) {
  const pct =
    item.duration_seconds > 0
      ? Math.min(100, Math.round((item.resume_seconds / item.duration_seconds) * 100))
      : 0;
  const imgUrl =
    resolveCinemaUrl(item.backdrop_url ?? item.poster_url) ?? resolveStillFallback(item, frames);
  return (
    <button
      type="button"
      data-tv-focus
      className="tv-media-card"
      onClick={onSelect}
    >
      <div className="tv-media-art">
        {imgUrl ? (
          <img
            src={imgUrl}
            alt=""
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        ) : (
          <Film className="tv-media-fallback" />
        )}
        <span className="tv-media-progress" aria-hidden="true">
          <i style={{ width: `${pct}%` }} />
        </span>
      </div>
      <strong className="tv-media-title">{item.title}</strong>
      <span className="tv-media-sub">
        继续播放 · {formatCinemaTime(item.resume_seconds)} /{" "}
        {formatCinemaTime(item.duration_seconds)}
      </span>
    </button>
  );
}

export function TVCinemaDetailDialog({
  item,
  versions = [],
  tmdbConfigured,
  onClose,
  onPlay,
  onAskEcho,
  onCatalogRefresh,
  onOpenTmdbSetup,
  onFilterByTag,
  onToggleState,
}: {
  item: CinemaItem;
  versions?: CinemaItem[];
  tmdbConfigured: boolean;
  onClose: () => void;
  onPlay: (item: CinemaItem, episode?: CinemaEpisode | null) => void;
  onAskEcho: (prompt: string) => void;
  onCatalogRefresh?: () => void;
  onOpenTmdbSetup?: () => void;
  onFilterByTag?: (tag: string) => void;
  onToggleState?: (
    target: CinemaItem,
    patch: { favorite?: boolean; watched?: boolean },
  ) => Promise<void> | void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useTVDialogFocus(dialogRef);

  const [selectedVersionId, setSelectedVersionId] = useState(item.id);
  const activeSourceItem = useMemo(
    () => versions.find((v) => v.id === selectedVersionId) ?? item,
    [versions, selectedVersionId, item],
  );

  const [displayItem, setDisplayItem] = useState<CinemaItem>(activeSourceItem);
  const [episodes, setEpisodes] = useState<CinemaEpisode[]>(activeSourceItem.episodes);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);
  const [scraping, setScraping] = useState(false);
  const [showMatcher, setShowMatcher] = useState(false);
  const [matchQuery, setMatchQuery] = useState(activeSourceItem.title);
  const [candidates, setCandidates] = useState<CinemaScrapeCandidate[]>([]);
  const [searchingMatches, setSearchingMatches] = useState(false);
  const [applyingMatch, setApplyingMatch] = useState(false);
  const [matchNotice, setMatchNotice] = useState<string | null>(null);
  const [stremioStreams, setStremioStreams] = useState<CinemaStremioStream[]>([]);
  const [loadingStreams, setLoadingStreams] = useState(false);
  const [streamStatus, setStreamStatus] = useState<string | null>(null);
  const [savingState, setSavingState] = useState(false);

  useEffect(() => {
    setSelectedVersionId(item.id);
  }, [item.id]);

  useEffect(() => {
    setDisplayItem((prev) =>
      prev.id === activeSourceItem.id
        ? {
            ...prev,
            is_favorite: activeSourceItem.is_favorite,
            completed: activeSourceItem.completed,
          }
        : activeSourceItem,
    );
  }, [activeSourceItem]);

  useEffect(() => {
    setDisplayItem(activeSourceItem);
    setMatchQuery(activeSourceItem.title);
    setShowMatcher(false);
    setCandidates([]);
    setMatchNotice(null);
    setEpisodes(activeSourceItem.episodes);
    setStremioStreams([]);
    setStreamStatus(null);
    if (
      activeSourceItem.media_type === "series" &&
      activeSourceItem.episodes.length === 0 &&
      (activeSourceItem.source_kind === "emby" || activeSourceItem.source_kind === "jellyfin") &&
      activeSourceItem.remote_item_id
    ) {
      setLoadingEpisodes(true);
      fetchRemoteSeriesEpisodes(activeSourceItem.source_id, activeSourceItem.remote_item_id)
        .then((list) => {
          if (list.length > 0) setEpisodes(list);
        })
        .catch(() => {})
        .finally(() => setLoadingEpisodes(false));
    } else if (activeSourceItem.source_kind === "stremio") {
      const ref = parseStremioRef(activeSourceItem);
      if (activeSourceItem.media_type === "series" && activeSourceItem.episodes.length === 0) {
        setLoadingEpisodes(true);
        fetchStremioMeta(activeSourceItem.source_id, ref.type, ref.id)
          .then((res) => {
            if (res.episodes && res.episodes.length > 0) setEpisodes(res.episodes);
          })
          .catch(() => {})
          .finally(() => setLoadingEpisodes(false));
      } else if (activeSourceItem.media_type === "movie") {
        setLoadingStreams(true);
        fetchStremioStreams(activeSourceItem.source_id, "movie", ref.id)
          .then((streams) => {
            setStremioStreams(streams);
          })
          .catch(() => setStreamStatus("加载 Stremio 插件流列表失败"))
          .finally(() => setLoadingStreams(false));
      }
    }
  }, [activeSourceItem]);

  const seasons = useMemo(() => {
    const nums = Array.from(new Set(episodes.map((e) => e.season))).sort((a, b) => a - b);
    return nums.length > 0 ? nums : [1];
  }, [episodes]);

  const defaultSeason = activeSourceItem.active_episode?.season ?? seasons[0] ?? 1;
  const [selectedSeason, setSelectedSeason] = useState(defaultSeason);

  useEffect(() => {
    setSelectedSeason(activeSourceItem.active_episode?.season ?? seasons[0] ?? 1);
  }, [activeSourceItem.id, activeSourceItem.active_episode?.season, seasons]);

  const seasonEpisodes = useMemo(
    () => episodes.filter((e) => e.season === selectedSeason),
    [episodes, selectedSeason],
  );

  const primaryEpisode =
    activeSourceItem.media_type === "series"
      ? (activeSourceItem.active_episode ?? seasonEpisodes[0] ?? episodes[0] ?? null)
      : null;

  const enrichedItem: CinemaItem = useMemo(
    () => (episodes !== displayItem.episodes ? { ...displayItem, episodes } : displayItem),
    [displayItem, episodes],
  );

  const posterUrl = resolveCinemaUrl(displayItem.poster_url);
  const heroBackdropUrl = resolveCinemaUrl(displayItem.backdrop_url ?? displayItem.poster_url);
  const isFavorite = Boolean(displayItem.is_favorite);
  const isWatched = Boolean(displayItem.completed);

  const resumeLabel =
    primaryEpisode && primaryEpisode.resume_seconds > 5
      ? `继续播放 ${primaryEpisode.code}`
      : activeSourceItem.resume_seconds > 5
        ? `继续播放 (${formatCinemaTime(activeSourceItem.resume_seconds)})`
        : primaryEpisode
          ? `播放 ${primaryEpisode.code}`
          : "立即播放";

  const handleToggleItemState = async (patch: { favorite?: boolean; watched?: boolean }) => {
    if (!onToggleState) return;
    setSavingState(true);
    setDisplayItem((prev) => ({
      ...prev,
      is_favorite: patch.favorite ?? prev.is_favorite,
      completed: patch.watched ?? prev.completed,
    }));
    try {
      await onToggleState(activeSourceItem, patch);
    } finally {
      setSavingState(false);
    }
  };

  const handleScrapeThis = async () => {
    setScraping(true);
    setMatchNotice(null);
    try {
      const res = await triggerCinemaScrape({ item_id: activeSourceItem.id, force: true });
      setMatchNotice(
        res.scraped > 0 ? "已自动重新刮削并更新海报" : (res.error || "暂未找到更佳匹配，可尝试改名搜索"),
      );
      onCatalogRefresh?.();
    } finally {
      setScraping(false);
    }
  };

  const runCandidateSearch = async (queryText: string) => {
    const clean = queryText.trim();
    if (!clean) return;
    setSearchingMatches(true);
    setMatchNotice(null);
    try {
      const list = await searchCinemaScrapeMatches(clean, activeSourceItem.media_type);
      setCandidates(list);
      if (list.length === 0) {
        setMatchNotice("未找到匹配海报，建议缩短片名或改用英文原名搜索");
      }
    } catch {
      setMatchNotice("搜索海报源失败，请稍后重试");
    } finally {
      setSearchingMatches(false);
    }
  };

  const handleToggleMatcher = () => {
    const next = !showMatcher;
    setShowMatcher(next);
    if (next && candidates.length === 0) {
      void runCandidateSearch(matchQuery || displayItem.title);
    }
  };

  const handleApplyCandidate = async (cand: CinemaScrapeCandidate) => {
    setApplyingMatch(true);
    setMatchNotice(null);
    try {
      await applyCinemaScrapeMatch({
        item_id: activeSourceItem.id,
        media_type: activeSourceItem.media_type,
        provider: cand.provider,
        title: cand.title,
        original_title: cand.original_title,
        overview: cand.overview,
        year: cand.year,
        rating: cand.rating,
        runtime_minutes: cand.runtime_minutes,
        genres: cand.genres,
        directors: cand.directors,
        cast: cand.cast,
        tmdb_id: cand.tmdb_id,
        imdb_id: cand.imdb_id,
        poster_path: cand.poster_path,
        backdrop_path: cand.backdrop_path,
      });
      setDisplayItem((prev) => ({
        ...prev,
        title: cand.title || prev.title,
        original_title: cand.original_title || prev.original_title,
        overview: cand.overview || prev.overview,
        year: cand.year ?? prev.year,
        rating: cand.rating ?? prev.rating,
        runtime_minutes: cand.runtime_minutes ?? prev.runtime_minutes,
        genres: cand.genres.length > 0 ? cand.genres : prev.genres,
        directors: cand.directors.length > 0 ? cand.directors : prev.directors,
        cast: cand.cast.length > 0 ? cand.cast : prev.cast,
        poster_url: cand.poster_url ?? prev.poster_url,
        backdrop_url: cand.backdrop_url ?? prev.backdrop_url,
      }));
      setShowMatcher(false);
      setMatchNotice(`已应用「${cand.title}」的真海报与元数据`);
      onCatalogRefresh?.();
    } catch {
      setMatchNotice("应用海报匹配失败");
    } finally {
      setApplyingMatch(false);
    }
  };

  const launchStremioStream = (stream: CinemaStremioStream, ep?: CinemaEpisode | null) => {
    if (stream.url) {
      const updatedItem: CinemaItem = {
        ...enrichedItem,
        stream_url: ep ? enrichedItem.stream_url : stream.url,
        is_live: Boolean(stream.is_hls),
      };
      const updatedEp = ep ? { ...ep, stream_url: stream.url } : ep;
      onPlay(updatedItem, updatedEp);
      return;
    }
    if (stream.external_url) {
      openExternalStreamUrl(stream.external_url);
    }
  };

  const handlePrimaryPlay = async () => {
    if (activeSourceItem.source_kind === "stremio" && !primaryEpisode?.stream_url && !activeSourceItem.stream_url) {
      if (stremioStreams.length > 0) {
        launchStremioStream(stremioStreams[0]!, primaryEpisode);
        return;
      }
      const ref = parseStremioRef(activeSourceItem);
      const targetId = primaryEpisode?.remote_item_id || ref.id;
      setLoadingStreams(true);
      setStreamStatus(null);
      try {
        const streams = await fetchStremioStreams(activeSourceItem.source_id, ref.type, targetId);
        setStremioStreams(streams);
        if (streams[0]) {
          launchStremioStream(streams[0], primaryEpisode);
        } else {
          setStreamStatus("该 Stremio 插件暂未返回可用播放流");
        }
      } catch {
        setStreamStatus("获取 Stremio 播放流失败");
      } finally {
        setLoadingStreams(false);
      }
      return;
    }
    onPlay(enrichedItem, primaryEpisode);
  };

  const handleEpisodeSelect = async (ep: CinemaEpisode) => {
    if (activeSourceItem.source_kind === "stremio" && !ep.stream_url) {
      setLoadingStreams(true);
      setStreamStatus(null);
      try {
        const streams = await fetchStremioStreams(
          activeSourceItem.source_id,
          "series",
          ep.remote_item_id || ep.id,
        );
        setStremioStreams(streams);
        if (streams.length === 1 && streams[0]) {
          launchStremioStream(streams[0], ep);
        } else if (streams.length === 0) {
          setStreamStatus(`${ep.code} 暂无可用 Stremio 播放流`);
        }
      } catch {
        setStreamStatus(`加载 ${ep.code} 播放流失败`);
      } finally {
        setLoadingStreams(false);
      }
      return;
    }
    onPlay(enrichedItem, ep);
  };

  return (
    <div
      className="tv-cinema-detail-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={displayItem.title}
    >
      <div
        ref={dialogRef}
        data-tv-dialog
        className="tv-cinema-detail-dialog"
      >
        <div className="tv-detail-hero-banner">
          {heroBackdropUrl && (
            <img src={heroBackdropUrl} alt="" className="tv-detail-hero-backdrop" />
          )}
          <div className="tv-detail-hero-scrim" />
          <div className="tv-detail-hero-top">
            <span className="tv-cinema-badge">
              {SourceBadgeLabel(activeSourceItem.source_kind)} · {activeSourceItem.source_name}
            </span>
            <button
              type="button"
              data-tv-focus
              data-tv-back
              aria-label="关闭详情"
              onClick={onClose}
            >
              <X /> 返回
            </button>
          </div>
        </div>

        <div className="tv-cinema-detail-top">
          <div className="tv-cinema-detail-poster">
            <PosterArtwork item={displayItem} posterUrl={posterUrl} />
          </div>

          <div className="tv-cinema-detail-info">
            <h2>{displayItem.title}</h2>
            {displayItem.original_title && displayItem.original_title !== displayItem.title && (
              <p className="tv-cinema-detail-orig">{displayItem.original_title}</p>
            )}

            <div className="tv-cinema-detail-meta">
              {displayItem.rating && (
                <span className="tv-cinema-rating">
                  <Star size={14} fill="currentColor" /> {displayItem.rating.toFixed(1)}
                </span>
              )}
              {displayItem.year && <span>{displayItem.year}</span>}
              {displayItem.runtime_minutes && <span>{displayItem.runtime_minutes} 分钟</span>}
              {displayItem.media_type === "series" && (
                <span>共 {episodes.length || displayItem.episode_count} 集</span>
              )}
              {isWatched && (
                <span className="tv-cinema-badge tv-watched-pill">
                  <Check size={11} /> 已看完
                </span>
              )}
            </div>

            {(displayItem.genres.length > 0 || displayItem.badges.length > 0) && (
              <div className="tv-cinema-badges" style={{ marginTop: "0.75em" }}>
                {displayItem.genres.slice(0, 5).map((g) => (
                  <button
                    key={`genre-${g}`}
                    type="button"
                    data-tv-focus
                    className="tv-tag-chip"
                    onClick={() => {
                      onFilterByTag?.(g);
                      onClose();
                    }}
                  >
                    {g}
                  </button>
                ))}
                {displayItem.badges.map((b) => (
                  <span
                    key={b}
                    className={`tv-cinema-badge ${b === "Dolby Vision" || b === "Atmos" ? "tv-cinema-badge-dolby" : ""}`}
                  >
                    {b}
                  </span>
                ))}
              </div>
            )}

            {displayItem.overview && (
              <p className="tv-cinema-overview" style={{ marginTop: "0.9em", WebkitLineClamp: 5 }}>
                {displayItem.overview}
              </p>
            )}

            {displayItem.directors.length > 0 && (
              <div className="tv-cinema-cast">
                <span>导演：</span>
                <span className="tv-chip-row" style={{ display: "inline-flex" }}>
                  {displayItem.directors.map((dir) => (
                    <button
                      key={`dir-${dir}`}
                      type="button"
                      data-tv-focus
                      className="tv-tag-chip"
                      onClick={() => {
                        onFilterByTag?.(dir);
                        onClose();
                      }}
                    >
                      {dir}
                    </button>
                  ))}
                </span>
              </div>
            )}

            {displayItem.cast.length > 0 && (
              <div className="tv-cast-rail" aria-label="主演阵容">
                {displayItem.cast.slice(0, 8).map((c) => {
                  const initial = (c.name.trim()[0] || "?").toUpperCase();
                  return (
                    <span key={`${c.name}-${c.role}`} className="tv-cast-chip">
                      <span className="tv-cast-avatar" aria-hidden="true">
                        {initial}
                      </span>
                      <span className="tv-cast-text">
                        <strong>{c.name}</strong>
                        {c.role && <small>{c.role}</small>}
                      </span>
                    </span>
                  );
                })}
              </div>
            )}

            {versions.length > 1 && (
              <div className="tv-version-switcher" role="group" aria-label="切换片源版本">
                <span className="tv-setting-hint">片源版本：</span>
                {versions.map((ver) => (
                  <button
                    key={ver.id}
                    type="button"
                    data-tv-focus
                    aria-pressed={ver.id === activeSourceItem.id}
                    onClick={() => setSelectedVersionId(ver.id)}
                  >
                    {SourceBadgeLabel(ver.source_kind)} · {ver.source_name}
                  </button>
                ))}
              </div>
            )}

            <div className="tv-cinema-actions" style={{ marginTop: "0.75em" }}>
              <button
                type="button"
                data-tv-focus
                data-tv-initial
                className="tv-btn-primary"
                disabled={loadingStreams}
                onClick={() => void handlePrimaryPlay()}
              >
                <Play size={16} fill="currentColor" />
                {loadingStreams ? "解析插件流..." : resumeLabel}
              </button>
              <button
                type="button"
                data-tv-focus
                className="tv-btn-glass"
                aria-pressed={isFavorite}
                disabled={savingState}
                onClick={() => void handleToggleItemState({ favorite: !isFavorite })}
              >
                <Heart size={16} fill={isFavorite ? "currentColor" : "none"} />
                {isFavorite ? "已收藏" : "收藏"}
              </button>
              <button
                type="button"
                data-tv-focus
                className="tv-btn-glass"
                aria-pressed={isWatched}
                disabled={savingState}
                onClick={() => void handleToggleItemState({ watched: !isWatched })}
              >
                <Check size={16} />
                {isWatched ? "已看" : "标记已看"}
              </button>
              <button
                type="button"
                data-tv-focus
                className="tv-btn-glass"
                onClick={() =>
                  onAskEcho(
                    `我正在查看《${displayItem.title}》${displayItem.year ? `（${displayItem.year}）` : ""}，请在不剧透的前提下介绍影片亮点、评价与观影建议。`,
                  )
                }
              >
                <Bot size={16} />
                问问 Echo（不剧透）
              </button>
              <button
                type="button"
                data-tv-focus
                className="tv-btn-glass"
                onClick={() =>
                  onAskEcho(
                    `我很喜欢《${displayItem.title}》${displayItem.genres.length ? `（类型：${displayItem.genres.slice(0, 3).join("、")}）` : ""}，请推荐 5 部风格接近的高口碑影片或剧集并说明推荐理由。`,
                  )
                }
              >
                <Sparkles size={16} />
                找同类高分片
              </button>
              <button
                type="button"
                data-tv-focus
                className="tv-btn-glass"
                aria-expanded={showMatcher}
                onClick={handleToggleMatcher}
              >
                <Wand2 size={16} />
                重新匹配海报
              </button>
            </div>

            {matchNotice && !showMatcher && (
              <p className="tv-setting-hint" role="status" style={{ marginTop: "0.6em" }}>
                {matchNotice}
              </p>
            )}

            {showMatcher && (
              <div
                className="tv-scrape-match-panel"
                role="region"
                aria-label="重新匹配海报与元数据"
              >
                <div className="tv-streaming-searchbar">
                  <div style={{ flex: 1, minWidth: "12em" }}>
                    <TVTextField
                      label="匹配片名"
                      value={matchQuery}
                      onChange={setMatchQuery}
                      placeholder="输入中文片名或英文原名搜索海报"
                    />
                  </div>
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-primary"
                    disabled={searchingMatches || !matchQuery.trim()}
                    onClick={() => void runCandidateSearch(matchQuery)}
                  >
                    <Search size={14} /> {searchingMatches ? "搜索中..." : "搜索海报"}
                  </button>
                  <button
                    type="button"
                    data-tv-focus
                    disabled={scraping}
                    onClick={() => void handleScrapeThis()}
                  >
                    <Sparkles size={14} /> {scraping ? "刮削中..." : "一键重刮"}
                  </button>
                </div>
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "0.5em",
                    marginTop: "0.45em",
                  }}
                >
                  <p className="tv-setting-hint" style={{ margin: 0 }}>
                    {tmdbConfigured
                      ? "当前支持 Cinemeta + Bangumi + TVMaze 免 Key 与 TMDB 高清源联合匹配："
                      : "免 Key 多引擎海报匹配（Cinemeta + Bangumi + TVMaze）："}
                    {matchNotice ? ` · ${matchNotice}` : ""}
                  </p>
                  {!tmdbConfigured && onOpenTmdbSetup && (
                    <button
                      type="button"
                      data-tv-focus
                      onClick={onOpenTmdbSetup}
                    >
                      <Sparkles size={13} /> 免费申请 / 配置 TMDB Key
                    </button>
                  )}
                </div>
                {candidates.length > 0 && (
                  <div className="tv-scrape-candidate-grid">
                    {candidates.map((cand, idx) => (
                      <button
                        key={`${cand.provider}-${cand.title}-${idx}`}
                        type="button"
                        data-tv-focus
                        disabled={applyingMatch}
                        className="tv-scrape-candidate-card"
                        onClick={() => void handleApplyCandidate(cand)}
                      >
                        {cand.poster_url ? (
                          <>
                            <img
                              key={cand.poster_url}
                              src={resolveCinemaUrl(cand.poster_url) ?? ""}
                              alt={cand.title}
                              className="tv-scrape-candidate-thumb"
                              onError={(e) => {
                                const img = e.currentTarget;
                                img.style.display = "none";
                                const fallback = img.nextElementSibling as HTMLElement | null;
                                if (fallback) fallback.style.display = "inline-flex";
                              }}
                            />
                            <span style={{ display: "none", alignItems: "center", justifyContent: "center" }} aria-hidden="true">
                              <Film size={24} />
                            </span>
                          </>
                        ) : (
                          <Film size={24} />
                        )}
                        <div className="tv-scrape-candidate-meta">
                          <strong>{cand.title}</strong>
                          <span>
                            {[cand.year, cand.rating ? `★ ${cand.rating.toFixed(1)}` : null, cand.provider.toUpperCase()]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeSourceItem.source_kind === "stremio" && (
              <div className="tv-stremio-streams">
                {streamStatus && <p className="tv-setting-hint">{streamStatus}</p>}
                {stremioStreams.length > 0 && (
                  <>
                    <div className="tv-setting-hint">
                      可选 Stremio 插件源流（点击播放）：
                    </div>
                    <div className="tv-chip-row">
                      {stremioStreams.map((stream, idx) => (
                        <button
                          key={`${stream.name}-${idx}`}
                          type="button"
                          data-tv-focus
                          onClick={() => launchStremioStream(stream, primaryEpisode)}
                        >
                          {stream.url ? <Play size={13} /> : <ExternalLink size={13} />}
                          {stream.name} · {stream.title}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {activeSourceItem.media_type === "series" && (
          <div className="tv-cinema-episodes-section">
            <div className="tv-cinema-section-head">
              <h2>选集列表</h2>
              {loadingEpisodes && (
                <span className="tv-cinema-section-sub">正在加载剧集详情...</span>
              )}
            </div>
            {seasons.length > 1 && (
              <div className="tv-cinema-season-tabs" role="tablist" aria-label="季切换">
                {seasons.map((seasonNum) => (
                  <button
                    key={seasonNum}
                    type="button"
                    data-tv-focus
                    aria-pressed={selectedSeason === seasonNum}
                    onClick={() => setSelectedSeason(seasonNum)}
                  >
                    第 {seasonNum} 季
                  </button>
                ))}
              </div>
            )}
            <div className="tv-cinema-episode-grid">
              {seasonEpisodes.map((ep) => {
                const isActive = primaryEpisode?.id === ep.id;
                const epPct =
                  ep.duration_seconds > 0
                    ? Math.min(100, Math.round((ep.resume_seconds / ep.duration_seconds) * 100))
                    : 0;
                return (
                  <button
                    key={ep.id}
                    type="button"
                    data-tv-focus
                    data-active={isActive ? "true" : undefined}
                    className="tv-cinema-episode-card"
                    onClick={() => void handleEpisodeSelect(ep)}
                  >
                    <span className="tv-cinema-episode-code">
                      {ep.code}
                      {ep.badges.length > 0 ? ` · ${ep.badges.slice(0, 2).join(" ")}` : ""}
                    </span>
                    <span className="tv-cinema-episode-title">{ep.title}</span>
                    {ep.resume_seconds > 0 && ep.duration_seconds > 0 && (
                      <div className="tv-media-progress" style={{ marginTop: "0.35em" }}>
                        <i style={{ width: `${epPct}%` }} />
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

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
  const spotlightEntry = spotlightEntries[activeHeroIdx] ?? null;
  const spotlightItem = spotlightEntry?.primary ?? null;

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
          <aside className="tv-cinema-sidebar" aria-label="影视库导航">
            <div className="tv-sidebar-header">
              <div className="tv-sidebar-title-row">
                <h1>{section === "search" ? "找到想看的" : "我的影视库"}</h1>
                {effectiveItems.length > 0 && (
                  <span className="tv-cinema-badge">{wallEntries.length} 部</span>
                )}
              </div>
              <button
                type="button"
                data-tv-focus
                className="tv-sidebar-toggle"
                aria-label="收起侧边栏"
                title="收起侧边栏"
                onClick={() => setSidebarOpen(false)}
              >
                <PanelLeftClose size={15} />
              </button>
            </div>

            <div className="tv-sidebar-search">
              <TVTextField
                label="搜索影视库"
                value={query}
                onChange={onQueryChange}
                placeholder="搜索片名、导演或类型"
              />
            </div>

            {section === "library" && (
              <div
                className="tv-sidebar-nav"
                role="group"
                aria-label="影视库筛选"
              >
                {effectiveItems.length > 0 && (
                  <>
                    <span className="tv-sidebar-group-title">片库</span>
                    <button
                      type="button"
                      data-tv-focus
                      aria-pressed={filter === "all" && !selectedGenre && channelRegion !== "global"}
                      onClick={() => {
                        if (channelRegion === "global") setChannelRegion("cn");
                        selectFilter("all");
                      }}
                    >
                      <span className="tv-sidebar-item-label">
                        <Library size={14} /> 全部影片
                      </span>
                      <span className="tv-sidebar-count" aria-hidden="true">
                        {sidebarCounts.all}
                      </span>
                    </button>
                    {effectiveContinue.length > 0 && (
                      <button
                        type="button"
                        data-tv-focus
                        aria-pressed={filter === "continue"}
                        onClick={() => selectFilter(filter === "continue" ? "all" : "continue")}
                      >
                        <span className="tv-sidebar-item-label">
                          <Play size={14} /> 继续观看
                        </span>
                        <span className="tv-sidebar-count" aria-hidden="true">
                          {sidebarCounts.continue}
                        </span>
                      </button>
                    )}
                    {(hasFavorites || filter === "favorites") && (
                      <button
                        type="button"
                        data-tv-focus
                        aria-pressed={filter === "favorites"}
                        onClick={() => selectFilter(filter === "favorites" ? "all" : "favorites")}
                      >
                        <span className="tv-sidebar-item-label">
                          <Heart size={14} /> 我的收藏
                        </span>
                        <span className="tv-sidebar-count" aria-hidden="true">
                          {sidebarCounts.favorites}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      data-tv-focus
                      aria-pressed={filter === "movie"}
                      onClick={() => selectFilter(filter === "movie" ? "all" : "movie")}
                    >
                      <span className="tv-sidebar-item-label">
                        <Film size={14} /> 电影
                      </span>
                      <span className="tv-sidebar-count" aria-hidden="true">
                        {sidebarCounts.movie}
                      </span>
                    </button>
                    {(hasSeries || filter === "series") && (
                      <button
                        type="button"
                        data-tv-focus
                        aria-pressed={filter === "series"}
                        onClick={() => selectFilter(filter === "series" ? "all" : "series")}
                      >
                        <span className="tv-sidebar-item-label">
                          <Tv size={14} /> 剧集
                        </span>
                        <span className="tv-sidebar-count" aria-hidden="true">
                          {sidebarCounts.series}
                        </span>
                      </button>
                    )}
                  </>
                )}

                <span className="tv-sidebar-group-title">片源</span>
                {hasRemoteEmby ? (
                  <button
                    type="button"
                    data-tv-focus
                    aria-pressed={filter === "emby"}
                    onClick={() => selectFilter(filter === "emby" ? "all" : "emby")}
                  >
                    <span className="tv-sidebar-item-label">
                      <Layers size={14} /> Emby / Jellyfin
                    </span>
                    <span className="tv-sidebar-count" aria-hidden="true">
                      {sidebarCounts.emby}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    data-tv-focus
                    onClick={() => openSourcesHub({ tab: "all", category: "server" })}
                  >
                    <span className="tv-sidebar-item-label">
                      <HardDrive size={14} /> NAS / 媒体库
                    </span>
                    <span className="tv-sidebar-action-tag" aria-hidden="true">
                      接入
                    </span>
                  </button>
                )}
                {hasRemoteWebdav ? (
                  <button
                    type="button"
                    data-tv-focus
                    aria-pressed={filter === "webdav"}
                    onClick={() => selectFilter(filter === "webdav" ? "all" : "webdav")}
                  >
                    <span className="tv-sidebar-item-label">
                      <FolderOpen size={14} /> WebDAV / 网盘
                    </span>
                    <span className="tv-sidebar-count" aria-hidden="true">
                      {sidebarCounts.webdav}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    data-tv-focus
                    onClick={() => openSourcesHub({ tab: "plugins", category: "cloud" })}
                  >
                    <span className="tv-sidebar-item-label">
                      <FolderOpen size={14} /> 云盘 / WebDAV
                    </span>
                    <span className="tv-sidebar-action-tag" aria-hidden="true">
                      接入
                    </span>
                  </button>
                )}
                {globalChannels.length > 0 && (
                  <button
                    type="button"
                    data-tv-focus
                    aria-pressed={filter === "all" && !query.trim() && channelRegion === "global"}
                    onClick={() => {
                      if (query.trim()) onQueryChange("");
                      selectFilter("all");
                      setChannelRegion("global");
                      setPendingScrollToChannels(true);
                    }}
                  >
                    <span className="tv-sidebar-item-label">
                      <Globe size={14} /> 海外流媒体
                    </span>
                    <span className="tv-sidebar-count" aria-hidden="true">
                      {globalChannels.length}
                    </span>
                  </button>
                )}
                {hasPluginShowcase && (
                  <button
                    type="button"
                    data-tv-focus
                    aria-pressed={filter === "plugin"}
                    onClick={() => selectFilter(filter === "plugin" ? "all" : "plugin")}
                  >
                    <span className="tv-sidebar-item-label">
                      <Sparkles size={14} /> 开源影院
                    </span>
                    <span className="tv-sidebar-count" aria-hidden="true">
                      {sidebarCounts.plugin}
                    </span>
                  </button>
                )}
                {hasIptv && (
                  <button
                    type="button"
                    data-tv-focus
                    aria-pressed={filter === "iptv"}
                    onClick={() => selectFilter(filter === "iptv" ? "all" : "iptv")}
                  >
                    <span className="tv-sidebar-item-label">
                      <Radio size={14} /> 直播 / IPTV
                    </span>
                    <span className="tv-sidebar-count" aria-hidden="true">
                      {sidebarCounts.iptv}
                    </span>
                  </button>
                )}
                {hasStremio && (
                  <button
                    type="button"
                    data-tv-focus
                    aria-pressed={filter === "stremio"}
                    onClick={() => selectFilter(filter === "stremio" ? "all" : "stremio")}
                  >
                    <span className="tv-sidebar-item-label">
                      <Globe size={14} /> Stremio 插件
                    </span>
                    <span className="tv-sidebar-count" aria-hidden="true">
                      {sidebarCounts.stremio}
                    </span>
                  </button>
                )}
              </div>
            )}

            {section === "library" &&
              filter === "all" &&
              !query.trim() &&
              genreOptions.length > 1 && (
                <div
                  className="tv-sidebar-genres"
                  role="group"
                  aria-label="类型筛选"
                >
                  <span className="tv-sidebar-group-title">题材</span>
                  <div className="tv-genre-rail">
                    <button
                      type="button"
                      data-tv-focus
                      className="tv-tag-chip"
                      aria-pressed={!selectedGenre}
                      onClick={() => setSelectedGenre(null)}
                    >
                      全部类型
                    </button>
                    {genreOptions.map((g) => (
                      <button
                        key={g}
                        type="button"
                        data-tv-focus
                        className="tv-tag-chip"
                        aria-pressed={selectedGenre === g}
                        onClick={() => setSelectedGenre((prev) => (prev === g ? null : g))}
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                </div>
              )}

            <div className="tv-sidebar-footer">
              <span className="tv-sidebar-group-title">片库管理</span>
              <button
                type="button"
                data-tv-focus
                className="tv-sidebar-cta tv-sidebar-cta-primary"
                onClick={() => openSourcesHub()}
              >
                <Sparkles size={14} /> 添加插件来源
              </button>
              <button
                type="button"
                data-tv-focus
                className="tv-sidebar-cta"
                disabled={scrapingAll}
                onClick={handleQuickScrape}
              >
                <Wand2 size={14} /> {scrapingAll ? "刮削中..." : "自动刮削海报"}
              </button>
              <div className="tv-sidebar-utils">
                <button type="button" data-tv-focus onClick={onOpenSettings}>
                  <Settings size={13} /> 管理来源
                </button>
                {onRefresh && (
                  <button type="button" data-tv-focus onClick={onRefresh}>
                    <RefreshCw size={13} /> 刷新
                  </button>
                )}
                {onOpenFile && (
                  <button type="button" data-tv-focus onClick={onOpenFile}>
                    <FolderOpen size={13} /> 打开文件
                  </button>
                )}
              </div>
            </div>
          </aside>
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
          {spotlightItem && spotlightEntry && (
            <div
              className="tv-cinema-hero"
              aria-label="影院推荐焦聚"
              onMouseEnter={() => setHeroPaused(true)}
              onMouseLeave={() => setHeroPaused(false)}
              onFocusCapture={() => setHeroPaused(true)}
              onBlurCapture={() => setHeroPaused(false)}
            >
              {(resolveCinemaUrl(spotlightItem.backdrop_url ?? spotlightItem.poster_url) ??
                resolveStillFallback(spotlightItem, frames)) && (
                <img
                  key={spotlightItem.id}
                  src={
                    (resolveCinemaUrl(spotlightItem.backdrop_url ?? spotlightItem.poster_url) ??
                      resolveStillFallback(spotlightItem, frames))!
                  }
                  alt=""
                  className="tv-cinema-hero-backdrop"
                />
              )}
              <div className="tv-cinema-hero-scrim" />
              <div className="tv-cinema-hero-content">
                <span className="tv-cinema-hero-eyebrow">
                  {spotlightItem.resume_seconds > 0 ? "继续上次观看" : "ECHO CINEMA SPOTLIGHT"}
                </span>
                <h2>{spotlightItem.title}</h2>
                <div className="tv-cinema-hero-meta">
                  {spotlightItem.rating && (
                    <span className="tv-cinema-rating">
                      <Star size={14} fill="currentColor" /> {spotlightItem.rating.toFixed(1)}
                    </span>
                  )}
                  {spotlightItem.year && <span>{spotlightItem.year}</span>}
                  {spotlightItem.runtime_minutes && (
                    <span>{spotlightItem.runtime_minutes} 分钟</span>
                  )}
                  <span>{SourceBadgeLabel(spotlightItem.source_kind)}</span>
                  {spotlightEntry.versions.length > 1 && (
                    <span>共 {spotlightEntry.versions.length} 个片源</span>
                  )}
                  {spotlightItem.genres.length > 0 && (
                    <span>{spotlightItem.genres.slice(0, 3).join(" · ")}</span>
                  )}
                </div>
                {spotlightItem.badges.length > 0 && (
                  <div className="tv-cinema-badges">
                    {spotlightItem.badges.map((b) => (
                      <span
                        key={b}
                        className={`tv-cinema-badge ${b === "Dolby Vision" || b === "Atmos" ? "tv-cinema-badge-dolby" : ""}`}
                      >
                        {b}
                      </span>
                    ))}
                  </div>
                )}
                {spotlightItem.overview && (
                  <p className="tv-cinema-overview">{spotlightItem.overview}</p>
                )}
                <div className="tv-cinema-actions">
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-btn-primary"
                    onClick={() => {
                      if (spotlightItem.source_kind === "stremio" && !spotlightItem.stream_url) {
                        setDetailEntry(spotlightEntry);
                        return;
                      }
                      onPlay(spotlightItem, spotlightItem.active_episode);
                    }}
                  >
                    <Play size={16} fill="currentColor" />
                    {spotlightItem.resume_seconds > 0
                      ? `继续播放 ${spotlightItem.active_episode?.code ?? formatCinemaTime(spotlightItem.resume_seconds)}`
                      : "立即播放"}
                  </button>
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-btn-glass"
                    onClick={() => setDetailEntry(spotlightEntry)}
                  >
                    <Info size={16} /> 详情与选集
                  </button>
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-btn-glass"
                    aria-pressed={Boolean(spotlightItem.is_favorite)}
                    onClick={() =>
                      void handleToggleItemState(spotlightItem, {
                        favorite: !spotlightItem.is_favorite,
                      })
                    }
                  >
                    <Heart
                      size={16}
                      fill={spotlightItem.is_favorite ? "currentColor" : "none"}
                    />
                    {spotlightItem.is_favorite ? "已收藏" : "收藏"}
                  </button>
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-btn-glass"
                    onClick={() =>
                      onAskEcho(
                        `请在不剧透的前提下，介绍一下《${spotlightItem.title}》的看点、导演与观影建议。`,
                      )
                    }
                  >
                    <Bot size={16} /> 问问 Echo
                  </button>
                </div>
              </div>

              {spotlightEntries.length > 1 && (
                <div className="tv-hero-carousel-controls" aria-label="推荐轮播切换">
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-hero-arrow"
                    aria-label="上一部推荐"
                    onClick={() =>
                      setHeroIndex(
                        (prev) =>
                          (prev - 1 + spotlightEntries.length) % spotlightEntries.length,
                      )
                    }
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <div className="tv-hero-dots" role="tablist" aria-label="推荐影片页签">
                    {spotlightEntries.map((entry, idx) => (
                      <button
                        key={entry.primary.id}
                        type="button"
                        data-tv-focus
                        role="tab"
                        aria-selected={idx === activeHeroIdx}
                        aria-label={`切换到第 ${idx + 1} 部推荐`}
                        className="tv-hero-dot"
                        onClick={() => setHeroIndex(idx)}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-hero-arrow"
                    aria-label="下一部推荐"
                    onClick={() =>
                      setHeroIndex((prev) => (prev + 1) % spotlightEntries.length)
                    }
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              )}
            </div>
          )}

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

          {query.trim().length > 0 && channels.length > 0 && (
            <section className="tv-cross-search-bar" aria-label="全网正版平台直达搜片">
              <div className="tv-cinema-section-head" style={{ marginTop: 0 }}>
                <h2 style={{ fontSize: "1.05em" }}>
                  全网正版平台直达搜片（{query.trim()}）
                </h2>
                <span className="tv-cinema-section-sub">点击在官方剧场打开搜索</span>
              </div>
              <div className="tv-chip-row tv-cross-search-row">
                {channels.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    data-tv-focus
                    onClick={() =>
                      setTheaterState({
                        channel: ch,
                        url: buildChannelSearchUrl(ch, query.trim()),
                        title: query.trim(),
                      })
                    }
                  >
                    <Search size={14} /> 在{ch.name}搜「{query.trim()}」
                  </button>
                ))}
              </div>
            </section>
          )}

          {!query.trim() && filter === "all" && channels.length > 0 && (
            <section
              ref={channelSectionRef}
              style={{ marginBottom: "1.6em" }}
              aria-label="正版流媒体频道"
            >
              <div className="tv-cinema-section-head">
                <div className="tv-cinema-section-title-group">
                  <h2>正版流媒体频道</h2>
                  <span className="tv-cinema-section-sub">
                    {channelRegion === "global"
                      ? "Netflix / YouTube / Disney+ / Apple TV+ · 持久登录大屏直达"
                      : "爱优腾芒B站 · 免输配置 / 持久扫码登录大屏直达"}
                  </span>
                </div>
                {cnChannels.length > 0 && globalChannels.length > 0 && (
                  <div className="tv-sort-pills" role="group" aria-label="流媒体地区切换">
                    {(
                      [
                        { id: "cn", label: "国内平台" },
                        { id: "global", label: "海外平台" },
                        { id: "all", label: "全部" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        data-tv-focus
                        aria-pressed={channelRegion === opt.id}
                        onClick={() => setChannelRegion(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="tv-channel-rail">
                {visibleChannels.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    data-tv-focus
                    className="tv-channel-card"
                    onClick={() => setTheaterState({ channel: ch, url: ch.home_url })}
                  >
                    <div className="tv-channel-art-frame">
                      <img
                        src={resolveCinemaUrl(ch.art_url) ?? ""}
                        alt={ch.name}
                        className="tv-channel-art"
                        loading="lazy"
                      />
                      <span className="tv-poster-pill tv-channel-corner-badge">{ch.badge}</span>
                    </div>
                    <div className="tv-channel-card-foot">
                      <strong>{ch.name}</strong>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {!query.trim() && filter === "all" && watchlist.length > 0 && (
            <section style={{ marginBottom: "1.6em" }} aria-label="正版平台追剧单">
              <div className="tv-cinema-section-head">
                <h2>正版平台追剧单</h2>
                <span className="tv-cinema-section-sub">共 {watchlist.length} 部收藏</span>
              </div>
              <div className="tv-watchlist-rail">
                {watchlist.map((wl) => {
                  const matchedChannel =
                    channels.find((c) => c.id === wl.channel_id) ?? channels[0];
                  return (
                    <div key={wl.id} className="tv-watchlist-card">
                      <button
                        type="button"
                        data-tv-focus
                        className="tv-watchlist-open"
                        onClick={() => {
                          if (matchedChannel) {
                            setTheaterState({
                              channel: matchedChannel,
                              url: wl.url,
                              title: wl.title,
                            });
                          } else {
                            openExternalStreamUrl(wl.url);
                          }
                        }}
                      >
                        <strong>
                          <Bookmark size={13} style={{ marginRight: "0.35em" }} />
                          {wl.title}
                        </strong>
                        <span className="tv-setting-hint">
                          {wl.channel_name}
                          {wl.note ? ` · ${wl.note}` : ""}
                        </span>
                      </button>
                      <button
                        type="button"
                        data-tv-focus
                        aria-label={`移除追剧 ${wl.title}`}
                        onClick={() => {
                          void deleteCinemaWatchlistItem(wl.id).then(() => {
                            onCatalogRefresh?.();
                          });
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {visibleItems.length === 0 ? (
            <div className="tv-empty">
              <Film />
              <h2>{query.trim() || filter !== "all" ? "没有找到匹配的视频" : "从第一部影片开始"}</h2>
              <p>
                {query.trim() || filter !== "all"
                  ? "换个名称试试。"
                  : "添加已有的视频目录、配置 Emby/WebDAV，或直接打开一个视频文件。"}
              </p>
              {query.trim() || filter !== "all" || selectedGenre ? (
                <button
                  data-tv-focus
                  onClick={() => {
                    onQueryChange("");
                    onFilterChange("all");
                    setSelectedGenre(null);
                  }}
                >
                  清除搜索
                </button>
              ) : (
                <div className="tv-cinema-actions" style={{ justifyContent: "center" }}>
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-btn-primary"
                    onClick={() => openSourcesHub()}
                  >
                    <Sparkles size={16} /> 添加插件来源
                  </button>
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-btn-glass"
                    disabled={enablingDemo}
                    onClick={handleEnableOpenCinema}
                  >
                    <Play size={16} /> {enablingDemo ? "开启中..." : "一键体验开源 4K 影院"}
                  </button>
                  {onOpenFile && (
                    <button
                      type="button"
                      data-tv-focus
                      className="tv-btn-glass"
                      onClick={onOpenFile}
                    >
                      打开视频文件
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <>
              {wallEntries.length > 0 && (
                <section style={{ marginBottom: liveEntries.length > 0 ? "1.6em" : 0 }}>
                  <div className="tv-cinema-section-head">
                    <div className="tv-cinema-section-title-group">
                      <h2>{wallHeading}</h2>
                      <span className="tv-cinema-section-sub">
                        共 {wallEntries.length} 部作品
                        {wallEntries.length < visibleItems.length && !separateLiveRail
                          ? `（已智能聚合跨源重复）`
                          : ""}
                      </span>
                    </div>
                    {section === "library" && wallEntries.length > 1 && (
                      <div className="tv-sort-pills" role="group" aria-label="排序方式">
                        <ArrowUpDown size={13} className="tv-muted" aria-hidden="true" />
                        {(
                          [
                            { id: "default", label: "推荐" },
                            { id: "rating", label: "高分" },
                            { id: "year", label: "最新" },
                            { id: "title", label: "片名" },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            data-tv-focus
                            aria-pressed={sortBy === opt.id}
                            onClick={() => setSortBy(opt.id)}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="tv-poster-grid">
                    {wallEntries.map((entry) => {
                      const item = entry.primary;
                      const posterUrl =
                        resolveCinemaUrl(item.poster_url) ?? resolveStillFallback(item, frames);
                      const backdropUrl =
                        resolveCinemaUrl(item.backdrop_url ?? item.poster_url) ??
                        resolveStillFallback(item, frames);
                      const hasResume = item.resume_seconds > 0 && item.duration_seconds > 0;
                      const pct = hasResume
                        ? Math.min(100, Math.round((item.resume_seconds / item.duration_seconds) * 100))
                        : 0;
                      const subText =
                        !showContinueRail && hasResume
                          ? `继续播放 · ${formatCinemaTime(item.resume_seconds)} / ${formatCinemaTime(item.duration_seconds)}`
                          : [
                              item.year,
                              item.media_type === "series" ? `共 ${item.episode_count} 集` : null,
                              entry.versions.length > 1
                                ? `${entry.versions.length} 个来源`
                                : hasResume
                                  ? `${pct}%`
                                  : SourceBadgeLabel(item.source_kind),
                            ]
                              .filter(Boolean)
                              .join(" · ");
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-tv-focus
                          className="tv-poster-card"
                          onClick={() => handleCardSelect(entry)}
                          onMouseEnter={() => {
                            if (backdropUrl) setHoveredBackdrop(backdropUrl);
                          }}
                          onFocus={() => {
                            if (backdropUrl) setHoveredBackdrop(backdropUrl);
                          }}
                          onMouseLeave={() => setHoveredBackdrop(null)}
                        >
                          <div className="tv-poster-frame">
                            <PosterArtwork item={item} posterUrl={posterUrl} />
                            <div className="tv-poster-top-tags">
                              <span style={{ display: "inline-flex", gap: "0.3em" }}>
                                {item.rating && (
                                  <span className="tv-poster-pill">★ {item.rating.toFixed(1)}</span>
                                )}
                                {item.completed && (
                                  <span className="tv-poster-pill tv-pill-watched" aria-label="已看">
                                    <Check size={10} />
                                  </span>
                                )}
                              </span>
                              <span style={{ display: "inline-flex", gap: "0.3em" }}>
                                {item.is_favorite && (
                                  <span className="tv-poster-pill tv-pill-fav" aria-label="已收藏">
                                    <Heart size={10} fill="currentColor" />
                                  </span>
                                )}
                                {entry.versions.length > 1 ? (
                                  <span className="tv-poster-pill">多源 {entry.versions.length}</span>
                                ) : (
                                  item.badges[0] && (
                                    <span className="tv-poster-pill">{item.badges[0]}</span>
                                  )
                                )}
                              </span>
                            </div>
                            {hasResume && (
                              <span className="tv-media-progress" aria-hidden="true">
                                <i style={{ width: `${pct}%` }} />
                              </span>
                            )}
                          </div>
                          <div className="tv-poster-caption">
                            <span className="tv-poster-title">{item.title}</span>
                            <span className="tv-poster-sub">{subText}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {liveEntries.length > 0 && (
                <section style={{ marginBottom: "1.4em" }} aria-label="电视直播与 IPTV 频道">
                  <div className="tv-cinema-section-head">
                    <div className="tv-cinema-section-title-group">
                      <h2>电视直播 · IPTV</h2>
                      <span className="tv-cinema-section-sub">
                        16:9 横版实时流（共 {liveEntries.length} 个频道）
                      </span>
                    </div>
                  </div>
                  <div className="tv-live-rail">
                    {liveEntries.map((entry) => {
                      const chItem = entry.primary;
                      const artUrl =
                        resolveCinemaUrl(chItem.backdrop_url ?? chItem.poster_url) ??
                        resolveStillFallback(chItem, frames);
                      return (
                        <button
                          key={`live-${chItem.id}`}
                          type="button"
                          data-tv-focus
                          className="tv-live-card"
                          onClick={() => handleCardSelect(entry)}
                        >
                          <div className="tv-live-frame">
                            {artUrl ? (
                              <img src={artUrl} alt={chItem.title} loading="lazy" />
                            ) : (
                              <Radio size={28} />
                            )}
                            <span className="tv-cinema-badge tv-live-pill">LIVE</span>
                          </div>
                          <div className="tv-live-card-foot">
                            <strong>{chItem.title}</strong>
                            <span className="tv-poster-sub">{chItem.source_name}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
            </>
          )}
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
    </section>
  );
}
