import { canonicalAgentId } from "@/core/agents/aliases";
import { builtinPersonaDisplayName } from "@/core/agents/persona-display";
import type { LiveToolEvent } from "../live-tool-timeline";
import type { ChatCollaborationRosterEntry } from "./task-collaborator-control";

export type RosterMemberLiveStatus = "running" | "waiting" | "error" | "done";

function resolveNextMemberStatus(
  current: RosterMemberLiveStatus | undefined,
  event: LiveToolEvent,
): RosterMemberLiveStatus {
  if (event.lifecycle === "finished") {
    return event.status === "error" ? "error" : "done";
  }
  if (event.lifecycle === "spawned") {
    return "running";
  }
  if (event.status === "waiting_approval") return "waiting";
  if (event.status === "running") return "running";
  if (event.status === "error") return "error";
  return current ?? "done";
}

/** Display projection only: summoned workers do not change saved team membership. */
export function executionRoster(
  roster: ChatCollaborationRosterEntry[],
  events: LiveToolEvent[],
  profiles: { name: string; display_name?: string | null; avatar_url?: string | null; icon?: string | null }[],
) {
  const members = new Map(roster.map(member => [canonicalAgentId(member.agent_id), member]));
  const focusIds = new Map<string, string>();
  const statusById = new Map<string, RosterMemberLiveStatus>();
  for (const event of events) {
    if (!event.lifecycle && !event.subAgentRole && !event.subagentCodename) continue;
    const rawId = event.agentId ?? event.subagentCodename ?? event.subAgentRole;
    if (!rawId) continue;
    const id = canonicalAgentId(rawId);
    focusIds.set(id, rawId);
    statusById.set(id, resolveNextMemberStatus(statusById.get(id), event));
    const profile = profiles.find(p => canonicalAgentId(p.name) === id);
    const isRegistered = Boolean(profile || builtinPersonaDisplayName(id));
    const inferredVirtualRole = !isRegistered
      ? [event.subAgentRole, rawId, event.subagentCodename]
          .filter(Boolean)
          .join(" ") || "virtual"
      : undefined;
    const existing = members.get(id);
    if (existing) {
      let next = existing;
      if (!existing.avatar_url) {
        const resolvedAvatar =
          profile?.avatar_url ??
          event.subagentAvatarUrl ??
          (builtinPersonaDisplayName(id) ? `/api/agents/${encodeURIComponent(id)}/avatar` : null);
        if (resolvedAvatar) {
          next = { ...next, avatar_url: resolvedAvatar };
        }
      }
      if (inferredVirtualRole && !next.virtualRole) {
        next = { ...next, virtualRole: inferredVirtualRole };
      }
      if (next !== existing) {
        members.set(id, next);
      }
      continue;
    }
    members.set(id, {
      agent_id: id,
      name: id,
      display_name: profile?.display_name ?? builtinPersonaDisplayName(id) ?? event.subagentCodename ?? event.agentName ?? id,
      avatar_url: profile?.avatar_url ?? event.subagentAvatarUrl ?? (builtinPersonaDisplayName(id) ? `/api/agents/${encodeURIComponent(id)}/avatar` : null),
      icon: profile?.icon ?? event.subagentAvatar,
      role: "member",
      ...(inferredVirtualRole ? { virtualRole: inferredVirtualRole } : {}),
    });
  }
  return { members: [...members.values()], focusIds, statusById };
}
