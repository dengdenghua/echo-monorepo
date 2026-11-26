import { useEffect, useMemo, useSyncExternalStore } from "react";

import { apiClient } from "@/core/api/api-client";
import { currentActorId } from "@/core/auth/api";
import {
  actorScopedStorageKey,
  readActorScopedStorageValue,
} from "@/core/auth/scoped-storage";
import type {
  MemoryFact,
  MemoryFactInput,
  MemoryFactPatchInput,
} from "@/core/memory/types";

export const AMBIENT_OS_CHANGED_EVENT = "echo:ambient-os-changed";
export const FAMILY_SHARED_CATEGORY = "family_shared";
const FAMILY_PREFIX = "[家庭共享]";

const TV_VISIBLE_THREADS_KEY = "echo:tv-visible-threads:v1";
const CROSS_SCREEN_HANDOFF_KEY = "echo:cross-screen-handoff:v1";
const SURROGATE_HANDLES_KEY = "echo:sentinel-surrogate-handles:v1";
const HANDOFF_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_HANDOFFS = 8;
const MAX_TV_THREADS = 120;
const AMBIENT_API_BASE = "/api/appliance/ambient";

interface RemoteAmbientState {
  tvVisibleThreads?: unknown;
  handoffs?: unknown;
  surrogateHandles?: unknown;
}

const hydratedActors = new Set<string>();
const hydratingActors = new Map<string, Promise<void>>();

function isVitestWithoutMockFetch(): boolean {
  const isVitest =
    typeof process !== "undefined" &&
    typeof process.env === "object" &&
    Boolean(process.env.VITEST);
  if (!isVitest) return false;
  const currentFetch = globalThis.fetch as (((...args: never[]) => unknown) & { mock?: unknown }) | undefined;
  return !(currentFetch && typeof currentFetch === "function" && currentFetch.mock);
}

function canSyncRemoteAmbient(force = false): boolean {
  if (typeof window === "undefined" || typeof fetch !== "function") return false;
  if (!force && isVitestWithoutMockFetch()) return false;
  return true;
}

function fireAndForgetAmbientSync(task: () => Promise<unknown>): void {
  if (!canSyncRemoteAmbient(false)) return;
  void task().catch(() => {
    // Offline / unauthenticated mode: localStorage stays authoritative until reconnect.
  });
}

export function resetAmbientHydrationStateForTest(): void {
  hydratedActors.clear();
  hydratingActors.clear();
}

function notifyAmbientChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(AMBIENT_OS_CHANGED_EVENT));
}

