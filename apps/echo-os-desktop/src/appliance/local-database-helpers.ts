import {
  AppWindowIcon,
  DatabaseIcon,
  FileImageIcon,
  FileTextIcon,
  FolderPlusIcon,
  HardDriveIcon,
  PlayIcon,
} from "lucide-react";
import {
  isNASAuthenticationError,
  isNASConnectivityError,
  nasResourceId,
  type NASApp,
  type NASFileAsset,
} from "@/core/storage/api";
import type {
  AppItem,
  DocumentSmartFilter,
  FileItem,
  ImageSmartFilter,
  LibraryKey,
  LibraryMeta,
  StorageCopy,
} from "./local-database-types";

export function fileItemKey(item: { path: string; resourceId?: string }): string {
  return item.resourceId || `path:${item.path}`;
}

export function buildLibraries(copy: StorageCopy): LibraryMeta[] {
  return [
    {
      key: "overview",
      label: copy.libraries.overviewLabel,
      detail: copy.libraries.overviewDetail,
      icon: DatabaseIcon,
    },
    {
      key: "apps",
      label: copy.libraries.appsLabel,
      detail: copy.libraries.appsDetail,
      icon: AppWindowIcon,
    },
    {
      key: "docs",
      label: copy.libraries.docsLabel,
      detail: copy.libraries.docsDetail,
      icon: FileTextIcon,
    },
    {
      key: "images",
      label: copy.libraries.imagesLabel,
      detail: copy.libraries.imagesDetail,
      icon: FileImageIcon,
    },
    {
      key: "videos",
      label: copy.libraries.videosLabel,
      detail: copy.libraries.videosDetail,
      icon: PlayIcon,
    },
    {
      key: "computer",
      label: copy.libraries.computerLabel,
      detail: copy.libraries.computerDetail,
      icon: HardDriveIcon,
    },
    {
      key: "sources",
      label: copy.libraries.sourcesLabel,
      detail: copy.libraries.sourcesDetail,
      icon: FolderPlusIcon,
    },
  ];
}

export const LIBRARY_KEYS = new Set<LibraryKey>([
  "overview",
  "apps",
  "docs",
  "images",
  "videos",
  "computer",
  "sources",
]);

export const DOCUMENT_PAGE_SIZE = 60;
export const IMAGE_PAGE_SIZE = 96;

