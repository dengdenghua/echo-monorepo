import { useSyncExternalStore } from "react";

export interface MessageBranchVariant {
  id: string;
  content: string;
  createdAt: number;
  model?: string | null;
  prompt?: string;
}

interface BranchSlotState {
  /** Archived historical variants (oldest -> newest). */
  archived: MessageBranchVariant[];
  /** Selected view index across `[...archived, live]`; null = live (latest). */
  selectedIndex: number | null;
}

type ThreadBranchMap = Record<string, Record<string, BranchSlotState>>;

const STORAGE_KEY = "echo:message-branches:v1";
const MAX_THREADS = 40;
const MAX_VARIANTS_PER_SLOT = 12;

let memoryStore: ThreadBranchMap | null = null;
let versionCounter = 0;
const listeners = new Set<() => void>();

function notify(): void {
  versionCounter += 1;
  for (const listener of listeners) {
    listener();
  }
}

function loadStore(): ThreadBranchMap {
  if (memoryStore !== null) return memoryStore;
  if (typeof window === "undefined" || !window.localStorage) {
    memoryStore = {};
    return memoryStore;
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      memoryStore = {};
      return memoryStore;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      memoryStore = parsed as ThreadBranchMap;
      return memoryStore;
    }
  } catch {
    // Ignore corrupted storage and reset cleanly.
  }
  memoryStore = {};
  return memoryStore;
}

function persistStore(): void {
  if (!memoryStore || typeof window === "undefined" || !window.localStorage) {
    return;
  }
  const threadKeys = Object.keys(memoryStore);
  if (threadKeys.length > MAX_THREADS) {
    for (const stale of threadKeys.slice(0, threadKeys.length - MAX_THREADS)) {
      delete memoryStore[stale];
    }
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(memoryStore));
  } catch {
    // Quota exceeded — keep in-memory store intact.
  }
}

/** Deterministic anchor key from messageId or normalized prompt text. */
export function computeBranchAnchor(
  messageId?: string | null,
  promptText?: string | null,
): string | null {
  const prompt = (promptText ?? "").trim();
  if (prompt) {
    let hash = 2_166_136_261;
    const sample = prompt.slice(0, 240);
    for (let i = 0; i < sample.length; i += 1) {
      hash ^= sample.charCodeAt(i);
      hash = Math.imul(hash, 16_777_619);
    }
    return `p:${sample.length}:${hash >>> 0}`;
  }
  const id = (messageId ?? "").trim();
  return id ? `m:${id}` : null;
}

/**
 * Archive an outgoing assistant response before regenerating or editing so
 * the user can switch across `< 1 / N >` versions in place without losing history.
 */
export function archiveMessageBranch(input: {
  threadId: string;
  anchor: string;
  content: string;
  model?: string | null;
  prompt?: string;
}): void {
  const threadId = input.threadId.trim();
  const anchor = input.anchor.trim();
  const content = input.content.trim();
  if (!threadId || !anchor || !content) return;

  const store = loadStore();
  const threadSlots = (store[threadId] ??= {});
  const slot: BranchSlotState = threadSlots[anchor] ?? {
    archived: [],
    selectedIndex: null,
  };

  // Dedupe consecutive identical snapshots
  if (slot.archived.some((item) => item.content.trim() === content)) {
    slot.selectedIndex = null;
    threadSlots[anchor] = slot;
    persistStore();
    notify();
    return;
  }

  const nextArchived = [
    ...slot.archived,
    {
      id: `br_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      content: input.content,
      createdAt: Date.now(),
      model: input.model ?? null,
      prompt: input.prompt,
    },
  ].slice(-MAX_VARIANTS_PER_SLOT);

  threadSlots[anchor] = {
    archived: nextArchived,
    selectedIndex: null, // Always jump to the newly incoming live answer
  };
  persistStore();
  notify();
}

export function selectMessageBranch(
  threadId: string,
  anchor: string,
  index: number,
): void {
  const store = loadStore();
  const slot = store[threadId]?.[anchor];
  if (!slot) return;
  const total = slot.archived.length + 1;
  const clamped = Math.max(0, Math.min(total - 1, index));
  store[threadId]![anchor] = {
    ...slot,
    selectedIndex: clamped === total - 1 ? null : clamped,
  };
  persistStore();
  notify();
}

export function getSlotBranches(
  threadId?: string | null,
  anchor?: string | null,
): {
  archived: readonly MessageBranchVariant[];
  selectedIndex: number | null;
} {
  if (!threadId || !anchor) return { archived: [], selectedIndex: null };
  const store = loadStore();
  const slot = store[threadId]?.[anchor];
  if (!slot) return { archived: [], selectedIndex: null };
  return slot;
}

export function clearThreadBranches(threadId?: string): void {
  const store = loadStore();
  if (threadId) {
    delete store[threadId];
  } else {
    memoryStore = {};
  }
  persistStore();
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getVersion(): number {
  return versionCounter;
}

export function useMessageBranches(
  threadId?: string | null,
  anchor?: string | null,
  liveContent?: string,
) {
  useSyncExternalStore(subscribe, getVersion, getVersion);
  const slot = getSlotBranches(threadId, anchor);
  const archived = slot.archived.filter(
    (item) => item.content.trim() !== (liveContent ?? "").trim(),
  );
  const total = archived.length + 1;
  const activeIndex =
    slot.selectedIndex == null
      ? total - 1
      : Math.max(0, Math.min(total - 1, slot.selectedIndex));
  const viewingHistorical = activeIndex < archived.length;
  const activeVariant = viewingHistorical ? archived[activeIndex] ?? null : null;

  return {
    total,
    activeIndex,
    hasBranches: archived.length > 0,
    viewingHistorical,
    activeVariant,
    goPrev: () => {
      if (!threadId || !anchor || total <= 1) return;
      selectMessageBranch(threadId, anchor, (activeIndex - 1 + total) % total);
    },
    goNext: () => {
      if (!threadId || !anchor || total <= 1) return;
      selectMessageBranch(threadId, anchor, (activeIndex + 1) % total);
    },
  };
}
