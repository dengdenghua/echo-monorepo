import type { RefObject } from "react";
import {
  ArrowUpDown,
  Bookmark,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  Film,
  Heart,
  Info,
  Play,
  Radio,
  Search,
  Sparkles,
  Star,
  Trash2,
} from "lucide-react";
import {
  buildChannelSearchUrl,
  deleteCinemaWatchlistItem,
  formatCinemaTime,
  resolveCinemaUrl,
  type AggregatedCinemaEntry,
  type CinemaEpisode,
  type CinemaItem,
  type CinemaStreamingChannel,
  type CinemaWatchlistItem,
} from "@/core/tv/cinema";
import {
  PosterArtwork,
  SourceBadgeLabel,
  openExternalStreamUrl,
  resolveStillFallback,
  type CinemaFilter,
  type CinemaSort,
} from "./cinema-view-shared";

export function TVCinemaSpotlightHero({
  spotlightEntries,
  activeHeroIdx,
  frames,
  onSetHeroPaused,
  onSetHeroIndex,
  onOpenDetail,
  onPlay,
  onToggleFavorite,
  onAskEcho,
}: {
  spotlightEntries: AggregatedCinemaEntry[];
  activeHeroIdx: number;
  frames?: ReadonlyMap<string, string>;
  onSetHeroPaused: (paused: boolean) => void;
  onSetHeroIndex: (updater: number | ((prev: number) => number)) => void;
  onOpenDetail: (entry: AggregatedCinemaEntry) => void;
  onPlay: (item: CinemaItem, episode?: CinemaEpisode | null) => void;
  onToggleFavorite: (item: CinemaItem) => void;
  onAskEcho: (prompt: string) => void;
}) {
  const spotlightEntry = spotlightEntries[activeHeroIdx] ?? null;
  const spotlightItem = spotlightEntry?.primary ?? null;
  if (!spotlightItem || !spotlightEntry) return null;

  const backdropSrc =
    resolveCinemaUrl(spotlightItem.backdrop_url ?? spotlightItem.poster_url) ??
    resolveStillFallback(spotlightItem, frames);

  return (
    <div
      className="tv-cinema-hero"
      aria-label="影院推荐焦聚"
      onMouseEnter={() => onSetHeroPaused(true)}
      onMouseLeave={() => onSetHeroPaused(false)}
      onFocusCapture={() => onSetHeroPaused(true)}
      onBlurCapture={() => onSetHeroPaused(false)}
    >
      {backdropSrc && (
        <img
          key={spotlightItem.id}
          src={backdropSrc}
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
                onOpenDetail(spotlightEntry);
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
            onClick={() => onOpenDetail(spotlightEntry)}
          >
            <Info size={16} /> 详情与选集
          </button>
          <button
            type="button"
            data-tv-focus
            className="tv-btn-glass"
            aria-pressed={Boolean(spotlightItem.is_favorite)}
            onClick={() => onToggleFavorite(spotlightItem)}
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
              onSetHeroIndex(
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
                onClick={() => onSetHeroIndex(idx)}
              />
            ))}
          </div>
          <button
            type="button"
            data-tv-focus
            className="tv-hero-arrow"
            aria-label="下一部推荐"
            onClick={() =>
              onSetHeroIndex((prev) => (prev + 1) % spotlightEntries.length)
            }
          >
            <ChevronRight size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

export function TVCinemaChannelsAndWatchlist({
  query,
  filter,
  channels,
  cnChannelsCount,
  globalChannelsCount,
  visibleChannels,
  channelRegion,
  setChannelRegion,
  channelSectionRef,
  watchlist,
  onOpenTheater,
  onCatalogRefresh,
}: {
  query: string;
  filter: CinemaFilter;
  channels: CinemaStreamingChannel[];
  cnChannelsCount: number;
  globalChannelsCount: number;
  visibleChannels: CinemaStreamingChannel[];
  channelRegion: "cn" | "global" | "all";
  setChannelRegion: (region: "cn" | "global" | "all") => void;
  channelSectionRef: RefObject<HTMLElement | null>;
  watchlist: CinemaWatchlistItem[];
  onOpenTheater: (state: {
    channel: CinemaStreamingChannel;
    url?: string;
    title?: string;
  }) => void;
  onCatalogRefresh?: () => void;
}) {
  return (
    <>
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
                  onOpenTheater({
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
            {cnChannelsCount > 0 && globalChannelsCount > 0 && (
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
                onClick={() => onOpenTheater({ channel: ch, url: ch.home_url })}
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
                        onOpenTheater({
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
    </>
  );
}

export function TVCinemaPosterWall({
  section,
  query,
  filter,
  selectedGenre,
  visibleItemsCount,
  wallHeading,
  wallEntries,
  liveEntries,
  separateLiveRail,
  showContinueRail,
  sortBy,
  enablingDemo,
  frames,
  onSetSortBy,
  onClearFilters,
  onOpenSourcesHub,
  onEnableOpenCinema,
  onOpenFile,
  onSelectEntry,
  onHoverBackdrop,
}: {
  section: "library" | "search";
  query: string;
  filter: CinemaFilter;
  selectedGenre: string | null;
  visibleItemsCount: number;
  wallHeading: string;
  wallEntries: AggregatedCinemaEntry[];
  liveEntries: AggregatedCinemaEntry[];
  separateLiveRail: boolean;
  showContinueRail: boolean;
  sortBy: CinemaSort;
  enablingDemo: boolean;
  frames?: ReadonlyMap<string, string>;
  onSetSortBy: (sort: CinemaSort) => void;
  onClearFilters: () => void;
  onOpenSourcesHub: () => void;
  onEnableOpenCinema: () => void;
  onOpenFile?: () => void;
  onSelectEntry: (entry: AggregatedCinemaEntry) => void;
  onHoverBackdrop: (url: string | null) => void;
}) {
  if (visibleItemsCount === 0) {
    return (
      <div className="tv-empty">
        <Film />
        <h2>{query.trim() || filter !== "all" ? "没有找到匹配的视频" : "从第一部影片开始"}</h2>
        <p>
          {query.trim() || filter !== "all"
            ? "换个名称试试。"
            : "添加已有的视频目录、配置 Emby/WebDAV，或直接打开一个视频文件。"}
        </p>
        {query.trim() || filter !== "all" || selectedGenre ? (
          <button data-tv-focus onClick={onClearFilters}>
            清除搜索
          </button>
        ) : (
          <div className="tv-cinema-actions" style={{ justifyContent: "center" }}>
            <button
              type="button"
              data-tv-focus
              className="tv-btn-primary"
              onClick={onOpenSourcesHub}
            >
              <Sparkles size={16} /> 添加插件来源
            </button>
            <button
              type="button"
              data-tv-focus
              className="tv-btn-glass"
              disabled={enablingDemo}
              onClick={onEnableOpenCinema}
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
    );
  }

  return (
    <>
      {wallEntries.length > 0 && (
        <section style={{ marginBottom: liveEntries.length > 0 ? "1.6em" : 0 }}>
          <div className="tv-cinema-section-head">
            <div className="tv-cinema-section-title-group">
              <h2>{wallHeading}</h2>
              <span className="tv-cinema-section-sub">
                共 {wallEntries.length} 部作品
                {wallEntries.length < visibleItemsCount && !separateLiveRail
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
                    onClick={() => onSetSortBy(opt.id)}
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
                  onClick={() => onSelectEntry(entry)}
                  onMouseEnter={() => {
                    if (backdropUrl) onHoverBackdrop(backdropUrl);
                  }}
                  onFocus={() => {
                    if (backdropUrl) onHoverBackdrop(backdropUrl);
                  }}
                  onMouseLeave={() => onHoverBackdrop(null)}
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
                  onClick={() => onSelectEntry(entry)}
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
  );
}
