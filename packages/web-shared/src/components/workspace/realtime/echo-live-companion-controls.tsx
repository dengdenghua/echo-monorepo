import { QueryClientContext } from "@tanstack/react-query";
import {
  CameraIcon,
  EyeIcon,
  Loader2Icon,
  MicIcon,
  MonitorUpIcon,
  RadioIcon,
  SquareIcon,
  Volume2Icon,
  VolumeXIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";

import { useComposerChannel } from "@/components/workspace/chat-input-box/composer-channel";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  useLiveScreenWatch,
  useScreenSnapshot,
} from "@/core/ambient/use-screen-snapshot";
import { useRealtimeVoiceWebRtc } from "@/core/ambient/use-realtime-voice-webrtc";
import { useVoiceDictation } from "@/core/ambient/use-voice-dictation";
import {
  requestNeuralSpeechAudio,
  requestNeuralTranscription,
  useAssistantVoiceStatus,
} from "@/core/assistant/control";
import { useI18n } from "@/core/i18n/hooks";
import { liveCompanionCopy } from "@/core/i18n/locales/live-companion";
import { cn } from "@/lib/utils";

export const ASSISTANT_TOGGLE_VOICE_EVENT = "echo:assistant-toggle-voice";
export const ASSISTANT_CAPTURE_SCREEN_EVENT = "echo:assistant-capture-screen";
export const ASSISTANT_TOGGLE_WATCH_EVENT = "echo:assistant-toggle-watch";

const NEURAL_VOICE_STORAGE_KEY = "echo:assistant-neural-voice:v1";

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

