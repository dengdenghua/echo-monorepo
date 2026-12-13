import { untypedApi } from "@/core/api/request";
import { getBackendBaseURL } from "@/core/config";

const ORG_DRIVE_REASON = "organization drive endpoints pending OpenAPI snapshot regeneration";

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
    reason: ORG_DRIVE_REASON,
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
      reason: ORG_DRIVE_REASON,
    },
  );
}

export function deleteOrgDriveMount(org_id: string, mount_id: string) {
  return untypedApi.delete<{ ok: boolean; id: string }>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/mounts/${encodeURIComponent(mount_id)}`,
    {
      baseUrl: getBackendBaseURL(),
      reason: ORG_DRIVE_REASON,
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
      reason: ORG_DRIVE_REASON,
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
    reason: ORG_DRIVE_REASON,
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
      reason: ORG_DRIVE_REASON,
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
      reason: ORG_DRIVE_REASON,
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
      reason: ORG_DRIVE_REASON,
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
    permanent?: boolean;
  },
) {
  return untypedApi.delete<{
    ok: boolean;
    path: string;
    trashed?: boolean;
    trash_id?: string;
  }>(`/api/orgs/${encodeURIComponent(org_id)}/drive/files`, {
    baseUrl: getBackendBaseURL(),
    query: {
      drive_id: params.drive_id ?? "builtin",
      space: params.space ?? "shared",
      scope_id: params.scope_id ?? "",
      path: params.path,
      permanent: params.permanent ? "true" : "false",
    },
    reason: ORG_DRIVE_REASON,
  });
}

export interface OrgDriveSearchHit {
  drive_id: string;
  space: OrgDriveSpace;
  scope_id: string;
  rel_path: string;
  file_name: string;
  mime_type: string;
  snippet: string;
  score: number;
  size: number;
  uploaded_by: string;
  updated_at: number;
  local_root?: string | null;
  semantic_score?: number;
  lexical_score?: number;
  match_mode?: "hybrid" | "semantic" | "lexical" | "recent";
  embedding_model?: string;
  org_id?: string;
  org_name?: string;
}

export interface OrgDrivePreview {
  kind: "text" | "image" | "pdf" | "binary";
  name: string;
  path: string;
  mime_type: string;
  size: number;
  sha256?: string;
  editable?: boolean;
  content: string;
  truncated: boolean;
  docx_extracted: boolean;
}

export interface OrgDriveSaveContentResult {
  ok: boolean;
  path: string;
  sha256: string;
  size: number;
  version_id?: string | null;
}

export interface OrgDriveVersionDiff {
  ok: boolean;
  version_id: string;
  version_num: number;
  path: string;
  added_lines: number;
  removed_lines: number;
  diff: string;
}

export interface OrgDriveVersion {
  version_id: string;
  org_id: string;
  drive_id: string;
  space: OrgDriveSpace;
  scope_id: string;
  rel_path: string;
  version_num: number;
  size: number;
  sha256: string;
  uploaded_by: string;
  created_at: number;
}

export interface OrgDriveTrashItem {
  trash_id: string;
  org_id: string;
  drive_id: string;
  space: OrgDriveSpace;
  scope_id: string;
  rel_path: string;
  is_dir: boolean;
  size: number;
  deleted_by: string;
  original_uploader: string;
  deleted_at: number;
}

export interface OrgDriveShare {
  token: string;
  org_id: string;
  drive_id: string;
  space: OrgDriveSpace;
  scope_id: string;
  rel_path: string;
  created_by: string;
  has_password: boolean;
  max_downloads: number;
  download_count: number;
  expires_at: number;
  revoked_at: number;
  expired: boolean;
  revoked: boolean;
  created_at: number;
}

export function searchOrgDrive(
  org_id: string,
  params: {
    q: string;
    space?: string;
    scope_id?: string;
    mode?: "hybrid" | "semantic" | "lexical";
    limit?: number;
  },
) {
  return untypedApi.get<{
    query: string;
    mode?: string;
    hits: OrgDriveSearchHit[];
  }>(`/api/orgs/${encodeURIComponent(org_id)}/drive/search`, {
    baseUrl: getBackendBaseURL(),
    query: {
      q: params.q,
      space: params.space ?? "",
      scope_id: params.scope_id ?? "",
      mode: params.mode ?? "hybrid",
      limit: params.limit ?? 30,
    },
    reason: ORG_DRIVE_REASON,
  });
}

export function searchAllOrgDriveFiles(
  params: {
    q?: string;
    mode?: "hybrid" | "semantic" | "lexical";
    limit?: number;
  } = {},
  signal?: AbortSignal,
) {
  return untypedApi.get<{
    query: string;
    mode?: string;
    hits: OrgDriveSearchHit[];
  }>("/api/org-drive/search-all", {
    baseUrl: getBackendBaseURL(),
    query: {
      q: params.q ?? "",
      mode: params.mode ?? "hybrid",
      limit: params.limit ?? 15,
    },
    signal,
    reason: ORG_DRIVE_REASON,
  });
}

export function reindexOrgDrive(org_id: string) {
  return untypedApi.post<{ ok: boolean; indexed: number }>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/reindex`,
    {
      baseUrl: getBackendBaseURL(),
      reason: ORG_DRIVE_REASON,
    },
  );
}

