import { getBackendBaseURL } from "@/core/config";
import { tvRequest } from "@/core/tv/api";
import { tvAssetContentURL, type TVLibrary, type TVLibraryAsset } from "@/core/tv/library";
import type { WatchProgress } from "@/core/tv/playback";

export type CinemaSubtitle = {
  id: string;
  lang: string;
  label: string;
  format: string;
  url: string;
  styled_url?: string;
};

export type CinemaCastMember = {
  name: string;
  role: string;
};

export type CinemaEpisode = {
  id: string;
  remote_item_id?: string;
  path?: string;
  source_id: string;
  season: number;
  episode: number;
  code: string;
  title: string;
  overview?: string;
  badges: string[];
  duration_seconds: number;
  resume_seconds: number;
  still_url?: string | null;
  stream_url: string;
  fallback_stream_url?: string | null;
  subtitles: CinemaSubtitle[];
};

export type CinemaSourceKind =
  | "local"
  | "emby"
  | "jellyfin"
  | "webdav"
  | "plugin"
  | "iptv"
  | "stremio"
  | "channel";

export type CinemaPluginCategory =
  | "streaming"
  | "instant"
  | "server"
  | "cloud"
  | "open"
  | "scraper";

export type CinemaStreamingChannel = {
  id: string;
  name: string;
  region?: "cn" | "global";
  summary: string;
  home_url: string;
  search_url_template: string;
  accent: string;
  badge: string;
  art_url: string;
  native_app_hints: string[];
  quick_links: { label: string; url: string }[];
};

export type CinemaWatchlistItem = {
  id: string;
  title: string;
  channel_id: string;
  channel_name: string;
  url: string;
  note?: string;
  added_at?: string;
  updated_at?: string;
};

export type CinemaStremioStream = {
  name: string;
  title: string;
  url?: string | null;
  external_url?: string | null;
  is_hls?: boolean;
};

export type CinemaSourcePlugin = {
  id: string;
  name: string;
  category: CinemaPluginCategory;
  source_kind: CinemaSourceKind;
  summary: string;
  zero_config: boolean;
  default_enabled: boolean;
  supports_quick_connect: boolean;
  preset_url: string;
  preset_base_path: string;
  default_ports: number[];
  preset_urls: { label: string; url: string }[];
  enabled: boolean;
  connected_count: number;
  author?: string;
  version?: string;
  accent?: string;
  badge?: string;
  tags?: string[];
  verified?: boolean;
  community_origin?: "official" | "community" | "custom";
  is_custom?: boolean;
  art_url?: string;
  share_code?: string;
  starred?: boolean;
  star_count?: number;
  home_url?: string;
  search_url_template?: string;
  region?: "cn" | "global";
};

export type CinemaCustomPluginInput = {
  id?: string;
  name: string;
  source_kind: "channel" | "iptv" | "stremio" | "webdav" | "emby" | "jellyfin";
  region?: "cn" | "global";
  summary?: string;
  author?: string;
  version?: string;
  accent?: string;
  badge?: string;
  tags?: string[];
  home_url?: string;
  search_url_template?: string;
  preset_url?: string;
  preset_base_path?: string;
  auto_connect?: boolean;
};

export type CinemaShareManifest = {
  schema: "echo.cinema.plugin/v1";
  name: string;
  source_kind: string;
  category?: CinemaPluginCategory;
  region?: "cn" | "global";
  summary?: string;
  author?: string;
  version?: string;
  accent?: string;
  badge?: string;
  tags?: string[];
  home_url?: string;
  search_url_template?: string;
  preset_url?: string;
  preset_base_path?: string;
  preset_urls?: { label: string; url: string }[];
};

export type DiscoveredServer = {
  id: string;
  plugin_id: string;
  kind: "emby" | "jellyfin" | "webdav" | "plex";
  name: string;
  url: string;
  base_path: string;
  supports_quick_connect: boolean;
  requires_auth: boolean;
  version?: string;
  mounts: string[];
  via: string;
};

export type DiscoveredFolder = {
  label: string;
  path: string;
  video_count: number;
};

export type CinemaDiscoveryResult = {
  servers: DiscoveredServer[];
  folders: DiscoveredFolder[];
  scanned_at: string;
};

export type QuickConnectSession = {
  ok: boolean;
  secret: string;
  code: string;
  authenticated: boolean;
};

export type CinemaItem = {
  id: string;
  remote_item_id?: string;
  imdb_id?: string | null;
  path?: string;
  source_id: string;
  source_kind: CinemaSourceKind;
  source_name: string;
  media_type: "movie" | "series";
  is_live?: boolean;
  structured: boolean;
  title: string;
  original_title?: string | null;
  overview?: string;
  tagline?: string;
  year?: number | null;
  rating?: number | null;
  runtime_minutes?: number | null;
  genres: string[];
  directors: string[];
  cast: CinemaCastMember[];
  tmdb_id?: string | null;
  badges: string[];
  poster_url?: string | null;
  backdrop_url?: string | null;
  stream_url?: string | null;
  fallback_stream_url?: string | null;
  subtitles: CinemaSubtitle[];
  duration_seconds: number;
  resume_seconds: number;
  completed?: boolean;
  is_favorite?: boolean;
  episode_count: number;
  episodes: CinemaEpisode[];
  active_episode?: CinemaEpisode | null;
};

