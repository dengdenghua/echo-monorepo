import { useCallback, useLayoutEffect, useRef, useState } from "react";

import { useVoiceDictation } from "@/core/ambient/use-voice-dictation";
import {
  type ComputerCopilotSteerResponse,
  sendComputerCopilotSteer,
} from "@/core/computer/api";
import { acknowledgesRun } from "./copilot-target";

export interface UseCopilotVoiceSteerOptions {
  runId?: string;
  active: boolean;
  disabled?: boolean;
  lang?: string;
  onSteerResult?: (
    result: ComputerCopilotSteerResponse,
    transcript: string,
  ) => void;
  onDraftTranscript?: (transcript: string) => void;
  onSteerError?: (error: unknown) => void;
}

/**
 * Shared microphone barge-in hook for desktop co-pilot controls.
 *
 * When a desktop loop is active (`active === true`), recognized speech is
 * immediately dispatched to `/api/computer/v2/copilot/steer` with
 * `source: "voice"`. When idle (`active === false`), speech appends into the
 * caller's draft box via `onDraftTranscript`.
 */
export function useCopilotVoiceSteer({
  runId,
  active,
  disabled = false,
  lang = "zh-CN",
  onSteerResult,
  onDraftTranscript,
  onSteerError,
}: UseCopilotVoiceSteerOptions) {
  const [sending, setSending] = useState(false);

  // Freeze the target at microphone start, before the first interim result.
  const session = useRef<{ runId?: string; pending: number } | null>(null);
  const handleTranscript = useCallback(
    (finalText: string) => {
      const clean = finalText.trim();
      const current = session.current;
      if (!clean || !current || disabled) return;
      const target = current.runId;
      if (!target) {
        if (!active) onDraftTranscript?.(clean);
        return;
      }
      if (!active || target !== runId) return;
      current.pending += 1;
      setSending(true);
      void sendComputerCopilotSteer(clean, { runId: target, source: "voice" })
        .then((res) => {
          if (session.current !== current) return;
          if (res.accepted && !acknowledgesRun(res, target)) {
            onSteerError?.(new Error("Unexpected target"));
            return;
          }
          onSteerResult?.(res, clean);
        })
        .catch((error: unknown) => {
          if (session.current === current) onSteerError?.(error);
        })
        .finally(() => {
          current.pending -= 1;
          if (session.current === current && current.pending === 0)
            setSending(false);
        });
    },
    [active, disabled, runId, onDraftTranscript, onSteerError, onSteerResult],
  );

  const voice = useVoiceDictation({
    lang,
    duplex: true,
    onTranscript: handleTranscript,
  });
  const stop = voice.stop;
  useLayoutEffect(() => {
    setSending(false);
    return () => {
      if (!session.current) return;
      session.current = null;
      stop();
    };
  }, [active, disabled, runId, stop]);

  const toggle = () => {
    if (disabled || (active && !runId?.trim())) return false;
    if (voice.listening) return voice.toggle();
    session.current = { runId: active ? runId : undefined, pending: 0 };
    setSending(false);
    const started = voice.toggle();
    if (!started) session.current = null;
    return started;
  };

  return {
    supported: voice.supported,
    listening: voice.listening,
    interimTranscript: voice.interimTranscript,
    error: voice.error,
    sending,
    toggle,
    stop: voice.stop,
  };
}
