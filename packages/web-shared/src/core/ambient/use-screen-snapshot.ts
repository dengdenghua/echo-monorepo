import { useCallback, useLayoutEffect, useRef, useState } from "react";

import type { ComposerImageInjectionDetail } from "@/components/workspace/chat-input-box/helpers";
import { liveCompanionCopy } from "@/core/i18n/locales/live-companion";

export interface CaptureScreenOptions {
  maxWidth?: number;
  filenamePrefix?: string;
  signal?: AbortSignal;
}

type InjectFrame = (detail: Omit<ComposerImageInjectionDetail, "threadId">) => boolean;

function releaseStream(stream: MediaStream) {
  for (const track of stream.getTracks()) {
    track.onended = null;
    try {
      track.stop();
    } catch {
      // Continue releasing the other tracks.
    }
  }
}

function isDisplayMediaSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getDisplayMedia === "function" &&
    typeof document !== "undefined"
  );
}

function isUserCancelledCapture(err: unknown): boolean {
  if (typeof err !== "object" || err === null || !("name" in err)) {
    return false;
  }
  const name = err.name;
  return name === "NotAllowedError" || name === "AbortError";
}

async function prepareVideoElement(
  stream: MediaStream,
  signal?: AbortSignal,
): Promise<HTMLVideoElement> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;

  await new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      window.clearTimeout(timeoutId);
      signal?.removeEventListener("abort", abort);
      video.onloadedmetadata = null;
      video.onerror = null;
      if (error) {
        video.srcObject = null;
        reject(error);
      } else {
        resolve();
      }
    };
    const abort = () => finish(new DOMException("Capture cancelled", "AbortError"));
    const timeoutId = window.setTimeout(() => finish(new Error("SCREEN_CAPTURE_TIMEOUT")), 5000);
    video.onloadedmetadata = () => finish();
    video.onerror = () => finish(new Error("SCREEN_CAPTURE_LOAD_FAILED"));
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    else if (video.readyState >= 1) finish();
  });

  await video.play().catch(() => {
    // Headless / virtual environments can paint frames without explicit play().
  });
  return video;
}

function drawVideoFrameToPng(
  video: HTMLVideoElement,
  options: CaptureScreenOptions = {},
): Promise<File> {
  const maxWidth = options.maxWidth ?? 1600;
  const filenamePrefix = options.filenamePrefix ?? "screen-snapshot";
  const sourceWidth = video.videoWidth || 1280;
  const sourceHeight = video.videoHeight || 720;
  const scale = sourceWidth > maxWidth ? maxWidth / sourceWidth : 1;
  const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
  const targetHeight = Math.max(1, Math.round(sourceHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("SCREEN_CAPTURE_CANVAS_UNAVAILABLE");
  }
  ctx.drawImage(video, 0, 0, targetWidth, targetHeight);

  return new Promise<File>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("SCREEN_CAPTURE_ENCODE_FAILED"));
        return;
      }
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      resolve(
        new File([blob], `${filenamePrefix}-${stamp}.png`, {
          type: "image/png",
        }),
      );
    }, "image/png");
  });
}

function drawThumbnailDataUrl(
  video: HTMLVideoElement,
  maxWidth = 320,
  quality = 0.72,
): string | null {
  try {
    const sourceWidth = video.videoWidth || 1280;
    const sourceHeight = video.videoHeight || 720;
    const scale = sourceWidth > maxWidth ? maxWidth / sourceWidth : 1;
    const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
    const targetHeight = Math.max(1, Math.round(sourceHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
    if (typeof canvas.toDataURL !== "function") return null;
    return canvas.toDataURL("image/jpeg", quality);
  } catch {
    return null;
  }
}

function computeFrameSignature(video: HTMLVideoElement): string | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 16;
    canvas.height = 9;
    const ctx = canvas.getContext("2d");
    if (!ctx || typeof ctx.getImageData !== "function") return null;
    ctx.drawImage(video, 0, 0, 16, 9);
    const data = ctx.getImageData(0, 0, 16, 9).data;
    let hash = 0;
    for (let i = 0; i < data.length; i += 4) {
      const bucket = ((data[i] ?? 0) >> 5) * 64 + ((data[i + 1] ?? 0) >> 5) * 8 + ((data[i + 2] ?? 0) >> 5);
      hash = (hash * 31 + bucket) >>> 0;
    }
    return String(hash);
  } catch {
    return null;
  }
}

/**
 * Grabs a single clean PNG frame from a user-selected screen/window/tab via
 * `getDisplayMedia`, then immediately stops all media tracks so no lingering
 * browser screen-share banner stays active.
 */
