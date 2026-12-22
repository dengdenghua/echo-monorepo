import { QueryClientContext } from "@tanstack/react-query";
import {
  AudioLinesIcon,
  EraserIcon,
  EyeIcon,
  EyeOffIcon,
  Loader2Icon,
  Maximize2Icon,
  OctagonXIcon,
  Settings2Icon,
  SparklesIcon,
  XIcon,
} from "lucide-react";
import {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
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
import {
  fetchProactiveContext,
  useAssistantVoiceStatus,
  type ProactiveContextSuggestion,
} from "@/core/assistant/control";
import {
  captureComputerScreen,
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

function computeDataUrlSignature(dataUrl: string): string {
  return `${dataUrl.length}:${dataUrl.slice(64, 96)}:${dataUrl.slice(-32)}`;
}

const WAVEFORM_WEIGHTS = [0.45, 0.82, 1.0, 0.74, 0.42] as const;

function BreathingWaveform({
  speaking,
  audioLevel = 0,
}: {
  speaking: boolean;
  audioLevel?: number;
}) {
  const level = Math.max(0, Math.min(1, audioLevel));
  const reactive = level > 0.04;
  const fallbackHeights = speaking
    ? ["h-2", "h-3.5", "h-4.5", "h-3", "h-2"]
    : ["h-1.5", "h-3", "h-3.5", "h-2.5", "h-1.5"];
  return (
    <span
      data-testid="skydive-waveform"
      data-audio-reactive={reactive ? "true" : "false"}
      className="flex h-5 items-center justify-center gap-[2.5px]"
      aria-hidden="true"
    >
      {WAVEFORM_WEIGHTS.map((weight, idx) =>
        reactive ? (
          <span
            key={idx}
            style={{ height: `${Math.round(5 + level * weight * 15)}px` }}
            className="w-[2.5px] rounded-full bg-current transition-[height] duration-75 ease-out"
          />
        ) : (
          <span
            key={idx}
            style={{ animationDelay: `${idx * 100}ms` }}
            className={cn(
              "w-[2.5px] rounded-full bg-current motion-safe:animate-pulse",
              fallbackHeights[idx],
            )}
          />
        ),
      )}
    </span>
  );
}

/**
 * Minimal Skydive-style floating voice capsule (`Alt+V` / `Ctrl+Shift+V`).
 * Features a breathing waveform orb, single-line live subtitle, zero-popup
 * native desktop screen watching, and on-demand Co-Pilot STOP / Clear Marks.
 */
export function SkydiveMiniPill({ standalone = false }: { standalone?: boolean } = {}) {
  const { locale } = useI18n();
  const isZh = locale.toLowerCase().startsWith("zh");
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useContext(QueryClientContext);
  const voiceStatusQuery = useAssistantVoiceStatus(Boolean(qc));
  const voiceStatus = qc ? voiceStatusQuery.data : undefined;

  const [open, setOpen] = useState(Boolean(standalone));
  const autoStartedRef = useRef(false);
  const [activeRun, setActiveRun] = useState<ComputerCopilotActiveRun | null>(null);
  const [hadActiveRun, setHadActiveRun] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [nativeWatching, setNativeWatching] = useState(false);
  const [nativeStarting, setNativeStarting] = useState(false);
  const [whisper, setWhisper] = useState<ProactiveContextSuggestion | null>(null);

  const activeRunRef = useRef<ComputerCopilotActiveRun | null>(null);
  activeRunRef.current = activeRun;
  const nativeWatchingRef = useRef(false);
  nativeWatchingRef.current = nativeWatching;
  const nativeInFlightRef = useRef(false);

  const liveWatch = useLiveScreenWatch({ locale });
  const liveWatchingRef = useRef(false);
  liveWatchingRef.current = liveWatch.watching;

  const isWatching = nativeWatching || liveWatch.watching;

  const sendScreenFrameRef = useRef<
    (
      imageUrl: string,
      options?: { signature?: string | null; minIntervalMs?: number; force?: boolean },
    ) => boolean
  >(() => false);

  const captureAndPushNativeFrame = useCallback(
    async (minIntervalMs = 2000, force = false): Promise<boolean> => {
      if (nativeInFlightRef.current) return false;
      nativeInFlightRef.current = true;
      try {
        const res = await captureComputerScreen();
        if (!res.ok || !res.data_url) return false;
        const signature = computeDataUrlSignature(res.data_url);
        sendScreenFrameRef.current(res.data_url, {
          signature,
          minIntervalMs,
          force,
        });
        return true;
      } catch {
        return false;
      } finally {
        nativeInFlightRef.current = false;
      }
    },
    [],
  );

  const pushKeyframe = useCallback(
    (minIntervalMs = 2000) => {
      if (nativeWatchingRef.current) {
        void captureAndPushNativeFrame(minIntervalMs, false);
        return;
      }
      if (!liveWatchingRef.current) return;
      const frame = liveWatch.grabRealtimeKeyframe?.();
      if (!frame) return;
      sendScreenFrameRef.current(frame.dataUrl, {
        signature: frame.signature,
        minIntervalMs,
      });
    },
    [captureAndPushNativeFrame, liveWatch],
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
    ? "Gemini Live"
    : isWebRtc
      ? "WebRTC Live"
      : neuralFallbackReady
        ? isZh
          ? "神经语音"
          : "Neural Voice"
        : isZh
          ? "未配置语音"
          : "Voice Unconfigured";

  const closePill = useCallback(() => {
    realtime.disconnect();
    setNativeWatching(false);
    setHadActiveRun(false);
    setWhisper(null);
    if (liveWatchingRef.current) liveWatch.stopWatching();
    if (standalone) {
      if (window.echo?.shell?.closeVoicePill) {
        void window.echo.shell.closeVoicePill();
      } else {
        window.close();
      }
      return;
    }
    setOpen(false);
  }, [liveWatch, realtime, standalone]);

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
    return watchCopilotRun((run) => {
      setActiveRun(run);
      if (run) setHadActiveRun(true);
    });
  }, [open]);

  useEffect(() => {
    if (!open || activeRun || realtime.speaking) return;
    let cancelled = false;
    void fetchProactiveContext(locale)
      .then((res) => {
        if (cancelled) return;
        const first = res.suggestions?.[0] ?? null;
        setWhisper(first);
      })
      .catch(() => {
        if (!cancelled) setWhisper(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeRun, locale, open, realtime.speaking]);

  useEffect(() => {
    if (!open || !nativeWatching || !realtime.connected) return;
    const timer = window.setInterval(() => {
      void captureAndPushNativeFrame(3500, false);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [captureAndPushNativeFrame, nativeWatching, open, realtime.connected]);

  useEffect(() => {
    if (!realtime.connected || !liveWatch.watching) return;
    pushKeyframe(3000);
  }, [liveWatch.changeCount, liveWatch.watching, pushKeyframe, realtime.connected]);

  useEffect(() => {
    if (!standalone) return;
    const autoStartParam =
      new URLSearchParams(location.search).get("autoStart") === "1";
    if (autoStartParam && !autoStartedRef.current) {
      autoStartedRef.current = true;
      window.setTimeout(() => handleVoiceClickRef.current(), 0);
    }
    const off = window.echo?.on?.("shell:open-voice-pill", (payload) => {
      const shouldStart = Boolean(
        payload &&
          typeof payload === "object" &&
          Reflect.get(payload, "autoStart"),
      );
      if (shouldStart) {
        window.setTimeout(() => handleVoiceClickRef.current(), 0);
      }
    });
    return () => {
      off?.();
    };
  }, [location.search, standalone]);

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
        if (standalone) {
          closePill();
          return;
        }
        if (window.echo?.shell?.toggleVoicePill) {
          void window.echo.shell.toggleVoicePill({ autoStart: true });
          return;
        }
        setOpen((prev) => {
          if (prev) {
            realtime.disconnect();
            setNativeWatching(false);
            setHadActiveRun(false);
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
        Boolean(
          event.detail &&
            typeof event.detail === "object" &&
            Reflect.get(event.detail, "autoStart"),
        );
      if (!standalone && window.echo?.shell?.openVoicePill) {
        void window.echo.shell.openVoicePill({ autoStart });
        return;
      }
      setOpen(true);
      if (autoStart) {
        window.setTimeout(() => handleVoiceClickRef.current(), 0);
      }
    };

    const onToggleEvent = () => {
      if (!standalone && window.echo?.shell?.toggleVoicePill) {
        void window.echo.shell.toggleVoicePill({ autoStart: true });
        return;
      }
      setOpen((prev) => {
        if (prev) {
          realtime.disconnect();
          setNativeWatching(false);
          setHadActiveRun(false);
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
  }, [closePill, liveWatch, open, realtime, standalone]);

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

  const handleToggleWatch = async () => {
    if (nativeWatching || liveWatch.watching) {
      setNativeWatching(false);
      if (liveWatchingRef.current) liveWatch.stopWatching();
      return;
    }
    if (nativeStarting) return;
    setNativeStarting(true);
    const nativeOk = await captureAndPushNativeFrame(0, true);
    setNativeStarting(false);
    if (nativeOk) {
      setNativeWatching(true);
      return;
    }
    void liveWatch.startWatching();
  };

  const handleExpandWorkspace = () => {
    if (standalone) {
      void window.echo?.shell?.focusMainWindow?.({
        route: "/workspace/realtime/new",
      });
      if (window.echo?.shell?.closeVoicePill) {
        void window.echo.shell.closeVoicePill();
      }
      return;
    }
    setOpen(false);
    if (!location.pathname.startsWith("/workspace/realtime/")) {
      void navigate("/workspace/realtime/new");
    }
  };

  if (!open) return null;

  const isInRealtimeWorkspace =
    !standalone && location.pathname.startsWith("/workspace/realtime/");
  const showClearMarks = activeRun !== null || hadActiveRun || isWatching;
  const dragStyle: (CSSProperties & { WebkitAppRegion?: "drag" }) | undefined =
    standalone ? { WebkitAppRegion: "drag" } : undefined;
  const noDragStyle:
    | (CSSProperties & { WebkitAppRegion?: "no-drag" })
    | undefined = standalone ? { WebkitAppRegion: "no-drag" } : undefined;

  const primaryLine = realtime.liveTranscript
    ? realtime.liveTranscript
    : realtime.connecting
      ? isZh
        ? "正在连接实时语音…"
        : "Connecting…"
      : realtime.speaking
        ? isZh
          ? "正在回复 · 点声波打断"
          : "Speaking · tap orb to interrupt"
        : realtime.connected
          ? isWatching
            ? isZh
              ? "边看屏边听你说…"
              : "Watching & listening…"
            : isZh
              ? "聆听中，直接开口就行"
              : "Listening…"
          : !voiceConfigured
            ? isZh
              ? "尚未配置语音模型"
              : "Voice model not configured"
            : isZh
              ? "点左侧声波开始对话"
              : "Tap orb to talk";

  return (
    <div
      data-testid="skydive-mini-pill"
      role="region"
      aria-label={isZh ? "Echo 悬浮语音球" : "Echo Mini Voice Pill"}
      style={dragStyle}
      className={cn(
        "flex flex-col gap-2 rounded-[28px] border border-border/55 bg-popover/95 px-3 py-2 text-popover-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_18px_48px_-14px_rgba(15,23,42,0.28)] backdrop-blur-xl dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_20px_52px_-12px_rgba(0,0,0,0.62)]",
        standalone
          ? "relative w-full max-w-[436px]"
          : "fixed bottom-6 left-1/2 z-[115] w-[min(92vw,420px)] -translate-x-1/2",
      )}
    >
      {activeRun ? (
        <div
          data-testid="skydive-mini-active-run"
          style={noDragStyle}
          className="flex items-center justify-between gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs"
        >
          <span className="min-w-0 truncate">
            <span className="font-medium text-amber-600 dark:text-amber-400">
              {isZh ? "正在操作电脑" : "Operating computer"}
            </span>
            <span className="mx-1.5 text-muted-foreground">·</span>
            <span>{activeRun.goal}</span>
          </span>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            data-testid="skydive-mini-stop-btn"
            disabled={stopping}
            className="h-6 shrink-0 gap-1 rounded-full px-2.5 text-micro"
            onClick={() => void handleStopRun()}
          >
            <OctagonXIcon className="size-3" />
            {isZh ? "停止" : "Stop"}
          </Button>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <Button
            type="button"
            size="sm"
            data-testid="skydive-mini-voice-btn"
            style={(() => {
              const lvl = Math.max(0, Math.min(1, realtime.audioLevel ?? 0));
              const haloStyle: CSSProperties | undefined = realtime.speaking
                ? {
                    boxShadow: `0 0 ${Math.round(10 + lvl * 18)}px ${Math.round(2 + lvl * 5)}px rgba(16, 185, 129, ${(0.22 + lvl * 0.28).toFixed(2)})`,
                  }
                : realtime.connected
                  ? {
                      boxShadow: `0 0 ${Math.round(8 + lvl * 16)}px ${Math.round(1 + lvl * 4)}px rgba(244, 63, 94, ${(0.14 + lvl * 0.24).toFixed(2)})`,
                    }
                  : undefined;
              if (!noDragStyle && !haloStyle) return undefined;
              return { ...noDragStyle, ...haloStyle };
            })()}
            onClick={handleVoiceClick}
            className={cn(
              "size-10 shrink-0 rounded-full p-0 transition-all active:scale-95",
              realtime.speaking
                ? "bg-emerald-600 text-white ring-4 ring-emerald-500/25 hover:bg-emerald-600/90"
                : realtime.connected
                  ? "bg-foreground text-background ring-4 ring-rose-500/20 hover:bg-foreground/90"
                  : "bg-foreground text-background hover:bg-foreground/90",
            )}
            aria-label={isZh ? "切换实时语音" : "Toggle live voice"}
          >
            {realtime.connecting ? (
              <Loader2Icon className="size-4 animate-spin" />
            ) : realtime.connected || realtime.speaking ? (
              <BreathingWaveform
                speaking={realtime.speaking}
                audioLevel={realtime.audioLevel}
              />
            ) : (
              <AudioLinesIcon className="size-4" aria-hidden="true" />
            )}
          </Button>

          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium text-foreground">
              {primaryLine}
            </p>
            <p className="truncate text-xs text-muted-foreground/80">
              {statusBadge}
              {isWatching ? (isZh ? " · 原生看屏中" : " · Watching screen") : ""}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5" style={noDragStyle}>
          {!voiceConfigured ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              data-testid="skydive-mini-setup-btn"
              className="mr-1 h-7 gap-1 rounded-full px-2.5 text-xs"
              onClick={() => emitOpenSettings("models")}
            >
              <Settings2Icon className="size-3.5" />
              {isZh ? "一键配置" : "Setup"}
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant={isWatching ? "secondary" : "ghost"}
            data-testid="skydive-mini-watch-btn"
            disabled={nativeStarting}
            className={cn(
              "size-7 rounded-full p-0",
              isWatching &&
                "bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300",
            )}
            onClick={() => void handleToggleWatch()}
            title={
              isWatching
                ? isZh
                  ? "停止看屏"
                  : "Stop watching"
                : isZh
                  ? "原生看屏（免弹窗）"
                  : "Watch screen"
            }
            aria-label={
              isWatching
                ? isZh
                  ? "停止看屏"
                  : "Stop watching"
                : isZh
                  ? "原生看屏（免弹窗）"
                  : "Watch screen"
            }
          >
            {nativeStarting ? (
              <Loader2Icon className="size-3.5 animate-spin" />
            ) : isWatching ? (
              <EyeOffIcon className="size-3.5" />
            ) : (
              <EyeIcon className="size-3.5" />
            )}
          </Button>
          {showClearMarks ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-testid="skydive-mini-clear-marks-btn"
              className="size-7 rounded-full p-0"
              onClick={() => void handleClearMarks()}
              title={isZh ? "清除屏幕标注" : "Clear screen marks"}
              aria-label={isZh ? "清除屏幕标注" : "Clear screen marks"}
            >
              <EraserIcon className="size-3.5" />
            </Button>
          ) : null}
          {!isInRealtimeWorkspace ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-testid="skydive-mini-expand-btn"
              className="size-7 rounded-full p-0"
              onClick={handleExpandWorkspace}
              title={isZh ? "展开完整工作台" : "Expand workspace"}
              aria-label={isZh ? "展开完整工作台" : "Expand workspace"}
            >
              <Maximize2Icon className="size-3.5" />
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="size-7 rounded-full p-0"
            aria-label="Close"
            onClick={closePill}
          >
            <XIcon className="size-3.5" />
          </Button>
        </div>
      </div>

      {whisper && !activeRun && !realtime.speaking ? (
        <div
          data-testid="skydive-mini-whisper"
          style={noDragStyle}
          className="flex items-center gap-1.5 rounded-full border border-border/70 bg-muted/60 py-1 pl-2.5 pr-1 text-xs text-foreground/90"
        >
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left hover:text-foreground"
            onClick={() => {
              const prompt = whisper.prompt;
              setWhisper(null);
              if (standalone) {
                void window.echo?.shell?.focusMainWindow?.({
                  route: "/workspace/realtime/new",
                });
              }
              handleUserTranscript(prompt);
            }}
          >
            <SparklesIcon className="size-3 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate">{whisper.title}</span>
          </button>
          <button
            type="button"
            aria-label={isZh ? "忽略建议" : "Dismiss suggestion"}
            className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-background/80 hover:text-foreground"
            onClick={() => setWhisper(null)}
          >
            <XIcon className="size-3" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
