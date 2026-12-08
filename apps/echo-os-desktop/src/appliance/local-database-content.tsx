import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FolderPlusIcon,
  LockKeyholeIcon,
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
import { AI_MODE_CHANGED } from "@/core/privacy/api";
import {
  createNASIndexJob,
  createNASSource,
  deleteNASSource,
  getNASBaseURL,
  getNASIndexJob,
  getNASManifest,
  getNASPolicy,
  listNASAlbums,
  listNASApps,
  listNASFiles,
  listNASSources,
  searchNAS,
  startNASService,
  updateNASPolicy,
  type NASAlbum,
  type NASApp,
  type NASFileAsset,
  type NASManifest,
  type NASPolicy,
  type NASSearchHit,
  type NASSource,
} from "@/core/storage/api";
import {
  isLocalDirectoryPickerUnavailableError,
  pickLocalDirectory,
} from "@/core/workspace/pick-local-directory";
import { cn } from "@/lib/utils";
import { KnowledgePluginCard } from "./knowledge-plugin-card";
import { AppsView } from "./local-database-apps-view";
import { LocalDiskView } from "./local-database-disk-view";
import {
  buildLibraries,
  delay,
  fill,
  isLibraryKey,
  storageErrorMessage,
} from "./local-database-helpers";
import { TopicCenterView } from "./local-database-library-views";
import { FilePreviewDialog } from "./local-database-preview";
import { SearchResultsView } from "./local-database-search-view";
import { SourcesView } from "./local-database-sources-view";

export { FilePreviewDialog, LocalDiskView };

