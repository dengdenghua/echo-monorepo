import { executionEngineCopy } from "@/core/i18n/locales/execution-engine";

export type EngineCapabilityState = "untested" | "verified" | "failed";

export type EngineCapabilityChecks = Partial<Record<"chat" | "web_search" | "tools", {
  state: EngineCapabilityState;
  model?: string | null;
  checked_at?: number;
}>>;

const CAPABILITY_KEYS = ["chat", "web_search", "tools"] as const;

function isCapabilityState(value: unknown): value is EngineCapabilityState {
  return value === "untested" || value === "verified" || value === "failed";
}

/** Narrow an untrusted `capability_checks` payload; invalid entries are dropped. */
export function parseCapabilityChecks(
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

/** `true`/`false` when the backend reported it, `null` when unknown. */
export function parseOptionalBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

/**
 * One account-state vocabulary shared by every local engine (CodeBuddy, AGY,
 * DSH, …) so the settings rows and panels render the same states.
 */
export type EngineAccountSummary =
  | "loading"
  | "not_installed"
  | "not_signed_in"
  | "signed_in"
  | "verified"
  | "ready";

export function summarizeEngineAccount(
  status:
    | {
        available: boolean;
        authenticated?: boolean | null;
        capability_checks?: EngineCapabilityChecks;
      }
    | undefined,
  pending: boolean,
): EngineAccountSummary {
  if (pending) return "loading";
  if (!status?.available) return "not_installed";
  if (status.capability_checks?.chat?.state === "verified") return "verified";
  if (status.authenticated === true) return "signed_in";
  if (status.authenticated === false) return "not_signed_in";
  return "ready";
}

export function engineVerificationLabel(checks: EngineCapabilityChecks | undefined, locale: string, now = Date.now()) {
  const text = executionEngineCopy(locale).verification;
  const check = checks?.chat;
  const fresh = check?.checked_at && now / 1000 - check.checked_at >= 0 && now / 1000 - check.checked_at < 300;
  if (fresh && check.state === "verified") return text.verified;
  if (fresh && check.state === "failed") return text.failed;
  return text.configured;
}
