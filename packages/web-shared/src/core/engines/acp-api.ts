import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiDelete, apiGet, apiPost, apiPut } from "@/core/api/request";

export interface CustomAcpEngine {
  id: string;
  name: string;
  command: string;
  args: string[];
  env_keys: string[];
  env_masked: Record<string, string>;
  default_model: string;
  description: string;
  preset: string;
  enabled: boolean;
  supports_vision: boolean;
  allow_fs: boolean;
  allow_terminal: boolean;
  discovered_models: string[];
  discovered_efforts: string[];
  available: boolean;
  executable_path: string | null;
  reason: string | null;
}

export interface CustomAcpPreset {
  preset: string;
  id: string;
  name: string;
  command: string;
  args: string[];
  default_model: string;
  supports_vision: boolean;
  allow_fs: boolean;
  allow_terminal: boolean;
  description: string;
}

export interface CustomAcpListResponse {
  engines: CustomAcpEngine[];
  presets: CustomAcpPreset[];
}

export interface CustomAcpModelCapability {
  display_name?: string;
  context_window?: number;
  context_source: string;
  reasoning_efforts: string[];
}

export interface CustomAcpStatusResponse {
  available: boolean;
  reason: string | null;
  reason_code?: string | null;
  engines: CustomAcpEngine[];
  models: string[];
  model_capabilities: Record<string, CustomAcpModelCapability>;
  ready_count: number;
  total_count: number;
}

export interface CustomAcpProbeResult {
  ok: boolean;
  latency_ms?: number;
  protocol_version?: unknown;
  agent_info?: Record<string, unknown>;
  agent_capabilities?: Record<string, unknown>;
  discovered_models?: string[];
  discovered_efforts?: string[];
  error_code?: string | null;
  error?: string | null;
  raw_detail?: string | null;
}

export interface CustomAcpEnginePayload {
  id: string;
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  default_model: string;
  description: string;
  preset: string;
  enabled: boolean;
  supports_vision: boolean;
  allow_fs: boolean;
  allow_terminal: boolean;
}

export const CUSTOM_ACP_ENGINES_KEY = ["custom-acp-engines"] as const;
export const CUSTOM_ACP_STATUS_KEY = ["custom-acp-status"] as const;

function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function stringRecord(value: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  if (!isObject(value)) return result;
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === "string") {
      result[k] = v;
    }
  }
  return result;
}

function unknownRecord(value: unknown): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  if (!isObject(value)) return result;
  for (const [k, v] of Object.entries(value)) {
    result[k] = v;
  }
  return result;
}

function parseCustomAcpEngine(raw: unknown): CustomAcpEngine | null {
  if (!isObject(raw)) return null;
  const id = Reflect.get(raw, "id");
  const name = Reflect.get(raw, "name");
  const command = Reflect.get(raw, "command");
  if (
    typeof id !== "string" ||
    typeof name !== "string" ||
    typeof command !== "string"
  ) {
    return null;
  }
  const defaultModel = Reflect.get(raw, "default_model");
  const description = Reflect.get(raw, "description");
  const preset = Reflect.get(raw, "preset");
  const exePath = Reflect.get(raw, "executable_path");
  const reason = Reflect.get(raw, "reason");
  return {
    id,
    name,
    command,
    args: stringList(Reflect.get(raw, "args")),
    env_keys: stringList(Reflect.get(raw, "env_keys")),
    env_masked: stringRecord(Reflect.get(raw, "env_masked")),
    default_model: typeof defaultModel === "string" ? defaultModel : "auto",
    description: typeof description === "string" ? description : "",
    preset: typeof preset === "string" ? preset : "custom",
    enabled: Reflect.get(raw, "enabled") !== false,
    supports_vision: Reflect.get(raw, "supports_vision") !== false,
    allow_fs: Reflect.get(raw, "allow_fs") === true,
    allow_terminal: Reflect.get(raw, "allow_terminal") === true,
    discovered_models: stringList(Reflect.get(raw, "discovered_models")),
    discovered_efforts: stringList(Reflect.get(raw, "discovered_efforts")),
    available: Reflect.get(raw, "available") === true,
    executable_path: typeof exePath === "string" ? exePath : null,
    reason: typeof reason === "string" ? reason : null,
  };
}

