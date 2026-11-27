/** App catalog, desktop types, and persistence helpers extracted from ``browser-home.tsx``. */

import {
  BookOpenIcon,
  BotIcon,
  BrainCircuitIcon,
  Gamepad2Icon,
  GraduationCapIcon,
  ImageIcon,
  MailIcon,
  MessageCircleIcon,
  PaletteIcon,
  PanelLeftIcon,
  SearchIcon,
  SparklesIcon,
  type LucideIcon,
} from "lucide-react";

import { WORKBENCH_BUILTIN_APPS } from "@/core/workbench/apps";
import { swallow } from "@/core/utils/log";

export type DesktopPanelId =
  | "home"
  | "theme"
  | "widgets"
  | "wallpaper"
  | "games"
  | "add"
  | "settings";

export type DesktopAppCategory =
  | "workspace"
  | "ai"
  | "video"
  | "dev"
  | "knowledge"
  | "tool";

export type DesktopAppGroupId = Exclude<DesktopAppCategory, "tool">;

export interface BrowserDesktopApp {
  name: string;
  url: string;
  icon: LucideIcon;
  logoUrl?: string;
  description: string;
  category: DesktopAppCategory;
  moduleId?: string;
  workspaceRoute?: string;
}

export interface QuickLink {
  id: string;
  name: string;
  url: string;
  icon: string;
  category: string;
  color?: string;
  folderId?: string;
}

export interface UserFolder {
  id: string;
  name: string;
  linkIds: string[];
}

export interface Widget {
  id: string;
  type: "weather" | "calendar" | "notes" | "system" | "ai-tools" | "bookmarks";
  size: "small" | "medium" | "large";
  title: string;
}

export interface ContextMenuState {
  visible: boolean;
  x: number;
  y: number;
  targetId: string | null;
  targetType: "icon" | "widget" | "folder" | "background";
}

export interface DragState {
  draggedId: string | null;
  draggedType: "widget" | "icon" | null;
  dropTargetId: string | null;
  dropPosition: "before" | "after" | null;
}

export interface EditWidgetState {
  visible: boolean;
  widgetId: string | null;
  title: string;
  type: Widget["type"];
  size: Widget["size"];
}

