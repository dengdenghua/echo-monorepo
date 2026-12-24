import { untypedApi } from "@/core/api/request";
import {
  isRecord,
  isNumber,
  isString,
  isUnknownArray,
} from "@/core/utils/guards";
import type { MemoryDomain, MemoryFactPermissions } from "./types";

const REASON = "P0 Echo Identity and 3D memory consent routes not yet in OpenAPI snapshot";

export interface EchoIdentityPerson {
  person_id: string;
  display_name: string;
  handle: string;
  role_type: string;
  status: string;
}

export interface EchoIdentitySpace {
  space_id: string;
  name: string;
  kind: string;
  owner_person_id: string;
}

export interface EchoIdentityBinding {
  binding_id: string;
  binding_type: string;
  external_id: string;
  issuer: string;
  label: string;
}

export interface EchoIdentityMeResponse {
  person: EchoIdentityPerson;
  spaces: EchoIdentitySpace[];
  bindings: EchoIdentityBinding[];
  active_space_ids: string[];
  roles: string[];
}

export interface MemoryDomainsSummary {
  domains: Record<MemoryDomain, number>;
  total: number;
  revoked_count: number;
}

function readString(obj: Record<string, unknown>, key: string): string {
  const val = obj[key];
  return isString(val) ? val : "";
}

function readNumber(obj: Record<string, unknown>, key: string): number {
  const val = obj[key];
  return isNumber(val) ? val : 0;
}

function parseIdentityMe(raw: unknown): EchoIdentityMeResponse | null {
  if (!isRecord(raw) || !isRecord(raw.person)) return null;
  const p = raw.person;
  const personId = readString(p, "person_id");
  if (!personId) return null;

  const spaces: EchoIdentitySpace[] = [];
  if (isUnknownArray(raw.spaces)) {
    for (const item of raw.spaces) {
      if (isRecord(item) && readString(item, "space_id")) {
        spaces.push({
          space_id: readString(item, "space_id"),
          name: readString(item, "name"),
          kind: readString(item, "kind") || "personal",
          owner_person_id: readString(item, "owner_person_id"),
        });
      }
    }
  }

  const bindings: EchoIdentityBinding[] = [];
  if (isUnknownArray(raw.bindings)) {
    for (const item of raw.bindings) {
      if (isRecord(item) && readString(item, "binding_id")) {
        bindings.push({
          binding_id: readString(item, "binding_id"),
          binding_type: readString(item, "binding_type"),
          external_id: readString(item, "external_id"),
          issuer: readString(item, "issuer"),
          label: readString(item, "label"),
        });
      }
    }
  }

  const activeSpaceIds: string[] = [];
  if (isUnknownArray(raw.active_space_ids)) {
    for (const item of raw.active_space_ids) {
      if (isString(item)) activeSpaceIds.push(item);
    }
  }

  const roles: string[] = [];
  if (isUnknownArray(raw.roles)) {
    for (const item of raw.roles) {
      if (isString(item)) roles.push(item);
    }
  }

  return {
    person: {
      person_id: personId,
      display_name: readString(p, "display_name") || personId,
      handle: readString(p, "handle"),
      role_type: readString(p, "role_type") || "adult",
      status: readString(p, "status") || "active",
    },
    spaces,
    bindings,
    active_space_ids: activeSpaceIds,
    roles,
  };
}

function parseDomainsSummary(raw: unknown): MemoryDomainsSummary | null {
  if (!isRecord(raw) || !isRecord(raw.domains)) return null;
  const d = raw.domains;
  return {
    domains: {
      identity: readNumber(d, "identity"),
      preference: readNumber(d, "preference"),
      relationship: readNumber(d, "relationship"),
      event: readNumber(d, "event"),
      project: readNumber(d, "project"),
      goal: readNumber(d, "goal"),
    },
    total: readNumber(raw, "total"),
    revoked_count: readNumber(raw, "revoked_count"),
  };
}

export async function fetchEchoIdentityMe(): Promise<EchoIdentityMeResponse | null> {
  try {
    const raw = await untypedApi.get<unknown>("/api/identity/me", { reason: REASON });
    return parseIdentityMe(raw);
  } catch {
    return null;
  }
}

export async function exportPortableIdentity(): Promise<Record<string, unknown> | null> {
  try {
    const raw = await untypedApi.get<unknown>("/api/identity/me/export", { reason: REASON });
    return isRecord(raw) ? raw : null;
  } catch {
    return null;
  }
}

export async function fetchMemoryDomains(): Promise<MemoryDomainsSummary | null> {
  try {
    const raw = await untypedApi.get<unknown>("/api/memory/domains", { reason: REASON });
    return parseDomainsSummary(raw);
  } catch {
    return null;
  }
}

export async function updateFactPermissions(
  factId: string,
  permissions: Partial<MemoryFactPermissions>,
): Promise<boolean> {
  try {
    await untypedApi.post<unknown>(
      `/api/memory/facts/${encodeURIComponent(factId)}/permissions`,
      { body: { permissions }, reason: REASON },
    );
    return true;
  } catch {
    return false;
  }
}

export async function correctMemoryFact(
  factId: string,
  content: string,
  reason = "",
): Promise<boolean> {
  try {
    await untypedApi.post<unknown>(
      `/api/memory/facts/${encodeURIComponent(factId)}/correct`,
      { body: { content, reason }, reason: REASON },
    );
    return true;
  } catch {
    return false;
  }
}
