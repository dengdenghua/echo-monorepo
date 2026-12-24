import { tvRequest } from "@/core/tv/api";
import type {
  CinemaCastMember,
  CinemaCatalog,
  CinemaCustomPluginInput,
  CinemaDiscoveryResult,
  CinemaEpisode,
  CinemaScrapeCandidate,
  CinemaScraperConfig,
  CinemaScrapeStatus,
  CinemaShareManifest,
  CinemaSource,
  CinemaSourceInput,
  CinemaSourcePlugin,
  CinemaStreamingChannel,
  CinemaStremioStream,
  CinemaWatchlistItem,
  QuickConnectSession,
} from "./cinema-types";

export interface CinemaMediaPipelineCapabilities {
  mpv_available: boolean;
  ffmpeg_available: boolean;
  ffprobe_available: boolean;
  hw_encoders: string[];
  recommended_mode:
    | "mpv_hardware"
    | "mpv_software"
    | "ffmpeg_hw_transcode"
    | "ffmpeg_sw_transcode"
    | "browser_native";
  active_encoder: string;
  hw_decode?: {
    supported: boolean;
    backends: string[];
    verified: boolean;
    reason: string;
  };
  hdr_output?: {
    supported: boolean;
    formats: string[];
    verified: boolean;
    reason: string;
  };
  audio_passthrough?: {
    supported: boolean;
    codecs: string[];
    verified: boolean;
    reason: string;
  };
  hdr_passthrough_supported?: boolean;
  audio_passthrough_supported?: boolean;
  webcodecs_supported_hint: boolean;
}

export interface CinemaPlaybackPlan {
  mode: "direct_play" | "remux" | "compat_transcode";
  quality_tier: "original" | "compatible";
  label: string;
  video_action: "direct" | "copy" | "transcode";
  audio_action: "direct" | "copy" | "transcode_aac_2ch";
  video_encoder: string;
  hdr_preserved: boolean;
  surround_preserved: boolean;
  reasons: string[];
  stream_summary?: {
    container: string;
    video_codec: string;
    audio_codec: string;
    audio_channels: number;
    is_hdr: boolean;
    width: number;
    height: number;
  };
}

export async function fetchCinemaPlaybackPlan(
  path: string,
  client: "browser" | "mpv" = "browser",
): Promise<CinemaPlaybackPlan | null> {
  try {
    const qs = new URLSearchParams({ path, client });
    return await tvRequest<CinemaPlaybackPlan>(
      `/api/appliance/cinema/playback-plan?${qs.toString()}`,
    );
  } catch {
    return null;
  }
}

export async function fetchCinemaPipelineCapabilities(): Promise<CinemaMediaPipelineCapabilities | null> {
  try {
    const data = await tvRequest<CinemaMediaPipelineCapabilities>("/api/appliance/cinema/pipeline/capabilities");
    if (!data || typeof data.recommended_mode !== "string") return null;
    return data;
  } catch {
    return null;
  }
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
