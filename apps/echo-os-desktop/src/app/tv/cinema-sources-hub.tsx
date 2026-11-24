import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  Film,
  FolderSearch,
  Globe,
  HardDrive,
  Heart,
  KeyRound,
  Palette,
  PlusCircle,
  QrCode,
  Radar,
  Server,
  Share2,
  Sparkles,
  Trash2,
  Tv,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { currentActorId } from "@/core/auth/api";
import {
  buildPluginShareManifest,
  createCustomCinemaPlugin,
  decodeCinemaPluginShareCode,
  deleteCinemaSource,
  deleteCustomCinemaPlugin,
  discoverCinemaSources,
  encodeCinemaPluginShareCode,
  fetchCinemaPlugins,
  fetchCinemaScraper,
  importCinemaPlugin,
  initiateJellyfinQuickConnect,
  listCinemaSources,
  pollJellyfinQuickConnect,
  resolveCinemaUrl,
  saveCinemaScraper,
  saveCinemaSource,
  testCinemaSource,
  testCinemaTmdbKey,
  toggleCinemaPlugin,
  toggleCinemaPluginStar,
  triggerCinemaScrape,
  type CinemaCustomPluginInput,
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

type PluginFilterCategory = "all" | CinemaPluginCategory | "community";

const CATEGORY_TABS: Array<{ id: PluginFilterCategory; label: string }> = [
  { id: "all", label: "全部插件" },
  { id: "streaming", label: "正版流媒体" },
  { id: "instant", label: "即点即看" },
  { id: "server", label: "NAS / 媒体库" },
  { id: "cloud", label: "网盘 / 海外云盘" },
  { id: "open", label: "开放协议源" },
  { id: "scraper", label: "海报刮削" },
  { id: "community", label: "社区与自制" },
];

const ACCENT_SWATCHES = [
  "#38bdf8",
  "#8b5cf6",
  "#22c55e",
  "#f59e0b",
  "#ec4899",
  "#e50914",
  "#14b8a6",
  "#6366f1",
] as const;

const STUDIO_TEMPLATES: Array<{
  kind: CinemaCustomPluginInput["source_kind"];
  label: string;
  desc: string;
  badge: string;
  accent: string;
}> = [
  { kind: "channel", label: "流媒体大屏频道", desc: "自建/海外视频网站大屏入口", badge: "大屏剧场", accent: "#e50914" },
  { kind: "iptv", label: "IPTV 直播订阅包", desc: "M3U / M3U8 直播电视频道列表", badge: "IPTV 直播", accent: "#38bdf8" },
  { kind: "stremio", label: "Stremio 开放片单", desc: "manifest.json 开放影视扩展", badge: "Stremio", accent: "#8b5cf6" },
  { kind: "webdav", label: "网盘 / NAS 挂载", desc: "Alist / 飞牛 / 群晖 WebDAV", badge: "云盘挂载", accent: "#0ea5e9" },
  { kind: "jellyfin", label: "Jellyfin / Emby 预设", desc: "家庭媒体服务器快捷模板", badge: "媒体库", accent: "#7c3aed" },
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

function getPluginAccent(plugin: Partial<CinemaSourcePlugin>): string {
  if (plugin.accent && /^#[0-9a-fA-F]{6}$/.test(plugin.accent)) return plugin.accent;
  if (plugin.category === "streaming") return "#e50914";
  if (plugin.category === "cloud") return "#0ea5e9";
  if (plugin.category === "server") return "#7c3aed";
  if (plugin.category === "open") return "#38bdf8";
  if (plugin.category === "instant") return "#a855f7";
  return "#14b8a6";
}

function originBadgeText(plugin: Partial<CinemaSourcePlugin>): string {
  if (plugin.is_custom && plugin.community_origin === "custom") return "我的创作";
  if (plugin.community_origin === "community" || plugin.is_custom) return "社区插件";
  return "官方认证";
}

function PluginShelfRow({
  title,
  subtitle,
  count,
  onSeeAll,
  children,
}: {
  title: string;
  subtitle: string;
  count: number;
  onSeeAll: () => void;
  children: ReactNode;
}) {
  const trackRef = useRef<HTMLDivElement>(null);

  const scrollByDirection = (direction: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    if (typeof el.scrollBy === "function") {
      el.scrollBy({ left: direction * 640, behavior: "smooth" });
    } else {
      el.scrollLeft += direction * 640;
    }
  };

  return (
    <section className="tv-plugin-shelf" aria-label={title}>
      <div className="tv-plugin-shelf-head">
        <div className="tv-plugin-shelf-title-wrap">
          <div className="tv-plugin-shelf-title-row">
            <h4 className="tv-plugin-shelf-title">{title}</h4>
            <span className="tv-cinema-badge tv-shelf-count-badge" aria-hidden="true">
              {count}
            </span>
          </div>
          <p className="tv-plugin-shelf-sub">{subtitle}</p>
        </div>
        <div className="tv-plugin-shelf-controls">
          <button
            type="button"
            data-tv-focus
            className="tv-shelf-arrow-btn"
            aria-label={`${title} 向左滚动`}
            onClick={() => scrollByDirection(-1)}
          >
            <ChevronLeft size={15} />
          </button>
          <button
            type="button"
            data-tv-focus
            className="tv-shelf-arrow-btn"
            aria-label={`${title} 向右滚动`}
            onClick={() => scrollByDirection(1)}
          >
            <ChevronRight size={15} />
          </button>
          <button
            type="button"
            data-tv-focus
            className="tv-shelf-more-btn"
            aria-label={`展开全部 ${title}`}
            onClick={onSeeAll}
          >
            展开全部
          </button>
        </div>
      </div>
      <div ref={trackRef} className="tv-plugin-shelf-track">
        {children}
      </div>
    </section>
  );
}

function downloadPluginJsonFile(plugin: Partial<CinemaSourcePlugin>) {
  const manifest = buildPluginShareManifest(plugin);
  const blob = new Blob([JSON.stringify(manifest, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${(manifest.name || "echo-cinema-plugin").replace(/[^\w\u4e00-\u9fff-]+/g, "-")}.echo-plugin.json`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type CinemaHubTab =
  | "all"
  | "plugins"
  | "studio"
  | "share"
  | "discover"
  | "sources"
  | "scraper";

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
  const importFileRef = useRef<HTMLInputElement>(null);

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

  // Maker Studio state
  const [studioKind, setStudioKind] = useState<CinemaCustomPluginInput["source_kind"]>("channel");
  const [studioName, setStudioName] = useState("");
  const [studioAuthor, setStudioAuthor] = useState("");
  const [studioSummary, setStudioSummary] = useState("");
  const [studioUrl, setStudioUrl] = useState("");
  const [studioSearchTpl, setStudioSearchTpl] = useState("");
  const [studioBasePath, setStudioBasePath] = useState("/dav");
  const [studioRegion, setStudioRegion] = useState<"cn" | "global">("cn");
  const [studioBadge, setStudioBadge] = useState("社区频道");
  const [studioTags, setStudioTags] = useState("4K,大屏直达");
  const [studioAccent, setStudioAccent] = useState<string>(ACCENT_SWATCHES[0]);
  const [studioShareCode, setStudioShareCode] = useState<string | null>(null);

  // Community Import state
  const [importText, setImportText] = useState("");
  const [shareNote, setShareNote] = useState<string | null>(null);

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
        subtitle: "零配置 4K 开源影院、开放协议片单与用户自制社区插件",
        targetCategory: (communityPlugins.length > 0 ? "community" : "instant") as PluginFilterCategory,
        items: featuredItems,
      },
      {
        id: "streaming",
        title: "国内 & 海外正版流媒体",
        subtitle: "爱优腾芒 B站 · Netflix / YouTube / Disney+ / Prime Video",
        targetCategory: "streaming" as PluginFilterCategory,
        items: streaming,
      },
      {
        id: "server",
        title: "NAS & 媒体服务器",
        subtitle: "群晖 · 飞牛 fnOS · 极空间 · 威联通 · Jellyfin / Emby / Plex",
        targetCategory: "server" as PluginFilterCategory,
        items: server,
      },
      {
        id: "cloud",
        title: "网盘 & 海外云盘",
        subtitle: "阿里云盘 · 夸克 · 115 · PikPak · Google Drive · OneDrive",
        targetCategory: "cloud" as PluginFilterCategory,
        items: cloud,
      },
      {
        id: "scraper",
        title: "海报刮削 & 元数据",
        subtitle: "免 Key 自动匹配高清真海报与 TMDB 4K 剧照元数据",
        targetCategory: "scraper" as PluginFilterCategory,
        items: scraper,
      },
    ].filter((shelf) => shelf.items.length > 0);
  }, [plugins, communityPlugins.length]);
  const parsedImportPreview = useMemo(
    () => decodeCinemaPluginShareCode(importText),
    [importText],
  );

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

  const buildStudioPayload = (): CinemaCustomPluginInput => ({
    name: studioName.trim() || "我的自定义影院插件",
    source_kind: studioKind,
    region: studioRegion,
    summary: studioSummary.trim() || "由创作者制作的 ECHO TV 影视片源插件",
    author: studioAuthor.trim() || "ECHO 创作者",
    version: "1.0.0",
    accent: studioAccent,
    badge: studioBadge.trim() || "社区插件",
    tags: studioTags
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 4),
    home_url: studioKind === "channel" ? studioUrl.trim() : "",
    search_url_template: studioKind === "channel" ? studioSearchTpl.trim() : "",
    preset_url: studioKind !== "channel" ? studioUrl.trim() : "",
    preset_base_path: studioKind === "webdav" ? studioBasePath.trim() || "/" : "/",
    auto_connect: true,
  });

  const handlePublishCustomPlugin = () => {
    const payload = buildStudioPayload();
    if (!studioUrl.trim()) return;
    void action.run(async () => {
      const res = await createCustomCinemaPlugin(payload);
      setStudioShareCode(res.share_code);
      setSharePlugin(res.plugin);
      setCategory("all");
      refreshAll();
    }, `已发布并安装插件「${payload.name}」`);
  };

  const handleImportCommunityPlugin = () => {
    if (!importText.trim() || !parsedImportPreview) return;
    void action.run(async () => {
      const res = await importCinemaPlugin({
        code: importText.trim(),
        auto_connect: true,
      });
      setImportText("");
      setSharePlugin(res.plugin);
      refreshAll();
    }, `已成功导入社区插件「${parsedImportPreview.name}」`);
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

  const renderPluginCard = (plugin: CinemaSourcePlugin) => {
    const accent = getPluginAccent(plugin);
    const coverUrl = resolveCinemaUrl(
      plugin.art_url || `/api/appliance/cinema/channel-art/${plugin.id}`,
    );
    const starState = starOverrides[plugin.id] ?? {
      starred: Boolean(plugin.starred),
      count: plugin.star_count ?? 0,
    };
    return (
      <div
        key={plugin.id}
        className="tv-plugin-card"
        data-enabled={plugin.enabled ? "true" : undefined}
        style={{ "--plugin-accent": accent } as CSSProperties}
      >
        <div className="tv-plugin-card-cover">
          <div className="tv-plugin-cover-fallback" aria-hidden="true">
            <PluginIcon category={plugin.category} />
          </div>
          {coverUrl && (
            <img
              src={coverUrl}
              alt=""
              className="tv-plugin-cover-img"
              loading="lazy"
              onError={(e) => {
                e.currentTarget.style.display = "none";
              }}
            />
          )}
          <div className="tv-plugin-cover-scrim" aria-hidden="true" />
          <div className="tv-plugin-cover-top">
            <div className="tv-plugin-cover-badges">
              <span className="tv-plugin-origin-pill">{originBadgeText(plugin)}</span>
              {plugin.enabled && <span className="tv-plugin-live-pill">已启用</span>}
            </div>
            <div className="tv-plugin-cover-actions">
              <button
                type="button"
                data-tv-focus
                className="tv-plugin-icon-btn"
                aria-label={`收藏插件 ${plugin.name}`}
                aria-pressed={starState.starred}
                onClick={() => void handleToggleStar(plugin)}
              >
                <Heart
                  size={13}
                  fill={starState.starred ? "currentColor" : "none"}
                />
                {starState.count > 0 && <span>{starState.count}</span>}
              </button>
              <button
                type="button"
                data-tv-focus
                className="tv-plugin-icon-btn"
                aria-label={`分享插件 ${plugin.name}`}
                onClick={() => {
                  setShareNote(null);
                  setSharePlugin(plugin);
                }}
              >
                <Share2 size={13} />
              </button>
            </div>
          </div>
        </div>

        <div className="tv-plugin-card-body">
          <div>
            <strong className="tv-plugin-card-title">{plugin.name}</strong>
            <div className="tv-plugin-card-meta">
              <span>v{plugin.version ?? "1.0.0"} · @{plugin.author ?? "ECHO 官方"}</span>
              <span>
                {plugin.zero_config
                  ? "零配置"
                  : plugin.preset_base_path && plugin.preset_base_path !== "/"
                    ? plugin.preset_base_path
                    : plugin.supports_quick_connect
                      ? "6 位码配对"
                      : "预设直连"}
              </span>
            </div>
          </div>

          <p className="tv-plugin-summary">{plugin.summary}</p>

          {plugin.tags && plugin.tags.length > 0 && (
            <div className="tv-plugin-tags" aria-hidden="true">
              {plugin.tags.slice(0, 3).map((tag) => (
                <span key={tag} className="tv-plugin-tag">
                  {tag}
                </span>
              ))}
            </div>
          )}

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
            {plugin.is_custom && (
              <button
                type="button"
                data-tv-focus
                aria-label={`删除插件 ${plugin.name}`}
                disabled={action.busy}
                onClick={() =>
                  setConfirm({
                    title: `删除“${plugin.name}”`,
                    text: "将从本地影院插件列表中移除此自制或导入插件。",
                    run: async () => {
                      await deleteCustomCinemaPlugin(plugin.id);
                      if (sharePlugin?.id === plugin.id) setSharePlugin(null);
                      refreshAll();
                    },
                  })
                }
              >
                <Trash2 size={13} />
              </button>
            )}
          </div>
        </div>
      </div>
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
            role="tab"
            aria-selected={hubTab === tab.id}
            onClick={() => setHubTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {hubTab === "all" && (
        <div className="tv-hub-bento">
          <div className="tv-hub-hero">
            <div>
              <span className="tv-hub-eyebrow">ECHO CINEMA COMMUNITY</span>
              <h3>发现、创作并分享你的影院片源插件</h3>
              <p className="tv-setting-hint">
                汇聚海内外正版剧场、开源 4K 影院、NAS / 网盘与社区自制片单；支持一键生成加密安全分享码，免输密码分享给好友或直接导入安装。
              </p>
              <div className="tv-hub-stat-pills">
                <span className="tv-cinema-badge">已启用 {enabledPluginsCount} 个</span>
                <span className="tv-cinema-badge">已连片源 {savedSources.length} 个</span>
                <span className="tv-cinema-badge">社区精选 {communityPlugins.length} 个</span>
              </div>
            </div>
            <div className="tv-cinema-actions">
              <button
                type="button"
                data-tv-focus
                className="tv-primary"
                onClick={() => setHubTab("studio")}
              >
                <PlusCircle size={15} /> 创作我的插件
              </button>
              <button
                type="button"
                data-tv-focus
                onClick={() => setHubTab("share")}
              >
                <Share2 size={15} /> 导入分享码 / JSON
              </button>
            </div>
          </div>

          <div className="tv-hub-metro">
            <button
              type="button"
              data-tv-focus
              className="tv-hub-metro-tile tv-hub-tile-blue"
              onClick={() => setHubTab("discover")}
            >
              <Radar size={20} />
              <span>
                <strong>局域网雷达</strong>
                <small>自动扫描 Jellyfin / Emby / Alist</small>
              </span>
            </button>
            <button
              type="button"
              data-tv-focus
              className="tv-hub-metro-tile tv-hub-tile-purple"
              onClick={() => {
                setCategory("cloud");
                setHubTab("plugins");
              }}
            >
              <Cloud size={20} />
              <span>
                <strong>网盘 & 海外云盘</strong>
                <small>阿里 / 夸克 / PikPak / Google Drive</small>
              </span>
            </button>
            <button
              type="button"
              data-tv-focus
              className="tv-hub-metro-tile tv-hub-tile-amber"
              onClick={() => {
                setCategory("streaming");
                setHubTab("plugins");
              }}
            >
              <Tv size={20} />
              <span>
                <strong>海内外正版流媒体</strong>
                <small>爱优腾芒 B站 · Netflix / Disney+</small>
              </span>
            </button>
            <button
              type="button"
              data-tv-focus
              className="tv-hub-metro-tile tv-hub-tile-teal"
              onClick={() => setHubTab("scraper")}
            >
              <Wand2 size={20} />
              <span>
                <strong>海报刮削 & TMDB</strong>
                <small>免 Key 自动补全高清真海报</small>
              </span>
            </button>
          </div>
        </div>
      )}

      {/* 1. LAN & Host Auto Discovery */}
      {(hubTab === "all" || hubTab === "discover") && (
      <div
        className={
          hubTab === "all" && discoveredServers.length === 0
            ? "tv-setting-card tv-discovery-card-compact"
            : "tv-setting-card"
        }
      >
        <div className="tv-cinema-section-head" style={{ marginTop: 0 }}>
          <div>
            <h3>局域网与本机发现</h3>
            {!(hubTab === "all" && discoveredServers.length === 0 && !discoveryQuery.isFetching) && (
              <p className="tv-setting-hint">
                自动探测本机与局域网内的 Jellyfin、Emby、Alist 网盘、Plex 与本地影片文件夹，免手动输 IP。
              </p>
            )}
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
          <p className="tv-setting-hint tv-discovery-empty-hint">
            {discoveryQuery.isFetching
              ? "正在探测局域网 Jellyfin / Emby / Alist 服务…"
              : "暂未探测到运行中的局域网媒体服务；你可以直接从下方「一键启用插件来源」选择预设网盘或开源影院。"}
          </p>
        )}

        {discoveredFolders.length > 0 && (
          <div className="tv-chip-row tv-discovery-folders-row">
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
        <div className="tv-cinema-section-head" style={{ marginTop: 0 }}>
          <div>
            <h3>一键启用插件来源</h3>
            <p className="tv-setting-hint">
              按分类横向滑动浏览海内外流媒体、NAS、网盘与社区插件；点「展开全部」可平铺查看该分类。
            </p>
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

        {sharePlugin && (
          <div
            className="tv-share-panel"
            role="region"
            aria-label={`分享插件 ${sharePlugin.name}`}
          >
            <div className="tv-cinema-section-head" style={{ marginTop: 0 }}>
              <div>
                <strong>
                  <Share2 size={14} style={{ marginRight: "0.35em" }} />
                  分享「{sharePlugin.name}」插件包
                </strong>
                <div className="tv-setting-hint">
                  已剔除密码与密钥 · 可安全分享给好友（支持 <code>echo-cinema://v1/</code> 分享码或 .json 文件）
                </div>
              </div>
              <button
                type="button"
                data-tv-focus
                aria-label="关闭分享面板"
                onClick={() => setSharePlugin(null)}
              >
                <X size={14} /> 关闭
              </button>
            </div>
            <code className="tv-share-code-box">
              {sharePlugin.share_code || encodeCinemaPluginShareCode(sharePlugin)}
            </code>
            <div className="tv-cinema-actions" style={{ marginTop: "0.5em" }}>
              <button
                type="button"
                data-tv-focus
                className="tv-primary"
                onClick={() =>
                  void copyTextSafely(
                    sharePlugin.share_code || encodeCinemaPluginShareCode(sharePlugin),
                    `已复制「${sharePlugin.name}」分享码`,
                  )
                }
              >
                <Copy size={14} /> 复制分享码
              </button>
              <button
                type="button"
                data-tv-focus
                onClick={() => downloadPluginJsonFile(sharePlugin)}
              >
                <Download size={14} /> 导出 .json 插件包
              </button>
              <button
                type="button"
                data-tv-focus
                onClick={() =>
                  void copyTextSafely(
                    JSON.stringify(buildPluginShareManifest(sharePlugin), null, 2),
                    `已复制「${sharePlugin.name}」JSON 清单`,
                  )
                }
              >
                <Copy size={14} /> 复制 JSON
              </button>
            </div>
            {shareNote && (
              <p className="tv-setting-hint" role="status" style={{ marginTop: "0.4em", color: "#9dd7ff" }}>
                {shareNote}
              </p>
            )}
          </div>
        )}

        {category === "all" ? (
          <div className="tv-plugin-shelves">
            {pluginShelves.map((shelf) => (
              <PluginShelfRow
                key={shelf.id}
                title={shelf.title}
                subtitle={shelf.subtitle}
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

      {/* 4B. Visual Plugin Maker Studio */}
      {hubTab === "studio" && (
        <div className="tv-setting-card" role="region" aria-label="插件创作工坊">
          <div className="tv-cinema-section-head" style={{ marginTop: 0 }}>
            <div>
              <h3>插件创作工坊</h3>
              <p className="tv-setting-hint">
                无需编写代码，填好片源或网站信息即可实时生成高颜值封面卡片、立刻安装到影院并导出分享码。
              </p>
            </div>
          </div>

          <div className="tv-plugin-studio">
            <div className="tv-plugin-studio-form">
              <div className="tv-studio-template-grid" role="group" aria-label="插件类型模板">
                {STUDIO_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.kind}
                    type="button"
                    data-tv-focus
                    className="tv-studio-tpl-btn"
                    aria-pressed={studioKind === tpl.kind}
                    onClick={() => {
                      setStudioKind(tpl.kind);
                      setStudioBadge(tpl.badge);
                      setStudioAccent(tpl.accent);
                    }}
                  >
                    <strong>{tpl.label}</strong>
                    <span>{tpl.desc}</span>
                  </button>
                ))}
              </div>

              <div className="tv-cinema-form-grid">
                <TVTextField
                  label="插件名称"
                  value={studioName}
                  onChange={setStudioName}
                  placeholder="例如：4K 纪录片剧场 / 私人影视站"
                />
                <TVTextField
                  label="作者署名"
                  value={studioAuthor}
                  onChange={setStudioAuthor}
                  placeholder="例如：影迷阿明"
                />
                <TVTextField
                  label={studioKind === "channel" ? "官网主页 URL" : "服务 / 订阅 URL"}
                  value={studioUrl}
                  onChange={setStudioUrl}
                  placeholder={
                    studioKind === "iptv"
                      ? "https://example.com/live.m3u8"
                      : studioKind === "stremio"
                        ? "https://example.com/manifest.json"
                        : "https://example.com/"
                  }
                />
                {studioKind === "channel" ? (
                  <TVTextField
                    label="站内搜片模板 URL（可选）"
                    value={studioSearchTpl}
                    onChange={setStudioSearchTpl}
                    placeholder="https://example.com/search?q={query}"
                  />
                ) : studioKind === "webdav" ? (
                  <TVTextField
                    label="挂载路径"
                    value={studioBasePath}
                    onChange={setStudioBasePath}
                    placeholder="/dav/电影"
                  />
                ) : (
                  <TVTextField
                    label="角标徽章（可选）"
                    value={studioBadge}
                    onChange={setStudioBadge}
                    placeholder="高清资源"
                  />
                )}
                <TVTextField
                  label="插件简介"
                  value={studioSummary}
                  onChange={setStudioSummary}
                  placeholder="一句话介绍该插件适合看什么、画质与特点"
                />
                <TVTextField
                  label="标签（逗号分隔）"
                  value={studioTags}
                  onChange={setStudioTags}
                  placeholder="4K HDR, 纪录片, 海外"
                />
              </div>

              {studioKind === "channel" && (
                <div className="tv-chip-row" style={{ marginBottom: "0.65em" }}>
                  <span className="tv-setting-hint">所属地区：</span>
                  <button
                    type="button"
                    data-tv-focus
                    aria-pressed={studioRegion === "cn"}
                    onClick={() => setStudioRegion("cn")}
                  >
                    国内平台
                  </button>
                  <button
                    type="button"
                    data-tv-focus
                    aria-pressed={studioRegion === "global"}
                    onClick={() => setStudioRegion("global")}
                  >
                    海外平台
                  </button>
                </div>
              )}

              <div className="tv-color-swatches" role="group" aria-label="封面主题色">
                <span className="tv-setting-hint" style={{ display: "inline-flex", alignItems: "center", gap: "0.3em" }}>
                  <Palette size={14} /> 主题色：
                </span>
                {ACCENT_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    data-tv-focus
                    className="tv-color-swatch"
                    aria-label={`主题色 ${hex}`}
                    aria-pressed={studioAccent === hex}
                    style={{ background: hex }}
                    onClick={() => setStudioAccent(hex)}
                  />
                ))}
              </div>

              <div className="tv-cinema-actions" style={{ marginTop: "0.85em" }}>
                <button
                  type="button"
                  data-tv-focus
                  className="tv-primary"
                  disabled={action.busy || !studioUrl.trim() || !studioName.trim()}
                  onClick={handlePublishCustomPlugin}
                >
                  <Sparkles size={15} /> 发布并安装到影院
                </button>
                <button
                  type="button"
                  data-tv-focus
                  disabled={!studioName.trim()}
                  onClick={() =>
                    setStudioShareCode(encodeCinemaPluginShareCode(buildStudioPayload()))
                  }
                >
                  <Share2 size={15} /> 预览分享码
                </button>
              </div>

              {studioShareCode && (
                <div className="tv-share-panel" style={{ marginTop: "0.75em" }}>
                  <div className="tv-setting-hint" style={{ marginBottom: "0.35em" }}>
                    已生成便携分享码（不含密码与密钥）：
                  </div>
                  <code className="tv-share-code-box">{studioShareCode}</code>
                  <div className="tv-cinema-actions" style={{ marginTop: "0.45em" }}>
                    <button
                      type="button"
                      data-tv-focus
                      onClick={() => void copyTextSafely(studioShareCode, "已复制自制插件分享码")}
                    >
                      <Copy size={14} /> 复制分享码
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="tv-plugin-preview-col">
              <div className="tv-setting-hint" style={{ marginBottom: "0.45em" }}>
                实时封面与卡片预览
              </div>
              <div
                className="tv-plugin-card tv-plugin-preview-card"
                aria-label="插件实时预览"
                style={{ "--plugin-accent": studioAccent } as CSSProperties}
              >
                <div className="tv-plugin-card-cover">
                  <div className="tv-plugin-cover-scrim" aria-hidden="true" />
                  <div className="tv-plugin-cover-art-text">
                    <span>{studioKind.toUpperCase()} · COMMUNITY</span>
                    <h4>{studioName.trim() || "我的自定义影院插件"}</h4>
                  </div>
                  <div className="tv-plugin-cover-top">
                    <span className="tv-plugin-origin-pill">我的创作</span>
                  </div>
                </div>
                <div className="tv-plugin-card-body">
                  <div>
                    <strong className="tv-plugin-card-title">
                      {studioName.trim() || "我的自定义影院插件"}
                    </strong>
                    <div className="tv-plugin-card-meta">
                      <span>v1.0.0 · @{studioAuthor.trim() || "ECHO 创作者"}</span>
                      <span>{studioBadge.trim() || "社区插件"}</span>
                    </div>
                  </div>
                  <p className="tv-plugin-summary">
                    {studioSummary.trim() || "由创作者制作的 ECHO TV 影视片源插件"}
                  </p>
                  <div className="tv-plugin-tags" aria-hidden="true">
                    {studioTags
                      .split(/[,，\s]+/)
                      .map((s) => s.trim())
                      .filter(Boolean)
                      .slice(0, 3)
                      .map((tag) => (
                        <span key={tag} className="tv-plugin-tag">
                          {tag}
                        </span>
                      ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 4C. Community Share & Import Exchange */}
      {hubTab === "share" && (
        <div className="tv-setting-card" role="region" aria-label="导入与分享社区插件">
          <h3 style={{ marginTop: 0 }}>导入社区插件包（分享码 / .json）</h3>
          <p className="tv-setting-hint">
            粘贴好友分享的 <code>echo-cinema://v1/...</code> 分享码或导入 <code>.echo-plugin.json</code> 文件，实时核验安全权限后一键安装。
          </p>

          <label className="tv-setting-hint" htmlFor="tv-plugin-import-input" style={{ display: "block", marginBottom: "0.35em" }}>
            粘贴分享码或插件 JSON
          </label>
          <textarea
            id="tv-plugin-import-input"
            className="tv-share-textarea"
            rows={3}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder="echo-cinema://v1/... 或 { &quot;name&quot;: &quot;...&quot;, &quot;source_kind&quot;: &quot;channel&quot;, ... }"
          />

          <input
            ref={importFileRef}
            hidden
            type="file"
            accept=".json,application/json"
            aria-label="选择插件 JSON 文件"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              void file.text().then((txt) => setImportText(txt));
              e.target.value = "";
            }}
          />

          <div className="tv-cinema-actions" style={{ marginTop: "0.65em" }}>
            <button
              type="button"
              data-tv-focus
              onClick={async () => {
                try {
                  const clip = await navigator.clipboard?.readText?.();
                  if (clip?.trim()) {
                    setImportText(clip.trim());
                    setShareNote("已从剪贴板读取分享内容");
                  }
                } catch {
                  setShareNote("请直接粘贴分享码到输入框中");
                }
              }}
            >
              <ClipboardPaste size={15} /> 从剪贴板粘贴
            </button>
            <button
              type="button"
              data-tv-focus
              onClick={() => importFileRef.current?.click()}
            >
              <Upload size={15} /> 导入 .json 文件
            </button>
          </div>

          {parsedImportPreview && (
            <div
              className="tv-import-preview-card"
              role="region"
              aria-label="导入插件安全预览"
              style={{ "--plugin-accent": parsedImportPreview.accent || "#38bdf8" } as CSSProperties}
            >
              <div>
                <div className="tv-chip-row" style={{ marginBottom: "0.35em" }}>
                  <span className="tv-plugin-origin-pill">安全校验通过 · 不含任何密钥</span>
                  <span className="tv-cinema-badge">{parsedImportPreview.source_kind.toUpperCase()}</span>
                </div>
                <strong style={{ fontSize: "1.05em" }}>{parsedImportPreview.name}</strong>
                <div className="tv-setting-hint">
                  作者 @{parsedImportPreview.author || "社区创作者"} · 地址{" "}
                  {parsedImportPreview.home_url || parsedImportPreview.preset_url || "未指定"}
                </div>
                {parsedImportPreview.summary && (
                  <p className="tv-plugin-summary" style={{ marginTop: "0.35em" }}>
                    {parsedImportPreview.summary}
                  </p>
                )}
              </div>
              <button
                type="button"
                data-tv-focus
                className="tv-primary"
                disabled={action.busy}
                onClick={handleImportCommunityPlugin}
              >
                <Sparkles size={15} /> 确认导入并安装
              </button>
            </div>
          )}

          <div style={{ marginTop: "1.25em" }}>
            <h4 style={{ margin: "0 0 0.55em" }}>一键生成分享码 / 导出</h4>
            <div className="tv-cinema-source-list">
              {(communityPlugins.length > 0 ? communityPlugins : plugins.slice(0, 4)).map((plugin) => {
                const code = plugin.share_code || encodeCinemaPluginShareCode(plugin);
                return (
                  <div key={`share-${plugin.id}`} className="tv-cinema-source-row">
                    <div>
                      <strong>{plugin.name}</strong>
                      <div className="tv-setting-hint">
                        @{plugin.author ?? "ECHO 官方"} · v{plugin.version ?? "1.0.0"} · {originBadgeText(plugin)}
                      </div>
                    </div>
                    <div className="tv-chip-row">
                      <button
                        type="button"
                        data-tv-focus
                        onClick={() => void copyTextSafely(code, `已复制「${plugin.name}」分享码`)}
                      >
                        <Copy size={14} /> 复制分享码
                      </button>
                      <button
                        type="button"
                        data-tv-focus
                        onClick={() => downloadPluginJsonFile(plugin)}
                      >
                        <Download size={14} /> 导出 JSON
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            {shareNote && (
              <p className="tv-setting-hint" role="status" style={{ color: "#9dd7ff" }}>
                {shareNote}
              </p>
            )}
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