function parsePreset(raw: unknown): CustomAcpPreset | null {
  if (!isObject(raw)) return null;
  const preset = Reflect.get(raw, "preset");
  const id = Reflect.get(raw, "id");
  const name = Reflect.get(raw, "name");
  const command = Reflect.get(raw, "command");
  if (
    typeof preset !== "string" ||
    typeof id !== "string" ||
    typeof name !== "string" ||
    typeof command !== "string"
  ) {
    return null;
  }
  const defaultModel = Reflect.get(raw, "default_model");
  const description = Reflect.get(raw, "description");
  return {
    preset,
    id,
    name,
    command,
    args: stringList(Reflect.get(raw, "args")),
    default_model: typeof defaultModel === "string" ? defaultModel : "auto",
    supports_vision: Reflect.get(raw, "supports_vision") !== false,
    allow_fs: Reflect.get(raw, "allow_fs") === true,
    allow_terminal: Reflect.get(raw, "allow_terminal") === true,
    description: typeof description === "string" ? description : "",
  };
}

export function parseCustomAcpList(payload: unknown): CustomAcpListResponse {
  if (!isObject(payload)) return { engines: [], presets: [] };
  const rawEngines = Reflect.get(payload, "engines");
  const rawPresets = Reflect.get(payload, "presets");
  const engines = Array.isArray(rawEngines)
    ? rawEngines
        .map(parseCustomAcpEngine)
        .filter((item): item is CustomAcpEngine => item !== null)
    : [];
  const presets = Array.isArray(rawPresets)
    ? rawPresets
        .map(parsePreset)
        .filter((item): item is CustomAcpPreset => item !== null)
    : [];
  return { engines, presets };
}

export function parseCustomAcpStatus(
  payload: unknown,
): CustomAcpStatusResponse {
  if (!isObject(payload)) {
    return {
      available: false,
      reason: "invalid response",
      engines: [],
      models: [],
      model_capabilities: {},
      ready_count: 0,
      total_count: 0,
    };
  }
  const reason = Reflect.get(payload, "reason");
  const reasonCode = Reflect.get(payload, "reason_code");
  const readyCount = Reflect.get(payload, "ready_count");
  const totalCount = Reflect.get(payload, "total_count");
  const rawEngines = Reflect.get(payload, "engines");
  const rawCaps = Reflect.get(payload, "model_capabilities");
  const caps: Record<string, CustomAcpModelCapability> = {};
  if (isObject(rawCaps)) {
    for (const [key, row] of Object.entries(rawCaps)) {
      if (!isObject(row)) continue;
      const displayName = Reflect.get(row, "display_name");
      const ctxWindow = Reflect.get(row, "context_window");
      const ctxSource = Reflect.get(row, "context_source");
      caps[key] = {
        ...(typeof displayName === "string" && displayName
          ? { display_name: displayName }
          : {}),
        context_window:
          typeof ctxWindow === "number" && ctxWindow > 0 ? ctxWindow : undefined,
        context_source:
          typeof ctxSource === "string" ? ctxSource : "engine_input",
        reasoning_efforts: stringList(Reflect.get(row, "reasoning_efforts")),
      };
    }
  }
  return {
    available: Reflect.get(payload, "available") === true,
    reason: typeof reason === "string" ? reason : null,
    reason_code: typeof reasonCode === "string" ? reasonCode : null,
    engines: Array.isArray(rawEngines)
      ? rawEngines
          .map(parseCustomAcpEngine)
          .filter((item): item is CustomAcpEngine => item !== null)
      : [],
    models: stringList(Reflect.get(payload, "models")),
    model_capabilities: caps,
    ready_count: typeof readyCount === "number" ? readyCount : 0,
    total_count: typeof totalCount === "number" ? totalCount : 0,
  };
}

export function parseCustomAcpProbe(payload: unknown): CustomAcpProbeResult {
  if (!isObject(payload)) return { ok: false, error: "invalid response" };
  const latency = Reflect.get(payload, "latency_ms");
  const errCode = Reflect.get(payload, "error_code");
  const err = Reflect.get(payload, "error");
  const rawDetail = Reflect.get(payload, "raw_detail");
  return {
    ok: Reflect.get(payload, "ok") === true,
    latency_ms: typeof latency === "number" ? latency : undefined,
    protocol_version: Reflect.get(payload, "protocol_version"),
    agent_info: unknownRecord(Reflect.get(payload, "agent_info")),
    agent_capabilities: unknownRecord(Reflect.get(payload, "agent_capabilities")),
    discovered_models: stringList(Reflect.get(payload, "discovered_models")),
    discovered_efforts: stringList(Reflect.get(payload, "discovered_efforts")),
    error_code: typeof errCode === "string" ? errCode : null,
    error: typeof err === "string" ? err : null,
    raw_detail: typeof rawDetail === "string" ? rawDetail : null,
  };
}

