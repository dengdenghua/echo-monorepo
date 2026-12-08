import { useQuery } from "@tanstack/react-query";
import {
  CheckIcon,
  Code2Icon,
  CopyIcon,
  EyeIcon,
  FileTextIcon,
  FolderOpenIcon,
  FolderSearchIcon,
  Loader2Icon,
  MessageSquarePlusIcon,
  RefreshCwIcon,
  RotateCwIcon,
  XIcon,
} from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DockTabBadge } from "@/components/workspace/desktop-rail-dock";
import { apiFetch, apiGet, isApiErrorStatus } from "@/core/api/request";
import { copyTextToClipboard } from "@/core/clipboard";
import { useI18n } from "@/core/i18n/hooks";
import {
  desktopDockCopy,
  type DesktopDockCopy,
} from "@/core/i18n/locales/desktop-dock";
import { loadNASAssetURL } from "@/core/storage/api";
import { useStreamdownPlugins } from "@/core/streamdown";
import {
  closeDesktopTab,
  detectFileBadgeKind,
  extractFileName,
} from "@/core/workspace/desktop-tabs";
import { WORKBENCH_HOME_ROUTE } from "@/core/workspace/workbench-application";
import { safeIframeSrc } from "@/core/utils/safe-url";
import { cn } from "@/lib/utils";

const LazyStreamdown = lazy(
  () => import("@/components/ai-elements/streamdown-host"),
);

type FilePreviewErrorKind =
  | "not_found"
  | "forbidden"
  | "too_large"
  | "load_failed";

type FileFallbackKind = FilePreviewErrorKind | "unsupported";

type PreviewState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "html"; srcDoc: string }
  | { status: "pdf"; src: string }
  | { status: "image"; src: string }
  | { status: "unsupported" }
  | { status: "error"; errorKind: FilePreviewErrorKind };

function classifyFileError(error: unknown): FilePreviewErrorKind {
  if (isApiErrorStatus(error, 404)) return "not_found";
  if (isApiErrorStatus(error, 403)) return "forbidden";
  if (isApiErrorStatus(error, 413)) return "too_large";
  return "load_failed";
}

function useOptionalNASUrl(assetId: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!assetId) return;
    let disposed = false;
    let objectUrl: string | null = null;
    void loadNASAssetURL(`/v1/files/${encodeURIComponent(assetId)}/content`)
      .then((next) => {
        objectUrl = next;
        if (!disposed) setUrl(next);
        else URL.revokeObjectURL(next);
      })
      .catch(() => {
        if (!disposed) setUrl(null);
      });
    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [assetId]);
  return url;
}

