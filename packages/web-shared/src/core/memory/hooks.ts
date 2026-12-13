import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  clearMemory,
  createMemoryFact,
  deleteMemoryFact,
  getMemoryConfig,
  getMemoryAssetTrace,
  importMemory,
  listMemoryAssets,
  loadMemory,
  searchMemory,
  updateMemoryConfig,
  updateMemoryFact,
} from "./api";
import { useAssistantScope } from "../assistant/scope";
import { currentActorId, getAuthSessionRevision } from "../auth/api";
import { getBackendBaseURL } from "../config";
import type {
  MemoryAssetQuery,
  MemoryConfigPatch,
  MemoryFactInput,
  MemoryFactPatchInput,
  MemorySearchResult,
  UserMemory,
} from "./types";

export function memoryAssetsQueryKey(
  query: MemoryAssetQuery,
  actor = currentActorId(),
) {
  return ["memory-assets", actor, query] as const;
}

export function memoryAssetTraceQueryKey(
  assetId: string | null,
  actor = currentActorId(),
) {
  return ["memory-asset-trace", actor, assetId] as const;
}

export function memorySearchQueryKey(
  query: string,
  limit: number,
  actor = currentActorId(),
) {
  return ["memory-search", actor, query, limit] as const;
}

export function memoryQueryKey(actor = currentActorId()) {
  return ["memory", actor] as const;
}

export function memoryConfigQueryKey(actor = currentActorId()) {
  return ["memory-config", actor] as const;
}

// Every personal cache is scoped to the selected host and the signed-in actor.
// Invalidate derived views as well, including inactive search and briefing caches.
function useMemoryWrite<T, Result>(
  resource: string,
  write: (input: T) => Promise<Result>,
) {
  const client = useQueryClient();
  const { queryKey, available, baseURL } = useAssistantScope(resource);
  const revision = getAuthSessionRevision();
  return useMutation({
    mutationKey: queryKey,
    // A queued offline mutation must never be replayed under a different login.
    networkMode: "always",
    retry: false,
    onMutate: () => queryKey,
    mutationFn: (input: T) => {
      if (
        !available ||
        baseURL !== getBackendBaseURL() ||
        revision !== getAuthSessionRevision()
      ) {
        throw new Error("Memory session unavailable");
      }
      return write(input);
    },
    onSuccess: async (result, _, originalKey) => {
      if (!originalKey) return;
      await client.cancelQueries({ queryKey: originalKey });
      client.setQueryData(originalKey, result);
      const [, host, provider, actor] = originalKey;
      const derived = [
        "memory-assets",
        "memory-search",
        "memory-asset-trace",
        "assistant-privacy",
        "assistant-pulse",
      ];
      if (resource === "memory-config") derived.push("memory");
      await Promise.all(
        derived.map((name) =>
          client.invalidateQueries({ queryKey: [name, host, provider, actor] }),
        ),
      );
    },
  });
}

export function useMemoryAssets(query: MemoryAssetQuery) {
  const scope = useAssistantScope("memory-assets");
  return useQuery({
    queryKey: [...scope.queryKey, query],
    enabled: scope.available,
    retry: false,
    queryFn: () => listMemoryAssets(query),
  });
}

export function useMemoryAssetTrace(assetId: string | null) {
  const scope = useAssistantScope("memory-asset-trace");
  return useQuery({
    queryKey: [...scope.queryKey, assetId],
    retry: false,
    queryFn: () => getMemoryAssetTrace(assetId as string),
    enabled: scope.available && Boolean(assetId),
  });
}

export function useSearchMemory(query: string, limit = 50) {
  const scope = useAssistantScope("memory-search");
  const { data, isLoading, error } = useQuery({
    queryKey: [...scope.queryKey, query, limit],
    retry: false,
    queryFn: () => searchMemory(query, limit),
    enabled: scope.available && query.trim().length > 0,
  });
  return {
    results: data ?? ([] as MemorySearchResult[]),
    isSearching: isLoading,
    error,
  };
}

export function useMemory() {
  const scope = useAssistantScope("memory");
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: scope.queryKey,
    enabled: scope.available,
    retry: false,
    queryFn: () => loadMemory(),
  });
  return {
    memory: data ?? null,
    isLoading,
    error,
    refetch,
    isRefreshing: isFetching && !isLoading,
  };
}

export function useMemoryConfig() {
  const scope = useAssistantScope("memory-config");
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: scope.queryKey,
    enabled: scope.available,
    retry: false,
    queryFn: () => getMemoryConfig(),
  });
  return {
    config: data ?? null,
    isLoading,
    error,
    refetch,
    isRefreshing: isFetching && !isLoading,
  };
}

export function useUpdateMemoryConfig() {
  return useMemoryWrite("memory-config", (patch: MemoryConfigPatch) =>
    updateMemoryConfig(patch),
  );
}

export function useClearMemory() {
  return useMemoryWrite("memory", (_: void) => clearMemory());
}

export function useDeleteMemoryFact() {
  return useMemoryWrite("memory", (factId: string) => deleteMemoryFact(factId));
}

export function useImportMemory() {
  return useMemoryWrite("memory", (memory: UserMemory) => importMemory(memory));
}

export function useCreateMemoryFact() {
  return useMemoryWrite("memory", (input: MemoryFactInput) =>
    createMemoryFact(input),
  );
}

export function useUpdateMemoryFact() {
  return useMemoryWrite(
    "memory",
    ({ factId, input }: { factId: string; input: MemoryFactPatchInput }) =>
      updateMemoryFact(factId, input),
  );
}
