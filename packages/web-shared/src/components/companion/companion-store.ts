/**
 * Shared live projection store synchronizing the floating desktop pet and
 * Echo Assistant surfaces without duplicate polling loops.
 */
import { useEffect, useState } from "react";

import { apiGet, isApiErrorStatus } from "@/core/api/request";
import {
  COMPANION_ACTIVITY_EVENT,
  companionActivitySnapshot,
} from "@/core/realtime/companion-activity";
import { DEFAULT_MODEL_ROUTE_EVENT } from "@/core/realtime/default-model-route";
import { PET_AGENT_MOOD_EVENT } from "@/core/pet/use-pet-agent-events";

import { type CompanionMood, moodForStatus } from "./companion-clips";

export const ECHO_PET_CHAT_ROUTE = "/workspace/realtime/echo-assistant?agent=echo";

export const VALID_ENGINE_IDS = new Set([
  "auto",
  "echo",
  "codex",
  "opencode",
  "codebuddy",
  "dsh",
  "antigravity",
  "acp",
]);

const ENGINE_LABELS: Record<string, string> = {
  dsh: "DSH",
  acp: "ACP",
  codex: "Codex",
  claude_code: "Claude",
  opencode: "OpenCode",
  codebuddy: "CodeBuddy",
  antigravity: "AGY",
  echo: "Echo",
  echo_native: "Echo",
  auto: "Auto",
};

const ACTIVE_STATUSES = new Set([
  "pending",
  "running",
  "verifying",
  "repairing",
  "waiting_approval",
  "paused",
]);

const DEFAULT_ENGINE_IDS = [
  "auto",
  "echo",
  "dsh",
  "codebuddy",
  "codex",
  "opencode",
  "antigravity",
  "acp",
] as const;

export interface CompanionRoleItem {
  id: string;
  name: string;
  defaultEngine?: string;
}

export interface CompanionEngineItem {
  id: string;
  label: string;
  available: boolean;
}

export interface CompanionProjection {
  status: string;
  phase?: "thinking" | "working";
  mood: CompanionMood;
  attention: boolean;
  isContinuityWaiting: boolean;
  title: string;
  threadId: string;
  activeCount: number;
  continuityApprovalCount: number;
  continuityRoute: string;
  agentName: string;
  executionEngine: string;
  meta: string;
  roles: CompanionRoleItem[];
  engines: CompanionEngineItem[];
  defaultEngine: string;
}

export interface ParsedTaskRow {
  taskId: string;
  threadId: string;
  status: string;
  title: string;
  agentName: string;
  executionEngine: string;
  phase?: "thinking" | "working";
  updated: number;
}

interface EcoCache {
  fetchedAt: number;
  roles: CompanionRoleItem[];
  engines: CompanionEngineItem[];
  defaultEngine: string;
}

interface TransientMood {
  mood: CompanionMood;
  at: number;
}

function buildDefaultEngines(): CompanionEngineItem[] {
  return DEFAULT_ENGINE_IDS.map((id) => ({
    id,
    label: ENGINE_LABELS[id] ?? id,
    available: true,
  }));
}

const DEFAULT_ENGINES = buildDefaultEngines();

const INITIAL_PROJECTION: CompanionProjection = {
  status: "idle",
  mood: "idle",
  attention: false,
  isContinuityWaiting: false,
  title: "",
  threadId: "",
  activeCount: 0,
  continuityApprovalCount: 0,
  continuityRoute: "",
  agentName: "",
  executionEngine: "",
  meta: "",
  roles: [],
  engines: DEFAULT_ENGINES,
  defaultEngine: "",
};

const ecoCache: EcoCache = {
  fetchedAt: 0,
  roles: [],
  engines: DEFAULT_ENGINES,
  defaultEngine: "",
};

let lastItems: Record<string, unknown>[] = [];
let lastSignedOut = false;
let transientMood: TransientMood | null = null;
let currentProjection: CompanionProjection = INITIAL_PROJECTION;

const listeners = new Set<(next: CompanionProjection) => void>();
let activeSubscribers = 0;
let pollTimer: number | null = null;
let transientClearTimer: number | null = null;
let inFlightPoll: Promise<void> | null = null;
let listenersAttached = false;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const raw = obj[key];
    if (typeof raw === "string" && raw.trim()) return raw.trim();
  }
  return "";
}

function readRecordArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord);
}

function unwrapCollection(value: unknown, nestedKey: string): Record<string, unknown>[] {
  if (Array.isArray(value)) return readRecordArray(value);
  if (isRecord(value)) return readRecordArray(value[nestedKey]);
  return [];
}

export function formatEngineTag(engine: string): string {
  const key = engine.trim().toLowerCase();
  if (!key) return "";
  return ENGINE_LABELS[key] ?? engine.trim().slice(0, 20);
}

function readScope(): string {
  if (typeof sessionStorage === "undefined") return "local";
  try {
    const parsed: unknown = JSON.parse(
      sessionStorage.getItem("echo_user") || "{}",
    );
    if (isRecord(parsed)) {
      return readString(parsed, "actor_id", "user_id") || "local";
    }
  } catch {
    /* Optional storage. */
  }
  return "local";
}

function readSavedEngine(scope: string): string {
  if (typeof localStorage === "undefined") return "";
  try {
    return localStorage.getItem(`echo:execution-engine-last:${scope}`) || "";
  } catch {
    return "";
  }
}

function resolveDefaultEngine(scope: string): string {
  const saved = readSavedEngine(scope);
  if (saved) return saved;
  return ecoCache.engines.find((e) => e.available && e.id !== "auto")?.id || "";
}

function parseRoles(raw: unknown): CompanionRoleItem[] {
  return unwrapCollection(raw, "agents")
    .slice(0, 8)
    .map((obj) => {
      const id = readString(obj, "name", "id").slice(0, 64);
      const name = readString(obj, "display_name", "name", "id").slice(0, 64);
      const defaultEngine = readString(obj, "default_engine").slice(0, 32);
      return { id, name: name || id, defaultEngine };
    })
    .filter((role) => Boolean(role.id));
}

function mapTaskRows(
  items: Record<string, unknown>[],
  effectiveDefaultEngine: string,
): ParsedTaskRow[] {
  const mapped: ParsedTaskRow[] = items.map((entry) => {
    const taskObj = isRecord(entry.task_run) ? entry.task_run : entry;
    const metaObj = isRecord(taskObj.metadata) ? taskObj.metadata : {};
    const timestamp = readString(
      taskObj,
      "updated_at",
      "completed_at",
      "created_at",
    );
    return {
      taskId: readString(taskObj, "task_id"),
      threadId: readString(taskObj, "thread_id"),
      status: readString(taskObj, "status"),
      title: readString(taskObj, "title").slice(0, 100),
      agentName: (
        readString(taskObj, "agent_name") ||
        readString(metaObj, "agent_name", "agent_id")
      ).slice(0, 48),
      executionEngine: (
        readString(taskObj, "execution_engine") ||
        readString(metaObj, "execution_engine", "engine")
      ).slice(0, 32),
      updated: Date.parse(timestamp) || 0,
    };
  });

  const coveredIds = new Set(mapped.map((m) => m.taskId));
  for (const stream of companionActivitySnapshot()) {
    if (coveredIds.has(stream.task_id)) {
      const target = mapped.find((m) => m.taskId === stream.task_id);
      if (target && stream.status === "running") target.phase = stream.phase;
      continue;
    }
    mapped.push({
      taskId: stream.task_id,
      threadId: stream.thread_id,
      status: stream.status,
      title: stream.title,
      agentName: "",
      executionEngine: effectiveDefaultEngine,
      phase: stream.phase,
      updated: Date.parse(stream.updated_at) || Date.now(),
    });
  }

  mapped.sort((a, b) => b.updated - a.updated);
  return mapped;
}

function projectionsEqual(
  a: CompanionProjection,
  b: CompanionProjection,
): boolean {
  return (
    a.status === b.status &&
    a.phase === b.phase &&
    a.mood === b.mood &&
    a.attention === b.attention &&
    a.isContinuityWaiting === b.isContinuityWaiting &&
    a.title === b.title &&
    a.threadId === b.threadId &&
    a.activeCount === b.activeCount &&
    a.continuityApprovalCount === b.continuityApprovalCount &&
    a.continuityRoute === b.continuityRoute &&
    a.agentName === b.agentName &&
    a.executionEngine === b.executionEngine &&
    a.meta === b.meta &&
    a.roles === b.roles &&
    a.engines === b.engines &&
    a.defaultEngine === b.defaultEngine
  );
}

