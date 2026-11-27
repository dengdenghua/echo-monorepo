import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AppWindowIcon,
  DatabaseIcon,
  FileImageIcon,
  FileTextIcon,
  FolderPlusIcon,
  HardDriveIcon,
  LockKeyholeIcon,
  PlayIcon,
  RefreshCwIcon,
  ServerIcon,
} from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  WorkspaceBody,
  WorkspaceContainer,
} from "@/components/workspace/workspace-container";
import { useI18n } from "@/core/i18n/hooks";
import { knowledgeWorkspaceCopy } from "@/core/i18n/locales/knowledge-workspace";
import {
  createNASIndexJob,
  createNASSource,
  deleteNASSource,
  getNASBaseURL,
  getNASIndexJob,
  searchNAS,
  startNASService,
  updateNASPolicy,
  type NASSearchHit,
} from "@/core/storage/api";
import {
  KNOWLEDGE_STATUS_QUERY_KEY,
  useKnowledgeStatus,
} from "@/core/storage/use-knowledge-status";
import {
  STORAGE_SNAPSHOT_QUERY_KEY,
  useStorageSnapshot,
} from "@/core/storage/use-storage-snapshot";
import { serviceErrorMessage } from "@/core/utils/service-error";
import { pickLocalDirectory } from "@/core/workspace/pick-local-directory";
import { cn } from "@/lib/utils";

import { AppsView } from "./apps-view";
import { KnowledgePluginCard } from "./knowledge-plugin-card";
import { TopicCenterView } from "./library-views";
import { LocalDiskView } from "./local-disk-view";
import { SearchResultsView } from "./search-results-view";
import { SourcesView } from "./sources-view";
import {
  delay,
  fill,
  type LibraryKey,
  type LibraryMeta,
  type StorageCopy,
} from "./storage-helpers";

function buildLibraries(copy: StorageCopy): LibraryMeta[] {
  return [
    {
      key: "overview",
      label: copy.libraries.overviewLabel,
      detail: copy.libraries.overviewDetail,
      icon: DatabaseIcon,
    },
    {
      key: "apps",
      label: copy.libraries.appsLabel,
      detail: copy.libraries.appsDetail,
      icon: AppWindowIcon,
    },
    {
      key: "docs",
      label: copy.libraries.docsLabel,
      detail: copy.libraries.docsDetail,
      icon: FileTextIcon,
    },
    {
      key: "images",
      label: copy.libraries.imagesLabel,
      detail: copy.libraries.imagesDetail,
      icon: FileImageIcon,
    },
    {
      key: "videos",
      label: copy.libraries.videosLabel,
      detail: copy.libraries.videosDetail,
      icon: PlayIcon,
    },
    {
      key: "computer",
      label: copy.libraries.computerLabel,
      detail: copy.libraries.computerDetail,
      icon: HardDriveIcon,
    },
    {
      key: "sources",
      label: copy.libraries.sourcesLabel,
      detail: copy.libraries.sourcesDetail,
      icon: FolderPlusIcon,
    },
  ];
}

const LIBRARY_KEYS = new Set<LibraryKey>([
  "overview",
  "apps",
  "docs",
  "images",
  "videos",
  "computer",
  "sources",
]);

function isLibraryKey(value: string | null): value is LibraryKey {
  return value !== null && LIBRARY_KEYS.has(value as LibraryKey);
}

