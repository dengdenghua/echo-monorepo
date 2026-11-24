import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ClipboardPaste,
  Cloud,
  ExternalLink,
  Film,
  FolderSearch,
  Globe,
  HardDrive,
  KeyRound,
  QrCode,
  Radar,
  Server,
  Sparkles,
  Trash2,
  Tv,
  Wand2,
  X,
} from "lucide-react";
import { currentActorId } from "@/core/auth/api";
import {
  deleteCinemaSource,
  discoverCinemaSources,
  fetchCinemaPlugins,
  fetchCinemaScraper,
  initiateJellyfinQuickConnect,
  listCinemaSources,
  pollJellyfinQuickConnect,
  saveCinemaScraper,
  saveCinemaSource,
  testCinemaSource,
  testCinemaTmdbKey,
  toggleCinemaPlugin,
  triggerCinemaScrape,
  type CinemaDiscoveryResult,
  type CinemaPluginCategory,
  type CinemaSource,
  type CinemaSourceInput,
  type CinemaSourcePlugin,
  type DiscoveredServer,
} from "@/core/tv/cinema";
import { TVConfirm, useTVAction } from "./settings-shared";
import { TVTextField } from "./text-field";
import { useTVDialogFocus } from "./use-tv-focus";

const CATEGORY_TABS: Array<{ id: "all" | CinemaPluginCategory; label: string }> = [
  { id: "all", label: "全部插件" },
  { id: "streaming", label: "正版流媒体" },
  { id: "instant", label: "即点即看" },
  { id: "server", label: "NAS / 媒体库" },
  { id: "cloud", label: "网盘 / 海外云盘" },
  { id: "open", label: "开放协议源" },
  { id: "scraper", label: "海报刮削" },
];

