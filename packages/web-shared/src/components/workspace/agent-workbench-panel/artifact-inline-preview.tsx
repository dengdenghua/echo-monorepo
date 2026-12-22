/**
 * The workbench's 产物 tab: a flat list of the conversation's files and a
 * full-bleed preview of the chosen one (moved out of agent-workbench-panel.tsx).
 */
import { isRecord } from "@/core/utils/guards";
import {
  ArrowLeftIcon,
  Code2Icon,
  DownloadIcon,
  EyeIcon,
  PackageIcon,
  SparklesIcon,
  SquareArrowOutUpRightIcon,
} from "lucide-react";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  artifactDisplayPath,
  isLocalFilesystemPath,
  normalizeWorkspaceArtifactRef,
  parseWorkspaceOutputRef,
  urlOfArtifact,
} from "@/core/artifacts/utils";
import { canonicalArtifactKey } from "@/core/artifacts/workspace-outputs";
import { externalFetch } from "@/core/api/request";
import { authHeaders } from "@/core/auth/api";
import {
  HtmlPreview,
  OfficePreview,
} from "@/components/workspace/artifacts/artifact-file-detail";
import { ArtifactReadError } from "@/components/workspace/artifacts/artifact-load-error";
import {
  MediaArtifactPreview,
  resolveArtifactMediaUrl,
} from "@/components/workspace/artifacts/media-artifact-preview";
import { ZipArtifactPreview } from "@/components/workspace/artifacts/zip-artifact-preview";
import { Button } from "@/components/ui/button";
import {
  checkCodeFile,
  getFileExtension,
  getFileExtensionDisplayName,
  getFileIcon,
  getFileName,
  getMediaArtifactKind,
  isKnownBinaryExtension,
  isZipArtifact,
} from "@/core/utils/files";
import { isTextContentType } from "@/core/artifacts/loader";
import { useI18n } from "@/core/i18n/hooks";
import { workbenchUxCopy } from "@/core/i18n/locales/workbench-ux";
import { workbenchArtifactsCopy } from "@/core/i18n/locales/workbench-artifacts";
import { useArtifactContent } from "@/core/artifacts/hooks";
import { useArtifacts } from "@/components/workspace/artifacts/context";
import { officeArtifactKind } from "@/components/workspace/artifacts/office-edit";
import { ArtifactLink } from "@/components/workspace/citations/artifact-link";
import { useStreamdownPlugins } from "@/core/streamdown";
import type { StreamdownProps } from "streamdown";
import type { DiffEntry } from "../agent-workbench-utils";
import type { LiveToolEvent } from "../live-tool-timeline";

const LazyStreamdown = lazy(
  () => import("@/components/ai-elements/streamdown-host"),
);
// The same read-only CodeMirror view the artifact drawer uses for code; its
// chunk loads only when a code or text file is previewed.
const LazyCodeEditor = lazy(() =>
  import("@/components/workspace/code-editor").then((m) => ({
    default: m.CodeEditor,
  })),
);

/** Rendering more than this freezes the panel; the full file is a download. */
const CODE_PREVIEW_LIMIT = 200 * 1024;

function normalizePathKey(raw: string): string {
  const slash = raw.trim().replaceAll("\\", "/");
  return /^[A-Za-z]:\//.test(slash) ? slash.toLowerCase() : slash;
}

function isPathInsideDir(filepath: string, dir?: string): boolean {
  const cleanDir = dir ? normalizePathKey(dir).replace(/\/+$/, "") : "";
  if (!cleanDir) return false;
  const cleanFile = normalizePathKey(filepath);
  return cleanFile === cleanDir || cleanFile.startsWith(`${cleanDir}/`);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed.startsWith("{")) return null;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return isRecord(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return isRecord(value) ? value : null;
}

const WRITE_TOOL_NAME_PATTERN =
  /(?:write_text_file|write_file|create_file|save_file|replace_file|patch_file|edit_file)/i;
const FILE_PATH_KEYS = [
  "path",
  "file_path",
  "filepath",
  "filePath",
  "target_path",
  "output_path",
  "artifact_path",
  "written_path",
] as const;

