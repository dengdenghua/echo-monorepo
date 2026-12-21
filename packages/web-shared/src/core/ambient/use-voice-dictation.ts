import { useCallback, useEffect, useRef, useState } from "react";
import { liveCompanionCopy } from "@/core/i18n/locales/live-companion";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike | undefined;
  };
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
}

interface SpeechRecognitionInstanceLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstanceLike;

export type VoiceControlCommand =
  | "stop"
  | "region_capture"
  | "open_tasks"
  | "open_superhub";

export function detectVoiceControlCommand(
  rawText: string,
): VoiceControlCommand | null {
  const clean = rawText.trim().replace(/[。！？，,.!?\s]+$/g, "");
  if (!clean) return null;
  if (/^(停止聆听|停止语音|关闭语音|闭嘴|别说了|暂停说话)$/.test(clean)) {
    return "stop";
  }
  if (/^(圈选屏幕|框选屏幕|屏幕圈选|点选屏幕)$/.test(clean)) {
    return "region_capture";
  }
  if (/^(打开任务|查看任务|打开任务视图)$/.test(clean)) {
    return "open_tasks";
  }
  if (/^(打开中转站|超级中转站)$/.test(clean)) {
    return "open_superhub";
  }
  return null;
}

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;

  return window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null;
}

function mapSpeechError(lang: string, code?: string): string {
  const copy = liveCompanionCopy(lang);
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return copy.micPermission;
    case "audio-capture":
      return copy.noMic;
    case "network":
      return copy.network;
    case "no-speech":
      return copy.noSpeech;
    case "aborted":
      return "";
    default:
      return copy.interrupted;
  }
}

export interface UseVoiceDictationOptions {
  lang?: string;
  onTranscript: (finalText: string) => void;
  duplex?: boolean;
  autoSubmitDelayMs?: number;
  onUtteranceComplete?: (finalUtterance: string) => void;
  onVoiceCommand?: (command: VoiceControlCommand) => boolean | void;
}

export interface VoiceDictationState {
  supported: boolean;
  listening: boolean;
  interimTranscript: string;
  error: string | null;
  duplex: boolean;
  setDuplex: (enabled: boolean) => void;
  speaking: boolean;
  speak: (text: string) => boolean;
  interrupt: () => void;
  toggle: () => boolean;
  stop: () => void;
}

