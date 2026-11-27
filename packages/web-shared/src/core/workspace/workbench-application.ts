import { useSyncExternalStore } from "react";

import { currentActorScope } from "@/core/auth/api";
import { isNumber, isRecord, isString } from "@/core/utils/guards";
import {
  WORKBENCH_BUILTIN_APPS,
  type WorkbenchBuiltinApp,
} from "@/core/workbench/apps";

export const WORKBENCH_HOME_ROUTE = "/workspace/workbench";

export const WORKBENCH_MANAGED_PREFIXES: readonly string[] = [
  WORKBENCH_HOME_ROUTE,
  "/workspace/mail",
  "/workspace/projects",
  "/workspace/paper-trading",
  "/workspace/design",
  "/workspace/narrative",
  "/workspace/intelligence",
  "/workspace/evolution",
  "/workspace/community",
  "/workspace/web-app",
];

function stripQueryAndHash(value: string): string {
  return value.split(/[?#]/)[0] || value;
}

function searchParamsFor(pathname: string, search: string): URLSearchParams {
  if (search) return new URLSearchParams(search);
  const index = pathname.indexOf("?");
  return new URLSearchParams(index === -1 ? "" : pathname.slice(index));
}

export function isWorkbenchApplication(pathname: string): boolean {
  const clean = stripQueryAndHash(pathname);
  return WORKBENCH_MANAGED_PREFIXES.some(
    (base) => clean === base || clean.startsWith(`${base}/`),
  );
}

export function workbenchPersonalAppRoute(deploymentId: string): string {
  return `${WORKBENCH_HOME_ROUTE}?app=${encodeURIComponent(deploymentId)}`;
}

export type ActiveWorkbenchTarget =
  | { kind: "home" }
  | { kind: "personal"; id: string }
  | { kind: "web"; url: string; title: string }
  | { kind: "builtin"; app: WorkbenchBuiltinApp };

export function resolveActiveWorkbenchTarget(
  pathname: string,
  search = "",
): ActiveWorkbenchTarget {
  const clean = stripQueryAndHash(pathname);
  const params = searchParamsFor(pathname, search);

  if (
    clean === WORKBENCH_HOME_ROUTE ||
    clean.startsWith(`${WORKBENCH_HOME_ROUTE}/`)
  ) {
    const appId = params.get("app")?.trim();
    if (appId) return { kind: "personal", id: appId };
    return { kind: "home" };
  }

  if (clean === "/workspace/web-app" || clean.startsWith("/workspace/web-app/")) {
    return {
      kind: "web",
      url: params.get("url")?.trim() ?? "",
      title: params.get("title")?.trim() ?? "",
    };
  }

  const builtin = WORKBENCH_BUILTIN_APPS.find((candidate) => {
    const base = stripQueryAndHash(candidate.workspaceRoute);
    return clean === base || clean.startsWith(`${base}/`);
  });
  if (builtin) return { kind: "builtin", app: builtin };

  return { kind: "home" };
}

const SIDEBAR_OPEN_KEY = "echo:workbench:sidebar-open.v1";

export function readWorkbenchSidebarOpen(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(SIDEBAR_OPEN_KEY) !== "false";
  } catch {
    return true;
  }
}

export function saveWorkbenchSidebarOpen(open: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SIDEBAR_OPEN_KEY, open ? "true" : "false");
  } catch {
    /* Private browsing or storage quota error should not break navigation. */
  }
}

export type RecentWorkbenchKind = "builtin" | "personal" | "web";

export interface RecentWorkbenchItem {
  key: string;
  kind: RecentWorkbenchKind;
  label: string;
  to: string;
  iconKey?: string;
  updatedAt: number;
}

const RECENT_STORAGE_KEY = "echo:workbench:recent.v1";
const RECENT_CHANGE_EVENT = "echo:workbench-recent-changed";
const MAX_RECENT_ITEMS = 6;
const EMPTY_RECENT_ITEMS: readonly RecentWorkbenchItem[] = [];

let recentCache: {
  scope: string;
  items: readonly RecentWorkbenchItem[];
} | null = null;

export function recentWorkbenchStorageKey(
  scope = currentActorScope(),
): string {
  return `${RECENT_STORAGE_KEY}:${encodeURIComponent(scope)}`;
}

function isRecentKind(value: unknown): value is RecentWorkbenchKind {
  return value === "builtin" || value === "personal" || value === "web";
}

function sanitizeRecentItem(value: unknown): RecentWorkbenchItem | null {
  if (!isRecord(value)) return null;
  const { key, kind, label, to, iconKey, updatedAt } = value;
  if (
    !isString(key) ||
    !key.trim() ||
    !isRecentKind(kind) ||
    !isString(label) ||
    !label.trim() ||
    !isString(to) ||
    !to.startsWith("/") ||
    !isNumber(updatedAt) ||
    !Number.isFinite(updatedAt)
  ) {
    return null;
  }
  return {
    key: key.trim().slice(0, 200),
    kind,
    label: label.trim().slice(0, 80),
    to,
    ...(isString(iconKey) && iconKey.trim()
      ? { iconKey: iconKey.trim() }
      : {}),
    updatedAt,
  };
}

