/**
 * Echo OS NAS 文件管理器(原生路线)。
 *
 * 浏览宿主存储、拖放上传、下载/复制、删除→回收站、回收站恢复/清空。
 * 删除一律走回收站(硬约束),物理删除仅"清空回收站"一条显式路径。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppWindowIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  Clock3Icon,
  ChevronRightIcon,
  CopyIcon,
  DatabaseIcon,
  DownloadIcon,
  EyeIcon,
  FileIcon,
  FolderIcon,
  Grid2X2Icon,
  HardDriveIcon,
  HomeIcon,
  ListIcon,
  Link2Icon,
  Loader2Icon,
  MessageSquareIcon,
  MoreHorizontalIcon,
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  SearchIcon,
  SparklesIcon,
  Trash2Icon,
  UploadCloudIcon,
  FolderSyncIcon,
  XIcon,
} from "lucide-react";

import {
  copyEntry,
  downloadFile,
  emptyTrash,
  FileServiceUnavailableError,
  FolderNotFoundError,
  formatSize,
  listDir,
  listTrash,
  restoreTrash,
  trashEntry,
  uploadFile,
  ResumableUploadController,
  type FileEntry,
  type TrashEntry,
} from "@/appliance/files";
import { requestHighRiskApproval } from "@/appliance/approval";
import { authHeader } from "@/appliance/auth";
import {
  RELAY_CONTEXT_TO_WORKBENCH_EVENT,
  resolveAgentAppUrl,
} from "@/appliance/agent-workspace";
import { HighRiskApprovalDialog } from "@/appliance/high-risk-approval-dialog";
import { FileOrganizationPanel } from "@/appliance/file-organization-panel";
import { FileSharePanel } from "@/appliance/file-share-panel";
import { LocalTimeMachineBar } from "@/appliance/local-time-machine-bar";
import { revealFileRequest } from "@/appliance/desktop-actions";
import type { DesktopAgentContext } from "./desktop-agent-context";
import {
  SystemAppTrafficLights,
  useInSystemAppWindow,
} from "@/appliance/system-app-window";
import { cn } from "@/lib/utils";
import {
  answerStorage,
  searchStorage,
  type StorageHit,
} from "@/appliance/storage";

type FinderSidebarTarget =
  | "recent"
  | "applications"
  | "home"
  | "desktop"
  | "downloads"
  | "nas";

const FINDER_TARGET_LABELS: Record<FinderSidebarTarget, string> = {
  recent: "最近使用",
  applications: "应用程序",
  home: "个人",
  desktop: "桌面",
  downloads: "下载",
  nas: "NAS",
};

const QUICKLOOK_IMAGE_EXTS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "svg",
  "bmp",
]);
const QUICKLOOK_TEXT_EXTS = new Set([
  "txt",
  "md",
  "markdown",
  "json",
  "ts",
  "tsx",
  "js",
  "jsx",
  "py",
  "css",
  "html",
  "xml",
  "csv",
  "log",
  "yml",
  "yaml",
  "toml",
  "ini",
  "sh",
]);
const QUICKLOOK_PDF_EXTS = new Set(["pdf"]);
const QUICKLOOK_VIDEO_EXTS = new Set(["mp4", "webm", "mov"]);
const QUICKLOOK_AUDIO_EXTS = new Set(["mp3", "wav", "m4a", "ogg"]);

function quickLookKind(
  name: string,
): "image" | "text" | "pdf" | "video" | "audio" | "meta" {
  const dot = name.lastIndexOf(".");
  const ext = dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
  if (QUICKLOOK_IMAGE_EXTS.has(ext)) return "image";
  if (QUICKLOOK_TEXT_EXTS.has(ext)) return "text";
  if (QUICKLOOK_PDF_EXTS.has(ext)) return "pdf";
  if (QUICKLOOK_VIDEO_EXTS.has(ext)) return "video";
  if (QUICKLOOK_AUDIO_EXTS.has(ext)) return "audio";
  return "meta";
}

function siblingCopyPath(entry: FileEntry): string {
  const slash = entry.path.lastIndexOf("/");
  const parent = slash >= 0 ? entry.path.slice(0, slash + 1) : "";
  const name = slash >= 0 ? entry.path.slice(slash + 1) : entry.path;
  if (entry.kind === "dir") return `${parent}${name} 副本`;
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return `${parent}${name} 副本`;
  return `${parent}${name.slice(0, dot)} 副本${name.slice(dot)}`;
}

function Breadcrumb({
  path,
  onNavigate,
}: {
  path: string;
  onNavigate: (p: string) => void;
}) {
  const parts = path ? path.split("/") : [];
  return (
    <div className="flex min-w-0 items-center gap-1 overflow-x-auto text-sm">
      <button
        type="button"
        onClick={() => onNavigate("")}
        className="shrink-0 rounded-md px-2 py-0.5 font-medium text-foreground transition hover:bg-foreground/8"
      >
        NAS
      </button>
      {parts.map((part, i) => {
        const sub = parts.slice(0, i + 1).join("/");
        return (
          <span key={sub} className="flex shrink-0 items-center gap-1">
            <ChevronRightIcon className="size-3.5 text-muted-foreground" />
            <button
              type="button"
              onClick={() => onNavigate(sub)}
              className="rounded-md px-2 py-0.5 text-foreground transition hover:bg-foreground/8"
            >
              {part}
            </button>
          </span>
        );
      })}
    </div>
  );
}

export function FileManager({
  openRequest,
  initialShowTrash = false,
  onAskAgent,
  onClose,
  onOpenSettings,
  onOpenSystemFiles,
}: {
  openRequest?: { path: string; selectedPath?: string } | null;
  initialShowTrash?: boolean;
  onAskAgent?: (context: DesktopAgentContext) => void;
  onClose: () => void;
  onOpenSettings?: () => void;
  onOpenSystemFiles?: () => void;
}) {
  const inWindow = useInSystemAppWindow();
  const finderRootRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const directoryRequest = useRef(0);
  const uploadControlRef = useRef<ResumableUploadController | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const [path, setPath] = useState("");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [quickLookEntry, setQuickLookEntry] = useState<FileEntry | null>(null);
  const [quickLookLoading, setQuickLookLoading] = useState(false);
  const [quickLookText, setQuickLookText] = useState<string | null>(null);
  const [quickLookObjectUrl, setQuickLookObjectUrl] = useState<string | null>(
    null,
  );
  const [quickLookError, setQuickLookError] = useState<string | null>(null);
  const selectedRow = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!openRequest) return;
    setPath(openRequest.path);
    setSelectedPath(openRequest.selectedPath ?? null);
    setOrganizationPath(null);
    setSidebarTarget("nas");
    setShowTrash(false);
  }, [openRequest]);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  useEffect(() => {
    selectedRow.current?.scrollIntoView?.({ block: "nearest" });
  }, [entries, selectedPath]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fileServiceUnavailable, setFileServiceUnavailable] = useState(false);
  const [missingFolder, setMissingFolder] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [transfer, setTransfer] = useState<{
    kind: "upload" | "download";
    name: string;
    percent: number;
    paused?: boolean;
  } | null>(null);
  const [showTrash, setShowTrash] = useState(initialShowTrash);
  useEffect(() => {
    if (initialShowTrash) {
      setShowTrash(true);
      setSidebarTarget("nas");
      // 文件窗口常驻：上一个目录的读取错误不能带进回收站视图。
      setError(null);
    }
  }, [initialShowTrash]);
  const [sidebarTarget, setSidebarTarget] =
    useState<FinderSidebarTarget>("nas");
  const [trash, setTrash] = useState<TrashEntry[]>([]);
  const [emptyApprovalOpen, setEmptyApprovalOpen] = useState(false);
  const [showAiPanel, setShowAiPanel] = useState(false);
  const [organizationPath, setOrganizationPath] = useState<string | null>(null);
  const [showSharePanel, setShowSharePanel] = useState(false);
  const [aiQuery, setAiQuery] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiResults, setAiResults] = useState<{
    answer?: string;
    hits: StorageHit[];
    unavailable: boolean;
    message?: string;
  } | null>(null);

  const refresh = useCallback(() => {
    const request = ++directoryRequest.current;
    setLoading(true);
    setError(null);
    setMissingFolder(null);
    listDir(path)
      .then((r) => {
        if (request !== directoryRequest.current) return;
        setEntries(r.entries);
        setFileServiceUnavailable(false);
      })
      .catch((e) => {
        if (request !== directoryRequest.current) return;
        if (e instanceof FolderNotFoundError) {
          setEntries([]);
          setFileServiceUnavailable(false);
          setMissingFolder(e.path);
          return;
        }
        if (e instanceof FileServiceUnavailableError) {
          setEntries([]);
          setFileServiceUnavailable(true);
          return;
        }
        setFileServiceUnavailable(false);
        setError(e instanceof Error ? e.message : "读取失败");
      })
      .finally(() => {
        if (request === directoryRequest.current) setLoading(false);
      });
  }, [path]);

  useEffect(() => {
    if (!showTrash && sidebarTarget === "nas") refresh();
    return () => {
      directoryRequest.current += 1;
    };
  }, [refresh, showTrash, sidebarTarget, openRequest]);

  const selectSidebarTarget = (target: FinderSidebarTarget) => {
    setSidebarTarget(target);
    setShowTrash(false);
    setPath("");
    setEntries([]);
    setError(null);
    setFileServiceUnavailable(false);
  };

  const refreshTrash = useCallback(() => {
    listTrash()
      .then((r) => setTrash(r.entries))
      .catch(() => setTrash([]));
  }, []);

  useEffect(() => {
    if (showTrash) refreshTrash();
  }, [showTrash, refreshTrash]);

  useEffect(() => {
    if (!quickLookEntry) {
      setQuickLookLoading(false);
      setQuickLookText(null);
      setQuickLookError(null);
      setQuickLookObjectUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      return;
    }
    const kind = quickLookKind(quickLookEntry.name);
    if (kind === "meta") {
      setQuickLookLoading(false);
      setQuickLookText(null);
      setQuickLookError(null);
      setQuickLookObjectUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      return;
    }
    const abort = new AbortController();
    let createdUrl: string | null = null;
    setQuickLookLoading(true);
    setQuickLookText(null);
    setQuickLookError(null);
    setQuickLookObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    const nativePreview = (
      window as unknown as {
        echo?: {
          desktop?: {
            readFilePreview?: (targetPath: string) => Promise<{
              ok?: boolean;
              kind?: "text" | "image" | "meta";
              text?: string;
              dataUrl?: string;
              error?: string;
            }>;
          };
        };
      }
    ).echo?.desktop?.readFilePreview;
    const isAbsoluteLocalPath = /^([A-Za-z]:[\\/]|\/)/.test(quickLookEntry.path);
    if (isAbsoluteLocalPath && nativePreview) {
      void nativePreview(quickLookEntry.path)
        .then((res) => {
          if (abort.signal.aborted) return;
          if (!res?.ok) {
            setQuickLookError(res?.error || "本机预览加载失败");
          } else if (res.kind === "text") {
            setQuickLookText(res.text ?? "");
          } else if (res.kind === "image" && res.dataUrl) {
            setQuickLookObjectUrl(res.dataUrl);
          }
        })
        .catch((err) => {
          if (!abort.signal.aborted) {
            setQuickLookError(err instanceof Error ? err.message : "预览加载失败");
          }
        })
        .finally(() => {
          if (!abort.signal.aborted) setQuickLookLoading(false);
        });
      return () => {
        abort.abort();
      };
    }
    fetch(
      `/api/appliance/files/download?path=${encodeURIComponent(quickLookEntry.path)}`,
      { headers: authHeader(), signal: abort.signal },
    )
      .then(async (res) => {
        if (!res.ok) throw new Error(`预览加载失败 (${res.status})`);
        if (kind === "text") {
          const text = await res.text();
          if (abort.signal.aborted) return;
          const MAX_CHARS = 128 * 1024;
          setQuickLookText(
            text.length > MAX_CHARS
              ? `${text.slice(0, MAX_CHARS)}\n\n…（文件过大，已截断至前 128 KB）`
              : text,
          );
        } else {
          const blob = await res.blob();
          if (abort.signal.aborted) return;
          createdUrl = URL.createObjectURL(blob);
          setQuickLookObjectUrl(createdUrl);
        }
      })
      .catch((err) => {
        if (!abort.signal.aborted) {
          setQuickLookError(err instanceof Error ? err.message : "预览加载失败");
        }
      })
      .finally(() => {
        if (!abort.signal.aborted) setQuickLookLoading(false);
      });
    return () => {
      abort.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [quickLookEntry]);

  useEffect(() => {
    const fileEntries = entries.filter((item) => item.kind === "file");
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (showSharePanel || organizationPath !== null || emptyApprovalOpen) {
        return;
      }
      if (quickLookEntry) {
        if (event.key === "Escape" || event.key === " " || event.code === "Space") {
          event.preventDefault();
          event.stopPropagation();
          setQuickLookEntry(null);
          return;
        }
        if (
          event.key === "ArrowDown" ||
          event.key === "ArrowRight" ||
          event.key === "ArrowUp" ||
          event.key === "ArrowLeft"
        ) {
          if (fileEntries.length === 0) return;
          event.preventDefault();
          event.stopPropagation();
          const currentIdx = fileEntries.findIndex(
            (item) => item.path === quickLookEntry.path,
          );
          const step =
            event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
          const nextIdx =
            currentIdx >= 0
              ? (currentIdx + step + fileEntries.length) % fileEntries.length
              : 0;
          const nextEntry = fileEntries[nextIdx];
          if (nextEntry) {
            setSelectedPath(nextEntry.path);
            setQuickLookEntry(nextEntry);
          }
        }
        return;
      }
      if (
        (event.key === " " || event.code === "Space") &&
        selectedPath &&
        !showTrash &&
        sidebarTarget === "nas"
      ) {
        const insideFinder =
          Boolean(target && finderRootRef.current?.contains(target)) ||
          (target === document.body &&
            document.querySelector(".macos-desktop-root") === null);
        if (!insideFinder) return;
        const selectedFile = fileEntries.find(
          (item) => item.path === selectedPath,
        );
        if (!selectedFile) return;
        event.preventDefault();
        event.stopPropagation();
        setQuickLookEntry(selectedFile);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    emptyApprovalOpen,
    entries,
    organizationPath,
    quickLookEntry,
    selectedPath,
    showSharePanel,
    showTrash,
    sidebarTarget,
  ]);

  const onDelete = async (entry: FileEntry) => {
    setBusy(`delete:${entry.path}`);
    try {
      await trashEntry(entry.path);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "删除失败");
    } finally {
      setBusy(null);
    }
  };

  const onUpload = useCallback(
    async (files: File[]) => {
      if (files.length === 0 || showTrash || fileServiceUnavailable) return;
      setError(null);
      const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
      let completedBytes = 0;
      const control = new ResumableUploadController();
      uploadControlRef.current = control;
      try {
        for (const file of files) {
          setTransfer({ kind: "upload", name: file.name, percent: 0 });
          await uploadFile(
            path,
            file,
            (progress) => {
              const currentBytes = progress.total > 0 ? progress.loaded : 0;
              const percent =
                totalBytes > 0
                  ? Math.round(
                      ((completedBytes + currentBytes) / totalBytes) * 100,
                    )
                  : progress.percent;
              setTransfer((current) => ({
                kind: "upload",
                name: file.name,
                percent: Math.min(100, percent),
                paused: current?.paused,
              }));
            },
            { control },
          );
          completedBytes += file.size;
        }
        refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "上传失败");
      } finally {
        uploadControlRef.current = null;
        setTransfer(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    },
    [fileServiceUnavailable, path, refresh, showTrash],
  );

  const onDownload = async (entry: FileEntry) => {
    const controller = new AbortController();
    downloadAbortRef.current = controller;
    setBusy(`download:${entry.path}`);
    setError(null);
    setTransfer({ kind: "download", name: entry.name, percent: 0 });
    try {
      await downloadFile(
        entry.path,
        entry.name,
        (progress) => {
          setTransfer({
            kind: "download",
            name: entry.name,
            percent: progress.percent,
          });
        },
        { signal: controller.signal },
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "下载失败");
    } finally {
      downloadAbortRef.current = null;
      setBusy(null);
      setTransfer(null);
    }
  };

  const onCopy = async (entry: FileEntry) => {
    setBusy(`copy:${entry.path}`);
    setError(null);
    try {
      await copyEntry(entry.path, siblingCopyPath(entry));
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "复制失败");
    } finally {
      setBusy(null);
    }
  };

  const onRestore = async (id: string) => {
    setBusy(id);
    try {
      await restoreTrash(id);
      refreshTrash();
    } finally {
      setBusy(null);
    }
  };

  const onEmpty = () => setEmptyApprovalOpen(true);

  const confirmEmpty = async (password: string) => {
    setBusy("__empty__");
    try {
      const approval = await requestHighRiskApproval(
        "files.trash.empty",
        "recycle-bin",
        password,
      );
      await emptyTrash(approval.approvalToken);
      refreshTrash();
      setEmptyApprovalOpen(false);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      ref={finderRootRef}
      className={inWindow ? "relative size-full" : "absolute inset-0 z-[70]"}
      data-desktop-interactive
    >
      {!inWindow && (
        <button
          type="button"
          className="absolute inset-0 bg-transparent"
          onClick={onClose}
          aria-label="关闭文件管理器"
        />
      )}
      <section
        aria-label={inWindow ? "文件" : undefined}
        className={cn("mac-finder-window", inWindow && "is-in-window")}
        data-liquid-surface={inWindow ? undefined : "ultra-thick"}
      >
        <header className="mac-finder-toolbar">
          <div className="mac-finder-traffic">
            <button
              type="button"
              onClick={() => setShowSharePanel(true)}
              disabled={
                showTrash ||
                sidebarTarget !== "nas" ||
                entries.find((entry) => entry.path === selectedPath)?.kind !==
                  "file"
              }
              aria-label="分享所选文件"
              title="创建或管理外部分享链接"
            >
              <Link2Icon />
            </button>
            {/* 窗口形态由系统提供红绿灯。 */}
            {!inWindow && (
              <SystemAppTrafficLights closeLabel="关闭" onClose={onClose} />
            )}
          </div>
          <div className="mac-finder-navigation">
            <button
              type="button"
              onClick={() => setPath("")}
              disabled={!path || showTrash || sidebarTarget !== "nas"}
              aria-label="后退"
            >
              <ArrowLeftIcon />
            </button>
            <button type="button" disabled aria-label="前进">
              <ArrowRightIcon />
            </button>
          </div>
          <div className="mac-finder-location">
            {showTrash ? (
              <h2>
                <Trash2Icon />
                回收站
              </h2>
            ) : sidebarTarget === "nas" ? (
              <Breadcrumb path={path} onNavigate={setPath} />
            ) : (
              <h2>
                <FolderIcon />
                {FINDER_TARGET_LABELS[sidebarTarget]}
              </h2>
            )}
          </div>
          <div className="mac-finder-actions">
            <button
              type="button"
              aria-label="整理此目录"
              title="按年月整理此目录的发票"
              disabled={
                showTrash ||
                sidebarTarget !== "nas" ||
                fileServiceUnavailable ||
                loading ||
                busy !== null
              }
              onClick={() => setOrganizationPath(path)}
            >
              <FolderSyncIcon />
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={
                showTrash ||
                sidebarTarget !== "nas" ||
                fileServiceUnavailable ||
                transfer?.kind === "upload"
              }
              aria-label="上传文件"
              title="上传文件"
            >
              <UploadCloudIcon />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              onChange={(event) =>
                void onUpload(Array.from(event.currentTarget.files ?? []))
              }
            />
            <span className="mac-finder-toolbar-divider" aria-hidden="true" />
            <button type="button" aria-label="图标显示">
              <Grid2X2Icon />
            </button>
            <button type="button" aria-label="列表显示" className="is-active">
              <ListIcon />
            </button>
            <span className="mac-finder-toolbar-divider" aria-hidden="true" />
            <button
              type="button"
              onClick={() => {
                if (!onAskAgent) {
                  setShowAiPanel((value) => !value);
                  return;
                }
                const selected = entries.find(
                  (entry) => entry.path === selectedPath,
                );
                onAskAgent({
                  app: "files",
                  kind:
                    selected?.kind === "dir" || !selected
                      ? "directory"
                      : "file",
                  path: selected?.path ?? path,
                });
              }}
              disabled={
                !!onAskAgent &&
                (showTrash ||
                  sidebarTarget !== "nas" ||
                  fileServiceUnavailable ||
                  loading)
              }
              className={showAiPanel ? "is-active" : ""}
              aria-label={onAskAgent ? "交给 Agent" : "AI 问答"}
              title={onAskAgent ? "将选中对象或当前目录交给 Agent" : "AI 问答"}
            >
              <MessageSquareIcon />
            </button>
            <button
              type="button"
              onClick={() =>
                window.open(
                  resolveAgentAppUrl("/workspace/storage"),
                  "_blank",
                  "noopener,noreferrer",
                )
              }
              aria-label="文件管家"
              title="在文件管家中管理文档库"
            >
              <DatabaseIcon />
            </button>
            <button
              type="button"
              onClick={() => {
                setSidebarTarget("nas");
                setPath("");
                setError(null);
                setShowTrash((value) => !value);
              }}
              className={showTrash ? "is-active" : ""}
              aria-label={showTrash ? "返回文件" : "回收站"}
            >
              <Trash2Icon />
            </button>
            <button type="button" aria-label="更多">
              <MoreHorizontalIcon />
            </button>
          </div>
        </header>

        <div className="mac-finder-main">
          <aside className="mac-finder-sidebar">
            {/* 本机位置由宿主系统管理：只有接入系统文件管理器时才列出，
                点进去能打开系统文件；网页会话里只显示 NAS。 */}
            {onOpenSystemFiles && (
              <>
                <p>个人收藏</p>
                <button
                  type="button"
                  className={sidebarTarget === "recent" ? "is-selected" : ""}
                  onClick={() => selectSidebarTarget("recent")}
                >
                  <Clock3Icon className="text-muted-foreground" />
                  最近使用
                </button>
                <button
                  type="button"
                  className={
                    sidebarTarget === "applications" ? "is-selected" : ""
                  }
                  onClick={() => selectSidebarTarget("applications")}
                >
                  <AppWindowIcon className="text-muted-foreground" />
                  应用程序
                </button>
                <button
                  type="button"
                  className={sidebarTarget === "home" ? "is-selected" : ""}
                  onClick={() => selectSidebarTarget("home")}
                >
                  <HomeIcon className="text-muted-foreground" />
                  个人
                </button>
                <button
                  type="button"
                  className={sidebarTarget === "desktop" ? "is-selected" : ""}
                  onClick={() => selectSidebarTarget("desktop")}
                >
                  <FolderIcon className="text-muted-foreground" />
                  桌面
                </button>
                <button
                  type="button"
                  className={sidebarTarget === "downloads" ? "is-selected" : ""}
                  onClick={() => selectSidebarTarget("downloads")}
                >
                  <DownloadIcon className="text-muted-foreground" />
                  下载
                </button>
              </>
            )}
            <p>位置</p>
            {onOpenSystemFiles && (
              <button type="button" onClick={onOpenSystemFiles}>
                <HardDriveIcon />
                Echo HD
              </button>
            )}
            <button
              type="button"
              className={sidebarTarget === "nas" ? "is-selected" : ""}
              onClick={() => {
                setSidebarTarget("nas");
                setShowTrash(false);
                setPath("");
                setEntries([]);
                setError(null);
                setFileServiceUnavailable(false);
              }}
            >
              <DatabaseIcon />
              NAS
            </button>
          </aside>

          <div
            className="mac-finder-content"
            onDragOver={(event) => {
              if (
                showTrash ||
                sidebarTarget !== "nas" ||
                fileServiceUnavailable
              )
                return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
              setDragActive(true);
            }}
            onDragLeave={(event) => {
              const next = event.relatedTarget;
              if (
                !(next instanceof Node) ||
                !event.currentTarget.contains(next)
              ) {
                setDragActive(false);
              }
            }}
            onDrop={(event) => {
              if (
                showTrash ||
                sidebarTarget !== "nas" ||
                fileServiceUnavailable
              )
                return;
              event.preventDefault();
              setDragActive(false);
              void onUpload(Array.from(event.dataTransfer.files));
            }}
          >
            {showAiPanel && (
              <AiDocPanel
                query={aiQuery}
                onQueryChange={setAiQuery}
                loading={aiLoading}
                results={aiResults}
                onSearch={async (q, mode) => {
                  setAiLoading(true);
                  setAiResults(null);
                  try {
                    if (mode === "answer") {
                      const r = await answerStorage(q);
                      setAiResults({
                        answer: r.answer,
                        hits: r.citations || [],
                        unavailable: !r.available,
                        message: r.error,
                      });
                    } else {
                      const r = await searchStorage(q);
                      setAiResults({
                        hits: r.hits,
                        unavailable: !r.available,
                        message: r.message || r.error,
                      });
                    }
                  } finally {
                    setAiLoading(false);
                  }
                }}
              />
            )}

            {error && <div className="mac-finder-error">{error}</div>}

            {transfer && (
              <div className="mac-finder-transfer" role="status">
                {transfer.kind === "upload" ? (
                  <UploadCloudIcon />
                ) : (
                  <DownloadIcon />
                )}
                <span>
                  {transfer.kind === "upload" ? "正在上传" : "正在下载"} ·{" "}
                  {transfer.name}
                </span>
                <div className="mac-finder-transfer-progress">
                  <i style={{ width: `${transfer.percent}%` }} />
                </div>
                <strong>
                  {transfer.percent > 0 ? `${transfer.percent}%` : "…"}
                </strong>
                {transfer.kind === "upload" && (
                  <div className="mac-finder-transfer-actions">
                    <button
                      type="button"
                      className="rounded-md p-1 text-muted-foreground hover:bg-foreground/8"
                      aria-label={transfer.paused ? "继续上传" : "暂停上传"}
                      onClick={() => {
                        const control = uploadControlRef.current;
                        if (!control) return;
                        if (control.isPaused) control.resume();
                        else control.pause();
                        setTransfer((current) =>
                          current
                            ? { ...current, paused: control.isPaused }
                            : current,
                        );
                      }}
                    >
                      {transfer.paused ? (
                        <PlayIcon className="size-3.5" />
                      ) : (
                        <PauseIcon className="size-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      className="rounded-md p-1 text-muted-foreground hover:bg-breach/10 hover:text-breach"
                      aria-label="取消上传"
                      onClick={() => uploadControlRef.current?.cancel()}
                    >
                      <XIcon className="size-3.5" />
                    </button>
                  </div>
                )}
                {transfer.kind === "download" && (
                  <div className="mac-finder-transfer-actions">
                    <button
                      type="button"
                      className="rounded-md p-1 text-muted-foreground hover:bg-breach/10 hover:text-breach"
                      aria-label="取消下载"
                      onClick={() => downloadAbortRef.current?.abort()}
                    >
                      <XIcon className="size-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}

            <div
              className={`mac-finder-list${dragActive ? " is-drop-target" : ""}`}
            >
              {showTrash ? (
                <TrashView
                  trash={trash}
                  busy={busy}
                  onRestore={onRestore}
                  onEmpty={onEmpty}
                />
              ) : sidebarTarget !== "nas" ? (
                <div
                  className="mac-finder-empty mac-finder-local-empty"
                  role="status"
                >
                  <FolderIcon
                    className="size-14 text-muted-foreground"
                    strokeWidth={1.25}
                  />
                  <strong>{FINDER_TARGET_LABELS[sidebarTarget]}</strong>
                  <span>
                    此位置由宿主系统管理，当前桌面会话未接入本地文件桥接。
                  </span>
                  {onOpenSystemFiles && (
                    <button
                      type="button"
                      onClick={onOpenSystemFiles}
                      className="mt-3 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-foreground/5"
                    >
                      打开系统文件
                    </button>
                  )}
                </div>
              ) : loading ? (
                <div className="mac-finder-empty">
                  <Loader2Icon className="size-5 animate-spin" />
                </div>
              ) : fileServiceUnavailable ? (
                <div className="mac-finder-empty" role="status">
                  <HardDriveIcon
                    className="size-14 text-muted-foreground"
                    strokeWidth={1.25}
                  />
                  <strong>NAS 文件服务尚未启用</strong>
                  <span>
                    完成存储配置后即可浏览、上传和管理此设备上的文件。
                  </span>
                  <div className="mt-2 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={refresh}
                      className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-foreground/5"
                    >
                      重试连接
                    </button>
                    {onOpenSettings && (
                      <button
                        type="button"
                        onClick={onOpenSettings}
                        className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition hover:bg-primary/90"
                      >
                        打开系统设置
                      </button>
                    )}
                  </div>
                </div>
              ) : missingFolder ? (
                <div className="mac-finder-empty" role="status">
                  <FolderIcon
                    className="size-14 text-muted-foreground"
                    strokeWidth={1.25}
                  />
                  <strong>找不到这个文件夹</strong>
                  <span>“{missingFolder}”可能尚未创建，或已被移动。</span>
                  <button
                    type="button"
                    onClick={() => setPath("")}
                    className="mt-3 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-foreground/5"
                  >
                    返回 NAS
                  </button>
                </div>
              ) : entries.length === 0 ? (
                <div className="mac-finder-empty">
                  <FolderIcon
                    className="size-14 text-muted-foreground"
                    strokeWidth={1.25}
                  />
                  <strong>此文件夹为空</strong>
                  <span>拖移文件到此处即可存储在 NAS 中</span>
                </div>
              ) : (
                <ul className="mac-finder-table">
                  <li className="mac-finder-table-head">
                    <span>名称</span>
                    <span>大小</span>
                    <span>种类</span>
                  </li>
                  {entries.map((entry) => (
                    <li
                      key={entry.path}
                      className="group"
                      ref={
                        selectedPath === entry.path ? selectedRow : undefined
                      }
                      data-selected={selectedPath === entry.path || undefined}
                      style={
                        selectedPath === entry.path
                          ? { backgroundColor: "rgba(59, 130, 246, 0.16)" }
                          : undefined
                      }
                    >
                      <button
                        type="button"
                        aria-pressed={selectedPath === entry.path}
                        onClick={() => setSelectedPath(entry.path)}
                        onDoubleClick={() => {
                          if (entry.kind === "dir") setPath(entry.path);
                          else void onDownload(entry);
                        }}
                      >
                        {entry.kind === "dir" ? (
                          <FolderIcon className="text-muted-foreground" />
                        ) : (
                          <FileIcon className="text-muted-foreground" />
                        )}
                        <span>{entry.name}</span>
                      </button>
                      <span>
                        {entry.kind === "file" ? formatSize(entry.size) : "--"}
                      </span>
                      <span>{entry.kind === "dir" ? "文件夹" : "文稿"}</span>
                      <div className="mac-finder-row-actions">
                        {entry.kind === "file" && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedPath(entry.path);
                              setQuickLookEntry(entry);
                            }}
                            disabled={busy !== null}
                            title="空格键快速预览"
                            aria-label={`预览 ${entry.name}`}
                          >
                            <EyeIcon />
                          </button>
                        )}
                        {entry.kind === "file" && (
                          <button
                            type="button"
                            onClick={() => void onDownload(entry)}
                            disabled={busy !== null}
                            title="下载"
                            aria-label={`下载 ${entry.name}`}
                          >
                            {busy === `download:${entry.path}` ? (
                              <Loader2Icon className="animate-spin" />
                            ) : (
                              <DownloadIcon />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void onCopy(entry)}
                          disabled={busy !== null}
                          title="复制副本"
                          aria-label={`复制 ${entry.name}`}
                        >
                          {busy === `copy:${entry.path}` ? (
                            <Loader2Icon className="animate-spin" />
                          ) : (
                            <CopyIcon />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDelete(entry)}
                          disabled={busy !== null}
                          title="移入回收站"
                          aria-label={`删除 ${entry.name}`}
                          className="mac-finder-delete"
                        >
                          {busy === `delete:${entry.path}` ? (
                            <Loader2Icon className="animate-spin" />
                          ) : (
                            <Trash2Icon />
                          )}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {dragActive && (
                <div className="mac-finder-drop-overlay">
                  <UploadCloudIcon />
                  <strong>松开以上传到 {path || "NAS"}</strong>
                  <span>重名文件不会被覆盖</span>
                </div>
              )}
            </div>
            <LocalTimeMachineBar />
            <footer className="mac-finder-status">
              {sidebarTarget !== "nas"
                ? "本地位置"
                : fileServiceUnavailable
                  ? "NAS 服务未连接"
                  : showTrash
                    ? `${trash.length} 个项目`
                    : `${entries.length} 个项目`}
              <span>
                {sidebarTarget !== "nas"
                  ? "等待系统文件桥接"
                  : fileServiceUnavailable
                    ? "等待配置"
                    : "本地安全存储"}
              </span>
            </footer>
          </div>
        </div>
      </section>
      <HighRiskApprovalDialog
        open={emptyApprovalOpen}
        title="永久清空回收站？"
        description={`将永久删除回收站中的 ${trash.length} 个项目，此操作无法撤销。`}
        targetLabel="回收站 · 物理删除"
        confirmLabel="永久删除"
        destructive
        onCancel={() => setEmptyApprovalOpen(false)}
        onConfirm={confirmEmpty}
      />
      {organizationPath !== null && (
        <FileOrganizationPanel
          key={organizationPath}
          path={organizationPath}
          onClose={() => setOrganizationPath(null)}
          onChanged={refresh}
          onReveal={(target) => {
            const request = revealFileRequest(target);
            if (!request) return;
            setOrganizationPath(null);
            setShowTrash(false);
            setSidebarTarget("nas");
            setSelectedPath(request.selectedPath);
            if (request.path === path) refresh();
            else setPath(request.path);
          }}
        />
      )}
      {showSharePanel && (
        <FileSharePanel
          selected={
            entries.find((entry) => entry.path === selectedPath) ?? null
          }
          onClose={() => setShowSharePanel(false)}
        />
      )}
      {quickLookEntry && (
        <div
          data-testid="finder-quicklook-modal"
          role="dialog"
          aria-modal="true"
          aria-label={`快速预览 ${quickLookEntry.name}`}
          className="fixed inset-0 z-[130] flex items-center justify-center bg-black/45 p-4 backdrop-blur-md"
          onClick={() => setQuickLookEntry(null)}
        >
          <div
            className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-card/92 text-foreground shadow-2xl backdrop-blur-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <EyeIcon className="size-4 shrink-0 text-core" aria-hidden />
                <span className="truncate text-sm font-semibold">
                  {quickLookEntry.name}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {formatSize(quickLookEntry.size)}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  data-testid="quicklook-ask-ai"
                  onClick={() => {
                    const entry = quickLookEntry;
                    setQuickLookEntry(null);
                    window.dispatchEvent(
                      new CustomEvent(RELAY_CONTEXT_TO_WORKBENCH_EVENT, {
                        detail: {
                          title: `文件分析 · ${entry.name}`,
                          prompt: `请帮我分析 NAS 文件「${entry.path}」（${formatSize(entry.size)}），总结核心内容并给出整理或后续处理建议。`,
                        },
                      }),
                    );
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-core/15 px-2.5 py-1 text-xs font-semibold text-core transition-colors hover:bg-core/25"
                >
                  <SparklesIcon className="size-3.5" aria-hidden />
                  交给 AI 分析
                </button>
                <button
                  type="button"
                  onClick={() => void onDownload(quickLookEntry)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-foreground/5"
                >
                  <DownloadIcon className="size-3.5" aria-hidden />
                  下载
                </button>
                <button
                  type="button"
                  aria-label="关闭预览"
                  onClick={() => setQuickLookEntry(null)}
                  className="grid size-7 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground"
                >
                  <XIcon className="size-4" />
                </button>
              </div>
            </header>
            <div className="flex min-h-[240px] flex-1 items-center justify-center overflow-auto p-4">
              {quickLookLoading ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2Icon className="size-4 animate-spin" />
                  <span>正在准备预览…</span>
                </div>
              ) : quickLookError ? (
                <p className="text-xs text-breach">{quickLookError}</p>
              ) : quickLookText !== null ? (
                <pre className="max-h-[60vh] w-full overflow-auto rounded-xl border border-border/60 bg-background/60 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground">
                  {quickLookText}
                </pre>
              ) : quickLookObjectUrl ? (
                (() => {
                  const kind = quickLookKind(quickLookEntry.name);
                  if (kind === "image") {
                    return (
                      <img
                        src={quickLookObjectUrl}
                        alt={quickLookEntry.name}
                        className="max-h-[60vh] max-w-full rounded-lg object-contain"
                      />
                    );
                  }
                  if (kind === "pdf") {
                    return (
                      <iframe
                        src={quickLookObjectUrl}
                        title={quickLookEntry.name}
                        className="h-[60vh] w-full rounded-lg border border-border"
                      />
                    );
                  }
                  if (kind === "video") {
                    return (
                      <video
                        src={quickLookObjectUrl}
                        controls
                        className="max-h-[60vh] max-w-full rounded-lg"
                      />
                    );
                  }
                  return (
                    <audio src={quickLookObjectUrl} controls className="w-full" />
                  );
                })()
              ) : (
                <div className="flex flex-col items-center gap-2 text-center text-xs text-muted-foreground">
                  <FileIcon className="size-10 opacity-70" strokeWidth={1.4} />
                  <p className="text-sm font-medium text-foreground">
                    {quickLookEntry.name}
                  </p>
                  <p>
                    路径：{quickLookEntry.path} · 大小：
                    {formatSize(quickLookEntry.size)}
                  </p>
                  {quickLookEntry.mtime > 0 && (
                    <p>
                      修改时间：
                      {new Date(quickLookEntry.mtime * 1000).toLocaleString(
                        "zh-CN",
                      )}
                    </p>
                  )}
                </div>
              )}
            </div>
            <footer className="flex items-center justify-between border-t border-border/60 px-4 py-2 text-[11px] text-muted-foreground">
              <span>空格 / Esc 关闭 · ↑ / ↓ 切换文件</span>
              <span className="truncate">{quickLookEntry.path}</span>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}

function AiDocPanel({
  query,
  onQueryChange,
  loading,
  results,
  onSearch,
}: {
  query: string;
  onQueryChange: (q: string) => void;
  loading: boolean;
  results: {
    answer?: string;
    hits: StorageHit[];
    unavailable: boolean;
    message?: string;
  } | null;
  onSearch: (q: string, mode: "search" | "answer") => Promise<void>;
}) {
  const [mode, setMode] = useState<"search" | "answer">("search");
  return (
    <div className="border-b border-foreground/20 bg-background/60 px-5 py-3">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <SearchIcon className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && query.trim() && !loading) {
                void onSearch(query.trim(), mode);
              }
            }}
            placeholder="问我关于你文档库的问题…"
            className="h-8 w-full rounded-lg border border-border bg-card pl-8 pr-3 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-core/30"
          />
        </div>
        <button
          type="button"
          onClick={() => setMode(mode === "search" ? "answer" : "search")}
          className="inline-flex h-8 items-center rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-muted-foreground transition hover:bg-background"
          title={mode === "search" ? "切换为智能回答" : "切换为仅检索"}
        >
          {mode === "search" ? "检索" : "回答"}
        </button>
        <button
          type="button"
          disabled={!query.trim() || loading}
          onClick={() => void onSearch(query.trim(), mode)}
          className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground transition hover:bg-primary disabled:opacity-50"
        >
          {loading ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <MessageSquareIcon className="size-3.5" />
          )}
          {loading ? "思考中…" : mode === "search" ? "检索" : "问答"}
        </button>
      </div>

      {results && (
        <div className="mt-3 space-y-2">
          {results.unavailable && (
            <div className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
              {results.message ||
                "本地文档库未运行。请先启动 Echo Storage 服务。"}
            </div>
          )}
          {results.answer && (
            <div className="rounded-lg border border-border bg-card px-3 py-2 text-xs leading-relaxed text-foreground">
              <span className="mb-1 block text-[12px] font-medium text-muted-foreground">
                回答
              </span>
              {results.answer}
            </div>
          )}
          {results.hits.length > 0 && (
            <div className="max-h-40 overflow-y-auto rounded-lg border border-border bg-card p-2">
              <div className="mb-1 text-[12px] font-medium text-muted-foreground">
                {results.answer ? "引用来源" : "检索结果"}
              </div>
              <ul className="space-y-1.5">
                {results.hits.map((hit, i) => (
                  <li
                    key={`${hit.path}-${i}`}
                    className="rounded-md bg-background px-2 py-1.5 text-xs"
                  >
                    <div className="font-medium text-foreground">
                      {hit.title || hit.path}
                    </div>
                    {hit.snippet && (
                      <div className="mt-0.5 line-clamp-2 text-muted-foreground">
                        {hit.snippet}
                      </div>
                    )}
                    {hit.path && (
                      <div className="mt-0.5 text-[12px] text-muted-foreground">
                        {hit.path}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!results.unavailable &&
            results.hits.length === 0 &&
            !results.answer && (
              <div className="rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
                未找到相关文档。
              </div>
            )}
        </div>
      )}
    </div>
  );
}

function TrashView({
  trash,
  busy,
  onRestore,
  onEmpty,
}: {
  trash: TrashEntry[];
  busy: string | null;
  onRestore: (id: string) => void;
  onEmpty: () => void;
}) {
  if (trash.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        回收站是空的
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          {trash.length} 项 · 恢复回原位置,或永久删除
        </p>
        <button
          type="button"
          onClick={onEmpty}
          disabled={busy === "__empty__"}
          className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-breach px-2.5 text-xs font-medium text-primary-foreground transition hover:bg-breach disabled:opacity-50"
        >
          {busy === "__empty__" ? (
            <Loader2Icon className="size-3 animate-spin" />
          ) : (
            <Trash2Icon className="size-3" />
          )}
          清空回收站
        </button>
      </div>
      <ul className="grid grid-cols-1 gap-1">
        {trash.map((entry) => (
          <li
            key={entry.id}
            className="flex items-center gap-3 rounded-xl px-3 py-2 transition hover:bg-foreground/5"
          >
            {entry.kind === "dir" ? (
              <FolderIcon className="size-5 shrink-0 text-muted-foreground" />
            ) : (
              <FileIcon className="size-5 shrink-0 text-muted-foreground" />
            )}
            <span className="min-w-0 flex-1 truncate text-sm">
              {entry.name}
              <span className="ml-2 text-xs text-muted-foreground">
                {entry.original}
              </span>
            </span>
            <button
              type="button"
              onClick={() => onRestore(entry.id)}
              disabled={busy === entry.id}
              title="恢复"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-border bg-card px-2 text-xs text-muted-foreground transition hover:bg-background disabled:opacity-50"
            >
              {busy === entry.id ? (
                <Loader2Icon className="size-3 animate-spin" />
              ) : (
                <RotateCcwIcon className="size-3" />
              )}
              恢复
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