export function previewOrgDriveFile(
  org_id: string,
  params: {
    drive_id?: string;
    space?: OrgDriveSpace;
    scope_id?: string;
    path: string;
  },
) {
  return untypedApi.get<OrgDrivePreview>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/preview`,
    {
      baseUrl: getBackendBaseURL(),
      query: {
        drive_id: params.drive_id ?? "builtin",
        space: params.space ?? "shared",
        scope_id: params.scope_id ?? "",
        path: params.path,
      },
      reason: ORG_DRIVE_REASON,
    },
  );
}

export function saveOrgDriveContent(
  org_id: string,
  input: {
    drive_id?: string;
    space?: OrgDriveSpace;
    scope_id?: string;
    path: string;
    content: string;
    expected_sha256?: string;
    force?: boolean;
  },
) {
  return untypedApi.put<OrgDriveSaveContentResult>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/content`,
    {
      baseUrl: getBackendBaseURL(),
      body: input,
      reason: ORG_DRIVE_REASON,
    },
  );
}

export function diffOrgDriveVersion(org_id: string, version_id: string) {
  return untypedApi.get<OrgDriveVersionDiff>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/versions/${encodeURIComponent(version_id)}/diff`,
    {
      baseUrl: getBackendBaseURL(),
      reason: ORG_DRIVE_REASON,
    },
  );
}

export function renameOrgDriveFile(
  org_id: string,
  input: {
    drive_id?: string;
    space?: OrgDriveSpace;
    scope_id?: string;
    old_path: string;
    new_path: string;
  },
) {
  return untypedApi.post<{ ok: boolean; old_path: string; new_path: string }>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/rename`,
    {
      baseUrl: getBackendBaseURL(),
      body: input,
      reason: ORG_DRIVE_REASON,
    },
  );
}

export function listOrgDriveVersions(
  org_id: string,
  params: {
    drive_id?: string;
    space?: OrgDriveSpace;
    scope_id?: string;
    path: string;
  },
) {
  return untypedApi.get<{ versions: OrgDriveVersion[] }>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/versions`,
    {
      baseUrl: getBackendBaseURL(),
      query: {
        drive_id: params.drive_id ?? "builtin",
        space: params.space ?? "shared",
        scope_id: params.scope_id ?? "",
        path: params.path,
      },
      reason: ORG_DRIVE_REASON,
    },
  );
}

export function restoreOrgDriveVersion(org_id: string, version_id: string) {
  return untypedApi.post<{ ok: boolean; path: string; restored_version: number }>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/versions/${encodeURIComponent(version_id)}/restore`,
    {
      baseUrl: getBackendBaseURL(),
      reason: ORG_DRIVE_REASON,
    },
  );
}

export function listOrgDriveTrash(org_id: string) {
  return untypedApi.get<{ items: OrgDriveTrashItem[] }>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/trash`,
    {
      baseUrl: getBackendBaseURL(),
      reason: ORG_DRIVE_REASON,
    },
  );
}

export function restoreOrgDriveTrash(org_id: string, trash_id: string) {
  return untypedApi.post<{ ok: boolean; path: string }>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/trash/${encodeURIComponent(trash_id)}/restore`,
    {
      baseUrl: getBackendBaseURL(),
      reason: ORG_DRIVE_REASON,
    },
  );
}

export function purgeOrgDriveTrash(org_id: string, trash_id: string) {
  return untypedApi.delete<{ ok: boolean; trash_id: string }>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/trash/${encodeURIComponent(trash_id)}`,
    {
      baseUrl: getBackendBaseURL(),
      reason: ORG_DRIVE_REASON,
    },
  );
}

export function listOrgDriveShares(org_id: string, path?: string) {
  return untypedApi.get<{ shares: OrgDriveShare[] }>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/shares`,
    {
      baseUrl: getBackendBaseURL(),
      query: path ? { path } : {},
      reason: ORG_DRIVE_REASON,
    },
  );
}

export function createOrgDriveShare(
  org_id: string,
  input: {
    drive_id?: string;
    space?: OrgDriveSpace;
    scope_id?: string;
    path: string;
    ttl_hours?: number;
    password?: string;
    max_downloads?: number;
  },
) {
  return untypedApi.post<{ share: OrgDriveShare }>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/shares`,
    {
      baseUrl: getBackendBaseURL(),
      body: input,
      reason: ORG_DRIVE_REASON,
    },
  );
}

export function revokeOrgDriveShare(org_id: string, token: string) {
  return untypedApi.delete<{ ok: boolean; token: string }>(
    `/api/orgs/${encodeURIComponent(org_id)}/drive/shares/${encodeURIComponent(token)}`,
    {
      baseUrl: getBackendBaseURL(),
      reason: ORG_DRIVE_REASON,
    },
  );
}

export function buildOrgDriveShareUrl(token: string): string {
  const base = getBackendBaseURL().replace(/\/+$/, "");
  return `${base}/api/org-drive/shares/${encodeURIComponent(token)}`;
}
