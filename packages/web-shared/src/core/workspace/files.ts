import { apiGet, apiPost, failureDetail } from "@/core/api/request";
import { isRecord } from "@/core/utils/guards";

export function sharedFilePath(id: string, path: string) {
  return id + ":/" + path.replace(/^\/+/, "");
}

export function leaseExpiry(value: number | string): number {
  return typeof value === "number" ? value * 1000 : Date.parse(value);
}

// A textarea normalizes line endings to LF. Don't rewrite CRLF documents as LF.
export function editedText(original: string, draft: string) {
  if (!original.includes("\r")) return draft;
  const endings = original.match(/\r\n?|\n/g) ?? [];
  let i = 0;
  return draft.replace(/\r\n?|\n/g, () => endings[i++] ?? endings[0] ?? "\n");
}

export const listFiles = (id: string) =>
  apiGet("/api/fs/tree", { query: { path: sharedFilePath(id, ""), depth: 3 } });

export const readText = (id: string, path: string) =>
  apiGet("/api/fs/read", { query: { path: sharedFilePath(id, path) } });

export function requestTakeover(workspaceId: string, leaseId: string) {
  return apiPost("/api/workspaces/{workspace_id}/lease/{lease_id}/takeover", {
    path: { workspace_id: workspaceId, lease_id: leaseId },
  });
}

export function writeText(
  id: string,
  path: string,
  content: string,
  expected: string | null,
  errors: {
    changed: string;
    denied: string;
    failed: string;
    locked: (holder: string, left: number) => string;
  },
) {
  return apiPost("/api/fs/write", {
    body: {
      path: sharedFilePath(id, path),
      content,
      ...(expected === null
        ? { create_only: true }
        : { expected_sha256: expected }),
    },
    errorMessage: (failure) => {
      const detail = failureDetail(failure);
      if (failure.status === 403) return errors.denied;
      if (
        isRecord(detail) &&
        detail.error === "lease_conflict" &&
        typeof detail.holder_id === "string" &&
        (typeof detail.expires_at === "string" ||
          typeof detail.expires_at === "number")
      ) {
        return errors.locked(
          detail.holder_id,
          (leaseExpiry(detail.expires_at) - Date.now()) / 1000,
        );
      }
      if (failure.status === 409) return errors.changed;
      return errors.failed;
    },
  });
}
