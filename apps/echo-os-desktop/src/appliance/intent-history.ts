import { actorScopedStorageKey } from "@/core/auth/scoped-storage";

export interface PinnedIntentItem {
  id: string;
  label: string;
  prompt: string;
}

const HISTORY_STORAGE_PREFIX = "echo-intent-history";
const PINNED_STORAGE_PREFIX = "echo-pinned-intents";
const MAX_HISTORY_ITEMS = 20;
const MAX_PINNED_ITEMS = 4;

function readStorageJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeStorageJson(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing or storage quota exceeded: degrade to in-memory caller state.
  }
}

export function formatPinnedIntentLabel(prompt: string): string {
  const compact = prompt.trim().replace(/\s+/g, " ");
  const urlMatch = /https?:\/\/[^\s"'<>`]+/i.exec(compact);
  if (urlMatch) {
    try {
      const parsed = new URL(urlMatch[0]);
      const host = parsed.hostname.replace(/^www\./i, "");
      const remainder = compact
        .replace(urlMatch[0], " ")
        .replace(/^(?:打开|访问|浏览|帮我(?:看看|打开)?)\s*/i, "")
        .replace(/\s+/g, " ")
        .trim();
      const combined = remainder ? `${host} · ${remainder}` : host;
      return combined.length <= 16
        ? combined
        : `${combined.slice(0, 15)}…`;
    } catch {
      // Fallback to standard length clipping when URL is partial
    }
  }
  if (compact.length <= 14) return compact;
  return `${compact.slice(0, 13)}…`;
}

export function readIntentHistory(actor?: string): string[] {
  const key = actorScopedStorageKey(HISTORY_STORAGE_PREFIX, actor);
  const parsed = readStorageJson<unknown>(key, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, MAX_HISTORY_ITEMS);
}

export function recordIntentHistory(
  actor: string | undefined,
  prompt: string,
): string[] {
  const trimmed = prompt.trim();
  if (trimmed.length < 2) return readIntentHistory(actor);
  const current = readIntentHistory(actor);
  const next = [trimmed, ...current.filter((item) => item !== trimmed)].slice(
    0,
    MAX_HISTORY_ITEMS,
  );
  writeStorageJson(actorScopedStorageKey(HISTORY_STORAGE_PREFIX, actor), next);
  return next;
}

export function readPinnedIntents(actor?: string): PinnedIntentItem[] {
  const key = actorScopedStorageKey(PINNED_STORAGE_PREFIX, actor);
  const parsed = readStorageJson<unknown>(key, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter(
      (item): item is PinnedIntentItem =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as PinnedIntentItem).id === "string" &&
        typeof (item as PinnedIntentItem).label === "string" &&
        typeof (item as PinnedIntentItem).prompt === "string" &&
        (item as PinnedIntentItem).prompt.trim().length > 0,
    )
    .slice(0, MAX_PINNED_ITEMS);
}

export function togglePinnedIntent(
  actor: string | undefined,
  prompt: string,
): { items: PinnedIntentItem[]; pinned: boolean } {
  const trimmed = prompt.trim();
  const current = readPinnedIntents(actor);
  if (trimmed.length < 2) {
    return { items: current, pinned: false };
  }
  const existing = current.find((item) => item.prompt === trimmed);
  const key = actorScopedStorageKey(PINNED_STORAGE_PREFIX, actor);
  if (existing) {
    const next = current.filter((item) => item.id !== existing.id);
    writeStorageJson(key, next);
    return { items: next, pinned: false };
  }
  const newItem: PinnedIntentItem = {
    id: `pin_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    label: formatPinnedIntentLabel(trimmed),
    prompt: trimmed,
  };
  const next = [newItem, ...current].slice(0, MAX_PINNED_ITEMS);
  writeStorageJson(key, next);
  return { items: next, pinned: true };
}

export function removePinnedIntent(
  actor: string | undefined,
  id: string,
): PinnedIntentItem[] {
  const next = readPinnedIntents(actor).filter((item) => item.id !== id);
  writeStorageJson(
    actorScopedStorageKey(PINNED_STORAGE_PREFIX, actor),
    next,
  );
  return next;
}