function notifyListeners(next: CompanionProjection): void {
  if (projectionsEqual(currentProjection, next)) return;
  currentProjection = next;
  for (const listener of listeners) listener(next);
}

function recomputeProjection(): void {
  const effectiveDefaultEngine = resolveDefaultEngine(readScope());
  ecoCache.defaultEngine = effectiveDefaultEngine;

  const mapped = mapTaskRows(lastItems, effectiveDefaultEngine);
  const liveTasks = mapped.filter((task) => ACTIVE_STATUSES.has(task.status));
  const selected =
    liveTasks.find((task) => task.status === "waiting_approval") ??
    liveTasks.find((task) => task.status !== "paused") ??
    liveTasks[0];

  const baseStatus = lastSignedOut ? "signed_out" : selected?.status || "idle";
  const activeAgent = selected?.agentName || "";
  const activeEngine = selected?.executionEngine || effectiveDefaultEngine;
  const metaText = [activeAgent, formatEngineTag(activeEngine)]
    .filter(Boolean)
    .join(" · ");

  let effectiveStatus = baseStatus;
  let effectivePhase = selected?.phase;
  let effectiveMood = moodForStatus(baseStatus, selected?.phase);

  const maxTransientMs =
    transientMood &&
    (transientMood.mood === "success" || transientMood.mood === "error")
      ? 9_000
      : 120_000;

  if (
    !lastSignedOut &&
    transientMood &&
    Date.now() - transientMood.at < maxTransientMs &&
    !ACTIVE_STATUSES.has(baseStatus) &&
    transientMood.mood !== "idle"
  ) {
    effectiveMood = transientMood.mood;
    effectiveStatus =
      transientMood.mood === "waiting"
        ? "waiting_approval"
        : transientMood.mood === "error"
          ? "failed"
          : transientMood.mood === "success"
            ? "completed"
            : transientMood.mood;
    if (transientMood.mood === "thinking" || transientMood.mood === "working") {
      effectivePhase = transientMood.mood;
    }
  }

  notifyListeners({
    status: effectiveStatus,
    phase: effectivePhase,
    mood: effectiveMood,
    attention: ["waiting", "success", "error"].includes(effectiveMood),
    isContinuityWaiting: false,
    title: selected?.title || "",
    threadId: selected?.threadId || "",
    activeCount: liveTasks.length,
    continuityApprovalCount: 0,
    continuityRoute: "",
    agentName: activeAgent,
    executionEngine: activeEngine,
    meta: metaText,
    roles: ecoCache.roles,
    engines: ecoCache.engines,
    defaultEngine: effectiveDefaultEngine,
  });
}

async function fetchEcoSnapshot(force: boolean): Promise<void> {
  const now = Date.now();
  if (!force && now - ecoCache.fetchedAt < 30_000) return;
  ecoCache.fetchedAt = now;
  try {
    const agentsRes = await apiGet("/api/agents", {
      query: { include_visuals: false },
      cache: "no-store",
      credentials: "include",
    });
    const parsedRoles = parseRoles(agentsRes);
    if (parsedRoles.length > 0) {
      ecoCache.roles = parsedRoles;
    }
  } catch {
    /* Role catalog is optional when offline or signed out. */
  }
}

async function pollCompanion(forceEco = false): Promise<void> {
  if (
    activeSubscribers <= 0 ||
    (typeof document !== "undefined" && document.hidden)
  ) {
    return;
  }
  if (inFlightPoll) return inFlightPoll;
  inFlightPoll = (async () => {
    try {
      await fetchEcoSnapshot(forceEco);
      let signedOut = false;
      let items: Record<string, unknown>[] = [];
      try {
        const body = await apiGet("/api/task-runs", {
          query: { limit: 30 },
          cache: "no-store",
          credentials: "include",
        });
        if (isRecord(body)) {
          const rawList = Array.isArray(body.items) ? body.items : body.tasks;
          items = readRecordArray(rawList);
        }
      } catch (err) {
        if (isApiErrorStatus(err, 401, 403)) signedOut = true;
      }
      lastSignedOut = signedOut;
      lastItems = items;
      recomputeProjection();
    } finally {
      inFlightPoll = null;
    }
  })();
  return inFlightPoll;
}

