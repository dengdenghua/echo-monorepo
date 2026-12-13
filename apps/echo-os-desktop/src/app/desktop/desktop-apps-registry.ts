import {
  AppWindowIcon,
  Building2Icon,
  DatabaseIcon,
  FolderIcon,
  GlobeIcon,
  HardDriveIcon,
  ImageIcon,
  MonitorIcon,
  SettingsIcon,
  ShoppingBagIcon,
  SmartphoneIcon,
  TerminalSquareIcon,
  TvIcon,
  type LucideIcon,
} from "lucide-react";

import type { MacShellApp } from "@/appliance/shell/mac-shell-types";
import { queueComposerFiles } from "@/core/composer-file-inbox";
import { queueComposerImageEntry } from "@/core/composer-image-inbox";
import {
  findWorkbenchApp,
  supportsPresentation,
  workbenchRoutePath,
} from "@/core/workbench/apps";
import { availableDesktopWorkbenchApps } from "@/core/workbench/desktop-apps";
import type { NativeDesktopItem } from "@/types/electron";

export type DesktopApp = {
  name: string;
  subtitle: string;
  route: string;
  icon: LucideIcon;
  color: string;
  // Agent 工作台类应用直接渲染在系统窗口中，不再加载另一套前端。
  windowed?: boolean;
  /** The shared app registry owns Dock placement; core desktop apps opt in here. */
  dock?: boolean;
};

export type DesktopCategory = {
  key: "all" | "folder" | "app" | "image" | "document" | "package" | "other";
  label: string;
};

export const DESKTOP_APPS: DesktopApp[] = [
  {
    name: "工作台",
    subtitle: "对话、编程、项目",
    route: "/workspace/realtime/new",
    icon: MonitorIcon,
    color: "linear-gradient(145deg, #141820, #020409)",
    windowed: true,
    dock: true,
  },
  {
    name: "AI 浏览器",
    subtitle: "浏览、调研、自动化",
    route: "/browser",
    icon: GlobeIcon,
    color: "linear-gradient(150deg, #ffffff 0%, #f1f5f9 60%, #e2e8f0 100%)",
    dock: true,
  },
  {
    name: "照片",
    subtitle: "本地智能相册",
    route: "/photos",
    icon: ImageIcon,
    color: "linear-gradient(150deg, #ffffff 0%, #f8fafc 60%, #f1f5f9 100%)",
    dock: true,
  },
  {
    name: "娱乐模式",
    subtitle: "客厅影视库与大屏控制",
    route: "/tv",
    icon: TvIcon,
    color: "linear-gradient(145deg, #ff6272, #df1e3e)",
  },
  {
    name: "知识库",
    subtitle: "工作区与资料",
    route: "/workspace/knowledge",
    icon: FolderIcon,
    color: "linear-gradient(145deg, #ffd65d, #e58a18)",
    windowed: true,
  },
  {
    name: "组织与云盘",
    subtitle: "组织架构、企业云盘与审计",
    route: "/workspace/organizations",
    icon: Building2Icon,
    color: "linear-gradient(145deg, #6366f1, #3730a3)",
    windowed: true,
  },
  {
    name: "ECHO Hub",
    subtitle: "应用、服务与扩展",
    route: "/hub",
    icon: ShoppingBagIcon,
    color: "linear-gradient(145deg, #72b9ff, #3158d8)",
    dock: true,
  },
  {
    name: "设备协同",
    subtitle: "手机镜像、配对与远程访问",
    route: "/device-link",
    icon: SmartphoneIcon,
    color: "linear-gradient(145deg, #7f9cff, #4455d8)",
  },
  {
    name: "存储中心",
    subtitle: "容量、磁盘与共享",
    route: "/storage-center",
    icon: HardDriveIcon,
    color: "linear-gradient(150deg, #38bdf8 0%, #0284c7 50%, #0369a1 100%)",
  },
  {
    name: "终端日志",
    subtitle: "运行状态",
    route: "/workspace/observability",
    icon: TerminalSquareIcon,
    color: "linear-gradient(145deg, #555d68, #1e232b)",
    windowed: true,
  },
  {
    name: "系统设置",
    subtitle: "账号、模型、权限",
    route: "/workspace",
    icon: SettingsIcon,
    color: "linear-gradient(145deg, #90959d, #444950)",
  },
];

