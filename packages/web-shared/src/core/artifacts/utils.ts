import { getBackendBaseURL } from "../config";
import type { AgentThread } from "../threads";

export type WorkspaceOutputArea =
  | "output"
  | "stages"
  | "final"
  | "deploy"
  | "upload";

const WORKSPACE_OUTPUT_PREFIX = "workspace-output:";

export function workspaceOutputRef({
  area,
  relativePath,
}: {
  area: WorkspaceOutputArea;
  relativePath: string;
}) {
  return `${WORKSPACE_OUTPUT_PREFIX}${area}:${relativePath.replace(/^\/+/, "")}`;
}

export function parseWorkspaceOutputRef(
  filepath: string,
): { area: WorkspaceOutputArea; relativePath: string } | null {
  if (!filepath.startsWith(WORKSPACE_OUTPUT_PREFIX)) return null;
  const rest = filepath.slice(WORKSPACE_OUTPUT_PREFIX.length);
  const separator = rest.indexOf(":");
  if (separator <= 0) return null;
  const area = rest.slice(0, separator) as WorkspaceOutputArea;
  if (!["output", "stages", "final", "deploy", "upload"].includes(area)) {
    return null;
  }
  const relativePath = rest.slice(separator + 1).replace(/^\/+/, "");
  if (!relativePath) return null;
  return { area, relativePath };
}

const WORKSPACE_OUTPUT_AREAS = [
  "output",
  "stages",
  "final",
  "deploy",
  "upload",
] as const;

const WORKSPACE_RESOURCE_PREFIX = "workspace-file:v1:";

function parseWorkspaceOutputArea(value: string): WorkspaceOutputArea | null {
  return WORKSPACE_OUTPUT_AREAS.find((area) => area === value) ?? null;
}

function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeBase64Url(segment: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) return null;
  const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function isSafeRelativeLocator(value: string): boolean {
  if (!value || value.includes("\\") || value.includes("\0")) return false;
  if (value.startsWith("/")) return false;
  return !value
    .split("/")
    .some((part) => part === "" || part === "." || part === "..");
}

export function workspaceResourceId({
  threadId,
  area,
  relativePath,
}: {
  threadId: string;
  area: WorkspaceOutputArea;
  relativePath: string;
}): string {
  const cleanThread = threadId.trim();
  const cleanPath = relativePath.replace(/^\/+/, "");
  if (!cleanThread || !isSafeRelativeLocator(cleanPath)) {
    throw new Error("invalid workspace file identity");
  }
  return `${WORKSPACE_RESOURCE_PREFIX}${encodeBase64Url(cleanThread)}:${encodeBase64Url(area)}:${encodeBase64Url(cleanPath)}`;
}

export function parseWorkspaceResourceId(value: string): {
  threadId: string;
  area: WorkspaceOutputArea;
  relativePath: string;
} | null {
  if (!value.startsWith(WORKSPACE_RESOURCE_PREFIX)) return null;
  const parts = value.split(":");
  if (parts.length !== 5 || parts[0] !== "workspace-file" || parts[1] !== "v1") {
    return null;
  }
  const threadId = parts[2] ? decodeBase64Url(parts[2]) : null;
  const rawArea = parts[3] ? decodeBase64Url(parts[3]) : null;
  const relativePath = parts[4] ? decodeBase64Url(parts[4]) : null;
  const area = rawArea ? parseWorkspaceOutputArea(rawArea) : null;
  if (
    !threadId ||
    !area ||
    !relativePath ||
    !isSafeRelativeLocator(relativePath)
  ) {
    return null;
  }
  return { threadId, area, relativePath };
}

export function isLocalFilesystemPath(filepath: string): boolean {
  if (parseWorkspaceOutputRef(filepath) || parseWorkspaceResourceId(filepath)) {
    return false;
  }
  return (
    /^[A-Za-z]:[\\/]/.test(filepath) ||
    (filepath.startsWith("/") && !filepath.startsWith("/mnt/"))
  );
}

export function originalFileContentUrl({
  filepath,
  threadId,
  download = false,
}: {
  filepath: string;
  threadId?: string;
  download?: boolean;
}): string {
  const params = new URLSearchParams({ path: filepath });
  if (threadId) params.set("thread_id", threadId);
  if (download) params.set("download", "true");
  return `${getBackendBaseURL()}/api/fs/content?${params.toString()}`;
}

export function urlOfWorkspaceResource({
  resourceId,
  threadId,
  locate = false,
}: {
  resourceId: string;
  threadId: string;
  locate?: boolean;
}): string {
  const params = new URLSearchParams();
  if (locate) params.set("locate", "true");
  const query = params.size ? `?${params.toString()}` : "";
  return `${getBackendBaseURL()}/api/threads/${encodeURIComponent(threadId)}/workspace-files/${encodeURIComponent(resourceId)}${query}`;
}

