import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  fetchCloudInstalled,
  fetchCloudSkills,
  type CloudInstalledStatus,
  type CloudSkillItem,
  type CloudSkillsResponse,
  type UnifiedAsset,
} from "@/core/agents/agent-world-api";

import { loadFallbackLocalSkills, normalizeSkillName } from "./cloud-skills-data";

export const CLOUD_SKILLS_QUERY_KEY = ["hub", "cloud-skills"] as const;
export const CLOUD_INSTALLED_SKILLS_QUERY_KEY = [
  "hub",
  "cloud-installed-skills",
] as const;

interface InstalledSkillsSnapshot {
  ok: boolean;
  names: string[];
  states: NonNullable<CloudInstalledStatus["skill_states"]>;
  users: CloudInstalledStatus["skill_users"];
  local: UnifiedAsset[];
}

interface CloudSkillsCatalogPayload {
  items: CloudSkillItem[];
  curatedHiddenSkills: string[];
}

export function useCloudSkillsCatalog(
  searchQuery: string,
  options: { includeExternal?: boolean } = {},
) {
  const queryClient = useQueryClient();
  const includeExternal = options.includeExternal ?? false;
  const trimmed = searchQuery.trim();
  const [debouncedQuery, setDebouncedQuery] = useState(trimmed);

  useEffect(() => {
    if (!trimmed) {
      setDebouncedQuery("");
      return;
    }
    const timer = window.setTimeout(() => setDebouncedQuery(trimmed), 350);
    return () => window.clearTimeout(timer);
  }, [trimmed]);

  const cloudQuery = useQuery<CloudSkillsCatalogPayload>({
    queryKey: [...CLOUD_SKILLS_QUERY_KEY, includeExternal ? "all" : "echo"],
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const result = await fetchCloudSkills({
        source: includeExternal ? undefined : "echo",
        limit: 500,
      });
      return {
        items: result?.items ?? [],
        curatedHiddenSkills: result?.meta?.curated_hidden_skills ?? [],
      };
    },
  });

  const installedQuery = useQuery<InstalledSkillsSnapshot>({
    queryKey: CLOUD_INSTALLED_SKILLS_QUERY_KEY,
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      try {
        const result = await fetchCloudInstalled({ scope: "skills", signal });
        if (!result || !Array.isArray(result.skills)) {
          return {
            ok: false,
            names: [],
            states: {},
            users: undefined,
            local: await loadFallbackLocalSkills(),
          };
        }
        return {
          ok: true,
          names: result.skills.map(normalizeSkillName),
          states: result.skill_states ?? {},
          users: result.skill_users,
          local: result.local_skills ?? (await loadFallbackLocalSkills()),
        };
      } catch {
        return {
          ok: false,
          names: [],
          states: {},
          users: undefined,
          local: await loadFallbackLocalSkills(),
        };
      }
    },
  });

  const externalQuery = useQuery<{
    items: CloudSkillItem[];
    sources: NonNullable<CloudSkillsResponse["meta"]>["sources"];
  }>({
    queryKey: ["hub", "external-skills", debouncedQuery],
    enabled: includeExternal,
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) => {
      try {
        const result = await fetchCloudSkills({
          source: "external",
          search: debouncedQuery,
          limit: 500,
          signal,
        });
        return {
          items: result?.items ?? [],
          sources: result?.meta?.sources ?? [],
        };
      } catch {
        return {
          items: [],
          sources: [{ source: "external", state: "unavailable", count: 0 }],
        };
      }
    },
  });

  const refetchAll = useCallback(async () => {
    await Promise.all([cloudQuery.refetch(), installedQuery.refetch()]);
  }, [cloudQuery, installedQuery]);

  const markInstalled = useCallback(
    (name: string, status: CloudInstalledStatus | null) => {
      const normalized = normalizeSkillName(name);
      queryClient.setQueryData<InstalledSkillsSnapshot>(
        CLOUD_INSTALLED_SKILLS_QUERY_KEY,
        (current) => {
          const base = current ?? {
            ok: true,
            names: [],
            states: {},
            users: undefined,
            local: [],
          };
          const names = base.names.includes(normalized)
            ? base.names
            : [...base.names, normalized];
          return {
            ...base,
            names,
            states: status?.skill_states ?? base.states,
            users: status?.skill_users ?? base.users,
          };
        },
      );
    },
    [queryClient],
  );

  const installedNames = useMemo(
    () => new Set(installedQuery.data?.names ?? []),
    [installedQuery.data?.names],
  );

  return {
    cloudSkills: cloudQuery.data?.items ?? [],
    curatedHiddenSkills: cloudQuery.data?.curatedHiddenSkills ?? [],
    externalSkills: includeExternal ? (externalQuery.data?.items ?? []) : [],
    externalLoading:
      includeExternal && (externalQuery.isPending || externalQuery.isFetching),
    sourceStates: includeExternal ? (externalQuery.data?.sources ?? []) : [],
    localSkills: installedQuery.data?.local ?? [],
    installedNames,
    skillStates: installedQuery.data?.states ?? {},
    skillUsers: installedQuery.data?.users,
    loading: cloudQuery.isPending,
    installedPending: installedQuery.isPending,
    installedError: !installedQuery.isPending && installedQuery.data?.ok === false,
    cloudError: cloudQuery.error
      ? cloudQuery.error instanceof Error
        ? cloudQuery.error.message
        : String(cloudQuery.error)
      : null,
    load: refetchAll,
    markInstalled,
  };
}
