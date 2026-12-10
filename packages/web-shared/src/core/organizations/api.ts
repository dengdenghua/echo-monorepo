import { apiDelete, apiGet, apiPost, untypedApi } from "@/core/api/request";
import { getBackendBaseURL } from "@/core/config";
import { isRecord } from "@/core/utils/guards";

export type OrgRole = "owner" | "admin" | "member" | "viewer";
export type OrgMember = {
  member_id: string;
  kind: "human" | "agent";
  role: OrgRole;
  display_name: string;
  department_id?: string | null;
  title?: string;
};
export type Organization = { id: string; name: string; owner_id: string };
export type OrgDepartment = {
  id: string;
  name: string;
  parent_id: string | null;
};
export type OrgChannel = {
  id: string;
  name: string;
  kind: "channel" | "group";
  department_id: string | null;
};
export type OrgDetails = {
  members: OrgMember[];
  departments: OrgDepartment[];
  channels: OrgChannel[];
};

export function isOrgRole(value: unknown): value is OrgRole {
  return (
    value === "owner" ||
    value === "admin" ||
    value === "member" ||
    value === "viewer"
  );
}
function invalid(): never {
  throw new Error("Invalid organization response");
}
function organization(value: unknown): Organization {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    typeof value.owner_id !== "string"
  )
    return invalid();
  return { id: value.id, name: value.name, owner_id: value.owner_id };
}
function member(value: unknown): OrgMember {
  if (
    !isRecord(value) ||
    typeof value.member_id !== "string" ||
    (value.kind !== "human" && value.kind !== "agent") ||
    !isOrgRole(value.role) ||
    typeof value.display_name !== "string"
  )
    return invalid();
  return {
    member_id: value.member_id,
    kind: value.kind,
    role: value.role,
    display_name: value.display_name,
    ...(typeof value.department_id === "string" || value.department_id === null
      ? { department_id: value.department_id }
      : {}),
    ...(typeof value.title === "string" && value.title ? { title: value.title } : {}),
  };
}
function department(value: unknown): OrgDepartment {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    (value.parent_id !== null && typeof value.parent_id !== "string")
  )
    return invalid();
  return { id: value.id, name: value.name, parent_id: value.parent_id };
}
function channel(value: unknown): OrgChannel {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    (value.kind !== "channel" && value.kind !== "group") ||
    (value.department_id !== null && typeof value.department_id !== "string")
  )
    return invalid();
  return {
    id: value.id,
    name: value.name,
    kind: value.kind,
    department_id: value.department_id,
  };
}
function rows<T>(value: unknown, key: string, parse: (row: unknown) => T): T[] {
  if (!isRecord(value)) return invalid();
  const entries = value[key];
  if (!Array.isArray(entries)) return invalid();
  return entries.map(parse);
}

