import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Check,
  ExternalLink,
  Film,
  Heart,
  Play,
  Search,
  Sparkles,
  Star,
  Wand2,
  X,
} from "lucide-react";
import {
  applyCinemaScrapeMatch,
  fetchRemoteSeriesEpisodes,
  fetchStremioMeta,
  fetchStremioStreams,
  formatCinemaTime,
  resolveCinemaUrl,
  searchCinemaScrapeMatches,
  triggerCinemaScrape,
  type CinemaEpisode,
  type CinemaItem,
  type CinemaScrapeCandidate,
  type CinemaStremioStream,
} from "@/core/tv/cinema";
import { TVTextField } from "@/app/tv/text-field";
import { useTVDialogFocus } from "./use-tv-focus";
import {
  PosterArtwork,
  SourceBadgeLabel,
  openExternalStreamUrl,
  parseStremioRef,
} from "./cinema-view-shared";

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
