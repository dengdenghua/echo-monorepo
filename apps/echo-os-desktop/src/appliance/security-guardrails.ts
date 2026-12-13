import { authHeader } from "@/appliance/auth";
import {
  failureDetail,
  readResponseJson,
  untypedApi,
  type ApiFailure,
} from "@/core/api/request";

export interface EmbedProxyPolicy {
  enabled: boolean;
  allowPrivateLan: boolean;
  allowedOrigins: string[];
  stripFrameHeaders: boolean;
  updatedAt?: string;
  updatedBy?: string;
  ssrfProtection?: string;
}

export interface GuardrailsPolicy {
  workspacePathAllowlist: string[];
  networkDomainAllowlist: string[];
  requireHighRiskApproval: boolean;
  clipboardRelayEnabled: boolean;
  browserRelayEnabled: boolean;
  auditRetentionDays: number;
  updatedAt?: string;
  updatedBy?: string;
}

export interface GuardrailPostureItem {
  id: string;
  title: string;
  status: "active" | "partial" | "degraded" | string;
  summary: string;
  metric: string;
}

export interface GuardrailsPostureResponse {
  score: number;
  grade: string;
  items: GuardrailPostureItem[];
  policy: GuardrailsPolicy;
  embedProxyPolicy: EmbedProxyPolicy;
}

export interface ShellCapabilityPosture {
  runtime: string;
  platform: string;
  arch: string;
  nativeShell: boolean;
  clipboardAutoSync: boolean;
  clipboardCount: number;
  kvmActive: boolean;
  timeMachineReady: boolean;
  trayActive: boolean;
  browserPipeReady: boolean;
  globalSpotlightReady: boolean;
}

function guardrailsOptions(fallback: string) {
  return {
    // Device policy is always served by the appliance's own origin.
    baseUrl: "",
    reason: "Appliance policies are outside the runtime OpenAPI snapshot",
    headers: authHeader(),
    errorMessage: (failure: ApiFailure) => {
      const detail = failureDetail(failure);
      return typeof detail === "string" ? detail : fallback;
    },
  };
}

export function buildEmbedProxyUrl(targetUrl: string): string {
  return `/api/appliance/embed-proxy/fetch?url=${encodeURIComponent(targetUrl.trim())}`;
}

export async function fetchGuardrailsPosture(
  signal?: AbortSignal,
): Promise<GuardrailsPostureResponse> {
  const response = await untypedApi.fetch("get", "/api/appliance/guardrails/posture", {
    ...guardrailsOptions("无法读取系统权限与生态态势"),
    signal,
  });
  return readResponseJson<GuardrailsPostureResponse>(response);
}

export async function saveGuardrailsPolicy(
  patch: Partial<
    Pick<
      GuardrailsPolicy,
      | "workspacePathAllowlist"
      | "networkDomainAllowlist"
      | "requireHighRiskApproval"
      | "clipboardRelayEnabled"
      | "browserRelayEnabled"
      | "auditRetentionDays"
    >
  >,
): Promise<GuardrailsPolicy> {
  const response = await untypedApi.fetch("put", "/api/appliance/guardrails/policy", {
    ...guardrailsOptions("保存企业护栏策略失败"),
    body: patch,
  });
  return readResponseJson<GuardrailsPolicy>(response);
}

export async function saveEmbedProxyPolicy(
  patch: Partial<
    Pick<
      EmbedProxyPolicy,
      "enabled" | "allowPrivateLan" | "allowedOrigins" | "stripFrameHeaders"
    >
  >,
): Promise<EmbedProxyPolicy> {
  const response = await untypedApi.fetch("put", "/api/appliance/embed-proxy/policy", {
    ...guardrailsOptions("保存应用代理网关策略失败"),
    body: patch,
  });
  return readResponseJson<EmbedProxyPolicy>(response);
}

export async function probeShellCapabilityPosture(): Promise<ShellCapabilityPosture | null> {
  if (typeof window === "undefined") return null;
  const getter = window.echo?.shell?.getCapabilityPosture;
  if (!getter) return null;
  try {
    return await getter();
  } catch {
    return null;
  }
}