export const STATIC_DESKTOP_APPS: BrowserDesktopApp[] = [
  {
    name: "QQ 邮箱",
    url: "https://mail.qq.com/",
    icon: MailIcon,
    description: "QQ 邮箱网页版，收发邮件",
    category: "tool",
  },
  {
    name: "163 邮箱",
    url: "https://mail.163.com/",
    icon: MailIcon,
    description: "网易 163 邮箱网页版，收发邮件",
    category: "tool",
  },
  {
    name: "Gmail",
    url: "https://mail.google.com/",
    icon: MailIcon,
    description: "Google 邮箱网页版，收发邮件",
    category: "tool",
  },
  {
    name: "Outlook",
    url: "https://outlook.live.com/mail/",
    icon: MailIcon,
    description: "Microsoft 邮箱网页版，收发邮件",
    category: "tool",
  },
  {
    name: "Gemini",
    url: "https://gemini.google.com/app",
    icon: SparklesIcon,
    logoUrl: "https://cdn.simpleicons.org/googlegemini",
    description: "Comprehensive search, multi-turn analysis",
    category: "ai",
  },
  {
    name: "NotebookLM",
    url: "https://notebooklm.google.com/",
    icon: BookOpenIcon,
    logoUrl: "https://cdn.simpleicons.org/notebooklm",
    description: "Library, citations, document research",
    category: "ai",
  },
  {
    name: "Doubao",
    url: "https://www.doubao.com/chat/",
    icon: MessageCircleIcon,
    logoUrl: "https://www.google.com/s2/favicons?domain=www.doubao.com&sz=128",
    description: "Chinese research, Chinese rewriting",
    category: "ai",
  },
  {
    name: "DeepSeek",
    url: "https://chat.deepseek.com/",
    icon: BrainCircuitIcon,
    logoUrl: "https://cdn.simpleicons.org/deepseek",
    description: "Reasoning, coding, Chinese Q&A",
    category: "ai",
  },
  {
    name: "Tongyi Qianwen",
    url: "https://chat.qwen.ai/",
    icon: SparklesIcon,
    logoUrl: "https://cdn.simpleicons.org/qwen",
    description: "Tongyi models, multimodal chat",
    category: "ai",
  },
  {
    name: "Wenxin Yiyan",
    url: "https://yiyan.baidu.com/",
    icon: MessageCircleIcon,
    logoUrl: "https://cdn.simpleicons.org/baidu",
    description: "Baidu agents, Chinese creation",
    category: "ai",
  },
  {
    name: "Tencent Yuanbao",
    url: "https://yuanbao.tencent.com/",
    icon: BotIcon,
    logoUrl:
      "https://www.google.com/s2/favicons?domain=yuanbao.tencent.com&sz=128",
    description: "Chinese search, material summary",
    category: "ai",
  },
  {
    name: "Perplexity",
    url: "https://www.perplexity.ai/",
    icon: SearchIcon,
    logoUrl: "https://cdn.simpleicons.org/perplexity",
    description: "Web search, source leads",
    category: "ai",
  },
  {
    name: "ChatGPT",
    url: "https://chatgpt.com/",
    icon: BotIcon,
    logoUrl: "https://chatgpt.com/favicon.ico",
    description: "General chat, coding assistance",
    category: "ai",
  },
  {
    name: "Claude",
    url: "https://claude.ai/",
    icon: BrainCircuitIcon,
    logoUrl: "https://cdn.simpleicons.org/claude",
    description: "Long-text analysis, writing organization",
    category: "ai",
  },
  {
    name: "Kimi",
    url: "https://www.kimi.com/",
    icon: GraduationCapIcon,
    logoUrl: "https://www.google.com/s2/favicons?domain=www.kimi.com&sz=128",
    description: "Long context, Chinese materials",
    category: "ai",
  },
  {
    name: "Agnes AI",
    url: "https://app.agnes-ai.com/",
    icon: ImageIcon,
    logoUrl:
      "https://www.google.com/s2/favicons?domain=app.agnes-ai.com&sz=128",
    description: "AI gateway, image/video generation",
    category: "ai",
  },
  {
    name: "YouTube",
    url: "https://www.youtube.com/",
    icon: ImageIcon,
    logoUrl: "https://cdn.simpleicons.org/youtube",
    description: "Videos, channels, live streams",
    category: "video",
  },
  {
    name: "Bilibili",
    url: "https://www.bilibili.com/",
    icon: ImageIcon,
    logoUrl: "https://cdn.simpleicons.org/bilibili",
    description: "Videos, anime, knowledge zone",
    category: "video",
  },
  {
    name: "GitHub",
    url: "https://github.com/",
    icon: BotIcon,
    logoUrl: "https://github.githubassets.com/favicons/favicon.svg",
    description: "Code repos, project collaboration",
    category: "dev",
  },
  {
    name: "Stack Overflow",
    url: "https://stackoverflow.com/",
    icon: BrainCircuitIcon,
    logoUrl: "https://cdn.simpleicons.org/stackoverflow",
    description: "Programming Q&A, troubleshooting",
    category: "dev",
  },
  {
    name: "MDN",
    url: "https://developer.mozilla.org/",
    icon: BookOpenIcon,
    logoUrl: "https://cdn.simpleicons.org/mdnwebdocs",
    description: "Web docs, API reference",
    category: "dev",
  },
  {
    name: "Zhihu",
    url: "https://www.zhihu.com/",
    icon: SearchIcon,
    logoUrl: "https://cdn.simpleicons.org/zhihu",
    description: "Q&A, columns, Chinese materials",
    category: "knowledge",
  },
  {
    name: "Wikipedia",
    url: "https://www.wikipedia.org/",
    icon: GraduationCapIcon,
    logoUrl: "https://cdn.simpleicons.org/wikipedia",
    description: "Encyclopedia, background materials",
    category: "knowledge",
  },
];

export const DESKTOP_APP_GROUPS: Array<{
  id: DesktopAppGroupId;
  appUrls: string[];
}> = [
  {
    id: "workspace",
    appUrls: WORKBENCH_BUILTIN_APPS.map((app) => app.launchUrl),
  },
  {
    id: "ai",
    appUrls: [
      "https://gemini.google.com/app",
      "https://notebooklm.google.com/",
      "https://chatgpt.com/",
      "https://www.doubao.com/chat/",
      "https://chat.deepseek.com/",
      "https://chat.qwen.ai/",
      "https://yiyan.baidu.com/",
      "https://yuanbao.tencent.com/",
    ],
  },
  {
    id: "video",
    appUrls: ["https://www.youtube.com/", "https://www.bilibili.com/"],
  },
  {
    id: "dev",
    appUrls: [
      "https://github.com/",
      "https://stackoverflow.com/",
      "https://developer.mozilla.org/",
    ],
  },
  {
    id: "knowledge",
    appUrls: ["https://www.zhihu.com/", "https://www.wikipedia.org/"],
  },
];