export async function fetchCustomAcpEngines(
  signal?: AbortSignal,
): Promise<CustomAcpListResponse> {
  return parseCustomAcpList(await apiGet("/api/engines/acp", { signal }));
}

export async function fetchCustomAcpStatus(
  signal?: AbortSignal,
): Promise<CustomAcpStatusResponse> {
  return parseCustomAcpStatus(
    await apiGet("/api/engines/acp/status", { signal }),
  );
}

export function useCustomAcpEngines(enabled = true) {
  return useQuery({
    queryKey: CUSTOM_ACP_ENGINES_KEY,
    queryFn: ({ signal }) => fetchCustomAcpEngines(signal),
    enabled,
    staleTime: 30_000,
  });
}

export function useCustomAcpStatus(enabled = true) {
  return useQuery({
    queryKey: CUSTOM_ACP_STATUS_KEY,
    queryFn: ({ signal }) => fetchCustomAcpStatus(signal),
    enabled,
    staleTime: 30_000,
  });
}

export function useUpsertCustomAcpEngine() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      payload,
      isEdit = false,
    }: {
      payload: CustomAcpEnginePayload;
      isEdit?: boolean;
    }): Promise<CustomAcpEngine | null> => {
      const res = isEdit
        ? await apiPut("/api/engines/acp/{engine_id}", {
            path: { engine_id: payload.id },
            body: {
              name: payload.name,
              command: payload.command,
              args: payload.args,
              env: payload.env,
              default_model: payload.default_model,
              description: payload.description,
              preset: payload.preset,
              enabled: payload.enabled,
              supports_vision: payload.supports_vision,
              allow_fs: payload.allow_fs,
              allow_terminal: payload.allow_terminal,
            },
          })
        : await apiPost("/api/engines/acp", {
            body: payload,
          });
      return isObject(res)
        ? parseCustomAcpEngine(Reflect.get(res, "engine"))
        : null;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: CUSTOM_ACP_ENGINES_KEY });
      void queryClient.invalidateQueries({ queryKey: CUSTOM_ACP_STATUS_KEY });
    },
  });
}

export function useDeleteCustomAcpEngine() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (engineId: string) =>
      apiDelete("/api/engines/acp/{engine_id}", {
        path: { engine_id: engineId },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: CUSTOM_ACP_ENGINES_KEY });
      void queryClient.invalidateQueries({ queryKey: CUSTOM_ACP_STATUS_KEY });
    },
  });
}

export function useProbeCustomAcpEngine() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (engineId: string): Promise<CustomAcpProbeResult> =>
      parseCustomAcpProbe(
        await apiPost("/api/engines/acp/{engine_id}/probe", {
          path: { engine_id: engineId },
        }),
      ),
    onSuccess: (result) => {
      if (result.ok) {
        void queryClient.invalidateQueries({ queryKey: CUSTOM_ACP_ENGINES_KEY });
        void queryClient.invalidateQueries({ queryKey: CUSTOM_ACP_STATUS_KEY });
      }
    },
  });
}

export const MANAGED_ACP_AUTH_KEY = [
  "engines",
  "acp",
  "managed",
  "auth",
] as const;

export type ManagedAcpAuthMethod = "oauth" | "api_key" | "env" | "none";

export interface ManagedAcpAuthState {
  engine_id: string;
  authenticated: boolean;
  method: ManagedAcpAuthMethod;
  detail: string | null;
  oauth_supported: boolean;
  api_key_env: string;
  api_key_configured: boolean;
  api_key_masked: string | null;
  api_key_placeholder: string;
  hint_zh: string;
  login_supported: boolean;
}

export interface ManagedAcpLoginResult {
  launched: boolean;
  engine_id: string;
  instruction: string | null;
  engine?: ManagedAcpAuthState | null;
}

function parseManagedAcpAuthMethod(raw: unknown): ManagedAcpAuthMethod {
  if (raw === "oauth" || raw === "api_key" || raw === "env") return raw;
  return "none";
}

