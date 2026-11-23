import { useQuery } from "@tanstack/react-query";

import { untypedApi } from "@/core/api/request";

export const KNOWLEDGE_STATUS_QUERY_KEY = ["storage", "status"] as const;

export interface KnowledgePluginStatus {
  up: boolean;
  installed: boolean;
  enabled: boolean;
  version?: string;
  installed_version?: string | null;
  error?: string | null;
  heartbeat?: boolean;
}

/**
 * Shared lifecycle & heartbeat query for the built-in `knowledge_storage` plugin.
 * Stops background polling whenever the plugin is uninstalled or disabled so an
 * unused feature never spams status requests.
 */
export function useKnowledgeStatus(enabled = true) {
  return useQuery<KnowledgePluginStatus>({
    queryKey: KNOWLEDGE_STATUS_QUERY_KEY,
    queryFn: () =>
      untypedApi.get<KnowledgePluginStatus>("/api/storage/status", {
        reason: "knowledge plugin lifecycle status",
      }),
    enabled,
    staleTime: 5_000,
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.installed && query.state.data?.enabled ? 10_000 : false,
    refetchIntervalInBackground: false,
  });
}
