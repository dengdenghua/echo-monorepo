import {
  ImagesIcon,
  Loader2Icon,
  RefreshCwIcon,
  SearchIcon,
  SparklesIcon,
  UnplugIcon,
  XIcon,
} from "lucide-react";

import type { DesktopAgentContext } from "./desktop-agent-context";
import { HighRiskApprovalDialog } from "@/appliance/high-risk-approval-dialog";
import {
  SystemAppFrame,
  SystemAppLightsSpacer,
  SystemAppTrafficLights,
  useInSystemAppWindow,
} from "@/appliance/system-app-window";
import { cn } from "@/lib/utils";
import {
  Metric,
  PhotoPreviewModal,
  PhotosIndexControls,
  PhotosIndexNotices,
  PhotoTile,
} from "./photos-panel-components";
import { usePhotosPanelController } from "./photos-panel-controller";
import { countLabel } from "./photos-panel-helpers";

export function PhotosPanel({
  open,
  searchRequest,
  onAskAgent,
  onClose,
}: {
  open: boolean;
  searchRequest?: { query: string; selectedPath?: string } | null;
  onAskAgent?: (context: DesktopAgentContext) => void;
  onClose: () => void;
}) {
  const inWindow = useInSystemAppWindow();
  const controller = usePhotosPanelController({
    open,
    inWindow,
    searchRequest,
    onClose,
  });

  if (!open) return null;

  const {
    library,
    status,
    loading,
    error,
    query,
    setQuery,
    searchMode,
    searching,
    loadingMore,
    includeFaces,
    setIncludeFaces,
    planning,
    cancelPending,
    pausePending,
    resumePending,
    cancelError,
    pendingPlan,
    setPendingPlan,
    selected,
    setSelected,
    displayedQuery,
    readiness,
    canManage,
    canCancel,
    canCleanup,
    pendingCleanupImpact,
    job,
    jobActive,
    semanticAvailable,
    facesAvailable,
    previewAvailable,
    secureReaderUnavailable,
    modelLoadFailed,
    modelLoading,
    photos,
    indexedPercent,
    refresh,
    submitSearch,
    beginIndex,
    confirmIndex,
    cancelIndex,
    pauseIndex,
    resumeIndex,
    loadMore,
  } = controller;

  return (
    <>
      <SystemAppFrame
        label="照片"
        onClose={onClose}
        overlayClassName="fixed inset-0 z-[88] flex items-center justify-center bg-scrim/18 p-4 backdrop-blur-[2px]"
        className="relative flex h-[min(800px,calc(100vh-64px))] w-[min(1160px,calc(100vw-32px))] flex-col overflow-hidden rounded-[24px] border border-border bg-background/91 text-foreground shadow-[var(--echo-shadow-window)] backdrop-blur-3xl"
        windowClassName="relative flex size-full flex-col overflow-hidden bg-background text-foreground"
      >
        <header className="relative flex h-14 shrink-0 items-center bg-card/52 px-5 shadow-[0_1px_0_rgba(148,163,184,.18)]">
          <div className="flex gap-2">
            {inWindow ? (
              <SystemAppLightsSpacer />
            ) : (
              <SystemAppTrafficLights closeLabel="关闭照片" onClose={onClose} />
            )}
          </div>
          <div className="pointer-events-none absolute left-1/2 flex -translate-x-1/2 items-center gap-2 text-sm font-semibold text-foreground">
            <ImagesIcon className="size-4 text-core" />
            照片
          </div>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
            aria-label="刷新照片库"
            className="ml-auto grid size-8 place-items-center rounded-full text-muted-foreground transition hover:bg-muted/70 disabled:opacity-50"
          >
            <RefreshCwIcon
              className={cn("size-4", loading && "animate-spin")}
            />
          </button>
        </header>

        <div className="shrink-0 px-6 pb-5 pt-6">
          <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
            <div>
              <div className="flex items-center gap-2 text-[12px] font-semibold text-core">
                <SparklesIcon className="size-3.5" />
                本地智能相册
              </div>
              <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">
                你的照片，只在这台设备理解
              </h1>
              <p className="mt-1.5 max-w-xl text-[13px] leading-5 text-muted-foreground">
                浏览 NAS
                原图，缩略图与语义索引都在本地生成。智能索引只读取照片，不移动、不删除原文件。
              </p>
            </div>
            <form
              onSubmit={submitSearch}
              className="flex h-11 w-full items-center gap-2 rounded-full bg-card/82 px-4 shadow-[inset_0_0_0_1px_rgba(148,163,184,.24),0_5px_18px_rgba(51,65,85,.06)] xl:w-[360px]"
            >
              {searching ? (
                <Loader2Icon className="size-4 animate-spin text-core" />
              ) : (
                <SearchIcon className="size-4 text-muted-foreground" />
              )}
              <input
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                placeholder="试试“海边的家人”或文件名"
                aria-label="搜索照片"
                className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              />
              {query && (
                <button
                  type="button"
                  aria-label="清除照片搜索"
                  onClick={() => {
                    setQuery("");
                    void refresh();
                  }}
                  className="grid size-6 place-items-center rounded-full text-muted-foreground hover:bg-muted"
                >
                  <XIcon className="size-3.5" />
                </button>
              )}
            </form>
          </div>

          <div className="mt-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex gap-2 overflow-x-auto pb-1">
              <Metric
                label="媒体库"
                value={countLabel(
                  status?.library.imageCount ?? library?.total ?? 0,
                )}
              />
              <Metric
                label={canCleanup ? "旧照片索引" : "已理解"}
                value={countLabel(status?.index.indexed ?? 0)}
                detail={canCleanup ? undefined : `${indexedPercent}%`}
              />
              <Metric
                label="人脸记录"
                value={countLabel(status?.index.faces ?? 0)}
              />
              <Metric
                label="重复组 / 模糊"
                value={`${status?.index.duplicateGroups ?? 0} / ${status?.index.blurry ?? 0}`}
              />
            </div>
            <PhotosIndexControls
              includeFaces={includeFaces}
              onIncludeFacesChange={setIncludeFaces}
              canManage={canManage}
              canCancel={canCancel}
              canCleanup={canCleanup}
              facesAvailable={facesAvailable}
              semanticAvailable={semanticAvailable}
              jobActive={jobActive}
              planning={planning}
              cancelPending={cancelPending}
              pausePending={pausePending}
              resumePending={resumePending}
              databaseExists={status?.index.databaseExists}
              job={job}
              onBeginIndex={() => void beginIndex()}
              onPauseIndex={() => void pauseIndex()}
              onResumeIndex={() => void resumeIndex()}
              onCancelIndex={() => void cancelIndex()}
            />
          </div>

          <PhotosIndexNotices
            canManage={canManage}
            canCleanup={canCleanup}
            status={status}
            readiness={readiness}
            semanticAvailable={semanticAvailable}
            facesAvailable={facesAvailable}
            secureReaderUnavailable={secureReaderUnavailable}
            modelLoadFailed={modelLoadFailed}
            modelLoading={modelLoading}
            cancelError={cancelError}
            job={job}
            searchMode={searchMode}
            libraryTotal={library?.total}
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
          {loading && !library ? (
            <div className="grid h-64 place-items-center text-sm text-muted-foreground">
              <span className="flex items-center gap-2">
                <Loader2Icon className="size-4 animate-spin" />
                正在整理照片时间线…
              </span>
            </div>
          ) : error ? (
            <div className="grid h-64 place-items-center text-center">
              <div>
                <UnplugIcon className="mx-auto size-8 text-muted-foreground" />
                <p className="mt-3 text-sm font-medium text-foreground">
                  {error}
                </p>
                <button
                  type="button"
                  onClick={() => void refresh()}
                  className="mt-3 rounded-full bg-primary px-4 py-2 text-xs font-medium text-primary-foreground"
                >
                  重新读取
                </button>
              </div>
            </div>
          ) : photos.length === 0 ? (
            <div className="grid h-64 place-items-center text-center">
              <div>
                <ImagesIcon
                  className="mx-auto size-10 text-muted-foreground"
                  strokeWidth={1.4}
                />
                <p className="mt-3 text-sm font-medium text-foreground">
                  {query ? "没有找到匹配的照片" : "NAS 中还没有照片"}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {query
                    ? "换一种描述试试"
                    : "通过文件管家上传后会自动出现在这里"}
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                {photos.map((photo) => (
                  <PhotoTile
                    key={photo.path}
                    photo={photo}
                    previewAvailable={previewAvailable}
                    onOpen={() => setSelected(photo)}
                  />
                ))}
              </div>
              {!searchMode && photos.length < (library?.total ?? 0) && (
                <div className="flex justify-center pb-2 pt-5">
                  <button
                    type="button"
                    onClick={() => void loadMore()}
                    disabled={loadingMore || searching}
                    className="inline-flex h-9 items-center gap-2 rounded-full bg-card/72 px-4 text-[12px] font-semibold text-muted-foreground shadow-[0_7px_20px_rgba(51,65,85,.07)] transition hover:bg-card disabled:opacity-50"
                  >
                    {loadingMore && (
                      <Loader2Icon className="size-3.5 animate-spin" />
                    )}
                    {loadingMore
                      ? "正在读取"
                      : `加载更多 · ${photos.length} / ${library?.total ?? 0}`}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </SystemAppFrame>

      {selected && (
        <PhotoPreviewModal
          selected={selected}
          previewAvailable={previewAvailable}
          displayedQuery={displayedQuery}
          onClearSelected={() => setSelected(null)}
          onAskAgent={onAskAgent}
          onClose={onClose}
        />
      )}

      <HighRiskApprovalDialog
        open={pendingPlan !== null}
        title={
          pendingPlan?.cleanupOnly
            ? "清理旧照片索引？"
            : "建立本地照片智能索引？"
        }
        description={
          pendingPlan
            ? pendingCleanupImpact
              ? `当前图库已扫描为空。将清理 ${countLabel(pendingCleanupImpact.indexed)} 条旧照片索引和 ${countLabel(pendingCleanupImpact.faces)} 条人脸记录，共 ${countLabel(pendingCleanupImpact.derived)} 条关联索引记录。只清理索引，不删除、修改、移动或上传原图；人物名称和类别设置会保留。再次添加照片后可重新建立索引。${pendingPlan.warnings.map((warning) => warning.message).join(" ")}`
              : `设备将读取最多 ${countLabel(Math.min(pendingPlan.imageCount, pendingPlan.maxFiles))} 张照片，生成语义${pendingPlan.includeFaces ? "与人物" : ""}索引。原图不会被修改、移动或上传。${pendingPlan.warnings.map((warning) => warning.message).join(" ")}`
            : ""
        }
        targetLabel={
          pendingPlan
            ? pendingCleanupImpact
              ? `清理 ${countLabel(pendingCleanupImpact.derived)} 条索引记录 · 仅本机`
              : `照片 ${countLabel(pendingPlan.imageCount)} 张 · 仅本机`
            : undefined
        }
        confirmLabel={pendingPlan?.cleanupOnly ? "确认清理索引" : "开始建立"}
        onCancel={() => setPendingPlan(null)}
        onConfirm={confirmIndex}
      />
    </>
  );
}
