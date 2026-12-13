import { useCallback, useEffect, useRef, useState } from "react";

import { getToken } from "@/core/auth/api";
import { getBackendBaseURL } from "@/core/config";

export type RealtimeVoicePhase =
  | "idle"
  | "connecting"
  | "connected"
  | "speaking"
  | "fallback"
  | "error";

export interface RealtimeVoiceSessionInfo {
  available: boolean;
  transport: "webrtc" | "fallback";
  fallback?: string;
  model?: string;
  voice?: string;
  webrtc_url?: string;
  client_secret?: string | null;
  expires_at?: number | null;
  reason?: string;
}

export interface UseRealtimeVoiceWebRtcOptions {
  voice?: string;
  instructions?: string;
  onUserTranscript?: (text: string) => void;
  onAssistantTranscript?: (text: string, isFinal: boolean) => void;
  onFallback?: (reason: string) => void;
}

export async function requestRealtimeVoiceSession(options?: {
  voice?: string;
  instructions?: string;
}): Promise<RealtimeVoiceSessionInfo> {
  const token = getToken();
  const base = getBackendBaseURL().replace(/\/+$/, "");
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const resp = await fetch(`${base}/api/assistant/voice/realtime-session`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      voice: options?.voice || "nova",
      instructions: options?.instructions || undefined,
    }),
  });
  if (!resp.ok) {
    return {
      available: false,
      transport: "fallback",
      reason: `http_${resp.status}`,
    };
  }
  return (await resp.json()) as RealtimeVoiceSessionInfo;
}

/**
 * Full-duplex WebRTC Realtime Voice hook (<400ms speech-to-speech with native
 * server VAD & instant barge-in). Automatically reports `fallback` when WebRTC
 * or ephemeral Realtime credentials are unavailable so Echo falls back cleanly
 * to Whisper STT + Neural/Browser TTS.
 */
export function useRealtimeVoiceWebRtc(
  options: UseRealtimeVoiceWebRtcOptions = {},
) {
  const {
    voice = "nova",
    instructions,
    onUserTranscript,
    onAssistantTranscript,
    onFallback,
  } = options;
  const [phase, setPhase] = useState<RealtimeVoicePhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [liveTranscript, setLiveTranscript] = useState("");

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const assistantBufRef = useRef("");

  const disconnect = useCallback(() => {
    try {
      dcRef.current?.close();
    } catch {}
    dcRef.current = null;
    try {
      pcRef.current?.close();
    } catch {}
    pcRef.current = null;
    if (micStreamRef.current) {
      for (const track of micStreamRef.current.getTracks()) {
        track.stop();
      }
      micStreamRef.current = null;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.pause();
      remoteAudioRef.current.srcObject = null;
      remoteAudioRef.current = null;
    }
    assistantBufRef.current = "";
    setPhase("idle");
  }, []);

  useEffect(() => disconnect, [disconnect]);

  const bargeIn = useCallback(() => {
    const dc = dcRef.current;
    if (dc && dc.readyState === "open") {
      try {
        dc.send(JSON.stringify({ type: "response.cancel" }));
      } catch {}
    }
    setPhase((prev) => (prev === "speaking" ? "connected" : prev));
  }, []);

  const connect = useCallback(async (): Promise<boolean> => {
    if (
      typeof RTCPeerConnection === "undefined" ||
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setPhase("fallback");
      onFallback?.("webrtc_unsupported");
      return false;
    }

    disconnect();
    setPhase("connecting");
    setError(null);

    try {
      const session = await requestRealtimeVoiceSession({ voice, instructions });
      if (
        !session.available ||
        session.transport !== "webrtc" ||
        !session.client_secret ||
        !session.webrtc_url
      ) {
        setPhase("fallback");
        onFallback?.(session.reason || "realtime_unavailable");
        return false;
      }

      const pc = new RTCPeerConnection();
      pcRef.current = pc;

      const audioEl = document.createElement("audio");
      audioEl.autoplay = true;
      remoteAudioRef.current = audioEl;
      pc.ontrack = (event) => {
        audioEl.srcObject = event.streams[0] ?? null;
      };

      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      micStreamRef.current = micStream;
      for (const track of micStream.getTracks()) {
        pc.addTrack(track, micStream);
      }

      const dc = pc.createDataChannel("oai-events");
      dcRef.current = dc;
      dc.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string;
            delta?: string;
            transcript?: string;
          };
          if (msg.type === "response.audio_transcript.delta" && msg.delta) {
            setPhase("speaking");
            assistantBufRef.current += msg.delta;
            setLiveTranscript(assistantBufRef.current);
            onAssistantTranscript?.(assistantBufRef.current, false);
          } else if (msg.type === "response.audio_transcript.done") {
            const final = msg.transcript || assistantBufRef.current;
            assistantBufRef.current = "";
            setPhase("connected");
            if (final) onAssistantTranscript?.(final, true);
          } else if (
            msg.type === "conversation.item.input_audio_transcription.completed" &&
            msg.transcript
          ) {
            onUserTranscript?.(msg.transcript);
          } else if (msg.type === "input_audio_buffer.speech_started") {
            setPhase("connected");
          }
        } catch {
          // Ignore non-JSON control packets.
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      const sdpResponse = await fetch(session.webrtc_url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.client_secret}`,
          "Content-Type": "application/sdp",
        },
        body: offer.sdp,
      });
      if (!sdpResponse.ok) {
        throw new Error(`webrtc_sdp_http_${sdpResponse.status}`);
      }
      const answerSdp = await sdpResponse.text();
      await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });

      setPhase("connected");
      return true;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      disconnect();
      setError(reason);
      setPhase("fallback");
      onFallback?.(reason);
      return false;
    }
  }, [
    disconnect,
    instructions,
    onAssistantTranscript,
    onFallback,
    onUserTranscript,
    voice,
  ]);

  return {
    phase,
    connected: phase === "connected" || phase === "speaking",
    speaking: phase === "speaking",
    connecting: phase === "connecting",
    error,
    liveTranscript,
    connect,
    disconnect,
    bargeIn,
  };
}