function subscribeAmbient(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(AMBIENT_OS_CHANGED_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(AMBIENT_OS_CHANGED_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

// ───────────────────── 1. 双层白盒记忆隔离（个人私有 vs 家庭共享） ─────────────────────

export type MemoryTier = "personal" | "family";

/**
 * 严格默认关闭（Fail-Closed）：
 * 只有显式标记为 `family_shared` / `scope === "family"` 或带 `[家庭共享]` 前缀的条目
 * 才允许出现在客厅 TV 公共屏；其余所有个人记忆一律仅限桌面私有态读取。
 */
export function isFamilySharedFact(
  fact: Pick<MemoryFact, "category" | "scope" | "content">,
): boolean {
  const category = (fact.category ?? "").trim().toLowerCase();
  const scope = (fact.scope ?? "").trim().toLowerCase();
  if (category === FAMILY_SHARED_CATEGORY || scope === "family") return true;
  return fact.content.trimStart().startsWith(FAMILY_PREFIX);
}

export function cleanFactDisplayContent(content: string): string {
  const trimmed = content.trim();
  if (trimmed.startsWith(FAMILY_PREFIX)) {
    return trimmed.slice(FAMILY_PREFIX.length).trim();
  }
  return trimmed;
}

export function buildScopedFactInput(
  rawContent: string,
  tier: MemoryTier,
): MemoryFactInput {
  const clean = cleanFactDisplayContent(rawContent);
  return {
    content: clean,
    category: tier === "family" ? FAMILY_SHARED_CATEGORY : "preference",
    scope: "global",
    visibility: tier === "family" ? "team" : "private",
    confidence: 1,
  };
}

export function buildToggleFactTierPatch(
  fact: MemoryFact,
): MemoryFactPatchInput {
  const nextTier: MemoryTier = isFamilySharedFact(fact) ? "personal" : "family";
  return {
    content: cleanFactDisplayContent(fact.content),
    category: nextTier === "family" ? FAMILY_SHARED_CATEGORY : "preference",
    visibility: nextTier === "family" ? "team" : "private",
  };
}

// ───────────────────── 2. 客厅公共屏隐私护盾（TV 可见会话白名单） ─────────────────────

function readTVVisibleThreadList(actor = currentActorId()): string[] {
  const raw = readActorScopedStorageValue(TV_VISIBLE_THREADS_KEY, actor);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0,
      )
      .slice(-MAX_TV_THREADS);
  } catch {
    return [];
  }
}

function writeTVVisibleThreadList(
  ids: string[],
  actor = currentActorId(),
): void {
  if (typeof window === "undefined") return;
  try {
    const unique = Array.from(
      new Set(ids.map((id) => id.trim()).filter(Boolean)),
    ).slice(-MAX_TV_THREADS);
    window.localStorage.setItem(
      actorScopedStorageKey(TV_VISIBLE_THREADS_KEY, actor),
      JSON.stringify(unique),
    );
    notifyAmbientChanged();
  } catch {
    // Ignore storage quota errors.
  }
}

export function registerTVVisibleThread(
  threadId: string,
  actor = currentActorId(),
): void {
  const trimmed = threadId.trim();
  if (!trimmed) return;
  const current = readTVVisibleThreadList(actor);
  if (current.includes(trimmed)) return;
  writeTVVisibleThreadList([...current, trimmed], actor);
  fireAndForgetAmbientSync(() =>
    apiClient.put(`${AMBIENT_API_BASE}/tv-threads/${encodeURIComponent(trimmed)}`, {}),
  );
}

export function unregisterTVVisibleThread(
  threadId: string,
  actor = currentActorId(),
): void {
  const trimmed = threadId.trim();
  if (!trimmed) return;
  const current = readTVVisibleThreadList(actor);
  if (!current.includes(trimmed)) return;
  writeTVVisibleThreadList(
    current.filter((id) => id !== trimmed),
    actor,
  );
  fireAndForgetAmbientSync(() =>
    apiClient.delete(`${AMBIENT_API_BASE}/tv-threads/${encodeURIComponent(trimmed)}`),
  );
}

export function isThreadVisibleOnTV(
  threadId: string | null | undefined,
  actor = currentActorId(),
): boolean {
  if (!threadId || !threadId.trim()) return false;
  return readTVVisibleThreadList(actor).includes(threadId.trim());
}

export function useTVVisibleThreads(
  actor = currentActorId(),
): ReadonlySet<string> {
  useEffect(() => {
    void ensureAmbientOSHydrated(actor);
  }, [actor]);
  const snapshot = useSyncExternalStore(
    subscribeAmbient,
    () => JSON.stringify(readTVVisibleThreadList(actor)),
    () => "[]",
  );
  return useMemo(() => new Set(JSON.parse(snapshot) as string[]), [snapshot]);
}

// ───────────────────── 3. 桌面 ↔ 客厅大屏跨端任务接力总线 ─────────────────────

export type CrossScreenDirection = "desktop-to-tv" | "tv-to-desktop";

export interface CrossScreenHandoff {
  id: string;
  direction: CrossScreenDirection;
  threadId: string | null;
  title: string;
  summary?: string | null;
  prompt?: string | null;
  createdAt: number;
}

function readAllHandoffs(actor = currentActorId()): CrossScreenHandoff[] {
  const raw = readActorScopedStorageValue(CROSS_SCREEN_HANDOFF_KEY, actor);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed
      .filter((item): item is CrossScreenHandoff => {
        if (!item || typeof item !== "object") return false;
        const candidate = item as Partial<CrossScreenHandoff>;
        return (
          typeof candidate.id === "string" &&
          (candidate.direction === "desktop-to-tv" ||
            candidate.direction === "tv-to-desktop") &&
          typeof candidate.title === "string" &&
          typeof candidate.createdAt === "number" &&
          now - candidate.createdAt <= HANDOFF_TTL_MS
        );
      })
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_HANDOFFS);
  } catch {
    return [];
  }
}