export type CinemaSource = {
  id: string;
  name: string;
  kind: "emby" | "jellyfin" | "webdav" | "iptv" | "stremio";
  url: string;
  username: string;
  base_path: string;
  enabled: boolean;
  has_password: boolean;
  has_api_key: boolean;
  user_id: string;
  last_sync_at?: string | null;
  last_error?: string | null;
};

export type CinemaScraperConfig = {
  enabled: boolean;
  auto_scrape?: boolean;
  language: string;
  image_base: string;
  has_tmdb_api_key: boolean;
  tmdb_api_key_masked: string;
  last_scrape_at?: string | null;
  last_error?: string | null;
};

export type CinemaScrapeStatus = {
  running: boolean;
  total: number;
  processed: number;
  scraped: number;
  failed: number;
  current_title?: string | null;
  last_run_at?: string | null;
  last_error?: string | null;
};

export type CinemaScrapeCandidate = {
  provider: string;
  title: string;
  original_title?: string | null;
  year?: number | null;
  rating?: number | null;
  runtime_minutes?: number | null;
  overview: string;
  genres: string[];
  directors: string[];
  cast: CinemaCastMember[];
  tmdb_id?: string | null;
  imdb_id?: string | null;
  poster_path?: string | null;
  backdrop_path?: string | null;
  poster_url?: string | null;
  backdrop_url?: string | null;
};

export type CinemaCatalog = {
  items: CinemaItem[];
  continue_watching: CinemaItem[];
  stats: {
    total_items: number;
    movies: number;
    series: number;
    local_items: number;
    remote_items: number;
    sources_connected: number;
    tmdb_configured: boolean;
    ffmpeg_available: boolean;
    plugins_enabled?: number;
    favorites_count?: number;
  };
  sources: CinemaSource[];
  scraper: CinemaScraperConfig;
  scrape_status?: CinemaScrapeStatus;
  plugins?: CinemaSourcePlugin[];
  channels?: CinemaStreamingChannel[];
  watchlist?: CinemaWatchlistItem[];
};

export type CinemaMediaPlayback = {
  id: string;
  title: string;
  url: string;
  fallbackStreamUrl?: string | null;
  isLive?: boolean;
  subtitles?: CinemaSubtitle[];
  nextEpisode?: CinemaMediaPlayback | null;
  episodes?: CinemaMediaPlayback[];
  seriesTitle?: string;
  episodeLabel?: string;
  sourceId?: string;
  remoteItemId?: string;
  resumePosition?: number;
  agentPrompt?: string;
  badges?: string[];
};

export type CinemaSourceInput = {
  id?: string;
  name: string;
  kind: "emby" | "jellyfin" | "webdav" | "iptv" | "stremio";
  url: string;
  username?: string;
  password?: string;
  api_key?: string;
  base_path?: string;
  enabled?: boolean;
  verify?: boolean;
};

export function resolveCinemaUrl(url?: string | null): string | null {
  if (!url) return null;
  if (/^(?:https?:|blob:|data:)/i.test(url)) return url;
  if (url.startsWith("/")) return `${getBackendBaseURL()}${url}`;
  return url;
}

export function formatCinemaTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

type ClientParsedMedia = {
  structured: boolean;
  title: string;
  media_type: "movie" | "series";
  year: number | null;
  season: number | null;
  episode: number | null;
  series_title: string | null;
  badges: string[];
};

const SEASON_EP_RE = /(?:^|[\s._\-\[\(])S(\d{1,2})[\s._\-]*E(\d{1,3})(?=$|[\s._\-\]\)])/i;
const CN_EP_RE = /(?:第\s*(\d{1,4})\s*[集话期]|(?:^|[\s._\-\[\(])EP(\d{1,3})(?=$|[\s._\-\]\)]))/i;
const YEAR_RE = /(?:^|[\s._\-\[\(])((?:19|20)\d{2})(?=$|[\s._\-\]\)])/;

const CLIENT_BADGE_RULES: Array<[RegExp, string]> = [
  [/(?:^|[\s._\-\[\(])(?:2160p|4k|uhd)(?=$|[\s._\-\]\)])/i, "4K"],
  [/(?:^|[\s._\-\[\(])(?:1080p|fhd)(?=$|[\s._\-\]\)])/i, "1080P"],
  [/(?:^|[\s._\-\[\(])720p(?=$|[\s._\-\]\)])/i, "720P"],
  [/(?:^|[\s._\-\[\(])(?:dolby[\s._\-]*vision|dovi|dv)(?=$|[\s._\-\]\)])/i, "Dolby Vision"],
  [/(?:^|[\s._\-\[\(])(?:hdr10\+?|hdr|hlg)(?=$|[\s._\-\]\)])/i, "HDR"],
  [/(?:^|[\s._\-\[\(])(?:hevc|h\.?265|x265)(?=$|[\s._\-\]\)])/i, "HEVC"],
  [/(?:^|[\s._\-\[\(])atmos(?=$|[\s._\-\]\)])/i, "Atmos"],
  [/(?:^|[\s._\-\[\(])remux(?=$|[\s._\-\]\)])/i, "REMUX"],
  [/(?:^|[\s._\-\[\(])(?:web[\s._\-]*dl|webrip)(?=$|[\s._\-\]\)])/i, "WEB-DL"],
];

function cleanMediaTitle(raw: string): string {
  return raw
    .replace(/[\[\(]\s*[\]\)]/g, " ")
    .replace(/[._]/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s\-._\[\(]+|[\s\-._\]\)]+$/g, "");
}

