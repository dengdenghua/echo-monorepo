import type { EngineCapabilityChecks } from "@/core/agents/engine-capability-checks";
import { apiGet, apiPost } from "@/core/api/request";

/**
 * Runtime parsers and fetchers for the Google Antigravity CLI (agy) config endpoints.
 */

export interface AntigravityStatus {
  available: boolean;
  reason: string | null;
  auth_hint?: string | null;
  login_launch_supported?: boolean;
  capability_checks?: EngineCapabilityChecks;
}

export interface AntigravityModelCapability {
  display_name?: string;
  context_window?: number;
  context_source: string;
  reasoning_efforts: string[];
  default_reasoning_effort?: string;
}

export interface AntigravityModelsResponse {
  models: string[];
  model_capabilities?: Record<string, AntigravityModelCapability>;
  controls?: { effort: boolean; autocompact: boolean };
}

export interface AntigravityQuotaBucket {
  id: string;
  name: string;
  window: string;
  remaining_percent: number;
  reset_time: string | null;
}

export interface AntigravityQuotaGroup {
  id: string;
  name: string;
  description: string;
  buckets: AntigravityQuotaBucket[];
}

export interface AntigravityQuota {
  available: boolean;
  groups: AntigravityQuotaGroup[];
  remaining_credits: number | null;
  fetched_at: number | null;
}

const CAPABILITY_KEYS = ["chat", "web_search", "tools"] as const;

function isCapabilityState(
  value: unknown,
): value is "untested" | "verified" | "failed" {
  return value === "untested" || value === "verified" || value === "failed";
}

function parseCapabilityChecks(
  value: unknown,
): EngineCapabilityChecks | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const checks: EngineCapabilityChecks = {};
  for (const key of CAPABILITY_KEYS) {
    const entry = Reflect.get(value, key);
    if (typeof entry !== "object" || entry === null) continue;
    const state = Reflect.get(entry, "state");
    if (!isCapabilityState(state)) continue;
    const model = Reflect.get(entry, "model");
    const checkedAt = Reflect.get(entry, "checked_at");
    checks[key] = {
      state,
      ...(typeof model === "string" || model === null ? { model } : {}),
      ...(typeof checkedAt === "number" ? { checked_at: checkedAt } : {}),
    };
  }
  return Object.keys(checks).length > 0 ? checks : undefined;
}

export function parseAntigravityStatus(payload: unknown): AntigravityStatus {
  if (typeof payload !== "object" || payload === null) {
    return { available: false, reason: "invalid response" };
  }
  const reason = Reflect.get(payload, "reason");
  const authHint = Reflect.get(payload, "auth_hint");
  const checks = parseCapabilityChecks(
    Reflect.get(payload, "capability_checks"),
  );
  return {
    available: Reflect.get(payload, "available") === true,
    login_launch_supported:
      Reflect.get(payload, "login_launch_supported") === true,
    reason: typeof reason === "string" ? reason : null,
    auth_hint: typeof authHint === "string" ? authHint : null,
    ...(checks ? { capability_checks: checks } : {}),
  };
}

function parseModelCapabilities(
  raw: unknown,
): Record<string, AntigravityModelCapability> {
  const result: Record<string, AntigravityModelCapability> = {};
  if (!raw || typeof raw !== "object") return result;
  for (const [id, row] of Object.entries(raw)) {
    if (!row || typeof row !== "object") continue;
    const displayName = Reflect.get(row, "display_name");
    const ctxWindow = Reflect.get(row, "context_window");
    const efforts = Reflect.get(row, "reasoning_efforts");
    const defaultEffort = Reflect.get(row, "default_reasoning_effort");
    result[id] = {
      ...(typeof displayName === "string" && displayName
        ? { display_name: displayName }
        : {}),
      context_window:
        typeof ctxWindow === "number" &&
        Number.isSafeInteger(ctxWindow) &&
        ctxWindow > 0
          ? ctxWindow
          : undefined,
      context_source: "engine_input",
      reasoning_efforts: Array.isArray(efforts)
        ? efforts.filter((x: unknown): x is string => typeof x === "string")
        : [],
      default_reasoning_effort:
        typeof defaultEffort === "string" ? defaultEffort : undefined,
    };
  }
  return result;
}