export const DESKTOP_WORKBENCH_APP = DESKTOP_APPS.find(
  (app) => app.route === "/workspace/realtime/new",
)!;

export const ECHO_APP_STORE_ID = "echo-app-store";

/** Essential human anchors that permanently stay on the ambient Dock. */
export const CORE_DOCK_APP_ROUTES = new Set(
  DESKTOP_APPS.filter((app) => app.dock).map((app) => app.route),
);

/** Device-operator-only administrative tools hidden from family member profiles. */
export const OPERATOR_ONLY_APP_ROUTES = new Set([
  "/storage-center",
  "/device-link",
  "/phone-mirror",
  "/workspace/observability",
]);

export function filterVisibleDesktopApps(
  isDeviceOperator: boolean,
  workbenchAvailability: ReadonlyMap<string, boolean> | null,
): DesktopApp[] {
  return [
    ...DESKTOP_APPS,
    ...availableDesktopWorkbenchApps(workbenchAvailability).map(
      (app): DesktopApp => ({
        name: app.name,
        subtitle: app.description,
        route: app.workspaceRoute,
        icon: app.icon === "database" ? DatabaseIcon : AppWindowIcon,
        color: "linear-gradient(145deg, #555d68, #1e232b)",
        windowed: true,
        dock: false,
      }),
    ),
  ].filter(
    (app) =>
      isDeviceOperator ||
      !OPERATOR_ONLY_APP_ROUTES.has(workbenchRoutePath(app.route)),
  );
}

export function shouldShowDecisionInboxApp(
  decidableApprovalCount: number,
  decisionInboxOpen: boolean,
): boolean {
  return decidableApprovalCount > 0 || decisionInboxOpen;
}

export function shouldShowActivityMonitorApp(
  hasNativeSystemInfo: boolean,
  activityMonitorOpen: boolean,
): boolean {
  return hasNativeSystemInfo || activityMonitorOpen;
}

export const DESKTOP_CATEGORIES: DesktopCategory[] = [
  { key: "all", label: "全部" },
  { key: "folder", label: "文件夹" },
  { key: "app", label: "应用" },
  { key: "image", label: "图片" },
  { key: "document", label: "文档" },
  { key: "package", label: "安装包" },
  { key: "other", label: "其他" },
];

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "svg",
  "ico",
]);
const DOCUMENT_EXTENSIONS = new Set([
  "txt",
  "md",
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "csv",
]);
const PACKAGE_EXTENSIONS = new Set([
  "zip",
  "rar",
  "7z",
  "tar",
  "gz",
  "exe",
  "msi",
  "dmg",
  "pkg",
]);
export const ARCHIVE_FOLDER_MAP: Record<string, string> = {
  image: "图片",
  document: "文档",
  package: "安装包",
  other: "其他",
};

// Echo OS 原生路线:桌面即系统主页 —— 默认进入、不透明、自带壁纸+启动器。
export const IS_NATIVE_DESKTOP = true;

export function getDesktopItemCategory(
  item: NativeDesktopItem,
): DesktopCategory["key"] {
  if (item.kind === "folder") return "folder";
  if (item.kind === "app") return "app";
  if (IMAGE_EXTENSIONS.has(item.extension)) return "image";
  if (DOCUMENT_EXTENSIONS.has(item.extension)) return "document";
  if (PACKAGE_EXTENSIONS.has(item.extension)) return "package";
  return "other";
}

export function groupDesktopItems(items: NativeDesktopItem[]) {
  return DESKTOP_CATEGORIES.filter((category) => category.key !== "all")
    .map((category) => ({
      key: category.key,
      title: category.label,
      items: items.filter(
        (item) => getDesktopItemCategory(item) === category.key,
      ),
    }))
    .filter((group) => group.items.length > 0);
}

