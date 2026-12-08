import { useEffect, useState, type RefObject } from "react";
import {
  DownloadIcon,
  EyeIcon,
  FileIcon,
  Loader2Icon,
  SparklesIcon,
  XIcon,
} from "lucide-react";

import { RELAY_CONTEXT_TO_WORKBENCH_EVENT } from "@/appliance/agent-workspace";
import { authHeader } from "@/appliance/auth";
import { formatSize, type FileEntry } from "@/appliance/files";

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

export function quickLookKind(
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

export function useFileQuickLook({
  entries,
  selectedPath,
  setSelectedPath,
  showSharePanel,
  organizationPath,
  emptyApprovalOpen,
  showTrash,
  isNasTarget,
  finderRootRef,
}: {
  entries: FileEntry[];
  selectedPath: string | null;
  setSelectedPath: (path: string | null) => void;
  showSharePanel: boolean;
  organizationPath: string | null;
  emptyApprovalOpen: boolean;
  showTrash: boolean;
  isNasTarget: boolean;
  finderRootRef: RefObject<HTMLDivElement | null>;
}) {
  const [quickLookEntry, setQuickLookEntry] = useState<FileEntry | null>(null);
  const [quickLookLoading, setQuickLookLoading] = useState(false);
  const [quickLookText, setQuickLookText] = useState<string | null>(null);
  const [quickLookObjectUrl, setQuickLookObjectUrl] = useState<string | null>(
    null,
  );
  const [quickLookError, setQuickLookError] = useState<string | null>(null);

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
    const isAbsoluteLocalPath = /^([A-Za-z]:[\\/]|\/)/.test(
      quickLookEntry.path,
    );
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
            setQuickLookError(
              err instanceof Error ? err.message : "预览加载失败",
            );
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
          setQuickLookError(
            err instanceof Error ? err.message : "预览加载失败",
          );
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
        if (
          event.key === "Escape" ||
          event.key === " " ||
          event.code === "Space"
        ) {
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
        isNasTarget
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
    finderRootRef,
    isNasTarget,
    organizationPath,
    quickLookEntry,
    selectedPath,
    setSelectedPath,
    showSharePanel,
    showTrash,
  ]);

  return {
    quickLookEntry,
    setQuickLookEntry,
    quickLookLoading,
    quickLookText,
    quickLookObjectUrl,
    quickLookError,
  };
}

export function QuickLookModal({
  entry,
  loading,
  error,
  text,
  objectUrl,
  onClose,
  onDownload,
}: {
  entry: FileEntry;
  loading: boolean;
  error: string | null;
  text: string | null;
  objectUrl: string | null;
  onClose: () => void;
  onDownload: (entry: FileEntry) => Promise<void>;
}) {
  return (
    <div
      data-testid="finder-quicklook-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`快速预览 ${entry.name}`}
      className="fixed inset-0 z-[130] flex items-center justify-center bg-black/45 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-card/92 text-foreground shadow-2xl backdrop-blur-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <EyeIcon className="size-4 shrink-0 text-core" aria-hidden />
            <span className="truncate text-sm font-semibold">{entry.name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {formatSize(entry.size)}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-testid="quicklook-ask-ai"
              onClick={() => {
                onClose();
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
              onClick={() => void onDownload(entry)}
              className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-foreground/5"
            >
              <DownloadIcon className="size-3.5" aria-hidden />
              下载
            </button>
            <button
              type="button"
              aria-label="关闭预览"
              onClick={onClose}
              className="grid size-7 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground"
            >
              <XIcon className="size-4" />
            </button>
          </div>
        </header>
        <div className="flex min-h-[240px] flex-1 items-center justify-center overflow-auto p-4">
          {loading ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" />
              <span>正在准备预览…</span>
            </div>
          ) : error ? (
            <p className="text-xs text-breach">{error}</p>
          ) : text !== null ? (
            <pre className="max-h-[60vh] w-full overflow-auto rounded-xl border border-border/60 bg-background/60 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground">
              {text}
            </pre>
          ) : objectUrl ? (
            (() => {
              const kind = quickLookKind(entry.name);
              if (kind === "image") {
                return (
                  <img
                    src={objectUrl}
                    alt={entry.name}
                    className="max-h-[60vh] max-w-full rounded-lg object-contain"
                  />
                );
              }
              if (kind === "pdf") {
                return (
                  <iframe
                    src={objectUrl}
                    title={entry.name}
                    className="h-[60vh] w-full rounded-lg border border-border"
                  />
                );
              }
              if (kind === "video") {
                return (
                  <video
                    src={objectUrl}
                    controls
                    className="max-h-[60vh] max-w-full rounded-lg"
                  />
                );
              }
              return <audio src={objectUrl} controls className="w-full" />;
            })()
          ) : (
            <div className="flex flex-col items-center gap-2 text-center text-xs text-muted-foreground">
              <FileIcon className="size-10 opacity-70" strokeWidth={1.4} />
              <p className="text-sm font-medium text-foreground">{entry.name}</p>
              <p>
                路径：{entry.path} · 大小：{formatSize(entry.size)}
              </p>
              {entry.mtime > 0 && (
                <p>
                  修改时间：
                  {new Date(entry.mtime * 1000).toLocaleString("zh-CN")}
                </p>
              )}
            </div>
          )}
        </div>
        <footer className="flex items-center justify-between border-t border-border/60 px-4 py-2 text-[11px] text-muted-foreground">
          <span>空格 / Esc 关闭 · ↑ / ↓ 切换文件</span>
          <span className="truncate">{entry.path}</span>
        </footer>
      </div>
    </div>
  );
}
