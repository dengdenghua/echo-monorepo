import { DEFAULT_PRIMARY_AGENT_ID } from "@/core/agents/persona-policy";
import { canonicalAgentId } from "@/core/agents/aliases";

export function taskWorkspaceRoute({
  threadId,
  agentId,
  prompt,
  workspacePath,
  artifact,
}: {
  threadId?: string | null;
  agentId?: string | null;
  prompt?: string | null;
  workspacePath?: string | null;
  artifact?: string | null;
} = {}) {
  const params = new URLSearchParams();
  const cleanPrompt = prompt?.trim() ?? "";
  const cleanAgent = agentId?.trim() ?? "";
  const cleanWorkspacePath = workspacePath?.trim() ?? "";
  const cleanArtifact = artifact?.trim() ?? "";
  const existingThread = threadId?.trim();
  if (cleanPrompt && !existingThread) params.set("prompt", cleanPrompt);
  // The default persona is implicit in `/workspace/realtime/new`, so it never
  // needs to ride along as a query param. Compare against the canonical id:
  // callers hand us either the legacy runtime id (`general`) or the already
  // normalized persona (`eve`, via `primaryPersonaAgentIdOrDefault`), and both
  // must collapse to the same bare route.
  if (cleanAgent && canonicalAgentId(cleanAgent) !== DEFAULT_PRIMARY_AGENT_ID) {
    params.set("agent", cleanAgent);
  }
  if (cleanWorkspacePath) params.set("workspace_path", cleanWorkspacePath);
  if (cleanArtifact) params.set("artifact", cleanArtifact);
  const query = params.toString() ? `?${params.toString()}` : "";
  return `/workspace/realtime/${existingThread ? encodeURIComponent(existingThread) : "new"}${query}`;
}

/** An application location is not a task identity until its thread is created. */
export function threadIdForWorkspaceRoute(route: string): string | undefined {
  const match = route
    .split(/[?#]/)[0]
    ?.match(/^\/workspace\/realtime\/([^/]+)$/);
  if (!match?.[1]) return undefined;
  try {
    const id = decodeURIComponent(match[1]);
    return id && id !== "new" ? id : undefined;
  } catch {
    return undefined;
  }
}