export function fill(
  template: string,
  vars: Record<string, string | number>,
): string {
  return Object.entries(vars).reduce(
    (result, [key, value]) => result.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

export function isBrowserNetworkError(error: unknown): boolean {
  return (
    error instanceof TypeError &&
    /Failed to fetch|NetworkError|network error/i.test(error.message)
  );
}

export function isStorageConnectivityError(error: unknown): boolean {
  return isNASConnectivityError(error) || isBrowserNetworkError(error);
}

export function storageErrorMessage(error: unknown, copy: StorageCopy): string {
  if (isNASAuthenticationError(error)) return copy.service.credentialsExpired;
  if (isStorageConnectivityError(error)) return copy.service.networkError;
  return error instanceof Error ? error.message : String(error);
}

export function isLibraryKey(value: string | null): value is LibraryKey {
  return value !== null && LIBRARY_KEYS.has(value as LibraryKey);
}

export const delay = (ms: number) =>
  new Promise((resolve) => window.setTimeout(resolve, ms));

export function mapNASApp(item: NASApp, copy: StorageCopy): AppItem {
  const category =
    item.category === "system"
      ? copy.apps.typeSystemApp
      : item.category === "office"
        ? copy.apps.typeDocsSheets
        : copy.apps.typeWebResources;
  return {
    id: item.app_id,
    name: item.name,
    type: category,
    path: item.path,
    status: copy.apps.statusRegistered,
    icon: AppWindowIcon,
    tone:
      item.category === "system"
        ? "blue"
        : item.category === "office"
          ? "amber"
          : "violet",
    iconUrl: item.icon_available
      ? `/v1/apps/${encodeURIComponent(item.app_id)}/icon`
      : undefined,
  };
}

export function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 ** 2).toFixed(2)} MB`;
}

export function formatModified(mtimeNs: number): string {
  const date = new Date(mtimeNs / 1_000_000);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
        .format(date)
        .replaceAll("/", "-");
}

export function formatSeconds(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export const DOCUMENT_SMART_FILTERS: Array<[DocumentSmartFilter, string]> = [
  ["all", "全部"],
  ["recent", "最近"],
  ["pdf", "PDF"],
  ["office", "Office"],
  ["sheet", "表格"],
  ["text", "文本"],
];

export const IMAGE_SMART_FILTERS: Array<[ImageSmartFilter, string]> = [
  ["all", "全部"],
  ["screenshot", "截图"],
  ["receipt", "票据"],
  ["document", "文档图"],
  ["photo", "照片"],
];

export function assetSearchText(asset: NASFileAsset): string {
  return `${asset.name} ${asset.path} ${asset.extension} ${(asset.ai_labels ?? []).join(" ")}`.toLocaleLowerCase();
}

export function matchesDocumentFilter(
  asset: NASFileAsset,
  filter: DocumentSmartFilter,
  newestMtime: number,
): boolean {
  const extension = asset.extension.replace(/^\./, "").toLowerCase();
  if (filter === "all") return true;
  if (filter === "recent")
    return newestMtime - asset.mtime_ns <= 30 * 24 * 60 * 60 * 1_000_000_000;
  if (filter === "pdf") return extension === "pdf";
  if (filter === "office")
    return ["doc", "docx", "ppt", "pptx", "xls", "xlsx"].includes(extension);
  if (filter === "sheet")
    return ["xls", "xlsx", "csv", "tsv"].includes(extension);
  return ["md", "txt", "html", "htm", "rtf"].includes(extension);
}

export function imageSmartCategory(
  asset: NASFileAsset,
): Exclude<ImageSmartFilter, "all"> {
  const aiLabels = asset.ai_labels ?? [];
  if (aiLabels.includes("screenshot")) return "screenshot";
  if (aiLabels.includes("receipt")) return "receipt";
  if (aiLabels.includes("document")) return "document";
  const text = assetSearchText(asset);
  const extension = asset.extension.replace(/^\./, "").toLowerCase();
  if (/(截图|screen ?shot|截屏|capture)/i.test(text)) return "screenshot";
  if (/(票据|收据|发票|报销|receipt|invoice)/i.test(text)) return "receipt";
  if (/(文档|报告|表格|ppt|pdf|doc|xls|logo|slide)/i.test(text))
    return "document";
  if (["png", "webp"].includes(extension)) return "screenshot";
  return "photo";
}

export function fileAssetToItem(asset: NASFileAsset): FileItem {
  const extension = asset.extension.replace(/^\./, "").toUpperCase() || "FILE";
  return {
    name: asset.name,
    path: asset.path,
    assetId: asset.asset_id,
    resourceId: nasResourceId(asset),
    kind: extension,
    updated: formatModified(asset.mtime_ns),
    size: formatBytes(asset.size),
    icon: asset.kind === "image" ? FileImageIcon : FileTextIcon,
    tone: asset.kind === "image" ? "green" : "blue",
  };
}

export const TEXT_PREVIEW_EXTENSIONS = new Set([
  "c",
  "cc",
  "conf",
  "css",
  "csv",
  "go",
  "html",
  "htm",
  "ini",
  "json",
  "js",
  "jsx",
  "log",
  "md",
  "py",
  "rs",
  "sh",
  "sql",
  "svg",
  "ts",
  "tsx",
  "txt",
  "xml",
  "yaml",
  "yml",
]);

export function previewKind(
  item: FileItem,
): "text" | "image" | "video" | "pdf" | null {
  const extension = item.name.split(".").pop()?.toLowerCase() ?? "";
  if (TEXT_PREVIEW_EXTENSIONS.has(extension)) return "text";
  if (
    ["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp"].includes(extension)
  ) {
    return "image";
  }
  if (["mp4", "webm", "mov", "m4v", "ogg"].includes(extension)) {
    return "video";
  }
  if (extension === "pdf") return "pdf";
  return null;
}

export function toneClass(tone: string) {
  const classes: Record<string, string> = {
    blue: "bg-info/10 text-info",
    green: "bg-success/5 text-success",
    violet: "bg-chart-1/10 text-chart-1",
    amber: "bg-warning/5 text-warning",
    rose: "bg-destructive/5 text-destructive",
    zinc: "bg-muted text-muted-foreground",
  };
  return classes[tone] ?? tone;
}
