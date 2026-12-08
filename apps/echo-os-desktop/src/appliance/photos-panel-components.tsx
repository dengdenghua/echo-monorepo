import { useState } from "react";
import {
  BrainCircuitIcon,
  ImageIcon,
  Loader2Icon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  ScanFaceIcon,
  SearchIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react";

import type { DesktopAgentContext } from "./desktop-agent-context";
import {
  photoOriginalUrl,
  photoThumbnailUrl,
  type PhotoFeatureReadiness,
  type PhotoIndexJob,
  type PhotoItem,
  type PhotoReadiness,
  type PhotoStatus,
} from "@/appliance/photos";
import {
  countLabel,
  indexFailureMessage,
  indexResultSummary,
  modelFailureHint,
  modelLabel,
} from "./photos-panel-helpers";

export function ModelReadinessNotice({
  feature,
  label,
}: {
  feature?: PhotoFeatureReadiness;
  label: string;
}) {
  if (feature?.state === "loading")
    return (
      <p role="status" className="mt-3 text-xs leading-5 text-muted-foreground">
        <Loader2Icon className="mr-1 inline size-3.5 animate-spin" />
        {label}正在本机加载，请稍候。照片仍可浏览。
      </p>
    );
  if (feature?.state !== "load-failed") return null;
  // Render only fixed model labels and guidance, never runtime exceptions or paths.
  const hints = [
    ...new Set(
      (feature.modelErrors ?? []).map(
        ({ model, code }) => `${modelLabel(model)}：${modelFailureHint(code)}`,
      ),
    ),
  ];
  return (
    <div role="alert" className="mt-3 text-xs leading-5 text-warning">
      <p>{label}加载失败。</p>
      {(hints.length ? hints : [modelFailureHint()]).map((hint) => (
        <p key={hint}>{hint}</p>
      ))}
    </div>
  );
}

export function PhotoTile({
  photo,
  onOpen,
  previewAvailable,
}: {
  photo: PhotoItem;
  onOpen: () => void;
  previewAvailable: boolean;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group relative aspect-square overflow-hidden rounded-[16px] bg-card/52 text-left shadow-[0_8px_24px_rgba(51,65,85,.07)] transition hover:-translate-y-0.5 hover:shadow-[0_16px_32px_rgba(51,65,85,.14)]"
      aria-label={`查看 ${photo.name}`}
    >
      {failed || !previewAvailable ? (
        <span className="grid size-full place-items-center bg-muted text-muted-foreground">
          <ImageIcon className="size-9" strokeWidth={1.5} />
        </span>
      ) : (
        <img
          src={photoThumbnailUrl(photo.path)}
          alt={photo.name}
          loading="lazy"
          onError={() => setFailed(true)}
          className="size-full object-cover transition duration-300 group-hover:scale-[1.025]"
        />
      )}
      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-muted via-muted to-transparent px-3 pb-2.5 pt-9 opacity-0 transition group-hover:opacity-100">
        <span className="block truncate text-[12px] font-medium text-white">
          {photo.name}
        </span>
      </span>
      {photo.indexed && (
        <span className="absolute right-2 top-2 grid size-5 place-items-center rounded-full bg-scrim/35 text-white backdrop-blur-md">
          <SparklesIcon className="size-3" />
        </span>
      )}
    </button>
  );
}

export function Metric({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  /** A secondary figure (e.g. a share) set apart in a smaller muted size, so
   * "0" and "0%" never read as one decimal number. */
  detail?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="min-w-[104px] rounded-[16px] bg-card/58 px-3.5 py-3 shadow-[0_8px_22px_rgba(51,65,85,.05)]"
    >
      <div className="flex items-baseline gap-1.5 text-lg font-semibold tracking-tight text-foreground">
        <span>{value}</span>
        {detail && (
          <span className="text-xs font-medium tracking-normal text-muted-foreground">
            {detail}
          </span>
        )}
      </div>
      <div className="mt-0.5 text-[12px] font-medium text-muted-foreground">
        {label}
      </div>
    </div>
  );
}

export function PhotosIndexControls({
  includeFaces,
  onIncludeFacesChange,
  canManage,
  canCancel,
  canCleanup,
  facesAvailable,
  semanticAvailable,
  jobActive,
  planning,
  cancelPending,
  pausePending,
  resumePending,
  databaseExists,
  job,
  onBeginIndex,
  onPauseIndex,
  onResumeIndex,
  onCancelIndex,
}: {
  includeFaces: boolean;
  onIncludeFacesChange: (checked: boolean) => void;
  canManage: boolean;
  canCancel: boolean;
  canCleanup: boolean;
  facesAvailable: boolean;
  semanticAvailable: boolean;
  jobActive: boolean;
  planning: boolean;
  cancelPending: boolean;
  pausePending: boolean;
  resumePending: boolean;
  databaseExists?: boolean;
  job?: PhotoIndexJob;
  onBeginIndex: () => void;
  onPauseIndex: () => void;
  onResumeIndex: () => void;
  onCancelIndex: () => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2 rounded-full bg-card/58 p-1.5 pl-3">
      <label className="flex cursor-pointer items-center gap-2 text-[12px] font-medium text-muted-foreground">
        <ScanFaceIcon className="size-3.5" />
        人物聚类
        <input
          type="checkbox"
          checked={includeFaces}
          onChange={(event) => onIncludeFacesChange(event.currentTarget.checked)}
          disabled={
            !canManage ||
            canCleanup ||
            !facesAvailable ||
            jobActive ||
            cancelPending
          }
          className="size-3.5 accent-rose-500"
        />
      </label>
      <button
        type="button"
        onClick={onBeginIndex}
        disabled={
          planning ||
          jobActive ||
          cancelPending ||
          !canManage ||
          (!semanticAvailable && !canCleanup)
        }
        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-[12px] font-semibold text-primary-foreground shadow-sm transition hover:bg-primary disabled:cursor-not-allowed disabled:opacity-50"
      >
        {planning || jobActive || cancelPending ? (
          <Loader2Icon className="size-3.5 animate-spin" />
        ) : databaseExists ? (
          <RefreshCwIcon className="size-3.5" />
        ) : (
          <BrainCircuitIcon className="size-3.5" />
        )}
        {job?.state === "cancelling"
          ? job.cleanupOnly
            ? "正在停止索引清理"
            : "正在停止索引"
          : job?.state === "pausing"
            ? job.cleanupOnly
              ? "正在暂停索引清理"
              : "正在暂停索引"
            : job?.state === "paused"
              ? "索引已暂停"
              : job?.state === "running"
                ? job.cleanupOnly
                  ? "后台清理旧索引中"
                  : "后台索引中"
                : canCleanup
                  ? "清理旧索引"
                  : databaseExists
                    ? "更新智能索引"
                    : "建立智能索引"}
      </button>
      {canCancel && jobActive && job?.jobId && job.state === "running" && (
        <button
          type="button"
          onClick={onPauseIndex}
          disabled={pausePending || cancelPending || resumePending}
          className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold text-muted-foreground transition hover:bg-card/80 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pausePending ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <PauseIcon className="size-3.5" />
          )}
          {pausePending ? "正在请求暂停" : "暂停索引"}
        </button>
      )}
      {canCancel && jobActive && job?.jobId && job.state === "paused" && (
        <button
          type="button"
          onClick={onResumeIndex}
          disabled={resumePending || cancelPending || pausePending}
          className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold text-muted-foreground transition hover:bg-card/80 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {resumePending ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <PlayIcon className="size-3.5" />
          )}
          {resumePending ? "正在恢复" : "继续索引"}
        </button>
      )}
      {canCancel && jobActive && job?.jobId && (
        <button
          type="button"
          onClick={onCancelIndex}
          disabled={
            cancelPending ||
            pausePending ||
            resumePending ||
            job.state === "cancelling"
          }
          className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold text-muted-foreground transition hover:bg-card/80 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {cancelPending || job.state === "cancelling" ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <XIcon className="size-3.5" />
          )}
          {job.state === "cancelling"
            ? "正在停止"
            : job.state === "paused"
              ? "取消索引"
              : cancelPending
                ? "正在请求停止"
                : job.cleanupOnly
                  ? "停止清理"
                  : "停止索引"}
        </button>
      )}
    </div>
  );
}