function extractWrittenFileSnapshots(
  allEvents: LiveToolEvent[] | undefined,
  currentTurnEntries: DiffEntry[],
  threadId: string,
) {
  const paths: string[] = [];
  const seen = new Set<string>();
  const contentByKey = new Map<string, string>();
  for (const event of allEvents ?? []) {
    const rawInput = asRecord(event.input);
    const args = asRecord(rawInput?.arguments) ?? rawInput;
    if (!args) continue;
    let rawPath = "";
    for (const key of FILE_PATH_KEYS) {
      const candidate = args[key];
      if (typeof candidate === "string" && candidate.trim()) {
        rawPath = candidate.trim();
        break;
      }
    }
    if (!rawPath) continue;
    const inlineText =
      typeof args.content === "string"
        ? args.content
        : typeof args.text === "string"
          ? args.text
          : undefined;
    if (inlineText === undefined && !WRITE_TOOL_NAME_PATTERN.test(event.name)) {
      continue;
    }
    const ref = normalizeWorkspaceArtifactRef(rawPath, threadId);
    const key = normalizePathKey(ref);
    if (!seen.has(key)) {
      seen.add(key);
      paths.push(ref);
    }
    if (inlineText !== undefined) {
      contentByKey.set(key, inlineText);
    }
  }
  for (const entry of currentTurnEntries) {
    if (!entry.created || !entry.path || !entry.text) continue;
    const ref = normalizeWorkspaceArtifactRef(entry.path, threadId);
    const key = normalizePathKey(ref);
    if (!contentByKey.has(key)) contentByKey.set(key, entry.text);
  }
  return { paths, contentByKey };
}

/**
 * Two-state artifact panel for the workbench's "产物" tab.
 *
 * State 1 – List view (default):
 *   A single flat list of all artifacts. Current-turn files appear first
 *   with a ✨ "本轮" badge; history files follow without grouping headers.
 *
 * State 2 – Preview view:
 *   Full-bleed preview of the selected file with a back button in the
 *   header to return to the list. This mirrors the drawer's ArtifactPanel
 *   / ArtifactFileDetail two-state pattern so the two surfaces feel
 *   consistent.
 */
export function ArtifactInlinePreviewEmbedded({
  threadId,
  currentTurnEntries = [],
  allEvents,
  workDir,
  runBlocked,
  runSettled,
  isLoading,
}: {
  threadId: string;
  currentTurnEntries?: DiffEntry[];
  allEvents?: LiveToolEvent[];
  workDir?: string;
  runBlocked?: boolean;
  runSettled?: boolean;
  isLoading?: boolean;
}) {
  const {
    artifacts,
    selectedArtifact: externalSelected,
    select,
    clearSelection,
  } = useArtifacts();
  const { t, locale } = useI18n();
  const uxCopy = workbenchUxCopy(locale);
  const streamdownPlugins = useStreamdownPlugins();

  const currentTurnRefs = useMemo(() => {
    const seen = new Set<string>();
    const refs: string[] = [];
    for (const entry of currentTurnEntries) {
      const ref = normalizeWorkspaceArtifactRef(entry.path, threadId);
      const key = normalizePathKey(ref);
      if (seen.has(key)) continue;
      seen.add(key);
      refs.push(ref);
    }
    return refs;
  }, [currentTurnEntries, threadId]);

  const currentTurnSet = useMemo(
    () =>
      new Set(currentTurnRefs.map((ref) => canonicalArtifactKey(ref, workDir))),
    [currentTurnRefs, workDir],
  );

  const writtenSnapshots = useMemo(
    () => extractWrittenFileSnapshots(allEvents, currentTurnEntries, threadId),
    [allEvents, currentTurnEntries, threadId],
  );

  // Single flat list: current-turn first (in their natural order), then history.
  const allFiles = useMemo(() => {
    const seen = new Set<string>();
    const seenWorkspaceKeys = new Set<string>();
    const cur: string[] = [];
    const hist: string[] = [];
    const add = (raw: string) => {
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith("file-reference:")) return;
      const key = canonicalArtifactKey(trimmed, workDir);
      if (!key || seen.has(key)) return;
      const isWorkspaceRef = Boolean(parseWorkspaceOutputRef(trimmed));
      if (
        !isWorkspaceRef &&
        seenWorkspaceKeys.size > 0 &&
        Array.from(seenWorkspaceKeys).some((wsKey) => key.endsWith(`/${wsKey}`))
      ) {
        return;
      }
      seen.add(key);
      if (isWorkspaceRef) seenWorkspaceKeys.add(key);
      if (currentTurnSet.has(key)) cur.push(trimmed);
      else hist.push(trimmed);
    };
    for (const f of currentTurnRefs) add(f);
    for (const f of artifacts ?? []) add(f);
    for (const f of writtenSnapshots.paths) add(f);
    if (externalSelected) add(externalSelected);
    return [...cur, ...hist];
  }, [
    artifacts,
    currentTurnRefs,
    currentTurnSet,
    externalSelected,
    workDir,
    writtenSnapshots.paths,
  ]);

  // Preview state: which file is being viewed full-screen. `null` = list view.
  const [previewing, setPreviewing] = useState<string | null>(() =>
    externalSelected && !externalSelected.startsWith("file-reference:")
      ? externalSelected
      : null,
  );

  // When an external selection arrives (e.g. clicking a filename in chat),
  // jump straight to the preview view for that file.
  useEffect(() => {
    if (!externalSelected || externalSelected.startsWith("file-reference:")) {
      return;
    }
    const targetKey = normalizePathKey(externalSelected);
    const match = allFiles.find((f) => normalizePathKey(f) === targetKey);
    if (match) {
      setPreviewing(match);
    }
  }, [externalSelected, allFiles]);

  const handleSelect = useCallback(
    (path: string) => {
      setPreviewing(path);
      select(path);
    },
    [select],
  );

  const handleBack = useCallback(() => {
    clearSelection();
    setPreviewing(null);
  }, [clearSelection]);

  if (allFiles.length === 0) {
    const detail = runBlocked
      ? t.streaming.blockedOnUser
      : isLoading
        ? t.agentWorkbenchPanel.agentStatusRunning
        : runSettled
          ? uxCopy.noArtifactsHint
          : t.agentWorkbenchPanel.agentStatusPending;
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="flex max-w-xs flex-col items-center text-center">
          <div className="mb-3 flex size-10 items-center justify-center rounded-xl border border-border-subtle bg-muted/45">
            <PackageIcon className="size-4 text-muted-foreground" />
          </div>
          <p className="text-sm font-medium text-foreground">
            {uxCopy.noArtifactsTitle}
          </p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {detail}
          </p>
        </div>
      </div>
    );
  }

  // ── Preview view ──
  if (previewing) {
    return (
      <PreviewPane
        filepath={previewing}
        threadId={threadId}
        streamdownPlugins={streamdownPlugins}
        fallbackContent={writtenSnapshots.contentByKey.get(
          normalizePathKey(previewing),
        )}
        workDir={workDir}
        onBack={handleBack}
      />
    );
  }

  // ── List view ──
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex-1 space-y-1 overflow-y-auto p-3">
        {allFiles.map((f) => (
          <FileListRow
            key={f}
            filepath={f}
            isCurrentTurn={currentTurnSet.has(normalizePathKey(f))}
            onSelect={handleSelect}
          />
        ))}
      </div>
    </div>
  );
}

