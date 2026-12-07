import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Loader2Icon, PackageIcon, PanelLeftIcon } from "lucide-react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { FileReferenceChip } from "@/components/ui/file-reference-chip";
import { useOptionalArtifacts } from "@/components/workspace/artifacts/context";
import { failureDetail, untypedApi } from "@/core/api/request";
import {
  FileReferenceScope,
  resolveFileReference,
} from "@/core/navigation/file-reference";
import {
  artifactsNamed,
  findArtifactForFileReference,
} from "@/core/artifacts/file-reference-artifact";
import {
  artifactRefFromMarkdownHref,
  dispatchOpenArtifact,
} from "@/core/artifacts/open-artifact";
import { artifactDisplayPath } from "@/core/artifacts/utils";
import { useI18n } from "@/core/i18n/hooks";
import { desktopDockCopy } from "@/core/i18n/locales/desktop-dock";
import {
  fileReferencePreviewCopy,
  linkedFileReferenceCopy,
} from "@/core/i18n/locales/linked-file-reference";
import { quoteIntoTask } from "@/core/threads/task-interaction";
import {
  extractFileName,
  workspaceFileTabRoute,
} from "@/core/workspace/desktop-tabs";
import { MediaReference } from "./media-reference";
import { fileReferenceParams } from "@/core/navigation/conversation-file";
import { fileReadError } from "@/core/i18n/locales/conversation-files";
import { isRecord } from "@/core/utils/guards";
import { filePreviewRef } from "@/core/artifacts/file-preview-ref";

function OpenInDockReferenceRouterButton({
  route,
  label,
  onOpened,
}: {
  route: string;
  label: string;
  onOpened?: () => void;
}) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className="inline-flex items-center gap-2 justify-self-start rounded-md border px-3 py-2 text-sm hover:bg-muted"
      onClick={() => {
        onOpened?.();
        void navigate(route);
      }}
    >
      <PanelLeftIcon className="size-4" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