export default function StoragePage() {
  const { t, locale } = useI18n();
  const copy = t.storage;
  const wsCopy = knowledgeWorkspaceCopy(locale).storage;
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();

  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<NASSearchHit[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);
  const [hasSearchResult, setHasSearchResult] = useState(false);
  const [isPickingFolder, setIsPickingFolder] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [isIndexing, setIsIndexing] = useState(false);

  const libraryParam = searchParams.get("library");
  const activeLibrary = isLibraryKey(libraryParam) ? libraryParam : "computer";
  useEffect(() => {
    setHasSearchResult(false);
    setHits([]);
    setSearchMessage(null);
  }, [activeLibrary]);
  const libraries = useMemo(() => buildLibraries(copy), [copy]);
  const activeMeta = libraries.find((item) => item.key === activeLibrary)!;

  const statusQuery = useKnowledgeStatus();
  const pluginStatus = statusQuery.data;
  const pluginInactiveReason: "uninstalled" | "disabled" | null = pluginStatus
    ? !pluginStatus.installed
      ? "uninstalled"
      : !pluginStatus.enabled
        ? "disabled"
        : null
    : null;
  const shouldFetchStorage = Boolean(
    pluginStatus?.installed && pluginStatus?.enabled,
  );

  const snapshot = useStorageSnapshot({
    enabled: shouldFetchStorage,
    copy,
    appsLoadFailed: wsCopy.appsLoadFailed,
  });

  const {
    manifest,
    policy,
    sources,
    apps,
    appsError,
    documents,
    images,
    videos,
    albums,
  } = snapshot;

  const stats = useMemo(() => {
    const files = sources.reduce((sum, source) => sum + source.file_count, 0);
    const chunks = sources.reduce((sum, source) => sum + source.chunk_count, 0);
    return { files, chunks, sources: sources.length };
  }, [sources]);

  const refreshAll = useCallback(async () => {
    await queryClient.invalidateQueries({
      queryKey: KNOWLEDGE_STATUS_QUERY_KEY,
    });
    await queryClient.invalidateQueries({
      queryKey: STORAGE_SNAPSHOT_QUERY_KEY,
    });
    const statusResult = await statusQuery.refetch();
    if (statusResult.data?.installed && statusResult.data?.enabled) {
      const snap = await snapshot.refetch();
      return !snap.isError;
    }
    return false;
  }, [queryClient, snapshot, statusQuery]);

  const refetchSnapshot = snapshot.refetch;
  useEffect(() => {
    if (!shouldFetchStorage) return;
    const reconnect = () => {
      if (document.visibilityState === "visible") {
        void refetchSnapshot();
      }
    };
    window.addEventListener("focus", reconnect);
    document.addEventListener("visibilitychange", reconnect);
    return () => {
      window.removeEventListener("focus", reconnect);
      document.removeEventListener("visibilitychange", reconnect);
    };
  }, [shouldFetchStorage, refetchSnapshot]);

  const addSource = async (path: string) => {
    const cleanPath = path.trim();
    if (!cleanPath) return;
    await createNASSource(cleanPath);
    await queryClient.invalidateQueries({
      queryKey: STORAGE_SNAPSHOT_QUERY_KEY,
    });
    toast.success(wsCopy.sourceAdded);
  };

  const pickFolder = async () => {
    if (!manifest) return;
    setIsPickingFolder(true);
    setActionError(null);
    try {
      const selected = await pickLocalDirectory();
      if (selected) await addSource(selected);
    } catch (err) {
      const message = serviceErrorMessage(err);
      setActionError(message);
      toast.error(message);
    } finally {
      setIsPickingFolder(false);
    }
  };

  const reconnectNAS = async () => {
    if (isReconnecting) return;
    setIsReconnecting(true);
    setActionError(null);
    try {
      const startResult = await startNASService();
      if (startResult.status === "not_found") {
        setActionError(copy.service.notFound);
        return;
      }
      if (startResult.status === "error") {
        setActionError(copy.service.startFailed);
        return;
      }
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const result = await snapshot.refetch();
        if (result.isSuccess) {
          void queryClient.invalidateQueries({
            queryKey: KNOWLEDGE_STATUS_QUERY_KEY,
          });
          return;
        }
        await delay(500);
      }
      setActionError(fill(copy.service.notConnected, { url: getNASBaseURL() }));
    } catch (error) {
      const result = await snapshot.refetch();
      if (!result.isSuccess) {
        const isNetworkError =
          error instanceof TypeError &&
          /Failed to fetch|NetworkError|network error/i.test(error.message);
        setActionError(
          isNetworkError
            ? copy.service.networkError
            : serviceErrorMessage(error),
        );
      }
    } finally {
      setIsReconnecting(false);
    }
  };

  const removeSource = async (id: string) => {
    try {
      await deleteNASSource(id);
      await queryClient.invalidateQueries({
        queryKey: STORAGE_SNAPSHOT_QUERY_KEY,
      });
      toast.success(wsCopy.sourceRemoved);
    } catch (err) {
      const message = serviceErrorMessage(err);
      setActionError(message);
      toast.error(message);
    }
  };

  const startIndexing = async () => {
    setIsIndexing(true);
    setActionError(null);
    try {
      const job = await createNASIndexJob();
      toast.success("扫描任务已开始");
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const current = await getNASIndexJob(job.job_id);
        if (current.status === "complete") {
          await queryClient.invalidateQueries({
            queryKey: STORAGE_SNAPSHOT_QUERY_KEY,
          });
          toast.success("知识库扫描完成");
          return;
        }
        if (current.status === "failed") {
          throw new Error(current.message || "知识库扫描失败");
        }
        await delay(500);
      }
      throw new Error("扫描仍在后台运行，可稍后刷新查看结果");
    } catch (error) {
      const message = serviceErrorMessage(error);
      setActionError(message);
      toast.error(message);
    } finally {
      setIsIndexing(false);
    }
  };

  const runSearch = async () => {
    if (!query.trim()) return;
    setIsSearching(true);
    setActionError(null);
    try {
      const result = await searchNAS(query.trim());
      setHits(result.hits);
      setSearchMessage(result.message);
      setHasSearchResult(true);
    } catch (error) {
      setHits([]);
      setSearchMessage(null);
      setHasSearchResult(false);
      setActionError(serviceErrorMessage(error));
    } finally {
      setIsSearching(false);
    }
  };

  const clearSearchResult = () => {
    setHasSearchResult(false);
    setHits([]);
    setSearchMessage(null);
  };

  const togglePrivacy = async () => {
    if (!manifest) return;
    const mode = policy.mode === "privacy" ? "efficiency" : "privacy";
    try {
      const next = await updateNASPolicy({ ...policy, mode });
      snapshot.setPolicyOptimistic(next);
      toast.success(
        wsCopy.privacySaved(
          next.mode === "privacy"
            ? copy.toolbar.privacy
            : copy.toolbar.efficiency,
        ),
      );
    } catch (err) {
      toast.error(serviceErrorMessage(err));
    }
  };

  const displayedServiceError =
    pluginInactiveReason === null ? (actionError ?? snapshot.serviceError) : null;

  return (
    <WorkspaceContainer className="px-0 pb-0 md:px-0">
      <WorkspaceBody className="overflow-hidden pt-0">
        <div className="flex size-full overflow-hidden">
          <h1 className="sr-only">存储</h1>
          <section className="workspace-panel flex min-h-0 flex-1 overflow-hidden rounded-none border-0 bg-card">
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-card">
              <KnowledgePluginCard onChange={refreshAll} />
              {/* An optional service being offline is state, not risk: no
                  warning amber (BRAND.md reserves it for approval/risk). */}
              {displayedServiceError && (
                <div
                  role="status"
                  className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/60 px-4 py-2 text-xs text-muted-foreground"
                >
                  <span className="flex min-w-0 flex-1 items-start gap-2 break-words">
                    <DatabaseIcon
                      aria-hidden="true"
                      className="mt-0.5 size-3.5 shrink-0"
                      strokeWidth={1.5}
                    />
                    {displayedServiceError}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 shrink-0 rounded-md px-3"
                    onClick={() => void reconnectNAS()}
                    disabled={isReconnecting}
                  >
                    <RefreshCwIcon
                      className={cn(
                        "size-3.5",
                        isReconnecting && "animate-spin",
                      )}
                    />
                    {isReconnecting
                      ? copy.toolbar.reconnecting
                      : copy.toolbar.reconnect}
                  </Button>
                </div>
              )}

              {activeLibrary !== "sources" && (
                <div className="flex shrink-0 items-center justify-end gap-1.5 border-b border-border bg-muted px-3 py-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-8 rounded-md bg-card px-2 text-xs shadow-[var(--shadow-xs)]"
                    onClick={() => void pickFolder()}
                    disabled={!manifest || isPickingFolder}
                  >
                    <FolderPlusIcon className="size-3.5" />
                    {copy.toolbar.authorize}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-8 rounded-md bg-card px-2 text-xs shadow-[var(--shadow-xs)]"
                    onClick={() => void startIndexing()}
                    disabled={isIndexing || !manifest}
                  >
                    <RefreshCwIcon
                      className={cn("size-3.5", isIndexing && "animate-spin")}
                    />
                    {copy.toolbar.scan}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 rounded-md px-2 text-xs text-muted-foreground"
                    onClick={() => void togglePrivacy()}
                    disabled={!manifest}
                  >
                    {policy.mode === "privacy" ? (
                      <LockKeyholeIcon className="size-3.5" />
                    ) : (
                      <ServerIcon className="size-3.5" />
                    )}
                    {policy.mode === "privacy"
                      ? copy.toolbar.privacy
                      : copy.toolbar.efficiency}
                  </Button>
                  <span className="ml-1 flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        manifest ? "bg-success" : "bg-warning",
                      )}
                    />
                    <span>
                      {manifest ? copy.toolbar.online : copy.toolbar.offline}
                    </span>
                  </span>
                </div>
              )}

              {activeLibrary === "sources" ? (
                <SourcesView
                  sources={sources}
                  stats={stats}
                  manifest={manifest}
                  pluginInactiveReason={pluginInactiveReason}
                  isPickingFolder={isPickingFolder}
                  isReconnecting={isReconnecting}
                  onPickFolder={() => void pickFolder()}
                  onReconnect={() => void reconnectNAS()}
                  onScan={() => void startIndexing()}
                  onTogglePrivacy={() => void togglePrivacy()}
                  isIndexing={isIndexing}
                  policy={policy}
                  onRemoveSource={removeSource}
                />
              ) : hasSearchResult ? (
                <SearchResultsView
                  hits={hits}
                  query={query}
                  setQuery={setQuery}
                  runSearch={() => void runSearch()}
                  isSearching={isSearching}
                  manifest={manifest}
                  message={searchMessage}
                  libraryLabel={activeMeta.label}
                  onBack={clearSearchResult}
                />
              ) : activeLibrary === "computer" ? (
                <LocalDiskView
                  query={query}
                  setQuery={setQuery}
                  runSearch={() => void runSearch()}
                  isSearching={isSearching}
                  manifest={manifest}
                  storageEnabled={shouldFetchStorage}
                  pluginInactiveReason={pluginInactiveReason}
                />
              ) : activeLibrary === "apps" ? (
                <AppsView
                  error={pluginInactiveReason ? null : appsError}
                  pluginInactiveReason={pluginInactiveReason}
                  apps={apps}
                  query={query}
                  setQuery={setQuery}
                  runSearch={() => void runSearch()}
                  isSearching={isSearching}
                  manifest={manifest}
                />
              ) : (
                <TopicCenterView
                  documents={documents}
                  images={images}
                  videos={videos}
                  albums={albums}
                  activeLibrary={activeLibrary}
                  activeMeta={activeMeta}
                  query={query}
                  setQuery={setQuery}
                  runSearch={() => void runSearch()}
                  isSearching={isSearching}
                  manifest={manifest}
                  searchMessage={searchMessage}
                  pluginInactiveReason={pluginInactiveReason}
                />
              )}
            </div>
          </section>
        </div>
      </WorkspaceBody>
    </WorkspaceContainer>
  );
}
