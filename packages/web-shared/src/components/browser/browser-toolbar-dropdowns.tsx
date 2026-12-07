import { useEffect, useRef, useState, type RefObject } from "react";
import {
  AlertCircleIcon,
  CheckCircleIcon,
  ClockIcon,
  DownloadIcon,
  FileIcon,
  FolderOpenIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  StarIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { useI18n } from "@/core/i18n/hooks";
import { swallow } from "@/core/utils/log";
import { cn } from "@/lib/utils";

import type { BrowserDownload } from "./browser-data-center-dialog";
import type { Bookmark, HistoryEntry } from "./browser-store";

export const DOWNLOAD_HISTORY_KEY = "echo:browser-download-history.v1";

function isBrowserDownload(item: unknown): item is BrowserDownload {
  if (!item || typeof item !== "object") return false;
  return (
    "id" in item &&
    typeof item.id === "string" &&
    "filename" in item &&
    typeof item.filename === "string" &&
    "url" in item &&
    typeof item.url === "string" &&
    "createdAt" in item &&
    typeof item.createdAt === "number"
  );
}

export function loadDownloadHistory(): BrowserDownload[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(DOWNLOAD_HISTORY_KEY) || "[]",
    );
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isBrowserDownload).slice(0, 50);
  } catch (error) {
    swallow(error, "download-history");
    return [];
  }
}