export async function listOrganizations(
  signal?: AbortSignal,
): Promise<Organization[]> {
  return rows(
    await apiGet("/api/orgs", { signal }),
    "organizations",
    organization,
  );
}
export async function getOrgDetails(
  org_id: string,
  signal?: AbortSignal,
): Promise<OrgDetails> {
  const [members, departments, channels] = await Promise.all([
    apiGet("/api/orgs/{org_id}/members", { path: { org_id }, signal }),
    apiGet("/api/orgs/{org_id}/departments", { path: { org_id }, signal }),
    apiGet("/api/orgs/{org_id}/channels", { path: { org_id }, signal }),
  ]);
  return {
    members: rows(members, "members", member),
    departments: rows(departments, "departments", department),
    channels: rows(channels, "channels", channel),
  };
}
export async function createOrganization(
  name: string,
  owner_id: string,
): Promise<Organization> {
  return organization(await apiPost("/api/orgs", { body: { name, owner_id } }));
}
export function saveOrgMember(org_id: string, entry: OrgMember) {
  return apiPost("/api/orgs/{org_id}/members", {
    path: { org_id },
    body: entry,
  });
}
export function removeOrgMember(org_id: string, member_id: string) {
  return apiDelete("/api/orgs/{org_id}/members/{member_id}", {
    path: { org_id, member_id },
  });
}
export function deleteOrganization(org_id: string) {
  return apiDelete("/api/orgs/{org_id}", { path: { org_id } });
}
export function createOrgDepartment(
  org_id: string,
  name: string,
  parent_id: string | null,
) {
  return apiPost("/api/orgs/{org_id}/departments", {
    path: { org_id },
    body: { name, parent_id },
  });
}
export function deleteOrgDepartment(org_id: string, dept_id: string) {
  return apiDelete("/api/orgs/{org_id}/departments/{dept_id}", {
    path: { org_id, dept_id },
  });
}
export function createOrgChannel(
  org_id: string,
  name: string,
  department_id: string | null,
) {
  return apiPost("/api/orgs/{org_id}/channels", {
    path: { org_id },
    body: { name, department_id, kind: "channel" },
  });
}
export type ChannelMember = { member_id: string; role: OrgRole };
export async function listChannelMembers(
  channel_id: string,
  signal?: AbortSignal,
): Promise<ChannelMember[]> {
  return rows(
    await apiGet("/api/channels/{channel_id}/members", {
      path: { channel_id },
      signal,
    }),
    "members",
    (value) => {
      if (
        !isRecord(value) ||
        typeof value.member_id !== "string" ||
        !isOrgRole(value.role)
      )
        return invalid();
      return { member_id: value.member_id, role: value.role };
    },
  );
}
export function saveChannelMember(channel_id: string, entry: ChannelMember) {
  return apiPost("/api/channels/{channel_id}/members", {
    path: { channel_id },
    body: entry,
  });
}
export function removeChannelMember(channel_id: string, member_id: string) {
  return apiDelete("/api/channels/{channel_id}/members/{member_id}", {
    path: { channel_id, member_id },
  });
}
export function deleteOrgChannel(channel_id: string) {
  return apiDelete("/api/channels/{channel_id}", { path: { channel_id } });
}

export interface OrgBlueprint {
  id: string;
  name: string;
  description: string;
  department_count: number;
  channel_count: number;
  agent_count: number;
  departments: string[];
  channels: string[];
}

export interface OrgInvite {
  token: string;
  org_id: string;
  department_id: string | null;
  role: OrgRole;
  created_by: string;
  max_uses: number;
  uses: number;
  expires_at: number;
  revoked: boolean;
  created_at: number;
}

export interface OrgAuditEvent {
  event_id: string;
  event_type: string;
  actor: string;
  org_id: string;
  target: string;
  channel_id?: string;
  timestamp: string;
  detail?: Record<string, unknown>;
}

export interface OrgAuditResponse {
  events: OrgAuditEvent[];
  integrity: {
    ok: boolean;
    count?: number;
    error?: string;
  };
}

const ORG_EXTRA_REASON = "extended organization endpoints pending OpenAPI snapshot regeneration";

export function updateOrganization(org_id: string, name: string) {
  return untypedApi.patch<Organization>(`/api/orgs/${encodeURIComponent(org_id)}`, {
    baseUrl: getBackendBaseURL(),
    body: { name },
    reason: ORG_EXTRA_REASON,
  });
}

export function updateOrgDepartment(
  org_id: string,
  dept_id: string,
  patch: { name?: string; parent_id?: string | null },
) {
  return untypedApi.patch<OrgDepartment>(
    `/api/orgs/${encodeURIComponent(org_id)}/departments/${encodeURIComponent(dept_id)}`,
    {
      baseUrl: getBackendBaseURL(),
      body: patch,
      reason: ORG_EXTRA_REASON,
    },
  );
}

export function updateOrgChannel(
  channel_id: string,
  patch: { name?: string; department_id?: string | null },
) {
  return untypedApi.patch<OrgChannel>(`/api/channels/${encodeURIComponent(channel_id)}`, {
    baseUrl: getBackendBaseURL(),
    body: patch,
    reason: ORG_EXTRA_REASON,
  });
}

