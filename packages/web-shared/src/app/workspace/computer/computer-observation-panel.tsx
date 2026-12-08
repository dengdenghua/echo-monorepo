import type { MouseEvent, RefObject } from "react";
import {
  EyeIcon,
  MousePointerClickIcon,
  RadioIcon,
  ScanSearchIcon,
  SquareIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import type { ComputerScreenshot } from "@/core/computer/api";
import { useI18n } from "@/core/i18n/hooks";
import type { PcScreenStats } from "@/core/tentacle/api";
import { cn } from "@/lib/utils";

import {
  formatPoint,
  getControlIdentity,
  getMatchedControl,
  projectScreenPoint,
} from "./computer-state";
import type {
  BusyAction,
  ObservationMode,
  ScreenPoint,
  ScreenshotImageBox,
  VisualTarget,
} from "./computer-types";

export function ScreenshotActionOverlay({
  cursor,
  imageBox,
  target,
}: {
  cursor: ScreenPoint | null;
  imageBox: ScreenshotImageBox | null;
  target: VisualTarget | null;
}) {
  const { t } = useI18n();
  const tc = (source: string) => t.workspaceComputer[source] ?? source;
  if (!imageBox || (!cursor && !target)) return null;

  const cursorPosition = cursor ? projectScreenPoint(cursor, imageBox) : null;
  const targetPosition = target ? projectScreenPoint(target, imageBox) : null;
  const shouldDrawPath =
    cursorPosition &&
    targetPosition &&
    Math.hypot(
      cursorPosition.left - targetPosition.left,
      cursorPosition.top - targetPosition.top,
    ) > 12;

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {shouldDrawPath ? (
        <svg className="absolute inset-0 size-full" aria-hidden="true">
          <line
            x1={cursorPosition.left}
            y1={cursorPosition.top}
            x2={targetPosition.left}
            y2={targetPosition.top}
            className="stroke-core"
            strokeOpacity={0.85}
            strokeDasharray="7 6"
            strokeLinecap="round"
            strokeWidth="2.5"
          />
        </svg>
      ) : null}
      {cursorPosition ? (
        <div
          className="absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: cursorPosition.left, top: cursorPosition.top }}
        >
          <span className="block size-2.5 rounded-full bg-foreground shadow-[var(--shadow-xs)] ring-2 ring-white dark:bg-white dark:ring-background" />
          <span className="absolute left-3 top-2 whitespace-nowrap rounded-md bg-background/90 px-1.5 py-0.5 text-xs font-medium text-foreground shadow-[var(--shadow-xs)]">
            {tc("Current cursor")}
          </span>
        </div>
      ) : null}
      {target && targetPosition ? (
        <div
          className="absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: targetPosition.left, top: targetPosition.top }}
        >
          <span
            className={cn(
              "absolute -inset-4 rounded-full border-2 animate-ping",
              target.tone === "preview"
                ? "border-info/80"
                : target.tone === "candidate"
                  ? "border-success/80"
                  : "border-warning/80",
            )}
          />
          <span
            className={cn(
              "relative grid size-8 place-items-center rounded-full text-white shadow-[var(--shadow-md)] ring-2 ring-white/90",
              target.tone === "preview"
                ? "bg-info"
                : target.tone === "candidate"
                  ? "bg-success"
                  : "bg-warning",
            )}
          >
            <MousePointerClickIcon className="size-4" />
          </span>
          <span className="absolute left-6 top-6 max-w-56 truncate whitespace-nowrap rounded-md border border-border bg-background/95 px-2 py-1 text-xs font-medium text-foreground shadow-[var(--shadow-xs)]">
            {target.label}
          </span>
        </div>
      ) : null}
    </div>
  );
}

