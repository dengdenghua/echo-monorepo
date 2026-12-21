import {
  DownloadIcon,
  FileAudioIcon,
  RotateCcwIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { PanelLoading } from "@/components/ui/progress-line";
import { ArtifactLoadError } from "@/core/artifacts/loader";
import {
  artifactDisplayPath,
  isLocalFilesystemPath,
  originalFileContentUrl,
  urlOfArtifact,
} from "@/core/artifacts/utils";
import { externalFetch } from "@/core/api/request";
import { authHeaders } from "@/core/auth/api";
import { useI18n } from "@/core/i18n/hooks";
import { workbenchArtifactsCopy } from "@/core/i18n/locales/workbench-artifacts";
import { getFileName, type MediaArtifactKind } from "@/core/utils/files";

import { ArtifactReadError } from "./artifact-load-error";

const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3] as const;

export function resolveArtifactMediaUrl({
  filepath,
  threadId,
  isMock,
  download = false,
}: {
  filepath: string;
  threadId: string;
  isMock?: boolean;
  download?: boolean;
}): string {
  if (!isMock && isLocalFilesystemPath(filepath)) {
    return originalFileContentUrl({ filepath, threadId, download });
  }
  return urlOfArtifact({ filepath, threadId, isMock, download });
}

/**
 * Preview image, video, and audio artifacts safely.
 *
 * - Images (including SVG rendered strictly via <img> so script never runs)
 *   and bearer-authenticated media load as blobs with stale-response guards
 *   and revoke-on-unmount.
 * - Cookie/local loopback video & audio stream directly through <video>/<audio>
 *   so Starlette FileResponse handles HTTP Range seeking without buffering the
 *   whole file in memory.
 */