export function syncDepartmentToChannel(
  channel_id: string,
  department_id: string,
  role: OrgRole = "member",
) {
  return untypedApi.post<{ added: number; member_ids: string[] }>(
    `/api/channels/${encodeURIComponent(channel_id)}/sync-department`,
    {
      baseUrl: getBackendBaseURL(),
      body: { department_id, role },
      reason: ORG_EXTRA_REASON,
    },
  );
}

export function getOrgAudit(
  org_id: string,
  options?: { limit?: number; eventType?: string; actor?: string },
) {
  return untypedApi.get<OrgAuditResponse>(
    `/api/orgs/${encodeURIComponent(org_id)}/audit`,
    {
      baseUrl: getBackendBaseURL(),
      query: {
        limit: options?.limit ?? 50,
        ...(options?.eventType ? { event_type: options.eventType } : {}),
        ...(options?.actor ? { actor: options.actor } : {}),
      },
      reason: ORG_EXTRA_REASON,
    },
  );
}

export function listOrgBlueprints() {
  return untypedApi.get<{ blueprints: OrgBlueprint[] }>("/api/orgs/blueprints", {
    baseUrl: getBackendBaseURL(),
    reason: ORG_EXTRA_REASON,
  });
}

export function applyOrgBlueprint(
  org_id: string,
  blueprint_id: string,
  agent_ids?: string[],
) {
  return untypedApi.post<{
    blueprint_id: string;
    departments_created: number;
    channels_created: number;
    agents_added: number;
  }>(`/api/orgs/${encodeURIComponent(org_id)}/apply-blueprint`, {
    baseUrl: getBackendBaseURL(),
    body: { blueprint_id, ...(agent_ids ? { agent_ids } : {}) },
    reason: ORG_EXTRA_REASON,
  });
}

export function listOrgInvites(org_id: string) {
  return untypedApi.get<{ invites: OrgInvite[] }>(
    `/api/orgs/${encodeURIComponent(org_id)}/invites`,
    {
      baseUrl: getBackendBaseURL(),
      reason: ORG_EXTRA_REASON,
    },
  );
}

export function createOrgInvite(
  org_id: string,
  payload: {
    role?: OrgRole;
    department_id?: string | null;
    max_uses?: number;
    ttl_hours?: number;
  },
) {
  return untypedApi.post<{ invite: OrgInvite }>(
    `/api/orgs/${encodeURIComponent(org_id)}/invites`,
    {
      baseUrl: getBackendBaseURL(),
      body: payload,
      reason: ORG_EXTRA_REASON,
    },
  );
}

export function revokeOrgInvite(org_id: string, token: string) {
  return untypedApi.delete<{ ok: boolean }>(
    `/api/orgs/${encodeURIComponent(org_id)}/invites/${encodeURIComponent(token)}`,
    {
      baseUrl: getBackendBaseURL(),
      reason: ORG_EXTRA_REASON,
    },
  );
}

export function redeemOrgInvite(token: string) {
  return untypedApi.post<{ organization: Organization; member: OrgMember }>(
    `/api/orgs/invites/${encodeURIComponent(token)}/join`,
    {
      baseUrl: getBackendBaseURL(),
      reason: ORG_EXTRA_REASON,
    },
  );
}

export interface OrgSshBinding {
  id: string;
  org_id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  identity_file: string;
  workspace_path: string;
  department_id: string | null;
  channel_id: string | null;
  is_default: boolean;
  echo_port: number | null;
  last_status: string;
  last_detail: string;
  last_checked_at: number;
  created_by: string;
  created_at: number;
  updated_at: number;
}

export interface CreateOrgSshBindingInput {
  name: string;
  host: string;
  port?: number;
  username?: string;
  identity_file?: string;
  workspace_path?: string;
  department_id?: string | null;
  channel_id?: string | null;
  is_default?: boolean;
  echo_port?: number | null;
}

export function listOrgSshBindings(org_id: string) {
  return untypedApi.get<{ bindings: OrgSshBinding[] }>(
    `/api/orgs/${encodeURIComponent(org_id)}/ssh-bindings`,
    {
      baseUrl: getBackendBaseURL(),
      reason: ORG_EXTRA_REASON,
    },
  );
}

