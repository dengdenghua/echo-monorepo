import {
  type MouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  captureComputerScreen,
  type ComputerScreenshot,
} from "@/core/computer/api";
import type { ControlSessionOptions } from "@/core/control-session";
import {
  getPcScreenStats,
  startPcScreenCapture,
  stopPcScreenCapture,
  type PcScreenStats,
} from "@/core/tentacle/api";
import { usePcScreenStream } from "@/core/tentacle/use-pc-screen-stream";
import { swallow } from "@/core/utils/log";

import type {
  ActionKind,
  BusyAction,
  LogItem,
  ObservationMode,
  ScreenPoint,
  ScreenshotImageBox,
  TranslateComputer,
} from "./computer-types";

export function useComputerScreen({
  tc,
  addLog,
  setBusy,
  setSelectedPoint,
  setActionKind,
  setX,
  setY,
  setHighlightedAction,
  computerControlSession,
}: {
  tc: TranslateComputer;
  addLog: (item: Omit<LogItem, "id">) => void;
  setBusy: (next: BusyAction) => void;
  setSelectedPoint: (point: ScreenPoint | null) => void;
  setActionKind: (kind: ActionKind) => void;
  setX: (x: string) => void;
  setY: (y: string) => void;
  setHighlightedAction: (action: Record<string, unknown> | null) => void;
  computerControlSession: ControlSessionOptions;
}) {
  const [screenshot, setScreenshot] = useState<ComputerScreenshot | null>(null);
  const [observationMode, setObservationMode] =
    useState<ObservationMode>("snapshot");
  const [pcScreenStats, setPcScreenStats] = useState<PcScreenStats | null>(
    null,
  );
  const [pcScreenError, setPcScreenError] = useState<string | null>(null);
  const [screenshotImageBox, setScreenshotImageBox] =
    useState<ScreenshotImageBox | null>(null);
  const [liveCanvasBox, setLiveCanvasBox] = useState<ScreenshotImageBox | null>(
    null,
  );

  const screenshotFrameRef = useRef<HTMLDivElement | null>(null);
  const screenshotImageRef = useRef<HTMLImageElement | null>(null);
  const liveCanvasFrameRef = useRef<HTMLDivElement | null>(null);
  const liveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pcStream = usePcScreenStream(liveCanvasRef, {
    enabled: observationMode === "live",
  });

  const refreshPcStreamStats = useCallback(async () => {
    try {
      const data = await getPcScreenStats();
      setPcScreenStats(data);
      setPcScreenError(null);
    } catch (error) {
      swallow(error);
      setPcScreenError(String(error));
    }
  }, []);

  const startLiveScreen = useCallback(async () => {
    setBusy("stream");
    setPcScreenError(null);
    try {
      const data = await startPcScreenCapture({
        fps: 10,
        scale: 1,
        quality: 72,
      });
      setPcScreenStats(data.stats);
      setObservationMode("live");
      addLog({
        title: tc("Live screen started"),
        detail: tc(
          "The computer view is now live. Clicking the view only selects a point; it does not execute anything.",
        ),
        tone: "ok",
      });
    } catch (error) {
      swallow(error);
      setPcScreenError(String(error));
      addLog({
        title: tc("Failed to start live screen"),
        detail: String(error),
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  }, [addLog, setBusy, tc]);

  const stopLiveScreen = useCallback(async () => {
    setBusy("stream");
    try {
      const data = await stopPcScreenCapture();
      setPcScreenStats(data.last_stats);
      addLog({
        title: tc("Live screen stopped"),
        detail: tc(
          "The current workspace layout is preserved. Restart the live screen when needed.",
        ),
        tone: "ok",
      });
    } catch (error) {
      swallow(error);
      setPcScreenError(String(error));
      addLog({
        title: tc("Failed to stop live screen"),
        detail: String(error),
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  }, [addLog, setBusy, tc]);

  useEffect(() => {
    if (observationMode !== "live") return;
    void refreshPcStreamStats();
    const handle = window.setInterval(() => {
      void refreshPcStreamStats();
    }, 3000);
    return () => window.clearInterval(handle);
  }, [observationMode, refreshPcStreamStats]);

  const measureScreenshotImage = useCallback(() => {
    const frame = screenshotFrameRef.current;
    const image = screenshotImageRef.current;
    if (!frame || !image || !image.naturalWidth || !image.naturalHeight) return;

    const frameRect = frame.getBoundingClientRect();
    const imageRect = image.getBoundingClientRect();
    setScreenshotImageBox({
      left: imageRect.left - frameRect.left,
      top: imageRect.top - frameRect.top,
      width: imageRect.width,
      height: imageRect.height,
      naturalWidth: image.naturalWidth,
      naturalHeight: image.naturalHeight,
    });
  }, []);

  const measureLiveCanvas = useCallback(() => {
    const frame = liveCanvasFrameRef.current;
    const canvas = liveCanvasRef.current;
    if (!frame || !canvas || !canvas.width || !canvas.height) return;

    const frameRect = frame.getBoundingClientRect();
    const canvasRect = canvas.getBoundingClientRect();
    const next: ScreenshotImageBox = {
      left: canvasRect.left - frameRect.left,
      top: canvasRect.top - frameRect.top,
      width: canvasRect.width,
      height: canvasRect.height,
      naturalWidth: canvas.width,
      naturalHeight: canvas.height,
    };
    // Re-runs on every incoming stream frame (up to 10x/sec) via the
    // effect below, but the canvas's on-screen position/size only
    // actually changes on resize/layout events. Skip the setState
    // (and the full-page re-render it triggers) when nothing moved.
    setLiveCanvasBox((current) =>
      current &&
      current.left === next.left &&
      current.top === next.top &&
      current.width === next.width &&
      current.height === next.height &&
      current.naturalWidth === next.naturalWidth &&
      current.naturalHeight === next.naturalHeight
        ? current
        : next,
    );
  }, []);

  useEffect(() => {
    if (!screenshot?.data_url) {
      setScreenshotImageBox(null);
      return;
    }

    const frame = screenshotFrameRef.current;
    const image = screenshotImageRef.current;
    if (!frame || !image) return;

    const resizeObserver = new ResizeObserver(measureScreenshotImage);
    resizeObserver.observe(frame);
    resizeObserver.observe(image);
    window.addEventListener("resize", measureScreenshotImage);
    const frameId = window.requestAnimationFrame(measureScreenshotImage);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", measureScreenshotImage);
      window.cancelAnimationFrame(frameId);
    };
  }, [measureScreenshotImage, screenshot?.data_url]);

  useEffect(() => {
    if (observationMode !== "live") {
      setLiveCanvasBox(null);
      return;
    }
    const frame = liveCanvasFrameRef.current;
    const canvas = liveCanvasRef.current;
    if (!frame || !canvas) return;

    const resizeObserver = new ResizeObserver(measureLiveCanvas);
    resizeObserver.observe(frame);
    resizeObserver.observe(canvas);
    window.addEventListener("resize", measureLiveCanvas);
    const frameId = window.requestAnimationFrame(measureLiveCanvas);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", measureLiveCanvas);
      window.cancelAnimationFrame(frameId);
    };
  }, [measureLiveCanvas, observationMode]);

  useEffect(() => {
    if (observationMode !== "live") return;
    const frameId = window.requestAnimationFrame(measureLiveCanvas);
    return () => window.cancelAnimationFrame(frameId);
  }, [measureLiveCanvas, observationMode, pcStream.frameCount]);

  const capture = useCallback(async () => {
    setBusy("capture");
    try {
      const data = await captureComputerScreen({
        controlSessionId: computerControlSession.sessionId,
      });
      setScreenshot(data);
      setHighlightedAction(null);
      await computerControlSession.recordEvidence?.({
        kind: "screenshot",
        action: "capture",
        ok: data.ok,
        summary: data.ok
          ? `${data.size_bytes || 0} bytes`
          : data.error || "capture failed",
        detail: {
          path: data.path,
          size_bytes: data.size_bytes,
          created_at: data.created_at,
        },
      });
      addLog({
        title: data.ok
          ? tc("Current screen captured")
          : tc("Screenshot failed"),
        detail: data.ok ? `${data.size_bytes || 0} bytes` : data.error || "",
        tone: data.ok ? "ok" : "error",
      });
    } catch (error) {
      swallow(error);
      addLog({
        title: tc("Screenshot request failed"),
        detail: String(error),
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  }, [addLog, computerControlSession, setBusy, setHighlightedAction, tc]);

  const applySelectedPoint = useCallback(
    (px: number, py: number, title: string) => {
      setSelectedPoint({ x: px, y: py });
      setActionKind("click");
      setX(String(px));
      setY(String(py));
      addLog({
        title,
        detail: `${px}, ${py}`,
        tone: "ok",
      });
    },
    [addLog, setActionKind, setSelectedPoint, setX, setY],
  );

  const selectScreenshotPoint = useCallback(
    (event: MouseEvent<HTMLImageElement>) => {
      const img = screenshotImageRef.current;
      if (!img) return;
      const rect = img.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const realX = Math.round(
        ((event.clientX - rect.left) / rect.width) * img.naturalWidth,
      );
      const realY = Math.round(
        ((event.clientY - rect.top) / rect.height) * img.naturalHeight,
      );
      const clampedX = Math.max(0, Math.min(realX, img.naturalWidth - 1));
      const clampedY = Math.max(0, Math.min(realY, img.naturalHeight - 1));
      setScreenshotImageBox((current) =>
        current
          ? {
              ...current,
              naturalWidth: img.naturalWidth,
              naturalHeight: img.naturalHeight,
            }
          : current,
      );
      applySelectedPoint(
        clampedX,
        clampedY,
        tc("Point selected from screenshot"),
      );
    },
    [applySelectedPoint, tc],
  );

  const selectLiveCanvasPoint = useCallback(
    (event: MouseEvent<HTMLCanvasElement>) => {
      const canvas = liveCanvasRef.current;
      if (!canvas || !canvas.width || !canvas.height) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const realX = Math.round(
        ((event.clientX - rect.left) / rect.width) * canvas.width,
      );
      const realY = Math.round(
        ((event.clientY - rect.top) / rect.height) * canvas.height,
      );
      const clampedX = Math.max(0, Math.min(realX, canvas.width - 1));
      const clampedY = Math.max(0, Math.min(realY, canvas.height - 1));
      setLiveCanvasBox((current) =>
        current
          ? {
              ...current,
              naturalWidth: canvas.width,
              naturalHeight: canvas.height,
            }
          : current,
      );
      applySelectedPoint(
        clampedX,
        clampedY,
        tc("Point selected from live screen"),
      );
    },
    [applySelectedPoint, tc],
  );

  const selectScreenshotCenter = useCallback(() => {
    const img = screenshotImageRef.current;
    if (!img || !img.naturalWidth || !img.naturalHeight) return;
    applySelectedPoint(
      Math.floor(img.naturalWidth / 2),
      Math.floor(img.naturalHeight / 2),
      tc("Point selected from screenshot"),
    );
  }, [applySelectedPoint, tc]);

  const selectLiveCanvasCenter = useCallback(() => {
    const canvas = liveCanvasRef.current;
    if (!canvas || !canvas.width || !canvas.height) return;
    applySelectedPoint(
      Math.floor(canvas.width / 2),
      Math.floor(canvas.height / 2),
      tc("Point selected from live screen"),
    );
  }, [applySelectedPoint, tc]);

  const liveScreenRunning = pcScreenStats?.running === true;
  const liveScreenDetail = pcScreenError
    ? tc("Connection error")
    : pcStream.isConnected
      ? `${pcStream.fps} fps · ${pcStream.frameCount} ${tc("frames")}`
      : liveScreenRunning
        ? tc("Waiting for screen")
        : tc("Not started");

  return {
    screenshot,
    setScreenshot,
    observationMode,
    setObservationMode,
    pcScreenStats,
    pcScreenError,
    screenshotImageBox,
    liveCanvasBox,
    screenshotFrameRef,
    screenshotImageRef,
    liveCanvasFrameRef,
    liveCanvasRef,
    pcStream,
    measureScreenshotImage,
    startLiveScreen,
    stopLiveScreen,
    capture,
    selectScreenshotPoint,
    selectLiveCanvasPoint,
    selectScreenshotCenter,
    selectLiveCanvasCenter,
    liveScreenRunning,
    liveScreenDetail,
  };
}
