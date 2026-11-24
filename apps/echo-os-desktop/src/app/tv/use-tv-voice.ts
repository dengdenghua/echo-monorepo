import { useCallback, useEffect, useRef, useState } from "react";
import type { CinemaItem } from "@/core/tv/cinema";
import {
  formatTVActionLabel,
  parseTVVoiceCommand,
  speakTVFeedback,
  stripWakePhrase,
  type TVAction,
} from "@/core/tv/tv-os";

interface SpeechRecognitionAltLike {
  transcript: string;
}

interface SpeechRecognitionResLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAltLike | undefined;
}

interface SpeechRecognitionEvtLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResLike | undefined;
  };
}

interface SpeechRecognitionErrEvtLike {
  error?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: SpeechRecognitionErrEvtLike) => void) | null;
  onresult: ((event: SpeechRecognitionEvtLike) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechCtor = new () => SpeechRecognitionLike;

function getSpeechCtor(): SpeechCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export type TVVoiceMode = "idle" | "wake-standby" | "listening" | "awake" | "feedback";

export interface UseTVVoiceOptions {
  wakeEnabled: boolean;
  ttsEnabled: boolean;
  isPlaying: boolean;
  pausedByOverlay: boolean;
  catalogItems: CinemaItem[];
  onExecuteAction: (action: TVAction) => Promise<string | null>;
  onFallbackAgent: (utterance: string) => void;
}

export interface TVVoiceAssistantState {
  supported: boolean;
  mode: TVVoiceMode;
  transcript: string;
  feedback: string;
  error: string;
  togglePushToTalk: () => void;
  stopVoice: () => void;
  clearFeedback: () => void;
}

export function useTVVoiceAssistant({
  wakeEnabled,
  ttsEnabled,
  isPlaying,
  pausedByOverlay,
  catalogItems,
  onExecuteAction,
  onFallbackAgent,
}: UseTVVoiceOptions): TVVoiceAssistantState {
  const [supported] = useState(() => getSpeechCtor() !== null);
  const [mode, setMode] = useState<TVVoiceMode>("idle");
  const [transcript, setTranscript] = useState("");
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const modeRef = useRef<TVVoiceMode>("idle");
  const feedbackTimerRef = useRef(0);
  const awakeTimerRef = useRef(0);
  const restartTimerRef = useRef(0);
  const optsRef = useRef({
    ttsEnabled,
    isPlaying,
    catalogItems,
    onExecuteAction,
    onFallbackAgent,
  });
  optsRef.current = {
    ttsEnabled,
    isPlaying,
    catalogItems,
    onExecuteAction,
    onFallbackAgent,
  };

  const setSyncedMode = useCallback((next: TVVoiceMode) => {
    modeRef.current = next;
    setMode(next);
  }, []);

  const flashFeedback = useCallback(
    (message: string, nextAfter: TVVoiceMode = "idle") => {
      window.clearTimeout(feedbackTimerRef.current);
      setFeedback(message);
      setSyncedMode("feedback");
      feedbackTimerRef.current = window.setTimeout(() => {
        setFeedback("");
        setTranscript("");
        setSyncedMode(nextAfter);
      }, 2800);
    },
    [setSyncedMode],
  );

  const handleFinalUtterance = useCallback(
    async (raw: string, afterMode: TVVoiceMode) => {
      const cleaned = raw.trim();
      if (!cleaned) return;
      const { onExecuteAction: exec, onFallbackAgent: fallback, isPlaying: playing, catalogItems: items, ttsEnabled: speak } =
        optsRef.current;
      const action = parseTVVoiceCommand(cleaned, {
        isPlaying: playing,
        catalogItems: items,
      });
      if (action) {
        const resultMsg = await exec(action);
        const label = resultMsg || `已执行：${formatTVActionLabel(action)}`;
        speakTVFeedback(label, speak);
        flashFeedback(label, afterMode);
      } else {
        setTranscript("");
        setSyncedMode(afterMode);
        fallback(cleaned);
      }
    },
    [flashFeedback, setSyncedMode],
  );

  const teardownInstance = useCallback(() => {
    window.clearTimeout(awakeTimerRef.current);
    window.clearTimeout(restartTimerRef.current);
    const active = recognitionRef.current;
    recognitionRef.current = null;
    if (active) {
      active.onstart = null;
      active.onresult = null;
      active.onerror = null;
      active.onend = null;
      try {
        active.abort();
      } catch {
        // Ignore cleanup errors.
      }
    }
  }, []);

  const stopVoice = useCallback(() => {
    teardownInstance();
    setTranscript("");
    setError("");
    setSyncedMode(wakeEnabled && !pausedByOverlay && supported ? "wake-standby" : "idle");
  }, [teardownInstance, wakeEnabled, pausedByOverlay, supported, setSyncedMode]);

  const startSession = useCallback(
    (continuousWake: boolean) => {
      const Ctor = getSpeechCtor();
      if (!Ctor) {
        setError("当前浏览器不支持本地语音识别，可使用「问 Echo」输入文字指令");
        flashFeedback("当前环境不支持麦克风语音识别");
        return;
      }
      teardownInstance();
      setError("");
      setTranscript("");
      const instance = new Ctor();
      instance.lang = "zh-CN";
      instance.continuous = continuousWake;
      instance.interimResults = true;

      instance.onstart = () => {
        setSyncedMode(continuousWake ? "wake-standby" : "listening");
      };
      instance.onresult = (event) => {
        let finalText = "";
        let interimText = "";
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const res = event.results[i];
          const chunk = res?.[0]?.transcript ?? "";
          if (!chunk) continue;
          if (res?.isFinal) finalText += chunk;
          else interimText += chunk;
        }
        const combined = (finalText || interimText).trim();
        if (!combined) return;

        if (!continuousWake) {
          setTranscript(combined);
          if (finalText.trim()) {
            try {
              instance.stop();
            } catch {
              // ignore
            }
            void handleFinalUtterance(finalText.trim(), wakeEnabled ? "wake-standby" : "idle");
          }
          return;
        }

        // Continuous wake-word state machine
        const currentMode = modeRef.current;
        if (currentMode === "awake") {
          setTranscript(combined);
          if (finalText.trim()) {
            window.clearTimeout(awakeTimerRef.current);
            void handleFinalUtterance(finalText.trim(), "wake-standby");
          }
          return;
        }

        const wakeCheck = stripWakePhrase(combined);
        if (!wakeCheck.woke) return;
        if (wakeCheck.remainder && finalText.trim()) {
          window.clearTimeout(awakeTimerRef.current);
          void handleFinalUtterance(wakeCheck.remainder, "wake-standby");
        } else {
          setSyncedMode("awake");
          setTranscript(wakeCheck.remainder || "我在听，请说指令…");
          speakTVFeedback("我在", optsRef.current.ttsEnabled);
          window.clearTimeout(awakeTimerRef.current);
          awakeTimerRef.current = window.setTimeout(() => {
            if (modeRef.current === "awake") {
              setTranscript("");
              setSyncedMode("wake-standby");
            }
          }, 6000);
        }
      };
      instance.onerror = (event) => {
        const code = event.error || "";
        if (code === "aborted" || code === "no-speech") {
          return;
        }
        if (code === "not-allowed" || code === "service-not-allowed") {
          setError("麦克风权限未开启");
          teardownInstance();
          setSyncedMode("idle");
        } else {
          setError("语音识别暂不可用");
        }
      };
      instance.onend = () => {
        recognitionRef.current = null;
        if (continuousWake && wakeEnabled && !pausedByOverlay) {
          window.clearTimeout(restartTimerRef.current);
          restartTimerRef.current = window.setTimeout(() => {
            startSession(true);
          }, 400);
        } else if (modeRef.current === "listening" || modeRef.current === "awake") {
          setSyncedMode("idle");
        }
      };

      recognitionRef.current = instance;
      try {
        instance.start();
      } catch {
        recognitionRef.current = null;
        setSyncedMode("idle");
      }
    },
    [flashFeedback, handleFinalUtterance, pausedByOverlay, setSyncedMode, teardownInstance, wakeEnabled],
  );

  useEffect(() => {
    if (!supported || !wakeEnabled || pausedByOverlay) {
      if (modeRef.current === "wake-standby" || modeRef.current === "awake") {
        teardownInstance();
        setSyncedMode("idle");
      }
      return;
    }
    if (!recognitionRef.current) {
      startSession(true);
    }
    return () => {
      teardownInstance();
    };
  }, [supported, wakeEnabled, pausedByOverlay, startSession, teardownInstance, setSyncedMode]);

  useEffect(() => {
    return () => {
      window.clearTimeout(feedbackTimerRef.current);
      teardownInstance();
    };
  }, [teardownInstance]);

  const togglePushToTalk = useCallback(() => {
    if (modeRef.current === "listening" || modeRef.current === "awake") {
      stopVoice();
      return;
    }
    startSession(false);
  }, [startSession, stopVoice]);

  const clearFeedback = useCallback(() => {
    window.clearTimeout(feedbackTimerRef.current);
    setFeedback("");
    setError("");
    if (modeRef.current === "feedback") {
      setSyncedMode(wakeEnabled && !pausedByOverlay && supported ? "wake-standby" : "idle");
    }
  }, [wakeEnabled, pausedByOverlay, supported, setSyncedMode]);

  return {
    supported,
    mode,
    transcript,
    feedback,
    error,
    togglePushToTalk,
    stopVoice,
    clearFeedback,
  };
}