/** Client-side filename parser used when cinema backend endpoint is offline or unmocked. */
export function parseClientMediaName(pathOrName: string): ClientParsedMedia {
  const normalized = pathOrName.replace(/\\/g, "/");
  const segments = normalized.split("/").filter(Boolean);
  const fileName = segments[segments.length - 1] ?? pathOrName;
  const dotIdx = fileName.lastIndexOf(".");
  const stem = dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;

  const badges: string[] = [];
  const cuts: number[] = [];
  for (const [pattern, label] of CLIENT_BADGE_RULES) {
    const match = pattern.exec(stem);
    if (match) {
      if (!badges.includes(label)) badges.push(label);
      const pos = " ._-([".includes(match[0][0] ?? "") ? match.index + 1 : match.index;
      if (pos > 0) cuts.push(pos);
    }
  }

  const yearMatch = YEAR_RE.exec(stem);
  const year = yearMatch ? Number(yearMatch[1]) : null;
  if (yearMatch) {
    const pos = " ._-([".includes(yearMatch[0][0] ?? "") ? yearMatch.index + 1 : yearMatch.index;
    if (pos > 0) cuts.push(pos);
  }

  let season: number | null = null;
  let episode: number | null = null;
  const seMatch = SEASON_EP_RE.exec(stem);
  if (seMatch) {
    season = Number(seMatch[1]);
    episode = Number(seMatch[2]);
    const pos = " ._-([".includes(seMatch[0][0] ?? "") ? seMatch.index + 1 : seMatch.index;
    if (pos > 0) cuts.push(pos);
  } else {
    const cnMatch = CN_EP_RE.exec(stem);
    if (cnMatch) {
      season = 1;
      episode = Number(cnMatch[1] ?? cnMatch[2]);
      const pos = " ._-([".includes(cnMatch[0][0] ?? "") ? cnMatch.index + 1 : cnMatch.index;
      if (pos > 0) cuts.push(pos);
    }
  }

  const structured = badges.length > 0 || year !== null || episode !== null;
  if (!structured) {
    return {
      structured: false,
      title: fileName,
      media_type: "movie",
      year: null,
      season: null,
      episode: null,
      series_title: null,
      badges: [],
    };
  }

  const prefix = cuts.length > 0 ? stem.slice(0, Math.min(...cuts)) : stem;
  const clean = cleanMediaTitle(prefix) || cleanMediaTitle(stem) || fileName;
  const media_type = episode !== null ? "series" : "movie";
  return {
    structured: true,
    title: clean,
    media_type,
    year,
    season,
    episode,
    series_title: media_type === "series" ? clean : null,
    badges,
  };
}

function assetToFallbackItem(
  asset: TVLibraryAsset,
  progressMap: Map<string, WatchProgress>,
): { parsed: ClientParsedMedia; asset: TVLibraryAsset; progress?: WatchProgress } {
  const pathWithDisplayName =
    asset.path && asset.name
      ? asset.path.replace(/[^/\\]+$/, asset.name)
      : asset.name || asset.path;
  const parsed = parseClientMediaName(pathWithDisplayName);
  const progress = progressMap.get(asset.asset_id);
  return {
    parsed: parsed.structured
      ? parsed
      : { ...parsed, title: asset.name || parsed.title },
    asset,
    progress,
  };
}

