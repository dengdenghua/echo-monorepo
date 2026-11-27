import {
  apiDelete,
  apiGet,
  apiPost,
  apiPut,
  failureDetail,
  type ApiFailure,
} from "@/core/api/request";

export type AgentSocialMood =
  | "focused"
  | "chill"
  | "inspired"
  | "busy"
  | "resting"
  | "celebrating";

export interface AgentSocialProfile {
  status_text: string;
  mood: AgentSocialMood | string;
  signature: string;
  pinned_tags: string[];
  followers_count: number;
  following_by_me: boolean;
  updated_at: string;
}

export interface AgentSocialMetrics {
  followers_count: number;
  moments_count: number;
  journal_count: number;
  diary_count: number;
  equipped_skills_count: number;
  sessions_count: number;
  turns_total: number;
  success_rate: number | null;
  avg_rounds: number;
}

export interface AgentSocialComment {
  id: string;
  author_id: string;
  author_name: string;
  author_role: "agent" | "user" | string;
  author_avatar?: string | null;
  content: string;
  created_at: string;
}

export interface AgentSocialMoment {
  id: string;
  agent_id: string;
  author_id: string;
  author_name: string;
  author_role: "agent" | "user" | string;
  author_avatar?: string | null;
  kind: "moment" | "milestone" | "collab" | string;
  mood: AgentSocialMood | string;
  content: string;
  tags: string[];
  pinned: boolean;
  likes_count: number;
  liked_by_me: boolean;
  comments_count: number;
  comments: AgentSocialComment[];
  source: string;
  created_at: string;
}

export interface AgentGrowthJournalEntry {
  id: string;
  agent_id: string;
  category:
    | "reflection"
    | "milestone"
    | "skill_gain"
    | "collab_note"
    | "diary"
    | "task_trace"
    | string;
  title: string;
  content: string;
  tags: string[];
  source: "manual" | "diary" | "turn_score" | string;
  readonly: boolean;
  linked_moment_id?: string | null;
  created_at: string;
}

export interface AgentPeerLink {
  agent_id: string;
  display_name: string;
  avatar_url?: string | null;
  relation: string;
  epithet?: string;
  mood: string;
}

export interface AgentSocialSpace {
  agent_id: string;
  profile: AgentSocialProfile;
  metrics: AgentSocialMetrics;
  moments: AgentSocialMoment[];
  circle_moments: AgentSocialMoment[];
  journal: AgentGrowthJournalEntry[];
  peers: AgentPeerLink[];
}

export interface AutoDraftMomentResult {
  content: string;
  mood: AgentSocialMood | string;
  tags: string[];
}

function detailOr(label: string) {
  return (failure: ApiFailure): string => {
    const detail = failureDetail(failure);
    return detail === undefined || detail === null
      ? `${label}: ${failure.statusText}`
      : String(detail);
  };
}

export async function getAgentSocialSpace(
  agentId: string,
  opts?: { signal?: AbortSignal },
): Promise<AgentSocialSpace> {
  return (await apiGet("/api/agents/{agent_id}/social", {
    path: { agent_id: agentId },
    cache: "no-store",
    signal: opts?.signal,
    errorMessage: detailOr("Failed to load agent social space"),
  })) as AgentSocialSpace;
}

export async function updateAgentSocialProfile(
  agentId: string,
  body: {
    status_text?: string;
    mood?: string;
    signature?: string;
    pinned_tags?: string[];
  },
): Promise<AgentSocialProfile> {
  return (await apiPut("/api/agents/{agent_id}/social/profile", {
    path: { agent_id: agentId },
    body,
    errorMessage: detailOr("Failed to update social profile"),
  })) as AgentSocialProfile;
}

export async function toggleFollowAgent(
  agentId: string,
): Promise<{ following_by_me: boolean; followers_count: number }> {
  return (await apiPost("/api/agents/{agent_id}/social/follow", {
    path: { agent_id: agentId },
    errorMessage: detailOr("Failed to update follow state"),
  })) as { following_by_me: boolean; followers_count: number };
}

export async function createAgentMoment(
  agentId: string,
  body: {
    content: string;
    mood?: string;
    kind?: string;
    tags?: string[];
    pinned?: boolean;
    author_role?: "agent" | "user";
  },
): Promise<AgentSocialMoment> {
  return (await apiPost("/api/agents/{agent_id}/social/moments", {
    path: { agent_id: agentId },
    body,
    errorMessage: detailOr("Failed to publish moment"),
  })) as AgentSocialMoment;
}

export async function autoDraftAgentMoment(
  agentId: string,
): Promise<AutoDraftMomentResult> {
  return (await apiPost("/api/agents/{agent_id}/social/moments/auto-draft", {
    path: { agent_id: agentId },
    errorMessage: detailOr("Failed to draft moment"),
  })) as AutoDraftMomentResult;
}

export async function toggleMomentLike(
  agentId: string,
  momentId: string,
): Promise<{ id: string; liked_by_me: boolean; likes_count: number }> {
  return (await apiPost("/api/agents/{agent_id}/social/moments/{moment_id}/like", {
    path: { agent_id: agentId, moment_id: momentId },
    errorMessage: detailOr("Failed to toggle like"),
  })) as {
    id: string;
    liked_by_me: boolean;
    likes_count: number;
  };
}

export async function addMomentComment(
  agentId: string,
  momentId: string,
  body: { content: string; as_agent_id?: string | null },
): Promise<AgentSocialComment> {
  return (await apiPost(
    "/api/agents/{agent_id}/social/moments/{moment_id}/comments",
    {
      path: { agent_id: agentId, moment_id: momentId },
      body,
      errorMessage: detailOr("Failed to post comment"),
    },
  )) as AgentSocialComment;
}

export async function deleteAgentMoment(
  agentId: string,
  momentId: string,
): Promise<{ deleted: boolean; id: string }> {
  return (await apiDelete("/api/agents/{agent_id}/social/moments/{moment_id}", {
    path: { agent_id: agentId, moment_id: momentId },
    errorMessage: detailOr("Failed to delete moment"),
  })) as { deleted: boolean; id: string };
}

export async function createAgentJournalEntry(
  agentId: string,
  body: {
    title: string;
    content: string;
    category?: string;
    tags?: string[];
    share_to_moments?: boolean;
  },
): Promise<{
  entry: AgentGrowthJournalEntry;
  moment: AgentSocialMoment | null;
}> {
  return (await apiPost("/api/agents/{agent_id}/social/journal", {
    path: { agent_id: agentId },
    body,
    errorMessage: detailOr("Failed to save journal entry"),
  })) as {
    entry: AgentGrowthJournalEntry;
    moment: AgentSocialMoment | null;
  };
}

export async function deleteAgentJournalEntry(
  agentId: string,
  entryId: string,
): Promise<{ deleted: boolean; id: string }> {
  return (await apiDelete("/api/agents/{agent_id}/social/journal/{entry_id}", {
    path: { agent_id: agentId, entry_id: entryId },
    errorMessage: detailOr("Failed to delete journal entry"),
  })) as { deleted: boolean; id: string };
}
