import {
  FolderIcon,
  GlobeIcon,
  HardDriveIcon,
  ImageIcon,
  MonitorIcon,
  SettingsIcon,
  ShoppingBagIcon,
  SmartphoneIcon,
  TerminalSquareIcon,
} from "lucide-react";
import type {
  LucideIcon,
} from "lucide-react";
import {
  queueComposerFiles,
} from "@/core/composer-file-inbox";
import {
  queueComposerImageEntry,
} from "@/core/composer-image-inbox";
import type {
  NativeDesktopItem,
} from "@/types/electron";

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
    name: "存储中心",
    subtitle: "容量、磁盘与共享",
    route: "/storage-center",
    icon: HardDriveIcon,
    color: "linear-gradient(150deg, #38bdf8 0%, #0284c7 50%, #0369a1 100%)",
  },
  {
    name: "设备连接",
    subtitle: "手机、终端与远程访问",
    route: "/device-link",
    icon: SmartphoneIcon,
    color: "linear-gradient(145deg, #7f9cff, #4455d8)",
  },
  {
    name: "手机镜像",
    subtitle: "多屏协同与手机投屏",
    route: "/phone-mirror",
    icon: SmartphoneIcon,
    color: "linear-gradient(150deg, #6fe3f0 0%, #08788a 60%, #043c45 100%)",
    dock: true,
  },
  {
    name: "知识库",
    subtitle: "工作区与资料",
    route: "/workspace/knowledge",
    icon: FolderIcon,
    color: "linear-gradient(145deg, #ffd65d, #e58a18)",
  },
  {
    name: "ECHO Hub",
    subtitle: "应用、服务与扩展",
    route: "/hub",
    icon: ShoppingBagIcon,
    color: "linear-gradient(145deg, #72b9ff, #3158d8)",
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
export const CORE_DOCK_APP_ROUTES = new Set([
  "/workspace/realtime/new",
  "/browser",
  "/photos",
]);

// Agent 工作台在桌面上由左侧 Echo Agent 状态卡作为唯一主入口。
// Dock placement is declared on each app entry so route aliases cannot drift.
export const OPERATOR_ONLY_APP_ROUTES = new Set([
  "/storage-center",
  "/device-link",
  "/workspace/observability",
  "/workspace",
]);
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
// 母体 echo-agent 走寄生路线(透明叠加真实桌面的整理工具,类比腾讯/360
// 桌面助手),那里此常量为 false:保留 opt-in 门、desktop-overlay 透明类与
// 鼠标穿透。把差异收敛到这一个常量,从母体合并更新时冲突面最小。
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

/** Dock 图标右上角的待审批数。 */
export function ApprovalCountBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="absolute -right-1 -top-1 grid min-w-4 place-items-center rounded-full border border-white/80 bg-amber-500 px-1 text-[9px] font-semibold leading-4 text-white shadow-sm">
      {Math.min(count, 99)}
    </span>
  );
}
