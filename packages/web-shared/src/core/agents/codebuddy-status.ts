import {
  parseCapabilityChecks,
  parseOptionalBoolean,
  type EngineCapabilityChecks,
} from "@/core/agents/engine-capability-checks";
import { apiGet, untypedApi } from "@/core/api/request";

const CODEBUDDY_ACCOUNT_REASON =
  "CodeBuddy ACP account params/routes are newer than the OpenAPI snapshot";

export interface CodeBuddyCredits {
  status: "sign_in" | "connecting" | "loading" | "claiming" | "ready" | "unavailable" | "unsupported";
  balance: number | null;
  source?: "workbuddy_desktop";
  desktop_account?: string;
  desktop_available?: boolean;
  desktop_refresh_unavailable?: boolean;
  observed_at?: number;
  daily?: { state: "claimed" | "available"; amount: number; date: string } | { state: "inactive"; date: string } | null;
  rewards?: { id: string; title: string; credits: number }[] | null;
  claim_result?: "claimed" | "unconfirmed" | "no_longer_available" | null;
  rewards_login_required?: boolean;
}

export function fetchCodeBuddyCredits(signal?: AbortSignal, refresh = false) {
  return untypedApi.get<CodeBuddyCredits>("/api/config/codebuddy/credits", {
    reason: CODEBUDDY_ACCOUNT_REASON, query: { refresh }, signal,
  });
}

export function connectCodeBuddyCredits() {
  return untypedApi.post<CodeBuddyCredits>("/api/config/codebuddy/credits/connect", {
    reason: CODEBUDDY_ACCOUNT_REASON,
  });
}

export function claimCodeBuddyCredits(rewardId: string) {
  return untypedApi.post<CodeBuddyCredits>(
    `/api/config/codebuddy/credits/rewards/${encodeURIComponent(rewardId)}/claim`,
    { reason: CODEBUDDY_ACCOUNT_REASON },
  );
}

export function claimWorkBuddyDaily(day: string) {
  return untypedApi.post<CodeBuddyCredits>(
    `/api/config/codebuddy/credits/daily-checkin/${encodeURIComponent(day)}`,
    { reason: CODEBUDDY_ACCOUNT_REASON },
  );
}

/**
 * Runtime parsers for the CodeBuddy config endpoints.
 *
 * These routes are newer than the generated OpenAPI types, so the payloads are
 * narrowed here instead of being asserted at the call site.
 */

export interface CodeBuddyAccountInfo {
  user_id: string | null;
  user_name: string | null;
  user_nickname: string | null;
  enterprise_id: string | null;
  enterprise_name: string | null;
  enterprise: string | null;
  auth_type: string | null;
}

export interface CodeBuddyAuthMethod {
  id: string;
  name: string;
}

export interface CodeBuddyStatus {
  available: boolean;
  reason: string | null;
  login_launch_supported?: boolean;
  terminal_fallback_supported?: boolean;
  login_flow?: "acp" | "official_cli";
  authenticated?: boolean | null;
  account?: CodeBuddyAccountInfo | null;
  auth_methods?: CodeBuddyAuthMethod[];
  login_pending?: boolean;
  login_id?: string | null;
  login_method?: string | null;
  auth_url?: string | null;
  login_error?: string | null;
  capability_checks?: EngineCapabilityChecks;
}

export interface CodeBuddyLoginLaunchResult {
  launched?: boolean;
  flow?: string;
  login_id?: string | null;
  login_pending?: boolean;
  auth_url?: string | null;
}

function optionalString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function parseHttpUrl(value: unknown): string | null {
  const url = optionalString(value);
  if (!url || url.length > 2048) return null;
  if (!url.startsWith("https://") && !url.startsWith("http://")) return null;
  if (/[\s\u0000-\u001f\u007f]/.test(url)) return null;
  return url;
}

function parseAccountInfo(value: unknown): CodeBuddyAccountInfo | null {
  if (typeof value !== "object" || value === null) return null;
  const user_id = optionalString(Reflect.get(value, "user_id"));
  const user_name = optionalString(Reflect.get(value, "user_name"));
  const user_nickname = optionalString(Reflect.get(value, "user_nickname"));
  if (!user_id && !user_name && !user_nickname) return null;
  return {
    user_id,
    user_name,
    user_nickname,
    enterprise_id: optionalString(Reflect.get(value, "enterprise_id")),
    enterprise_name: optionalString(Reflect.get(value, "enterprise_name")),
    enterprise: optionalString(Reflect.get(value, "enterprise")),
    auth_type: optionalString(Reflect.get(value, "auth_type")),
  };
}

function parseAuthMethods(value: unknown): CodeBuddyAuthMethod[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const methods: CodeBuddyAuthMethod[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const id = optionalString(Reflect.get(item, "id"));
    if (!id) continue;
    const name = optionalString(Reflect.get(item, "name")) ?? id;
    methods.push({ id, name });
  }
  return methods.length > 0 ? methods : undefined;
}

