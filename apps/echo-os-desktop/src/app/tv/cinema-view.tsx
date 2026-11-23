import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Bot,
  Film,
  FolderOpen,
  Info,
  Layers,
  Library,
  Play,
  RefreshCw,
  Settings,
  Sparkles,
  Star,
  Tv,
  X,
} from "lucide-react";
import {
  fetchRemoteSeriesEpisodes,
  formatCinemaTime,
  resolveCinemaUrl,
  toggleCinemaPlugin,
  triggerCinemaScrape,
  type CinemaCatalog,
  type CinemaEpisode,
  type CinemaItem,
} from "@/core/tv/cinema";
import { TVCinemaSourcesDialog } from "./cinema-sources-hub";
import { TVTextField } from "@/app/tv/text-field";
import { useTVDialogFocus } from "./use-tv-focus";
import "./cinema.css";

export type CinemaFilter =
  | "all"
  | "continue"
  | "movie"
  | "series"
  | "emby"
  | "webdav"
  | "plugin";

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
};

function SourceBadgeLabel(kind: CinemaItem["source_kind"]): string {
  if (kind === "emby") return "Emby";
  if (kind === "jellyfin") return "Jellyfin";
  if (kind === "webdav") return "WebDAV";
  if (kind === "plugin") return "开源影院";
  return "本地 NAS";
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

  useEffect(() => {
    setBroken(false);
  }, [posterUrl]);

  if (posterUrl && !broken) {
    return (
      <img
        src={posterUrl}
        alt={item.title}
        loading="lazy"
        onError={() => setBroken(true)}
      />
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
      <span>{item.title}</span>
      <span className="tv-media-sub">
        继续播放 · {formatCinemaTime(item.resume_seconds)} /{" "}
        {formatCinemaTime(item.duration_seconds)}
      </span>
    </button>
  );
}

export function TVCinemaDetailDialog({
  item,
  tmdbConfigured,
  onClose,
  onPlay,
  onAskEcho,
  onCatalogRefresh,
}: {
  item: CinemaItem;
  tmdbConfigured: boolean;
  onClose: () => void;
  onPlay: (item: CinemaItem, episode?: CinemaEpisode | null) => void;
  onAskEcho: (prompt: string) => void;
  onCatalogRefresh?: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useTVDialogFocus(dialogRef);

  const [episodes, setEpisodes] = useState<CinemaEpisode[]>(item.episodes);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);
  const [scraping, setScraping] = useState(false);

  useEffect(() => {
    setEpisodes(item.episodes);
    if (
      item.media_type === "series" &&
      item.episodes.length === 0 &&
      (item.source_kind === "emby" || item.source_kind === "jellyfin") &&
      item.remote_item_id
    ) {
      setLoadingEpisodes(true);
      fetchRemoteSeriesEpisodes(item.source_id, item.remote_item_id)
        .then((list) => {
          if (list.length > 0) setEpisodes(list);
        })
        .catch(() => {})
        .finally(() => setLoadingEpisodes(false));
    }
  }, [item]);

  const seasons = useMemo(() => {
    const nums = Array.from(new Set(episodes.map((e) => e.season))).sort((a, b) => a - b);
    return nums.length > 0 ? nums : [1];
  }, [episodes]);

  const defaultSeason = item.active_episode?.season ?? seasons[0] ?? 1;
  const [selectedSeason, setSelectedSeason] = useState(defaultSeason);

  useEffect(() => {
    setSelectedSeason(item.active_episode?.season ?? seasons[0] ?? 1);
  }, [item.id, item.active_episode?.season, seasons]);

  const seasonEpisodes = useMemo(
    () => episodes.filter((e) => e.season === selectedSeason),
    [episodes, selectedSeason],
  );

  const primaryEpisode =
    item.media_type === "series"
      ? (item.active_episode ?? seasonEpisodes[0] ?? episodes[0] ?? null)
      : null;

  const enrichedItem: CinemaItem = useMemo(
    () => (episodes !== item.episodes ? { ...item, episodes } : item),
    [item, episodes],
  );

  const posterUrl = resolveCinemaUrl(item.poster_url);
  const resumeLabel =
    primaryEpisode && primaryEpisode.resume_seconds > 5
      ? `继续播放 ${primaryEpisode.code}`
      : item.resume_seconds > 5
        ? `继续播放 (${formatCinemaTime(item.resume_seconds)})`
        : primaryEpisode
          ? `播放 ${primaryEpisode.code}`
          : "立即播放";

  const handleScrapeThis = async () => {
    setScraping(true);
    try {
      await triggerCinemaScrape({ item_id: item.id, force: true });
      onCatalogRefresh?.();
    } finally {
      setScraping(false);
    }
  };

  return (
    <div
      className="tv-cinema-detail-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={item.title}
    >
      <div
        ref={dialogRef}
        data-tv-dialog
        className="tv-cinema-detail-dialog"
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: "1.1em",
          }}
        >
          <span className="tv-cinema-badge">
            {SourceBadgeLabel(item.source_kind)} · {item.source_name}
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

        <div className="tv-cinema-detail-top">
          <div className="tv-cinema-detail-poster">
            <PosterArtwork item={item} posterUrl={posterUrl} />
          </div>

          <div className="tv-cinema-detail-info">
            <h2>{item.title}</h2>
            {item.original_title && item.original_title !== item.title && (
              <p className="tv-cinema-detail-orig">{item.original_title}</p>
            )}

            <div className="tv-cinema-detail-meta">
              {item.rating && (
                <span className="tv-cinema-rating">
                  <Star size={14} fill="currentColor" /> {item.rating.toFixed(1)}
                </span>
              )}
              {item.year && <span>{item.year}</span>}
              {item.runtime_minutes && <span>{item.runtime_minutes} 分钟</span>}
              {item.media_type === "series" && (
                <span>共 {episodes.length || item.episode_count} 集</span>
              )}
              {item.genres.length > 0 && <span>{item.genres.slice(0, 4).join(" / ")}</span>}
            </div>

            {item.badges.length > 0 && (
              <div className="tv-cinema-badges" style={{ marginTop: "0.75em" }}>
                {item.badges.map((b) => (
                  <span
                    key={b}
                    className={`tv-cinema-badge ${b === "Dolby Vision" || b === "Atmos" ? "tv-cinema-badge-dolby" : ""}`}
                  >
                    {b}
                  </span>
                ))}
              </div>
            )}

            {item.overview && (
              <p className="tv-cinema-overview" style={{ marginTop: "0.9em", WebkitLineClamp: 5 }}>
                {item.overview}
              </p>
            )}

            {(item.directors.length > 0 || item.cast.length > 0) && (
              <div className="tv-cinema-cast">
                {item.directors.length > 0 && (
                  <div>导演：{item.directors.join("、")}</div>
                )}
                {item.cast.length > 0 && (
                  <div>
                    主演：{item.cast.slice(0, 6).map((c) => c.name).join("、")}
                  </div>
                )}
              </div>
            )}

            <div className="tv-cinema-actions" style={{ marginTop: "1.25em" }}>
              <button
                type="button"
                data-tv-focus
                data-tv-initial
                className="tv-btn-primary"
                onClick={() => onPlay(enrichedItem, primaryEpisode)}
              >
                <Play size={16} fill="currentColor" />
                {resumeLabel}
              </button>
              <button
                type="button"
                data-tv-focus
                className="tv-btn-glass"
                onClick={() =>
                  onAskEcho(
                    `我正在查看《${item.title}》${item.year ? `（${item.year}）` : ""}，请在不剧透的前提下介绍影片亮点、评价与观影建议。`,
                  )
                }
              >
                <Bot size={16} />
                问问 Echo（不剧透）
              </button>
              {tmdbConfigured && (
                <button
                  type="button"
                  data-tv-focus
                  className="tv-btn-glass"
                  disabled={scraping}
                  onClick={handleScrapeThis}
                >
                  <Sparkles size={16} />
                  {scraping ? "刮削中..." : "刷新海报与简介"}
                </button>
              )}
            </div>
          </div>
        </div>

        {item.media_type === "series" && (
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
                    onClick={() => onPlay(enrichedItem, ep)}
                  >
                    <span className="tv-cinema-episode-code">
                      {ep.code}
                      {ep.badges.length > 0 ? ` · ${ep.badges.slice(0, 2).join(" ")}` : ""}
                    </span>
                    <span className="tv-cinema-episode-title">{ep.title}</span>
                    {ep.resume_seconds > 0 && ep.duration_seconds > 0 && (
                      <div className="tv-media-progress" style={{ marginTop: "0.35em" }}>
                        <span style={{ width: `${epPct}%` }} />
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
}: TVCinemaViewProps) {
  const [detailItem, setDetailItem] = useState<CinemaItem | null>(null);
  const [sourcesHubOpen, setSourcesHubOpen] = useState(false);
  const [enablingDemo, setEnablingDemo] = useState(false);

  const visibleItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalog.items.filter((item) => {
      if (filter === "continue" && !(item.resume_seconds > 0 && !item.completed)) return false;
      if (filter === "movie" && item.media_type !== "movie") return false;
      if (filter === "series" && item.media_type !== "series") return false;
      if (filter === "emby" && item.source_kind !== "emby" && item.source_kind !== "jellyfin") {
        return false;
      }
      if (filter === "webdav" && item.source_kind !== "webdav") return false;
      if (filter === "plugin" && item.source_kind !== "plugin") return false;
      if (!q) return true;
      const haystack = [
        item.title,
        item.original_title,
        item.path,
        item.overview,
        ...item.genres,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [catalog.items, filter, query]);

  const spotlightItem = useMemo(() => {
    if (query.trim() || filter !== "all") return null;
    if (catalog.items.length === 0) return null;
    return (
      catalog.continue_watching.find((it) => it.structured) ??
      catalog.items.find((it) => it.structured && (it.backdrop_url || it.poster_url || it.overview)) ??
      catalog.items.find((it) => it.structured) ??
      null
    );
  }, [catalog.items, catalog.continue_watching, filter, query]);

  const showContinueRail =
    !query.trim() &&
    filter === "all" &&
    catalog.continue_watching.length > 0 &&
    (catalog.items.length >= 4 || catalog.continue_watching.some((it) => it.structured));

  const hasRemoteEmby = catalog.items.some(
    (it) => it.source_kind === "emby" || it.source_kind === "jellyfin",
  );
  const hasRemoteWebdav = catalog.items.some((it) => it.source_kind === "webdav");
  const hasPluginShowcase = catalog.items.some((it) => it.source_kind === "plugin");
  const hasSeries = catalog.items.some((it) => it.media_type === "series");

  const handleEnableOpenCinema = () => {
    setEnablingDemo(true);
    void toggleCinemaPlugin("open_cinema", { enabled: true })
      .then(() => {
        onCatalogRefresh?.();
      })
      .finally(() => setEnablingDemo(false));
  };

  const handleCardSelect = (item: CinemaItem) => {
    if (!item.structured && item.media_type === "movie") {
      onPlay(item);
      return;
    }
    setDetailItem(item);
  };

  return (
    <section className="tv-section tv-library">
      <p className="tv-eyebrow">属于你的内容</p>
      <div className="tv-heading-row">
        <h1>{section === "search" ? "找到想看的" : "我的影视库"}</h1>
        <div className="tv-actions">
          {onRefresh && (
            <button data-tv-focus onClick={onRefresh}>
              <RefreshCw />
              刷新
            </button>
          )}
          <button data-tv-focus onClick={() => setSourcesHubOpen(true)}>
            <Sparkles />
            添加插件来源
          </button>
          <button data-tv-focus onClick={onOpenSettings}>
            <Settings />
            管理来源
          </button>
          {onOpenFile && (
            <button data-tv-focus onClick={onOpenFile}>
              <FolderOpen />
              打开文件
            </button>
          )}
        </div>
      </div>

      <TVTextField
        label="搜索影视库"
        value={query}
        onChange={onQueryChange}
        placeholder="搜索视频名称、剧集或类型"
      />

      {section === "library" && catalog.items.length > 0 && (
        <div className="tv-library-filters" role="group" aria-label="影视库筛选">
          <button
            type="button"
            data-tv-focus
            aria-pressed={filter === "all"}
            onClick={() => onFilterChange("all")}
          >
            全部影片
          </button>
          {catalog.continue_watching.length > 0 && (
            <button
              type="button"
              data-tv-focus
              aria-pressed={filter === "continue"}
              onClick={() => onFilterChange(filter === "continue" ? "all" : "continue")}
            >
              继续观看
            </button>
          )}
          <button
            type="button"
            data-tv-focus
            aria-pressed={filter === "movie"}
            onClick={() => onFilterChange(filter === "movie" ? "all" : "movie")}
          >
            <Film size={14} /> 电影
          </button>
          {(hasSeries || filter === "series") && (
            <button
              type="button"
              data-tv-focus
              aria-pressed={filter === "series"}
              onClick={() => onFilterChange(filter === "series" ? "all" : "series")}
            >
              <Tv size={14} /> 剧集
            </button>
          )}
          {hasRemoteEmby && (
            <button
              type="button"
              data-tv-focus
              aria-pressed={filter === "emby"}
              onClick={() => onFilterChange(filter === "emby" ? "all" : "emby")}
            >
              <Layers size={14} /> Emby / Jellyfin
            </button>
          )}
          {hasRemoteWebdav && (
            <button
              type="button"
              data-tv-focus
              aria-pressed={filter === "webdav"}
              onClick={() => onFilterChange(filter === "webdav" ? "all" : "webdav")}
            >
              WebDAV / 网盘
            </button>
          )}
          {hasPluginShowcase && (
            <button
              type="button"
              data-tv-focus
              aria-pressed={filter === "plugin"}
              onClick={() => onFilterChange(filter === "plugin" ? "all" : "plugin")}
            >
              <Sparkles size={14} /> 开源影院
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
          {spotlightItem && (
            <div className="tv-cinema-hero" aria-label="影院推荐焦聚">
              {(resolveCinemaUrl(spotlightItem.backdrop_url ?? spotlightItem.poster_url) ??
                resolveStillFallback(spotlightItem, frames)) && (
                <img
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
                    onClick={() => onPlay(spotlightItem, spotlightItem.active_episode)}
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
                    onClick={() => setDetailItem(spotlightItem)}
                  >
                    <Info size={16} /> 详情与选集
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
            </div>
          )}

          {showContinueRail && (
            <section style={{ marginBottom: "1.6em" }} aria-label="继续观看列表">
              <div className="tv-cinema-section-head">
                <h2>继续观看</h2>
                <span className="tv-cinema-section-sub">断点接力 · 支持多设备进度同步</span>
              </div>
              <div className="tv-rail">
                {catalog.continue_watching.map((item) => (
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

          {visibleItems.length === 0 ? (
            <div className="tv-empty">
              <Film />
              <h2>{query.trim() || filter !== "all" ? "没有找到匹配的视频" : "从第一部影片开始"}</h2>
              <p>
                {query.trim() || filter !== "all"
                  ? "换个名称试试。"
                  : "添加已有的视频目录、配置 Emby/WebDAV，或直接打开一个视频文件。"}
              </p>
              {query.trim() || filter !== "all" ? (
                <button
                  data-tv-focus
                  onClick={() => {
                    onQueryChange("");
                    onFilterChange("all");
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
                    onClick={() => setSourcesHubOpen(true)}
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
            <div>
              <div className="tv-cinema-section-head">
                <h2>全部影片海报墙</h2>
                <span className="tv-cinema-section-sub">
                  共 {visibleItems.length} 部作品
                </span>
              </div>
              <div className="tv-poster-grid">
                {visibleItems.map((item) => {
                  const posterUrl =
                    resolveCinemaUrl(item.poster_url) ?? resolveStillFallback(item, frames);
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
                          hasResume ? `${pct}%` : SourceBadgeLabel(item.source_kind),
                        ]
                          .filter(Boolean)
                          .join(" · ");
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-tv-focus
                      className="tv-poster-card"
                      onClick={() => handleCardSelect(item)}
                    >
                      <div className="tv-poster-frame">
                        <PosterArtwork item={item} posterUrl={posterUrl} />
                        <div className="tv-poster-top-tags">
                          {item.rating ? (
                            <span className="tv-poster-pill">★ {item.rating.toFixed(1)}</span>
                          ) : (
                            <span />
                          )}
                          {item.badges[0] && (
                            <span className="tv-poster-pill">{item.badges[0]}</span>
                          )}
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
            </div>
          )}
        </>
      )}

      {detailItem && (
        <TVCinemaDetailDialog
          item={detailItem}
          tmdbConfigured={catalog.stats.tmdb_configured}
          onClose={() => setDetailItem(null)}
          onPlay={(targetItem, episode) => {
            setDetailItem(null);
            onPlay(targetItem, episode);
          }}
          onAskEcho={(prompt) => {
            setDetailItem(null);
            onAskEcho(prompt);
          }}
          onCatalogRefresh={onCatalogRefresh}
        />
      )}

      {sourcesHubOpen && (
        <TVCinemaSourcesDialog
          onClose={() => setSourcesHubOpen(false)}
          onChanged={onCatalogRefresh}
        />
      )}
    </section>
  );
}
