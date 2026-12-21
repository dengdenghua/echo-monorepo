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

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

import {
  supportsMediaRecorderCapture,
  type EchoLiveCompanionState,
} from "./echo-live-companion-controls";

export function EchoLiveCompanionPills({
  companion,
  compact = false,
}: {
  companion: EchoLiveCompanionState;
  compact?: boolean;
}) {
  const { locale } = useI18n();
  const isZh = locale.toLowerCase().startsWith("zh");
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
          title={isZh ? "实时全双工语音对话" : "Full-duplex live voice"}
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
          <span>
            {realtimeWebRtc.connected
              ? isZh
                ? "实时中"
                : "Live"
              : isZh
                ? "实时语音"
                : "Live"}
          </span>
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
    realtimeWebRtc,
    speculativeRoute,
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

  const effectiveVoiceError =
    neuralRecording || neuralTranscribing ? null : voice.error;
  const activeError =
    neuralSttError || effectiveVoiceError || screen.error || liveWatch.error;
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
                  : realtimeWebRtc?.liveTranscript
                    ? realtimeWebRtc.liveTranscript
                    : isSpeaking
                      ? copy.speaking
                      : voice.listening
                        ? liveWatch.watching ? copy.listeningLive : copy.listeningVoice
                        : copy.liveHint}
        </span>

        {speculativeRoute?.label ? (
          <span
            data-testid="echo-speculative-route-badge"
            className="hidden shrink-0 rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-micro font-medium text-emerald-700 sm:inline-flex dark:text-emerald-300"
          >
            预判: {speculativeRoute.label}
          </span>
        ) : null}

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
