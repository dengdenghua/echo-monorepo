import { objectLike } from "@/core/utils/guards";
import { authHeaders } from "@/core/auth/api";
import { databaseFileRoute } from "@/core/storage/file-location";
import { ArtifactLoadError } from "./loader";
import {
  normalizeWorkspaceArtifactRef,
  parseWorkspaceOutputRef,
  parseWorkspaceResourceId,
  urlOfWorkspaceResource,
  workspaceOutputRef,
  workspaceResourceId,
} from "./utils";

export function canLocateArtifact(
  filepath: string,
  threadId?: string,
): boolean {
  const resource = parseWorkspaceResourceId(filepath);
  if (resource) {
    return !threadId || resource.threadId === threadId;
  }
  const normalized = normalizeWorkspaceArtifactRef(filepath, threadId);
  return Boolean(
    parseWorkspaceOutputRef(normalized) || databaseFileRoute(filepath, ""),
  );
}

export async function locateArtifactRoute(
  filepath: string,
  threadId: string,
): Promise<string> {
  const parsedResource = parseWorkspaceResourceId(filepath);
  let normalized: string;
  let resourceId: string;
  if (parsedResource) {
    if (parsedResource.threadId !== threadId) {
      throw new Error("此文件尚未提供可定位的本地路径。");
    }
    normalized = workspaceOutputRef({
      area: parsedResource.area,
      relativePath: parsedResource.relativePath,
    });
    resourceId = filepath;
  } else {
    normalized = normalizeWorkspaceArtifactRef(filepath, threadId);
    const output = parseWorkspaceOutputRef(normalized);
    if (!output) {
      const route = databaseFileRoute(filepath, threadId, filepath);
      if (!route) throw new Error("此文件尚未提供可定位的本地路径。");
      return route;
    }
    resourceId = workspaceResourceId({
      threadId,
      area: output.area,
      relativePath: output.relativePath,
    });
  }
  const url = urlOfWorkspaceResource({
    resourceId,
    threadId,
    locate: true,
  });
  const response = await fetch(url, {
    headers: authHeaders(),
    cache: "no-store",
  });
  if (!response.ok)
    throw new ArtifactLoadError(response.status, "无法定位文件");
  const body = objectLike(await response.json()) ?? {};
  const route =
    typeof body.path === "string" && body.thread_id === threadId
      ? databaseFileRoute(
          body.path,
          threadId,
          normalized,
          typeof body.resource_id === "string" ? body.resource_id : null,
        )
      : null;
  if (!route) throw new Error("服务未提供有效的文件位置。");
  return route;
}