function supportsMediaRecorderCapture(): boolean {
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

  const voiceStatus = useOptionalVoiceStatus();
  const neuralAvailable = Boolean(voiceStatus?.neural_tts_available);
  const neuralSttAvailable = Boolean(voiceStatus?.neural_stt_available);
  const realtimeVoiceAvailable = Boolean(
    (voiceStatus as { realtime_webrtc_available?: boolean } | undefined)
      ?.realtime_webrtc_available ?? neuralAvailable,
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

  const handleTranscript = useCallback(
    (finalText: string) => {
      if (!channel || activeChannel.current !== channel) return;
      if (duplexEnabledRef.current && onVoiceAutoSend) {
        return;
      }
      void attachLiveFrameIfWatching();
      onVoiceTranscript(finalText);
    },
    [attachLiveFrameIfWatching, channel, onVoiceAutoSend, onVoiceTranscript],
  );

  const handleUtteranceComplete = useCallback(
    async (readyText: string) => {
      const clean = readyText.trim();
      if (!clean || !channel || activeChannel.current !== channel) return;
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
    [attachLiveFrameIfWatching, channel, liveWatch, onVoiceAutoSend, onVoiceTranscript],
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
          ? String((err as { name: unknown }).name)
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

  const interruptAll = useCallback(() => {
    stopNeuralAudio();
    stopNeuralRecording({ cancel: true });
    voice.interrupt();
  }, [stopNeuralAudio, stopNeuralRecording, voice]);

  const toggleVoice = useCallback(() => {
    screen.clearError();
    liveWatch.clearError();
    setNeuralSttError(null);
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

  useLayoutEffect(() => {
    const commands = channel?.commands;
    if (!commands) return;
    const onToggleVoiceEvent = () => {
      toggleVoice();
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
    commands.addEventListener(ASSISTANT_TOGGLE_VOICE_EVENT, onToggleVoiceEvent);
    commands.addEventListener(ASSISTANT_CAPTURE_SCREEN_EVENT, onCaptureScreenEvent);
    commands.addEventListener(ASSISTANT_TOGGLE_WATCH_EVENT, onToggleWatchEvent);
    return () => {
      commands.removeEventListener(ASSISTANT_TOGGLE_VOICE_EVENT, onToggleVoiceEvent);
      commands.removeEventListener(
        ASSISTANT_CAPTURE_SCREEN_EVENT,
        onCaptureScreenEvent,
      );
      commands.removeEventListener(ASSISTANT_TOGGLE_WATCH_EVENT, onToggleWatchEvent);
    };
  }, [channel, liveWatch, screen, toggleVoice]);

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

  const realtimeWebRtc = useRealtimeVoiceWebRtc({
    voice: selectedVoice,
    onUserTranscript: (text) => {
      if (text.trim()) onVoiceTranscript(text);
    },
  });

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

  const isListening =
    voice.listening || neuralRecording || realtimeWebRtc.connected;
  const isSpeaking =
    voice.speaking || neuralSpeaking || realtimeWebRtc.speaking;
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
  };
}

export type EchoLiveCompanionState = ReturnType<typeof useEchoLiveCompanion>;

export function EchoLiveCompanionPills({
  companion,
  compact = false,
}: {
  companion: EchoLiveCompanionState;
  compact?: boolean;
}) {
  const {
    copy,
    screen,
    liveWatch,
    isListening,
    neuralTranscribing,
    isSpeaking,
    toggleVoice,
    realtimeVoiceAvailable,
    realtimeWebRtc,
    toggleRealtimeWebRtc,
  } = companion;

  return (
    <div
      data-testid="echo-live-companion-pills"
      className="flex shrink-0 items-center gap-1"
    >
      <button
        type="button"
        onClick={toggleVoice}
        aria-pressed={isListening || neuralTranscribing || isSpeaking}
        title={
          isListening
            ? copy.stopListening
            : isSpeaking
              ? copy.interruptReply
              : copy.talk
        }
        className={cn(
          "inline-flex shrink-0 items-center gap-1 rounded-full border font-medium transition-colors",
          compact ? "min-h-8 px-2.5 text-xs" : "h-6 px-2.5 text-micro",
          isListening
            ? "border-rose-500/45 bg-rose-500/12 text-rose-600 dark:text-rose-300"
            : neuralTranscribing || isSpeaking
              ? "border-primary/45 bg-primary/12 text-primary"
              : "border-border-subtle bg-card/80 text-muted-foreground hover:border-primary/40 hover:bg-muted/70 hover:text-foreground",
        )}
      >
        {neuralTranscribing ? (
          <Loader2Icon className="size-3 animate-spin" aria-hidden="true" />
        ) : (
          <MicIcon
            className={cn("size-3", isListening && "animate-pulse")}
            aria-hidden="true"
          />
        )}
        <span>
          {neuralTranscribing
            ? copy.transcribing
            : isListening
              ? copy.listening
              : isSpeaking
                ? copy.interrupt
                : copy.voice}
        </span>
      </button>

      {realtimeVoiceAvailable ? (
        <button
          type="button"
          onClick={toggleRealtimeWebRtc}
          aria-pressed={realtimeWebRtc.connected || realtimeWebRtc.connecting}
          title="WebRTC Full-Duplex Live Voice"
          className={cn(
            "inline-flex shrink-0 items-center gap-1 rounded-full border font-medium transition-colors",
            compact ? "min-h-8 px-2.5 text-xs" : "h-6 px-2 text-micro",
            realtimeWebRtc.connected
              ? "border-emerald-500/50 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
              : realtimeWebRtc.connecting
                ? "border-primary/45 bg-primary/12 text-primary"
                : "border-border-subtle bg-card/80 text-muted-foreground hover:border-primary/40 hover:bg-muted/70 hover:text-foreground",
          )}
        >
          <RadioIcon
            className={cn(
              "size-3",
              (realtimeWebRtc.connected || realtimeWebRtc.connecting) &&
                "animate-pulse",
            )}
            aria-hidden="true"
          />
          <span>{realtimeWebRtc.connected ? "Live" : "RTC"}</span>
        </button>
      ) : null}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={screen.capturing || liveWatch.starting}
            aria-pressed={liveWatch.watching}
            title={copy.screenOptions}
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-full border font-medium transition-colors disabled:opacity-60",
              compact ? "min-h-8 px-2.5 text-xs" : "h-6 px-2.5 text-micro",
              liveWatch.watching
                ? "border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                : "border-border-subtle bg-card/80 text-muted-foreground hover:border-primary/40 hover:bg-muted/70 hover:text-foreground",
            )}
          >
            {screen.capturing || liveWatch.starting ? (
              <Loader2Icon className="size-3 animate-spin" aria-hidden="true" />
            ) : liveWatch.watching ? (
              <EyeIcon className="size-3 animate-pulse" aria-hidden="true" />
            ) : (
              <MonitorUpIcon className="size-3" aria-hidden="true" />
            )}
            <span>
              {liveWatch.watching ? copy.watching : copy.screen}
            </span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top">
          {liveWatch.watching ? (
            <>
              <DropdownMenuItem onSelect={() => void liveWatch.askWithCurrentFrame()}>
                <CameraIcon className="size-3.5" aria-hidden="true" />
                <span>{copy.askLive}</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={liveWatch.stopWatching}>
                <SquareIcon className="size-3.5" aria-hidden="true" />
                <span>{copy.stopLive}</span>
              </DropdownMenuItem>
            </>
          ) : (
            <>
              <DropdownMenuItem onSelect={() => void screen.captureScreen()}>
                <CameraIcon className="size-3.5" aria-hidden="true" />
                <span>{copy.askSnapshot}</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void liveWatch.startWatching()}>
                <EyeIcon className="size-3.5" aria-hidden="true" />
                <span>{copy.startLive}</span>
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function EchoLiveCompanionStatusStrip({
  companion,
}: {
  companion: EchoLiveCompanionState;
}) {
  const {
    copy,
    voice,
    screen,
    liveWatch,
    neuralAvailable,
    neuralSttAvailable,
    availableVoices,
    selectedVoice,
    selectNeuralVoice,
    neuralRecording,
    neuralTranscribing,
    neuralSttError,
    clearNeuralSttError,
    startNeuralRecording,
    stopNeuralRecording,
    isListening,
    isSpeaking,
    autoSpeak,
    setAutoSpeak,
    interruptAll,
    showLiveStrip,
  } = companion;

  if (!showLiveStrip) return null;

  const activeError = neuralSttError || voice.error || screen.error || liveWatch.error;
  const canOfferWhisperFallback =
    neuralSttAvailable &&
    supportsMediaRecorderCapture() &&
    !neuralRecording &&
    !neuralTranscribing &&
    voice.error === copy.network;

  return (
    <div
      data-testid="echo-live-companion-strip"
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs",
        activeError
          ? "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200"
          : isListening
            ? "border-rose-500/30 bg-rose-500/8 text-foreground"
            : liveWatch.watching
              ? "border-emerald-500/30 bg-emerald-500/8 text-foreground"
              : "border-primary/25 bg-primary/8 text-foreground",
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {liveWatch.thumbnailUrl ? (
          <img
            src={liveWatch.thumbnailUrl}
            alt={copy.preview}
            className="h-6 w-10 shrink-0 rounded border border-border/60 object-cover"
          />
        ) : null}

        {neuralTranscribing ? (
          <Loader2Icon
            className="size-3.5 shrink-0 animate-spin text-primary"
            aria-hidden="true"
          />
        ) : isListening ? (
          <RadioIcon
            className="size-3.5 shrink-0 animate-pulse text-rose-500"
            aria-hidden="true"
          />
        ) : isSpeaking ? (
          <Volume2Icon
            className="size-3.5 shrink-0 animate-pulse text-primary"
            aria-hidden="true"
          />
        ) : liveWatch.watching ? (
          <EyeIcon
            className="size-3.5 shrink-0 animate-pulse text-emerald-500"
            aria-hidden="true"
          />
        ) : (
          <MicIcon className="size-3.5 shrink-0 text-amber-600" aria-hidden="true" />
        )}

        <span className="truncate">
          {activeError
            ? activeError
            : neuralTranscribing
              ? copy.transcribingNeural
              : neuralRecording
                ? copy.recordingNeural
                : voice.interimTranscript
                  ? voice.interimTranscript
                  : isSpeaking
                    ? copy.speaking
                    : voice.listening
                      ? liveWatch.watching ? copy.listeningLive : copy.listeningVoice
                      : copy.liveHint}
        </span>

        {neuralAvailable ? (
          <span className="hidden shrink-0 rounded-full bg-primary/12 px-1.5 py-0.5 text-micro font-medium text-primary sm:inline-flex">
            {copy.neural}
          </span>
        ) : null}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        {canOfferWhisperFallback ? (
          <button
            type="button"
            data-testid="echo-whisper-fallback-btn"
            onClick={() => void startNeuralRecording()}
            className="rounded bg-primary/15 px-1.5 py-0.5 text-micro font-medium text-primary hover:bg-primary/25"
          >
            {copy.switchToWhisper}
          </button>
        ) : null}

        {liveWatch.watching ? (
          <>
            <button
              type="button"
              onClick={() => void liveWatch.askWithCurrentFrame()}
              className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-micro font-medium text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
            >
              {copy.askFrame}
            </button>
            <button
              type="button"
              onClick={liveWatch.stopWatching}
              className="rounded bg-background/80 px-1.5 py-0.5 text-micro font-medium text-muted-foreground hover:text-foreground"
            >
              {copy.stopWatch}
            </button>
          </>
        ) : null}

        {(isListening || neuralTranscribing || isSpeaking) && (
          <>
            {neuralAvailable && availableVoices.length > 0 ? (
              <select
                aria-label={copy.voiceLabel}
                data-testid="echo-neural-voice-select"
                value={selectedVoice}
                onChange={(e) => selectNeuralVoice(e.target.value)}
                className="h-5 rounded border border-border/60 bg-background/85 px-1 text-micro font-medium text-foreground focus:border-primary/50 focus:outline-none"
              >
                {availableVoices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            ) : null}

            <button
              type="button"
              onClick={() => voice.setDuplex(!voice.duplex)}
              aria-pressed={voice.duplex}
              className={cn(
                "rounded px-1.5 py-0.5 text-micro font-medium transition",
                voice.duplex
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:bg-background/70 hover:text-foreground",
              )}
            >
              {copy.duplex}
            </button>

            <button
              type="button"
              onClick={() => {
                if (autoSpeak && isSpeaking) {
                  interruptAll();
                }
                setAutoSpeak((v) => !v);
              }}
              aria-pressed={autoSpeak}
              className={cn(
                "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-micro font-medium transition",
                autoSpeak
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:bg-background/70 hover:text-foreground",
              )}
            >
              {autoSpeak ? (
                <Volume2Icon className="size-3" aria-hidden="true" />
              ) : (
                <VolumeXIcon className="size-3" aria-hidden="true" />
              )}
              <span>{copy.readReplies}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (neuralRecording) {
                  stopNeuralRecording({ cancel: false });
                } else {
                  interruptAll();
                }
              }}
              className="inline-flex items-center gap-1 rounded bg-background/80 px-1.5 py-0.5 text-micro font-medium text-foreground hover:bg-background"
            >
              <SquareIcon className="size-2.5 fill-current" aria-hidden="true" />
              <span>
                {neuralRecording
                  ? copy.stopRecording
                  : isSpeaking
                    ? copy.interrupt
                    : copy.end}
              </span>
            </button>
          </>
        )}

        {(neuralSttError || screen.error || liveWatch.error) && (
          <button
            type="button"
            onClick={() => {
              clearNeuralSttError();
              screen.clearError();
              liveWatch.clearError();
            }}
            aria-label={copy.dismiss}
            className="rounded p-0.5 text-muted-foreground hover:text-foreground"
          >
            <XIcon className="size-3" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