export function parseManagedAcpAuthState(
  raw: unknown,
): ManagedAcpAuthState | null {
  if (!isObject(raw)) return null;
  const engineId = Reflect.get(raw, "engine_id");
  const apiKeyEnv = Reflect.get(raw, "api_key_env");
  if (typeof engineId !== "string" || typeof apiKeyEnv !== "string") {
    return null;
  }
  const detail = Reflect.get(raw, "detail");
  const masked = Reflect.get(raw, "api_key_masked");
  const placeholder = Reflect.get(raw, "api_key_placeholder");
  const hintZh = Reflect.get(raw, "hint_zh");
  return {
    engine_id: engineId,
    authenticated: Reflect.get(raw, "authenticated") === true,
    method: parseManagedAcpAuthMethod(Reflect.get(raw, "method")),
    detail: typeof detail === "string" ? detail : null,
    oauth_supported: Reflect.get(raw, "oauth_supported") === true,
    api_key_env: apiKeyEnv,
    api_key_configured: Reflect.get(raw, "api_key_configured") === true,
    api_key_masked: typeof masked === "string" ? masked : null,
    api_key_placeholder: typeof placeholder === "string" ? placeholder : "sk-...",
    hint_zh: typeof hintZh === "string" ? hintZh : "",
    login_supported: Reflect.get(raw, "login_supported") === true,
  };
}

export function parseManagedAcpAuthMap(
  payload: unknown,
): Record<string, ManagedAcpAuthState> {
  if (!isObject(payload)) return {};
  const rawEngines = Reflect.get(payload, "engines");
  if (!isObject(rawEngines)) return {};
  const out: Record<string, ManagedAcpAuthState> = {};
  for (const [key, item] of Object.entries(rawEngines)) {
    const parsed = parseManagedAcpAuthState(item);
    if (parsed) out[key] = parsed;
  }
  return out;
}

export async function fetchManagedAcpAuth(
  signal?: AbortSignal,
): Promise<Record<string, ManagedAcpAuthState>> {
  return parseManagedAcpAuthMap(
    await apiGet("/api/engines/acp/managed/auth", { signal }),
  );
}

export function useManagedAcpAuth(enabled = true) {
  return useQuery({
    queryKey: MANAGED_ACP_AUTH_KEY,
    queryFn: ({ signal }) => fetchManagedAcpAuth(signal),
    enabled,
    staleTime: 15_000,
  });
}

export function useSaveManagedAcpApiKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      engineId,
      apiKey,
    }: {
      engineId: string;
      apiKey: string;
    }): Promise<ManagedAcpAuthState | null> => {
      const res = await apiPut("/api/engines/acp/managed/{engine_id}/api-key", {
        path: { engine_id: engineId },
        body: { api_key: apiKey },
      });
      return isObject(res)
        ? parseManagedAcpAuthState(Reflect.get(res, "engine"))
        : null;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: MANAGED_ACP_AUTH_KEY });
      void queryClient.invalidateQueries({ queryKey: CUSTOM_ACP_ENGINES_KEY });
      void queryClient.invalidateQueries({ queryKey: CUSTOM_ACP_STATUS_KEY });
      void queryClient.invalidateQueries({ queryKey: ["engines"] });
    },
  });
}

export function useClearManagedAcpApiKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (engineId: string): Promise<ManagedAcpAuthState | null> => {
      const res = await apiDelete(
        "/api/engines/acp/managed/{engine_id}/api-key",
        {
          path: { engine_id: engineId },
        },
      );
      return isObject(res)
        ? parseManagedAcpAuthState(Reflect.get(res, "engine"))
        : null;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: MANAGED_ACP_AUTH_KEY });
      void queryClient.invalidateQueries({ queryKey: CUSTOM_ACP_ENGINES_KEY });
      void queryClient.invalidateQueries({ queryKey: CUSTOM_ACP_STATUS_KEY });
      void queryClient.invalidateQueries({ queryKey: ["engines"] });
    },
  });
}

export function useLaunchManagedAcpLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (engineId: string): Promise<ManagedAcpLoginResult> => {
      const res = await apiPost("/api/engines/acp/managed/{engine_id}/login", {
        path: { engine_id: engineId },
      });
      if (!isObject(res)) {
        return { launched: false, engine_id: engineId, instruction: null };
      }
      const instruction = Reflect.get(res, "instruction");
      return {
        launched: Reflect.get(res, "launched") === true,
        engine_id: engineId,
        instruction: typeof instruction === "string" ? instruction : null,
        engine: parseManagedAcpAuthState(Reflect.get(res, "engine")),
      };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: MANAGED_ACP_AUTH_KEY });
      void queryClient.invalidateQueries({ queryKey: ["engines"] });
    },
  });
}
