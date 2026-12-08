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

export type AggregatedCinemaEntry = {
  primary: CinemaItem;
  versions: CinemaItem[];
};