/** Merge backend cinema catalog with NAS library assets and local watch progress. */
export function buildUnifiedCinemaCatalog(
  library: TVLibrary | null,
  progress: WatchProgress[],
  remoteCatalog: CinemaCatalog | null,
): CinemaCatalog {
  const progressMap = new Map(progress.map((row) => [row.id, row]));
  const libItems = library?.items ?? [];
  const assetByPath = new Map(libItems.map((a) => [a.path, a]));
  const assetById = new Map(libItems.map((a) => [a.asset_id, a]));

  if (remoteCatalog && Array.isArray(remoteCatalog.items)) {
    const representedPaths = new Set<string>();
    const representedIds = new Set<string>();
    const mergedRemote = remoteCatalog.items.map((item) => {
      if (item.path) representedPaths.add(item.path);
      representedIds.add(item.id);
      const matchedAsset =
        (item.path ? assetByPath.get(item.path) : undefined) ?? assetById.get(item.id);
      if (matchedAsset) {
        representedPaths.add(matchedAsset.path);
        representedIds.add(matchedAsset.asset_id);
      }
      if (item.media_type === "series" && item.episodes.length > 0) {
        let bestEpisode = item.active_episode ?? item.episodes[0];
        let latestUpdated = -1;
        const episodes = item.episodes.map((ep) => {
          if (ep.path) representedPaths.add(ep.path);
          representedIds.add(ep.id);
          const epAsset = ep.path ? assetByPath.get(ep.path) : undefined;
          if (epAsset) {
            representedPaths.add(epAsset.path);
            representedIds.add(epAsset.asset_id);
          }
          const localProg =
            progressMap.get(ep.id) ?? (epAsset ? progressMap.get(epAsset.asset_id) : undefined);
          const resume_seconds = localProg?.position ?? ep.resume_seconds ?? 0;
          const duration_seconds = localProg?.duration || ep.duration_seconds || 0;
          if (localProg && localProg.updatedAt > latestUpdated) {
            latestUpdated = localProg.updatedAt;
            bestEpisode = { ...ep, resume_seconds, duration_seconds };
          }
          return { ...ep, resume_seconds, duration_seconds };
        });
        return {
          ...item,
          episodes,
          active_episode: bestEpisode,
          resume_seconds: bestEpisode?.resume_seconds ?? item.resume_seconds ?? 0,
          duration_seconds: bestEpisode?.duration_seconds || item.duration_seconds || 0,
        };
      }
      const localProg =
        progressMap.get(item.id) ?? (matchedAsset ? progressMap.get(matchedAsset.asset_id) : undefined);
      return {
        ...item,
        stream_url:
          item.source_kind === "local" && matchedAsset
            ? tvAssetContentURL(matchedAsset)
            : item.stream_url,
        resume_seconds: localProg?.position ?? item.resume_seconds ?? 0,
        duration_seconds: localProg?.duration || item.duration_seconds || 0,
      };
    });

    const extraLibAssets = libItems.filter(
      (asset) => !representedIds.has(asset.asset_id) && !representedPaths.has(asset.path),
    );
    const extraFallback =
      extraLibAssets.length > 0
        ? buildUnifiedCinemaCatalog({ items: extraLibAssets, partial: false }, progress, null).items
        : [];
    const mergedItems = [...mergedRemote, ...extraFallback];

    const continue_watching = mergedItems
      .filter((it) => it.resume_seconds > 0 && !it.completed)
      .sort((a, b) => {
        const pa = progressMap.get(a.active_episode?.id ?? a.id)?.updatedAt ?? 0;
        const pb = progressMap.get(b.active_episode?.id ?? b.id)?.updatedAt ?? 0;
        return pb - pa;
      });

    return {
      ...remoteCatalog,
      items: mergedItems,
      continue_watching:
        continue_watching.length > 0 ? continue_watching : remoteCatalog.continue_watching,
      channels: remoteCatalog.channels ?? [],
      watchlist: remoteCatalog.watchlist ?? [],
    };
  }

  // Fallback synthesis from loadTVLibrary() assets when backend cinema endpoint is unavailable.
  const entries = libItems.map((asset) => assetToFallbackItem(asset, progressMap));
  const movies: CinemaItem[] = [];
  const seriesGroups = new Map<string, typeof entries>();

  for (const entry of entries) {
    if (entry.parsed.media_type === "series" && entry.parsed.series_title) {
      const key = entry.parsed.series_title.toLowerCase();
      const list = seriesGroups.get(key) ?? [];
      list.push(entry);
      seriesGroups.set(key, list);
    } else {
      movies.push({
        id: entry.asset.asset_id,
        path: entry.asset.path,
        source_id: "local",
        source_kind: "local",
        source_name: "本地 NAS",
        media_type: "movie",
        structured: entry.parsed.structured,
        title: entry.parsed.title,
        year: entry.parsed.year,
        genres: [],
        directors: [],
        cast: [],
        badges: entry.parsed.badges,
        stream_url: tvAssetContentURL(entry.asset),
        subtitles: [],
        duration_seconds: entry.progress?.duration ?? 0,
        resume_seconds: entry.progress?.position ?? 0,
        episode_count: 1,
        episodes: [],
      });
    }
  }

  const series: CinemaItem[] = [];
  for (const [, group] of seriesGroups) {
    const first = group[0]!;
    const episodes: CinemaEpisode[] = group
      .map((entry) => {
        const s = entry.parsed.season ?? 1;
        const e = entry.parsed.episode ?? 1;
        return {
          id: entry.asset.asset_id,
          path: entry.asset.path,
          source_id: "local",
          season: s,
          episode: e,
          code: `S${String(s).padStart(2, "0")}E${String(e).padStart(2, "0")}`,
          title: `第 ${e} 集`,
          badges: entry.parsed.badges,
          duration_seconds: entry.progress?.duration ?? 0,
          resume_seconds: entry.progress?.position ?? 0,
          stream_url: tvAssetContentURL(entry.asset),
          subtitles: [],
        };
      })
      .sort((a, b) => a.season - b.season || a.episode - b.episode);

    const activeEp =
      [...episodes].sort((a, b) => {
        const ua = progressMap.get(a.id)?.updatedAt ?? 0;
        const ub = progressMap.get(b.id)?.updatedAt ?? 0;
        return ub - ua;
      })[0] ?? episodes[0]!;

    series.push({
      id: `series:local:${first.parsed.series_title}`,
      source_id: "local",
      source_kind: "local",
      source_name: "本地 NAS",
      media_type: "series",
      structured: true,
      title: first.parsed.series_title!,
      year: first.parsed.year,
      genres: [],
      directors: [],
      cast: [],
      badges: Array.from(new Set(episodes.flatMap((ep) => ep.badges))),
      stream_url: activeEp.stream_url,
      subtitles: [],
      duration_seconds: activeEp.duration_seconds,
      resume_seconds: activeEp.resume_seconds,
      episode_count: episodes.length,
      episodes,
      active_episode: activeEp,
    });
  }

  const items = [...movies, ...series];
  const continue_watching = items
    .filter((it) => it.resume_seconds > 0)
    .sort((a, b) => {
      const ua = progressMap.get(a.active_episode?.id ?? a.id)?.updatedAt ?? 0;
      const ub = progressMap.get(b.active_episode?.id ?? b.id)?.updatedAt ?? 0;
      return ub - ua;
    });

  return {
    items,
    continue_watching,
    stats: {
      total_items: items.length,
      movies: movies.length,
      series: series.length,
      local_items: items.length,
      remote_items: 0,
      sources_connected: 0,
      tmdb_configured: false,
      ffmpeg_available: false,
    },
    sources: [],
    scraper: {
      enabled: true,
      language: "zh-CN",
      image_base: "https://image.tmdb.org/t/p",
      has_tmdb_api_key: false,
      tmdb_api_key_masked: "",
    },
    channels: [],
    watchlist: [],
  };
}