function writeAllHandoffs(
  items: CrossScreenHandoff[],
  actor = currentActorId(),
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      actorScopedStorageKey(CROSS_SCREEN_HANDOFF_KEY, actor),
      JSON.stringify(items.slice(0, MAX_HANDOFFS)),
    );
    notifyAmbientChanged();
  } catch {
    // Ignore storage quota errors.
  }
}

export function pushCrossScreenHandoff(
  input: Omit<CrossScreenHandoff, "id" | "createdAt">,
  actor = currentActorId(),
): CrossScreenHandoff {
  const entry: CrossScreenHandoff = {
    ...input,
    title: input.title.trim() || "跨端接力任务",
    id: `handoff_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
  };
  if (entry.direction === "desktop-to-tv" && entry.threadId) {
    registerTVVisibleThread(entry.threadId, actor);
  }
  const existing = readAllHandoffs(actor).filter(
    (item) =>
      !(
        item.direction === entry.direction &&
        entry.threadId &&
        item.threadId === entry.threadId
      ),
  );
  writeAllHandoffs([entry, ...existing], actor);
  fireAndForgetAmbientSync(() =>
    apiClient.post(`${AMBIENT_API_BASE}/handoffs`, {
      direction: entry.direction,
      threadId: entry.threadId,
      title: entry.title,
      summary: entry.summary,
      prompt: entry.prompt,
    }),
  );
  return entry;
}

export function dismissCrossScreenHandoff(
  id: string,
  actor = currentActorId(),
): void {
  const existing = readAllHandoffs(actor);
  const next = existing.filter((item) => item.id !== id);
  if (next.length === existing.length) return;
  writeAllHandoffs(next, actor);
  fireAndForgetAmbientSync(() =>
    apiClient.delete(`${AMBIENT_API_BASE}/handoffs/${encodeURIComponent(id)}`),
  );
}

export function useCrossScreenHandoffs(
  direction: CrossScreenDirection,
  actor = currentActorId(),
): CrossScreenHandoff[] {
  useEffect(() => {
    void ensureAmbientOSHydrated(actor);
  }, [actor]);
  const snapshot = useSyncExternalStore(
    subscribeAmbient,
    () =>
      JSON.stringify(
        readAllHandoffs(actor).filter((item) => item.direction === direction),
      ),
    () => "[]",
  );
  return useMemo(
    () => JSON.parse(snapshot) as CrossScreenHandoff[],
    [snapshot],
  );
}

// ───────────────────── 4. Meta Muse Sentinel 网页污点隔离与高危态势分析 ─────────────────────

export interface SentinelActivityLike {
  action: string;
  capabilityId: string | null;
  target: string;
  risk: string | null;
}

export interface SentinelTaskLike {
  runtimeCapabilityGroups?: string[];
  capabilityDecisions?: SentinelActivityLike[];
  activity?: SentinelActivityLike[];
  approval?: {
    required: boolean;
    tool: string | null;
    action: string | null;
    reason: string | null;
  } | null;
  changeProvider?: string | null;
}

export type SentinelLevel = "clean" | "guarded" | "tainted";

export interface TaskSentinelAssessment {
  level: SentinelLevel;
  webSurfaceTouched: boolean;
  sensitiveSinkPending: boolean;
  badgeLabel: string;
  reason: string;
}

const WEB_TAINT_PATTERN =
  /(?:^|[\s._:/-])(browser|web|http|https|fetch|search|scrape|crawl|url|playwright)(?:$|[\s._:/-])/i;
const SENSITIVE_SINK_PATTERN =
  /(?:^|[\s._:/-])(write|delete|remove|rm|unlink|move|rename|exec|shell|bash|powershell|cmd|share|upload|send|pay|order|checkout|credential|chmod)(?:$|[\s._:/-])/i;

export function analyzeTaskSentinel(
  task: SentinelTaskLike | null | undefined,
): TaskSentinelAssessment {
  if (!task) {
    return {
      level: "clean",
      webSurfaceTouched: false,
      sensitiveSinkPending: false,
      badgeLabel: "Sentinel 净室",
      reason: "任务仅访问受控本地上下文",
    };
  }

  const groups = task.runtimeCapabilityGroups ?? [];
  const events = [
    ...(task.capabilityDecisions ?? []),
    ...(task.activity ?? []),
  ];

  const webSurfaceTouched =
    groups.some((group) => WEB_TAINT_PATTERN.test(group)) ||
    events.some(
      (event) =>
        WEB_TAINT_PATTERN.test(event.action) ||
        WEB_TAINT_PATTERN.test(event.capabilityId ?? "") ||
        /^https?:\/\//i.test(event.target),
    );

  const approvalHaystack = [
    task.approval?.tool ?? "",
    task.approval?.action ?? "",
    task.approval?.reason ?? "",
  ].join(" ");

  const sensitiveSinkPending =
    Boolean(task.approval?.required) ||
    Boolean(task.changeProvider) ||
    SENSITIVE_SINK_PATTERN.test(approvalHaystack) ||
    events.some(
      (event) =>
        event.risk === "high" ||
        event.risk === "critical" ||
        SENSITIVE_SINK_PATTERN.test(event.action) ||
        SENSITIVE_SINK_PATTERN.test(event.capabilityId ?? ""),
    );

  if (webSurfaceTouched && sensitiveSinkPending) {
    return {
      level: "tainted",
      webSurfaceTouched: true,
      sensitiveSinkPending: true,
      badgeLabel: "Sentinel 污点守卫",
      reason:
        "该任务曾读取外部网页内容并请求本地变更/高敏操作，请核对目标路径以防网页提示词注入",
    };
  }

  if (sensitiveSinkPending || webSurfaceTouched) {
    return {
      level: "guarded",
      webSurfaceTouched,
      sensitiveSinkPending,
      badgeLabel: webSurfaceTouched ? "外网隔离沙箱" : "本地写保护",
      reason: webSurfaceTouched
        ? "外部网页数据运行在受控隔离上下文中"
        : "涉及本地文件或系统变更的操作受审批门保护",
    };
  }

  return {
    level: "clean",
    webSurfaceTouched: false,
    sensitiveSinkPending: false,
    badgeLabel: "Sentinel 净室",
    reason: "任务仅在受控只读/协议层运行",
  };
}

// ───────────────────── 5. 代理凭证符号句柄簿（Surrogate Credential Handles） ─────────────────────

export interface SurrogateCredentialHandle {
  id: string;
  /** Symbolic reference only (e.g. `cred://nas_smb`), NEVER a raw secret. */
  handle: string;
  label: string;
  domainScope: string;
  createdAt: number;
}

const SURROGATE_SLUG_RE = /^[a-z0-9][a-z0-9._-]{1,39}$/;

export function normalizeSurrogateHandle(rawSlugOrUri: string): string | null {
  const trimmed = rawSlugOrUri.trim().toLowerCase();
  const slug = trimmed.startsWith("cred://")
    ? trimmed.slice("cred://".length)
    : trimmed;
  if (!SURROGATE_SLUG_RE.test(slug)) return null;
  return `cred://${slug}`;
}

export function readSurrogateHandles(
  actor = currentActorId(),
): SurrogateCredentialHandle[] {
  const raw = readActorScopedStorageValue(SURROGATE_HANDLES_KEY, actor);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is SurrogateCredentialHandle => {
      if (!item || typeof item !== "object") return false;
      const c = item as Partial<SurrogateCredentialHandle>;
      return (
        typeof c.id === "string" &&
        typeof c.handle === "string" &&
        normalizeSurrogateHandle(c.handle) === c.handle &&
        typeof c.label === "string" &&
        typeof c.domainScope === "string"
      );
    });
  } catch {
    return [];
  }
}

