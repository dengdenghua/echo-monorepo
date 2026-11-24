import { Mic, Sparkles, Volume2, X } from "lucide-react";
import type { TVVoiceAssistantState } from "./use-tv-voice";

export function TVVoiceHud({ voice }: { voice: TVVoiceAssistantState }) {
  const showActive =
    voice.mode === "listening" ||
    voice.mode === "awake" ||
    voice.mode === "feedback" ||
    Boolean(voice.error);

  if (!showActive) return null;

  const tone = voice.error
    ? "error"
    : voice.mode === "feedback"
      ? "feedback"
      : "listening";

  const copy = voice.error
    ? voice.error
    : voice.mode === "feedback"
      ? voice.feedback
      : voice.transcript || (voice.mode === "awake" ? "回芽已唤醒，请说指令…" : "正在聆听电视指令…");

  return (
    <aside
      className="tv-voice-hud"
      data-testid="tv-voice-hud"
      data-tone={tone}
      role="status"
      aria-live="polite"
    >
      <span className="tv-voice-hud-orb" aria-hidden="true">
        {voice.mode === "feedback" ? (
          <Volume2 size={16} />
        ) : voice.mode === "awake" ? (
          <Sparkles size={16} />
        ) : (
          <Mic size={16} />
        )}
      </span>
      <span className="tv-voice-hud-text">{copy}</span>
      {(voice.mode === "listening" || voice.mode === "awake") && (
        <button
          type="button"
          className="tv-voice-hud-close"
          aria-label="结束语音监听"
          onClick={voice.stopVoice}
        >
          <X size={14} />
        </button>
      )}
    </aside>
  );
}