export function parseCodeBuddyStatus(payload: unknown): CodeBuddyStatus {
  if (typeof payload !== "object" || payload === null)
    return { available: false, reason: "invalid response" };
  const reason = Reflect.get(payload, "reason");
  const checks = parseCapabilityChecks(
    Reflect.get(payload, "capability_checks"),
  );
  const rawFlow = Reflect.get(payload, "login_flow");
  const rawAuthMethods = parseAuthMethods(Reflect.get(payload, "auth_methods"));
  return {
    available: Reflect.get(payload, "available") === true,
    login_launch_supported: Reflect.get(payload, "login_launch_supported") === true,
    terminal_fallback_supported:
      Reflect.get(payload, "terminal_fallback_supported") === true,
    login_flow: rawFlow === "official_cli" ? "official_cli" : "acp",
    authenticated: parseOptionalBoolean(Reflect.get(payload, "authenticated")),
    account: parseAccountInfo(Reflect.get(payload, "account")),
    ...(rawAuthMethods ? { auth_methods: rawAuthMethods } : {}),
    login_pending: Reflect.get(payload, "login_pending") === true,
    login_id: optionalString(Reflect.get(payload, "login_id")),
    login_method: optionalString(Reflect.get(payload, "login_method")),
    auth_url: parseHttpUrl(Reflect.get(payload, "auth_url")),
    login_error: optionalString(Reflect.get(payload, "login_error")),
    reason: typeof reason === "string" ? reason : null,
    ...(checks ? { capability_checks: checks } : {}),
  };
}

/**
 * Read CodeBuddy status. `includeAccount` probes the official ACP account
 * (cached server-side); `refresh` bypasses that cache.
 */
export async function fetchCodeBuddyStatus({
  includeAccount = true,
  refresh = false,
  signal,
}: {
  includeAccount?: boolean;
  refresh?: boolean;
  signal?: AbortSignal;
} = {}): Promise<CodeBuddyStatus> {
  return parseCodeBuddyStatus(
    await untypedApi.get("/api/config/codebuddy/status", {
      reason: CODEBUDDY_ACCOUNT_REASON,
      query: {
        ...(includeAccount ? { include_account: true } : {}),
        ...(refresh ? { refresh: true } : {}),
      },
      signal,
    }),
  );
}

export async function fetchCodeBuddyModels(signal?: AbortSignal) {
  return parseCodeBuddyModels(
    await apiGet("/api/config/codebuddy/models", { signal }),
  );
}

export async function startCodeBuddyLogin(
  flow: "acp" | "official_cli",
  methodId = "internal",
): Promise<CodeBuddyLoginLaunchResult> {
  const payload = await untypedApi.post("/api/config/codebuddy/login", {
    reason: CODEBUDDY_ACCOUNT_REASON,
    body: { flow, method_id: methodId },
  });
  if (typeof payload !== "object" || payload === null) return {};
  return {
    launched: Reflect.get(payload, "launched") === true,
    flow: optionalString(Reflect.get(payload, "flow")) ?? undefined,
    login_id: optionalString(Reflect.get(payload, "login_id")),
    login_pending: Reflect.get(payload, "login_pending") === true,
    auth_url: parseHttpUrl(Reflect.get(payload, "auth_url")),
  };
}

export async function cancelCodeBuddyLogin(loginId: string): Promise<unknown> {
  return untypedApi.post(
    `/api/config/codebuddy/login/${encodeURIComponent(loginId)}/cancel`,
    { reason: CODEBUDDY_ACCOUNT_REASON },
  );
}

export function parseCodeBuddyModels(payload: unknown): {
  models: string[];
  model_capabilities?: Record<string, {context_window?: number | null; context_source?: string; reasoning_efforts: string[]; default_reasoning_effort?: string}>;
  controls?: { effort: boolean; autocompact: boolean };
} {
  if (typeof payload !== "object" || payload === null) return { models: [] };
  const models = Reflect.get(payload, "models");
  if (!Array.isArray(models)) return { models: [] };
  return {
    models: models.filter((model): model is string => typeof model === "string"),
    model_capabilities: parseModelCapabilities(Reflect.get(payload, "model_capabilities")),
    controls: { effort: Reflect.get(payload, "controls")?.effort === true, autocompact: Reflect.get(payload, "controls")?.autocompact === true },
  };
}

function parseModelCapabilities(raw: unknown) {
  const result: Record<string, {context_window?: number; context_source: string; reasoning_efforts: string[]; default_reasoning_effort?: string}> = {};
  if (!raw || typeof raw !== "object") return result;
  for (const [id, row] of Object.entries(raw)) {
    if (!row || typeof row !== "object") continue;
    result[id] = {
      context_window: Number.isSafeInteger(row.context_window) && row.context_window > 0 ? row.context_window : undefined,
      context_source: "engine_input",
      reasoning_efforts: Array.isArray(row.reasoning_efforts) ? row.reasoning_efforts.filter((x: unknown): x is string => typeof x === "string") : [],
      default_reasoning_effort: typeof row.default_reasoning_effort === "string" ? row.default_reasoning_effort : undefined,
    };
  }
  return result;
}