export function PhotosIndexNotices({
  canManage,
  canCleanup,
  status,
  readiness,
  semanticAvailable,
  facesAvailable,
  secureReaderUnavailable,
  modelLoadFailed,
  modelLoading,
  cancelError,
  job,
  searchMode,
  libraryTotal,
}: {
  canManage: boolean;
  canCleanup: boolean;
  status: PhotoStatus | null;
  readiness?: PhotoReadiness;
  semanticAvailable: boolean;
  facesAvailable: boolean;
  secureReaderUnavailable: boolean;
  modelLoadFailed: boolean;
  modelLoading: boolean;
  cancelError: string | null;
  job?: PhotoIndexJob;
  searchMode: "semantic" | "filename" | null;
  libraryTotal?: number;
}) {
  return (
    <>
      {!canManage && (
        <p
          role="status"
          className="mt-3 text-xs leading-5 text-muted-foreground"
        >
          当前账户可浏览和搜索照片，建立索引需设备管理员操作。
        </p>
      )}
      {canCleanup && (
        <p
          role="status"
          className="mt-3 text-xs leading-5 text-muted-foreground"
        >
          当前图库为空，但仍有旧索引或关联记录。可以先预览影响范围，再确认清理；不会删除原图，无需加载模型。
        </p>
      )}
      {(status?.library.scanErrors ?? 0) > 0 && (
        <p role="alert" className="mt-3 text-xs leading-5 text-warning">
          部分照片目录未能读取，当前照片数量可能不完整。请检查目录权限和设备连接后刷新，再更新或清理索引。
        </p>
      )}
      {status && !semanticAvailable && (
        <p
          role="status"
          className="mt-3 text-xs leading-5 text-muted-foreground"
        >
          {secureReaderUnavailable
            ? "当前系统尚不支持相册所需的安全文件读取，可浏览照片目录和按文件名搜索。完整相册功能需在支持的设备系统上使用。"
            : readiness?.semantic.state === "disabled"
              ? "智能索引已关闭，可继续浏览照片和按文件名搜索。"
              : "智能索引组件尚未就绪，可继续浏览照片和按文件名搜索。请在设备上完成智能索引组件安装后刷新。"}
        </p>
      )}
      {semanticAvailable && !facesAvailable && (
        <p className="mt-3 text-xs leading-5 text-muted-foreground">
          人脸识别组件尚未就绪；可以先建立语义索引，按画面内容搜索。
        </p>
      )}
      <ModelReadinessNotice feature={readiness?.semantic} label="语义模型" />
      <ModelReadinessNotice feature={readiness?.faces} label="人物模型" />
      {modelLoadFailed && (
        <p className="mt-2 text-xs leading-5 text-muted-foreground">
          {canManage
            ? "修复后可重新建立智能索引，也可重新尝试搜索。"
            : "请设备管理员修复后重新建立智能索引。"}
          可继续浏览照片，搜索结果会标明使用语义还是文件名。
        </p>
      )}
      {semanticAvailable &&
        !canCleanup &&
        readiness?.modelDownloadMayBeRequired &&
        !modelLoadFailed &&
        !modelLoading && (
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            首次建立索引可能需要联网下载模型，照片在本机处理。
            {!readiness.semantic.modelsLoaded &&
              "语义模型加载成功后才能进行智能检索。"}
          </p>
        )}
      {canManage && cancelError && (
        <p role="alert" className="mt-3 text-xs leading-5 text-warning">
          {cancelError}
        </p>
      )}
      {job?.state === "cancelling" && (
        <p
          role="status"
          className="mt-3 text-xs leading-5 text-muted-foreground"
        >
          {job.cleanupOnly
            ? "正在停止索引清理，请稍候。原图不会被删除。"
            : "正在停止索引，请稍候。照片仍可浏览。"}
        </p>
      )}
      {job?.state === "pausing" && (
        <p
          role="status"
          className="mt-3 text-xs leading-5 text-muted-foreground"
        >
          {job.cleanupOnly
            ? "正在暂停索引清理，系统会在安全检查点释放资源。"
            : "正在暂停索引，系统会在安全检查点保留旧索引并释放资源。"}
        </p>
      )}
      {job?.state === "paused" && (
        <p
          role="status"
          className="mt-3 text-xs leading-5 text-muted-foreground"
        >
          {job.cleanupOnly
            ? "索引清理已暂停，旧索引仍可用；继续后会从安全检查点重新开始。"
            : "智能索引已暂停，旧索引仍可用；继续后会从安全检查点重新开始。"}
        </p>
      )}
      {job?.state === "cancelled" && (
        <p
          role="status"
          className="mt-3 text-xs leading-5 text-muted-foreground"
        >
          {job.cleanupOnly
            ? "本次索引清理已取消，可以重新预览后清理。原图未被删除。"
            : "本次索引已取消，可以重新更新。"}
        </p>
      )}
      {job?.state === "succeeded" && (
        <div
          role="status"
          className="mt-3 text-xs leading-5 text-muted-foreground"
        >
          <p>
            {job.cleanupOnly
              ? "旧照片索引及关联记录已清理，原图未被删除"
              : "智能索引已更新"}
            {typeof job.result?.indexed === "number" &&
            Number.isInteger(job.result.indexed) &&
            job.result.indexed >= 0
              ? job.cleanupOnly
                ? `，当前剩余 ${countLabel(job.result.indexed)} 条照片索引。`
                : `，当前共 ${countLabel(job.result.indexed)} 张照片。`
              : "。"}
          </p>
          {indexResultSummary(job.result) && (
            <p>{indexResultSummary(job.result)}</p>
          )}
        </div>
      )}
      {job?.state === "failed" && (
        <p role="alert" className="mt-3 text-xs leading-5 text-warning">
          {indexFailureMessage(
            job.error,
            job.result?.partial,
            job.cleanupOnly,
          )}
        </p>
      )}
      {searchMode && (
        <div className="mt-3 flex items-center gap-1.5 text-[12px] text-muted-foreground">
          {searchMode === "semantic" ? (
            <SparklesIcon className="size-3.5 text-core" />
          ) : (
            <SearchIcon className="size-3.5" />
          )}
          {searchMode === "semantic"
            ? `本地语义结果 · ${libraryTotal ?? 0} 张`
            : `智能索引未就绪，已按文件名查找 · ${libraryTotal ?? 0} 张`}
        </div>
      )}
      {(status?.library.unsafeLinksSkipped ?? 0) > 0 && (
        <p className="mt-2 text-[12px] text-muted-foreground">
          已安全跳过 {status?.library.unsafeLinksSkipped}{" "}
          个图片链接，不会读取链接目标。
        </p>
      )}
    </>
  );
}

