import {
  objectOf,
  isRecord,
  isString,
  isStringArray,
  isBoolean,
  nullable,
} from "@/core/utils/guards";
import { useQuery } from "@tanstack/react-query";

import { untypedApi } from "@/core/api/request";

export const SCHEMA_ECOSYSTEM_CATALOG = "echo.ecosystem_catalog.v1";
export const SCHEMA_ROLE_CATALOG = "echo.role_catalog.v1";
export const SCHEMA_SYNC_BOOTSTRAP = "echo.sync_bootstrap.v1";

export interface EngineCatalogCapabilities {
  tools?: boolean;
  vision?: boolean;
  team_orchestration?: boolean;
  free_tier?: boolean;
  credential_scope?: string;
  installable?: boolean;
}

export interface EngineCatalogEntry {
  id: string;
  display_name: string;
  available: boolean;
  reason_code: string | null;
  reason: string | null;
  models: string[];
  default_model: string | null;
  profile: string | null;
  capabilities: EngineCatalogCapabilities;
}

export interface EngineCatalogResponse {
  schema: string;
  revision: string;
  engines: EngineCatalogEntry[];
}

export interface RolePersonaCard {
  system_prompt: string;
  greeting: string;
  style_hint: string;
}

export interface RoleCatalogEntry {
  id: string;
  name: string;
  display_name: string;
  description: string;
  icon: string | null;
  avatar_url: string;
  model: string | null;
  default_engine: string;
  tool_groups: string[];
  capabilities: Record<string, unknown>;
  identity_code: string | null;
  persona_card: RolePersonaCard;
}

export interface RoleCatalogResponse {
  schema: string;
  revision: string;
  count: number;
  roles: RoleCatalogEntry[];
}

export interface SyncBootstrapResponse {
  schema: string;
  engines: EngineCatalogResponse;
  roles: RoleCatalogResponse;
}

const isEngine = objectOf({
  id: isString,
  display_name: isString,
  available: isBoolean,
  reason_code: nullable(isString),
  reason: nullable(isString),
  models: isStringArray,
  default_model: nullable(isString),
  profile: nullable(isString),
  capabilities: isRecord,
});
const isRole = objectOf({
  id: isString,
  name: isString,
  display_name: isString,
  description: isString,
  icon: nullable(isString),
  avatar_url: isString,
  model: nullable(isString),
  default_engine: isString,
  tool_groups: isStringArray,
  capabilities: isRecord,
  identity_code: nullable(isString),
  persona_card: objectOf({
    system_prompt: isString,
    greeting: isString,
    style_hint: isString,
  }),
});

// Older catalog revisions omit optional presentation and capability metadata.
function parseEngine(entry: unknown): EngineCatalogEntry | null {
  if (!isRecord(entry)) return null;
  const engine = {
    reason_code: null,
    reason: null,
    default_model: null,
    profile: null,
    capabilities: {},
    ...entry,
  };
  return isEngine(engine) ? engine : null;
}

function parseRole(entry: unknown): RoleCatalogEntry | null {
  if (!isRecord(entry)) return null;
  const role = {
    icon: null,
    avatar_url: "",
    model: null,
    tool_groups: [],
    capabilities: {},
    identity_code: null,
    persona_card: { system_prompt: "", greeting: "", style_hint: "" },
    ...entry,
  };
  return isRole(role) ? role : null;
}

export function parseEngineCatalog(payload: unknown): EngineCatalogResponse {
  if (typeof payload !== "object" || payload === null) {
    return { schema: SCHEMA_ECOSYSTEM_CATALOG, revision: "", engines: [] };
  }
  const engines = Reflect.get(payload, "engines");
  const revision = Reflect.get(payload, "revision");
  const schema = Reflect.get(payload, "schema");
  return {
    schema: typeof schema === "string" ? schema : SCHEMA_ECOSYSTEM_CATALOG,
    revision: typeof revision === "string" ? revision : "",
    engines: Array.isArray(engines)
      ? engines.map(parseEngine).filter((entry) => entry !== null)
      : [],
  };
}

export function parseRoleCatalog(payload: unknown): RoleCatalogResponse {
  if (typeof payload !== "object" || payload === null) {
    return { schema: SCHEMA_ROLE_CATALOG, revision: "", count: 0, roles: [] };
  }
  const roles = Reflect.get(payload, "roles");
  const revision = Reflect.get(payload, "revision");
  const schema = Reflect.get(payload, "schema");
  const count = Reflect.get(payload, "count");
  const list = Array.isArray(roles)
    ? roles.map(parseRole).filter((entry) => entry !== null)
    : [];
  return {
    schema: typeof schema === "string" ? schema : SCHEMA_ROLE_CATALOG,
    revision: typeof revision === "string" ? revision : "",
    count: typeof count === "number" ? count : list.length,
    roles: list,
  };
}

export function parseSyncBootstrap(payload: unknown): SyncBootstrapResponse {
  const enginesRaw =
    typeof payload === "object" && payload !== null
      ? Reflect.get(payload, "engines")
      : undefined;
  const rolesRaw =
    typeof payload === "object" && payload !== null
      ? Reflect.get(payload, "roles")
      : undefined;
  const schema =
    typeof payload === "object" && payload !== null
      ? Reflect.get(payload, "schema")
      : undefined;
  return {
    schema: typeof schema === "string" ? schema : SCHEMA_SYNC_BOOTSTRAP,
    engines: parseEngineCatalog(enginesRaw),
    roles: parseRoleCatalog(rolesRaw),
  };
}

export async function fetchEngineCatalog(
  signal?: AbortSignal,
): Promise<EngineCatalogResponse> {
  const payload = await untypedApi.get("/api/engines/catalog", {
    signal,
    reason: "Unified engine catalog endpoint added after OpenAPI snapshot",
  });
  return parseEngineCatalog(payload);
}

export async function fetchRoleCatalog(
  signal?: AbortSignal,
  includeVisuals = false,
): Promise<RoleCatalogResponse> {
  const suffix = includeVisuals ? "?include_visuals=true" : "";
  const payload = await untypedApi.get(`/api/roles/catalog${suffix}`, {
    signal,
    reason: "Unified role catalog endpoint added after OpenAPI snapshot",
  });
  return parseRoleCatalog(payload);
}

export async function fetchSyncBootstrap(
  signal?: AbortSignal,
): Promise<SyncBootstrapResponse> {
  const payload = await untypedApi.get("/api/sync/bootstrap", {
    signal,
    reason: "Unified sync bootstrap endpoint added after OpenAPI snapshot",
  });
  return parseSyncBootstrap(payload);
}

export function useEngineCatalog(enabled = true) {
  return useQuery({
    queryKey: ["engine-catalog"],
    queryFn: ({ signal }) => fetchEngineCatalog(signal),
    enabled,
    staleTime: 30_000,
  });
}

export function useRoleCatalog(enabled = true, includeVisuals = false) {
  return useQuery({
    queryKey: ["role-catalog", includeVisuals],
    queryFn: ({ signal }) => fetchRoleCatalog(signal, includeVisuals),
    enabled,
    staleTime: 30_000,
  });
}

export function useSyncBootstrap(enabled = true) {
  return useQuery({
    queryKey: ["sync-bootstrap"],
    queryFn: ({ signal }) => fetchSyncBootstrap(signal),
    enabled,
    staleTime: 30_000,
  });
}