export function createOrgSshBinding(
  org_id: string,
  input: CreateOrgSshBindingInput,
) {
  return untypedApi.post<{ binding: OrgSshBinding }>(
    `/api/orgs/${encodeURIComponent(org_id)}/ssh-bindings`,
    {
      baseUrl: getBackendBaseURL(),
      body: input,
      reason: ORG_EXTRA_REASON,
    },
  );
}

export function updateOrgSshBinding(
  org_id: string,
  binding_id: string,
  input: Partial<CreateOrgSshBindingInput>,
) {
  return untypedApi.patch<{ binding: OrgSshBinding }>(
    `/api/orgs/${encodeURIComponent(org_id)}/ssh-bindings/${encodeURIComponent(binding_id)}`,
    {
      baseUrl: getBackendBaseURL(),
      body: input,
      reason: ORG_EXTRA_REASON,
    },
  );
}

export function deleteOrgSshBinding(org_id: string, binding_id: string) {
  return untypedApi.delete<{ ok: boolean; id: string }>(
    `/api/orgs/${encodeURIComponent(org_id)}/ssh-bindings/${encodeURIComponent(binding_id)}`,
    {
      baseUrl: getBackendBaseURL(),
      reason: ORG_EXTRA_REASON,
    },
  );
}

export function testOrgSshBinding(org_id: string, binding_id: string) {
  return untypedApi.post<{
    ok: boolean;
    status: "ok" | "error";
    detail: string;
    binding: OrgSshBinding;
  }>(
    `/api/orgs/${encodeURIComponent(org_id)}/ssh-bindings/${encodeURIComponent(binding_id)}/test`,
    {
      baseUrl: getBackendBaseURL(),
      reason: ORG_EXTRA_REASON,
    },
  );
}

export function registerOrgSshAsRemote(org_id: string, binding_id: string) {
  return untypedApi.post<{
    ok: boolean;
    backend: Record<string, unknown>;
    binding: OrgSshBinding;
  }>(
    `/api/orgs/${encodeURIComponent(org_id)}/ssh-bindings/${encodeURIComponent(binding_id)}/register-remote`,
    {
      baseUrl: getBackendBaseURL(),
      reason: ORG_EXTRA_REASON,
    },
  );
}

export type OrgDriveSpace = "shared" | "department" | "channel";
export type OrgDriveMountType =
  | "local"
  | "sftp"
  | "s3"
  | "webdav"
  | "smb"
  | "nfs";

export interface OrgDriveMount {
  id: string;
  org_id: string;
  name: string;
  mount_type: OrgDriveMountType;
  mount_target: string;
  mount_options: Record<string, unknown>;
  secrets_set?: string[];
  scope: OrgDriveSpace;
  department_id: string | null;
  channel_id: string | null;
  last_status: string;
  last_detail: string;
  last_checked_at: number;
  created_by: string;
  created_at: number;
  updated_at: number;
}

export interface OrgDriveEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  modified: number;
  uploaded_by: string;
}

export interface CreateOrgDriveMountInput {
  name: string;
  mount_type: OrgDriveMountType;
  mount_target: string;
  mount_options?: Record<string, unknown>;
  scope?: OrgDriveSpace;
  department_id?: string | null;
  channel_id?: string | null;
}

export function listOrgDriveMounts(org_id: string) {
  return untypedApi.get<{
    builtin: {
      id: string;
      name: string;
      mount_type: "local";
      local_root: string;
    };
    mounts: OrgDriveMount[];
  }>(`/api/orgs/${encodeURIComponent(org_id)}/drive/mounts`, {
    baseUrl: getBackendBaseURL(),
    reason: ORG_EXTRA_REASON,
  });
}