const onActivityEvent = () => recomputeProjection();
const onFocusOrRoute = () => void pollCompanion(true);
const onVisibilityChange = () => {
  if (
    typeof document !== "undefined" &&
    !document.hidden &&
    !lastSignedOut &&
    activeSubscribers > 0
  ) {
    void pollCompanion(false);
  }
};
const onPetMoodEvent = (event: Event) => {
  if (!(event instanceof CustomEvent) || !isRecord(event.detail)) return;
  const mood = readString(event.detail, "mood");
  if (
    mood !== "idle" &&
    mood !== "thinking" &&
    mood !== "working" &&
    mood !== "waiting" &&
    mood !== "success" &&
    mood !== "error"
  ) {
    return;
  }
  if (transientClearTimer !== null) {
    window.clearTimeout(transientClearTimer);
    transientClearTimer = null;
  }
  transientMood = mood === "idle" ? null : { mood, at: Date.now() };
  if (mood === "success" || mood === "error") {
    transientClearTimer = window.setTimeout(() => {
      transientMood = null;
      transientClearTimer = null;
      recomputeProjection();
    }, 9_000);
  }
  recomputeProjection();
};

function ensureGlobalWatchers(): void {
  if (typeof window === "undefined") return;
  if (!listenersAttached) {
    listenersAttached = true;
    window.addEventListener(COMPANION_ACTIVITY_EVENT, onActivityEvent);
    window.addEventListener(PET_AGENT_MOOD_EVENT, onPetMoodEvent);
    window.addEventListener("focus", onFocusOrRoute);
    window.addEventListener(DEFAULT_MODEL_ROUTE_EVENT, onFocusOrRoute);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }
  }
  if (pollTimer === null) {
    pollTimer = window.setInterval(() => {
      if (!lastSignedOut) void pollCompanion(false);
    }, 4_000);
  }
}

function teardownGlobalWatchers(): void {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
  if (transientClearTimer !== null) {
    window.clearTimeout(transientClearTimer);
    transientClearTimer = null;
  }
  if (listenersAttached && typeof window !== "undefined") {
    listenersAttached = false;
    window.removeEventListener(COMPANION_ACTIVITY_EVENT, onActivityEvent);
    window.removeEventListener(PET_AGENT_MOOD_EVENT, onPetMoodEvent);
    window.removeEventListener("focus", onFocusOrRoute);
    window.removeEventListener(DEFAULT_MODEL_ROUTE_EVENT, onFocusOrRoute);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
  }
}

export function setCompanionExecutionEngine(
  engine: string,
  pathname = "",
  threadId = "",
): void {
  if (!VALID_ENGINE_IDS.has(engine)) return;
  const scope = readScope();
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(`echo:execution-engine-last:${scope}`, engine);
      const match = /^\/workspace\/realtime\/([^?]+)/.exec(pathname);
      const tid = match?.[1] || threadId || "new";
      localStorage.setItem(`echo:execution-engine:${scope}:${tid}`, engine);
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent(DEFAULT_MODEL_ROUTE_EVENT, {
          detail: { principal: scope, engine },
        }),
      );
    }
  } catch {
    /* Optional browser storage. */
  }
  recomputeProjection();
}

export function useCompanionProjection(enabled = true): CompanionProjection {
  const [snapshot, setSnapshot] =
    useState<CompanionProjection>(currentProjection);

  useEffect(() => {
    if (!enabled) return;
    listeners.add(setSnapshot);
    activeSubscribers += 1;
    ensureGlobalWatchers();
    recomputeProjection();
    void pollCompanion(activeSubscribers === 1);
    return () => {
      listeners.delete(setSnapshot);
      activeSubscribers = Math.max(0, activeSubscribers - 1);
      if (activeSubscribers === 0) teardownGlobalWatchers();
    };
  }, [enabled]);

  return snapshot;
}

export function resetCompanionStoreForTests(): void {
  teardownGlobalWatchers();
  listeners.clear();
  activeSubscribers = 0;
  lastItems = [];
  lastSignedOut = false;
  transientMood = null;
  inFlightPoll = null;
  ecoCache.fetchedAt = 0;
  ecoCache.roles = [];
  ecoCache.engines = DEFAULT_ENGINES;
  ecoCache.defaultEngine = "";
  currentProjection = INITIAL_PROJECTION;
}
