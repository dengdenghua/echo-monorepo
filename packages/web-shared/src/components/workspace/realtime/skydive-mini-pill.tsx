import { QueryClientContext } from "@tanstack/react-query";
import {
  EraserIcon,
  EyeIcon,
  EyeOffIcon,
  Loader2Icon,
  Maximize2Icon,
  MicIcon,
  OctagonXIcon,
  Settings2Icon,
  XIcon,
} from "lucide-react";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useLiveScreenWatch } from "@/core/ambient/use-screen-snapshot";
import { useRealtimeVoiceWebRtc } from "@/core/ambient/use-realtime-voice-webrtc";
import {
  REALTIME_COMPUTER_INSTRUCTIONS,
  REALTIME_COMPUTER_TOOLS,
  decideVoiceRoute,
  dispatchVoiceToCopilot,
  executeRealtimeComputerTool,
} from "@/core/ambient/voice-computer-bridge";
import { useAssistantVoiceStatus } from "@/core/assistant/control";
import {
  clearComputerAnnotations,
  triggerComputerCopilotTakeover,
  type ComputerCopilotActiveRun,
} from "@/core/computer/api";
import { acknowledgesRun, watchCopilotRun } from "@/core/computer/copilot-target";
import { emitOpenSettings } from "@/core/events/event-bus";
import { useI18n } from "@/core/i18n/hooks";
import { dispatchQuickReply } from "@/core/messages/quick-reply";
import { writePendingNewSession } from "@/core/threads/pending-new-session";
import { cn } from "@/lib/utils";

import {
  ASSISTANT_TOGGLE_VOICE_EVENT,
  PENDING_AUTO_VOICE_KEY,
} from "./echo-live-companion-controls";

export const OPEN_SKYDIVE_MINI_EVENT = "echo:open-skydive-mini";
export const TOGGLE_SKYDIVE_MINI_EVENT = "echo:toggle-skydive-mini";

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return (
    tag === "input" ||
    tag === "textarea" ||
    tag === "select" ||
    target.isContentEditable
  );
}

/**
 * Minimal Skydive-style floating voice capsule (`Alt+V` / `Ctrl+Shift+V`).
 * Keeps Echo's full workspace power (Gemini Live full-duplex WS, event-driven
 * screen keyframes, live computer-control tools, instant Co-Pilot STOP) behind
 * a zero-clutter pill.
 */