export function MatchedControlSummary({
  action,
}: {
  action: Record<string, unknown>;
}) {
  const { t } = useI18n();
  const tc = (source: string) => t.workspaceComputer[source] ?? source;
  const control = getMatchedControl(action);
  if (!control) return null;

  const identity = getControlIdentity(control) || tc("Unnamed control");
  const typeText = [control.control_type, control.class_name]
    .filter(Boolean)
    .join(" · ");
  const centerText = formatPoint(control.center);
  const scoreText =
    typeof control.score === "number" && Number.isFinite(control.score)
      ? Math.round(control.score)
      : null;

  return (
    <div className="mt-2 rounded-lg border border-success/30 bg-success/5 p-2.5 text-xs leading-5 text-success dark:border-success/60">
      <div className="flex items-start gap-2">
        <ScanSearchIcon className="mt-0.5 size-3.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
            <span className="break-words">
              {tc("UIA match: ")}
              {identity}
            </span>
            {scoreText !== null ? (
              <span className="rounded-md border border-success/80 px-1.5 py-0.5 font-mono text-xs">
                {scoreText}
              </span>
            ) : null}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-success/80">
            {typeText ? <span>{typeText}</span> : null}
            {centerText ? (
              <span>
                {tc("Center")} {centerText}
              </span>
            ) : null}
            {control.query ? (
              <span>
                {tc("Query")} {control.query}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

export type ScreenObservationPanelProps = {
  observationMode: ObservationMode;
  onChangeObservationMode: (mode: ObservationMode) => void;
  screenshot: ComputerScreenshot | null;
  pcScreenStats: PcScreenStats | null;
  pcScreenError: string | null;
  liveScreenRunning: boolean;
  liveScreenDetail: string;
  pcStreamIsConnected: boolean;
  pcStreamFrameCount: number;
  busy: BusyAction;
  computerUnavailable: boolean;
  onStartLiveScreen: () => void;
  onStopLiveScreen: () => void;
  liveCanvasFrameRef: RefObject<HTMLDivElement | null>;
  liveCanvasRef: RefObject<HTMLCanvasElement | null>;
  screenshotFrameRef: RefObject<HTMLDivElement | null>;
  screenshotImageRef: RefObject<HTMLImageElement | null>;
  onSelectLiveCanvasPoint: (event: MouseEvent<HTMLCanvasElement>) => void;
  onSelectLiveCanvasCenter: () => void;
  onSelectScreenshotPoint: (event: MouseEvent<HTMLImageElement>) => void;
  onSelectScreenshotCenter: () => void;
  onMeasureScreenshotImage: () => void;
  cursorPoint: ScreenPoint | null;
  liveCanvasBox: ScreenshotImageBox | null;
  screenshotImageBox: ScreenshotImageBox | null;
  visualTarget: VisualTarget | null;
};

export function ScreenObservationPanel({
  observationMode,
  onChangeObservationMode,
  screenshot,
  pcScreenStats,
  pcScreenError,
  liveScreenRunning,
  liveScreenDetail,
  pcStreamIsConnected,
  pcStreamFrameCount,
  busy,
  computerUnavailable,
  onStartLiveScreen,
  onStopLiveScreen,
  liveCanvasFrameRef,
  liveCanvasRef,
  screenshotFrameRef,
  screenshotImageRef,
  onSelectLiveCanvasPoint,
  onSelectLiveCanvasCenter,
  onSelectScreenshotPoint,
  onSelectScreenshotCenter,
  onMeasureScreenshotImage,
  cursorPoint,
  liveCanvasBox,
  screenshotImageBox,
  visualTarget,
}: ScreenObservationPanelProps) {
  const { t } = useI18n();
  const tc = (source: string) => t.workspaceComputer[source] ?? source;

  return (
    <section className="workspace-panel flex min-h-0 flex-col overflow-hidden p-4">
      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold">{tc("Screen observation")}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {observationMode === "snapshot" && screenshot?.created_at ? (
              <span>
                {new Date(screenshot.created_at * 1000).toLocaleTimeString()}
              </span>
            ) : null}
            {observationMode === "live" ? (
              <>
                <span>{liveScreenDetail}</span>
                {pcScreenStats?.config?.backend ? (
                  <span>{pcScreenStats.config.backend}</span>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex overflow-hidden rounded-lg border border-border bg-background p-0.5">
            <button
              type="button"
              onClick={() => onChangeObservationMode("snapshot")}
              className={cn(
                "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                observationMode === "snapshot"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted",
              )}
            >
              {tc("Snapshot")}
            </button>
            <button
              type="button"
              onClick={() => onChangeObservationMode("live")}
              className={cn(
                "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                observationMode === "live"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted",
              )}
            >
              {tc("Live")}
            </button>
          </div>
          {observationMode === "live" ? (
            <Button
              size="sm"
              variant={liveScreenRunning ? "outline" : "default"}
              onClick={liveScreenRunning ? onStopLiveScreen : onStartLiveScreen}
              disabled={busy !== null || computerUnavailable}
            >
              {liveScreenRunning ? (
                <>
                  <SquareIcon className="size-4" />
                  {tc("Stop live")}
                </>
              ) : (
                <>
                  <RadioIcon className="size-4" />
                  {tc("Start live")}
                </>
              )}
            </Button>
          ) : null}
        </div>
      </div>
      <div
        ref={
          observationMode === "live" ? liveCanvasFrameRef : screenshotFrameRef
        }
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/30"
      >
        {observationMode === "live" ? (
          <>
            <p id="live-screen-help" className="sr-only">
              {tc(
                "Click the live screen to select a point. Press Enter to select the center.",
              )}
            </p>
            <canvas
              ref={liveCanvasRef}
              aria-describedby="live-screen-help"
              aria-label={tc("Live computer screen")}
              role="button"
              tabIndex={0}
              className="max-h-full max-w-full cursor-crosshair bg-black object-contain focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              onClick={onSelectLiveCanvasPoint}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                onSelectLiveCanvasCenter();
              }}
            />
            <ScreenshotActionOverlay
              cursor={cursorPoint}
              imageBox={liveCanvasBox}
              target={visualTarget}
            />
            {visualTarget && (
              <div className="pointer-events-none absolute left-3 top-3 rounded-full border border-border bg-background/90 px-3 py-1 text-xs font-medium shadow-[var(--shadow-xs)]">
                {visualTarget.label} · {Math.round(visualTarget.x)},{" "}
                {Math.round(visualTarget.y)}
              </div>
            )}
            <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-2 rounded-full border border-border bg-background/90 px-3 py-1 text-xs shadow-[var(--shadow-xs)]">
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  pcStreamIsConnected
                    ? "bg-success"
                    : pcScreenError
                      ? "bg-destructive"
                      : "bg-warning",
                )}
              />
              <span>{liveScreenDetail}</span>
            </div>
            {pcScreenError ? (
              <div className="pointer-events-none absolute inset-x-6 top-6 rounded-lg border border-destructive/30 bg-background/95 px-3 py-2 text-xs leading-5 text-destructive shadow-[var(--shadow-xs)]">
                {pcScreenError}
              </div>
            ) : null}
            {!pcStreamFrameCount ? (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/70 text-sm text-muted-foreground">
                <RadioIcon className="size-7" />
                {liveScreenRunning
                  ? tc("Waiting for the live screen")
                  : tc("Select “Start live” to open the computer view.")}
              </div>
            ) : null}
          </>
        ) : screenshot?.data_url ? (
          <>
            <p id="screenshot-help" className="sr-only">
              {tc(
                "Click the screenshot to select a point. Press Enter to select the center.",
              )}
            </p>
            <img
              ref={screenshotImageRef}
              src={screenshot.data_url}
              alt={tc("Current screen screenshot")}
              aria-describedby="screenshot-help"
              role="button"
              tabIndex={0}
              className="max-h-full max-w-full cursor-crosshair object-contain focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              onLoad={onMeasureScreenshotImage}
              onClick={onSelectScreenshotPoint}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                onSelectScreenshotCenter();
              }}
            />
            <ScreenshotActionOverlay
              cursor={cursorPoint}
              imageBox={screenshotImageBox}
              target={visualTarget}
            />
            {visualTarget && (
              <div className="pointer-events-none absolute left-3 top-3 rounded-full border border-border bg-background/90 px-3 py-1 text-xs font-medium shadow-[var(--shadow-xs)]">
                {visualTarget.label} · {Math.round(visualTarget.x)},{" "}
                {Math.round(visualTarget.y)}
              </div>
            )}
          </>
        ) : (
          <div className="flex flex-col items-center gap-2 text-sm text-muted-foreground">
            <EyeIcon className="size-7" />
            {tc("Select “Capture screen” to take a desktop screenshot.")}
          </div>
        )}
      </div>
    </section>
  );
}
