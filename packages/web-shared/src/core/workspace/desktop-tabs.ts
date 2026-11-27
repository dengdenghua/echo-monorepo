import { useSyncExternalStore } from "react";

import { currentActorScope } from "@/core/auth/api";
import { isBoolean, isNumber, isRecord, isString } from "@/core/utils/guards";
import {
  workspaceWebAppRoute,
  type WorkspaceWebShortcut,
} from "@/core/workbench/apps";
import { workbenchPersonalAppRoute } from "@/core/workspace/workbench-application";

function hostnameOfUrl(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "") || rawUrl;
  } catch {
    return rawUrl;
  }
}

export type DesktopDockTabKind = "file" | "web" | "app";

export type FileBadgeKind =
  | "pdf"
  | "word"
  | "excel"
  | "ppt"
  | "text"
  | "code"
  | "image"
  | "video"
  | "generic";

export interface DesktopDockTab {
  id: string;
  kind: DesktopDockTabKind;
  title: string;
  to: string;
  subtitle?: string;
  faviconUrl?: string;
  pinned?: boolean;
  updatedAt: number;
}

const STORAGE_KEY = "echo.desktop.open-tabs.v1";
const CHANGE_EVENT = "echo:desktop-open-tabs-changed";
const MAX_OPEN_TABS = 24;
const EMPTY_TABS: readonly DesktopDockTab[] = [];

let cache: {
  scope: string;
  items: readonly DesktopDockTab[];
} | null = null;

function isDockTabKind(value: unknown): value is DesktopDockTabKind {
  return value === "file" || value === "web" || value === "app";
}

export function extractFileName(path: string): string {
  const clean = path.trim().replace(/[\\/]+$/, "");
  if (!clean) return "文件";
  const parts = clean.split(/[\\/]/);
  return parts[parts.length - 1] || clean;
}

