import { useEffect, useSyncExternalStore } from "react";

import { untypedApi } from "@/core/api/request";
import type { Message } from "@/core/api/types";
import { extractTextFromMessage } from "@/core/messages/utils";
import { isRecord, isUnknownArray } from "@/core/utils/guards";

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
const syncTimers = new Map<string, ReturnType<typeof setTimeout>>();
const hydratedThreads = new Set<string>();
const SYNC_DEBOUNCE_MS = 400;

function isSyncableThreadId(threadId?: string | null): threadId is string {
  const clean = (threadId ?? "").trim();
  return Boolean(clean) && clean !== "new" && !clean.startsWith("mock-");
}

function normalizeSlotState(obj: unknown): BranchSlotState | null {
  if (!isRecord(obj) || !isUnknownArray(obj.archived)) return null;
  const archived: MessageBranchVariant[] = [];
  for (const entry of obj.archived) {
    if (!isRecord(entry)) continue;
    if (typeof entry.content !== "string" || !entry.content.trim()) continue;
    archived.push({
      id: typeof entry.id === "string" && entry.id ? entry.id : `br_${archived.length}`,
      content: entry.content,
      createdAt: typeof entry.createdAt === "number" ? entry.createdAt : Date.now(),
      model: typeof entry.model === "string" ? entry.model : null,
      prompt: typeof entry.prompt === "string" ? entry.prompt : undefined,
    });
  }
  const selectedIndex =
    typeof obj.selectedIndex === "number" && Number.isFinite(obj.selectedIndex)
      ? obj.selectedIndex
      : null;
  return {
    archived: archived.slice(-MAX_VARIANTS_PER_SLOT),
    selectedIndex,
  };
}

/** Flush current thread branches to `/api/threads/{thread_id}/state` metadata. */
export async function pushThreadBranchesNow(threadId: string): Promise<void> {
  if (!isSyncableThreadId(threadId)) return;
  const store = loadStore();
  const payload = store[threadId] ?? {};
  try {
    await untypedApi.post(
      `/api/threads/${encodeURIComponent(threadId)}/state`,
      {
        reason: "Persist message_branches in thread state metadata",
        body: { metadata: { message_branches: payload } },
      },
    );
  } catch {
    // LocalStorage remains instant source of truth when offline or mocked.
  }
}

function scheduleThreadBranchSync(threadId: string): void {
  if (!isSyncableThreadId(threadId)) return;
  const existing = syncTimers.get(threadId);
  if (existing !== undefined) clearTimeout(existing);
  const timer = setTimeout(() => {
    syncTimers.delete(threadId);
    void pushThreadBranchesNow(threadId);
  }, SYNC_DEBOUNCE_MS);
  syncTimers.set(threadId, timer);
}

/**
 * Hydrate `message_branches` from `/api/threads/{thread_id}/state` metadata
 * and merge non-destructively with any newer local snapshots.
 */
export async function hydrateThreadBranchesFromBackend(
  threadId: string,
  options?: { force?: boolean },
): Promise<void> {
  if (!isSyncableThreadId(threadId)) return;
  if (!options?.force && hydratedThreads.has(threadId)) return;
  hydratedThreads.add(threadId);
  try {
    const state = await untypedApi.get<{
      metadata?: { message_branches?: Record<string, unknown> };
    }>(`/api/threads/${encodeURIComponent(threadId)}/state`, {
      reason: "Hydrate message_branches from thread state metadata",
    });
    const remoteMap = state?.metadata?.message_branches;
    if (!remoteMap || typeof remoteMap !== "object" || Array.isArray(remoteMap)) {
      return;
    }
    const store = loadStore();
    const localThread = (store[threadId] ??= {});
    let changed = false;
    for (const [anchor, rawSlot] of Object.entries(remoteMap)) {
      const remoteSlot = normalizeSlotState(rawSlot);
      if (!remoteSlot) continue;
      const existing = localThread[anchor];
      if (!existing) {
        localThread[anchor] = remoteSlot;
        changed = true;
        continue;
      }
      const seen = new Set(existing.archived.map((v) => v.content.trim()));
      const merged = [...existing.archived];
      for (const variant of remoteSlot.archived) {
        const key = variant.content.trim();
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(variant);
          changed = true;
        }
      }
      const sliced = merged.slice(-MAX_VARIANTS_PER_SLOT);
      const nextSelected =
        existing.selectedIndex !== null ? existing.selectedIndex : remoteSlot.selectedIndex;
      if (changed || nextSelected !== existing.selectedIndex) {
        localThread[anchor] = {
          archived: sliced,
          selectedIndex: nextSelected,
        };
        changed = true;
      }
    }
    if (changed) {
      persistStore();
      notify();
    }
  } catch {
    // Non-fatal: thread may not exist yet or user may be offline.
  }
}

