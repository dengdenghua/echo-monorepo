import type { EngineCapabilityChecks } from "@/core/agents/engine-capability-checks";
import { untypedApi } from "@/core/api/request";

export interface GeminiStatus {
  available: boolean;
  reason: string | null;
  login_launch_supported?: boolean;
  auth_hint?: string;
  capability_checks?: EngineCapabilityChecks;
}

export interface GeminiModelCapability {
  context_window?: number;
  context_source: string;
  reasoning_efforts: string[];
  default_reasoning_effort?: string;
}

export interface GeminiModelsResponse {
  models: string[];
  model_capabilities?: Record<string, GeminiModelCapability>;
  controls?: { effort: boolean; autocompact: boolean };
}

const GEMINI_API_REASON =
  "Gemini CLI config endpoints are newly added ahead of OpenAPI snapshot regen";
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

export function parseGeminiStatus(payload: unknown): GeminiStatus {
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
    ...(typeof authHint === "string" ? { auth_hint: authHint } : {}),
    ...(checks ? { capability_checks: checks } : {}),
  };
}

function parseModelCapabilities(
  raw: unknown,
): Record<string, GeminiModelCapability> {
  const result: Record<string, GeminiModelCapability> = {};
  if (typeof raw !== "object" || raw === null) return result;
  for (const [id, row] of Object.entries(raw)) {
    if (typeof row !== "object" || row === null) continue;
    const windowVal = Reflect.get(row, "context_window");
    const rawEfforts = Reflect.get(row, "reasoning_efforts");
    const defaultEffort = Reflect.get(row, "default_reasoning_effort");
    const efforts: string[] = [];
    if (Array.isArray(rawEfforts)) {
      for (const item of rawEfforts) {
        if (typeof item === "string") efforts.push(item);
      }
    }
    result[id] = {
      context_window:
        typeof windowVal === "number" &&
        Number.isSafeInteger(windowVal) &&
        windowVal > 0
          ? windowVal
          : undefined,
      context_source: "engine_input",
      reasoning_efforts: efforts,
      default_reasoning_effort:
        typeof defaultEffort === "string" ? defaultEffort : undefined,
    };
  }
  return result;
}

export function parseGeminiModels(payload: unknown): GeminiModelsResponse {
  if (typeof payload !== "object" || payload === null) return { models: [] };
  const rawModels = Reflect.get(payload, "models");
  if (!Array.isArray(rawModels)) return { models: [] };
  const models: string[] = [];
  for (const item of rawModels) {
    if (typeof item === "string") models.push(item);
  }
  const controls = Reflect.get(payload, "controls");
  return {
    models,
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

export async function fetchGeminiStatus(
  signal?: AbortSignal,
): Promise<GeminiStatus> {
  const payload = await untypedApi.get("/api/config/gemini/status", {
    signal,
    reason: GEMINI_API_REASON,
  });
  return parseGeminiStatus(payload);
}

export async function fetchGeminiModels(
  signal?: AbortSignal,
): Promise<GeminiModelsResponse> {
  const payload = await untypedApi.get("/api/config/gemini/models", {
    signal,
    reason: GEMINI_API_REASON,
  });
  return parseGeminiModels(payload);
}

export async function launchGeminiLogin(): Promise<{
  launched?: boolean;
  flow?: string;
}> {
  const payload = await untypedApi.post("/api/config/gemini/login", {
    reason: GEMINI_API_REASON,
  });
  if (typeof payload !== "object" || payload === null) return {};
  return {
    launched: Reflect.get(payload, "launched") === true,
    flow:
      typeof Reflect.get(payload, "flow") === "string"
        ? String(Reflect.get(payload, "flow"))
        : undefined,
  };
}