export function createOrgDriveMount(
  org_id: string,
  input: CreateOrgDriveMountInput,
) {
  return untypedApi.post<{ mount: OrgDriveMount }>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/mounts`,
    {
      baseUrl: getBackendBaseURL(),
      body: input,
      reason: ORG_EXTRA_REASON,
    },
  );
}

export function deleteOrgDriveMount(org_id: string, mount_id: string) {
  return untypedApi.delete<{ ok: boolean; id: string }>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/mounts/${encodeURIComponent(mount_id)}`,
    {
      baseUrl: getBackendBaseURL(),
      reason: ORG_EXTRA_REASON,
    },
  );
}

export function testOrgDriveMount(org_id: string, mount_id: string) {
  return untypedApi.post<{
    ok: boolean;
    status: "ok" | "error";
    detail: string;
    mount: OrgDriveMount;
  }>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/mounts/${encodeURIComponent(mount_id)}/test`,
    {
      baseUrl: getBackendBaseURL(),
      reason: ORG_EXTRA_REASON,
    },
  );
}

export function listOrgDriveFiles(
  org_id: string,
  params: {
    drive_id?: string;
    space?: OrgDriveSpace;
    scope_id?: string;
    path?: string;
    q?: string;
  } = {},
) {
  return untypedApi.get<{
    drive_id: string;
    space: OrgDriveSpace;
    scope_id: string;
    path: string;
    local_root: string | null;
    entries: OrgDriveEntry[];
  }>(`/api/orgs/${encodeURIComponent(org_id)}/drive/files`, {
    baseUrl: getBackendBaseURL(),
    query: {
      drive_id: params.drive_id ?? "builtin",
      space: params.space ?? "shared",
      scope_id: params.scope_id ?? "",
      path: params.path ?? "",
      q: params.q ?? "",
    },
    reason: ORG_EXTRA_REASON,
  });
}

export function createOrgDriveFolder(
  org_id: string,
  input: {
    drive_id?: string;
    space?: OrgDriveSpace;
    scope_id?: string;
    path: string;
  },
) {
  return untypedApi.post<{ ok: boolean; path: string }>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/folders`,
    {
      baseUrl: getBackendBaseURL(),
      body: input,
      reason: ORG_EXTRA_REASON,
    },
  );
}

export function uploadOrgDriveFile(
  org_id: string,
  input: {
    file: File;
    drive_id?: string;
    space?: OrgDriveSpace;
    scope_id?: string;
    path?: string;
  },
) {
  const form = new FormData();
  form.append("file", input.file);
  form.append("drive_id", input.drive_id ?? "builtin");
  form.append("space", input.space ?? "shared");
  form.append("scope_id", input.scope_id ?? "");
  form.append("path", input.path ?? "");
  return untypedApi.post<{ ok: boolean; file: Record<string, unknown> }>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/upload`,
    {
      baseUrl: getBackendBaseURL(),
      body: form,
      reason: ORG_EXTRA_REASON,
    },
  );
}

export async function downloadOrgDriveFile(
  org_id: string,
  params: {
    drive_id?: string;
    space?: OrgDriveSpace;
    scope_id?: string;
    path: string;
  },
): Promise<Blob> {
  const res = await untypedApi.fetch(
    "get",
    `/api/orgs/${encodeURIComponent(org_id)}/drive/download`,
    {
      baseUrl: getBackendBaseURL(),
      query: {
        drive_id: params.drive_id ?? "builtin",
        space: params.space ?? "shared",
        scope_id: params.scope_id ?? "",
        path: params.path,
      },
      reason: ORG_EXTRA_REASON,
    },
  );
  return res.blob();
}

export function deleteOrgDriveFile(
  org_id: string,
  params: {
    drive_id?: string;
    space?: OrgDriveSpace;
    scope_id?: string;
    path: string;
  },
) {
  return untypedApi.delete<{ ok: boolean; path: string }>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/files`,
    {
      baseUrl: getBackendBaseURL(),
      query: {
        drive_id: params.drive_id ?? "builtin",
        space: params.space ?? "shared",
        scope_id: params.scope_id ?? "",
        path: params.path,
      },
      reason: ORG_EXTRA_REASON,
    },
  );
}