/** Validates an IPC download event payload into a typed `BrowserDownload`. */
export function parseDownloadPayload(payload: unknown): BrowserDownload | null {
  if (!payload || typeof payload !== "object") return null;
  if (
    !("id" in payload) ||
    typeof payload.id !== "string" ||
    !payload.id ||
    !("filename" in payload) ||
    typeof payload.filename !== "string" ||
    !("url" in payload) ||
    typeof payload.url !== "string" ||
    !("createdAt" in payload) ||
    typeof payload.createdAt !== "number"
  ) {
    return null;
  }
  const state =
    "state" in payload &&
    (payload.state === "progressing" ||
      payload.state === "completed" ||
      payload.state === "cancelled" ||
      payload.state === "interrupted")
      ? payload.state
      : "progressing";
  return {
    id: payload.id,
    filename: payload.filename,
    url: payload.url,
    state,
    receivedBytes:
      "receivedBytes" in payload && typeof payload.receivedBytes === "number"
        ? payload.receivedBytes
        : 0,
    totalBytes:
      "totalBytes" in payload && typeof payload.totalBytes === "number"
        ? payload.totalBytes
        : 0,
    createdAt: payload.createdAt,
    paused:
      "paused" in payload && typeof payload.paused === "boolean"
        ? payload.paused
        : undefined,
    canResume:
      "canResume" in payload && typeof payload.canResume === "boolean"
        ? payload.canResume
        : undefined,
    risk:
      "risk" in payload &&
      (payload.risk === "low" ||
        payload.risk === "medium" ||
        payload.risk === "high")
        ? payload.risk
        : undefined,
    sourceOrigin:
      "sourceOrigin" in payload && typeof payload.sourceOrigin === "string"
        ? payload.sourceOrigin
        : undefined,
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 || unit === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

interface DownloadDropdownProps {
  downloads: BrowserDownload[];
  latestDownload: BrowserDownload | null;
  onClose: () => void;
  anchorRef: RefObject<HTMLButtonElement | null>;
}

export function DownloadDropdown({
  downloads,
  latestDownload,
  onClose,
  anchorRef,
}: DownloadDropdownProps) {
  const { t } = useI18n();
  const ub = t.browser.urlBar;
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!(e.target instanceof Node)) return;
      if (ref.current?.contains(e.target)) return;
      if (anchorRef.current?.contains(e.target)) return;
      onClose();
    };
    window.addEventListener("mousedown", onDoc);
    return () => window.removeEventListener("mousedown", onDoc);
  }, [anchorRef, onClose]);

  const hasActive = downloads.some((item) => item.state === "progressing");
  const title = hasActive
    ? ub.downloading
    : latestDownload
      ? ub.recentDownload
      : ub.downloads;

  const controlDownload = async (
    action: "pause" | "resume" | "cancel" | "retry",
    id: string,
  ) => {
    const browser = window.echo?.browser;
    const handler =
      action === "pause"
        ? browser?.pauseDownload
        : action === "resume"
          ? browser?.resumeDownload
          : action === "cancel"
            ? browser?.cancelDownload
            : browser?.retryDownload;
    if (!handler) {
      toast.error("下载控制仅在桌面应用中可用");
      return;
    }
    const result = await handler(id);
    if (!result.ok) toast.error(result.error || "下载操作失败");
  };

  return (
    <div
      ref={ref}
      className="absolute right-0 top-full z-50 mt-1 w-[360px] max-w-[calc(100vw-1rem)] overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-lg"
    >
      <div className="flex items-center justify-between border-b border-border-default px-3 py-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <DownloadIcon className="size-4" />
          {title}
        </div>
        <span className="text-mini text-muted-foreground">
          {downloads.length > 0
            ? ub.downloadCount(downloads.length)
            : ub.noDownloads}
        </span>
      </div>
      <div className="max-h-[360px] overflow-y-auto py-1">
        {downloads.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-muted-foreground">
            {ub.noDownloadRecords}
          </div>
        ) : (
          downloads.map((item) => {
            const completed = item.state === "completed";
            const failed =
              item.state === "cancelled" || item.state === "interrupted";
            const percent =
              item.totalBytes > 0
                ? Math.min(
                    100,
                    Math.round((item.receivedBytes / item.totalBytes) * 100),
                  )
                : 0;
            return (
              <div
                key={item.id}
                className="group px-3 py-2 transition-colors hover:bg-muted/60"
              >
                <div className="flex items-start gap-2">
                  <div
                    className={cn(
                      "mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg",
                      completed
                        ? "bg-success/10 text-success"
                        : failed
                          ? "bg-destructive/10 text-destructive"
                          : "bg-primary/10 text-primary",
                    )}
                  >
                    {completed ? (
                      <CheckCircleIcon className="size-4" />
                    ) : failed ? (
                      <AlertCircleIcon className="size-4" />
                    ) : (
                      <FileIcon className="size-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium">
                      {item.filename || ub.unnamedDownload}
                    </div>
                    <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-micro text-muted-foreground">
                      {item.risk && item.risk !== "low" && (
                        <span
                          className={cn(
                            "shrink-0 rounded-full px-1.5 py-0.5 font-medium",
                            item.risk === "high"
                              ? "bg-destructive/10 text-destructive"
                              : "bg-warning/12 text-warning-foreground",
                          )}
                        >
                          {item.risk === "high" ? "高风险文件" : "压缩文件"}
                        </span>
                      )}
                      {item.sourceOrigin && (
                        <span className="truncate" title={item.sourceOrigin}>
                          {item.sourceOrigin}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-mini text-muted-foreground">
                      {completed
                        ? ub.downloadCompleted
                        : failed
                          ? ub.downloadIncomplete
                          : item.paused
                            ? `已暂停 · ${formatBytes(item.receivedBytes)}`
                            : `${formatBytes(item.receivedBytes)} / ${
                                item.totalBytes > 0
                                  ? formatBytes(item.totalBytes)
                                  : ub.unknownSize
                              }`}
                    </div>
                    {!completed && !failed && (
                      <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-primary transition-all"
                          style={{ width: `${percent || 8}%` }}
                        />
                      </div>
                    )}
                  </div>
                </div>
                {!completed && !failed && (
                  <div className="mt-2 flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        void controlDownload(
                          item.paused ? "resume" : "pause",
                          item.id,
                        )
                      }
                      disabled={item.paused && item.canResume === false}
                      className="flex items-center gap-1 rounded-md px-2 py-1 text-mini text-muted-foreground transition-colors hover:bg-background hover:text-foreground disabled:opacity-40"
                    >
                      {item.paused ? (
                        <PlayIcon className="size-3" />
                      ) : (
                        <PauseIcon className="size-3" />
                      )}
                      {item.paused ? "继续" : "暂停"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void controlDownload("cancel", item.id)}
                      className="flex items-center gap-1 rounded-md px-2 py-1 text-mini text-destructive transition-colors hover:bg-destructive/10"
                    >
                      <XIcon className="size-3" />
                      取消
                    </button>
                  </div>
                )}
                {failed && (
                  <div className="mt-2 flex justify-end">
                    <button
                      type="button"
                      onClick={() => void controlDownload("retry", item.id)}
                      className="flex items-center gap-1 rounded-md px-2 py-1 text-mini text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                    >
                      <RefreshCwIcon className="size-3" />
                      重试
                    </button>
                  </div>
                )}
                {completed && (
                  <div className="mt-2 flex justify-end gap-1.5">
                    <button
                      onClick={() =>
                        void window.echo?.browser.openDownload(item.id)
                      }
                      className="rounded-md px-2 py-1 text-mini text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                    >
                      {ub.openFile}
                    </button>
                    <button
                      onClick={() =>
                        void window.echo?.browser.showDownloadInFolder(item.id)
                      }
                      className="flex items-center gap-1 rounded-md px-2 py-1 text-mini text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                    >
                      <FolderOpenIcon className="size-3" />
                      {ub.openFolder}
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

interface HistoryDropdownProps {
  history: HistoryEntry[];
  bookmarks: Bookmark[];
  onPick: (url: string) => void;
  onRemoveBookmark: (url: string) => void;
  onClearHistory: () => void;
  onClose: () => void;
  anchorRef: RefObject<HTMLButtonElement | null>;
  /** Desktop app: copy bookmarks from a local Chrome / Edge. */
  onImportBookmarks?: (browser: "chrome" | "edge") => void | Promise<void>;
}

export function HistoryDropdown({
  history,
  bookmarks,
  onPick,
  onRemoveBookmark,
  onClearHistory,
  onClose,
  anchorRef,
  onImportBookmarks,
}: HistoryDropdownProps) {
  const { t } = useI18n();
  const ub = t.browser.urlBar;
  const [tab, setTab] = useState<"history" | "bookmarks">("bookmarks");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!(e.target instanceof Node)) return;
      if (ref.current?.contains(e.target)) return;
      if (anchorRef.current?.contains(e.target)) return;
      onClose();
    };
    window.addEventListener("mousedown", onDoc);
    return () => window.removeEventListener("mousedown", onDoc);
  }, [anchorRef, onClose]);

  const items = tab === "history" ? history : bookmarks;

  return (
    <div
      ref={ref}
      className="absolute right-0 top-full z-50 mt-1 w-[420px] max-w-[calc(100vw-1rem)] rounded-lg bg-popover text-popover-foreground shadow-lg"
    >
      <div className="flex items-center justify-between border-b">
        <div className="flex">
          <button
            onClick={() => setTab("bookmarks")}
            className={cn(
              "flex items-center gap-1.5 px-3 py-2 text-xs",
              tab === "bookmarks"
                ? "border-b-2 border-primary font-medium text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <StarIcon className="size-3.5" />
            {ub.bookmarksTab(bookmarks.length)}
          </button>
          <button
            onClick={() => setTab("history")}
            className={cn(
              "flex items-center gap-1.5 px-3 py-2 text-xs",
              tab === "history"
                ? "border-b-2 border-primary font-medium text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <ClockIcon className="size-3.5" />
            {ub.historyTab(history.length)}
          </button>
        </div>
        {tab === "history" && history.length > 0 && (
          <button
            onClick={onClearHistory}
            className="mr-2 flex items-center gap-1 rounded px-2 py-0.5 text-micro text-muted-foreground hover:bg-muted hover:text-destructive"
            title={ub.clearHistoryTitle}
          >
            <Trash2Icon className="size-3" />
            {ub.clearHistory}
          </button>
        )}
      </div>
      <div className="max-h-[420px] overflow-y-auto py-1">
        {items.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-muted-foreground">
            {tab === "bookmarks" ? ub.noBookmarks : ub.noHistory}
          </div>
        ) : (
          items.map((item) => {
            const isBookmark = "addedAt" in item;
            const ts = isBookmark ? item.addedAt : item.visitedAt;
            return (
              <div
                key={`${item.url}-${ts}`}
                className="group flex items-center gap-2 px-3 py-1.5 hover:bg-muted/60"
              >
                {item.favicon ? (
                  <img
                    src={item.favicon}
                    alt=""
                    className="size-4 shrink-0"
                    onError={(e) => (e.currentTarget.style.display = "none")}
                  />
                ) : (
                  <div className="size-4 shrink-0 rounded bg-muted-foreground/20" />
                )}
                <button
                  onClick={() => onPick(item.url)}
                  className="flex min-w-0 flex-1 flex-col text-left"
                >
                  <div className="truncate text-xs font-medium">
                    {item.title || item.url}
                  </div>
                  <div className="truncate text-micro text-muted-foreground">
                    {item.url}
                  </div>
                </button>
                {isBookmark && (
                  <button
                    onClick={() => onRemoveBookmark(item.url)}
                    className="grid size-5 shrink-0 place-items-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                    title={ub.removeBookmarkTitle}
                  >
                    <Trash2Icon className="size-3" />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
      {tab === "bookmarks" && onImportBookmarks ? (
        <div className="flex items-center gap-2 border-t border-border-subtle px-3 py-2 text-micro text-muted-foreground">
          <span className="flex-1">从其他浏览器导入书签</span>
          <button
            type="button"
            onClick={() => void onImportBookmarks("chrome")}
            className="rounded px-2 py-0.5 hover:bg-muted hover:text-foreground"
          >
            Chrome
          </button>
          <button
            type="button"
            onClick={() => void onImportBookmarks("edge")}
            className="rounded px-2 py-0.5 hover:bg-muted hover:text-foreground"
          >
            Edge
          </button>
        </div>
      ) : null}
    </div>
  );
}
