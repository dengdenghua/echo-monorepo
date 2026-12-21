import { QueryClientContext } from "@tanstack/react-query";
import {
  Loader2Icon,
  MicIcon,
  Settings2Icon,
  SquareIcon,
  Volume2Icon,
} from "lucide-react";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  requestNeuralSpeechAudio,
  useAssistantVoiceStatus,
} from "@/core/assistant/control";
import { emitOpenSettings } from "@/core/events/event-bus";
import { useI18n } from "@/core/i18n/hooks";
import { normalizeLocale, type Locale } from "@/core/i18n/locale";
import { cn } from "@/lib/utils";

const NEURAL_VOICE_STORAGE_KEY = "echo:assistant-neural-voice:v1";
const NEURAL_VOICE_CHANGE_EVENT = "echo:assistant-neural-voice-change";

const DEFAULT_VOICES = [
  { id: "nova", label: "Nova（自然女声）", language: "multi" },
  { id: "alloy", label: "Alloy（均衡中性）", language: "multi" },
  { id: "shimmer", label: "Shimmer（清亮女声）", language: "multi" },
  { id: "echo", label: "Echo（稳重男声）", language: "multi" },
  { id: "fable", label: "Fable（叙事声线）", language: "multi" },
  { id: "onyx", label: "Onyx（低沉男声）", language: "multi" },
] as const;

interface VoiceSettingsCopy {
  title: string;
  description: string;
  neuralReady: string;
  geminiReady: string;
  geminiLiveReady: string;
  browserMode: string;
  sourceEnv: string;
  sourceCustomModels: string;
  sourceCustomModelsGemini: string;
  upgradeHint: string;
  configureModels: string;
  defaultVoiceLabel: string;
  previewButton: string;
  stopPreview: string;
  sampleSentence: string;
  previewFailed: string;
}

const COPY: Record<Locale, VoiceSettingsCopy> = {
  "zh-CN": {
    title: "实时语音与听写引擎",
    description:
      "控制 Echo 小助理实时语音播报与 Whisper 录音转写，优先使用神经语音并在离线时自动回退至浏览器原生语音。",
    neuralReady: "神经语音 + Whisper 已就绪",
    geminiReady: "Gemini 神经语音已就绪",
    geminiLiveReady: "Gemini Live 全双工实时语音已就绪",
    browserMode: "浏览器原生语音",
    sourceEnv: "来自环境变量配置",
    sourceCustomModels: "已自动复用 OpenAI 模型凭证",
    sourceCustomModelsGemini: "已自动复用 Google Gemini 模型凭证",
    upgradeHint:
      "添加 OpenAI / Google Gemini 模型配置或设置 ECHO_VOICE_API_KEY 后，将自动升级为自然神经语音与录音转写兜底。",
    configureModels: "前往模型设置",
    defaultVoiceLabel: "默认神经音色",
    previewButton: "试听一句",
    stopPreview: "停止试听",
    sampleSentence: "你好，我是 Echo 小助理，今天的晨间简报和日程已经为你准备好。",
    previewFailed: "当前环境暂不支持语音试听，请检查音频输出或模型凭证。",
  },
  "en-US": {
    title: "Live Voice & Dictation Engine",
    description:
      "Controls Echo live speech playback and Whisper fallback transcription, gracefully falling back to browser speech when unconfigured.",
    neuralReady: "Neural TTS + Whisper Ready",
    geminiReady: "Gemini Neural Voice Ready",
    geminiLiveReady: "Gemini Live Full-Duplex Ready",
    browserMode: "Browser Native Speech",
    sourceEnv: "Configured via environment",
    sourceCustomModels: "Bridged from saved OpenAI model config",
    sourceCustomModelsGemini: "Bridged from saved Google Gemini model config",
    upgradeHint:
      "Save an OpenAI or Google Gemini model credential or set ECHO_VOICE_API_KEY to enable natural neural voices and recording fallback.",
    configureModels: "Model Settings",
    defaultVoiceLabel: "Default neural voice",
    previewButton: "Preview voice",
    stopPreview: "Stop preview",
    sampleSentence:
      "Hi, I am Echo. Your morning briefing and priority tasks are ready.",
    previewFailed: "Voice preview is unavailable in this environment.",
  },
  "ja-JP": {
    title: "リアルタイム音声と文字起こし",
    description:
      "Echo の音声読み上げと Whisper 録音文字起こしを管理します。未設定時はブラウザ標準音声へ自動フォールバックします。",
    neuralReady: "ニューラル音声 + Whisper 利用可能",
    geminiReady: "Gemini ニューラル音声利用可能",
    geminiLiveReady: "Gemini Live 全二重音声利用可能",
    browserMode: "ブラウザ標準音声",
    sourceEnv: "環境変数から設定済み",
    sourceCustomModels: "保存済み OpenAI モデル設定を自動連携",
    sourceCustomModelsGemini: "保存済み Google Gemini モデル設定を自動連携",
    upgradeHint:
      "OpenAI / Google Gemini モデルを登録するか ECHO_VOICE_API_KEY を設定すると、自然なニューラル音声と録音文字起こしが有効になります。",
    configureModels: "モデル設定を開く",
    defaultVoiceLabel: "既定の音声",
    previewButton: "試聴する",
    stopPreview: "停止",
    sampleSentence:
      "こんにちは、Echo です。今朝のブリーフィングと予定をまとめました。",
    previewFailed: "この環境では音声の試聴を開始できませんでした。",
  },
  "ko-KR": {
    title: "실시간 음성 및 받아쓰기 엔진",
    description:
      "Echo 실시간 음성 응답과 Whisper 녹음 변환을 관리하며, 미설정 시 브라우저 기본 음성으로 자동 전환됩니다.",
    neuralReady: "신경망 음성 + Whisper 준비됨",
    geminiReady: "Gemini 신경망 음성 준비됨",
    geminiLiveReady: "Gemini Live 전이중 실시간 음성 준비됨",
    browserMode: "브라우저 기본 음성",
    sourceEnv: "환경 변수로 구성됨",
    sourceCustomModels: "저장된 OpenAI 모델 자격 증명 자동 연동",
    sourceCustomModelsGemini: "저장된 Google Gemini 모델 자격 증명 자동 연동",
    upgradeHint:
      "OpenAI / Google Gemini 모델을 등록하거나 ECHO_VOICE_API_KEY를 설정하면 자연스러운 신경망 음성과 녹음 대체 기능이 활성화됩니다.",
    configureModels: "모델 설정 열기",
    defaultVoiceLabel: "기본 신경망 음색",
    previewButton: "미리 듣기",
    stopPreview: "중지",
    sampleSentence:
      "안녕하세요, Echo입니다. 오늘 아침 브리핑과 일정을 정리해 두었습니다.",
    previewFailed: "현재 환경에서 음성 미리 듣기를 실행할 수 없습니다.",
  },
};