export function artifactDisplayPath(filepath: string) {
  return parseWorkspaceOutputRef(filepath)?.relativePath ?? filepath;
}

/**
 * Convert a runtime-emitted absolute workspace path into the stable artifact
 * reference understood by the per-thread outputs API.  Tool traces carry
 * absolute paths for auditability, while the preview endpoint intentionally
 * accepts only a scoped relative path.
 */
export function normalizeWorkspaceArtifactRef(
  filepath: string,
  threadId?: string,
) {
  if (!threadId || parseWorkspaceOutputRef(filepath)) return filepath;
  const normalizedPath = filepath
    .replaceAll("\\", "/")
    .replace(/^(?:\.\/)+/, "");
  const relativeOutputMatch = normalizedPath.match(
    /^output\/(final|stages|deploy|upload)\/(.+)$/,
  );
  if (relativeOutputMatch) {
    return workspaceOutputRef({
      area: relativeOutputMatch[1]! as WorkspaceOutputArea,
      relativePath: relativeOutputMatch[2]!,
    });
  }
  const relativeOutputFileMatch = normalizedPath.match(/^output\/(.+)$/);
  if (relativeOutputFileMatch) {
    return workspaceOutputRef({
      area: "output",
      relativePath: relativeOutputFileMatch[1]!,
    });
  }
  const parts = normalizedPath.split("/").filter(Boolean);
  const workspaceIndex = parts.lastIndexOf("workspaces");
  if (workspaceIndex < 0 || parts[workspaceIndex + 1] !== threadId) {
    return filepath;
  }
  const root = workspaceIndex + 2;
  const area = parts[root];
  if (!area) return filepath;

  if (area === "output") {
    const nestedArea = parts[root + 1];
    if (nestedArea === "final" || nestedArea === "stages") {
      const relativePath = parts.slice(root + 2).join("/");
      return relativePath
        ? workspaceOutputRef({ area: nestedArea, relativePath })
        : filepath;
    }
  }
  if (["output", "deploy", "upload"].includes(area)) {
    const relativePath = parts.slice(root + 1).join("/");
    return relativePath
      ? workspaceOutputRef({ area: area as WorkspaceOutputArea, relativePath })
      : filepath;
  }
  return filepath;
}

function encodeArtifactPath(path: string) {
  return path
    .replace(/^\/+/, "")
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
}

export function urlOfArtifact({
  filepath,
  threadId,
  download = false,
  officePreview = false,
  officeFidelityPreview = false,
  isMock = false,
}: {
  filepath: string;
  threadId: string;
  download?: boolean;
  officePreview?: boolean;
  officeFidelityPreview?: boolean;
  isMock?: boolean;
}) {
  const workspaceOutput = parseWorkspaceOutputRef(filepath);
  if (workspaceOutput) {
    const params = new URLSearchParams({ area: workspaceOutput.area });
    if (download) params.set("download", "true");
    if (officePreview) params.set("office_preview", "true");
    if (officeFidelityPreview) params.set("office_fidelity_preview", "true");
    return `${getBackendBaseURL()}/api/threads/${encodeURIComponent(threadId)}/outputs/${encodeArtifactPath(workspaceOutput.relativePath)}?${params.toString()}`;
  }
  if (isMock) {
    const params = new URLSearchParams();
    if (download) params.set("download", "true");
    if (officePreview) params.set("office_preview", "true");
    if (officeFidelityPreview) params.set("office_fidelity_preview", "true");
    const query = params.size ? `?${params.toString()}` : "";
    return `${getBackendBaseURL()}/mock/api/threads/${threadId}/artifacts${filepath}${query}`;
  }
  const params = new URLSearchParams();
  if (download) params.set("download", "true");
  if (officePreview) params.set("office_preview", "true");
  if (officeFidelityPreview) params.set("office_fidelity_preview", "true");
  const query = params.size ? `?${params.toString()}` : "";
  return `${getBackendBaseURL()}/api/threads/${threadId}/artifacts${filepath}${query}`;
}

export function urlOfArtifactRevision({
  filepath,
  threadId,
}: {
  filepath: string;
  threadId: string;
}): string | null {
  const workspaceOutput = parseWorkspaceOutputRef(filepath);
  if (!workspaceOutput) return null;
  const params = new URLSearchParams({ area: workspaceOutput.area });
  return `${getBackendBaseURL()}/api/threads/${encodeURIComponent(threadId)}/output-revisions/${encodeArtifactPath(workspaceOutput.relativePath)}?${params.toString()}`;
}

export function extractArtifactsFromThread(thread: AgentThread) {
  return thread.values.artifacts ?? [];
}

export function resolveArtifactURL(absolutePath: string, threadId: string) {
  return `${getBackendBaseURL()}/api/threads/${threadId}/artifacts${absolutePath}`;
}