export function registerSurrogateHandle(
  input: { slugOrHandle: string; label: string; domainScope: string },
  actor = currentActorId(),
): SurrogateCredentialHandle {
  const handle = normalizeSurrogateHandle(input.slugOrHandle);
  if (!handle) {
    throw new Error(
      "凭证代号仅允许小写字母、数字、点、下划线或连字符（如 nas_media）",
    );
  }
  const label = input.label.trim();
  const domainScope = input.domainScope.trim() || "本机受控服务";
  if (!label) {
    throw new Error("请填写凭证用途说明（切勿输入明文密码）");
  }
  const current = readSurrogateHandles(actor).filter(
    (entry) => entry.handle !== handle,
  );
  const created: SurrogateCredentialHandle = {
    id: `cred_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    handle,
    label,
    domainScope,
    createdAt: Date.now(),
  };
  if (typeof window !== "undefined") {
    window.localStorage.setItem(
      actorScopedStorageKey(SURROGATE_HANDLES_KEY, actor),
      JSON.stringify([created, ...current].slice(0, 24)),
    );
    notifyAmbientChanged();
    fireAndForgetAmbientSync(() =>
      apiClient.post(`${AMBIENT_API_BASE}/surrogate-handles`, {
        slugOrHandle: created.handle,
        label: created.label,
        domainScope: created.domainScope,
      }),
    );
  }
  return created;
}

export function removeSurrogateHandle(
  id: string,
  actor = currentActorId(),
): void {
  const current = readSurrogateHandles(actor);
  const next = current.filter((item) => item.id !== id);
  if (next.length === current.length || typeof window === "undefined") return;
  window.localStorage.setItem(
    actorScopedStorageKey(SURROGATE_HANDLES_KEY, actor),
    JSON.stringify(next),
  );
  notifyAmbientChanged();
  fireAndForgetAmbientSync(() =>
    apiClient.delete(`${AMBIENT_API_BASE}/surrogate-handles/${encodeURIComponent(id)}`),
  );
}

export function useSurrogateHandles(
  actor = currentActorId(),
): SurrogateCredentialHandle[] {
  useEffect(() => {
    void ensureAmbientOSHydrated(actor);
  }, [actor]);
  const snapshot = useSyncExternalStore(
    subscribeAmbient,
    () => JSON.stringify(readSurrogateHandles(actor)),
    () => "[]",
  );
  return useMemo(
    () => JSON.parse(snapshot) as SurrogateCredentialHandle[],
    [snapshot],
  );
}

export async function hydrateAmbientOSState(
  actor = currentActorId(),
): Promise<void> {
  if (!canSyncRemoteAmbient(true)) return;
  try {
    const remote = await apiClient.get<RemoteAmbientState>(
      `${AMBIENT_API_BASE}/state`,
    );
    if (!remote || typeof remote !== "object") return;
    if (Array.isArray(remote.tvVisibleThreads)) {
      const mergedThreads = [
        ...readTVVisibleThreadList(actor),
        ...remote.tvVisibleThreads.filter(
          (id): id is string => typeof id === "string" && id.trim().length > 0,
        ),
      ];
      writeTVVisibleThreadList(mergedThreads, actor);
    }
    if (Array.isArray(remote.handoffs)) {
      const now = Date.now();
      const validRemote = remote.handoffs.filter(
        (item): item is CrossScreenHandoff => {
          if (!item || typeof item !== "object") return false;
          const c = item as Partial<CrossScreenHandoff>;
          return (
            typeof c.id === "string" &&
            (c.direction === "desktop-to-tv" ||
              c.direction === "tv-to-desktop") &&
            typeof c.title === "string" &&
            typeof c.createdAt === "number" &&
            now - c.createdAt <= HANDOFF_TTL_MS
          );
        },
      );
      const local = readAllHandoffs(actor);
      const byId = new Map<string, CrossScreenHandoff>();
      for (const entry of [...validRemote, ...local]) {
        if (!byId.has(entry.id)) {
          byId.set(entry.id, entry);
        }
      }
      const merged = Array.from(byId.values()).sort(
        (a, b) => b.createdAt - a.createdAt,
      );
      writeAllHandoffs(merged, actor);
    }
    if (Array.isArray(remote.surrogateHandles)) {
      const validHandles = remote.surrogateHandles.filter(
        (item): item is SurrogateCredentialHandle => {
          if (!item || typeof item !== "object") return false;
          const c = item as Partial<SurrogateCredentialHandle>;
          return (
            typeof c.id === "string" &&
            typeof c.handle === "string" &&
            normalizeSurrogateHandle(c.handle) === c.handle &&
            typeof c.label === "string" &&
            typeof c.domainScope === "string"
          );
        },
      );
      const localHandles = readSurrogateHandles(actor);
      const byHandle = new Map<string, SurrogateCredentialHandle>();
      for (const h of [...validHandles, ...localHandles]) {
        if (!byHandle.has(h.handle)) {
          byHandle.set(h.handle, h);
        }
      }
      if (typeof window !== "undefined") {
        window.localStorage.setItem(
          actorScopedStorageKey(SURROGATE_HANDLES_KEY, actor),
          JSON.stringify(Array.from(byHandle.values()).slice(0, 24)),
        );
        notifyAmbientChanged();
      }
    }
    hydratedActors.add(actor);
  } catch {
    // Offline or unauthenticated sessions keep local state without throwing.
  }
}

export function ensureAmbientOSHydrated(
  actor = currentActorId(),
): Promise<void> {
  if (!canSyncRemoteAmbient(false) || hydratedActors.has(actor)) {
    return Promise.resolve();
  }
  const existing = hydratingActors.get(actor);
  if (existing) return existing;
  const pending = hydrateAmbientOSState(actor).finally(() => {
    hydratingActors.delete(actor);
  });
  hydratingActors.set(actor, pending);
  return pending;
}

// ───────────────────── 6. OSTA HMAF 双轨执行路由判定（协议直连优先，GUI 触手兜底） ─────────────────────

export type ExecutionTrackKind = "protocol" | "device-gui" | "sandbox-web";

export interface ExecutionTrackSummary {
  track: ExecutionTrackKind;
  label: string;
  detail: string;
}

const MOBILE_GUI_INTENT_RE =
  /(手机|微信|小程序|外卖|打车|抖音|小红书|美团|淘宝|京东\s*App|点按|无障碍|屏幕操作)/i;
const WEB_SANDBOX_INTENT_RE =
  /(https?:\/\/|网页|网站|浏览器|比价|搜一下|搜索全网|预订|机票|酒店|外网)/i;

export function resolveExecutionTrack(options: {
  prompt: string;
  trustedMcpCount?: number;
  onlineAndroidDeviceCount?: number;
}): ExecutionTrackSummary {
  const text = options.prompt.trim();
  const mcpCount = options.trustedMcpCount ?? 0;
  const androidCount = options.onlineAndroidDeviceCount ?? 0;

  if (text && MOBILE_GUI_INTENT_RE.test(text)) {
    if (androidCount > 0) {
      return {
        track: "device-gui",
        label: `设备触手 · ${androidCount} 台在线`,
        detail:
          "检测到移动端封闭应用意图，优先无接口时派发至 Echo Mobile 无障碍触手执行",
      };
    }
    return {
      track: "device-gui",
      label: "设备触手 · 待连手机",
      detail:
        "该意图涉及移动端封闭应用，连接 Echo Mobile 后可走端侧 GUI 触手兜底",
    };
  }

  if (text && WEB_SANDBOX_INTENT_RE.test(text)) {
    return {
      track: "sandbox-web",
      label: "沙箱网页 · Sentinel 守卫",
      detail:
        "外部网页浏览将运行在受控上下文，写本地文件与敏感操作前强制人工审批",
    };
  }

  return {
    track: "protocol",
    label:
      mcpCount > 0
        ? `协议直连 · 原生 + ${mcpCount} MCP`
        : "协议直连 · 原生 API",
    detail:
      "优先调用确定性系统文件/相册/存储接口与受信任 MCP 协议，免除脆弱的屏幕点按",
  };
}