export function resetBranchSyncState(): void {
  for (const timer of syncTimers.values()) clearTimeout(timer);
  syncTimers.clear();
  hydratedThreads.clear();
}

// Old prompt keys cannot distinguish repeated questions. Only upgrade
// unambiguous slots, keeping other legacy data intact.
export function migratePromptBranches(threadId: string, messages: readonly Message[]): void {
  const slots = loadStore()[threadId];
  if (!slots || !Object.keys(slots).some((key) => key.startsWith("p:"))) return;
  const candidates = new Map<string, string | null>();
  let prompt = "";
  for (const message of messages) {
    if (message.type === "human") {
      prompt = extractTextFromMessage(message).trim();
    } else if (message.type === "ai" && message.id && prompt) {
      const old = computeBranchAnchor(null, prompt);
      if (!old || !slots[old]) continue;
      candidates.set(old, candidates.has(old) ? null : computeBranchAnchor(message.id));
    }
  }
  let changed = false;
  for (const [key, target] of candidates) {
    const slot = slots[key];
    if (!target || !slot || slots[target]) continue;
    slots[target] = slot;
    delete slots[key];
    changed = true;
  }
  if (changed) {
    persistStore();
    scheduleThreadBranchSync(threadId);
    notify();
  }
}

export function useHydrateMessageBranches(
  threadId?: string | null,
  messages?: readonly Message[],
  options?: { enabled?: boolean },
): void {
  const revision = useSyncExternalStore(subscribe, getVersion, getVersion);
  const enabled = options?.enabled !== false;
  useEffect(() => {
    if (threadId && messages?.length) migratePromptBranches(threadId, messages);
  }, [threadId, messages, revision]);
  useEffect(() => {
    if (!enabled || !isSyncableThreadId(threadId)) return;
    void hydrateThreadBranchesFromBackend(threadId);
  }, [enabled, threadId]);
}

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
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed)) {
      const restored: ThreadBranchMap = {};
      for (const [id, slots] of Object.entries(parsed).slice(-MAX_THREADS)) {
        if (!isRecord(slots)) continue;
        const valid: Record<string, BranchSlotState> = {};
        for (const [anchor, rawSlot] of Object.entries(slots)) {
          const slot = normalizeSlotState(rawSlot);
          if (slot) valid[anchor] = slot;
        }
        restored[id] = valid;
      }
      memoryStore = restored;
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

/** Prefer the exact response. Repeated prompts are distinct conversation turns. */
export function computeBranchAnchor(
  messageId?: string | null,
  promptText?: string | null,
): string | null {
  const id = (messageId ?? "").trim();
  if (id) return `m:${id}`;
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
  return null;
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
    scheduleThreadBranchSync(threadId);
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
  scheduleThreadBranchSync(threadId);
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
  scheduleThreadBranchSync(threadId);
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
    scheduleThreadBranchSync(threadId);
  } else {
    memoryStore = {};
    resetBranchSyncState();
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
