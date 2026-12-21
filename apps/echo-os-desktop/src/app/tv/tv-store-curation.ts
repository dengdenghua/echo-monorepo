import type { CapabilityInfo } from "@/core/agents/agent-world-api";
import type { EchoGlassIconId } from "@/core/icons/echo-glass-icons";
import type { HubPluginInfo } from "@/core/plugins/types";
import type { CinemaSourcePlugin } from "@/core/tv/cinema";

export type TVStoreCategoryId =
  | "media"
  | "nas"
  | "smarthome"
  | "voice_ai"
  | "connect";

export const TV_STORE_CATEGORIES: ReadonlyArray<{
  id: TVStoreCategoryId;
  label: string;
  subtitle: string;
  icon: EchoGlassIconId;
}> = [
  {
    id: "media",
    label: "影音流媒体",
    subtitle: "正版剧场 · IPTV · 4K 影院",
    icon: "play",
  },
  {
    id: "nas",
    label: "NAS 与云盘",
    subtitle: "Emby · Jellyfin · 刮削 · 网盘",
    icon: "drive",
  },
  {
    id: "smarthome",
    label: "智能家居与生活",
    subtitle: "米家 · HA · 天气 · 早晚报",
    icon: "pulse",
  },
  {
    id: "voice_ai",
    label: "客厅 AI 技能",
    subtitle: "语音即用 · 百科 · 儿童 · 字幕",
    icon: "echo-brand",
  },
  {
    id: "connect",
    label: "跨屏与大屏应用",
    subtitle: "投屏 · 遥控 · 影视库 · 电脑",
    icon: "monitor",
  },
];

/** Desktop-only developer, IDE, heavy mouse design, and enterprise office patterns excluded from TV by default. */
const DESKTOP_ONLY_PATTERN =
  /(?:\b(?:github|gitlab|bitbucket|linear|jira|confluence|vercel|supabase|neon|datadog|sentry|docker|kubernetes|terraform|aws|cloudflare|opencode|codex|claude[-_]?code|cursor|terminal|devops|postgres|sqlite|mysql|redis|figma|canva|comfyui|blender|clip[-_]?studio|photoshop|premiere|feishu|lark|dingtalk|wecom|wxwork|slack|notion|airtable|spreadsheet|excel|powerpoint|slides|salesforce|hubspot|shopify|stripe|apollo|crm|erp|seo|code[-_]?review|vscode|ssh)\b|编程|代码|开发|数据库|部署|云服务|设计稿|标注|剪辑|三维建模|飞书|钉钉|企业微信|腾讯文档|电子表格|工单|销售|营销|电商|金融|交易|运维|终端|仓库)/i;

/** Living-room / TV-native domains that stay visible even when auth or connector metadata exists. */
const TV_LIVING_ROOM_ALLOW_PATTERN =
  /(?:\b(?:cinema|video|movie|film|iptv|stremio|jellyfin|emby|plex|kodi|webdav|alist|nas|photo|album|gallery|music|audio|radio|spotify|podcast|weather|news|pulse|briefing|smarthome|smart[-_]?home|home[-_]?assistant|mijia|mihome|hue|iot|aircon|kids|story|fitness|yoga|recipe|cook|subtitle|translate|dlna|airplay|mirror|remote|browser|encyclopedia|wiki|cast)\b|影音|影视|视频|电影|剧场|直播|音乐|电台|播客|相册|照片|网盘|媒体库|刮削|智能家居|米家|灯光|空调|天气|空气|早报|新闻|儿童|绘本|故事|健身|瑜伽|菜谱|烹饪|字幕|翻译|投屏|遥控|百科|浏览器|家庭)/i;

const TV_NAS_PATTERN =
  /(?:\b(?:jellyfin|emby|plex|webdav|alist|nas|synology|fnos|cloud[-_]?drive|storage|scraper|tmdb|photo|album|gallery)\b|网盘|媒体库|群晖|飞牛|刮削|相册|照片|存储|云盘)/i;

const TV_SMARTHOME_PATTERN =
  /(?:\b(?:smarthome|smart[-_]?home|home[-_]?assistant|mijia|mihome|hue|iot|aircon|weather|news|pulse|briefing|calendar|reminder|fitness|yoga|recipe|cook)\b|智能家居|米家|灯光|空调|天气|空气|早报|新闻|日程|提醒|健身|瑜伽|菜谱|生活)/i;

const TV_CONNECT_PATTERN =
  /(?:\b(?:dlna|airplay|mirror|remote|phone|android|mobile|cast|screen[-_]?share)\b|投屏|遥控|手机|安卓|跨屏)/i;

const TV_MEDIA_PATTERN =
  /(?:\b(?:cinema|video|movie|film|iptv|stremio|music|audio|radio|spotify|podcast|youtube|bilibili|iqiyi|tencent[-_]?video|youku|netflix)\b|影音|影视|视频|电影|剧场|直播|音乐|电台|播客|动画)/i;

function capabilityHaystack(cap: CapabilityInfo): string {
  return [
    cap.id,
    cap.name,
    cap.name_zh,
    cap.description,
    cap.description_zh,
    cap.category,
    cap.provider_id,
    cap.plugin_name,
  ]
    .filter(Boolean)
    .join(" ");
}

function localPluginHaystack(plugin: HubPluginInfo): string {
  return [plugin.id, plugin.name, plugin.description, ...(plugin.capabilities ?? [])]
    .filter(Boolean)
    .join(" ");
}

/**
 * Decide whether a desktop/agent capability belongs in the default 10-foot TV catalog.
 * Excludes IDE/dev/office/heavy-design tools and desktop-OAuth/CLI-only plugins so sofa
 * users only see capabilities that actually make sense on a TV screen.
 */