export function PhotoPreviewModal({
  selected,
  previewAvailable,
  displayedQuery,
  onClearSelected,
  onAskAgent,
  onClose,
}: {
  selected: PhotoItem;
  previewAvailable: boolean;
  displayedQuery: string;
  onClearSelected: () => void;
  onAskAgent?: (context: DesktopAgentContext) => void;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[120] grid place-items-center bg-scrim/72 p-6 backdrop-blur-xl"
      data-desktop-interactive
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClearSelected();
      }}
    >
      <button
        type="button"
        aria-label="关闭照片预览"
        onClick={onClearSelected}
        className="absolute right-6 top-6 grid size-10 place-items-center rounded-full bg-card/12 text-white backdrop-blur-md hover:bg-card/20"
      >
        <XIcon className="size-5" />
      </button>
      <div className="max-h-full max-w-full text-center">
        {previewAvailable ? (
          <img
            src={photoOriginalUrl(selected.path)}
            alt={selected.name}
            className="mx-auto max-h-[calc(100vh-130px)] max-w-[min(900px,calc(100vw-60px))] rounded-[18px] object-contain shadow-2xl"
          />
        ) : (
          <p
            role="status"
            className="max-w-md text-sm leading-6 text-white/80"
          >
            当前设备无法安全生成照片预览，请根据下方路径在文件管理器中查看原文件。
          </p>
        )}
        <div className="mt-4 text-sm font-medium text-white">
          {selected.name}
        </div>
        <div className="mt-1 text-[12px] text-white/55">
          {selected.width && selected.height
            ? `${selected.width} × ${selected.height} · `
            : ""}
          {selected.path}
        </div>
        {onAskAgent && (
          <button
            type="button"
            className="mt-3 rounded-full bg-card/15 px-4 py-2 text-sm text-white hover:bg-card/25"
            onClick={() => {
              onAskAgent({
                app: "photos",
                kind: "photo",
                path: selected.path,
                query: displayedQuery,
              });
              onClearSelected();
              onClose();
            }}
          >
            交给 Agent
          </button>
        )}
      </div>
    </div>
  );
}
