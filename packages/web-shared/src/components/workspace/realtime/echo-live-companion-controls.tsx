import { QueryClientContext } from "@tanstack/react-query";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";

import { useComposerChannel } from "@/components/workspace/chat-input-box/composer-channel";
import {
  useLiveScreenWatch,
  useScreenSnapshot,
} from "@/core/ambient/use-screen-snapshot";
import { useRealtimeVoiceWebRtc } from "@/core/ambient/use-realtime-voice-webrtc";
import { useVoiceDictation } from "@/core/ambient/use-voice-dictation";
import {
  REALTIME_COMPUTER_INSTRUCTIONS,
  REALTIME_COMPUTER_TOOLS,
  decideVoiceRoute,
  dispatchVoiceToCopilot,
  executeRealtimeComputerTool,
  isVoiceStopPhrase,
  shouldSpeculativelyPrewarm,
  speculativePrewarmSpeech,
} from "@/core/ambient/voice-computer-bridge";
import type { ComputerCopilotActiveRun, ComputerRoutePreviewResponse } from "@/core/computer/api";
import { watchCopilotRun } from "@/core/computer/copilot-target";
import {
  requestNeuralSpeechAudio,
  requestNeuralTranscription,
  useAssistantVoiceStatus,
} from "@/core/assistant/control";
import { useI18n } from "@/core/i18n/hooks";
import { liveCompanionCopy } from "@/core/i18n/locales/live-companion";

export {
  EchoLiveCompanionPills,
  EchoLiveCompanionStatusStrip,
} from "./echo-live-companion-ui";

export const ASSISTANT_TOGGLE_VOICE_EVENT = "echo:assistant-toggle-voice";
export const ASSISTANT_CAPTURE_SCREEN_EVENT = "echo:assistant-capture-screen";
export const ASSISTANT_TOGGLE_WATCH_EVENT = "echo:assistant-toggle-watch";
export const PENDING_AUTO_VOICE_KEY = "echo:pending-auto-voice:v1";

const NEURAL_VOICE_STORAGE_KEY = "echo:assistant-neural-voice:v1";
const COPILOT_STATUS_POLL_MS = 1500;
const SPECULATIVE_PREWARM_DEBOUNCE_MS = 350;

function runRealtimeComputerTool(name: string, rawArguments: string) {
  return executeRealtimeComputerTool(name, rawArguments);
}