function OpenInDockReferenceButton({
  path,
  threadId,
  onOpened,
}: {
  path: string;
  threadId?: string;
  onOpened?: () => void;
}) {
  const { locale } = useI18n();
  const inRouter = useInRouterContext();
  const label = desktopDockCopy(locale).openInDockTab;
  const route = workspaceFileTabRoute({
    path,
    title: extractFileName(path),
    threadId,
  });

  if (inRouter) {
    return (
      <OpenInDockReferenceRouterButton
        route={route}
        label={label}
        onOpened={onOpened}
      />
    );
  }

  return (
    <button
      type="button"
      className="inline-flex items-center gap-2 justify-self-start rounded-md border px-3 py-2 text-sm hover:bg-muted"
      onClick={() => {
        onOpened?.();
        window.location.hash = `#${route}`;
      }}
    >
      <PanelLeftIcon className="size-4" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

function FilePreviewSurface({
  embedded,
  path,
  description,
  onClose,
  children,
}: {
  embedded: boolean;
  path: string;
  description: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (embedded)
    return (
      <section
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4"
        aria-label={path}
      >
        <header className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-medium">{path.split(/[\\/]/).pop()}</h2>
            <p className="break-all text-xs text-muted-foreground">
              {description}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close file preview"
          >
            ×
          </button>
        </header>
        {children}
      </section>
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{path.split(/[\\/]/).pop()}</DialogTitle>
          <DialogDescription className="break-all">
            {description}
          </DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function LinkedFileReference({
  path,
  lines,
  label,
  embedded = false,
  onClose,
}: {
  path: string;
  lines?: string;
  label?: string;
  embedded?: boolean;
  onClose?: () => void;
}) {
  const scope = useContext(FileReferenceScope);
  const { locale } = useI18n();
  const previewCopy = fileReferencePreviewCopy(locale);
  const [open, setOpen] = useState(embedded);
  const [content, setContent] = useState<string>();
  const [error, setError] = useState<string>();
  const [truncated, setTruncated] = useState(false);
  const [media, setMedia] = useState<{ url: string; type: string }>();
  const lineRef = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLPreElement>(null);
  const [selection, setSelection] = useState<{ text: string; lines: string }>();
  const [fingerprint, setFingerprint] = useState("");
  const [failedStatus, setFailedStatus] = useState<number>();
  const [chosenFile, setChosenFile] = useState<{
    reference: string;
    threadId?: string;
    path: string;
  }>();
  const chosenPath =
    chosenFile?.reference === path && chosenFile.threadId === scope.threadId
      ? chosenFile.path
      : undefined;
  const [loadedPath, setLoadedPath] = useState<string>();
  const [candidates, setCandidates] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const resolvedPath = chosenPath ?? resolveFileReference(path, scope.basePath);
  const line = Number(lines?.split("-")[0]);
  // A file the run produced lives in the thread's output area, not under the
  // workspace root the chip would otherwise resolve against.
  const artifacts = useOptionalArtifacts()?.artifacts;
  const artifact = useMemo(
    () => findArtifactForFileReference(path, artifacts ?? []),
    [artifacts, path],
  );
  const sameNameArtifacts = useMemo(
    () =>
      failedStatus === 403 || failedStatus === 404
        ? artifactsNamed(path, artifacts ?? []).slice(0, 3)
        : [],
    [artifacts, failedStatus, path],
  );
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setContent(undefined);
    setError(undefined);
    setFailedStatus(undefined);
    setMedia(undefined);
    setTruncated(false);
    setSelection(undefined);
    setFingerprint("");
    setCandidates([]);
    setLoadedPath(undefined);
    let objectUrl: string | undefined;
    const binary =
      !/\.(?:txt|md|markdown|json|jsonl|ya?ml|toml|ini|conf|log|csv|tsv|py|pyi|ts|tsx|js|jsx|mjs|cjs|css|scss|html?|xml|svg|sql|sh|ps1|bat|cmd|c|h|cpp|hpp|rs|go|java|kt|swift|rb|php|vue|svelte)$/i.test(
        path,
      );
    const params = fileReferenceParams(
      resolvedPath,
      scope.threadId,
      chosenPath ? undefined : path,
    );
    if (!binary) params.set("max_lines", "5000");
    void untypedApi
      .fetch("get", `/api/fs/${binary ? "preview" : "read"}`, {
        reason: "Read or preview linked workspace file reference",
        query: params,
        signal: controller.signal,
        errorMessage: (failure) => {
          if (!controller.signal.aborted) setFailedStatus(failure.status);
          let reason: string | undefined;
          if (failure.status === 409) {
            const rawDetail = failureDetail(failure);
            const detail = isRecord(rawDetail) ? rawDetail : undefined;
            reason =
              typeof detail?.error === "string" ? detail.error : undefined;
            if (!controller.signal.aborted && Array.isArray(detail?.candidates))
              setCandidates(
                detail.candidates.filter(
                  (value): value is string => typeof value === "string",
                ),
              );
          }
          return fileReadError(failure.status, locale, reason);
        },
      })
      .then(async (res) => {
        if (binary) {
          const blob = await res.blob();
          if (controller.signal.aborted) return;
          objectUrl = URL.createObjectURL(blob);
          setMedia({ url: objectUrl, type: blob.type });
          const actualPath = res.headers?.get("X-Echo-File-Path");
          if (actualPath) setLoadedPath(decodeURIComponent(actualPath));
          return;
        }
        const data = (await res.json()) as {
          content: string;
          truncated?: boolean;
          path?: string;
        };
        if (controller.signal.aborted) return;
        setContent(data.content);
        setLoadedPath(data.path);
        setTruncated(Boolean(data.truncated));
        if (crypto.subtle) {
          const digest = await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(data.content),
          );
          if (!controller.signal.aborted)
            setFingerprint(
              Array.from(new Uint8Array(digest), (b) =>
                b.toString(16).padStart(2, "0"),
              ).join(""),
            );
        }
      })
      .catch((reason: Error) => {
        if (!controller.signal.aborted) setError(reason.message);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [open, path, resolvedPath, chosenPath, scope.threadId, locale, attempt]);
  useEffect(() => {
    if (content !== undefined)
      lineRef.current?.scrollIntoView?.({ block: "center" });
  }, [content]);
  const openFile = () => {
    const outputRef = artifactRefFromMarkdownHref(path);
    if (
      outputRef?.startsWith("workspace-output:") &&
      dispatchOpenArtifact(outputRef, { threadId: scope.threadId, lines })
    )
      return;
    // Same hand-off as the status menu's 产出 list: the 产物 tab.
    if (
      artifact &&
      dispatchOpenArtifact(artifact, { threadId: scope.threadId, lines })
    )
      return;
    if (
      scope.threadId &&
      dispatchOpenArtifact(
        filePreviewRef({
          path,
          lines,
          basePath: scope.basePath,
          threadId: scope.threadId,
        }),
        { threadId: scope.threadId },
      )
    )
      return;
    setOpen(true);
  };
  return (
    <>
      {!embedded && (
        <FileReferenceChip
          path={path}
          lines={lines}
          label={label}
          onClick={openFile}
          className="text-primary"
        />
      )}
      {open && (
        <FilePreviewSurface
          embedded={embedded}
          path={path}
          description={loadedPath ?? resolvedPath}
          onClose={() => {
            setOpen(false);
            onClose?.();
          }}
        >
          {error ? (
            <>
              <p role="alert">{error}</p>
              {candidates.map((candidate) => (
                <button
                  key={candidate}
                  type="button"
                  className="break-all rounded border p-2 text-left text-sm"
                  onClick={() =>
                    setChosenFile({
                      reference: path,
                      threadId: scope.threadId,
                      path: candidate,
                    })
                  }
                >
                  {candidate}
                </button>
              ))}
              <button
                type="button"
                className="justify-self-start rounded border px-3 py-1 text-sm"
                onClick={() => setAttempt((value) => value + 1)}
              >
                {previewCopy.retry}
              </button>
              {sameNameArtifacts.map((match) => (
                <button
                  key={match}
                  type="button"
                  className="inline-flex items-center gap-2 justify-self-start rounded-md border px-3 py-2 text-sm"
                  onClick={() => {
                    if (dispatchOpenArtifact(match)) setOpen(false);
                  }}
                >
                  <PackageIcon className="size-4" aria-hidden="true" />
                  {linkedFileReferenceCopy(locale).openInArtifacts}
                  {sameNameArtifacts.length > 1 && (
                    <span className="text-muted-foreground">
                      {artifactDisplayPath(match)}
                    </span>
                  )}
                </button>
              ))}
            </>
          ) : media ? (
            <>
              {media.type.startsWith("image/") ||
              media.type === "application/pdf" ? (
                <MediaReference
                  url={media.url}
                  type={media.type}
                  path={loadedPath ?? resolvedPath}
                  locale={locale}
                  onQuote={
                    scope.threadId
                      ? (reference) => {
                          quoteIntoTask(scope.threadId, reference);
                            if (!embedded) setOpen(false);
                        }
                      : undefined
                  }
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  {previewCopy.downloadHint}
                </p>
              )}
              <a
                className="text-primary underline"
                href={media.url}
                download={path.split(/[\\/]/).pop()}
              >
                {previewCopy.downloadFile}
              </a>
            </>
          ) : content === undefined ? (
            <Loader2Icon
              aria-label={previewCopy.loading}
              className="size-5 animate-spin"
            />
          ) : (
            <pre
              ref={textRef}
              onMouseUp={() => {
                const selected = window.getSelection();
                if (
                  !selected ||
                  selected.isCollapsed ||
                  !textRef.current?.contains(selected.anchorNode) ||
                  !textRef.current.contains(selected.focusNode)
                ) {
                  setSelection(undefined);
                  return;
                }
                const numberOf = (node: Node | null) =>
                  Number(
                    (node?.nodeType === Node.ELEMENT_NODE
                      ? (node as Element)
                      : node?.parentElement
                    )
                      ?.closest("[data-source-line]")
                      ?.getAttribute("data-source-line"),
                  );
                const first = numberOf(selected.anchorNode),
                  last = numberOf(selected.focusNode);
                if (first && last)
                  setSelection({
                    text: selected.toString().slice(0, 6000),
                    lines: `${Math.min(first, last)}-${Math.max(first, last)}`,
                  });
              }}
              className="max-h-[65vh] overflow-auto rounded-lg bg-muted/40 p-3 text-xs leading-6"
            >
              {content.split("\n").map((text, index) => (
                <span
                  key={index}
                  data-source-line={index + 1}
                  ref={index + 1 === line ? lineRef : undefined}
                  className={`block ${index + 1 >= line && index + 1 <= Number(lines?.split("-")[1] || line) ? "bg-primary/10" : ""}`}
                >
                  <span className="mr-4 inline-block w-9 select-none text-right text-muted-foreground">
                    {index + 1}
                  </span>
                  {text || " "}
                </span>
              ))}
            </pre>
          )}
          {truncated && (
            <p className="text-xs text-muted-foreground">
              {previewCopy.showingFirstLines}
            </p>
          )}
          {!error && (content !== undefined || media) && (
            <div className="flex flex-wrap items-center gap-2">
              <OpenInDockReferenceButton
                path={loadedPath ?? resolvedPath}
                threadId={scope.threadId}
                onOpened={() => {
                  if (!embedded) setOpen(false);
                }}
              />
              {content !== undefined && scope.threadId && (
                <button
                  type="button"
                  className="justify-self-start rounded-md border px-3 py-2 text-sm"
                  onClick={() => {
                    quoteIntoTask(
                      scope.threadId,
                      `文件：${loadedPath ?? resolvedPath}${selection ? `:${selection.lines}` : lines ? `:${lines}` : ""}\n${fingerprint ? `预览内容 SHA-256：${fingerprint}\n` : ""}${truncated ? "（预览已截断）\n" : ""}${selection?.text ?? "请针对这个文件提出修改意见。"}`,
                    );
                    if (!embedded) setOpen(false);
                  }}
                >
                  {selection
                    ? previewCopy.commentOnSelection
                    : previewCopy.referenceFile}
                </button>
              )}
            </div>
          )}
        </FilePreviewSurface>
      )}
    </>
  );
}
