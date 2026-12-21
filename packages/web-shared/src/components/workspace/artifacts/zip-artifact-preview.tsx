import { DownloadIcon, FileArchiveIcon, FolderIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { PanelLoading } from "@/components/ui/progress-line";
import { ArtifactLoadError } from "@/core/artifacts/loader";
import { externalFetch } from "@/core/api/request";
import { authHeaders } from "@/core/auth/api";
import { useI18n } from "@/core/i18n/hooks";
import { workbenchArtifactsCopy } from "@/core/i18n/locales/workbench-artifacts";
import { getFileIcon, getFileName } from "@/core/utils/files";

import { ArtifactReadError } from "./artifact-load-error";
import { resolveArtifactMediaUrl } from "./media-artifact-preview";

const MAX_ZIP_PARSE_BYTES = 64 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 1000;
const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;

export interface ZipEntryInfo {
  name: string;
  isDirectory: boolean;
  compressedSize: number;
  uncompressedSize: number;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Parse a ZIP archive's Central Directory cleanly in memory without external
 * dependencies. Returns null if the buffer is not a standard ZIP or uses ZIP64
 * sentinels so callers can fall back to a download card.
 */
export function parseZipCentralDirectory(
  buffer: ArrayBuffer,
): ZipEntryInfo[] | null {
  if (buffer.byteLength < 22) return null;
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const minOffset = Math.max(0, buffer.byteLength - 65557);

  let eocdOffset = -1;
  for (let offset = buffer.byteLength - 22; offset >= minOffset; offset--) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) {
      const commentLen = view.getUint16(offset + 20, true);
      if (offset + 22 + commentLen === buffer.byteLength) {
        eocdOffset = offset;
        break;
      }
    }
  }
  if (eocdOffset < 0) return null;

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (
    entryCount === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff ||
    cdOffset + cdSize > eocdOffset
  ) {
    return null;
  }

  const decoder = new TextDecoder("utf-8", { fatal: false });
  const entries: ZipEntryInfo[] = [];
  let cursor = cdOffset;
  const limit = Math.min(entryCount, MAX_ZIP_ENTRIES);

  for (let i = 0; i < limit; i++) {
    if (cursor + 46 > cdOffset + cdSize) return null;
    if (view.getUint32(cursor, true) !== CENTRAL_DIR_SIGNATURE) return null;

    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const nextCursor = cursor + 46 + nameLen + extraLen + commentLen;
    if (nextCursor > buffer.byteLength) return null;

    const rawName = decoder.decode(
      bytes.subarray(cursor + 46, cursor + 46 + nameLen),
    );
    const isDirectory = rawName.endsWith("/");
    entries.push({
      name: rawName,
      isDirectory,
      compressedSize,
      uncompressedSize,
    });
    cursor = nextCursor;
  }

  entries.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return entries;
}

export function ZipArtifactPreview({
  filepath,
  displayPath,
  threadId,
  isMock,
  onDownload,
}: {
  filepath: string;
  displayPath?: string;
  threadId: string;
  isMock?: boolean;
  onDownload?: () => void;
}) {
  const { t, locale } = useI18n();
  const copy = workbenchArtifactsCopy(locale);
  const filename = getFileName(displayPath ?? filepath) || "archive.zip";
  const requestUrl = resolveArtifactMediaUrl({ filepath, threadId, isMock });
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{
    requestUrl: string;
    entries?: ZipEntryInfo[] | null;
    tooLarge?: boolean;
    error?: unknown;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setState(null);
    void externalFetch(requestUrl, {
      headers: authHeaders(),
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new ArtifactLoadError(response.status, "archive read failed");
        }
        const lengthHeader = Number(response.headers.get("Content-Length") ?? 0);
        if (lengthHeader > MAX_ZIP_PARSE_BYTES) {
          if (!controller.signal.aborted) {
            setState({ requestUrl, tooLarge: true });
          }
          return;
        }
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        if (blob.size > MAX_ZIP_PARSE_BYTES) {
          setState({ requestUrl, tooLarge: true });
          return;
        }
        const buffer = await blob.arrayBuffer();
        if (controller.signal.aborted) return;
        setState({
          requestUrl,
          entries: parseZipCentralDirectory(buffer),
        });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ requestUrl, error });
        }
      });
    return () => controller.abort();
  }, [requestUrl, revision]);

  const current = state?.requestUrl === requestUrl ? state : null;

  const totalUncompressed = useMemo(() => {
    if (!current?.entries) return 0;
    return current.entries.reduce(
      (sum, entry) => sum + (entry.isDirectory ? 0 : entry.uncompressedSize),
      0,
    );
  }, [current?.entries]);

  if (!current) {
    return <PanelLoading label={t.common.loading} className="size-full" />;
  }

  if (current.error) {
    return (
      <ArtifactReadError
        error={current.error}
        onRetry={() => setRevision((value) => value + 1)}
      />
    );
  }

  if (current.tooLarge || current.entries === null) {
    return (
      <div className="flex size-full items-center justify-center p-6">
        <div className="flex max-w-sm flex-col items-center gap-3 rounded-xl border border-border-subtle bg-muted/25 p-6 text-center">
          <div className="flex size-10 items-center justify-center rounded-xl border border-border-subtle bg-background text-muted-foreground">
            <FileArchiveIcon className="size-5" aria-hidden="true" />
          </div>
          <p className="text-sm font-medium text-foreground">{filename}</p>
          <p className="text-xs leading-5 text-muted-foreground">
            {current.tooLarge ? copy.archiveTooLarge : copy.archiveParseFailed}
          </p>
          {onDownload && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onDownload}
              className="gap-1.5"
            >
              <DownloadIcon className="size-3.5" aria-hidden="true" />
              {t.common.download}
            </Button>
          )}
        </div>
      </div>
    );
  }

  const entries = current.entries ?? [];
  const fileCount = entries.filter((entry) => !entry.isDirectory).length;

  return (
    <div
      className="flex size-full min-h-0 flex-col"
      data-testid="zip-preview"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-border-subtle bg-muted/25 px-3 py-2 text-xs text-muted-foreground">
        <span>{copy.archiveFileCount(fileCount)}</span>
        <span className="tabular-nums">{formatBytes(totalUncompressed)}</span>
      </div>
      {entries.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
          {copy.archiveEmpty}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-border-subtle/50">
          {entries.map((entry) => (
            <div
              key={entry.name}
              className="flex items-center gap-2.5 px-3 py-2 text-xs"
              title={entry.name}
            >
              <span className="shrink-0 text-muted-foreground">
                {entry.isDirectory ? (
                  <FolderIcon className="size-3.5" aria-hidden="true" />
                ) : (
                  getFileIcon(entry.name, "size-3.5")
                )}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-foreground">
                {entry.name}
              </span>
              {!entry.isDirectory && (
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {formatBytes(entry.uncompressedSize)}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
