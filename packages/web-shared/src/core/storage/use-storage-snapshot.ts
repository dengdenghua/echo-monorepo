import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import type { Translations } from "@/core/i18n/locales";
import { serviceErrorMessage } from "@/core/utils/service-error";
import {
  getNASManifest,
  getNASPolicy,
  isNASAuthenticationError,
  isNASUnavailableError,
  listNASAlbums,
  listNASApps,
  listNASFiles,
  listNASSources,
  type NASAlbum,
  type NASApp,
  type NASFileAsset,
  type NASManifest,
  type NASPolicy,
  type NASSource,
} from "./api";

export const STORAGE_SNAPSHOT_QUERY_KEY = ["storage", "snapshot"] as const;

export const DEFAULT_NAS_POLICY: NASPolicy = {
  mode: "efficiency",
  allow_cloud_answering: true,
  allow_snippet_export: true,
  max_exported_snippets: 8,
  max_snippet_chars: 1200,
  redact_file_paths_for_cloud: true,
};

export interface StorageSnapshot {
  manifest: NASManifest;
  policy: NASPolicy;
  sources: NASSource[];
  apps: NASApp[];
  appsError: string | null;
  documents: NASFileAsset[];
  images: NASFileAsset[];
  videos: NASFileAsset[];
  albums: NASAlbum[];
}

export function formatStorageServiceError(
  error: unknown,
  copy: Translations["storage"],
): string | null {
  if (!error) return null;
  const isNetworkError =
    error instanceof TypeError &&
    /Failed to fetch|NetworkError|network error/i.test(error.message);
  if (isNASAuthenticationError(error)) return copy.service.credentialsExpired;
  if (isNetworkError) return copy.service.networkError;
  if (isNASUnavailableError(error)) return copy.service.unavailable;
  return serviceErrorMessage(error);
}

/**
 * Cached snapshot of the local `echo-storage` service (manifest, policy,
 * authorized folders, apps and indexed media). Gated by `enabled` so an
 * uninstalled/disabled plugin never triggers spurious 503 requests.
 */
export function useStorageSnapshot({
  enabled,
  copy,
  appsLoadFailed,
}: {
  enabled: boolean;
  copy: Translations["storage"];
  appsLoadFailed: string;
}) {
  const queryClient = useQueryClient();
  const query = useQuery<StorageSnapshot>({
    queryKey: STORAGE_SNAPSHOT_QUERY_KEY,
    enabled,
    staleTime: 20_000,
    retry: false,
    queryFn: async () => {
      // Manifest, policy and sources define whether the knowledge service is
      // usable. Apps/media are optional capabilities; one unavailable lane
      // must not make the whole knowledge base look offline.
      const [manifest, policy, sources] = await Promise.all([
        getNASManifest(),
        getNASPolicy(),
        listNASSources(),
      ]);
      const caps = new Set(manifest.capabilities ?? []);
      const hasMediaSupport = caps.has("media");
      const [apps, documents, images, videos, albums] =
        await Promise.allSettled([
          listNASApps(),
          listNASFiles("document"),
          caps.has("images") || hasMediaSupport
            ? listNASFiles("image")
            : Promise.resolve<NASFileAsset[]>([]),
          caps.has("videos") || hasMediaSupport
            ? listNASFiles("video")
            : Promise.resolve<NASFileAsset[]>([]),
          caps.has("albums")
            ? listNASAlbums()
            : Promise.resolve<NASAlbum[]>([]),
        ]);
      return {
        manifest,
        policy,
        sources,
        apps: apps.status === "fulfilled" ? apps.value : [],
        appsError: apps.status === "rejected" ? appsLoadFailed : null,
        documents: documents.status === "fulfilled" ? documents.value : [],
        images: images.status === "fulfilled" ? images.value : [],
        videos: videos.status === "fulfilled" ? videos.value : [],
        albums: albums.status === "fulfilled" ? albums.value : [],
      };
    },
  });

  const setPolicyOptimistic = useCallback(
    (policy: NASPolicy) => {
      queryClient.setQueryData<StorageSnapshot>(
        STORAGE_SNAPSHOT_QUERY_KEY,
        (current) => (current ? { ...current, policy } : current),
      );
    },
    [queryClient],
  );

  const serviceError = enabled
    ? formatStorageServiceError(query.error, copy)
    : null;

  return {
    manifest: enabled ? (query.data?.manifest ?? null) : null,
    policy: enabled
      ? (query.data?.policy ?? DEFAULT_NAS_POLICY)
      : DEFAULT_NAS_POLICY,
    sources: enabled ? (query.data?.sources ?? []) : [],
    apps: enabled ? (query.data?.apps ?? []) : [],
    appsError: enabled ? (query.data?.appsError ?? null) : null,
    documents: enabled ? (query.data?.documents ?? []) : [],
    images: enabled ? (query.data?.images ?? []) : [],
    videos: enabled ? (query.data?.videos ?? []) : [],
    albums: enabled ? (query.data?.albums ?? []) : [],
    serviceError,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    refetch: query.refetch,
    setPolicyOptimistic,
  };
}
