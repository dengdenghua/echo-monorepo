import type { EngineCapabilityChecks } from "@/core/agents/engine-capability-checks";
import { apiDelete, apiGet, apiPost, apiPut } from "@/core/api/request";

/**
 * Runtime parsers and fetchers for the DeepSeek Harness (dsh) config endpoints.
 */

export interface DshStatus {
  available: boolean;
  reason: string | null;
  auth_hint?: string | null;
  api_key_configured?: boolean;
  masked_key?: string | null;
  dsh_account_detected?: boolean;
  login_launch_supported?: boolean;
  capability_checks?: EngineCapabilityChecks;
}

export interface DshModelCapability {
  display_name?: string;
  context_window?: number;
  context_source: string;
  reasoning_efforts: string[];
  default_reasoning_effort?: string;
}

export interface DshModelsResponse {
  models: string[];
  model_capabilities?: Record<string, DshModelCapability>;
  controls?: { effort: boolean; autocompact: boolean };
}

export interface DshBalanceInfo {
  currency: string;
  total_balance: string;
  granted_balance: string;
  topped_up_balance: string;
}

export interface DshQuota {
  available: boolean;
  is_available: boolean;
  balances: DshBalanceInfo[];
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

export function parseDshStatus(payload: unknown): DshStatus {
  if (typeof payload !== "object" || payload === null) {
    return { available: false, reason: "invalid response" };
  }
  const reason = Reflect.get(payload, "reason");
  const authHint = Reflect.get(payload, "auth_hint");
  const maskedKey = Reflect.get(payload, "masked_key");
  const checks = parseCapabilityChecks(
    Reflect.get(payload, "capability_checks"),
  );
  return {
    available: Reflect.get(payload, "available") === true,
    login_launch_supported:
      Reflect.get(payload, "login_launch_supported") === true,
    api_key_configured: Reflect.get(payload, "api_key_configured") === true,
    dsh_account_detected:
      Reflect.get(payload, "dsh_account_detected") === true,
    masked_key: typeof maskedKey === "string" ? maskedKey : null,
    reason: typeof reason === "string" ? reason : null,
    auth_hint: typeof authHint === "string" ? authHint : null,
    ...(checks ? { capability_checks: checks } : {}),
  };
}

function parseModelCapabilities(
  raw: unknown,
): Record<string, DshModelCapability> {
  const result: Record<string, DshModelCapability> = {};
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

export function parseDshModels(payload: unknown): DshModelsResponse {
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

export async function fetchDshStatus(
  signal?: AbortSignal,
): Promise<DshStatus> {
  return parseDshStatus(
    await apiGet("/api/config/dsh/status", {
      signal,
    }),
  );
}

export async function fetchDshModels(
  signal?: AbortSignal,
): Promise<DshModelsResponse> {
  return parseDshModels(
    await apiGet("/api/config/dsh/models", {
      signal,
    }),
  );
}

export async function saveDshApiKey(apiKey: string): Promise<DshStatus> {
  return parseDshStatus(
    await apiPut("/api/config/dsh/api-key", {
      body: { api_key: apiKey },
    }),
  );
}

export async function clearDshApiKey(): Promise<DshStatus> {
  return parseDshStatus(await apiDelete("/api/config/dsh/api-key"));
}

export async function launchDshLogin(): Promise<unknown> {
  return apiPost("/api/config/dsh/login");
}

export function parseDshQuota(payload: unknown): DshQuota {
  if (!payload || typeof payload !== "object") {
    return {
      available: false,
      is_available: false,
      balances: [],
      fetched_at: null,
    };
  }
  const rawBalances = Reflect.get(payload, "balances");
  const balances: DshBalanceInfo[] = [];
  if (Array.isArray(rawBalances)) {
    for (const row of rawBalances) {
      if (!row || typeof row !== "object") continue;
      const currency = Reflect.get(row, "currency");
      const total = Reflect.get(row, "total_balance");
      const granted = Reflect.get(row, "granted_balance");
      const toppedUp = Reflect.get(row, "topped_up_balance");
      if (typeof currency !== "string" || typeof total !== "string") continue;
      balances.push({
        currency,
        total_balance: total,
        granted_balance: typeof granted === "string" ? granted : "0",
        topped_up_balance: typeof toppedUp === "string" ? toppedUp : "0",
      });
    }
  }
  const fetchedRaw = Reflect.get(payload, "fetched_at");
  return {
    available: Reflect.get(payload, "available") === true && balances.length > 0,
    is_available: Reflect.get(payload, "is_available") !== false,
    balances,
    fetched_at:
      typeof fetchedRaw === "number" && Number.isFinite(fetchedRaw)
        ? fetchedRaw
        : null,
  };
}

export async function fetchDshQuota({
  force = false,
  signal,
}: {
  force?: boolean;
  signal?: AbortSignal;
} = {}): Promise<DshQuota> {
  return parseDshQuota(
    await apiGet("/api/config/dsh/quota", {
      query: force ? { force: true } : undefined,
      signal,
    }),
  );
}