export function detectFileBadgeKind(nameOrPath: string): FileBadgeKind {
  const clean = nameOrPath.trim().split(/[?#]/)[0]?.toLowerCase() ?? "";
  const dot = clean.lastIndexOf(".");
  if (dot < 0 || dot === clean.length - 1) return "generic";
  const ext = clean.slice(dot + 1);
  if (ext === "pdf") return "pdf";
  if (ext === "doc" || ext === "docx" || ext === "rtf" || ext === "odt") {
    return "word";
  }
  if (ext === "xls" || ext === "xlsx" || ext === "csv" || ext === "tsv") {
    return "excel";
  }
  if (ext === "ppt" || ext === "pptx" || ext === "key") {
    return "ppt";
  }
  if (ext === "md" || ext === "markdown" || ext === "txt" || ext === "log") {
    return "text";
  }
  if (
    ext === "ts" ||
    ext === "tsx" ||
    ext === "js" ||
    ext === "jsx" ||
    ext === "mjs" ||
    ext === "cjs" ||
    ext === "py" ||
    ext === "json" ||
    ext === "html" ||
    ext === "htm" ||
    ext === "css" ||
    ext === "scss" ||
    ext === "yaml" ||
    ext === "yml" ||
    ext === "toml" ||
    ext === "xml" ||
    ext === "sh" ||
    ext === "sql" ||
    ext === "rs" ||
    ext === "go" ||
    ext === "java" ||
    ext === "c" ||
    ext === "cpp"
  ) {
    return "code";
  }
  if (
    ext === "png" ||
    ext === "jpg" ||
    ext === "jpeg" ||
    ext === "webp" ||
    ext === "gif" ||
    ext === "svg" ||
    ext === "bmp" ||
    ext === "ico"
  ) {
    return "image";
  }
  if (
    ext === "mp4" ||
    ext === "mov" ||
    ext === "webm" ||
    ext === "mkv" ||
    ext === "avi" ||
    ext === "m4v"
  ) {
    return "video";
  }
  return "generic";
}

export function normalizeWebTabUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate =
    /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function workspaceFileTabRoute(input: {
  path: string;
  title?: string;
  assetId?: string;
  threadId?: string;
}): string {
  const params = new URLSearchParams({ path: input.path });
  if (input.title?.trim()) params.set("title", input.title.trim());
  if (input.assetId?.trim()) params.set("assetId", input.assetId.trim());
  if (input.threadId?.trim()) params.set("threadId", input.threadId.trim());
  return `/workspace/file?${params.toString()}`;
}

export function resolveDockTabFromRoute(
  pathname: string,
  search: string,
  webShortcuts: readonly WorkspaceWebShortcut[] = [],
  personalAppNames?: ReadonlyMap<string, string>,
): Omit<DesktopDockTab, "updatedAt"> | null {
  const params = new URLSearchParams(search);

  if (pathname === "/workspace/web-app") {
    const cleanUrl = normalizeWebTabUrl(params.get("url") ?? "");
    if (!cleanUrl) return null;
    const matched = webShortcuts.find((item) => item.url === cleanUrl);
    const title =
      params.get("title")?.trim() ||
      matched?.name ||
      hostnameOfUrl(cleanUrl);
    return {
      id: `web:${cleanUrl}`,
      kind: "web",
      title,
      to: workspaceWebAppRoute({ url: cleanUrl, name: title }),
      subtitle: hostnameOfUrl(cleanUrl),
      ...(matched?.logoUrl ? { faviconUrl: matched.logoUrl } : {}),
    };
  }

  if (pathname === "/workspace/file") {
    const filePath = params.get("path")?.trim() ?? "";
    if (!filePath) return null;
    const assetId = params.get("assetId")?.trim() || undefined;
    const threadId = params.get("threadId")?.trim() || undefined;
    const title = params.get("title")?.trim() || extractFileName(filePath);
    return {
      id: `file:${filePath}`,
      kind: "file",
      title,
      to: workspaceFileTabRoute({ path: filePath, title, assetId, threadId }),
      subtitle: filePath,
    };
  }

  if (pathname === "/workspace/workbench") {
    const appId = params.get("app")?.trim() ?? "";
    if (!appId) return null;
    return {
      id: `app:${appId}`,
      kind: "app",
      title: personalAppNames?.get(appId) || appId,
      to: workbenchPersonalAppRoute(appId),
      subtitle: appId,
    };
  }

  return null;
}

export function desktopDockTabsStorageKey(
  scope = currentActorScope(),
): string {
  return `${STORAGE_KEY}:${encodeURIComponent(scope)}`;
}

function sanitizeTab(value: unknown): DesktopDockTab | null {
  if (!isRecord(value)) return null;
  const { id, kind, title, to, subtitle, faviconUrl, pinned, updatedAt } =
    value;
  if (
    !isString(id) ||
    !id.trim() ||
    !isDockTabKind(kind) ||
    !isString(title) ||
    !title.trim() ||
    !isString(to) ||
    !to.startsWith("/") ||
    !isNumber(updatedAt) ||
    !Number.isFinite(updatedAt)
  ) {
    return null;
  }
  return {
    id: id.trim().slice(0, 320),
    kind,
    title: title.trim().slice(0, 120),
    to: to.slice(0, 2048),
    ...(isString(subtitle) && subtitle.trim()
      ? { subtitle: subtitle.trim().slice(0, 320) }
      : {}),
    ...(isString(faviconUrl) && /^https?:\/\//i.test(faviconUrl)
      ? { faviconUrl: faviconUrl.trim() }
      : {}),
    ...(isBoolean(pinned) ? { pinned } : {}),
    updatedAt,
  };
}

function readTabs(): readonly DesktopDockTab[] {
  const scope = currentActorScope();
  if (cache?.scope === scope) return cache.items;
  if (typeof window === "undefined") return EMPTY_TABS;
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(desktopDockTabsStorageKey(scope)) || "[]",
    );
    const sanitized = Array.isArray(parsed)
      ? parsed
          .map(sanitizeTab)
          .filter((item): item is DesktopDockTab => item !== null)
      : [];
    const deduped = Array.from(
      new Map(sanitized.map((item) => [item.id, item])).values(),
    ).slice(0, MAX_OPEN_TABS);
    cache = { scope, items: deduped };
  } catch {
    cache = { scope, items: [] };
  }
  return cache.items;
}