export function countActiveMcpServers(config: unknown): number {
  if (!config || typeof config !== "object") return 0;
  const candidate = config as {
    mcpServers?: Record<string, unknown>;
    mcp_servers?: Record<string, unknown>;
  };
  const servers = candidate.mcpServers ?? candidate.mcp_servers;
  if (!servers || typeof servers !== "object") return 0;
  return Object.values(servers).filter((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const record = entry as { disabled?: unknown; enabled?: unknown };
    return record.disabled !== true && record.enabled !== false;
  }).length;
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("无法读取图片内容"));
    };
    reader.onerror = () => reject(new Error("无法读取图片内容"));
    reader.readAsDataURL(file);
  });
}

export async function stageWorkbenchComposerFiles(files?: File[]): Promise<void> {
  if (!files || files.length === 0) return;

  const nativeRefs = files.flatMap((file) => {
    const rawPath = (file as File & { path?: unknown }).path;
    return typeof rawPath === "string" && rawPath.trim()
      ? [{ path: rawPath.trim(), sourceLabel: "桌面意图投喂" }]
      : [];
  });
  if (nativeRefs.length > 0) {
    queueComposerFiles("echo-assistant", nativeRefs);
  }

  const imageFiles = files.filter((file) => file.type.startsWith("image/"));
  if (imageFiles.length > 0) {
    const settled = await Promise.allSettled(
      imageFiles.map(async (file) => ({
        filename: file.name,
        dataUrl: await readFileAsDataUrl(file),
      })),
    );
    for (const item of settled) {
      if (item.status === "fulfilled") {
        queueComposerImageEntry({
          dataUrl: item.value.dataUrl,
          filename: item.value.filename,
          sourceLabel: "桌面意图投喂",
        });
      }
    }
  }
}

export function buildOrderedDesktopShellApps({
  desktopShellApps,
  filesApp,
  tasksApp,
  decisionInboxApp,
  activityMonitorApp,
  showDecisionInbox,
  showActivityMonitor,
  containerApps = [],
  nativeApps = [],
}: {
  desktopShellApps: readonly MacShellApp[];
  filesApp: MacShellApp;
  tasksApp: MacShellApp;
  decisionInboxApp: MacShellApp;
  activityMonitorApp: MacShellApp;
  showDecisionInbox: boolean;
  showActivityMonitor: boolean;
  containerApps?: readonly MacShellApp[];
  nativeApps?: readonly MacShellApp[];
}): MacShellApp[] {
  const byId = new Map(desktopShellApps.map((app) => [app.id, app]));
  const pickDesktop = (route: string) => {
    const item = byId.get(`echo:${route}`);
    return item ? [item] : [];
  };
  const categorizedIds = new Set([
    "echo:/workspace/realtime/new",
    "echo:/browser",
    "echo:/photos",
    "echo:/tv",
    "echo:/workspace/knowledge",
    "echo:/workspace/organizations",
    "echo:/hub",
    "echo:/device-link",
    "echo:/storage-center",
    "echo:/workspace/observability",
    "echo:/workspace",
  ]);
  const workbenchApps = desktopShellApps.filter(
    (app) => !categorizedIds.has(app.id),
  );
  return [
    ...pickDesktop("/workspace/realtime/new"),
    ...pickDesktop("/browser"),
    filesApp,
    ...pickDesktop("/photos"),
    ...pickDesktop("/tv"),
    ...pickDesktop("/workspace/knowledge"),
    ...pickDesktop("/workspace/organizations"),
    ...pickDesktop("/hub"),
    ...workbenchApps,
    tasksApp,
    ...(showDecisionInbox ? [decisionInboxApp] : []),
    ...pickDesktop("/device-link"),
    ...pickDesktop("/storage-center"),
    ...pickDesktop("/workspace/observability"),
    ...(showActivityMonitor ? [activityMonitorApp] : []),
    ...pickDesktop("/workspace"),
    ...containerApps,
    ...nativeApps,
  ];
}

export function shouldOpenDesktopAppDirectly(
  route: string,
  options?: { ask?: boolean },
): boolean {
  const registered = findWorkbenchApp(route);
  if (!registered) return true;
  return !options?.ask && supportsPresentation(registered, "standalone");
}