export async function captureScreenSnapshotFile(
  options: CaptureScreenOptions = {},
): Promise<File | null> {
  if (!isDisplayMediaSupported()) {
    throw new Error("SCREEN_CAPTURE_UNSUPPORTED");
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 1, max: 5 } },
      audio: false,
    });
  } catch (err) {
    if (isUserCancelledCapture(err)) {
      return null;
    }
    throw err;
  }

  let video: HTMLVideoElement | undefined;
  const stop = () => releaseStream(stream);
  options.signal?.addEventListener("abort", stop, { once: true });
  try {
    if (options.signal?.aborted) {
      stop();
      return null;
    }
    video = await prepareVideoElement(stream, options.signal);
    if (options.signal?.aborted) return null;
    const file = await drawVideoFrameToPng(video, options);
    return options.signal?.aborted ? null : file;
  } finally {
    options.signal?.removeEventListener("abort", stop);
    if (video) video.srcObject = null;
    if (!options.signal?.aborted) stop();
  }
}

export interface UseScreenSnapshotOptions {
  locale?: string;
  inject?: InjectFrame;
  onCaptured?: (file: File) => void;
}

export interface UseScreenSnapshotResult {
  supported: boolean;
  capturing: boolean;
  error: string | null;
  captureScreen: (promptOverride?: string) => Promise<File | null>;
  clearError: () => void;
}

export function useScreenSnapshot(
  options: UseScreenSnapshotOptions = {},
): UseScreenSnapshotResult {
  const { locale = "zh-CN", onCaptured, inject } = options;
  const copy = liveCompanionCopy(locale);
  const [supported] = useState<boolean>(() => isDisplayMediaSupported());
  const [capturing, setCapturing] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    setCapturing(false);
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [inject]);
  const [error, setError] = useState<string | null>(null);

  const clearError = useCallback(() => setError(null), []);

  const captureScreen = useCallback(
    async (promptOverride?: string): Promise<File | null> => {
      if (pending.current) return null;
      const request = new AbortController();
      pending.current = request;
      setError(null);
      setCapturing(true);
      try {
        const file = await captureScreenSnapshotFile({ signal: request.signal });
        if (!file || request.signal.aborted) {
          return null;
        }
        const detail = {
          images: [file],
          sourceLabel: copy.snapshotLabel,
          text: promptOverride ?? copy.snapshotPrompt,
        };
        if (inject && !inject(detail)) return null;
        onCaptured?.(file);
        return file;
      } catch (err) {
        if (request.signal.aborted) return null;
        const message =
          err instanceof Error && err.message === "SCREEN_CAPTURE_UNSUPPORTED"
            ? copy.snapshotUnavailable
            : copy.snapshotFailed;
        setError(message);
        return null;
      } finally {
        if (pending.current === request) {
          pending.current = null;
          setCapturing(false);
        }
      }
    },
    [copy, inject, onCaptured],
  );

  return {
    supported,
    capturing,
    error,
    captureScreen,
    clearError,
  };
}

export interface UseLiveScreenWatchOptions {
  locale?: string;
  inject?: InjectFrame;
  sampleIntervalMs?: number;
}

export interface RealtimeScreenKeyframe {
  dataUrl: string;
  signature: string | null;
}

export interface UseLiveScreenWatchResult {
  supported: boolean;
  watching: boolean;
  starting: boolean;
  thumbnailUrl: string | null;
  changeCount: number;
  error: string | null;
  startWatching: () => Promise<boolean>;
  stopWatching: () => void;
  grabCurrentFrameFile: (filenamePrefix?: string) => Promise<File | null>;
  /** Synchronously grabs a compact JPEG keyframe + perceptual hash for Realtime voice context. */
  grabRealtimeKeyframe: (options?: {
    maxWidth?: number;
    quality?: number;
  }) => RealtimeScreenKeyframe | null;
  askWithCurrentFrame: (promptOverride?: string) => Promise<File | null>;
  clearError: () => void;
}

/**
 * Maintains a low-overhead local screen watch stream with change detection so
 * voice turns or quick prompts can attach the live screen frame without
 * re-prompting the browser picker each time.
 */