function readSavedNeuralVoice(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(NEURAL_VOICE_STORAGE_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

function writeSavedNeuralVoice(voiceId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(NEURAL_VOICE_STORAGE_KEY, voiceId);
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

export function supportsMediaRecorderCapture(): boolean {
  return (
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== "undefined"
  );
}

export interface UseEchoLiveCompanionOptions {
  isLoading: boolean;
  latestAssistantText?: string;
  onVoiceTranscript: (text: string) => void;
  onVoiceAutoSend?: (message: { text: string; images?: File[] }) => void | boolean;
}

export function stripMarkdownForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~>#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function useOptionalVoiceStatus() {
  const qc = useContext(QueryClientContext);
  const query = useAssistantVoiceStatus(Boolean(qc));
  return qc ? query.data : undefined;
}

export function useEchoLiveCompanion({
  isLoading,
  latestAssistantText = "",
  onVoiceTranscript,
  onVoiceAutoSend,
}: UseEchoLiveCompanionOptions) {
  const { locale } = useI18n();
  const copy = liveCompanionCopy(locale);

  const [autoSpeak, setAutoSpeak] = useState(true);
  const [voiceModeEngaged, setVoiceModeEngaged] = useState(false);
  const [neuralSpeaking, setNeuralSpeaking] = useState(false);
  const [neuralRecording, setNeuralRecording] = useState(false);
  const [neuralTranscribing, setNeuralTranscribing] = useState(false);
  const [neuralSttError, setNeuralSttError] = useState<string | null>(null);
  const [preferredVoice, setPreferredVoice] = useState<string | null>(readSavedNeuralVoice);
  const [speculativeRoute, setSpeculativeRoute] =
    useState<ComputerRoutePreviewResponse | null>(null);
  const lastSpeculativeTextRef = useRef("");

  useEffect(() => {
    const syncVoice = () => setPreferredVoice(readSavedNeuralVoice());
    window.addEventListener("echo:assistant-neural-voice-change", syncVoice);
    window.addEventListener("storage", syncVoice);
    return () => {
      window.removeEventListener("echo:assistant-neural-voice-change", syncVoice);
      window.removeEventListener("storage", syncVoice);
    };
  }, []);

  const duplexEnabledRef = useRef(false);
  const wasLoadingRef = useRef(isLoading);
  const lastSpokenTextRef = useRef(latestAssistantText.trim());
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const sttAbortRef = useRef<AbortController | null>(null);
  const cancelNextTranscriptionRef = useRef(false);
  const autoFallbackHandledRef = useRef(false);

  const voiceStatus = useOptionalVoiceStatus();
  const neuralAvailable = Boolean(voiceStatus?.neural_tts_available);
  const neuralSttAvailable = Boolean(voiceStatus?.neural_stt_available);
  const realtimeVoiceAvailable = Boolean(
    voiceStatus?.realtime_webrtc_available || voiceStatus?.realtime_live_available,
  );
  const availableVoices = voiceStatus?.voices ?? [];
  const selectedVoice =
    preferredVoice && availableVoices.some((v) => v.id === preferredVoice)
      ? preferredVoice
      : (voiceStatus?.default_voice ?? "nova");
  const selectNeuralVoice = useCallback((voiceId: string) => {
    setPreferredVoice(voiceId);
    writeSavedNeuralVoice(voiceId);
  }, []);
  const channel = useComposerChannel();
  const activeChannel = useRef(channel);
  useLayoutEffect(() => {
    activeChannel.current = channel;
    return () => {
      activeChannel.current = null;
    };
  }, [channel]);
  const screen = useScreenSnapshot({ locale, inject: channel?.inject });
  const liveWatch = useLiveScreenWatch({ locale, inject: channel?.inject });
  const liveWatchingRef = useRef(false);
  liveWatchingRef.current = liveWatch.watching;

  const stopNeuralAudio = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.src = "";
      } catch {
        // Ignore audio cleanup errors.
      }
      audioRef.current = null;
    }
    if (objectUrlRef.current && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setNeuralSpeaking(false);
  }, []);

  useEffect(() => stopNeuralAudio, [stopNeuralAudio]);

  const releaseRecorderStream = useCallback(() => {
    const stream = mediaStreamRef.current;
    mediaStreamRef.current = null;
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors.
        }
      }
    }
  }, []);

  const stopNeuralRecording = useCallback(
    (opts: { cancel?: boolean } = {}) => {
      if (opts.cancel) {
        cancelNextTranscriptionRef.current = true;
        sttAbortRef.current?.abort();
        sttAbortRef.current = null;
        setNeuralTranscribing(false);
      }
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          releaseRecorderStream();
          setNeuralRecording(false);
        }
      } else {
        releaseRecorderStream();
        setNeuralRecording(false);
      }
    },
    [releaseRecorderStream],
  );

  useEffect(() => {
    return () => {
      cancelNextTranscriptionRef.current = true;
      sttAbortRef.current?.abort();
      const recorder = mediaRecorderRef.current;
      mediaRecorderRef.current = null;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Ignore teardown errors.
        }
      }
      releaseRecorderStream();
    };
  }, [releaseRecorderStream]);

  const attachLiveFrameIfWatching = useCallback(async () => {
    if (!liveWatchingRef.current) return;
    await liveWatch.askWithCurrentFrame("");
  }, [liveWatch]);

  // Capture speech before transcription or the duplex silence timer can be
  // overtaken by a status change. A rejected correction remains a draft.
  type Run = Pick<ComputerCopilotActiveRun, "run_id" | "takeover_requested"> | null;
  const copilotRunRef = useRef<Run>(null);
  const speech = useRef<{ run: Run; stop?: Promise<boolean> } | null>(null);
  const beginSpeech = useCallback(() => {
    speech.current ??= { run: copilotRunRef.current };
    return speech.current;
  }, []);
  const routeToCopilot = useCallback((text: string, keepDraft: () => void): boolean => {
    const target = beginSpeech();
    speech.current = null;
    const run = target.run;
    if (target.stop) {
      // The interim and final transcripts belong to the same utterance.
      void target.stop.then((ok) => {
        if (!ok || !isVoiceStopPhrase(text)) keepDraft();
      });
      return true;
    }
    if (run?.run_id !== copilotRunRef.current?.run_id || copilotRunRef.current?.takeover_requested) {
      keepDraft();
      return true;
    }
    const decision = decideVoiceRoute(text, run);
    if (decision === "chat" || !run) return false;
    void dispatchVoiceToCopilot(text, decision, run.run_id).then((accepted) => {
      if (!accepted) keepDraft();
    });
    return true;
  }, [beginSpeech]);

  const handleTranscript = useCallback(
    (finalText: string) => {
      if (!channel || activeChannel.current !== channel) return;
      if (duplexEnabledRef.current && onVoiceAutoSend) {
        beginSpeech();
        return;
      }
      if (
        routeToCopilot(finalText, () => {
          if (activeChannel.current === channel) onVoiceTranscript(finalText);
        })
      ) {
        return;
      }
      void attachLiveFrameIfWatching();
      onVoiceTranscript(finalText);
    },
    [attachLiveFrameIfWatching, beginSpeech, channel, onVoiceAutoSend, onVoiceTranscript, routeToCopilot],
  );

  const handleUtteranceComplete = useCallback(
    async (readyText: string) => {
      const clean = readyText.trim();
      if (!clean || !channel || activeChannel.current !== channel) return;
      if (
        routeToCopilot(clean, () => {
          if (activeChannel.current === channel) onVoiceTranscript(clean);
        })
      ) {
        return;
      }
      if (onVoiceAutoSend) {
        // Hands-free sends bypass the composer, so the live frame must travel
        // with the message itself. Injecting it into the composer instead would
        // leave a stale screenshot attached to the user's next manual message.
        const frame = liveWatchingRef.current
          ? await liveWatch.grabCurrentFrameFile("voice-live-screen")
          : null;
        if (activeChannel.current !== channel) return;
        onVoiceAutoSend(frame ? { text: clean, images: [frame] } : { text: clean });
        return;
      }
      await attachLiveFrameIfWatching();
      if (activeChannel.current !== channel) return;
      onVoiceTranscript(clean);
    },
    [attachLiveFrameIfWatching, channel, liveWatch, onVoiceAutoSend, onVoiceTranscript, routeToCopilot],
  );

  const voice = useVoiceDictation({
    lang: locale,
    onTranscript: handleTranscript,
    onUtteranceComplete: handleUtteranceComplete,
    onVoiceCommand: (cmd) => {
      if (cmd === "region_capture" && channel && activeChannel.current === channel) {
        void screen.captureScreen();
        return true;
      }
      return false;
    },
  });

  duplexEnabledRef.current = voice.duplex;

  // Interrupt neural playback immediately when browser microphone enters listening state.
  useEffect(() => {
    if (voice.listening || neuralRecording) {
      stopNeuralAudio();
    }
  }, [neuralRecording, stopNeuralAudio, voice.listening]);

  const startNeuralRecording = useCallback(async () => {
    if (!neuralSttAvailable || !supportsMediaRecorderCapture()) {
      setNeuralSttError(copy.dictationUnavailable);
      return false;
    }
    setNeuralSttError(null);
    stopNeuralAudio();
    voice.interrupt();
    cancelNextTranscriptionRef.current = false;

    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const preferredMime =
        typeof MediaRecorder.isTypeSupported === "function"
          ? (["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((mime) =>
              MediaRecorder.isTypeSupported(mime),
            ) ?? "")
          : "";
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
        }
      };
      recorder.onerror = () => {
        mediaRecorderRef.current = null;
        releaseRecorderStream();
        setNeuralRecording(false);
        setNeuralSttError(copy.dictationFailed);
      };
      recorder.onstop = () => {
        mediaRecorderRef.current = null;
        releaseRecorderStream();
        setNeuralRecording(false);
        if (cancelNextTranscriptionRef.current) {
          cancelNextTranscriptionRef.current = false;
          return;
        }
        const mimeType = recorder.mimeType || preferredMime || "audio/webm";
        const blob = new Blob(chunks, { type: mimeType });
        if (blob.size === 0) {
          setNeuralSttError(copy.neuralEmptyAudio);
          return;
        }
        const controller = new AbortController();
        sttAbortRef.current = controller;
        setNeuralTranscribing(true);
        const ext = mimeType.includes("mp4") ? "m4a" : "webm";
        void requestNeuralTranscription(blob, {
          language: locale,
          filename: `speech.${ext}`,
          signal: controller.signal,
        })
          .then(async (transcript) => {
            if (controller.signal.aborted) return;
            if (!transcript) {
              setNeuralSttError(copy.neuralTranscribeFailed);
              return;
            }
            if (duplexEnabledRef.current && onVoiceAutoSend) {
              await handleUtteranceComplete(transcript);
            } else {
              handleTranscript(transcript);
            }
          })
          .finally(() => {
            if (sttAbortRef.current === controller) {
              sttAbortRef.current = null;
            }
            setNeuralTranscribing(false);
          });
      };
      recorder.start();
      setNeuralRecording(true);
      setVoiceModeEngaged(true);
      lastSpokenTextRef.current = latestAssistantText.trim();
      return true;
    } catch (err) {
      if (stream) {
        for (const track of stream.getTracks()) {
          try {
            track.stop();
          } catch {
            // Ignore cleanup errors.
          }
        }
      }
      mediaStreamRef.current = null;
      mediaRecorderRef.current = null;
      setNeuralRecording(false);
      const name =
        typeof err === "object" && err !== null && "name" in err
          ? String(err.name)
          : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setNeuralSttError(copy.micPermission);
      } else if (name === "NotFoundError") {
        setNeuralSttError(copy.noMic);
      } else {
        setNeuralSttError(copy.dictationFailed);
      }
      return false;
    }
  }, [
    copy.dictationFailed,
    copy.dictationUnavailable,
    copy.micPermission,
    copy.neuralEmptyAudio,
    copy.neuralTranscribeFailed,
    copy.noMic,
    handleTranscript,
    handleUtteranceComplete,
    latestAssistantText,
    locale,
    neuralSttAvailable,
    onVoiceAutoSend,
    releaseRecorderStream,
    stopNeuralAudio,
    voice,
  ]);

  const realtimeBargeInRef = useRef<() => void>(() => {});
  const toggleBestVoiceRef = useRef<() => void>(() => {});

  const interruptAll = useCallback(() => {
    realtimeBargeInRef.current();
    stopNeuralAudio();
    stopNeuralRecording({ cancel: true });
    voice.interrupt();
  }, [stopNeuralAudio, stopNeuralRecording, voice]);

  const toggleVoice = useCallback(() => {
    screen.clearError();
    liveWatch.clearError();
    setNeuralSttError(null);
    autoFallbackHandledRef.current = false;
    if (neuralRecording) {
      stopNeuralRecording({ cancel: false });
      return;
    }
    if (neuralTranscribing) {
      stopNeuralRecording({ cancel: true });
      return;
    }
    if (voice.speaking || neuralSpeaking) {
      interruptAll();
      return;
    }
    if (
      neuralSttAvailable &&
      supportsMediaRecorderCapture() &&
      (!voice.supported || voice.error === copy.network)
    ) {
      void startNeuralRecording();
      return;
    }
    const ok = voice.toggle();
    if (ok && !voice.listening) {
      setVoiceModeEngaged(true);
      lastSpokenTextRef.current = latestAssistantText.trim();
    }
  }, [
    copy.network,
    interruptAll,
    latestAssistantText,
    liveWatch,
    neuralRecording,
    neuralSpeaking,
    neuralSttAvailable,
    neuralTranscribing,
    screen,
    startNeuralRecording,
    stopNeuralRecording,
    voice,
  ]);

  // Automatically hand off from browser Web Speech network failures into
  // Neural STT recording when a neural STT provider is configured.
  useEffect(() => {
    if (voice.error !== copy.network) {
      autoFallbackHandledRef.current = false;
      return;
    }
    if (
      voiceModeEngaged &&
      neuralSttAvailable &&
      supportsMediaRecorderCapture() &&
      !neuralRecording &&
      !neuralTranscribing &&
      !autoFallbackHandledRef.current
    ) {
      autoFallbackHandledRef.current = true;
      void startNeuralRecording();
    }
  }, [
    copy.network,
    neuralRecording,
    neuralSttAvailable,
    neuralTranscribing,
    startNeuralRecording,
    voice.error,
    voiceModeEngaged,
  ]);

  useLayoutEffect(() => {
    const commands = channel?.commands;
    const onToggleVoiceEvent = () => {
      toggleBestVoiceRef.current();
    };
    const onCaptureScreenEvent = () => {
      void screen.captureScreen();
    };
    const onToggleWatchEvent = () => {
      if (liveWatch.watching) {
        liveWatch.stopWatching();
      } else {
        void liveWatch.startWatching();
      }
    };
    commands?.addEventListener(ASSISTANT_TOGGLE_VOICE_EVENT, onToggleVoiceEvent);
    commands?.addEventListener(ASSISTANT_CAPTURE_SCREEN_EVENT, onCaptureScreenEvent);
    commands?.addEventListener(ASSISTANT_TOGGLE_WATCH_EVENT, onToggleWatchEvent);
    window.addEventListener(ASSISTANT_TOGGLE_VOICE_EVENT, onToggleVoiceEvent);
    return () => {
      commands?.removeEventListener(ASSISTANT_TOGGLE_VOICE_EVENT, onToggleVoiceEvent);
      commands?.removeEventListener(
        ASSISTANT_CAPTURE_SCREEN_EVENT,
        onCaptureScreenEvent,
      );
      commands?.removeEventListener(ASSISTANT_TOGGLE_WATCH_EVENT, onToggleWatchEvent);
      window.removeEventListener(ASSISTANT_TOGGLE_VOICE_EVENT, onToggleVoiceEvent);
    };
  }, [channel, liveWatch, screen]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      if (window.sessionStorage.getItem(PENDING_AUTO_VOICE_KEY) === "1") {
        window.sessionStorage.removeItem(PENDING_AUTO_VOICE_KEY);
        toggleBestVoiceRef.current();
      }
    } catch {
      // Ignore storage errors in restricted environments.
    }
  }, []);

  const speakReply = useCallback(
    async (clean: string) => {
      if (!neuralAvailable) {
        voice.speak(clean);
        return;
      }
      stopNeuralAudio();
      const controller = new AbortController();
      abortRef.current = controller;
      setNeuralSpeaking(true);

      const blob = await requestNeuralSpeechAudio(clean, {
        voice: selectedVoice,
        signal: controller.signal,
      });
      if (controller.signal.aborted) {
        return;
      }
      if (!blob || typeof Audio === "undefined" || typeof URL.createObjectURL !== "function") {
        setNeuralSpeaking(false);
        voice.speak(clean);
        return;
      }

      const url = URL.createObjectURL(blob);
      objectUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => stopNeuralAudio();
      audio.onerror = () => {
        stopNeuralAudio();
        voice.speak(clean);
      };
      try {
        await audio.play();
      } catch {
        stopNeuralAudio();
        voice.speak(clean);
      }
    },
    [neuralAvailable, selectedVoice, stopNeuralAudio, voice],
  );

  useEffect(() => {
    const prevLoading = wasLoadingRef.current;
    wasLoadingRef.current = isLoading;
    if (!prevLoading || isLoading) return;
    if (!autoSpeak || (!voiceModeEngaged && !voice.listening && !voice.duplex)) {
      return;
    }
    const clean = stripMarkdownForSpeech(latestAssistantText);
    if (!clean || clean === lastSpokenTextRef.current) return;
    lastSpokenTextRef.current = clean;
    void speakReply(clean);
  }, [autoSpeak, isLoading, latestAssistantText, speakReply, voice.duplex, voice.listening, voiceModeEngaged]);

  const sendScreenFrameRef = useRef<
    (
      imageUrl: string,
      options?: { signature?: string | null; minIntervalMs?: number; force?: boolean },
    ) => boolean
  >(() => false);

  const pushLiveScreenKeyframe = useCallback(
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

  const realtimeWebRtc = useRealtimeVoiceWebRtc({
    voice: selectedVoice,
    instructions: REALTIME_COMPUTER_INSTRUCTIONS,
    tools: REALTIME_COMPUTER_TOOLS,
    onToolCall: runRealtimeComputerTool,
    onSpeechStarted: () => {
      beginSpeech();
      pushLiveScreenKeyframe(1000);
    },
    maxRetainedImages: 1,
    onUserTranscript: (text) => {
      if (!text.trim()) return;
      if (routeToCopilot(text, () => onVoiceTranscript(text))) return;
      onVoiceTranscript(text);
    },
  });
  sendScreenFrameRef.current = realtimeWebRtc.sendScreenFrame;
  realtimeBargeInRef.current = realtimeWebRtc.bargeIn;

  // Push an initial keyframe when both Realtime voice and screen watch are
  // active, and refresh only when the local change detector sees a new frame.
  useEffect(() => {
    if (!realtimeWebRtc.connected || !liveWatch.watching) return;
    pushLiveScreenKeyframe(3000);
  }, [
    liveWatch.changeCount,
    liveWatch.watching,
    pushLiveScreenKeyframe,
    realtimeWebRtc.connected,
  ]);

  const toggleRealtimeWebRtc = useCallback(() => {
    if (realtimeWebRtc.connected || realtimeWebRtc.connecting) {
      realtimeWebRtc.disconnect();
      return;
    }
    void realtimeWebRtc.connect().then((ok) => {
      if (!ok) {
        // Automatic seamless fallback to Whisper STT / Browser Speech
        toggleVoice();
      }
    });
  }, [realtimeWebRtc, toggleVoice]);

  const toggleBestVoice = useCallback(() => {
    if (realtimeWebRtc.connected || realtimeWebRtc.connecting) {
      realtimeWebRtc.disconnect();
      return;
    }
    if (
      realtimeVoiceAvailable &&
      !voice.listening &&
      !neuralRecording &&
      !neuralTranscribing
    ) {
      toggleRealtimeWebRtc();
      return;
    }
    toggleVoice();
  }, [
    neuralRecording,
    neuralTranscribing,
    realtimeVoiceAvailable,
    realtimeWebRtc,
    toggleRealtimeWebRtc,
    toggleVoice,
    voice.listening,
  ]);
  toggleBestVoiceRef.current = toggleBestVoice;

  const isListening =
    voice.listening || neuralRecording || realtimeWebRtc.connected;
  const isSpeaking =
    voice.speaking || neuralSpeaking || realtimeWebRtc.speaking;

  const trackVoiceTarget = isListening || neuralTranscribing;
  useEffect(() => {
    if (!trackVoiceTarget || typeof window === "undefined") {
      copilotRunRef.current = null;
      speech.current = null;
      return;
    }
    return watchCopilotRun((run) => {
      copilotRunRef.current = run;
      if (mediaRecorderRef.current) beginSpeech();
    }, COPILOT_STATUS_POLL_MS);
  }, [beginSpeech, trackVoiceTarget]);

  // Mid-speech responsiveness ("act as you speak"):
  // 1. If a Computer Co-Pilot run is active and interim speech already matches
  //    a stop phrase, trigger takeover immediately without waiting for silence.
  // 2. Otherwise, speculatively pre-route & warm UIA in read-only mode once
  //    the interim utterance is substantive, trimming first-action latency.
  useEffect(() => {
    const interim = voice.interimTranscript.trim();
    if (!interim) {
      lastSpeculativeTextRef.current = "";
      setSpeculativeRoute(null);
      return;
    }

    const target = beginSpeech();
    const activeRun = target.run;
    if (activeRun && !activeRun.takeover_requested && isVoiceStopPhrase(interim)) {
      target.stop ??= dispatchVoiceToCopilot(interim, "stop", activeRun.run_id);
      return;
    }

    if (
      activeRun ||
      !shouldSpeculativelyPrewarm(interim) ||
      interim === lastSpeculativeTextRef.current ||
      typeof window === "undefined"
    ) {
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      lastSpeculativeTextRef.current = interim;
      void speculativePrewarmSpeech(interim).then((route) => {
        if (!cancelled && route) setSpeculativeRoute(route);
      });
    }, SPECULATIVE_PREWARM_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [beginSpeech, voice.interimTranscript]);
  const showLiveStrip =
    isListening ||
    neuralTranscribing ||
    isSpeaking ||
    liveWatch.watching ||
    realtimeWebRtc.connecting ||
    Boolean(voice.interimTranscript) ||
    Boolean(realtimeWebRtc.liveTranscript) ||
    Boolean(voice.error) ||
    Boolean(neuralSttError) ||
    Boolean(screen.error) ||
    Boolean(liveWatch.error);

  return {
    copy,
    voice,
    screen,
    liveWatch,
    neuralAvailable,
    neuralSttAvailable,
    realtimeVoiceAvailable,
    realtimeWebRtc,
    toggleRealtimeWebRtc,
    availableVoices,
    selectedVoice,
    selectNeuralVoice,
    neuralRecording,
    neuralTranscribing,
    neuralSttError,
    clearNeuralSttError: () => setNeuralSttError(null),
    startNeuralRecording,
    stopNeuralRecording,
    isListening,
    isSpeaking,
    autoSpeak,
    setAutoSpeak,
    toggleVoice,
    interruptAll,
    showLiveStrip,
    speculativeRoute,
  };
}

export type EchoLiveCompanionState = ReturnType<typeof useEchoLiveCompanion>;
