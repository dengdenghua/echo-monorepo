import { useCallback, useEffect, useRef, useState } from "react";
import type { CinemaItem } from "@/core/tv/cinema";
import {
  formatTVActionLabel,
  parseTVVoiceCommand,
  speakTVFeedback,
  stripWakePhrase,
  transcribeTVVoiceAudio,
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

function canRecordAudio(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof MediaRecorder !== "undefined"
  );
}

export type TVVoiceMode = "idle" | "wake-standby" | "listening" | "awake" | "feedback";

export interface UseTVVoiceOptions {
  wakeEnabled: boolean;
  ttsEnabled: boolean;
  preferBackendTts?: boolean;
  backendAsrAvailable?: boolean;
  isPlaying: boolean;
  pausedByOverlay: boolean;
  catalogItems: CinemaItem[];
  onDuckAudio?: (ducked: boolean) => void;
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
  preferBackendTts = false,
  backendAsrAvailable = false,
  isPlaying,
  pausedByOverlay,
  catalogItems,
  onDuckAudio,
  onExecuteAction,
  onFallbackAgent,
}: UseTVVoiceOptions): TVVoiceAssistantState {
  const [speechSupported] = useState(() => getSpeechCtor() !== null);
  const supported = speechSupported || (backendAsrAvailable && canRecordAudio());
  const [mode, setMode] = useState<TVVoiceMode>("idle");
  const [transcript, setTranscript] = useState("");
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const recorderRef = useRef<{
    recorder: MediaRecorder;
    stream: MediaStream;
    stopTimer: number;
  } | null>(null);
  const modeRef = useRef<TVVoiceMode>("idle");
  const feedbackTimerRef = useRef(0);
  const awakeTimerRef = useRef(0);
  const restartTimerRef = useRef(0);
  const optsRef = useRef({
    ttsEnabled,
    preferBackendTts,
    isPlaying,
    catalogItems,
    onExecuteAction,
    onFallbackAgent,
    onDuckAudio,
  });
  optsRef.current = {
    ttsEnabled,
    preferBackendTts,
    isPlaying,
    catalogItems,
    onExecuteAction,
    onFallbackAgent,
    onDuckAudio,
  };

  const setSyncedMode = useCallback((next: TVVoiceMode) => {
    modeRef.current = next;
    setMode(next);
  }, []);

  useEffect(() => {
    const shouldDuck = mode === "listening" || mode === "awake";
    optsRef.current.onDuckAudio?.(shouldDuck);
  }, [mode]);

  useEffect(() => {
    return () => {
      optsRef.current.onDuckAudio?.(false);
    };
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
      const {
        onExecuteAction: exec,
        onFallbackAgent: fallback,
        isPlaying: playing,
        catalogItems: items,
        ttsEnabled: speak,
        preferBackendTts: backendTts,
      } = optsRef.current;
      const action = parseTVVoiceCommand(cleaned, {
        isPlaying: playing,
        catalogItems: items,
      });
      if (action) {
        const resultMsg = await exec(action);
        const label = resultMsg || `已执行：${formatTVActionLabel(action)}`;
        speakTVFeedback(label, speak, backendTts);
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
    const recState = recorderRef.current;
    recorderRef.current = null;
    if (recState) {
      window.clearTimeout(recState.stopTimer);
      try {
        if (recState.recorder.state !== "inactive") {
          recState.recorder.stop();
        }
      } catch {
        // Ignore stop errors.
      }
      for (const track of recState.stream.getTracks()) {
        track.stop();
      }
    }
  }, []);

  const stopVoice = useCallback(() => {
    teardownInstance();
    setTranscript("");
    setError("");
    setSyncedMode(wakeEnabled && !pausedByOverlay && speechSupported ? "wake-standby" : "idle");
  }, [teardownInstance, wakeEnabled, pausedByOverlay, speechSupported, setSyncedMode]);

  const startBackendRecording = useCallback(async () => {
    if (!canRecordAudio()) {
      setError("当前环境不支持麦克风录音，可使用手机遥控语音输入");
      flashFeedback("当前环境不支持麦克风语音识别");
      return;
    }
    teardownInstance();
    setError("");
    setTranscript("正在聆听，请说指令（再按结束）…");
    setSyncedMode("listening");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (evt) => {
        if (evt.data && evt.data.size > 0) chunks.push(evt.data);
      };
      const stopTimer = window.setTimeout(() => {
        try {
          if (recorder.state !== "inactive") recorder.stop();
        } catch {
          // Ignore timer stop error.
        }
      }, 6500);
      recorder.onstop = () => {
        window.clearTimeout(stopTimer);
        if (recorderRef.current?.recorder === recorder) {
          recorderRef.current = null;
        }
        for (const track of stream.getTracks()) track.stop();
        if (chunks.length === 0) {
          setSyncedMode("idle");
          return;
        }
        const audioBlob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        setTranscript("正在离线语音识别…");
        void transcribeTVVoiceAudio(audioBlob)
          .then((res) => {
            if (res.ok && res.text.trim()) {
              return handleFinalUtterance(res.text.trim(), "idle");
            }
            flashFeedback(res.error || "未能识别到清晰语音");
          })
          .catch(() => {
            flashFeedback("离线语音识别失败");
          });
      };
      recorderRef.current = { recorder, stream, stopTimer };
      recorder.start();
    } catch {
      setError("无法获取麦克风权限");
      setSyncedMode("idle");
    }
  }, [flashFeedback, handleFinalUtterance, setSyncedMode, teardownInstance]);

  const startSession = useCallback(
    (continuousWake: boolean) => {
      const Ctor = getSpeechCtor();
      if (!Ctor) {
        if (!continuousWake && backendAsrAvailable) {
          void startBackendRecording();
          return;
        }
        setError("当前浏览器不支持本地语音识别，可点「手机遥控」用手机麦或「问 Echo」输入");
        flashFeedback("当前环境不支持麦克风识别，推荐使用手机遥控语音");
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
          speakTVFeedback("我在", optsRef.current.ttsEnabled, optsRef.current.preferBackendTts);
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
    [
      backendAsrAvailable,
      flashFeedback,
      handleFinalUtterance,
      pausedByOverlay,
      setSyncedMode,
      startBackendRecording,
      teardownInstance,
      wakeEnabled,
    ],
  );

  useEffect(() => {
    if (!speechSupported || !wakeEnabled || pausedByOverlay) {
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
  }, [speechSupported, wakeEnabled, pausedByOverlay, startSession, teardownInstance, setSyncedMode]);

  useEffect(() => {
    return () => {
      window.clearTimeout(feedbackTimerRef.current);
      teardownInstance();
    };
  }, [teardownInstance]);

  const togglePushToTalk = useCallback(() => {
    if (recorderRef.current) {
      const rec = recorderRef.current.recorder;
      try {
        if (rec.state !== "inactive") rec.stop();
      } catch {
        stopVoice();
      }
      return;
    }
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
      setSyncedMode(wakeEnabled && !pausedByOverlay && speechSupported ? "wake-standby" : "idle");
    }
  }, [wakeEnabled, pausedByOverlay, speechSupported, setSyncedMode]);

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