function writeTabs(items: readonly DesktopDockTab[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      desktopDockTabsStorageKey(),
      JSON.stringify(items),
    );
    cache = null;
    window.dispatchEvent(new Event(CHANGE_EVENT));
  } catch {
    /* Private browsing or full quota should not interrupt tab opening. */
  }
}

function evictExcessUnpinned(
  items: readonly DesktopDockTab[],
): DesktopDockTab[] {
  const result = [...items];
  while (result.length > MAX_OPEN_TABS) {
    let oldestUnpinnedIndex = -1;
    let oldestTime = Infinity;
    for (let i = 0; i < result.length; i += 1) {
      const candidate = result[i];
      if (!candidate || candidate.pinned) continue;
      if (candidate.updatedAt < oldestTime) {
        oldestTime = candidate.updatedAt;
        oldestUnpinnedIndex = i;
      }
    }
    if (oldestUnpinnedIndex >= 0) {
      result.splice(oldestUnpinnedIndex, 1);
    } else {
      result.shift();
    }
  }
  return result;
}

export function openDesktopTab(
  input: Omit<DesktopDockTab, "updatedAt">,
): void {
  if (typeof window === "undefined") return;
  const candidate = sanitizeTab({ ...input, updatedAt: Date.now() });
  if (!candidate) return;
  const current = readTabs();
  const existingIndex = current.findIndex((item) => item.id === candidate.id);
  if (existingIndex >= 0) {
    const existing = current[existingIndex];
    if (
      existing &&
      existing.title === candidate.title &&
      existing.to === candidate.to &&
      existing.subtitle === candidate.subtitle &&
      existing.faviconUrl === candidate.faviconUrl
    ) {
      return;
    }
    const next = [...current];
    next[existingIndex] = {
      ...candidate,
      pinned: existing?.pinned ?? candidate.pinned,
    };
    writeTabs(next);
    return;
  }
  writeTabs(evictExcessUnpinned([...current, candidate]));
}

export function closeDesktopTab(id: string): string | null {
  const current = readTabs();
  const index = current.findIndex((item) => item.id === id);
  if (index < 0) return null;
  const next = current.filter((item) => item.id !== id);
  writeTabs(next);
  if (next.length === 0) return null;
  const neighbor = next[Math.min(index, next.length - 1)];
  return neighbor?.to ?? null;
}

export function toggleDesktopTabPin(id: string): void {
  const current = readTabs();
  const next = current.map((item) =>
    item.id === id ? { ...item, pinned: !item.pinned } : item,
  );
  writeTabs(next);
}

export function clearUnpinnedDesktopTabs(): void {
  const current = readTabs();
  writeTabs(current.filter((item) => item.pinned));
}

export function reorderDesktopTabs(fromId: string, toId: string): void {
  if (!fromId || !toId || fromId === toId) return;
  const current = readTabs();
  const fromIndex = current.findIndex((item) => item.id === fromId);
  const toIndex = current.findIndex((item) => item.id === toId);
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
  const next = [...current];
  const [moved] = next.splice(fromIndex, 1);
  if (!moved) return;
  next.splice(toIndex, 0, moved);
  writeTabs(next);
}

export function closeOtherDesktopTabs(keepId: string): void {
  const current = readTabs();
  const next = current.filter((item) => item.id === keepId);
  if (next.length === current.length) return;
  writeTabs(next);
}

export function resetDesktopDockTabsCache(): void {
  cache = null;
}

function subscribe(listener: () => void): () => void {
  const onChange = () => {
    cache = null;
    listener();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === desktopDockTabsStorageKey()) onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useDesktopDockTabs(): readonly DesktopDockTab[] {
  return useSyncExternalStore(subscribe, readTabs, () => EMPTY_TABS);
}