/* ─────────────────────── List row ─────────────────────── */

function FileListRow({
  filepath,
  isCurrentTurn = false,
  onSelect,
}: {
  filepath: string;
  isCurrentTurn?: boolean;
  onSelect: (path: string) => void;
}) {
  const { locale } = useI18n();
  const displayPath = artifactDisplayPath(filepath);
  const name = getFileName(displayPath);
  const directory = displayPath
    .slice(0, Math.max(0, displayPath.length - name.length))
    .replace(/[\\/]+$/, "");
  return (
    <button
      type="button"
      onClick={() => onSelect(filepath)}
      title={displayPath}
      aria-label={displayPath}
      className="flex min-h-12 w-full items-center gap-3 rounded-lg border border-border-subtle px-3 py-2.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted/50 text-muted-foreground">
        {getFileIcon(displayPath, "size-4")}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">
          {name}
        </span>
        {directory && (
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
            {directory}
          </span>
        )}
      </span>
      {isCurrentTurn && (
        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-accent/15 px-1.5 py-0.5 text-xs font-medium text-accent">
          <SparklesIcon className="size-2.5" aria-hidden="true" />
          {workbenchArtifactsCopy(locale).currentTurn}
        </span>
      )}
    </button>
  );
}

/* ─────────────────────── Preview pane (full-screen) ─────────────────────── */

function saveBlobToBrowser(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(objectUrl);
}