export function SkydiveMiniPill() {
  const { locale } = useI18n();
  const isZh = locale.toLowerCase().startsWith("zh");
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useContext(QueryClientContext);
  const voiceStatusQuery = useAssistantVoiceStatus(Boolean(qc));
  const voiceStatus = qc ? voiceStatusQuery.data : undefined;

  const [open, setOpen] = useState(false);
  const [activeRun, setActiveRun] = useState<ComputerCopilotActiveRun | null>(null);
  const [stopping, setStopping] = useState(false);
  const activeRunRef = useRef<ComputerCopilotActiveRun | null>(null);
  activeRunRef.current = activeRun;

  const liveWatch = useLiveScreenWatch({ locale });
  const liveWatchingRef = useRef(false);
  liveWatchingRef.current = liveWatch.watching;

  const sendScreenFrameRef = useRef<
    (
      imageUrl: string,
      options?: { signature?: string | null; minIntervalMs?: number; force?: boolean },
    ) => boolean
  >(() => false);

  const pushKeyframe = useCallback(
    (minIntervalMs = 2000) => {
      if (!liveWatchingRef.current) return;
      const frame = liveWatch.grabRealtimeKeyframe?.();
      if (!frame) return;
      sendScreenFrameRef.current(frame.dataUrl, {
        signature: frame.signature,
        minIntervalMs,
      });
    },
    [liveWatch],
  );

  const handleUserTranscript = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      const run = activeRunRef.current;
      const decision = decideVoiceRoute(clean, run);
      if (decision !== "chat" && run) {
        void dispatchVoiceToCopilot(clean, decision, run.run_id).then((accepted) => {
          if (!accepted) {
            if (location.pathname.startsWith("/workspace/realtime/")) {
              dispatchQuickReply({ text: clean });
            } else {
              writePendingNewSession(clean);
              void navigate("/workspace/realtime/new");
            }
          }
        });
        return;
      }
      if (location.pathname.startsWith("/workspace/realtime/")) {
        dispatchQuickReply({ text: clean });
        return;
      }
      writePendingNewSession(clean);
      void navigate("/workspace/realtime/new");
    },
    [location.pathname, navigate],
  );

  const realtime = useRealtimeVoiceWebRtc({
    instructions: REALTIME_COMPUTER_INSTRUCTIONS,
    tools: REALTIME_COMPUTER_TOOLS,
    onToolCall: executeRealtimeComputerTool,
    onSpeechStarted: () => pushKeyframe(1000),
    maxRetainedImages: 1,
    onUserTranscript: handleUserTranscript,
  });
  sendScreenFrameRef.current = realtime.sendScreenFrame;

  const isGeminiLive = Boolean(voiceStatus?.realtime_live_available);
  const isWebRtc = Boolean(voiceStatus?.realtime_webrtc_available);
  const realtimeReady = isGeminiLive || isWebRtc;
  const neuralFallbackReady = Boolean(
    voiceStatus?.neural_tts_available || voiceStatus?.neural_stt_available,
  );
  const voiceConfigured = realtimeReady || neuralFallbackReady;

  const statusBadge = isGeminiLive
    ? isZh
      ? "Gemini Live 全双工"
      : "Gemini Live"
    : isWebRtc
      ? isZh
        ? "WebRTC 实时"
        : "WebRTC Live"
      : neuralFallbackReady
        ? isZh
          ? "神经语音"
          : "Neural Voice"
        : isZh
          ? "未配置语音"
          : "Voice Unconfigured";

  const closePill = useCallback(() => {
    realtime.disconnect();
    if (liveWatchingRef.current) liveWatch.stopWatching();
    setOpen(false);
  }, [liveWatch, realtime]);

  const handleVoiceClick = useCallback(() => {
    if (realtime.speaking) {
      realtime.bargeIn();
      return;
    }
    if (realtime.connected || realtime.connecting) {
      realtime.disconnect();
      return;
    }
    if (realtimeReady) {
      void realtime.connect().then((ok) => {
        if (!ok) {
          window.dispatchEvent(new CustomEvent(ASSISTANT_TOGGLE_VOICE_EVENT));
        }
      });
      return;
    }
    if (neuralFallbackReady) {
      window.dispatchEvent(new CustomEvent(ASSISTANT_TOGGLE_VOICE_EVENT));
      if (!location.pathname.startsWith("/workspace/realtime/")) {
        try {
          window.sessionStorage.setItem(PENDING_AUTO_VOICE_KEY, "1");
        } catch {
          // Ignore storage errors in restricted environments.
        }
        void navigate("/workspace/realtime/new");
      }
      return;
    }
    emitOpenSettings("models");
  }, [location.pathname, navigate, neuralFallbackReady, realtime, realtimeReady]);

  const handleVoiceClickRef = useRef(handleVoiceClick);
  handleVoiceClickRef.current = handleVoiceClick;

  useEffect(() => {
    if (!open) {
      setActiveRun(null);
      setStopping(false);
      return;
    }
    return watchCopilotRun(setActiveRun);
  }, [open]);

  useEffect(() => {
    if (!realtime.connected || !liveWatch.watching) return;
    pushKeyframe(3000);
  }, [liveWatch.changeCount, liveWatch.watching, pushKeyframe, realtime.connected]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const isAltV =
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "v" &&
        !isEditableTarget(event.target);
      const isModShiftV =
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "v";

      if (isAltV || isModShiftV) {
        event.preventDefault();
        setOpen((prev) => {
          if (prev) {
            realtime.disconnect();
            if (liveWatchingRef.current) liveWatch.stopWatching();
            return false;
          }
          return true;
        });
      } else if (event.key === "Escape" && open) {
        closePill();
      }
    };

    const onOpenEvent = (event: Event) => {
      const autoStart =
        event instanceof CustomEvent &&
        Boolean((event.detail as { autoStart?: boolean } | null)?.autoStart);
      setOpen(true);
      if (autoStart) {
        window.setTimeout(() => handleVoiceClickRef.current(), 0);
      }
    };

    const onToggleEvent = () => {
      setOpen((prev) => {
        if (prev) {
          realtime.disconnect();
          if (liveWatchingRef.current) liveWatch.stopWatching();
          return false;
        }
        return true;
      });
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_SKYDIVE_MINI_EVENT, onOpenEvent);
    window.addEventListener(TOGGLE_SKYDIVE_MINI_EVENT, onToggleEvent);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_SKYDIVE_MINI_EVENT, onOpenEvent);
      window.removeEventListener(TOGGLE_SKYDIVE_MINI_EVENT, onToggleEvent);
    };
  }, [closePill, liveWatch, open, realtime]);

  const handleStopRun = async () => {
    const runId = activeRun?.run_id;
    if (!runId || stopping) return;
    setStopping(true);
    try {
      const res = await triggerComputerCopilotTakeover("skydive_mini_stop", runId);
      if (!res.active || !acknowledgesRun(res, runId)) {
        throw new Error("unconfirmed_stop");
      }
      setActiveRun((prev) => (prev?.run_id === runId ? null : prev));
      toast.success(isZh ? "已请求停止，正在交还控制权" : "Stop requested");
    } catch {
      toast.error(isZh ? "停止未确认，请移动鼠标或双击 Esc。" : "Stop unconfirmed.");
    } finally {
      setStopping(false);
    }
  };

  const handleClearMarks = async () => {
    try {
      const res = await clearComputerAnnotations();
      toast.success(
        isZh
          ? res.cleared > 0
            ? `已清除 ${res.cleared} 处屏幕标注`
            : "当前没有活跃标注"
          : res.cleared > 0
            ? `Cleared ${res.cleared} annotation(s)`
            : "No active annotations",
      );
    } catch {
      toast.info(isZh ? "清除屏幕标注失败" : "Failed to clear annotations");
    }
  };

  const handleToggleWatch = () => {
    if (liveWatch.watching) {
      liveWatch.stopWatching();
    } else {
      void liveWatch.startWatching();
    }
  };

  const handleExpandWorkspace = () => {
    setOpen(false);
    if (!location.pathname.startsWith("/workspace/realtime/")) {
      void navigate("/workspace/realtime/new");
    }
  };

  if (!open) return null;

  return (
    <div
      data-testid="skydive-mini-pill"
      role="region"
      aria-label={isZh ? "Echo 悬浮语音球" : "Echo Mini Voice Pill"}
      className="fixed bottom-6 left-1/2 z-[115] flex w-[min(92vw,560px)] -translate-x-1/2 flex-col gap-2 rounded-2xl border border-border bg-popover/95 px-3 py-2.5 text-popover-foreground shadow-2xl backdrop-blur-xl"
    >
      {activeRun ? (
        <div
          data-testid="skydive-mini-active-run"
          className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs"
        >
          <span className="min-w-0 truncate">
            <span className="font-medium text-amber-600 dark:text-amber-400">
              {isZh ? "正在操作电脑" : "Operating computer"}
            </span>
            <span className="text-muted-foreground mx-1.5">·</span>
            <span>{activeRun.goal}</span>
          </span>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            data-testid="skydive-mini-stop-btn"
            disabled={stopping}
            className="h-6 shrink-0 gap-1 px-2 text-micro"
            onClick={() => void handleStopRun()}
          >
            <OctagonXIcon className="size-3" />
            {isZh ? "停止" : "Stop"}
          </Button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            type="button"
            size="sm"
            data-testid="skydive-mini-voice-btn"
            variant={realtime.connected || realtime.speaking ? "default" : "outline"}
            onClick={handleVoiceClick}
            className={cn(
              "h-9 w-9 shrink-0 rounded-full p-0",
              realtime.speaking && "ring-2 ring-emerald-500/60",
              realtime.connected && !realtime.speaking && "ring-2 ring-rose-500/50",
            )}
            aria-label={isZh ? "切换实时语音" : "Toggle live voice"}
          >
            {realtime.connecting ? (
              <Loader2Icon className="size-4 animate-spin" />
            ) : (
              <MicIcon className="size-4" />
            )}
          </Button>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span
                className={cn(
                  "inline-block size-1.5 rounded-full",
                  realtime.speaking
                    ? "bg-emerald-500 animate-pulse"
                    : realtime.connected
                      ? "bg-rose-500 animate-pulse"
                      : voiceConfigured
                        ? "bg-emerald-500/70"
                        : "bg-muted-foreground/50",
                )}
              />
              <span className="text-xs font-medium">{statusBadge}</span>
              <kbd className="hidden rounded border bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline">
                Alt+V
              </kbd>
            </div>
            <p className="truncate text-[11px] text-muted-foreground">
              {realtime.liveTranscript
                ? realtime.liveTranscript
                : realtime.speaking
                  ? isZh
                    ? "正在播报，点击麦克风随时打断"
                    : "Speaking — click mic to interrupt"
                  : realtime.connected
                    ? isZh
                      ? "聆听中，直接开口或喊「停下」"
                      : "Listening — speak naturally"
                    : isZh
                      ? "点击麦克风开始实时对话"
                      : "Click mic to start live voice"}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {!voiceConfigured ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              data-testid="skydive-mini-setup-btn"
              className="h-7 gap-1 px-2 text-xs"
              onClick={() => emitOpenSettings("models")}
            >
              <Settings2Icon className="size-3.5" />
              {isZh ? "一键配置" : "Setup"}
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant={liveWatch.watching ? "secondary" : "ghost"}
            data-testid="skydive-mini-watch-btn"
            className="h-7 gap-1 px-2 text-xs"
            onClick={handleToggleWatch}
            title={isZh ? "屏幕关键帧观察" : "Watch screen keyframes"}
          >
            {liveWatch.watching ? (
              <EyeOffIcon className="size-3.5" />
            ) : (
              <EyeIcon className="size-3.5" />
            )}
            <span className="hidden sm:inline">{isZh ? "看屏" : "Watch"}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-testid="skydive-mini-clear-marks-btn"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => void handleClearMarks()}
            title={isZh ? "清除屏幕标注" : "Clear screen marks"}
          >
            <EraserIcon className="size-3.5" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-testid="skydive-mini-expand-btn"
            className="h-7 w-7 p-0"
            onClick={handleExpandWorkspace}
            title={isZh ? "展开完整工作台" : "Expand workspace"}
          >
            <Maximize2Icon className="size-3.5" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 w-7 p-0"
            aria-label="Close"
            onClick={closePill}
          >
            <XIcon className="size-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}