function FileFallbackCard({
  fallbackKind,
  displayTitle,
  filePath,
  copy,
  browseKnowledgeLabel,
  onClose,
  onBrowseKnowledge,
  onRetry,
  onQuoteInChat,
  onOpenInSystem,
}: {
  fallbackKind: FileFallbackKind;
  displayTitle: string;
  filePath: string;
  copy: DesktopDockCopy["fileViewer"];
  browseKnowledgeLabel: string;
  onClose: () => void;
  onBrowseKnowledge: () => void;
  onRetry: () => void;
  onQuoteInChat: () => void;
  onOpenInSystem: () => void;
}) {
  const messages: Record<FileFallbackKind, { title: string; body: string }> = {
    not_found: { title: copy.notFoundTitle, body: copy.notFoundBody },
    forbidden: { title: copy.forbiddenTitle, body: copy.forbiddenBody },
    too_large: { title: copy.tooLargeTitle, body: copy.tooLargeBody },
    load_failed: { title: copy.errorTitle, body: copy.errorBody },
    unsupported: { title: copy.binaryTitle, body: copy.binaryBody },
  };
  const message = messages[fallbackKind];

  return (
    <div
      data-testid="workspace-file-fallback"
      data-fallback-kind={fallbackKind}
      className="mx-auto mt-8 max-w-md rounded-2xl border border-border/70 bg-card p-6 text-center"
    >
      <DockTabBadge
        tab={{ kind: "file", title: displayTitle, subtitle: filePath }}
        className="mx-auto size-12 rounded-xl text-base"
      />
      <h2 className="mt-4 text-sm font-semibold">{message.title}</h2>
      <p className="mt-1 truncate text-xs text-muted-foreground">
        {displayTitle} · {filePath}
      </p>
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        {message.body}
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {fallbackKind === "not_found" ? (
          <>
            <Button type="button" size="sm" onClick={onClose}>
              <XIcon className="mr-1.5 size-3.5" />
              {copy.closeTab}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onBrowseKnowledge}
            >
              <FolderSearchIcon className="mr-1.5 size-3.5" />
              {browseKnowledgeLabel}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={onRetry}>
              <RotateCwIcon className="mr-1.5 size-3.5" />
              {copy.refresh}
            </Button>
          </>
        ) : fallbackKind === "load_failed" ? (
          <>
            <Button type="button" size="sm" onClick={onRetry}>
              <RotateCwIcon className="mr-1.5 size-3.5" />
              {copy.retry}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onOpenInSystem}
            >
              <FolderOpenIcon className="mr-1.5 size-3.5" />
              {copy.openInSystem}
            </Button>
          </>
        ) : (
          <>
            <Button type="button" size="sm" onClick={onQuoteInChat}>
              <MessageSquarePlusIcon className="mr-1.5 size-3.5" />
              {copy.quoteInChat}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onOpenInSystem}
            >
              <FolderOpenIcon className="mr-1.5 size-3.5" />
              {copy.openInSystem}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

export default function WorkspaceFilePage() {
  const { locale } = useI18n();
  const dockCopy = desktopDockCopy(locale);
  const copy = dockCopy.fileViewer;
  const streamdownPlugins = useStreamdownPlugins();
  const [searchParams] = useSearchParams();
  const { search } = useLocation();
  const navigate = useNavigate();

  const filePath = searchParams.get("path")?.trim() ?? "";
  const titleParam = searchParams.get("title")?.trim() ?? "";
  const assetId = searchParams.get("assetId")?.trim() || null;
  const threadId = searchParams.get("threadId")?.trim() || undefined;

  const displayTitle = titleParam || extractFileName(filePath);
  const fileKind = detectFileBadgeKind(filePath || displayTitle);
  const isMarkdown = /\.(?:md|markdown)$/i.test(filePath || displayTitle);
  const nasUrl = useOptionalNASUrl(assetId);
  const [revision, setRevision] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);
  const [markdownMode, setMarkdownMode] = useState<"preview" | "source">(
    "preview",
  );
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);
  const [previewState, setPreviewState] = useState<PreviewState>({
    status: "idle",
  });

  const isOfficeKind =
    fileKind === "word" || fileKind === "excel" || fileKind === "ppt";
  const isPreviewApiKind =
    isOfficeKind || ((fileKind === "pdf" || fileKind === "image") && !assetId);
  const isTextLike =
    fileKind === "text" || fileKind === "code" || fileKind === "generic";
  const referenceParam =
    threadId && filePath && !/^(?:[a-z]:[\\/]|\/|~)/i.test(filePath)
      ? filePath
      : undefined;

  useEffect(() => {
    setImageFailed(false);
    setCopied(false);
  }, [filePath, assetId, revision]);

  useEffect(() => {
    setMarkdownMode("preview");
  }, [filePath]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!filePath || !isPreviewApiKind) {
      setPreviewState({ status: "idle" });
      return;
    }

    const controller = new AbortController();
    let objectUrl: string | null = null;
    setPreviewState({ status: "loading" });

    const loadPreview = async () => {
      try {
        const response = await apiFetch("get", "/api/fs/preview", {
          query: isOfficeKind
            ? {
                path: filePath,
                office_preview: true,
                office_fidelity_preview: true,
                rev: revision,
                ...(threadId ? { thread_id: threadId } : {}),
                ...(referenceParam ? { reference: referenceParam } : {}),
              }
            : {
                path: filePath,
                rev: revision,
                ...(threadId ? { thread_id: threadId } : {}),
                ...(referenceParam ? { reference: referenceParam } : {}),
              },
          cache: "no-store",
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;

        const contentType = (
          response.headers.get("Content-Type") ?? ""
        ).toLowerCase();

        if (
          contentType.includes("text/html") ||
          contentType.includes("application/xhtml+xml")
        ) {
          const srcDoc = await response.text();
          if (!controller.signal.aborted) {
            setPreviewState({ status: "html", srcDoc });
          }
          return;
        }

        if (contentType.includes("application/pdf")) {
          objectUrl = URL.createObjectURL(await response.blob());
          if (!controller.signal.aborted) {
            setPreviewState({ status: "pdf", src: objectUrl });
          } else {
            URL.revokeObjectURL(objectUrl);
            objectUrl = null;
          }
          return;
        }

        if (contentType.includes("image/")) {
          objectUrl = URL.createObjectURL(await response.blob());
          if (!controller.signal.aborted) {
            setPreviewState({ status: "image", src: objectUrl });
          } else {
            URL.revokeObjectURL(objectUrl);
            objectUrl = null;
          }
          return;
        }

        if (!controller.signal.aborted) {
          setPreviewState({ status: "unsupported" });
        }
      } catch (error: unknown) {
        if (controller.signal.aborted) return;
        setPreviewState({
          status: "error",
          errorKind: classifyFileError(error),
        });
      }
    };

    void loadPreview();

    return () => {
      controller.abort();
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
    };
  }, [filePath, isOfficeKind, isPreviewApiKind, referenceParam, revision, threadId]);

  const fileReadQuery = useQuery<{ binary?: boolean; content?: string }>({
    queryKey: [
      "workspace-file-viewer",
      filePath,
      threadId ?? "",
      referenceParam ?? "",
      revision,
    ],
    enabled: Boolean(filePath) && isTextLike,
    retry: false,
    queryFn: async () => {
      return apiGet("/api/fs/read", {
        query: {
          path: filePath,
          max_lines: 5000,
          ...(threadId ? { thread_id: threadId } : {}),
          ...(referenceParam ? { reference: referenceParam } : {}),
        },
      });
    },
  });

  const textContent =
    isTextLike &&
    fileReadQuery.data &&
    !fileReadQuery.data.binary &&
    typeof fileReadQuery.data.content === "string"
      ? fileReadQuery.data.content
      : null;

  const handleRefresh = () => {
    setRevision((prev) => prev + 1);
    if (isTextLike) void fileReadQuery.refetch();
  };

  const handleCopyContent = async () => {
    if (textContent === null) return;
    try {
      await copyTextToClipboard(textContent);
      setCopied(true);
      toast.success(copy.copiedContent);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 1500);
    } catch {
      toast.error(copy.copyFailed);
    }
  };

  const quoteInChat = () => {
    if (!filePath) return;
    void navigate(
      preserveWorkbenchPresentation(
        "/workspace/realtime/echo-assistant?agent=echo",
        search,
      ),
    );
    window.setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent("echo:open-file", {
          detail: { path: filePath, sourceLabel: displayTitle },
        }),
      );
    }, 300);
  };

  const openInSystem = async () => {
    if (!filePath) return;
    if (!window.echo?.desktop) {
      toast.error(copy.openDesktopOnly);
      return;
    }
    const result = await window.echo.desktop.openItem(filePath);
    if (!result.ok) {
      toast.error(result.error || copy.errorTitle);
    }
  };

  const handleClose = () => {
    if (filePath) {
      const next = closeDesktopTab(`file:${filePath}`);
      void navigate(next ?? WORKBENCH_HOME_ROUTE, { replace: true });
      return;
    }
    void navigate(WORKBENCH_HOME_ROUTE, { replace: true });
  };

  if (!filePath) {
    return (
      <div className="grid h-full min-h-[280px] place-items-center bg-background px-6 text-center">
        <div>
          <FileTextIcon className="mx-auto size-8 text-muted-foreground" />
          <div className="mt-3 text-sm font-semibold">{copy.missingPath}</div>
        </div>
      </div>
    );
  }

  const previewLoading =
    previewState.status === "loading" || (isTextLike && fileReadQuery.isLoading);
  const imageSrc =
    previewState.status === "image"
      ? previewState.src
      : fileKind === "image" && assetId
        ? nasUrl
        : null;
  const pdfSrc =
    previewState.status === "pdf"
      ? previewState.src
      : fileKind === "pdf" && assetId
        ? nasUrl
        : null;
  const safePdfSrc = safeIframeSrc(pdfSrc);

  const fallbackKind: FileFallbackKind =
    previewState.status === "error"
      ? previewState.errorKind
      : isTextLike && fileReadQuery.error
        ? classifyFileError(fileReadQuery.error)
        : "unsupported";

  const codeLines =
    textContent !== null && (!isMarkdown || markdownMode === "source")
      ? textContent.split("\n")
      : null;

  return (
    <div
      data-testid="workspace-file-page"
      className="flex h-full min-h-0 w-full flex-col bg-background"
    >
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border/70 bg-card px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <DockTabBadge
            tab={{ kind: "file", title: displayTitle, subtitle: filePath }}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-semibold">
                {displayTitle}
              </span>
              <Badge variant="outline" className="h-5 px-1.5 text-xs">
                {copy.typeLabels[fileKind]}
              </Badge>
            </div>
            <div className="truncate text-xs text-muted-foreground">
              {filePath}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {textContent !== null && isMarkdown ? (
            <div
              data-testid="workspace-file-markdown-toggle"
              className="inline-flex items-center rounded-lg border border-border/70 bg-muted/40 p-0.5"
            >
              <button
                type="button"
                aria-pressed={markdownMode === "preview"}
                onClick={() => setMarkdownMode("preview")}
                className={cn(
                  "inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors",
                  markdownMode === "preview"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <EyeIcon className="size-3.5" />
                <span>{copy.previewMode}</span>
              </button>
              <button
                type="button"
                aria-pressed={markdownMode === "source"}
                onClick={() => setMarkdownMode("source")}
                className={cn(
                  "inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors",
                  markdownMode === "source"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Code2Icon className="size-3.5" />
                <span>{copy.sourceMode}</span>
              </button>
            </div>
          ) : null}

          {textContent !== null ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 px-2.5 text-xs"
              onClick={() => void handleCopyContent()}
            >
              {copied ? (
                <CheckIcon className="mr-1 size-3.5 text-success" />
              ) : (
                <CopyIcon className="mr-1 size-3.5" />
              )}
              {copy.copyContent}
            </Button>
          ) : null}

          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 px-2.5 text-xs"
            onClick={handleRefresh}
          >
            <RefreshCwIcon
              className={`mr-1 size-3.5 ${fileReadQuery.isFetching || previewState.status === "loading" ? "animate-spin" : ""}`}
            />
            {copy.refresh}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 px-2.5 text-xs"
            onClick={quoteInChat}
          >
            <MessageSquarePlusIcon className="mr-1.5 size-3.5" />
            {copy.quoteInChat}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 px-2.5 text-xs"
            onClick={() => void openInSystem()}
          >
            <FolderOpenIcon className="mr-1.5 size-3.5" />
            {copy.openInSystem}
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={copy.closeTab}
            title={copy.closeTab}
            className="size-8 text-muted-foreground hover:text-foreground"
            onClick={handleClose}
          >
            <XIcon className="size-4" />
          </Button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-auto bg-muted/20 p-4 sm:p-6">
        {previewLoading ? (
          <div className="flex h-64 items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
            <span>{isOfficeKind ? copy.renderingOffice : copy.loading}</span>
          </div>
        ) : previewState.status === "html" ? (
          <iframe
            data-testid="workspace-file-office-frame"
            title={displayTitle}
            sandbox=""
            srcDoc={previewState.srcDoc}
            className="h-full min-h-[540px] w-full rounded-2xl border border-border/70 bg-white"
          />
        ) : safePdfSrc ? (
          <iframe
            title={displayTitle}
            src={safePdfSrc}
            sandbox="allow-scripts allow-same-origin allow-downloads"
            className="h-full min-h-[540px] w-full rounded-2xl border border-border/70 bg-background"
          />
        ) : imageSrc && !imageFailed ? (
          <div className="flex h-full min-h-[240px] items-center justify-center rounded-2xl border border-border/70 bg-card p-4">
            <img
              src={imageSrc}
              alt={displayTitle}
              onError={() => setImageFailed(true)}
              className="max-h-full max-w-full rounded-lg object-contain"
            />
          </div>
        ) : fileKind === "video" && nasUrl ? (
          <div className="flex h-full min-h-[240px] items-center justify-center rounded-2xl border border-border/70 bg-card p-4">
            <video
              controls
              src={nasUrl}
              className="max-h-full max-w-full rounded-lg"
            />
          </div>
        ) : textContent !== null && isMarkdown && markdownMode === "preview" ? (
          <div
            data-testid="workspace-file-markdown-preview"
            className="mx-auto max-w-4xl rounded-2xl border border-border/70 bg-card p-6 sm:p-8"
          >
            <Suspense
              fallback={
                <div className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-muted-foreground">
                  {textContent}
                </div>
              }
            >
              <LazyStreamdown
                className="prose prose-sm max-w-none dark:prose-invert"
                {...streamdownPlugins}
              >
                {textContent}
              </LazyStreamdown>
            </Suspense>
          </div>
        ) : codeLines !== null ? (
          <div
            data-testid="workspace-file-code-view"
            className="mx-auto max-w-5xl overflow-auto rounded-2xl border border-border/70 bg-card p-4 font-mono text-xs leading-relaxed text-foreground"
          >
            {codeLines.map((lineText, index) => (
              <div
                key={index}
                className="flex rounded px-1 hover:bg-muted/40"
              >
                <span
                  data-line-number={index + 1}
                  className="mr-4 inline-block w-10 shrink-0 select-none text-right text-muted-foreground"
                >
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                  {lineText || " "}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <FileFallbackCard
            fallbackKind={fallbackKind}
            displayTitle={displayTitle}
            filePath={filePath}
            copy={copy}
            browseKnowledgeLabel={dockCopy.browseKnowledge}
            onClose={handleClose}
            onBrowseKnowledge={() =>
              void navigate(
                preserveWorkbenchPresentation(
                  "/workspace/storage?library=docs",
                  search,
                ),
              )
            }
            onRetry={handleRefresh}
            onQuoteInChat={quoteInChat}
            onOpenInSystem={() => void openInSystem()}
          />
        )}
      </div>
    </div>
  );
}
