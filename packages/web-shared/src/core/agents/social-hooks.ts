import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  addMomentComment,
  autoDraftAgentMoment,
  createAgentJournalEntry,
  createAgentMoment,
  deleteAgentJournalEntry,
  deleteAgentMoment,
  getAgentSocialSpace,
  toggleFollowAgent,
  toggleMomentLike,
  updateAgentSocialProfile,
} from "./social-api";

export function useAgentSocialSpace(
  agentId: string | null | undefined,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: ["agent-social", agentId],
    queryFn: ({ signal }) => getAgentSocialSpace(agentId!, { signal }),
    enabled: Boolean(agentId) && (options.enabled ?? true),
    staleTime: 15_000,
    retry: false,
  });
}

export function useUpdateAgentSocialProfile(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      status_text?: string;
      mood?: string;
      signature?: string;
      pinned_tags?: string[];
    }) => updateAgentSocialProfile(agentId, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["agent-social"] });
    },
  });
}

export function useToggleFollowAgent(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => toggleFollowAgent(agentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["agent-social", agentId],
      });
    },
  });
}

export function useCreateAgentMoment(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      content: string;
      mood?: string;
      kind?: string;
      tags?: string[];
      pinned?: boolean;
      author_role?: "agent" | "user";
    }) => createAgentMoment(agentId, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["agent-social"] });
    },
  });
}

export function useAutoDraftAgentMoment(agentId: string) {
  return useMutation({
    mutationFn: () => autoDraftAgentMoment(agentId),
  });
}

export function useToggleMomentLike(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      targetAgentId,
      momentId,
    }: {
      targetAgentId?: string;
      momentId: string;
    }) => toggleMomentLike(targetAgentId || agentId, momentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["agent-social"] });
    },
  });
}

export function useAddMomentComment(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      targetAgentId,
      momentId,
      content,
      asAgentId,
    }: {
      targetAgentId?: string;
      momentId: string;
      content: string;
      asAgentId?: string | null;
    }) =>
      addMomentComment(targetAgentId || agentId, momentId, {
        content,
        as_agent_id: asAgentId ?? null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["agent-social"] });
    },
  });
}

export function useDeleteAgentMoment(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (momentId: string) => deleteAgentMoment(agentId, momentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["agent-social"] });
    },
  });
}

export function useCreateJournalEntry(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      title: string;
      content: string;
      category?: string;
      tags?: string[];
      share_to_moments?: boolean;
    }) => createAgentJournalEntry(agentId, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["agent-social"] });
    },
  });
}

export function useDeleteJournalEntry(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (entryId: string) => deleteAgentJournalEntry(agentId, entryId),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["agent-social", agentId],
      });
    },
  });
}