export function useLiveScreenWatch(
  options: UseLiveScreenWatchOptions = {},
): UseLiveScreenWatchResult {
  const { locale = "zh-CN", sampleIntervalMs = 2500, inject } = options;
  const copy = liveCompanionCopy(locale);
  const [supported] = useState<boolean>(() => isDisplayMediaSupported());
  const [watching, setWatching] = useState(false);
  const [starting, setStarting] = useState(false);
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const [changeCount, setChangeCount] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const intervalRef = useRef<number | null>(null);
  const lastSigRef = useRef<string | null>(null);

  const clearError = useCallback(() => setError(null), []);

  const stopWatching = useCallback(() => {
    requestRef.current?.abort();
    requestRef.current = null;
    setStarting(false);
    if (intervalRef.current !== null && typeof window !== "undefined") {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    const video = videoRef.current;
    if (video) {
      video.srcObject = null;
      videoRef.current = null;
    }
    const stream = streamRef.current;
    if (stream) {
      releaseStream(stream);
      streamRef.current = null;
    }
    lastSigRef.current = null;
    setWatching(false);
    setThumbnailUrl(null);
  }, []);

  useLayoutEffect(() => stopWatching, [stopWatching, inject]);

  const startWatching = useCallback(async (): Promise<boolean> => {
    if (requestRef.current) return !!videoRef.current;
    if (!isDisplayMediaSupported()) {
      setError(copy.liveUnavailable);
      return false;
    }
    const request = new AbortController();
    requestRef.current = request;
    setError(null);
    setStarting(true);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 2, max: 5 } },
        audio: false,
      });
      if (request.signal.aborted) {
        releaseStream(stream);
        return false;
      }
      streamRef.current = stream;
      stream.getTracks().forEach((track) => {
        track.onended = () => {
          if (requestRef.current === request) stopWatching();
        };
      });
      const video = await prepareVideoElement(stream, request.signal);
      if (request.signal.aborted) {
        video.srcObject = null;
        return false;
      }
      videoRef.current = video;

      const initialThumb = drawThumbnailDataUrl(video);
      if (initialThumb) setThumbnailUrl(initialThumb);
      lastSigRef.current = computeFrameSignature(video);
      setChangeCount(0);
      setWatching(true);

      if (typeof window !== "undefined") {
        intervalRef.current = window.setInterval(() => {
          const activeVideo = videoRef.current;
          if (!activeVideo) return;
          const sig = computeFrameSignature(activeVideo);
          if (sig && sig === lastSigRef.current) return;
          lastSigRef.current = sig;
          const thumb = drawThumbnailDataUrl(activeVideo);
          if (thumb) setThumbnailUrl(thumb);
          setChangeCount((c) => c + 1);
        }, sampleIntervalMs);
      }
      return true;
    } catch (err) {
      if (request.signal.aborted) return false;
      stopWatching();
      if (isUserCancelledCapture(err)) {
        return false;
      }
      setError(copy.liveFailed);
      return false;
    } finally {
      if (requestRef.current === request) setStarting(false);
    }
  }, [copy, sampleIntervalMs, stopWatching]);

  const grabCurrentFrameFile = useCallback(
    async (filenamePrefix = "live-screen"): Promise<File | null> => {
      const video = videoRef.current;
      if (!video || !streamRef.current) return null;
      try {
        const file = await drawVideoFrameToPng(video, { filenamePrefix });
        return video === videoRef.current ? file : null;
      } catch {
        return null;
      }
    },
    [],
  );

  const grabRealtimeKeyframe = useCallback(
    (frameOptions?: {
      maxWidth?: number;
      quality?: number;
    }): RealtimeScreenKeyframe | null => {
      const video = videoRef.current;
      if (!video || !streamRef.current) return null;
      const dataUrl = drawThumbnailDataUrl(
        video,
        frameOptions?.maxWidth ?? 768,
        frameOptions?.quality ?? 0.68,
      );
      if (!dataUrl) return null;
      const signature = computeFrameSignature(video) ?? lastSigRef.current;
      if (signature) lastSigRef.current = signature;
      return { dataUrl, signature };
    },
    [],
  );

  const askWithCurrentFrame = useCallback(
    async (promptOverride?: string): Promise<File | null> => {
      const file = await grabCurrentFrameFile("live-screen");
      if (!file) return null;
      const detail = {
        images: [file],
        sourceLabel: copy.liveLabel,
        text: promptOverride ?? copy.livePrompt,
      };
      if (inject && !inject(detail)) return null;
      return file;
    },
    [copy, grabCurrentFrameFile, inject],
  );

  return {
    supported,
    watching,
    starting,
    thumbnailUrl,
    changeCount,
    error,
    startWatching,
    stopWatching,
    grabCurrentFrameFile,
    grabRealtimeKeyframe,
    askWithCurrentFrame,
    clearError,
  };
}