const FALLBACK_PLUGINS: CinemaSourcePlugin[] = [
  {
    id: "open_cinema",
    name: "Blender 开源 4K 示范影院",
    category: "instant",
    source_kind: "plugin",
    summary: "即点即看 · 内置 6 部 Blender 基金会开源 4K/HDR 动画与科幻短片（零配置一键启用）。",
    zero_config: true,
    default_enabled: false,
    supports_quick_connect: false,
    preset_url: "",
    preset_base_path: "/",
    default_ports: [],
    preset_urls: [],
    enabled: false,
    connected_count: 0,
  },
  {
    id: "iqiyi",
    name: "爱奇艺",
    category: "streaming",
    source_kind: "channel",
    summary: "正版大屏剧场 · 内置扫码登录持久化（4K/杜比自账号直看）+ 全网聚合搜片直达。",
    zero_config: true,
    default_enabled: true,
    supports_quick_connect: false,
    preset_url: "",
    preset_base_path: "/",
    default_ports: [],
    preset_urls: [],
    enabled: true,
    connected_count: 0,
  },
  {
    id: "tencent_video",
    name: "腾讯视频",
    category: "streaming",
    source_kind: "channel",
    summary: "正版大屏剧场 · 支持一键直达追剧单与全网搜片。",
    zero_config: true,
    default_enabled: true,
    supports_quick_connect: false,
    preset_url: "",
    preset_base_path: "/",
    default_ports: [],
    preset_urls: [],
    enabled: true,
    connected_count: 0,
  },
  {
    id: "youku",
    name: "优酷视频",
    category: "streaming",
    source_kind: "channel",
    summary: "正版大屏剧场 · 支持帧享影音与港剧/悬疑剧场一键大屏直达。",
    zero_config: true,
    default_enabled: true,
    supports_quick_connect: false,
    preset_url: "",
    preset_base_path: "/",
    default_ports: [],
    preset_urls: [],
    enabled: true,
    connected_count: 0,
  },
  {
    id: "mgtv",
    name: "芒果TV",
    category: "streaming",
    source_kind: "channel",
    summary: "正版大屏剧场 · 热门综艺与卫视独播剧一键追更。",
    zero_config: true,
    default_enabled: true,
    supports_quick_connect: false,
    preset_url: "",
    preset_base_path: "/",
    default_ports: [],
    preset_urls: [],
    enabled: true,
    connected_count: 0,
  },
  {
    id: "bilibili",
    name: "哔哩哔哩",
    category: "streaming",
    source_kind: "channel",
    summary: "正版大屏剧场 · 番剧、纪录片与 4K/弹幕独立会话持久登录。",
    zero_config: true,
    default_enabled: true,
    supports_quick_connect: false,
    preset_url: "",
    preset_base_path: "/",
    default_ports: [],
    preset_urls: [],
    enabled: true,
    connected_count: 0,
  },
  {
    id: "cctv",
    name: "央视影音",
    category: "streaming",
    source_kind: "channel",
    summary: "正版大屏剧场 · 央视全频道正版直播、体育赛事与纪录片直达。",
    zero_config: true,
    default_enabled: true,
    supports_quick_connect: false,
    preset_url: "",
    preset_base_path: "/",
    default_ports: [],
    preset_urls: [],
    enabled: true,
    connected_count: 0,
  },
  {
    id: "netflix",
    name: "Netflix",
    category: "streaming",
    source_kind: "channel",
    summary: "海外正版剧场 · 4K HDR 全球热剧与电影持久登录大屏直达。",
    zero_config: true,
    default_enabled: true,
    supports_quick_connect: false,
    preset_url: "",
    preset_base_path: "/",
    default_ports: [],
    preset_urls: [],
    enabled: true,
    connected_count: 0,
  },
  {
    id: "youtube",
    name: "YouTube",
    category: "streaming",
    source_kind: "channel",
    summary: "海外 4K 频道 · 纪录片、科技节目与公开高清片源直达。",
    zero_config: true,
    default_enabled: true,
    supports_quick_connect: false,
    preset_url: "",
    preset_base_path: "/",
    default_ports: [],
    preset_urls: [],
    enabled: true,
    connected_count: 0,
  },
  {
    id: "disney_plus",
    name: "Disney+",
    category: "streaming",
    source_kind: "channel",
    summary: "海外正版剧场 · 迪士尼、皮克斯、漫威与星战 IMAX 增强片库直达。",
    zero_config: true,
    default_enabled: true,
    supports_quick_connect: false,
    preset_url: "",
    preset_base_path: "/",
    default_ports: [],
    preset_urls: [],
    enabled: true,
    connected_count: 0,
  },
  {
    id: "apple_tv_plus",
    name: "Apple TV+",
    category: "streaming",
    source_kind: "channel",
    summary: "海外正版剧场 · Apple Originals 科幻悬疑剧集与杜比全景声大屏直看。",
    zero_config: true,
    default_enabled: true,
    supports_quick_connect: false,
    preset_url: "",
    preset_base_path: "/",
    default_ports: [],
    preset_urls: [],
    enabled: true,
    connected_count: 0,
  },
  {
    id: "prime_video",
    name: "Prime Video",
    category: "streaming",
    source_kind: "channel",
    summary: "海外正版剧场 · Amazon MGM 原创剧集与 HDR10+ 院线大片直达。",
    zero_config: true,
    default_enabled: true,
    supports_quick_connect: false,
    preset_url: "",
    preset_base_path: "/",
    default_ports: [],
    preset_urls: [],
    enabled: true,
    connected_count: 0,
  },
  {
    id: "crunchyroll",
    name: "Crunchyroll",
    category: "streaming",
    source_kind: "channel",
    summary: "海外正版番剧 · 全球同步热门动画与剧场版大屏直达。",
    zero_config: true,
    default_enabled: true,
    supports_quick_connect: false,
    preset_url: "",
    preset_base_path: "/",
    default_ports: [],
    preset_urls: [],
    enabled: true,
    connected_count: 0,
  },
  {
    id: "iptv_m3u",
    name: "IPTV / M3U8 直播与点播源",
    category: "open",
    source_kind: "iptv",
    summary: "兼容 Kodi PVR IPTV 列表 · 支持 M3U/M3U8 公开直播台与点播流聚合进海报墙。",
    zero_config: false,
    default_enabled: false,
    supports_quick_connect: false,
    preset_url: "/api/appliance/cinema/demo-iptv.m3u",
    preset_base_path: "/",
    default_ports: [],
    preset_urls: [
      { label: "本机示范直播列表", url: "/api/appliance/cinema/demo-iptv.m3u" },
      { label: "开源免费中文 IPTV (iptv-org CN)", url: "https://iptv-org.github.io/iptv/countries/cn.m3u" },
    ],
    enabled: false,
    connected_count: 0,
  },
  {
    id: "stremio_addon",
    name: "Stremio 开放插件协议 (manifest.json)",
    category: "open",
    source_kind: "stremio",
    summary: "标准 Stremio Addon 协议 · 连接任意合规 manifest.json 插件源汇入目录与选集。",
    zero_config: false,
    default_enabled: false,
    supports_quick_connect: false,
    preset_url: "/api/appliance/cinema/demo-stremio/manifest.json",
    preset_base_path: "/",
    default_ports: [],
    preset_urls: [
      { label: "本机示范 Stremio 插件", url: "/api/appliance/cinema/demo-stremio/manifest.json" },
      { label: "Stremio 官方片单 Cinemeta", url: "https://v3-cinemeta.strem.io/manifest.json" },
    ],
    enabled: false,
    connected_count: 0,
  },
  {
    id: "jellyfin",
    name: "Jellyfin 媒体库",
    category: "server",
    source_kind: "jellyfin",
    summary: "支持 6 位电视快捷配对码（Quick Connect）免输密码。",
    zero_config: false,
    default_enabled: false,
    supports_quick_connect: true,
    preset_url: "http://127.0.0.1:8096",
    preset_base_path: "/",
    default_ports: [8096],
    preset_urls: [{ label: "本机默认 :8096", url: "http://127.0.0.1:8096" }],
    enabled: false,
    connected_count: 0,
  },
  {
    id: "emby",
    name: "Emby 媒体库",
    category: "server",
    source_kind: "emby",
    summary: "直连家庭 Emby 影音服务器与字幕流。",
    zero_config: false,
    default_enabled: false,
    supports_quick_connect: false,
    preset_url: "http://127.0.0.1:8096",
    preset_base_path: "/",
    default_ports: [8096],
    preset_urls: [{ label: "本机默认 :8096", url: "http://127.0.0.1:8096" }],
    enabled: false,
    connected_count: 0,
  },
  {
    id: "nas_media",
    name: "飞牛 / 群晖 / 极空间 / 威联通 NAS",
    category: "server",
    source_kind: "webdav",
    summary: "针对主流国产与家用 NAS 的 WebDAV 快捷模板（5005 / 5244 / 5050 一键选地址）。",
    zero_config: false,
    default_enabled: false,
    supports_quick_connect: false,
    preset_url: "http://127.0.0.1:5005",
    preset_base_path: "/video",
    default_ports: [5005, 5006, 5244, 5050],
    preset_urls: [
      { label: "群晖 / 通用 WebDAV :5005", url: "http://127.0.0.1:5005" },
      { label: "飞牛 fnOS Alist :5244", url: "http://127.0.0.1:5244" },
      { label: "极空间 / 绿联 WebDAV :5050", url: "http://127.0.0.1:5050" },
    ],
    enabled: false,
    connected_count: 0,
  },
  {
    id: "alist",
    name: "Alist / OpenList 全网盘聚合",
    category: "cloud",
    source_kind: "webdav",
    summary: "一键挂载本机或 NAS 上的 Alist，串流多网盘片源。",
    zero_config: false,
    default_enabled: false,
    supports_quick_connect: false,
    preset_url: "http://127.0.0.1:5244",
    preset_base_path: "/dav",
    default_ports: [5244],
    preset_urls: [{ label: "本机 Alist :5244", url: "http://127.0.0.1:5244" }],
    enabled: false,
    connected_count: 0,
  },
  {
    id: "aliyun_pan",
    name: "阿里云盘（Alist WebDAV）",
    category: "cloud",
    source_kind: "webdav",
    summary: "预填 /dav/阿里云盘 挂载目录，免手输路径。",
    zero_config: false,
    default_enabled: false,
    supports_quick_connect: false,
    preset_url: "http://127.0.0.1:5244",
    preset_base_path: "/dav/阿里云盘",
    default_ports: [5244],
    preset_urls: [{ label: "Alist 阿里云盘默认", url: "http://127.0.0.1:5244" }],
    enabled: false,
    connected_count: 0,
  },
  {
    id: "quark_pan",
    name: "夸克网盘（Alist WebDAV）",
    category: "cloud",
    source_kind: "webdav",
    summary: "预填 /dav/夸克网盘 挂载目录，适合大屏追剧。",
    zero_config: false,
    default_enabled: false,
    supports_quick_connect: false,
    preset_url: "http://127.0.0.1:5244",
    preset_base_path: "/dav/夸克网盘",
    default_ports: [5244],
    preset_urls: [{ label: "Alist 夸克网盘默认", url: "http://127.0.0.1:5244" }],
    enabled: false,
    connected_count: 0,
  },
  {
    id: "pan_115",
    name: "115 网盘（Alist WebDAV）",
    category: "cloud",
    source_kind: "webdav",
    summary: "预填 /dav/115 挂载目录，一键聚合云端影音库。",
    zero_config: false,
    default_enabled: false,
    supports_quick_connect: false,
    preset_url: "http://127.0.0.1:5244",
    preset_base_path: "/dav/115",
    default_ports: [5244],
    preset_urls: [{ label: "Alist 115 默认", url: "http://127.0.0.1:5244" }],
    enabled: false,
    connected_count: 0,
  },
  {
    id: "pan_123",
    name: "123 云盘（Alist WebDAV）",
    category: "cloud",
    source_kind: "webdav",
    summary: "预填 /dav/123云盘 挂载目录，直连 4K 高码率影音原盘。",
    zero_config: false,
    default_enabled: false,
    supports_quick_connect: false,
    preset_url: "http://127.0.0.1:5244",
    preset_base_path: "/dav/123云盘",
    default_ports: [5244],
    preset_urls: [{ label: "Alist 123云盘默认", url: "http://127.0.0.1:5244" }],
    enabled: false,
    connected_count: 0,
  },
  {
    id: "pikpak",
    name: "PikPak 海外云盘（Alist WebDAV）",
    category: "cloud",
    source_kind: "webdav",
    summary: "海外热门云盘聚合 · 预填 /dav/PikPak 挂载目录，海外影片原画串流。",
    zero_config: false,
    default_enabled: false,
    supports_quick_connect: false,
    preset_url: "http://127.0.0.1:5244",
    preset_base_path: "/dav/PikPak",
    default_ports: [5244],
    preset_urls: [{ label: "Alist PikPak 默认", url: "http://127.0.0.1:5244" }],
    enabled: false,
    connected_count: 0,
  },
  {
    id: "google_drive",
    name: "Google Drive 海外云盘（Alist WebDAV）",
    category: "cloud",
    source_kind: "webdav",
    summary: "海外云盘挂载 · 预填 /dav/GoogleDrive 挂载目录，直连海外个人片库。",
    zero_config: false,
    default_enabled: false,
    supports_quick_connect: false,
    preset_url: "http://127.0.0.1:5244",
    preset_base_path: "/dav/GoogleDrive",
    default_ports: [5244],
    preset_urls: [{ label: "Alist GoogleDrive 默认", url: "http://127.0.0.1:5244" }],
    enabled: false,
    connected_count: 0,
  },
  {
    id: "onedrive",
    name: "OneDrive 海外云盘（Alist WebDAV）",
    category: "cloud",
    source_kind: "webdav",
    summary: "海外云盘挂载 · 预填 /dav/OneDrive 挂载目录，兼容微软个人/世纪互联云盘。",
    zero_config: false,
    default_enabled: false,
    supports_quick_connect: false,
    preset_url: "http://127.0.0.1:5244",
    preset_base_path: "/dav/OneDrive",
    default_ports: [5244],
    preset_urls: [{ label: "Alist OneDrive 默认", url: "http://127.0.0.1:5244" }],
    enabled: false,
    connected_count: 0,
  },
  {
    id: "tvmaze_scraper",
    name: "全能免 Key 自动刮削（Cinemeta + Bangumi + TVMaze）",
    category: "scraper",
    source_kind: "plugin",
    summary: "无需任何 API Key · 自动识别电影、剧集与动漫，补全高清真海报、横版剧照、中文简介与评分。",
    zero_config: true,
    default_enabled: true,
    supports_quick_connect: false,
    preset_url: "",
    preset_base_path: "/",
    default_ports: [],
    preset_urls: [],
    enabled: true,
    connected_count: 0,
  },
  {
    id: "tmdb_scraper",
    name: "TMDB 高清电影与中文刮削",
    category: "scraper",
    source_kind: "plugin",
    summary: "可选增强 · 个人免费注册 TMDB 即可申请 Key；支持 v3 API Key 与 v4 读访问令牌 (Bearer)，优先获取中文简介与 4K 剧照。",
    zero_config: false,
    default_enabled: false,
    supports_quick_connect: false,
    preset_url: "",
    preset_base_path: "/",
    default_ports: [],
    preset_urls: [],
    enabled: false,
    connected_count: 0,
  },
];

