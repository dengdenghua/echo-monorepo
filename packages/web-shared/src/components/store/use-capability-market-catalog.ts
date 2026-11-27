import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  listCapabilities,
  type CapabilityInfo,
  type CapabilityListResponse,
  type CapabilitySourceFilter,
} from "@/core/agents/agent-world-api";
import { serviceErrorMessage } from "@/core/utils/service-error";

export const CAPABILITY_PAGE_SIZE = 60;

export function useCapabilityMarketCatalog({
  view,
  source,
  showManual,
  serverQuery,
  isAccountFree,
}: {
  view: "featured" | "all" | "installed";
  source: CapabilitySourceFilter;
  showManual: boolean;
  serverQuery: string;
  isAccountFree: boolean;
}) {
  const queryClient = useQueryClient();
  const [extraItems, setExtraItems] = useState<CapabilityInfo[]>([]);
  const [extraOffset, setExtraOffset] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);

  const queryKey = useMemo(
    () => ["hub", "capability-market", view, source, showManual, serverQuery] as const,
    [serverQuery, showManual, source, view],
  );

  useEffect(() => {
    setExtraItems([]);
    setExtraOffset(null);
    setMoreError(null);
  }, [queryKey]);

  const query = useQuery<CapabilityListResponse>({
    queryKey,
    enabled: !isAccountFree,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const paged = view === "all";
      return listCapabilities({
        search: serverQuery || undefined,
        source,
        limit: paged ? CAPABILITY_PAGE_SIZE : 500,
        offset: 0,
        includeManual: showManual,
      });
    },
  });

  const items = useMemo(() => {
    if (isAccountFree) return [];
    const base = query.data?.capabilities ?? [];
    return Array.from(
      new Map([...base, ...extraItems].map((cap) => [cap.id, cap])).values(),
    );
  }, [extraItems, isAccountFree, query.data]);

  const total = isAccountFree ? 0 : (query.data?.total ?? 0);
  const baseLength = query.data?.capabilities.length ?? 0;
  const loadedOffset =
    isAccountFree ? 0 : (extraOffset ?? baseLength);

  const loadMore = useCallback(async () => {
    if (isAccountFree) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const res = await listCapabilities({
        search: serverQuery || undefined,
        source,
        limit: CAPABILITY_PAGE_SIZE,
        offset: loadedOffset,
        includeManual: showManual,
      });
      setExtraItems((current) =>
        Array.from(
          new Map(
            [...current, ...res.capabilities].map((cap) => [cap.id, cap]),
          ).values(),
        ),
      );
      setExtraOffset(loadedOffset + res.capabilities.length);
    } catch (err) {
      setMoreError(serviceErrorMessage(err));
    } finally {
      setLoadingMore(false);
    }
  }, [isAccountFree, loadedOffset, serverQuery, showManual, source]);

  const reload = useCallback(async () => {
    if (isAccountFree) return;
    setExtraItems([]);
    setExtraOffset(null);
    setMoreError(null);
    await query.refetch();
  }, [isAccountFree, query]);

  const patchItem = useCallback(
    (
      capabilityId: string,
      updater: (current: CapabilityInfo) => CapabilityInfo,
    ) => {
      queryClient.setQueryData<CapabilityListResponse>(queryKey, (current) =>
        current
          ? {
              ...current,
              capabilities: current.capabilities.map((item) =>
                item.id === capabilityId ? updater(item) : item,
              ),
            }
          : current,
      );
      setExtraItems((current) =>
        current.map((item) => (item.id === capabilityId ? updater(item) : item)),
      );
    },
    [queryClient, queryKey],
  );

  const queryError = isAccountFree
    ? null
    : moreError || (query.error ? serviceErrorMessage(query.error) : null);

  return {
    items,
    total,
    loadedOffset,
    loading: !isAccountFree && query.isPending,
    loadingMore,
    queryError,
    reload,
    loadMore,
    patchItem,
  };
}