export function isTVRelevantCapability(cap: CapabilityInfo): boolean {
  const haystack = capabilityHaystack(cap);

  if (cap.type === "cli" || cap.has_cli_auth || cap.is_codex_marketplace) {
    return false;
  }
  if (DESKTOP_ONLY_PATTERN.test(haystack)) {
    return false;
  }
  if (TV_LIVING_ROOM_ALLOW_PATTERN.test(haystack)) {
    return true;
  }
  // Allow clean zero-config voice/AI skills that don't require desktop OAuth or API keys.
  return (
    cap.auth_mode === "none" &&
    !cap.oauth_supported &&
    !cap.model_provider &&
    cap.installable !== false
  );
}

/** Decide whether a local host plugin belongs in the default TV catalog. */
export function isTVRelevantLocalPlugin(plugin: HubPluginInfo): boolean {
  const haystack = localPluginHaystack(plugin);
  if (DESKTOP_ONLY_PATTERN.test(haystack)) {
    return false;
  }
  return TV_LIVING_ROOM_ALLOW_PATTERN.test(haystack);
}

/** Map a CinemaSourcePlugin into one of the TV living-room categories. */
export function tvCategoryForCinemaPlugin(
  plugin: CinemaSourcePlugin,
): TVStoreCategoryId {
  if (
    plugin.category === "server" ||
    plugin.category === "cloud" ||
    plugin.category === "scraper"
  ) {
    return "nas";
  }
  return "media";
}

/** Map a CapabilityInfo into one of the 5 TV living-room categories. */
export function tvCategoryForCapability(cap: CapabilityInfo): TVStoreCategoryId {
  const haystack = capabilityHaystack(cap);
  if (TV_NAS_PATTERN.test(haystack)) return "nas";
  if (TV_SMARTHOME_PATTERN.test(haystack)) return "smarthome";
  if (TV_CONNECT_PATTERN.test(haystack)) return "connect";
  if (TV_MEDIA_PATTERN.test(haystack)) return "media";
  return "voice_ai";
}

export function tvCinemaCategoryBadge(plugin: CinemaSourcePlugin): string {
  switch (plugin.category) {
    case "streaming":
      return "正版剧场";
    case "instant":
      return "即点即看";
    case "server":
      return "NAS 媒体库";
    case "cloud":
      return "网盘挂载";
    case "open":
      return "开放片源";
    case "scraper":
      return "海报刮削";
    default:
      return "大屏影音";
  }
}

export function tvCinemaPluginIcon(plugin: CinemaSourcePlugin): EchoGlassIconId {
  switch (plugin.category) {
    case "streaming":
    case "instant":
    case "open":
      return "play";
    case "server":
      return "database";
    case "cloud":
      return "drive";
    case "scraper":
      return "picture";
    default:
      return "play";
  }
}

export function tvCategoryLabel(category: TVStoreCategoryId): string {
  return (
    TV_STORE_CATEGORIES.find((entry) => entry.id === category)?.label ??
    "客厅 AI 技能"
  );
}

/** Built-in living-room smart-home integrations backed by Echo OS TV settings & Home Assistant. */
export const TV_BUILTIN_SMARTHOME_ITEMS: ReadonlyArray<{
  id: string;
  title: string;
  subtitle: string;
  description: string;
  badge: string;
  actionLabel: string;
}> = [
  {
    id: "home-assistant",
    title: "Home Assistant 智能家居",
    subtitle: "客厅灯光 / 窗帘 / 空调语音直控",
    description: "自动发现局域网内的 Home Assistant 中枢，用电视遥控语音一句话开关客厅灯、窗帘与传感器。",
    badge: "智能中枢",
    actionLabel: "连接与管理设备",
  },
  {
    id: "cinema-scenes",
    title: "观影联动场景（开播自动关灯）",
    subtitle: "联动智能家居观影氛围",
    description: "配置「开始看片 / 暂停 / 退回首页」时的客厅灯光与环境联动规则。",
    badge: "客厅场景",
    actionLabel: "配置联动规则",
  },
];

export interface TVCompanionTarget {
  kind: "capability" | "local" | "cinema";
  id: string;
}

export interface TVCompanionAccess {
  remote_url?: string;
  lan_http_url?: string;
}

function webAddress(value?: string): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
      return null;
    }
    url.search = "";
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

function isLocalOnly(url: URL): boolean {
  const host = url.hostname.replace(/\.$/, "");
  return /^(?:127\.|0\.)/.test(host) || /(^|\.)localhost$/.test(host) ||
    host === "[::1]" || host === "[::]" || host.startsWith("[::ffff:7f");
}

/** Only advertise a web address usable outside the rendering device. */
export function buildTVCompanionConfigUrl(
  params: TVCompanionTarget,
  access?: TVCompanionAccess,
  page = typeof window === "undefined" ? "" : window.location.href,
): string | null {
  const local = webAddress(page);
  const remote = webAddress(access?.remote_url);
  const lan = webAddress(access?.lan_http_url);
  let base: URL;
  if (local && !isLocalOnly(local)) {
    base = local;
  } else if (remote && !isLocalOnly(remote)) {
    base = remote;
  } else if (local && lan && !isLocalOnly(lan)) {
    // Use the web UI's port/path, which can differ from the API port.
    local.hostname = lan.hostname;
    base = local;
  } else {
    // The packaged echo-app renderer proxies to a loopback-only agent.
    // Its LAN IP alone does not imply that it serves a web UI there.
    return null;
  }
  const query = new URLSearchParams({
    kind: params.kind,
    target: params.id,
  });
  base.hash = `/tv-companion?${query.toString()}`;
  return base.href;
}