const TMDB_API_SETTINGS_URL = "https://www.themoviedb.org/settings/api";
const TMDB_SIGNUP_URL = "https://www.themoviedb.org/signup";
const TMDB_DOCS_URL = "https://developer.themoviedb.org/docs/getting-started";

function openExternalUrl(url: string) {
  if (typeof window !== "undefined" && window.echo?.isElectron && window.echo.app?.openExternal) {
    void window.echo.app.openExternal(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

function PluginIcon({ category }: { category: CinemaPluginCategory }) {
  if (category === "streaming") return <Tv size={18} />;
  if (category === "instant") return <Sparkles size={18} />;
  if (category === "server") return <Server size={18} />;
  if (category === "cloud") return <Cloud size={18} />;
  if (category === "open") return <Globe size={18} />;
  return <Wand2 size={18} />;
}

function resolveManualSourceKind(kind: CinemaSourcePlugin["source_kind"]): CinemaSourceInput["kind"] {
  if (kind === "emby" || kind === "jellyfin" || kind === "iptv" || kind === "stremio") {
    return kind;
  }
  return "webdav";
}

export type CinemaHubTab = "all" | "discover" | "plugins" | "sources" | "scraper";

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
  const [category, setCategory] = useState<"all" | CinemaPluginCategory>(
    initialCategory ?? "all",
  );
  const [activePlugin, setActivePlugin] = useState<CinemaSourcePlugin | null>(null);
  const [selectedUrl, setSelectedUrl] = useState("");
  const [selectedPath, setSelectedPath] = useState("/");
  const [showManual, setShowManual] = useState(false);
  const [showTmdbConfig, setShowTmdbConfig] = useState(initialFocusTmdb);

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

  const [manualName, setManualName] = useState("");
  const [manualUser, setManualUser] = useState("");
  const [manualPassword, setManualPassword] = useState("");
  const [manualApiKey, setManualApiKey] = useState("");
  const [tmdbKey, setTmdbKey] = useState("");
  const [tmdbTestNote, setTmdbTestNote] = useState<string | null>(null);

  const [quickCode, setQuickCode] = useState<{
    url: string;
    secret: string;
    code: string;
    name: string;
  } | null>(null);

  const [confirm, setConfirm] = useState<{
    title: string;
    text: string;
    run: () => Promise<unknown>;
  } | null>(null);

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
    const timer = window.setInterval(async () => {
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
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [quickCode]);

  const plugins = pluginsQuery.data ?? FALLBACK_PLUGINS;
  const discoveredServers = discoveryQuery.data?.servers ?? [];
  const discoveredFolders = discoveryQuery.data?.folders ?? [];
  const savedSources = sourcesQuery.data ?? [];

  const filteredPlugins = useMemo(
    () =>
      category === "all"
        ? plugins
        : plugins.filter((p) => p.category === category),
    [plugins, category],
  );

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
    void action.run(async () => {
      await saveCinemaSource({
        name: srv.name,
        kind: srv.kind,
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

  const handlePasteTmdbKey = async () => {
    try {
      const raw = await navigator.clipboard?.readText?.();
      if (!raw || !raw.trim()) {
        setTmdbTestNote("剪贴板为空，请先从 TMDB 页面复制 API Key 或读访问令牌");
        return;
      }
      const cleaned = raw.trim().replace(/^bearer\s+/i, "").trim();
      setTmdbKey(cleaned);
      setTmdbTestNote("已从剪贴板粘贴 Key，可先点击「测试 Key 有效性」再保存");
    } catch {
      setTmdbTestNote("当前环境不支持自动读取剪贴板，请使用快捷键粘贴");
    }
  };

  return (
    <div className="tv-cinema-hub">
      <div className="tv-hub-tabs" role="tablist" aria-label="来源中心视图">
        {(
          [
            { id: "all", label: "总览" },
            { id: "discover", label: "局域网发现" },
            { id: "plugins", label: "插件市场" },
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
            role="tab"
            aria-selected={hubTab === tab.id}
            onClick={() => setHubTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 1. LAN & Host Auto Discovery */}
      {(hubTab === "all" || hubTab === "discover") && (
      <div className="tv-setting-card">
        <div className="tv-cinema-section-head" style={{ marginTop: 0 }}>
          <div>
            <h3>局域网与本机发现</h3>
            <p className="tv-setting-hint">
              自动探测本机与局域网内的 Jellyfin、Emby、Alist 网盘、Plex 与本地影片文件夹，免手动输 IP。
            </p>
          </div>
          <button
            type="button"
            data-tv-focus
            disabled={discoveryQuery.isFetching}
            onClick={() => void discoveryQuery.refetch()}
          >
            <Radar size={15} />
            {discoveryQuery.isFetching ? "扫描中..." : "重新扫描"}
          </button>
        </div>

        {discoveredServers.length > 0 ? (
          <div className="tv-discovery-strip">
            {discoveredServers.map((srv) => (
              <div key={srv.id} className="tv-discovery-card">
                <div className="tv-discovery-meta">
                  <strong>{srv.name}</strong>
                  <span>
                    {srv.kind.toUpperCase()} · {srv.url} · {srv.via}
                  </span>
                </div>
                <div className="tv-cinema-actions" style={{ marginTop: 0 }}>
                  {srv.supports_quick_connect && (
                    <button
                      type="button"
                      data-tv-focus
                      disabled={action.busy}
                      onClick={() => handleStartQuickConnect(srv.url, srv.name)}
                    >
                      <QrCode size={14} /> 6 位码配对
                    </button>
                  )}
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-primary"
                    disabled={action.busy}
                    onClick={() => handleConnectDiscovered(srv)}
                  >
                    一键接入
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="tv-setting-hint" style={{ margin: "0.4em 0" }}>
            {discoveryQuery.isFetching
              ? "正在探测局域网 Jellyfin / Emby / Alist 服务…"
              : "暂未探测到运行中的局域网媒体服务；你可以直接从下方「一键启用插件来源」选择预设网盘或开源影院。"}
          </p>
        )}

        {discoveredFolders.length > 0 && (
          <div className="tv-chip-row" style={{ marginTop: "0.75em" }}>
            <span className="tv-setting-hint" style={{ display: "inline-flex", alignItems: "center", gap: "0.35em" }}>
              <FolderSearch size={14} /> 已识别视频目录：
            </span>
            {discoveredFolders.map((folder) => (
              <span key={folder.path} className="tv-cinema-badge">
                <HardDrive size={12} style={{ marginRight: "0.3em" }} />
                {folder.label}（{folder.video_count} 部）
              </span>
            ))}
          </div>
        )}
      </div>
      )}

      {/* 2. Quick Connect Pairing Banner if active */}
      {(hubTab === "all" || hubTab === "discover" || hubTab === "plugins") && quickCode && (
        <div className="tv-setting-card tv-quick-connect-panel" role="status">
          <div className="tv-cinema-section-head" style={{ marginTop: 0 }}>
            <div>
              <h3>Jellyfin 电视快捷配对（免输密码）</h3>
              <p className="tv-setting-hint">
                请在手机或网页打开 {quickCode.url} 的「控制面板 → 快捷连接」，输入以下 6 位配对码：
              </p>
            </div>
            <span className="tv-quick-code-badge" aria-label="电视配对码">
              {quickCode.code}
            </span>
          </div>
          <div className="tv-cinema-actions">
            <button
              type="button"
              data-tv-focus
              disabled={action.busy}
              onClick={() =>
                void action.run(async () => {
                  const res = await pollJellyfinQuickConnect(
                    quickCode.url,
                    quickCode.secret,
                    quickCode.name,
                  );
                  if (!res.authenticated) {
                    throw new Error("尚未在 Jellyfin 客户端确认此配对码，请确认后再试");
                  }
                  setQuickCode(null);
                  setActivePlugin(null);
                  refreshAll();
                }, "Jellyfin 配对成功并已接入影视库")
              }
            >
              我已确认，立即完成
            </button>
            <button type="button" data-tv-focus onClick={() => setQuickCode(null)}>
              取消配对
            </button>
          </div>
        </div>
      )}

      {/* 3. Inline Zero-Typing Preset Panel for selected server/cloud plugin */}
      {(hubTab === "all" || hubTab === "plugins") && activePlugin && (
        <div
          className="tv-setting-card tv-quick-connect-panel"
          role="region"
          aria-label={`快捷接入 ${activePlugin.name}`}
        >
          <div className="tv-cinema-section-head" style={{ marginTop: 0 }}>
            <div>
              <h3>快捷接入：{activePlugin.name}</h3>
              <p className="tv-setting-hint">{activePlugin.summary}</p>
            </div>
            <button
              type="button"
              data-tv-focus
              aria-label="收起快捷接入"
              onClick={() => setActivePlugin(null)}
            >
              <X size={15} /> 收起
            </button>
          </div>

          <div style={{ marginTop: "0.6em" }}>
            <div className="tv-setting-hint" style={{ marginBottom: "0.45em" }}>
              点选常用或已发现地址（无需遥控器输入）：
            </div>
            <div className="tv-chip-row">
              {discoveredServers
                .filter(
                  (s) =>
                    s.kind === activePlugin.source_kind ||
                    (activePlugin.category === "cloud" && s.kind === "webdav"),
                )
                .map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    data-tv-focus
                    aria-pressed={selectedUrl === s.url}
                    onClick={() => setSelectedUrl(s.url)}
                  >
                    已发现 · {s.name} ({s.url})
                  </button>
                ))}
              {activePlugin.preset_urls.map((preset) => (
                <button
                  key={preset.url}
                  type="button"
                  data-tv-focus
                  aria-pressed={selectedUrl === preset.url}
                  onClick={() => setSelectedUrl(preset.url)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <p className="tv-setting-hint" style={{ marginTop: "0.5em" }}>
              当前选用：{selectedUrl || "未选择"}
              {activePlugin.source_kind !== "iptv" && activePlugin.source_kind !== "stremio"
                ? ` · 挂载目录：${selectedPath}`
                : ""}
            </p>
          </div>

          <div className="tv-cinema-actions">
            {activePlugin.supports_quick_connect && (
              <button
                type="button"
                data-tv-focus
                disabled={action.busy || !selectedUrl.trim()}
                onClick={() => handleStartQuickConnect(selectedUrl, activePlugin.name)}
              >
                <QrCode size={15} /> 获取 6 位电视配对码（免输密码）
              </button>
            )}
            <button
              type="button"
              data-tv-focus
              className="tv-primary"
              disabled={action.busy || !selectedUrl.trim()}
              onClick={handlePluginConnect}
            >
              一键连接并启用
            </button>
            <button
              type="button"
              data-tv-focus
              aria-expanded={showManual}
              onClick={() => setShowManual((prev) => !prev)}
            >
              手动填写地址与账号（高级）
            </button>
          </div>

          {showManual && (
            <div style={{ marginTop: "0.9em" }}>
              <div className="tv-cinema-form-grid">
                <TVTextField
                  label="来源名称"
                  value={manualName}
                  onChange={setManualName}
                  placeholder={activePlugin.name}
                />
                <TVTextField
                  label={
                    activePlugin.source_kind === "iptv"
                      ? "M3U / M3U8 订阅地址"
                      : activePlugin.source_kind === "stremio"
                        ? "Manifest JSON 地址"
                        : "服务器地址"
                  }
                  value={selectedUrl}
                  onChange={setSelectedUrl}
                  placeholder={
                    activePlugin.source_kind === "iptv"
                      ? "https://example.com/live.m3u8"
                      : activePlugin.source_kind === "stremio"
                        ? "https://example.com/manifest.json"
                        : activePlugin.preset_url || "http://192.168.1.20:8096"
                  }
                />
                {activePlugin.source_kind !== "iptv" &&
                  activePlugin.source_kind !== "stremio" && (
                    <>
                      <TVTextField
                        label="挂载路径"
                        value={selectedPath}
                        onChange={setSelectedPath}
                        placeholder="/dav"
                      />
                      <TVTextField
                        label="用户名（可选）"
                        value={manualUser}
                        onChange={setManualUser}
                        placeholder="用户名"
                      />
                      <TVTextField
                        label="密码（可选）"
                        value={manualPassword}
                        onChange={setManualPassword}
                        placeholder="密码"
                        secret
                      />
                      <TVTextField
                        label="API Key（可选）"
                        value={manualApiKey}
                        onChange={setManualApiKey}
                        placeholder="API Key"
                      />
                    </>
                  )}
              </div>
              <div className="tv-cinema-actions">
                <button
                  type="button"
                  data-tv-focus
                  disabled={action.busy || !selectedUrl.trim()}
                  onClick={() =>
                    void action.run(async () => {
                      await testCinemaSource({
                        name: manualName.trim() || activePlugin.name,
                        kind: resolveManualSourceKind(activePlugin.source_kind),
                        url: selectedUrl.trim(),
                        username: manualUser.trim(),
                        password: manualPassword,
                        api_key: manualApiKey.trim(),
                        base_path: selectedPath.trim() || "/",
                      });
                    }, "媒体服务器连接测试成功")
                  }
                >
                  测试连接
                </button>
                <button
                  type="button"
                  data-tv-focus
                  disabled={action.busy || !selectedUrl.trim()}
                  onClick={() =>
                    void action.run(async () => {
                      await saveCinemaSource({
                        name: manualName.trim() || activePlugin.name,
                        kind: resolveManualSourceKind(activePlugin.source_kind),
                        url: selectedUrl.trim(),
                        username: manualUser.trim(),
                        password: manualPassword,
                        api_key: manualApiKey.trim(),
                        base_path: selectedPath.trim() || "/",
                        verify: true,
                      });
                      setActivePlugin(null);
                      refreshAll();
                    }, "已保存并连接到影视库")
                  }
                >
                  保存并启用来源
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. Selectable Plugin Source Catalog */}
      {(hubTab === "all" || hubTab === "plugins") && (
      <div className="tv-setting-card">
        <h3>一键启用插件来源</h3>
        <p className="tv-setting-hint">
          挑选开源示范影院、Emby/Jellyfin 服务器、Alist 各大网盘与免 Key 海报刮削插件，点击即用。
        </p>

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
            </button>
          ))}
        </div>

        <div className="tv-plugin-grid">
          {filteredPlugins.map((plugin) => (
            <div
              key={plugin.id}
              className="tv-plugin-card"
              data-enabled={plugin.enabled ? "true" : undefined}
            >
              <div className="tv-plugin-card-head">
                <span className="tv-plugin-icon">
                  <PluginIcon category={plugin.category} />
                </span>
                <div>
                  <strong>{plugin.name}</strong>
                  <div className="tv-setting-hint">
                    {plugin.zero_config
                      ? "零配置插件"
                      : plugin.preset_base_path !== "/"
                        ? `预设目录 ${plugin.preset_base_path}`
                        : plugin.supports_quick_connect
                          ? "支持 6 位电视配对"
                          : "一键预设接入"}
                  </div>
                </div>
              </div>
              <p className="tv-plugin-summary">{plugin.summary}</p>
              <div className="tv-plugin-card-foot">
                {plugin.id === "tmdb_scraper" ? (
                  <>
                    <button
                      type="button"
                      data-tv-focus
                      onClick={() => openExternalUrl(TMDB_API_SETTINGS_URL)}
                    >
                      <ExternalLink size={14} /> 申请个人 Key
                    </button>
                    <button
                      type="button"
                      data-tv-focus
                      className={scraperQuery.data?.scraper?.has_tmdb_api_key ? undefined : "tv-primary"}
                      onClick={openTmdbConfigPanel}
                    >
                      <KeyRound size={14} />
                      {scraperQuery.data?.scraper?.has_tmdb_api_key ? "管理 TMDB Key" : "填写 Key"}
                    </button>
                  </>
                ) : plugin.zero_config ? (
                  <button
                    type="button"
                    data-tv-focus
                    className={plugin.enabled ? undefined : "tv-primary"}
                    disabled={action.busy}
                    onClick={() => handleOneClickZeroConfig(plugin)}
                  >
                    {plugin.enabled ? (
                      <>
                        <CheckCircle2 size={14} /> 已启用（点击关闭）
                      </>
                    ) : (
                      "一键启用"
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    data-tv-focus
                    onClick={() => openPluginConnectPanel(plugin)}
                  >
                    {plugin.connected_count > 0
                      ? `已接入 (${plugin.connected_count}) · 添加`
                      : "选择接入"}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
      )}

      {/* 5. Active Connected Sources */}
      {(hubTab === "all" ? savedSources.length > 0 : hubTab === "sources") && (
        <div className="tv-setting-card">
          <h3>已接入的媒体来源</h3>
          {savedSources.length === 0 ? (
            <p className="tv-setting-hint" style={{ margin: "0.4em 0" }}>
              暂未连接外部媒体来源；可在「插件市场」或「局域网发现」中一键接入。
            </p>
          ) : (
            <div className="tv-cinema-source-list">
              {savedSources.map((src) => (
                <div key={src.id} className="tv-cinema-source-row">
                  <div>
                    <strong>{src.name}</strong>
                    <div className="tv-setting-hint">
                      {src.kind.toUpperCase()} · {src.url}
                      {src.base_path && src.base_path !== "/" ? ` (${src.base_path})` : ""}
                      {src.last_error ? ` · 错误：${src.last_error}` : ""}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-tv-focus
                    disabled={action.busy}
                    onClick={() =>
                      setConfirm({
                        title: `移除“${src.name}”`,
                        text: "仅解除电视影院聚合，不会删除远程服务器中的任何影片文件。",
                        run: async () => {
                          await deleteCinemaSource(src.id);
                          refreshAll();
                        },
                      })
                    }
                  >
                    <Trash2 size={14} /> 移除来源
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 6. Scraper card (Zero-key auto-scrape + optional TMDB key) */}
      {(hubTab === "all" || hubTab === "scraper") && (
      <div ref={tmdbSectionRef} className="tv-setting-card">
        <h3>自动海报刮削（Cinemeta + Bangumi + TVMaze 免 Key · TMDB 可选）</h3>
        <p className="tv-setting-hint">
          无需任何 API Key · 新增本地或网盘影片后将自动识别电影/剧集并缓存高清真海报；
          {scraperQuery.data?.scraper?.has_tmdb_api_key
            ? `已额外配置 TMDB API Key（${scraperQuery.data.scraper.tmdb_api_key_masked}）。`
            : "如需 TMDB 中文专库支持，也可个人免费申请后一键接入。"}
          {scraperQuery.data
            ? scraperQuery.data.ffmpeg_available
              ? " · 已检测到 ffmpeg（支持 MKV 兼容转码）"
              : ""
            : ""}
        </p>
        <div className="tv-cinema-actions">
          <button
            type="button"
            data-tv-focus
            disabled={action.busy}
            onClick={() =>
              void action.run(async () => {
                const res = await triggerCinemaScrape({ force: false });
                if (!res.ok && res.error) throw new Error(res.error);
                refreshAll();
              }, "全库海报与元数据刮削完成")
            }
          >
            <Film size={15} /> 立即刮削全库海报
          </button>
          <button
            type="button"
            data-tv-focus
            disabled={action.busy}
            onClick={() => {
              const nextAuto = !(scraperQuery.data?.scraper?.auto_scrape ?? true);
              void action.run(async () => {
                await saveCinemaScraper({ auto_scrape: nextAuto, enabled: true });
                refreshAll();
              }, nextAuto ? "已开启入库自动刮削" : "已暂停自动刮削（仍可手动刮削）");
            }}
          >
            <Wand2 size={15} />
            {(scraperQuery.data?.scraper?.auto_scrape ?? true)
              ? "已开启自动刮削（点击关闭）"
              : "开启入库自动刮削"}
          </button>
          <button
            type="button"
            data-tv-focus
            onClick={() => openExternalUrl(TMDB_API_SETTINGS_URL)}
          >
            <ExternalLink size={15} /> 免费申请 TMDB Key
          </button>
          <button
            type="button"
            data-tv-focus
            aria-expanded={showTmdbConfig}
            onClick={() => setShowTmdbConfig((prev) => !prev)}
          >
            <KeyRound size={15} /> 配置 TMDB 高清刮削 Key（可选）
          </button>
        </div>
        {showTmdbConfig && (
          <div className="tv-tmdb-guide" role="region" aria-label="TMDB 个人 Key 申请与配置指南">
            <div className="tv-tmdb-guide-head">
              <strong>TMDB 个人 Key 免费申请指南（3 步生效 · 支持 v3 API Key 与 v4 读访问令牌）</strong>
              <div className="tv-chip-row">
                <button
                  type="button"
                  data-tv-focus
                  className="tv-primary"
                  onClick={() => openExternalUrl(TMDB_API_SETTINGS_URL)}
                >
                  <ExternalLink size={14} /> 直达 TMDB API 申请页
                </button>
                <button
                  type="button"
                  data-tv-focus
                  onClick={() => openExternalUrl(TMDB_SIGNUP_URL)}
                >
                  <ExternalLink size={14} /> 注册免费 TMDB 账号
                </button>
                <button
                  type="button"
                  data-tv-focus
                  onClick={() => openExternalUrl(TMDB_DOCS_URL)}
                >
                  <ExternalLink size={14} /> 官方申请文档
                </button>
              </div>
            </div>
            <ol className="tv-tmdb-steps">
              <li>
                点击上方<strong>「注册免费 TMDB 账号」</strong>完成邮箱验证并登录，然后点击<strong>「直达 TMDB API 申请页」</strong>进入 Create 页面。
              </li>
              <li>
                类型选择 <strong>Developer</strong>（个人非商业用途免费），应用名称可填 <code>ECHO TV</code>、应用 URL 填 <code>http://localhost</code>，同意条款提交即可即时下发。
              </li>
              <li>
                复制页面中的 <strong>API Key (v3 auth)</strong> 或 <strong>API Read Access Token (v4 读访问令牌)</strong>，粘贴到下方输入框即可测试并保存。
              </li>
            </ol>
            <div className="tv-tmdb-input-row">
              <TVTextField
                label="TMDB API Key"
                value={tmdbKey}
                onChange={(next) => {
                  setTmdbKey(next);
                  setTmdbTestNote(null);
                }}
                placeholder="粘贴 v3 API Key 或 v4 Bearer 令牌"
                secret
              />
              <button
                type="button"
                data-tv-focus
                onClick={() => void handlePasteTmdbKey()}
              >
                <ClipboardPaste size={15} /> 从剪贴板粘贴
              </button>
            </div>
            <p className="tv-setting-hint" style={{ margin: "0.45em 0 0.7em" }}>
              同时支持 v3 API Key 与 v4 Bearer 读访问令牌；保存后将自动优先获取 TMDB 中文简介、4K 背景剧照与完整演职员表。
            </p>
            <div className="tv-cinema-actions">
              <button
                type="button"
                data-tv-focus
                disabled={
                  action.busy || (!tmdbKey.trim() && !scraperQuery.data?.scraper?.has_tmdb_api_key)
                }
                onClick={() => {
                  setTmdbTestNote(null);
                  void action.run(async () => {
                    const res = await testCinemaTmdbKey(tmdbKey.trim() || undefined);
                    setTmdbTestNote(res.message || "TMDB Key 验证通过，可用作高清中文海报刮削源");
                  }, "TMDB Key 验证通过");
                }}
              >
                <CheckCircle2 size={15} /> 测试 Key 有效性
              </button>
              <button
                type="button"
                data-tv-focus
                className="tv-primary"
                disabled={action.busy || !tmdbKey.trim()}
                onClick={() => {
                  setTmdbTestNote(null);
                  void action.run(async () => {
                    await saveCinemaScraper({ tmdb_api_key: tmdbKey.trim(), enabled: true });
                    setTmdbKey("");
                    refreshAll();
                  }, "TMDB 设置已保存");
                }}
              >
                保存 TMDB 设置
              </button>
              {scraperQuery.data?.scraper?.has_tmdb_api_key && (
                <button
                  type="button"
                  data-tv-focus
                  disabled={action.busy}
                  onClick={() => {
                    setTmdbTestNote(null);
                    void action.run(async () => {
                      await saveCinemaScraper({ clear_tmdb_api_key: true });
                      refreshAll();
                    }, "已清除保存的 TMDB Key（恢复纯免 Key 刮削）");
                  }}
                >
                  <Trash2 size={14} /> 清除已保存 Key
                </button>
              )}
            </div>
            {tmdbTestNote && (
              <p className="tv-setting-hint" role="status" style={{ marginTop: "0.55em", color: "#9dd7ff" }}>
                {tmdbTestNote}
              </p>
            )}
          </div>
        )}
      </div>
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
            marginBottom: "1em",
          }}
        >
          <div>
            <h2 style={{ margin: 0 }}>影视来源插件中心</h2>
            <p className="tv-setting-hint" style={{ margin: "0.25em 0 0" }}>
              一键发现与接入海内外流媒体、NAS/网盘聚合与开源 4K 影院片源，免手动繁琐输入。
            </p>
          </div>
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