function readRecentItems(): readonly RecentWorkbenchItem[] {
  const scope = currentActorScope();
  if (recentCache?.scope === scope) return recentCache.items;
  if (typeof window === "undefined") return EMPTY_RECENT_ITEMS;
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(recentWorkbenchStorageKey(scope)) || "[]",
    );
    const items = Array.isArray(parsed)
      ? parsed
          .map(sanitizeRecentItem)
          .filter((item): item is RecentWorkbenchItem => item !== null)
      : [];
    const deduped = Array.from(
      new Map(items.map((item) => [item.key, item])).values(),
    ).slice(0, MAX_RECENT_ITEMS);
    recentCache = { scope, items: deduped };
  } catch {
    recentCache = { scope, items: [] };
  }
  return recentCache.items;
}

function writeRecentItems(items: readonly RecentWorkbenchItem[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      recentWorkbenchStorageKey(),
      JSON.stringify(items),
    );
    recentCache = null;
    window.dispatchEvent(new Event(RECENT_CHANGE_EVENT));
  } catch {
    /* Restricted storage still permits current session use. */
  }
}

export function recordRecentWorkbenchItem(
  item: Omit<RecentWorkbenchItem, "updatedAt">,
): void {
  if (typeof window === "undefined") return;
  const candidate = sanitizeRecentItem({ ...item, updatedAt: Date.now() });
  if (!candidate) return;
  const current = readRecentItems();
  const next = [
    candidate,
    ...current.filter((entry) => entry.key !== candidate.key),
  ].slice(0, MAX_RECENT_ITEMS);
  writeRecentItems(next);
}

export function clearRecentWorkbenchItems(): void {
  writeRecentItems([]);
}

export function resetRecentWorkbenchCache(): void {
  recentCache = null;
}

function subscribeRecent(listener: () => void): () => void {
  const onChange = () => {
    recentCache = null;
    listener();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === recentWorkbenchStorageKey()) onChange();
  };
  window.addEventListener(RECENT_CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(RECENT_CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useRecentWorkbenchItems(): readonly RecentWorkbenchItem[] {
  return useSyncExternalStore(
    subscribeRecent,
    readRecentItems,
    () => EMPTY_RECENT_ITEMS,
  );
}

export const LAST_WORKBENCH_ROUTE_KEY = "echo:workbench:last-route.v1";
const LAST_ROUTE_CHANGE_EVENT = "echo:workbench-last-route-changed";

let lastRouteCache: {
  scope: string;
  route: string;
} | null = null;

export function lastWorkbenchRouteStorageKey(
  scope = currentActorScope(),
): string {
  return `${LAST_WORKBENCH_ROUTE_KEY}:${encodeURIComponent(scope)}`;
}

function isPersistableWorkbenchRoute(route: string): boolean {
  if (!route.startsWith("/")) return false;
  const base = stripQueryAndHash(route);
  if (base === "/workspace/web-app" || base.startsWith("/workspace/web-app/")) {
    return false;
  }
  return isWorkbenchApplication(route);
}

export function readLastWorkbenchRoute(): string {
  const scope = currentActorScope();
  if (lastRouteCache?.scope === scope) return lastRouteCache.route;
  if (typeof window === "undefined") return WORKBENCH_HOME_ROUTE;
  let resolved = WORKBENCH_HOME_ROUTE;
  try {
    const raw = window.localStorage.getItem(lastWorkbenchRouteStorageKey(scope));
    if (raw && isPersistableWorkbenchRoute(raw)) {
      resolved = raw;
    }
  } catch {
    resolved = WORKBENCH_HOME_ROUTE;
  }
  lastRouteCache = { scope, route: resolved };
  return resolved;
}

export function saveLastWorkbenchRoute(route: string): void {
  if (typeof window === "undefined") return;
  if (!isPersistableWorkbenchRoute(route)) return;
  const current = readLastWorkbenchRoute();
  if (current === route) return;
  try {
    window.localStorage.setItem(lastWorkbenchRouteStorageKey(), route);
    lastRouteCache = null;
    window.dispatchEvent(new Event(LAST_ROUTE_CHANGE_EVENT));
  } catch {
    /* Private mode still supports the current route in memory. */
  }
}

export function resetLastWorkbenchRouteCache(): void {
  lastRouteCache = null;
}

function subscribeLastRoute(listener: () => void): () => void {
  const onChange = () => {
    lastRouteCache = null;
    listener();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === lastWorkbenchRouteStorageKey()) onChange();
  };
  window.addEventListener(LAST_ROUTE_CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(LAST_ROUTE_CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useLastWorkbenchRoute(): string {
  return useSyncExternalStore(
    subscribeLastRoute,
    readLastWorkbenchRoute,
    () => WORKBENCH_HOME_ROUTE,
  );
}
