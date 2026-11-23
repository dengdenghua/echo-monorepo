import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";

import type { RuntimePluginStatus } from "@/core/agents/agent-world-api";
import {
  loadWorkbenchAvailabilitySnapshot,
  syncWorkbenchAvailability,
} from "./availability";

export const WORKBENCH_PACKAGES_QUERY_KEY = [
  "hub",
  "workbench-packages",
] as const;

export function useWorkbenchPackages(enabled = true) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: WORKBENCH_PACKAGES_QUERY_KEY,
    enabled,
    staleTime: 30_000,
    queryFn: async () => {
      const snapshot = await loadWorkbenchAvailabilitySnapshot();
      await syncWorkbenchAvailability(snapshot);
      return snapshot;
    },
  });

  const installedSet = useMemo(
    () => new Set(query.data?.installed.plugins ?? []),
    [query.data],
  );
  const packageStatuses = useMemo(
    () =>
      new Map<string, RuntimePluginStatus>(
        Object.entries(query.data?.installed.plugin_states ?? {}),
      ),
    [query.data],
  );
  const runtimeStatuses = useMemo(
    () =>
      new Map<string, RuntimePluginStatus>(query.data?.runtimeStatuses ?? []),
    [query.data],
  );

  return {
    installedSet,
    packageStatuses,
    runtimeStatuses,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
    invalidate: () =>
      queryClient.invalidateQueries({ queryKey: WORKBENCH_PACKAGES_QUERY_KEY }),
  };
}
