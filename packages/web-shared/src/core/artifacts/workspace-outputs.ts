import { EchoAPIError, apiGet } from "@/core/api/request";

import {
  normalizeWorkspaceArtifactRef,
  parseWorkspaceOutputRef,
  type WorkspaceOutputArea,
  workspaceOutputRef,
} from "./utils";

export interface WorkspaceOutputEntry {
  name: string;
  area: WorkspaceOutputArea;
  relative_path: string;
  path: string;
  size: number;
  modified: number;
  download_url: string;
}

interface WorkspaceOutputsResponse {
  thread_id: string;
  area: WorkspaceOutputArea;
  files: WorkspaceOutputEntry[];
  count: number;
}

const ARTIFACT_AREAS: WorkspaceOutputArea[] = [
  "final",
  "deploy",
  "stages",
  "output",
];

export function isInternalWorkspaceOutput(relativePath: string): boolean {
  const normalized = relativePath.replaceAll("\\", "/").replace(/^\/+/, "");
  const basename = normalized
    .slice(normalized.lastIndexOf("/") + 1)
    .toLowerCase();
  if (
    ["plan.md", "todo.md", "todos.md", "note.md", "notes.md"].includes(basename)
  ) {
    return true;
  }
  if (basename.endsWith(".lock")) return true;
  const lowerPath = normalized.toLowerCase();
  if (
    lowerPath.includes("output/final/") ||
    lowerPath.startsWith("final/") ||
    lowerPath.startsWith("stages/")
  ) {
    return true;
  }
  return /-full\.jsonl$/i.test(basename);
}

export function isInternalArtifactRef(filepath: string): boolean {
  const workspaceOutput = parseWorkspaceOutputRef(filepath);
  return isInternalWorkspaceOutput(workspaceOutput?.relativePath ?? filepath);
}

async function listWorkspaceOutputArea(
  threadId: string,
  area: WorkspaceOutputArea,
  signal?: AbortSignal,
): Promise<WorkspaceOutputEntry[]> {
  let data: WorkspaceOutputsResponse;
  try {
    data = (await apiGet("/api/threads/{thread_id}/outputs", {
      path: { thread_id: threadId },
      query: { area },
      signal,
    })) as WorkspaceOutputsResponse;
  } catch (error) {
    // Any HTTP failure lists nothing for this area.
    if (error instanceof EchoAPIError) return [];
    throw error;
  }
  return data.files ?? [];
}

export function canonicalArtifactKey(
  rawPath: string,
  workDir?: string | null,
): string {
  const workspaceOutput = parseWorkspaceOutputRef(rawPath);
  if (workspaceOutput) {
    return workspaceOutput.relativePath
      .replaceAll("\\", "/")
      .replace(/^\/+/, "")
      .toLowerCase();
  }
  let key = rawPath.trim().replaceAll("\\", "/").replace(/^(?:\.\/)+/, "");
  if (!key) return "";
  const normalizedWorkDir = workDir
    ? workDir.trim().replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase()
    : "";
  if (normalizedWorkDir && key.toLowerCase().startsWith(`${normalizedWorkDir}/`)) {
    key = key.slice(normalizedWorkDir.length + 1);
  }
  key = key
    .replace(/^\/mnt\/user-data\/outputs\//i, "")
    .replace(/^output\/(?:final|stages|deploy|upload)\//i, "")
    .replace(/^output\//i, "")
    .replace(/^\/+/, "");
  return key.toLowerCase();
}

export function dedupeArtifactRefs(
  primary: readonly string[],
  fallback: readonly string[] = [],
  threadId?: string,
): string[] {
  const merged: string[] = [];
  const seenKeys = new Set<string>();
  const seenWorkspaceKeys = new Set<string>();
  for (const rawArtifact of [...primary, ...fallback]) {
    const trimmed = rawArtifact.trim();
    if (!trimmed) continue;
    const normalized = normalizeWorkspaceArtifactRef(trimmed, threadId);
    if (isInternalArtifactRef(normalized)) continue;
    const key = canonicalArtifactKey(normalized);
    if (!key || seenKeys.has(key)) continue;
    const isWorkspaceRef = Boolean(parseWorkspaceOutputRef(normalized));
    if (
      !isWorkspaceRef &&
      seenWorkspaceKeys.size > 0 &&
      Array.from(seenWorkspaceKeys).some((wsKey) => key.endsWith(`/${wsKey}`))
    ) {
      continue;
    }
    seenKeys.add(key);
    if (isWorkspaceRef) seenWorkspaceKeys.add(key);
    merged.push(normalized);
  }
  return merged;
}

export async function listWorkspaceArtifactRefs(
  threadId: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const results = await Promise.allSettled(
    ARTIFACT_AREAS.map((area) =>
      listWorkspaceOutputArea(threadId, area, signal),
    ),
  );
  const refs: string[] = [];
  const seen = new Set<string>();

  for (const result of results) {
    if (result.status !== "fulfilled") continue;
    for (const file of result.value) {
      if (isInternalWorkspaceOutput(file.relative_path)) continue;
      const ref = workspaceOutputRef({
        area: file.area,
        relativePath: file.relative_path,
      });
      const key = file.relative_path
        .replaceAll("\\", "/")
        .replace(/^\/+/, "")
        .toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      refs.push(ref);
    }
  }

  return refs;
}