export function MediaArtifactPreview({
  filepath,
  displayPath,
  threadId,
  kind,
  isMock,
  onDownload,
}: {
  filepath: string;
  displayPath?: string;
  threadId: string;
  kind: MediaArtifactKind;
  isMock?: boolean;
  onDownload?: () => void;
}) {
  const { t, locale } = useI18n();
  const copy = workbenchArtifactsCopy(locale);
  const labelPath = artifactDisplayPath(displayPath ?? filepath);
  const filename = getFileName(labelPath) || "media";
  const [revision, setRevision] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null);
  const [dimensions, setDimensions] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [streamError, setStreamError] = useState<unknown>(null);

  const requestUrl = resolveArtifactMediaUrl({ filepath, threadId, isMock });
  const hasBearerAuth = Object.keys(authHeaders()).length > 0;
  const shouldStreamDirect =
    (kind === "video" || kind === "audio") && !hasBearerAuth;

  const [result, setResult] = useState<{
    requestUrl: string;
    src?: string;
    error?: unknown;
  } | null>(null);

  useEffect(() => {
    setZoom(null);
    setDimensions(null);
    setStreamError(null);
  }, [requestUrl]);

  useEffect(() => {
    if (shouldStreamDirect) {
      setResult(null);
      return;
    }
    const controller = new AbortController();
    let objectUrl: string | null = null;
    setResult(null);
    void externalFetch(requestUrl, {
      headers: authHeaders(),
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new ArtifactLoadError(response.status, "file read failed");
        }
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setResult({ requestUrl, src: objectUrl });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setResult({ requestUrl, error });
        }
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [requestUrl, revision, shouldStreamDirect]);

  const current = result?.requestUrl === requestUrl ? result : null;
  const activeError = shouldStreamDirect ? streamError : current?.error;
  const mediaSrc = shouldStreamDirect
    ? `${requestUrl}${requestUrl.includes("?") ? "&" : "?"}_rev=${revision}`
    : current?.src;

  if (activeError) {
    return (
      <ArtifactReadError
        error={activeError}
        onRetry={() => {
          setStreamError(null);
          setRevision((value) => value + 1);
        }}
      />
    );
  }

  if (!mediaSrc) {
    return <PanelLoading label={t.common.loading} className="size-full" />;
  }

  if (kind === "video") {
    return (
      <div
        className="flex size-full flex-col items-center justify-center bg-black/90 p-3"
        data-testid="media-preview-video"
      >
        <video
          key={mediaSrc}
          controls
          playsInline
          preload="metadata"
          src={mediaSrc}
          aria-label={filename}
          className="max-h-full max-w-full rounded-md bg-black shadow-sm"
          onError={() =>
            setStreamError(
              new ArtifactLoadError(500, "video playback failed"),
            )
          }
        />
      </div>
    );
  }

  if (kind === "audio") {
    return (
      <div
        className="flex size-full flex-col items-center justify-center p-6"
        data-testid="media-preview-audio"
      >
        <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-xl border border-border-subtle bg-muted/30 p-6 text-center">
          <div className="flex size-12 items-center justify-center rounded-full border border-border-subtle bg-background text-muted-foreground">
            <FileAudioIcon className="size-6" aria-hidden="true" />
          </div>
          <p className="w-full truncate text-sm font-medium text-foreground">
            {filename}
          </p>
          <audio
            key={mediaSrc}
            controls
            preload="metadata"
            src={mediaSrc}
            aria-label={filename}
            className="w-full"
            onError={() =>
              setStreamError(
                new ArtifactLoadError(500, "audio playback failed"),
              )
            }
          />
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

  const currentZoomIndex =
    zoom === null
      ? ZOOM_STEPS.indexOf(1)
      : ZOOM_STEPS.findIndex((step) => step >= zoom);

  const handleZoomOut = () => {
    if (zoom === null) {
      setZoom(0.75);
      return;
    }
    const idx = ZOOM_STEPS.findIndex((step) => step >= zoom);
    const nextIdx = Math.max(0, (idx === -1 ? ZOOM_STEPS.length - 1 : idx) - 1);
    setZoom(ZOOM_STEPS[nextIdx]!);
  };

  const handleZoomIn = () => {
    if (zoom === null) {
      setZoom(1.25);
      return;
    }
    const nextIdx = Math.min(
      ZOOM_STEPS.length - 1,
      (currentZoomIndex === -1 ? 3 : currentZoomIndex) + 1,
    );
    setZoom(ZOOM_STEPS[nextIdx]!);
  };

  return (
    <div
      className="relative flex size-full flex-col overflow-hidden"
      data-testid="media-preview-image"
    >
      <div
        className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4"
        style={{
          backgroundImage:
            "radial-gradient(hsl(var(--muted-foreground) / 0.14) 1px, transparent 1px)",
          backgroundSize: "16px 16px",
        }}
      >
        <img
          src={mediaSrc}
          alt={filename}
          onLoad={(event) => {
            const img = event.currentTarget;
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              setDimensions({
                width: img.naturalWidth,
                height: img.naturalHeight,
              });
            }
          }}
          onError={() =>
            setStreamError(
              new ArtifactLoadError(500, "image decode failed"),
            )
          }
          style={
            zoom === null
              ? undefined
              : {
                  width: dimensions ? `${dimensions.width * zoom}px` : undefined,
                  maxWidth: "none",
                  maxHeight: "none",
                }
          }
          className={
            zoom === null
              ? "max-h-full max-w-full rounded-sm object-contain shadow-sm"
              : "rounded-sm object-contain shadow-sm"
          }
        />
      </div>
      <div className="flex shrink-0 items-center justify-between border-t border-border-subtle bg-muted/20 px-3 py-1.5 text-xs text-muted-foreground">
        <span>
          {dimensions ? `${dimensions.width} × ${dimensions.height}` : filename}
        </span>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-6"
            onClick={handleZoomOut}
            disabled={zoom !== null && zoom <= ZOOM_STEPS[0]}
            aria-label={copy.zoomOut}
            title={copy.zoomOut}
          >
            <ZoomOutIcon className="size-3.5" />
          </Button>
          <span className="min-w-12 text-center tabular-nums">
            {zoom === null ? copy.zoomReset : `${Math.round(zoom * 100)}%`}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-6"
            onClick={handleZoomIn}
            disabled={
              zoom !== null && zoom >= (ZOOM_STEPS[ZOOM_STEPS.length - 1] ?? 3)
            }
            aria-label={copy.zoomIn}
            title={copy.zoomIn}
          >
            <ZoomInIcon className="size-3.5" />
          </Button>
          {zoom !== null && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="size-6"
              onClick={() => setZoom(null)}
              aria-label={copy.zoomReset}
              title={copy.zoomReset}
            >
              <RotateCcwIcon className="size-3" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
