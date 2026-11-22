import { untypedApi } from "@/core/api/request";
import type { EngineCapabilityChecks } from "@/core/agents/engine-capability-checks";

/**
 * Runtime parser for ``GET /api/config/dsh/status``.
 */
export interface DshStatus {
  available: boolean;
  reason: string | null;
  reason_code?: string;
  default_model?: string;
  profile?: string;
  creator_profile_allowed?: boolean;
  endpoint?: string | null;
  capability_checks?: EngineCapabilityChecks;
}

export function parseDshStatus(payload: unknown): DshStatus {
  if (typeof payload !== "object" || payload === null) {
    return { available: false, reason: "invalid response" };
  }
  const reason = Reflect.get(payload, "reason");
  const reasonCode = Reflect.get(payload, "reason_code");
  const defaultModel = Reflect.get(payload, "default_model");
  const profile = Reflect.get(payload, "profile");
  const endpoint = Reflect.get(payload, "endpoint");
  return {
    available: Reflect.get(payload, "available") === true,
    reason: typeof reason === "string" ? reason : null,
    ...(typeof reasonCode === "string" ? { reason_code: reasonCode } : {}),
    ...(typeof defaultModel === "string"
      ? { default_model: defaultModel }
      : {}),
    ...(typeof profile === "string" ? { profile } : {}),
    creator_profile_allowed:
      Reflect.get(payload, "creator_profile_allowed") === true,
    endpoint: typeof endpoint === "string" ? endpoint : null,
  };
}

export async function fetchDshStatus(
  signal?: AbortSignal,
): Promise<DshStatus> {
  const payload = await untypedApi.get("/api/config/dsh/status", {
    signal,
    reason: "DSH status endpoint added after OpenAPI snapshot",
  });
  return parseDshStatus(payload);
}