export function useVoiceDictation({
  lang = "zh-CN",
  onTranscript,
  duplex: initialDuplex = false,
  autoSubmitDelayMs = 1400,
  onUtteranceComplete,
  onVoiceCommand,
}: UseVoiceDictationOptions): VoiceDictationState {
  const [supported] = useState<boolean>(
    () => getSpeechRecognitionConstructor() !== null,
  );
  const [listening, setListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [duplex, setDuplex] = useState(initialDuplex);
  const [speaking, setSpeaking] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;
  const onUtteranceCompleteRef = useRef(onUtteranceComplete);
  onUtteranceCompleteRef.current = onUtteranceComplete;
  const onVoiceCommandRef = useRef(onVoiceCommand);
  onVoiceCommandRef.current = onVoiceCommand;
  const duplexRef = useRef(duplex);
  duplexRef.current = duplex;

  const utteranceBufferRef = useRef("");
  const autoSubmitTimerRef = useRef<number | null>(null);

  const clearAutoSubmitTimer = useCallback(() => {
    if (autoSubmitTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(autoSubmitTimerRef.current);
      autoSubmitTimerRef.current = null;
    }
  }, []);

  const cancelSpeechSynthesis = useCallback(() => {
    if (typeof window === "undefined") return;
    try {
      window.speechSynthesis?.cancel();
    } catch {
      // Ignore speechSynthesis availability errors.
    }
    setSpeaking(false);
  }, []);

  const stop = useCallback(() => {
    clearAutoSubmitTimer();
    utteranceBufferRef.current = "";
    const active = recognitionRef.current;
    if (!active) return;
    try {
      active.stop();
    } catch {
      // Ignore already-stopped recognition instances.
    }
    setListening(false);
    setInterimTranscript("");
  }, [clearAutoSubmitTimer]);

  const interrupt = useCallback(() => {
    cancelSpeechSynthesis();
    stop();
  }, [cancelSpeechSynthesis, stop]);

  const speak = useCallback(
    (text: string): boolean => {
      const clean = text.trim();
      if (!clean || typeof window === "undefined") return false;
      const synth = window.speechSynthesis;
      if (!synth || typeof SpeechSynthesisUtterance === "undefined") {
        return false;
      }
      try {
        synth.cancel();
        const utterance = new SpeechSynthesisUtterance(clean.slice(0, 320));
        utterance.lang = lang;
        utterance.onstart = () => setSpeaking(true);
        utterance.onend = () => setSpeaking(false);
        utterance.onerror = () => setSpeaking(false);
        setSpeaking(true);
        synth.speak(utterance);
        return true;
      } catch {
        setSpeaking(false);
        return false;
      }
    },
    [lang],
  );

  useEffect(() => {
    return () => {
      clearAutoSubmitTimer();
      cancelSpeechSynthesis();
      const active = recognitionRef.current;
      recognitionRef.current = null;
      if (active) {
        try {
          active.abort();
        } catch {
          // Ignore teardown errors.
        }
      }
    };
  }, [cancelSpeechSynthesis, clearAutoSubmitTimer]);

  const toggle = useCallback((): boolean => {
    const Ctor = getSpeechRecognitionConstructor();
    if (!Ctor) {
      setError(liveCompanionCopy(lang).dictationUnavailable);
      return false;
    }
    if (listening && recognitionRef.current) {
      stop();
      return true;
    }

    setError(null);
    setInterimTranscript("");
    utteranceBufferRef.current = "";
    clearAutoSubmitTimer();
    cancelSpeechSynthesis();

    const instance = new Ctor();
    instance.lang = lang;
    instance.continuous = duplexRef.current;
    instance.interimResults = true;

    instance.onstart = () => {
      if (recognitionRef.current !== instance) return;
      setListening(true);
    };
    instance.onresult = (event) => {
      if (recognitionRef.current !== instance) return;
      // Any user speech immediately interrupts ongoing TTS output (barge-in).
      cancelSpeechSynthesis();
      clearAutoSubmitTimer();

      let finalChunk = "";
      let interimChunk = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = result?.[0]?.transcript ?? "";
        if (!text) continue;
        if (result?.isFinal) {
          finalChunk += text;
        } else {
          interimChunk += text;
        }
      }
      setInterimTranscript(interimChunk.trim());

      const cleanedFinal = finalChunk.trim();
      if (!cleanedFinal) return;

      const command = detectVoiceControlCommand(cleanedFinal);
      if (command) {
        if (command === "stop") {
          stop();
          return;
        }
        if (onVoiceCommandRef.current?.(command) === true) {
          utteranceBufferRef.current = "";
          return;
        }
      }

      onTranscriptRef.current(cleanedFinal);

      if (duplexRef.current && onUtteranceCompleteRef.current) {
        utteranceBufferRef.current = utteranceBufferRef.current
          ? `${utteranceBufferRef.current} ${cleanedFinal}`
          : cleanedFinal;
        autoSubmitTimerRef.current = window.setTimeout(() => {
          const ready = utteranceBufferRef.current.trim();
          utteranceBufferRef.current = "";
          autoSubmitTimerRef.current = null;
          if (ready) {
            onUtteranceCompleteRef.current?.(ready);
          }
        }, autoSubmitDelayMs);
      }
    };
    instance.onerror = (event) => {
      if (recognitionRef.current !== instance) return;
      clearAutoSubmitTimer();
      const msg = mapSpeechError(lang, event.error);
      if (msg) setError(msg);
      setListening(false);
      setInterimTranscript("");
    };
    instance.onend = () => {
      if (recognitionRef.current !== instance) return;
      clearAutoSubmitTimer();
      recognitionRef.current = null;
      setListening(false);
      setInterimTranscript("");
    };

    try {
      recognitionRef.current = instance;
      instance.start();
      setListening(true);
      return true;
    } catch {
      recognitionRef.current = null;
      setListening(false);
      setError(liveCompanionCopy(lang).dictationFailed);
      return false;
    }
  }, [
    autoSubmitDelayMs,
    cancelSpeechSynthesis,
    clearAutoSubmitTimer,
    lang,
    listening,
    stop,
  ]);

  return {
    supported,
    listening,
    interimTranscript,
    error,
    duplex,
    setDuplex,
    speaking,
    speak,
    interrupt,
    toggle,
    stop,
  };
}