export default function StoragePage() {
  const { t } = useI18n();
  const copy = t.storage;
  const [searchParams] = useSearchParams();
  const [manifest, setManifest] = useState<NASManifest | null>(null);
  const [policy, setPolicy] = useState<NASPolicy | null>(null);
  const [policyBusy, setPolicyBusy] = useState(false);
  const [sources, setSources] = useState<NASSource[]>([]);
  const [apps, setApps] = useState<NASApp[]>([]);
  const [documents, setDocuments] = useState<NASFileAsset[]>([]);
  const [images, setImages] = useState<NASFileAsset[]>([]);
  const [videos, setVideos] = useState<NASFileAsset[]>([]);
  const [albums, setAlbums] = useState<NASAlbum[]>([]);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<NASSearchHit[]>([]);
  const [serviceError, setServiceError] = useState<string | null>(null);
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

  const stats = useMemo(() => {
    const files = sources.reduce((sum, source) => sum + source.file_count, 0);
    const chunks = sources.reduce((sum, source) => sum + source.chunk_count, 0);
    return { files, chunks, sources: sources.length };
  }, [sources]);

  const refreshNAS = useCallback(async () => {
    try {
      setServiceError(null);
      // Manifest and sources define whether the knowledge service is
      // usable.  Apps/media are optional capabilities; one unavailable lane
      // must not make the whole knowledge base look offline.
      const [nextManifest, nextSources] = await Promise.all([
        getNASManifest(),
        listNASSources(),
      ]);
      const [nextApps, nextDocuments, nextImages, nextVideos, nextAlbums] =
        await Promise.allSettled([
          listNASApps(),
          listNASFiles("document"),
          listNASFiles("image"),
          listNASFiles("video"),
          listNASAlbums(),
        ]);
      setManifest(nextManifest);
      setSources(nextSources);
      setApps(nextApps.status === "fulfilled" ? nextApps.value : []);
      setDocuments(
        nextDocuments.status === "fulfilled" ? nextDocuments.value : [],
      );
      setImages(nextImages.status === "fulfilled" ? nextImages.value : []);
      setVideos(nextVideos.status === "fulfilled" ? nextVideos.value : []);
      setAlbums(nextAlbums.status === "fulfilled" ? nextAlbums.value : []);
      return true;
    } catch (error) {
      setManifest(null);
      setSources([]);
      setApps([]);
      setDocuments([]);
      setImages([]);
      setVideos([]);
      setAlbums([]);
      setServiceError(storageErrorMessage(error, copy));
      return false;
    }
  }, [copy]);

  const ensureNASService = useCallback(async () => {
    const startResult = await startNASService();
    // A missing sibling or a failed launch cannot become ready by polling.
    // Return immediately so an offline Storage install does not create a burst
    // of identical 502 requests across every retained desktop/workbench host.
    if (startResult.status === "not_found") {
      setServiceError(copy.service.notFound);
      return false;
    }
    if (startResult.status === "error" || startResult.status === "disabled") {
      setServiceError(copy.service.startFailed);
      return false;
    }
    for (let attempt = 0; attempt < 20; attempt += 1) {
      if (await refreshNAS()) return true;
      await delay(500);
    }
    setServiceError(fill(copy.service.notConnected, { url: getNASBaseURL() }));
    return false;
  }, [copy, refreshNAS]);

  useEffect(() => {
    void refreshNAS();
  }, [refreshNAS]);

  useEffect(() => {
    const reconnect = () => {
      if (document.visibilityState === "visible") {
        void refreshNAS();
      }
    };
    window.addEventListener("focus", reconnect);
    document.addEventListener("visibilitychange", reconnect);
    return () => {
      window.removeEventListener("focus", reconnect);
      document.removeEventListener("visibilitychange", reconnect);
    };
  }, [refreshNAS]);

  const addSource = async (path: string) => {
    const cleanPath = path.trim();
    if (!cleanPath) return;
    await createNASSource(cleanPath);
    await refreshNAS();
  };

  const pickFolder = async () => {
    setIsPickingFolder(true);
    try {
      const selected = await pickLocalDirectory();
      if (selected) await addSource(selected);
    } catch (err) {
      setServiceError(
        isLocalDirectoryPickerUnavailableError(err)
          ? copy.service.folderPickerUnavailable
          : storageErrorMessage(err, copy),
      );
    } finally {
      setIsPickingFolder(false);
    }
  };

  const reconnectNAS = async () => {
    if (isReconnecting) return;
    setIsReconnecting(true);
    setServiceError(null);
    try {
      await ensureNASService();
    } catch (error) {
      if (!(await refreshNAS())) {
        setServiceError(storageErrorMessage(error, copy));
      }
    } finally {
      setIsReconnecting(false);
    }
  };

  const removeSource = async (id: string) => {
    await deleteNASSource(id);
    await refreshNAS();
  };

  const startIndexing = async () => {
    setIsIndexing(true);
    setServiceError(null);
    try {
      const job = await createNASIndexJob();
      toast.success("扫描任务已开始");
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const current = await getNASIndexJob(job.job_id);
        if (current.status === "complete") {
          await refreshNAS();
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
      const message = storageErrorMessage(error, copy);
      setServiceError(message);
      toast.error(message);
    } finally {
      setIsIndexing(false);
    }
  };

  const runSearch = async () => {
    if (!query.trim()) return;
    setIsSearching(true);
    setServiceError(null);
    try {
      const result = await searchNAS(query.trim());
      setHits(result.hits);
      setSearchMessage(result.message);
      setHasSearchResult(true);
    } catch (error) {
      setHits([]);
      setSearchMessage(null);
      setHasSearchResult(false);
      setServiceError(storageErrorMessage(error, copy));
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
    if (!policy || policyBusy) return;
    const mode = policy.mode === "privacy" ? "efficiency" : "privacy";
    setPolicyBusy(true);
    try {
      setPolicy(await updateNASPolicy({ ...policy, mode }));
    } catch (error) {
      toast.error(storageErrorMessage(error, copy));
    } finally {
      setPolicyBusy(false);
    }
  };

  useEffect(() => {
    let mounted = true;
    let latestRequest = 0;
    const refresh = () => {
      const requestId = ++latestRequest;
      void getNASPolicy().then(
        (next) => {
          if (mounted && requestId === latestRequest) setPolicy(next);
        },
        () => {
          if (mounted && requestId === latestRequest) setPolicy(null);
        },
      );
    };
    refresh();
    window.addEventListener(AI_MODE_CHANGED, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      mounted = false;
      window.removeEventListener(AI_MODE_CHANGED, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  return (
    <WorkspaceContainer className="px-0 pb-0 md:px-0">
      <WorkspaceBody className="overflow-hidden pt-0">
        <div className="flex size-full overflow-hidden">
          <section className="workspace-panel flex min-h-0 flex-1 overflow-hidden rounded-none border-0 bg-card">
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-card">
              <KnowledgePluginCard onChange={refreshNAS} />
              {serviceError && activeLibrary !== "computer" && (
                <div className="flex items-center justify-between gap-3 border-b border-warning/70 bg-warning/5 px-4 py-2 text-xs text-warning">
                  <span className="min-w-0 truncate">{serviceError}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 shrink-0 rounded-md border-warning/40 bg-card px-3 text-warning hover:bg-warning/10"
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
                    onClick={pickFolder}
                    disabled={isPickingFolder}
                  >
                    <FolderPlusIcon className="size-3.5" />
                    {copy.toolbar.authorize}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-8 rounded-md bg-card px-2 text-xs shadow-[var(--shadow-xs)]"
                    onClick={startIndexing}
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
                    disabled={!policy || policyBusy}
                    title={
                      policy?.mode === "privacy"
                        ? "切换为云端效率模式，任务内容和历史上下文可能发送至模型服务"
                        : "启用系统隐私模式，仅使用本机模型与本地工具"
                    }
                  >
                    {policy?.mode === "privacy" ? (
                      <LockKeyholeIcon className="size-3.5" />
                    ) : (
                      <ServerIcon className="size-3.5" />
                    )}
                    {!policy
                      ? "隐私状态待确认"
                      : policy.mode === "privacy"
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
                  serviceError={serviceError}
                  isPickingFolder={isPickingFolder}
                  isReconnecting={isReconnecting}
                  onPickFolder={pickFolder}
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
                  runSearch={runSearch}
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
                  runSearch={runSearch}
                  isSearching={isSearching}
                  manifest={manifest}
                  browseOnlyMessage={
                    serviceError ? copy.service.browseOnly : undefined
                  }
                />
              ) : activeLibrary === "apps" ? (
                <AppsView
                  apps={apps}
                  query={query}
                  setQuery={setQuery}
                  runSearch={runSearch}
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
                  runSearch={runSearch}
                  isSearching={isSearching}
                  manifest={manifest}
                  searchMessage={searchMessage}
                />
              )}
            </div>
          </section>
        </div>
      </WorkspaceBody>
    </WorkspaceContainer>
  );
}