export function parseAntigravityModels(
  payload: unknown,
): AntigravityModelsResponse {
  if (typeof payload !== "object" || payload === null) return { models: [] };
  const models = Reflect.get(payload, "models");
  if (!Array.isArray(models)) return { models: [] };
  const controls = Reflect.get(payload, "controls");
  return {
    models: models.filter((model): model is string => typeof model === "string"),
    model_capabilities: parseModelCapabilities(
      Reflect.get(payload, "model_capabilities"),
    ),
    controls: {
      effort:
        typeof controls === "object" &&
        controls !== null &&
        Reflect.get(controls, "effort") === true,
      autocompact:
        typeof controls === "object" &&
        controls !== null &&
        Reflect.get(controls, "autocompact") === true,
    },
  };
}

export async function fetchAntigravityStatus(
  signal?: AbortSignal,
): Promise<AntigravityStatus> {
  return parseAntigravityStatus(
    await apiGet("/api/config/antigravity/status", {
      signal,
    }),
  );
}

export async function fetchAntigravityModels(
  signal?: AbortSignal,
): Promise<AntigravityModelsResponse> {
  return parseAntigravityModels(
    await apiGet("/api/config/antigravity/models", {
      signal,
    }),
  );
}

export async function launchAntigravityLogin(): Promise<unknown> {
  return apiPost("/api/config/antigravity/login");
}

function parseQuotaBucket(raw: unknown): AntigravityQuotaBucket | null {
  if (!raw || typeof raw !== "object") return null;
  const id = Reflect.get(raw, "id");
  const windowName = Reflect.get(raw, "window");
  const remaining = Reflect.get(raw, "remaining_percent");
  if (typeof id !== "string" || !id) return null;
  if (typeof remaining !== "number" || !Number.isFinite(remaining)) return null;
  const name = Reflect.get(raw, "name");
  const reset = Reflect.get(raw, "reset_time");
  return {
    id,
    name: typeof name === "string" && name ? name : id,
    window: typeof windowName === "string" && windowName ? windowName : id,
    remaining_percent: Math.max(0, Math.min(100, remaining)),
    reset_time: typeof reset === "string" && reset ? reset : null,
  };
}

export function parseAntigravityQuota(payload: unknown): AntigravityQuota {
  if (!payload || typeof payload !== "object") {
    return {
      available: false,
      groups: [],
      remaining_credits: null,
      fetched_at: null,
    };
  }
  const rawGroups = Reflect.get(payload, "groups");
  const groups: AntigravityQuotaGroup[] = [];
  if (Array.isArray(rawGroups)) {
    for (const rawGroup of rawGroups) {
      if (!rawGroup || typeof rawGroup !== "object") continue;
      const id = Reflect.get(rawGroup, "id");
      const name = Reflect.get(rawGroup, "name");
      const rawBuckets = Reflect.get(rawGroup, "buckets");
      if (typeof id !== "string" || typeof name !== "string" || !Array.isArray(rawBuckets)) {
        continue;
      }
      const buckets = rawBuckets
        .map(parseQuotaBucket)
        .filter((item): item is AntigravityQuotaBucket => item !== null);
      if (buckets.length === 0) continue;
      const desc = Reflect.get(rawGroup, "description");
      groups.push({
        id,
        name,
        description: typeof desc === "string" ? desc : "",
        buckets,
      });
    }
  }
  const creditsRaw = Reflect.get(payload, "remaining_credits");
  const fetchedRaw = Reflect.get(payload, "fetched_at");
  return {
    available: Reflect.get(payload, "available") === true && (groups.length > 0 || typeof creditsRaw === "number"),
    groups,
    remaining_credits:
      typeof creditsRaw === "number" && Number.isFinite(creditsRaw)
        ? Math.max(0, Math.floor(creditsRaw))
        : null,
    fetched_at:
      typeof fetchedRaw === "number" && Number.isFinite(fetchedRaw)
        ? fetchedRaw
        : null,
  };
}

export async function fetchAntigravityQuota({
  force = false,
  signal,
}: {
  force?: boolean;
  signal?: AbortSignal;
} = {}): Promise<AntigravityQuota> {
  return parseAntigravityQuota(
    await apiGet("/api/config/antigravity/quota", {
      query: force ? { force: true } : undefined,
      signal,
    }),
  );
}
