import { useCallback, useEffect, useRef, useState } from "react";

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

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const candidate = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return (
    candidate.SpeechRecognition ?? candidate.webkitSpeechRecognition ?? null
  );
}

function mapSpeechError(code?: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "麦克风权限未授权，请在浏览器或系统设置中允许访问麦克风";
    case "audio-capture":
      return "未检测到可用麦克风设备";
    case "network":
      return "语音识别服务网络不可达，请改用键盘或投喂附件";
    case "no-speech":
      return "未捕捉到清晰语音，请再试一次";
    case "aborted":
      return "";
    default:
      return "语音识别已中断，请重试或直接输入";
  }
}

export interface UseVoiceDictationOptions {
  lang?: string;
  onTranscript: (finalText: string) => void;
}

export interface VoiceDictationState {
  supported: boolean;
  listening: boolean;
  interimTranscript: string;
  error: string | null;
  toggle: () => boolean;
  stop: () => void;
}

export function useVoiceDictation({
  lang = "zh-CN",
  onTranscript,
}: UseVoiceDictationOptions): VoiceDictationState {
  const [supported] = useState<boolean>(
    () => getSpeechRecognitionConstructor() !== null,
  );
  const [listening, setListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  const stop = useCallback(() => {
    const active = recognitionRef.current;
    if (!active) return;
    try {
      active.stop();
    } catch {
      // Ignore already-stopped recognition instances.
    }
    setListening(false);
    setInterimTranscript("");
  }, []);

  useEffect(() => {
    return () => {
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
  }, []);

  const toggle = useCallback((): boolean => {
    const Ctor = getSpeechRecognitionConstructor();
    if (!Ctor) {
      setError("当前环境暂不支持本地语音听写，可直接输入或拖入文件附件");
      return false;
    }
    if (listening && recognitionRef.current) {
      stop();
      return true;
    }

    setError(null);
    setInterimTranscript("");
    const instance = new Ctor();
    instance.lang = lang;
    instance.continuous = false;
    instance.interimResults = true;

    instance.onstart = () => {
      setListening(true);
    };
    instance.onresult = (event) => {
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
      if (finalChunk.trim()) {
        onTranscriptRef.current(finalChunk.trim());
      }
    };
    instance.onerror = (event) => {
      const msg = mapSpeechError(event.error);
      if (msg) setError(msg);
      setListening(false);
      setInterimTranscript("");
    };
    instance.onend = () => {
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
      setError("无法启动语音听写，请检查麦克风占用状态");
      return false;
    }
  }, [lang, listening, stop]);

  return {
    supported,
    listening,
    interimTranscript,
    error,
    toggle,
    stop,
  };
}