function readSavedVoice(): string {
  if (typeof window === "undefined") return "nova";
  try {
    const raw = window.localStorage.getItem(NEURAL_VOICE_STORAGE_KEY);
    return raw && raw.trim() ? raw.trim() : "nova";
  } catch {
    return "nova";
  }
}

export function VoiceSettingsCard() {
  const { locale } = useI18n();
  const copy = COPY[normalizeLocale(locale)];
  const qc = useContext(QueryClientContext);
  const statusQuery = useAssistantVoiceStatus(Boolean(qc));
  const status = qc ? statusQuery.data : undefined;

  const neuralReady = Boolean(status?.neural_tts_available);
  const isGeminiProvider = status?.provider === "gemini";
  const isGeminiLiveReady = isGeminiProvider && Boolean(status?.realtime_live_available);
  const voices = status?.voices?.length ? status.voices : DEFAULT_VOICES;

  const [selectedVoice, setSelectedVoice] = useState<string>(readSavedVoice);
  const [previewing, setPreviewing] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const stopPreview = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.src = "";
      } catch {
        // Ignore playback cleanup errors.
      }
      audioRef.current = null;
    }
    if (objectUrlRef.current && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore speech synthesis errors.
      }
    }
    setPreviewing(false);
  }, []);

  useEffect(() => stopPreview, [stopPreview]);

  const handleVoiceChange = (voiceId: string) => {
    setSelectedVoice(voiceId);
    try {
      window.localStorage.setItem(NEURAL_VOICE_STORAGE_KEY, voiceId);
      window.dispatchEvent(new Event(NEURAL_VOICE_CHANGE_EVENT));
    } catch {
      // Ignore storage errors.
    }
  };

  const handlePreview = async () => {
    if (previewing) {
      stopPreview();
      return;
    }
    setPreviewing(true);
    if (neuralReady) {
      const controller = new AbortController();
      abortRef.current = controller;
      const blob = await requestNeuralSpeechAudio(copy.sampleSentence, {
        voice: selectedVoice,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (blob && typeof Audio !== "undefined" && typeof URL.createObjectURL === "function") {
        const url = URL.createObjectURL(blob);
        objectUrlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.onended = () => stopPreview();
        audio.onerror = () => {
          stopPreview();
          toast.error(copy.previewFailed);
        };
        try {
          await audio.play();
          return;
        } catch {
          stopPreview();
          toast.error(copy.previewFailed);
          return;
        }
      }
    }

    if (
      typeof window !== "undefined" &&
      "speechSynthesis" in window &&
      typeof SpeechSynthesisUtterance !== "undefined"
    ) {
      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(copy.sampleSentence);
        utterance.lang = locale;
        utterance.onend = () => setPreviewing(false);
        utterance.onerror = () => setPreviewing(false);
        window.speechSynthesis.speak(utterance);
        return;
      } catch {
        // Fall through to error toast.
      }
    }
    setPreviewing(false);
    toast.error(copy.previewFailed);
  };

  const effectiveVoice = voices.some((v) => v.id === selectedVoice)
    ? selectedVoice
    : (status?.default_voice ?? "nova");

  return (
    <div
      data-testid="settings-voice-engine-card"
      className="space-y-3 rounded-xl border border-border-default bg-card/35 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <MicIcon className="size-4 text-primary" aria-hidden="true" />
            <span className="text-sm font-medium text-foreground">
              {copy.title}
            </span>
            <span
              data-testid="settings-voice-status-badge"
              className={cn(
                "inline-flex items-center rounded-full border px-2 py-0.5 text-micro font-medium",
                neuralReady
                  ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                  : "border-border bg-muted/60 text-muted-foreground",
              )}
            >
              {neuralReady
                ? isGeminiLiveReady
                  ? copy.geminiLiveReady
                  : isGeminiProvider
                    ? copy.geminiReady
                    : copy.neuralReady
                : copy.browserMode}
            </span>
            {neuralReady && status?.config_source ? (
              <span className="text-micro text-muted-foreground">
                ·{" "}
                {status.config_source === "custom_models"
                  ? isGeminiProvider
                    ? copy.sourceCustomModelsGemini
                    : copy.sourceCustomModels
                  : copy.sourceEnv}
              </span>
            ) : null}
          </div>
          <p className="max-w-2xl text-xs leading-5 text-muted-foreground">
            {copy.description}
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="settings-voice-preview-btn"
          onClick={() => void handlePreview()}
          className="shrink-0 gap-1.5"
        >
          {previewing ? (
            <>
              <SquareIcon className="size-3 fill-current" aria-hidden="true" />
              <span>{copy.stopPreview}</span>
            </>
          ) : (
            <>
              <Volume2Icon className="size-3.5" aria-hidden="true" />
              <span>{copy.previewButton}</span>
            </>
          )}
        </Button>
      </div>

      <div className="flex flex-col gap-3 border-t border-border/50 pt-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-foreground">
            {copy.defaultVoiceLabel}
          </span>
          <Select value={effectiveVoice} onValueChange={handleVoiceChange}>
            <SelectTrigger
              aria-label={copy.defaultVoiceLabel}
              data-testid="settings-voice-select"
              className="h-8 w-[200px] text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {voices.map((v) => (
                <SelectItem key={v.id} value={v.id}>
                  {v.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {neuralReady && status?.tts_model && status?.stt_model ? (
            <span className="rounded bg-muted/70 px-1.5 py-0.5 font-mono text-micro text-muted-foreground">
              {status.realtime_model
                ? `${status.realtime_model} · ${status.tts_model} / ${status.stt_model}`
                : `${status.tts_model} / ${status.stt_model}`}
            </span>
          ) : null}
        </div>

        {!neuralReady && !statusQuery.isLoading ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-micro text-muted-foreground">
              {copy.upgradeHint}
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-testid="settings-voice-open-models"
              onClick={() => emitOpenSettings("models")}
              className="h-7 shrink-0 gap-1 px-2 text-xs text-primary"
            >
              <Settings2Icon className="size-3.5" aria-hidden="true" />
              <span>{copy.configureModels}</span>
            </Button>
          </div>
        ) : statusQuery.isLoading ? (
          <Loader2Icon
            className="size-3.5 animate-spin text-muted-foreground"
            aria-hidden="true"
          />
        ) : null}
      </div>
    </div>
  );
}