export type AggregatedCinemaEntry = {
  primary: CinemaItem;
  versions: CinemaItem[];
};

const IMDB_RE = /\b(tt\d{5,})\b/i;

function extractImdbKey(item: CinemaItem): string | null {
  if (item.imdb_id && /^tt\d{5,}$/i.test(item.imdb_id.trim())) {
    return item.imdb_id.trim().toLowerCase();
  }
  for (const raw of [item.remote_item_id, item.id]) {
    if (!raw) continue;
    const match = IMDB_RE.exec(raw);
    if (match?.[1]) return match[1].toLowerCase();
  }
  return null;
}

function normalizeAggregationKey(raw?: string | null): string {
  return (raw || "")
    .toLowerCase()
    .replace(/[\s·•:：\-—_.,，。!?！？'"“”‘’()（）\[\]]+/g, "")
    .trim();
}

function scoreCinemaVersion(item: CinemaItem): number {
  let score = 0;
  if (item.poster_url) score += 4;
  if (item.backdrop_url) score += 2;
  if (item.overview) score += 2;
  if (item.stream_url) score += 3;
  if (item.genres.length > 0) score += 1;
  if (item.cast.length > 0) score += 1;
  if (item.source_kind === "local" || item.source_kind === "emby" || item.source_kind === "jellyfin") {
    score += 2;
  }
  if (item.source_kind === "plugin") score += 1;
  return score;
}

/** Collapse duplicate copies of the same title across sources into one poster card with version switcher. */
export function aggregateCinemaItems(items: CinemaItem[]): AggregatedCinemaEntry[] {
  const groups: CinemaItem[][] = [];
  const keyToGroup = new Map<string, number>();

  for (const item of items) {
    if (item.is_live || !item.structured) {
      groups.push([item]);
      continue;
    }
    const keys: string[] = [];
    const imdb = extractImdbKey(item);
    if (imdb) keys.push(`imdb:${item.media_type}:${imdb}`);
    if (item.tmdb_id) keys.push(`tmdb:${item.media_type}:${item.tmdb_id}`);
    const normTitle = normalizeAggregationKey(item.title);
    const normOrig = normalizeAggregationKey(item.original_title);
    if (normTitle) keys.push(`title:${item.media_type}:${normTitle}:${item.year ?? ""}`);
    if (normOrig && normOrig !== normTitle) {
      keys.push(`title:${item.media_type}:${normOrig}:${item.year ?? ""}`);
    }

    let matchedIdx: number | undefined;
    for (const k of keys) {
      const idx = keyToGroup.get(k);
      if (idx !== undefined) {
        matchedIdx = idx;
        break;
      }
    }
    if (matchedIdx === undefined) {
      matchedIdx = groups.length;
      groups.push([item]);
    } else {
      groups[matchedIdx]!.push(item);
    }
    for (const k of keys) {
      if (!keyToGroup.has(k)) keyToGroup.set(k, matchedIdx);
    }
  }

  return groups.map((versions) => {
    const sorted = [...versions].sort((a, b) => scoreCinemaVersion(b) - scoreCinemaVersion(a));
    const best = sorted[0]!;
    if (sorted.length === 1) {
      return { primary: best, versions: sorted };
    }
    const anyFav = sorted.some((v) => v.is_favorite);
    const anyPoster = sorted.find((v) => v.poster_url)?.poster_url ?? best.poster_url;
    const anyBackdrop = sorted.find((v) => v.backdrop_url)?.backdrop_url ?? best.backdrop_url;
    const anyOverview = sorted.find((v) => v.overview)?.overview ?? best.overview;
    const primary: CinemaItem = {
      ...best,
      is_favorite: anyFav || best.is_favorite,
      poster_url: best.poster_url ?? anyPoster,
      backdrop_url: best.backdrop_url ?? anyBackdrop,
      overview: best.overview || anyOverview,
    };
    return { primary, versions: sorted };
  });
}

/** Build rich TVPlayer payload with subtitles, next-episode chain, episode drawer, and Echo Agent context. */
export function buildCinemaPlayback(
  item: CinemaItem,
  episode?: CinemaEpisode | null,
): CinemaMediaPlayback | null {
  const targetEp =
    episode ??
    (item.media_type === "series" ? (item.active_episode ?? item.episodes[0] ?? null) : null);
  const rawStream = targetEp?.stream_url ?? item.stream_url;
  const resolvedUrl = resolveCinemaUrl(rawStream);
  if (!resolvedUrl) return null;

  const toEpisodePayload = (
    ep: CinemaEpisode,
    nextPayload?: CinemaMediaPlayback | null,
  ): CinemaMediaPlayback | null => {
    const epUrl = resolveCinemaUrl(ep.stream_url);
    if (!epUrl) return null;
    return {
      id: ep.id,
      title: `${item.title} · ${ep.code} ${ep.title}`,
      url: epUrl,
      fallbackStreamUrl: resolveCinemaUrl(ep.fallback_stream_url),
      subtitles: ep.subtitles.map((s) => ({
        ...s,
        url: resolveCinemaUrl(s.url) ?? s.url,
        ...(s.styled_url
          ? { styled_url: resolveCinemaUrl(s.styled_url) ?? s.styled_url }
          : {}),
      })),
      nextEpisode: nextPayload ?? null,
      seriesTitle: item.title,
      episodeLabel: `${ep.code} ${ep.title}`,
      sourceId: item.source_id !== "local" ? item.source_id : undefined,
      remoteItemId: ep.remote_item_id,
      resumePosition: ep.resume_seconds,
      agentPrompt: buildEchoCinemaPrompt(item, ep),
      badges: ep.badges?.length ? ep.badges : item.badges,
    };
  };

  let nextPlayback: CinemaMediaPlayback | null = null;
  if (targetEp && item.episodes.length > 1) {
    const idx = item.episodes.findIndex((ep) => ep.id === targetEp.id);
    const nextEp = idx >= 0 ? item.episodes[idx + 1] : undefined;
    if (nextEp) {
      nextPlayback = toEpisodePayload(nextEp);
    }
  }

  const episodePayloads: CinemaMediaPlayback[] | undefined =
    item.media_type === "series" && item.episodes.length > 1
      ? item.episodes
          .map((ep, idx) => {
            const following = item.episodes[idx + 1];
            const nextSnap = following ? toEpisodePayload(following) : null;
            return toEpisodePayload(ep, nextSnap);
          })
          .filter((ep): ep is CinemaMediaPlayback => ep !== null)
      : undefined;

  const subtitles = (targetEp?.subtitles ?? item.subtitles).map((s) => ({
    ...s,
    url: resolveCinemaUrl(s.url) ?? s.url,
    ...(s.styled_url
      ? { styled_url: resolveCinemaUrl(s.styled_url) ?? s.styled_url }
      : {}),
  }));

  const label = targetEp ? `${targetEp.code} ${targetEp.title}` : undefined;
  return {
    id: targetEp?.id ?? item.id,
    title: targetEp ? `${item.title} · ${targetEp.code}` : item.title,
    url: resolvedUrl,
    fallbackStreamUrl: resolveCinemaUrl(targetEp?.fallback_stream_url ?? item.fallback_stream_url),
    isLive: Boolean(item.is_live),
    subtitles,
    nextEpisode: nextPlayback,
    episodes: episodePayloads,
    seriesTitle: item.media_type === "series" ? item.title : undefined,
    episodeLabel: label,
    sourceId: item.source_id !== "local" ? item.source_id : undefined,
    remoteItemId: targetEp?.remote_item_id ?? item.remote_item_id,
    resumePosition: targetEp?.resume_seconds ?? item.resume_seconds,
    agentPrompt: buildEchoCinemaPrompt(item, targetEp),
    badges: targetEp?.badges?.length ? targetEp.badges : item.badges,
  };
}

export function buildEchoCinemaPrompt(item: CinemaItem, episode?: CinemaEpisode | null): string {
  const yearPart = item.year ? `（${item.year}）` : "";
  if (episode) {
    return `我正在看剧集《${item.title}》${yearPart} 的 ${episode.code}，请在不剧透后续剧情的前提下，介绍这一部作品的看点、人物关系，如果我需要回顾前情也请简要梳理。`;
  }
  return `我想了解影视作品《${item.title}》${yearPart}，请在不剧透结局的前提下，介绍它的导演风格、主要看点、幕后花絮以及观影建议。`;
}

export async function fetchCinemaCatalog(signal?: AbortSignal): Promise<CinemaCatalog | null> {
  try {
    const data = await tvRequest<CinemaCatalog>("/api/appliance/cinema/catalog", "GET", undefined, signal);
    if (!data || !Array.isArray(data.items)) return null;
    return data;
  } catch {
    return null;
  }
}

export async function listCinemaSources(): Promise<CinemaSource[]> {
  const data = await tvRequest<{ sources?: CinemaSource[] }>("/api/appliance/cinema/sources");
  return data?.sources ?? [];
}

export async function testCinemaSource(input: CinemaSourceInput) {
  return tvRequest<{ ok: boolean; server_name?: string; version?: string; status_code?: number }>(
    "/api/appliance/cinema/sources/test",
    "POST",
    input,
  );
}

export async function saveCinemaSource(input: CinemaSourceInput) {
  return tvRequest<{ ok: boolean; source: CinemaSource }>(
    "/api/appliance/cinema/sources",
    "POST",
    input,
  );
}

export async function deleteCinemaSource(sourceId: string) {
  return tvRequest<{ ok: boolean }>(
    `/api/appliance/cinema/sources/${encodeURIComponent(sourceId)}`,
    "DELETE",
  );
}

export async function fetchCinemaScraper() {
  return tvRequest<{ scraper: CinemaScraperConfig; ffmpeg_available: boolean }>(
    "/api/appliance/cinema/scraper",
  );
}

export async function saveCinemaScraper(payload: {
  enabled?: boolean;
  auto_scrape?: boolean;
  language?: string;
  tmdb_api_key?: string;
  clear_tmdb_api_key?: boolean;
}) {
  return tvRequest<{ ok: boolean; scraper: CinemaScraperConfig; ffmpeg_available: boolean }>(
    "/api/appliance/cinema/scraper",
    "POST",
    payload,
  );
}

export async function testCinemaTmdbKey(tmdbApiKey?: string) {
  return tvRequest<{
    ok: boolean;
    auth_mode: "api_key" | "bearer";
    image_base?: string;
    message?: string;
  }>("/api/appliance/cinema/scraper/test-tmdb", "POST", {
    tmdb_api_key: (tmdbApiKey ?? "").trim(),
  });
}

export async function triggerCinemaScrape(payload: { item_id?: string; force?: boolean } = {}) {
  return tvRequest<{
    ok: boolean;
    scraped: number;
    skipped: number;
    failed: number;
    error?: string | null;
    scraper: CinemaScraperConfig;
    scrape_status?: CinemaScrapeStatus;
  }>("/api/appliance/cinema/scrape", "POST", payload);
}

export async function fetchCinemaScrapeStatus(): Promise<CinemaScrapeStatus | null> {
  try {
    const data = await tvRequest<{ scrape_status?: CinemaScrapeStatus }>(
      "/api/appliance/cinema/scrape/status",
    );
    return data?.scrape_status ?? null;
  } catch {
    return null;
  }
}

export async function searchCinemaScrapeMatches(
  query: string,
  mediaType: "movie" | "series" = "movie",
): Promise<CinemaScrapeCandidate[]> {
  const data = await tvRequest<{ candidates?: CinemaScrapeCandidate[] }>(
    `/api/appliance/cinema/scrape/search?q=${encodeURIComponent(query.trim())}&media_type=${encodeURIComponent(mediaType)}`,
  );
  return data?.candidates ?? [];
}

export async function applyCinemaScrapeMatch(payload: {
  item_id: string;
  media_type: "movie" | "series";
  provider?: string;
  title?: string;
  original_title?: string | null;
  overview?: string;
  year?: number | null;
  rating?: number | null;
  runtime_minutes?: number | null;
  genres?: string[];
  directors?: string[];
  cast?: CinemaCastMember[];
  tmdb_id?: string | null;
  imdb_id?: string | null;
  poster_path?: string | null;
  backdrop_path?: string | null;
}) {
  return tvRequest<{ ok: boolean; item_id: string }>(
    "/api/appliance/cinema/scrape/apply",
    "POST",
    payload,
  );
}

export async function fetchRemoteSeriesEpisodes(sourceId: string, seriesId: string): Promise<CinemaEpisode[]> {
  const data = await tvRequest<{ episodes?: CinemaEpisode[] }>(
    `/api/appliance/cinema/episodes/${encodeURIComponent(sourceId)}/${encodeURIComponent(seriesId)}`,
  );
  return data?.episodes ?? [];
}

export async function saveCinemaProgress(payload: {
  media_id: string;
  position: number;
  duration: number;
  completed?: boolean;
  source_id?: string;
  remote_item_id?: string;
}) {
  try {
    await tvRequest("/api/appliance/cinema/progress", "POST", payload);
  } catch {
    /* Non-fatal: localStorage progress already recorded */
  }
}

export async function saveCinemaItemState(payload: {
  item_id: string;
  favorite?: boolean;
  watched?: boolean;
}) {
  return tvRequest<{
    ok: boolean;
    item_id: string;
    is_favorite: boolean;
    completed: boolean;
  }>("/api/appliance/cinema/item-state", "POST", payload);
}

export async function fetchCinemaPlugins(): Promise<CinemaSourcePlugin[]> {
  const data = await tvRequest<{ plugins?: CinemaSourcePlugin[] }>("/api/appliance/cinema/plugins");
  return data?.plugins ?? [];
}

export async function toggleCinemaPlugin(
  pluginId: string,
  body: {
    enabled: boolean;
    url?: string;
    name?: string;
    username?: string;
    password?: string;
    api_key?: string;
    base_path?: string;
    verify?: boolean;
  },
) {
  return tvRequest<{
    ok: boolean;
    source?: CinemaSource;
    plugins?: CinemaSourcePlugin[];
  }>(`/api/appliance/cinema/plugins/${encodeURIComponent(pluginId)}/toggle`, "POST", body);
}

export async function discoverCinemaSources(): Promise<CinemaDiscoveryResult> {
  const data = await tvRequest<CinemaDiscoveryResult>("/api/appliance/cinema/discover");
  return {
    servers: data?.servers ?? [],
    folders: data?.folders ?? [],
    scanned_at: data?.scanned_at ?? "",
  };
}

export async function initiateJellyfinQuickConnect(url: string, name?: string) {
  return tvRequest<QuickConnectSession>(
    "/api/appliance/cinema/quick-connect/initiate",
    "POST",
    { url, name },
  );
}

export async function pollJellyfinQuickConnect(url: string, secret: string, name?: string) {
  return tvRequest<{
    authenticated: boolean;
    source?: CinemaSource | null;
    plugins?: CinemaSourcePlugin[];
  }>("/api/appliance/cinema/quick-connect/poll", "POST", { url, secret, name });
}

export function buildChannelSearchUrl(
  channel: CinemaStreamingChannel,
  query: string,
): string {
  const q = encodeURIComponent(query.trim());
  if (!q) return channel.home_url;
  return channel.search_url_template.replace("{query}", q);
}

export async function fetchCinemaWatchlist(): Promise<CinemaWatchlistItem[]> {
  const data = await tvRequest<{ watchlist?: CinemaWatchlistItem[] }>(
    "/api/appliance/cinema/watchlist",
  );
  return data?.watchlist ?? [];
}

export async function addCinemaWatchlistItem(payload: {
  title: string;
  channel_id: string;
  channel_name?: string;
  url: string;
  note?: string;
}) {
  return tvRequest<{
    ok: boolean;
    item: CinemaWatchlistItem;
    watchlist: CinemaWatchlistItem[];
  }>("/api/appliance/cinema/watchlist", "POST", payload);
}

export async function deleteCinemaWatchlistItem(itemId: string) {
  return tvRequest<{ ok: boolean; watchlist: CinemaWatchlistItem[] }>(
    `/api/appliance/cinema/watchlist/${encodeURIComponent(itemId)}`,
    "DELETE",
  );
}

export async function fetchStremioMeta(
  sourceId: string,
  mediaType: "movie" | "series",
  itemId: string,
) {
  return tvRequest<{ meta?: Record<string, unknown>; episodes?: CinemaEpisode[] }>(
    `/api/appliance/cinema/stremio/meta/${encodeURIComponent(sourceId)}/${encodeURIComponent(mediaType)}/${encodeURIComponent(itemId)}`,
  );
}

export async function fetchStremioStreams(
  sourceId: string,
  mediaType: "movie" | "series",
  itemId: string,
): Promise<CinemaStremioStream[]> {
  const data = await tvRequest<{ streams?: CinemaStremioStream[] }>(
    `/api/appliance/cinema/stremio/streams/${encodeURIComponent(sourceId)}/${encodeURIComponent(mediaType)}/${encodeURIComponent(itemId)}`,
  );
  return data?.streams ?? [];
}

const CINEMA_SHARE_PREFIX = "echo-cinema://v1/";
const SHARE_SECRET_KEYS = new Set(["password", "api_key", "token", "secret", "tmdb_api_key"]);

function utf8ToBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToUtf8(b64url: string): string {
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4 ? "=".repeat(4 - (b64.length % 4)) : "";
  const binary = atob(b64 + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function buildPluginShareManifest(
  plugin: Partial<CinemaSourcePlugin> | CinemaShareManifest,
): CinemaShareManifest {
  return {
    schema: "echo.cinema.plugin/v1",
    name: String(plugin.name ?? "自定义影视插件").trim() || "自定义影视插件",
    source_kind: String(plugin.source_kind ?? "channel"),
    category: plugin.category ?? "streaming",
    region: plugin.region === "global" ? "global" : "cn",
    summary: plugin.summary ?? "",
    author: plugin.author ?? "ECHO 社区创作者",
    version: plugin.version ?? "1.0.0",
    accent: plugin.accent ?? "#38bdf8",
    badge: plugin.badge ?? "",
    tags: Array.isArray(plugin.tags) ? plugin.tags.slice(0, 4) : [],
    home_url: plugin.home_url ?? "",
    search_url_template: plugin.search_url_template ?? "",
    preset_url: plugin.preset_url ?? "",
    preset_base_path: plugin.preset_base_path ?? "/",
    preset_urls: Array.isArray(plugin.preset_urls) ? plugin.preset_urls.slice(0, 6) : [],
  };
}

export function encodeCinemaPluginShareCode(
  input: Partial<CinemaSourcePlugin> | CinemaShareManifest,
): string {
  const manifest = buildPluginShareManifest(input);
  return `${CINEMA_SHARE_PREFIX}${utf8ToBase64Url(JSON.stringify(manifest))}`;
}

export function decodeCinemaPluginShareCode(raw: string): CinemaShareManifest | null {
  const text = (raw || "").trim();
  if (!text) return null;
  try {
    const jsonStr = text.startsWith(CINEMA_SHARE_PREFIX)
      ? base64UrlToUtf8(text.slice(CINEMA_SHARE_PREFIX.length).trim())
      : text;
    const parsed = JSON.parse(jsonStr) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    if (typeof parsed.name !== "string" || !parsed.name.trim()) return null;
    const sanitized: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (!SHARE_SECRET_KEYS.has(k.toLowerCase())) sanitized[k] = v;
    }
    return buildPluginShareManifest(sanitized as Partial<CinemaSourcePlugin>);
  } catch {
    return null;
  }
}

export async function createCustomCinemaPlugin(payload: CinemaCustomPluginInput) {
  return tvRequest<{
    ok: boolean;
    plugin: CinemaSourcePlugin;
    share_code: string;
    plugins?: CinemaSourcePlugin[];
    channels?: CinemaStreamingChannel[];
  }>("/api/appliance/cinema/plugins/custom", "POST", payload);
}

export async function importCinemaPlugin(payload: {
  code?: string;
  manifest?: Record<string, unknown>;
  auto_connect?: boolean;
}) {
  return tvRequest<{
    ok: boolean;
    plugin: CinemaSourcePlugin;
    share_code: string;
    plugins?: CinemaSourcePlugin[];
    channels?: CinemaStreamingChannel[];
  }>("/api/appliance/cinema/plugins/import", "POST", payload);
}

export async function deleteCustomCinemaPlugin(pluginId: string) {
  return tvRequest<{
    ok: boolean;
    deleted: string;
    plugins?: CinemaSourcePlugin[];
    channels?: CinemaStreamingChannel[];
  }>(`/api/appliance/cinema/plugins/custom/${encodeURIComponent(pluginId)}`, "DELETE");
}

export async function toggleCinemaPluginStar(pluginId: string) {
  return tvRequest<{
    ok: boolean;
    plugin_id: string;
    starred: boolean;
    star_count: number;
  }>(`/api/appliance/cinema/plugins/${encodeURIComponent(pluginId)}/star`, "POST");
}
