import {
  Code2Icon,
  CopyIcon,
  CrosshairIcon,
  Diff as DiffIcon,
  DownloadIcon,
  EyeIcon,
  LoaderIcon,
  PackageIcon,
  PanelLeftIcon,
  SendIcon,
  SparklesIcon,
  SquareArrowOutUpRightIcon,
  XIcon,
} from "lucide-react";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import { toast } from "sonner";

import {
  Artifact,
  ArtifactAction,
  ArtifactActions,
  ArtifactContent,
  ArtifactHeader,
  ArtifactTitle,
} from "@/components/ai-elements/artifact";
import { Select, SelectItem } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import {
  SelectContent,
  SelectGroup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { lazy } from "react";

const CodeEditor = lazy(() =>
  import("@/components/workspace/code-editor").then((m) => ({
    default: m.CodeEditor,
  })),
);
const DiffViewer = lazy(() =>
  import("@/components/workspace/diff-viewer").then((m) => ({
    default: m.DiffViewer,
  })),
);
import { useArtifactContent, useArtifactDiff } from "@/core/artifacts/hooks";
import { artifactDisplayPath, urlOfArtifact } from "@/core/artifacts/utils";
import { untypedApi } from "@/core/api/request";
import { copyTextToClipboard } from "@/core/clipboard";
import { useI18n } from "@/core/i18n/hooks";
import { desktopDockCopy } from "@/core/i18n/locales/desktop-dock";
import { dispatchQuickReply } from "@/core/messages/quick-reply";
import { useStreamdownPlugins } from "@/core/streamdown";
import {
  checkCodeFile,
  getFileExtension,
  getFileName,
  getMediaArtifactKind,
  isKnownBinaryExtension,
  isZipArtifact,
} from "@/core/utils/files";
import { workspaceFileTabRoute } from "@/core/workspace/desktop-tabs";
import { env } from "@/env";
import { cn } from "@/lib/utils";

import { useThread } from "../messages/context";
import { Tooltip } from "../tooltip";

import { ArtifactFilePreview } from "./artifact-file-preview";
import { ArtifactReadError } from "./artifact-load-error";
import { supportsLiveArtifactSandbox } from "./live-artifact-sandbox";
import { MediaArtifactPreview } from "./media-artifact-preview";
import { useArtifacts } from "./context";
import { useInstallSkill } from "./use-install-skill";
import { rawArtifactFrameSandbox } from "./raw-artifact-frame";
import { ZipArtifactPreview } from "./zip-artifact-preview";
import {
  buildOfficeEditPrompt,
  officeArtifactKind,
  officeArtifactSupportsSelection,
  type OfficeArtifactKind,
  type OfficeArtifactSelection,
} from "./office-edit";

export { ArtifactFilePreview, HtmlPreview } from "./artifact-file-preview";

type ViewMode = "code" | "preview" | "diff";

function OpenInDockArtifactRouterAction({
  route,
  label,
}: {
  route: string;
  label: string;
}) {
  const navigate = useNavigate();
  return (
    <ArtifactAction
      icon={PanelLeftIcon}
      label={label}
      tooltip={label}
      onClick={() => void navigate(route)}
    />
  );
}

function OpenInDockArtifactAction({
  filepath,
  threadId,
}: {
  filepath: string;
  threadId?: string;
}) {
  const { locale } = useI18n();
  const inRouter = useInRouterContext();
  const label = desktopDockCopy(locale).openInDockTab;
  const route = workspaceFileTabRoute({
    path: filepath,
    title: getFileName(filepath),
    threadId,
  });

  if (inRouter) {
    return <OpenInDockArtifactRouterAction route={route} label={label} />;
  }

  return (
    <ArtifactAction
      icon={PanelLeftIcon}
      label={label}
      tooltip={label}
      onClick={() => {
        window.location.hash = `#${route}`;
      }}
    />
  );
}

export function ArtifactFileDetail({
  className,
  filepath: filepathFromProps,
  threadId,
  initialLine,
}: {
  className?: string;
  filepath: string;
  threadId: string;
  initialLine?: number;
}) {
  const { t } = useI18n();
  const streamdownPlugins = useStreamdownPlugins();
  const { artifacts, select, clearSelection, registerNavigationGuard } = useArtifacts();
  const isWriteFile = useMemo(() => {
    return filepathFromProps.startsWith("write-file:");
  }, [filepathFromProps]);
  const filepath = useMemo(() => {
    if (isWriteFile) {
      const url = new URL(filepathFromProps);
      return decodeURIComponent(url.pathname);
    }
    return artifactDisplayPath(filepathFromProps);
  }, [filepathFromProps, isWriteFile]);
  const isSkillFile = useMemo(() => {
    return filepath.endsWith(".skill");
  }, [filepath]);
  const officeKind = useMemo(() => officeArtifactKind(filepath), [filepath]);
  const mediaKind = useMemo(() => getMediaArtifactKind(filepath), [filepath]);
  const isSvg = useMemo(
    () => getFileExtension(filepath) === "svg",
    [filepath],
  );
  const isZip = useMemo(() => isZipArtifact(filepath), [filepath]);
  const isKnownBinary = useMemo(
    () => isKnownBinaryExtension(filepath),
    [filepath],
  );
  const { isCodeFile, language } = useMemo(() => {
    if (isWriteFile) {
      let language = checkCodeFile(filepath).language;
      language ??= "text";
      return { isCodeFile: true, language };
    }
    if (isSkillFile) {
      return { isCodeFile: true, language: "markdown" };
    }
    return checkCodeFile(filepath);
  }, [filepath, isWriteFile, isSkillFile]);
  const isSupportPreview = useMemo(() => {
    return (
      language === "html" ||
      language === "markdown" ||
      !!officeKind ||
      !!mediaKind ||
      isZip ||
      supportsLiveArtifactSandbox(filepath, language ?? undefined)
    );
  }, [filepath, isZip, language, mediaKind, officeKind]);
  const shouldFetchCode =
    isCodeFile &&
    !isWriteFile &&
    !officeKind &&
    !isZip &&
    (!mediaKind || isSvg) &&
    (!isKnownBinary || isSvg);
  const { content, url, error, isLoading, refetch } = useArtifactContent({
    threadId,
    filepath: filepathFromProps,
    enabled: shouldFetchCode,
  });

  const {
    originalContent,
    newContent,
    isDiffAvailable,
    isLoading: _isLoadingDiff,
  } = useArtifactDiff({
    filepath: filepathFromProps,
    threadId,
    enabled: isWriteFile && isCodeFile,
  });

  const readFailed = shouldFetchCode && !isLoading && Boolean(error);
  const displayContent = readFailed ? "" : (content ?? "");

  const [viewMode, setViewMode] = useState<ViewMode>("code");
  const [htmlEditProtected, setHtmlEditProtected] = useState(false);
  const { confirm, confirmDialog } = useConfirmDialog();
  const { installingFile, install } = useInstallSkill(threadId);
  const isInstalling = installingFile === filepath;
  const { isMock } = useThread();
  useEffect(() => {
    if (initialLine && isCodeFile) {
      setViewMode("code");
    } else if (isWriteFile && isDiffAvailable) {
      setViewMode("diff");
    } else if (isSupportPreview) {
      setViewMode("preview");
    } else {
      setViewMode("code");
    }
  }, [isSupportPreview, isWriteFile, isDiffAvailable, initialLine, isCodeFile]);

  const handleInstallSkill = useCallback(() => {
    void install(filepath);
  }, [install, filepath]);

  const effectiveContent = isWriteFile ? newContent : displayContent;

  useEffect(() => setHtmlEditProtected(false), [filepathFromProps]);

  const confirmHtmlEditDiscard = useCallback(async () => {
    if (!htmlEditProtected) return true;
    return confirm({
      title: t.livePreview.humanDiscardTitle,
      description: t.livePreview.humanDiscardDescription,
      confirmLabel: t.livePreview.humanDiscardConfirm,
      destructive: true,
    });
  }, [confirm, htmlEditProtected, t.livePreview]);

  const selectArtifact = useCallback(
    async (nextFilepath: string) => {
      if (nextFilepath === filepathFromProps) return;
      select(nextFilepath);
    },
    [filepathFromProps, select],
  );
  useEffect(() => registerNavigationGuard?.(confirmHtmlEditDiscard), [registerNavigationGuard, confirmHtmlEditDiscard]);

  const changeViewMode = useCallback(
    async (nextMode: ViewMode) => {
      if (nextMode === viewMode) return;
      if (viewMode === "preview" && !(await confirmHtmlEditDiscard())) return;
      setHtmlEditProtected(false);
      setViewMode(nextMode);
    },
    [confirmHtmlEditDiscard, viewMode],
  );

  const closeArtifact = useCallback(async () => {
    if (!(await confirmHtmlEditDiscard())) return;
    setHtmlEditProtected(false);
    clearSelection();
  }, [clearSelection, confirmHtmlEditDiscard]);

  return (
    <Artifact className={cn(className)}>
      <ArtifactHeader className="px-2">
        <div className="flex items-center gap-2">
          <ArtifactTitle>
            {isWriteFile ? (
              <div className="px-2">{getFileName(filepath)}</div>
            ) : (
              <Select
                value={filepathFromProps}
                onValueChange={(nextFilepath) =>
                  void selectArtifact(nextFilepath)
                }
              >
                <SelectTrigger className="border-none bg-transparent! shadow-none select-none focus:outline-0 active:outline-0">
                  <SelectValue placeholder="Select a file" />
                </SelectTrigger>
                <SelectContent className="select-none">
                  <SelectGroup>
                    {(artifacts ?? []).map((filepath) => (
                      <SelectItem key={filepath} value={filepath}>
                        {getFileName(artifactDisplayPath(filepath))}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}
          </ArtifactTitle>
        </div>
        <div className="flex min-w-0 grow items-center justify-center">
          {(isSupportPreview || isDiffAvailable) && (
            <ToggleGroup
              className="mx-auto"
              type="single"
              variant="outline"
              size="sm"
              value={viewMode}
              onValueChange={(value) => {
                if (value) {
                  void changeViewMode(value as ViewMode);
                }
              }}
            >
              {isDiffAvailable && (
                <ToggleGroupItem value="diff">
                  <DiffIcon />
                </ToggleGroupItem>
              )}
              {isCodeFile && (
                <ToggleGroupItem value="code">
                  <Code2Icon />
                </ToggleGroupItem>
              )}
              {isSupportPreview && (
                <ToggleGroupItem value="preview">
                  <EyeIcon />
                </ToggleGroupItem>
              )}
            </ToggleGroup>
          )}
        </div>
        <div className="flex items-center gap-2">
          <ArtifactActions>
            {!isWriteFile && filepath.endsWith(".skill") && (
              <Tooltip content={t.toolCalls.skillInstallTooltip}>
                <ArtifactAction
                  icon={isInstalling ? LoaderIcon : PackageIcon}
                  label={t.common.install}
                  tooltip={t.common.install}
                  disabled={isInstalling || env.STATIC_WEBSITE_ONLY}
                  onClick={handleInstallSkill}
                />
              </Tooltip>
            )}
            {!isWriteFile && Boolean(filepath) && (
              <OpenInDockArtifactAction filepath={filepath} threadId={threadId} />
            )}
            {!isWriteFile && (
              <ArtifactAction
                icon={SquareArrowOutUpRightIcon}
                label={t.common.openInNewWindow}
                tooltip={t.common.openInNewWindow}
                onClick={() => {
                  const w = window.open(
                    urlOfArtifact({ filepath: filepathFromProps, threadId }),
                    "_blank",
                    "noopener,noreferrer",
                  );
                  if (w) w.opener = null;
                }}
              />
            )}
            {isCodeFile && (
              <ArtifactAction
                icon={CopyIcon}
                label={t.clipboard.copyToClipboard}
                disabled={!effectiveContent}
                onClick={async () => {
                  try {
                    await copyTextToClipboard(effectiveContent ?? "");
                    toast.success(t.clipboard.copiedToClipboard);
                  } catch {
                    toast.error(t.clipboard.failedToCopyToClipboard);
                  }
                }}
                tooltip={t.clipboard.copyToClipboard}
              />
            )}
            {!isWriteFile && (
              <ArtifactAction
                icon={DownloadIcon}
                label={t.common.download}
                tooltip={t.common.download}
                onClick={() => {
                  const w = window.open(
                    urlOfArtifact({
                      filepath: filepathFromProps,
                      threadId,
                      download: true,
                    }),
                    "_blank",
                    "noopener,noreferrer",
                  );
                  if (w) w.opener = null;
                }}
              />
            )}
            <ArtifactAction
              icon={XIcon}
              label={t.common.close}
              onClick={() => void closeArtifact()}
              tooltip={t.common.close}
            />
          </ArtifactActions>
        </div>
      </ArtifactHeader>
      <ArtifactContent className="p-0">
        {readFailed ? (
          <ArtifactReadError error={error} onRetry={() => void refetch()} />
        ) : (
          <>
            {isSupportPreview &&
              viewMode === "preview" &&
              (language === "markdown" || language === "html") && (
                <ArtifactFilePreview
                  artifactRef={filepathFromProps}
                  content={effectiveContent}
                  filepath={filepath}
                  language={language ?? "text"}
                  streamdownPlugins={streamdownPlugins}
                  url={url}
                  threadId={threadId}
                  onSaved={() => void refetch()}
                  onReload={() => void refetch()}
                  onEditProtectionChange={setHtmlEditProtected}
                />
              )}
            {isCodeFile && viewMode === "diff" && isDiffAvailable && (
              <Suspense
                fallback={
                  <div className="text-muted-foreground flex h-full items-center justify-center text-sm">
                    Loading diff...
                  </div>
                }
              >
                <DiffViewer
                  className="size-full resize-none rounded-none border-none"
                  oldValue={originalContent}
                  newValue={newContent}
                />
              </Suspense>
            )}
            {isCodeFile && viewMode === "code" && (
              <Suspense
                fallback={
                  <div className="text-muted-foreground flex h-full items-center justify-center text-sm">
                    Loading editor...
                  </div>
                }
              >
                <CodeEditor
                  className="size-full resize-none rounded-none border-none"
                  value={effectiveContent ?? ""}
                  initialLine={initialLine}
                  readonly={isWriteFile}
                  filePath={isWriteFile ? undefined : filepath}
                  threadId={threadId}
                />
              </Suspense>
            )}
            {mediaKind && viewMode === "preview" && (
              <MediaArtifactPreview
                displayPath={filepath}
                filepath={filepathFromProps}
                isMock={Boolean(isMock)}
                kind={mediaKind}
                threadId={threadId}
              />
            )}
            {isZip && viewMode === "preview" && (
              <ZipArtifactPreview
                displayPath={filepath}
                filepath={filepathFromProps}
                isMock={Boolean(isMock)}
                threadId={threadId}
              />
            )}
            {officeKind && viewMode === "preview" && (
              <OfficePreview
                displayPath={filepath}
                filepath={filepathFromProps}
                isMock={Boolean(isMock)}
                kind={officeKind}
                threadId={threadId}
              />
            )}
            {!isCodeFile && !officeKind && !mediaKind && !isZip && (
              <iframe
                className="size-full"
                title={t.common.preview}
                sandbox={rawArtifactFrameSandbox(filepath)}
                src={urlOfArtifact({
                  filepath: filepathFromProps,
                  threadId,
                  isMock,
                })}
              />
            )}
          </>
        )}
      </ArtifactContent>
      {confirmDialog}
    </Artifact>
  );
}

export function OfficePreview({
  displayPath,
  filepath,
  isMock,
  kind,
  threadId,
}: {
  displayPath: string;
  filepath: string;
  isMock: boolean;
  kind: OfficeArtifactKind;
  threadId: string;
}) {
  const { t } = useI18n();
  const {
    thread: { isLoading },
  } = useThread();
  const [editing, setEditing] = useState(false);
  const [iframeReady, setIframeReady] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selection, setSelection] = useState<OfficeArtifactSelection | null>(
    null,
  );
  const [instruction, setInstruction] = useState("");
  const [revision, setRevision] = useState(0);
  const [previewDocument, setPreviewDocument] = useState<{
    format: "fidelity" | "html" | "pdf";
    src?: string;
    srcDoc?: string;
  } | null>(null);
  const [previewError, setPreviewError] = useState(false);
  const [structuredMode, setStructuredMode] = useState(false);
  const [selectionRequested, setSelectionRequested] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const wasLoadingRef = useRef(isLoading);
  const canSelect = officeArtifactSupportsSelection(displayPath);

  useEffect(() => {
    if (!canSelect) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data as {
        type?: unknown;
        active?: unknown;
        payload?: unknown;
      } | null;
      if (!data || typeof data !== "object") return;
      if (data.type === "echo:office:ready") {
        setIframeReady(true);
        if (selectionRequested) {
          iframeRef.current?.contentWindow?.postMessage(
            { type: "echo:office:enable" },
            "*",
          );
          setSelecting(true);
          setSelectionRequested(false);
        }
      } else if (data.type === "echo:office:state") {
        setSelecting(data.active === true);
      } else if (data.type === "echo:office:select") {
        const payload = data.payload as Partial<OfficeArtifactSelection> | null;
        if (
          payload &&
          typeof payload.node === "string" &&
          typeof payload.label === "string" &&
          typeof payload.text === "string"
        ) {
          setSelection({
            node: payload.node,
            label: payload.label,
            text: payload.text,
          });
          setSelecting(false);
          setEditing(true);
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [canSelect, selectionRequested]);

  useEffect(() => {
    const justFinished = wasLoadingRef.current && !isLoading;
    wasLoadingRef.current = isLoading;
    if (justFinished) setRevision((value) => value + 1);
  }, [isLoading]);

  useEffect(() => {
    setEditing(false);
    setIframeReady(false);
    setSelecting(false);
    setSelection(null);
    setInstruction("");
    setRevision(0);
    setStructuredMode(false);
    setSelectionRequested(false);
  }, [filepath]);

  const toggleSelection = useCallback(() => {
    if (!canSelect || !previewDocument || isLoading) return;
    if (
      previewDocument.format === "fidelity" ||
      previewDocument.format === "pdf"
    ) {
      setEditing(false);
      setSelection(null);
      setSelectionRequested(true);
      setStructuredMode(true);
      return;
    }
    if (!iframeReady) return;
    const next = !selecting;
    iframeRef.current?.contentWindow?.postMessage(
      { type: next ? "echo:office:enable" : "echo:office:disable" },
      "*",
    );
    setSelecting(next);
    if (next) {
      setEditing(false);
      setSelection(null);
    }
  }, [canSelect, iframeReady, isLoading, previewDocument, selecting]);

  const previewUrl = useMemo(() => {
    const base = urlOfArtifact({
      filepath,
      threadId,
      isMock,
      officePreview: kind !== "pdf",
      officeFidelityPreview: !structuredMode,
    });
    const separator = base.includes("?") ? "&" : "?";
    return `${base}${separator}preview_revision=${revision}`;
  }, [filepath, isMock, kind, revision, structuredMode, threadId]);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | null = null;
    setPreviewDocument(null);
    setPreviewError(false);
    void untypedApi
      .fetch("get", previewUrl, {
        reason: "Fetch authenticated Office artifact preview",
        baseUrl: "",
        cache: "no-store",
        signal: controller.signal,
        errorMessage: (f) => `Office preview: ${f.status}`,
      })
      .then(async (response) => {
        const previewMode = response.headers.get("X-Echo-Office-Preview");
        if (previewMode === "fidelity") {
          setPreviewDocument({
            format: "fidelity",
            srcDoc: await response.text(),
          });
          return;
        }
        const contentType = (
          response.headers.get("Content-Type") ?? ""
        ).toLowerCase();
        if (contentType.includes("application/pdf")) {
          objectUrl = URL.createObjectURL(await response.blob());
          setPreviewDocument({ format: "pdf", src: objectUrl });
          return;
        }
        if (
          !contentType.includes("text/html") &&
          !contentType.includes("application/xhtml+xml")
        ) {
          throw new Error(
            `Office preview returned unsupported content type: ${contentType || "unknown"}`,
          );
        }
        setPreviewDocument({ format: "html", srcDoc: await response.text() });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        console.warn("Unable to load authenticated Office preview", error);
        setPreviewError(true);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [kind, previewUrl]);

  useEffect(() => {
    setIframeReady(false);
    setSelecting(false);
    setSelection(null);
  }, [previewUrl]);

  const submit = useCallback(() => {
    const request = instruction.trim();
    if (!request || isLoading) return;
    const accepted = dispatchQuickReply({
      threadId,
      text: buildOfficeEditPrompt({
        filepath,
        displayPath,
        kind,
        instruction: request,
        selection,
      }),
    });
    if (!accepted) {
      toast.error(t.livePreview.aiEditUnavailable);
      return;
    }
    toast.success(t.livePreview.aiEditQueued);
    setEditing(false);
    setSelection(null);
    setInstruction("");
  }, [
    displayPath,
    filepath,
    instruction,
    isLoading,
    kind,
    selection,
    t,
    threadId,
  ]);

  return (
    <div className="relative size-full overflow-hidden bg-muted/30">
      {previewDocument ? (
        <iframe
          className="size-full border-0"
          key={previewUrl}
          ref={iframeRef}
          sandbox={previewDocument.format === "html" ? "allow-scripts" : ""}
          src={previewDocument.src}
          srcDoc={previewDocument.srcDoc}
          title={`${displayPath} ${t.common.preview}`}
        />
      ) : (
        <div className="flex size-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
          <span>
            {previewError ? t.livePreview.previewError : `${t.common.loading}…`}
          </span>
          {previewError && (
            <Button
              onClick={() => setRevision((value) => value + 1)}
              size="sm"
              type="button"
              variant="outline"
            >
              {t.livePreview.previewRetry}
            </Button>
          )}
        </div>
      )}
      <div className="pointer-events-none absolute top-2 right-2 z-10 flex items-center gap-1.5">
        {canSelect && structuredMode && previewDocument?.format === "html" && (
          <Button
            className="pointer-events-auto h-8 gap-1.5 shadow-md"
            onClick={() => {
              setStructuredMode(false);
              setSelectionRequested(false);
              setSelecting(false);
              setSelection(null);
              setEditing(false);
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            <EyeIcon className="size-3.5" />
            {t.livePreview.officeFidelity}
          </Button>
        )}
        {canSelect && (
          <Button
            className="pointer-events-auto h-8 gap-1.5 shadow-md"
            disabled={
              !previewDocument ||
              isLoading ||
              (previewDocument.format === "html" && !iframeReady)
            }
            onClick={toggleSelection}
            size="sm"
            type="button"
            variant={selecting ? "default" : "secondary"}
          >
            <CrosshairIcon className="size-3.5" />
            {selecting
              ? t.livePreview.officeCancelSelect
              : t.livePreview.officeSelect}
          </Button>
        )}
        <Button
          className="pointer-events-auto h-8 gap-1.5 shadow-md"
          disabled={isLoading}
          onClick={() => {
            setSelection(null);
            setEditing((value) => !value);
          }}
          size="sm"
          type="button"
          variant={editing ? "default" : "secondary"}
        >
          <SparklesIcon className="size-3.5" />
          {t.livePreview.officeEdit}
        </Button>
      </div>
      {editing && (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex justify-center">
          <div className="pointer-events-auto w-full max-w-xl rounded-xl border border-primary/25 bg-background/95 p-3 shadow-[var(--shadow-lg)] backdrop-blur">
            <div className="mb-2 flex items-center gap-2 text-sm font-medium">
              <SparklesIcon className="size-4 text-primary" />
              {t.livePreview.officeEditTitle}
            </div>
            {selection && (
              <div className="mb-2 truncate rounded-md border border-primary/20 bg-primary/5 px-2 py-1 text-xs text-primary">
                {t.livePreview.officeSelected}: {selection.label}
                {selection.text ? ` · ${selection.text}` : ""}
              </div>
            )}
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}
            >
              <Input
                autoFocus
                disabled={isLoading}
                onChange={(event) => setInstruction(event.target.value)}
                placeholder={t.livePreview.officeEditPlaceholder}
                value={instruction}
              />
              <Button
                aria-label={t.livePreview.aiEditSend}
                disabled={!instruction.trim() || isLoading}
                size="icon"
                type="submit"
              >
                <SendIcon className="size-4" />
              </Button>
            </form>
            <p className="mt-2 text-xs text-muted-foreground">
              {t.livePreview.officeEditHint}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
