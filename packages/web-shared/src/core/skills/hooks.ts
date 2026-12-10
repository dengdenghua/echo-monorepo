import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { currentActorId } from "@/core/auth/api";

import { enableMarketSkill, enableSkill } from "./api";

import { loadSkills } from ".";

function safeCurrentActorId(): string {
  return typeof currentActorId === "function" ? currentActorId() : "anonymous";
}

export function skillsQueryKey(actor = safeCurrentActorId()) {
  return ["skills", actor] as const;
}

export function useSkills(options?: { enabled?: boolean }) {
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: skillsQueryKey(),
    queryFn: () => loadSkills(),
    enabled: options?.enabled ?? true,
  });
  return { skills: data ?? [], isLoading, isFetching, error, refetch };
}

export function useEnableSkill() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      skillName,
      enabled,
    }: {
      skillName: string;
      enabled: boolean;
    }) => {
      await enableSkill(skillName, enabled);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: skillsQueryKey() });
    },
  });
}

export function useEnableMarketSkill() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (skillName: string) => {
      await enableMarketSkill(skillName);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: skillsQueryKey() });
    },
  });
}