export function PreviewPane({
  filepath,
  threadId,
  streamdownPlugins,
  fallbackContent,
  workDir,
  onBack,
}: {
  filepath: string;
  threadId: string;
  streamdownPlugins: Pick<StreamdownProps, "remarkPlugins" | "rehypePlugins">;
  fallbackContent?: string;
  workDir?: string;
  onBack: () => void;
}) {
  const { t, locale } = useI18n();
  const copy = workbenchArtifactsCopy(locale);
  const displayPath = artifactDisplayPath(filepath);
  const isWriteFile = filepath.startsWith("write-file:");
  const localAbs = isLocalFilesystemPath(filepath);
  // Explicit local paths outside the thread's workspace intentionally 403 on
  // /api/fs/read; reuse the tool-written snapshot directly when available.
  const preferInlineFallback =
    fallbackContent !== undefined && localAbs && !isPathInsideDir(filepath, workDir);

  const { isCodeFile, language: lang } = checkCodeFile(displayPath);
  const mediaKind = getMediaArtifactKind(displayPath);
  const isSvg = getFileExtension(displayPath) === "svg";
  const isZip = isZipArtifact(displayPath);
  const isKnownBinary = isKnownBinaryExtension(displayPath);
  const officeKind = officeArtifactKind(displayPath);
  const [svgMode, setSvgMode] = useState<"preview" | "code">("preview");

  useEffect(() => {
    setSvgMode("preview");
  }, [filepath]);

  const shouldFetchText =
    !isWriteFile &&
    !preferInlineFallback &&
    !officeKind &&
    (!mediaKind || (isSvg && svgMode === "code")) &&
    !isZip &&
    (!isKnownBinary || isSvg);

  const { content, contentType, isBinary, error, url, isLoading, refetch } =
    useArtifactContent({
      filepath,
      threadId,
      enabled: shouldFetchText,
    });
  const loadFailed = shouldFetchText && !isLoading && Boolean(error);
  const effectiveContent = isWriteFile
    ? ""
    : loadFailed
      ? ""
      : preferInlineFallback
        ? (fallbackContent ?? "")
        : (content ?? fallbackContent ?? "");

  const isHtml = lang === "html";
  const isMarkdown = lang === "markdown";
  const canPreviewAsText =
    (isCodeFile && (!isSvg || svgMode === "code")) ||
    (!officeKind &&
      !mediaKind &&
      !isZip &&
      !isKnownBinary &&
      !isBinary &&
      (Boolean(effectiveContent) || isTextContentType(contentType)));
  const codeTruncated = effectiveContent.length > CODE_PREVIEW_LIMIT;
  const codeText = codeTruncated
    ? effectiveContent.slice(0, CODE_PREVIEW_LIMIT)
    : effectiveContent;

  const downloadUrl = resolveArtifactMediaUrl({
    filepath,
    threadId,
    download: true,
  });
  const openUrl = resolveArtifactMediaUrl({
    filepath,
    threadId,
    download: false,
  });

  const handleDownload = useCallback(() => {
    const filename = getFileName(displayPath) || "download";
    if (preferInlineFallback) {
      saveBlobToBrowser(
        new Blob([effectiveContent], { type: "text/plain;charset=utf-8" }),
        filename,
      );
      return;
    }
    const headers = authHeaders();
    if (Object.keys(headers).length > 0) {
      void externalFetch(downloadUrl, { headers, credentials: "include" })
        .then((res) => (res.ok ? res.blob() : null))
        .then((blob) => {
          if (blob) saveBlobToBrowser(blob, filename);
        });
      return;
    }
    const link = document.createElement("a");
    link.href = downloadUrl;
    link.download = filename;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.click();
  }, [displayPath, downloadUrl, effectiveContent, preferInlineFallback]);

  const extensionLabel =
    getFileExtensionDisplayName(displayPath) || (lang ? lang.toUpperCase() : "");

  return (
    <div className="flex min-h-0 size-full flex-col">
      {/* Header with back button */}
      <div className="flex min-h-12 shrink-0 items-center gap-2 border-b border-border-subtle px-3 py-2">
        <button
          type="button"
          onClick={onBack}
          className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={t.common.back}
        >
          <ArrowLeftIcon className="size-3.5" />
        </button>
        <span className="flex size-5 shrink-0 items-center justify-center">
          {getFileIcon(displayPath, "size-3")}
        </span>
        <span
          title={displayPath}
          className="min-w-0 flex-1 truncate text-sm font-medium"
        >
          {getFileName(displayPath)}
        </span>
        {isSvg && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() =>
              setSvgMode((mode) => (mode === "preview" ? "code" : "preview"))
            }
          >
            {svgMode === "preview" ? (
              <>
                <Code2Icon className="size-3" aria-hidden="true" />
                {copy.previewModeSource}
              </>
            ) : (
              <>
                <EyeIcon className="size-3" aria-hidden="true" />
                {copy.previewModeVisual}
              </>
            )}
          </Button>
        )}
        {lang && !isSvg && (
          <span className="shrink-0 text-xs text-muted-foreground uppercase">
            {lang}
          </span>
        )}
        {preferInlineFallback ? (
          <button
            type="button"
            disabled={!effectiveContent}
            onClick={handleDownload}
            className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t.common.download}
            title={t.common.download}
          >
            <DownloadIcon className="size-3" aria-hidden="true" />
          </button>
        ) : localAbs ? (
          <button
            type="button"
            onClick={handleDownload}
            className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t.common.download}
            title={t.common.download}
          >
            <DownloadIcon className="size-3" aria-hidden="true" />
          </button>
        ) : (
          <a
            href={urlOfArtifact({ filepath, threadId, download: true })}
            target="_blank"
            rel="noopener noreferrer"
            className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t.common.download}
            title={t.common.download}
          >
            <DownloadIcon className="size-3" aria-hidden="true" />
          </a>
        )}
      </div>

      {/* Content */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {isLoading && shouldFetchText && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-background/60 text-xs text-muted-foreground">
            {t.common.loading}…
          </div>
        )}
        {loadFailed ? (
          <ArtifactReadError error={error} onRetry={() => void refetch()} />
        ) : officeKind ? (
          <OfficePreview
            displayPath={displayPath}
            filepath={filepath}
            isMock={false}
            kind={officeKind}
            threadId={threadId}
          />
        ) : mediaKind && !(isSvg && svgMode === "code") ? (
          <MediaArtifactPreview
            displayPath={displayPath}
            filepath={filepath}
            kind={mediaKind}
            onDownload={handleDownload}
            threadId={threadId}
          />
        ) : isZip ? (
          <ZipArtifactPreview
            displayPath={displayPath}
            filepath={filepath}
            onDownload={handleDownload}
            threadId={threadId}
          />
        ) : isMarkdown ? (
          <div className="size-full overflow-auto px-4 py-3">
            <Suspense
              fallback={
                <div className="size-full whitespace-pre-wrap break-words py-2 text-sm text-muted-foreground">
                  {effectiveContent}
                </div>
              }
            >
              <LazyStreamdown
                className="size-full"
                {...streamdownPlugins}
                components={{ a: ArtifactLink }}
              >
                {effectiveContent}
              </LazyStreamdown>
            </Suspense>
          </div>
        ) : isHtml ? (
          <HtmlPreview
            artifactRef={filepath}
            content={effectiveContent}
            filepath={displayPath}
            onSaved={() => void refetch()}
            threadId={threadId}
            url={url}
          />
        ) : canPreviewAsText ? (
          <div className="flex size-full min-h-0 flex-col">
            {codeTruncated && (
              <p className="shrink-0 border-b border-border-subtle bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground">
                {copy.previewTruncated}
              </p>
            )}
            <Suspense
              fallback={
                <pre className="min-h-0 flex-1 overflow-auto p-4 font-mono text-sm text-muted-foreground">
                  {codeText}
                </pre>
              }
            >
              <LazyCodeEditor
                className="min-h-0 flex-1 resize-none rounded-none border-none"
                value={codeText}
                readonly
                syntaxPath={displayPath}
                threadId={threadId}
              />
            </Suspense>
          </div>
        ) : (
          <div className="flex size-full items-center justify-center p-6">
            <div className="flex max-w-sm flex-col items-center gap-3 rounded-xl border border-border-subtle bg-muted/25 p-6 text-center">
              <div className="flex size-10 items-center justify-center rounded-xl border border-border-subtle bg-background text-muted-foreground">
                {getFileIcon(displayPath, "size-5")}
              </div>
              <div className="flex max-w-full items-center gap-2">
                <p className="truncate text-sm font-medium text-foreground">
                  {getFileName(displayPath)}
                </p>
                {extensionLabel && (
                  <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground uppercase">
                    {extensionLabel}
                  </span>
                )}
              </div>
              <p className="text-xs leading-5 text-muted-foreground">
                {copy.previewUnsupported}
              </p>
              <p className="text-xs text-muted-foreground/80">
                {copy.downloadToOpenHint}
              </p>
              <div className="mt-1 flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleDownload}
                  className="gap-1.5"
                >
                  <DownloadIcon className="size-3.5" aria-hidden="true" />
                  {t.common.download}
                </Button>
                {!preferInlineFallback && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="gap-1.5"
                    onClick={() => {
                      const opened = window.open(
                        openUrl,
                        "_blank",
                        "noopener,noreferrer",
                      );
                      if (opened) opened.opener = null;
                    }}
                  >
                    <SquareArrowOutUpRightIcon
                      className="size-3.5"
                      aria-hidden="true"
                    />
                    {copy.openInNewTab}
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