export const DESKTOP_SIDE_NAV: Array<{
  id: DesktopPanelId;
  icon: LucideIcon;
}> = [
  { id: "theme", icon: PaletteIcon },
  { id: "widgets", icon: PanelLeftIcon },
  { id: "wallpaper", icon: ImageIcon },
  { id: "games", icon: Gamepad2Icon },
];

export const DESKTOP_APP_ORDER_KEY = "echo:browser-desktop-app-order";
export const DOCK_APP_URLS_KEY = "echo:browser:dock-app-urls";
export const QUICK_LINKS_KEY = "echo:browser:quick-links";
export const FOLDERS_KEY = "echo:browser:folders";
export const WIDGETS_KEY = "echo:browser:widgets";
export const DEFAULT_DOCK_APP_URLS = [
  "echo://workspace/projects",
  "echo://workspace/paper-trading",
  "echo://workspace/intelligence",
  "echo://workspace/community",
  "https://gemini.google.com/app",
  "https://chat.deepseek.com/",
  "https://chat.qwen.ai/",
  "https://www.doubao.com/chat/",
  "https://chatgpt.com/",
  "https://github.com/",
];
export const INTERNAL_DOCK_APP_URLS = WORKBENCH_BUILTIN_APPS.map(
  (app) => app.launchUrl,
);
export const LEGACY_DOCK_REPLACEMENTS = new Set([
  "https://notebooklm.google.com/",
  "https://www.youtube.com/",
  "https://www.bilibili.com/",
  "https://www.perplexity.ai/",
]);
export const WIDGET_PANEL_TYPES: Widget["type"][] = [
  "calendar",
  "notes",
  "weather",
  "system",
];
export const GAME_PANEL_URLS = [
  "https://www.bilibili.com/",
  "https://poki.com/",
  "https://music.youtube.com/",
  "https://www.youtube.com/",
];

export function loadDesktopAppOrder(
  apps: readonly BrowserDesktopApp[],
): string[] {
  if (typeof window === "undefined") return apps.map((app) => app.url);
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(DESKTOP_APP_ORDER_KEY) || "[]",
    );
    if (!Array.isArray(parsed)) return apps.map((app) => app.url);
    const known = new Set(apps.map((app) => app.url));
    const saved = parsed.filter(
      (item): item is string => typeof item === "string" && known.has(item),
    );
    const missing = apps
      .map((app) => app.url)
      .filter((url) => !saved.includes(url));
    return [...saved, ...missing];
  } catch (e) {
    swallow(e);
    return apps.map((app) => app.url);
  }
}

export function loadDockAppUrls(apps: readonly BrowserDesktopApp[]): string[] {
  if (typeof window === "undefined") return DEFAULT_DOCK_APP_URLS;
  try {
    const known = new Set(apps.map((app) => app.url));
    const parsed: unknown = JSON.parse(
      localStorage.getItem(DOCK_APP_URLS_KEY) || "[]",
    );
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return DEFAULT_DOCK_APP_URLS;
    }
    const saved = parsed.filter(
      (item): item is string => typeof item === "string" && known.has(item),
    );
    if (saved.some((url) => INTERNAL_DOCK_APP_URLS.includes(url))) return saved;
    return [
      ...INTERNAL_DOCK_APP_URLS,
      ...saved.filter((url) => !LEGACY_DOCK_REPLACEMENTS.has(url)),
    ].slice(0, DEFAULT_DOCK_APP_URLS.length);
  } catch (e) {
    swallow(e);
    return DEFAULT_DOCK_APP_URLS;
  }
}

export function faviconForUrl(url: string): string {
  try {
    return `https://www.google.com/s2/favicons?domain=${
      new URL(url).hostname
    }&sz=64`;
  } catch (e) {
    swallow(e);
    return "";
  }
}

export function moveDesktopApp(
  order: string[],
  fromUrl: string,
  toUrl: string,
): string[] {
  if (fromUrl === toUrl) return order;
  const next = order.filter((url) => url !== fromUrl);
  const targetIndex = next.indexOf(toUrl);
  if (targetIndex < 0) return order;
  next.splice(targetIndex, 0, fromUrl);
  return next;
}
