import { useCallback, useEffect, useRef, useState } from "react";

import { externalFetch } from "@/core/api/request";
import { getToken } from "@/core/auth/api";
import { getBackendBaseURL } from "@/core/config";
import { isBoolean, isNumber, isOneOf, isString, nullable, objectOf, optional } from "@/core/utils/guards";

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

export interface RealtimeToolDefinition {
  type: "function";
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface UseRealtimeVoiceWebRtcOptions {
  voice?: string;
  instructions?: string;
  /** Function tools registered via `session.update` once the data channel opens. */
  tools?: readonly RealtimeToolDefinition[];
  /** Executes a model-issued function call; the result is sent back as `function_call_output`. */
  onToolCall?: (name: string, rawArguments: string) => Promise<unknown>;
  /** Fired when server VAD detects the user started speaking. */
  onSpeechStarted?: () => void;
  /** Maximum number of screen keyframes retained in Realtime context (older frames are deleted). */
  maxRetainedImages?: number;
  onUserTranscript?: (text: string) => void;
  onAssistantTranscript?: (text: string, isFinal: boolean) => void;
  onFallback?: (reason: string) => void;
}

const isVoiceSession = objectOf({
  available: isBoolean,
  transport: (value): value is RealtimeVoiceSessionInfo["transport"] =>
    isOneOf(value, ["webrtc", "fallback"]),
  fallback: optional(isString),
  model: optional(isString),
  voice: optional(isString),
  webrtc_url: optional(isString),
  client_secret: optional(nullable(isString)),
  expires_at: optional(nullable(isNumber)),
  reason: optional(isString),
});

const isVoicePacket = objectOf({
  type: isString,
  delta: optional(isString),
  transcript: optional(isString),
  call_id: optional(isString),
  name: optional(isString),
  arguments: optional(isString),
});

export function buildRealtimeSessionUpdate(
  tools: readonly RealtimeToolDefinition[],
): Record<string, unknown> {
  return {
    type: "session.update",
    session: { tools: [...tools], tool_choice: "auto" },
  };
}

export function buildRealtimeToolOutputEvents(
  callId: string,
  output: unknown,
): Record<string, unknown>[] {
  let serialized: string;
  try {
    serialized = JSON.stringify(output ?? null);
  } catch {
    serialized = JSON.stringify({ ok: false, error: "unserializable_tool_output" });
  }
  return [
    {
      type: "conversation.item.create",
      item: { type: "function_call_output", call_id: callId, output: serialized },
    },
    { type: "response.create" },
  ];
}

/**
 * Builds passive screen-keyframe context events for the Realtime DataChannel:
 * evicts stale screen items first so vision tokens never snowball, then inserts
 * the latest compressed frame without triggering an unprompted reply.
 */
export function buildRealtimeImageFrameEvents(
  itemId: string,
  imageUrl: string,
  evictItemIds: readonly string[] = [],
): Record<string, unknown>[] {
  const events: Record<string, unknown>[] = evictItemIds.map((id) => ({
    type: "conversation.item.delete",
    item_id: id,
  }));
  events.push({
    type: "conversation.item.create",
    item: {
      id: itemId,
      type: "message",
      role: "user",
      content: [{ type: "input_image", image_url: imageUrl }],
    },
  });
  return events;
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

  const resp = await externalFetch(`${base}/api/assistant/voice/realtime-session`, {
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
  const session: unknown = await resp.json();
  if (!isVoiceSession(session)) {
    return { available: false, transport: "fallback", reason: "invalid_session" };
  }
  return session;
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
    tools,
    onToolCall,
    onSpeechStarted,
    maxRetainedImages = 1,
    onUserTranscript,
    onAssistantTranscript,
    onFallback,
  } = options;
  const toolsRef = useRef(tools);
  const onToolCallRef = useRef(onToolCall);
  const onSpeechStartedRef = useRef(onSpeechStarted);
  useEffect(() => {
    toolsRef.current = tools;
    onToolCallRef.current = onToolCall;
    onSpeechStartedRef.current = onSpeechStarted;
  }, [tools, onToolCall, onSpeechStarted]);
  const [phase, setPhase] = useState<RealtimeVoicePhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [liveTranscript, setLiveTranscript] = useState("");

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const assistantBufRef = useRef("");
  const imageItemIdsRef = useRef<string[]>([]);
  const imageSeqRef = useRef(0);
  const lastImageSigRef = useRef<string | null>(null);
  const lastImageSentAtRef = useRef(0);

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
    imageItemIdsRef.current = [];
    lastImageSigRef.current = null;
    lastImageSentAtRef.current = 0;
    setPhase("idle");
  }, []);

  useEffect(() => disconnect, [disconnect]);

  const sendScreenFrame = useCallback(
    (
      imageUrl: string,
      frameOptions?: { signature?: string | null; minIntervalMs?: number; force?: boolean },
    ): boolean => {
      const dc = dcRef.current;
      if (!dc || dc.readyState !== "open") return false;
      if (!imageUrl || !imageUrl.startsWith("data:image/")) return false;

      const sig = frameOptions?.signature ?? null;
      const force = Boolean(frameOptions?.force);
      const minIntervalMs = frameOptions?.minIntervalMs ?? 2000;
      const now = Date.now();

      if (!force) {
        if (sig && sig === lastImageSigRef.current) return false;
        if (minIntervalMs > 0 && now - lastImageSentAtRef.current < minIntervalMs) {
          return false;
        }
      }

      const limit = Math.max(1, Math.floor(maxRetainedImages));
      const evict: string[] = [];
      while (imageItemIdsRef.current.length >= limit) {
        const oldest = imageItemIdsRef.current.shift();
        if (oldest) evict.push(oldest);
      }

      imageSeqRef.current += 1;
      const itemId = `sf_${imageSeqRef.current}`;
      const events = buildRealtimeImageFrameEvents(itemId, imageUrl, evict);
      try {
        for (const evt of events) {
          dc.send(JSON.stringify(evt));
        }
      } catch {
        return false;
      }
      imageItemIdsRef.current.push(itemId);
      if (sig) lastImageSigRef.current = sig;
      lastImageSentAtRef.current = now;
      return true;
    },
    [maxRetainedImages],
  );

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
      const sendEvent = (payload: Record<string, unknown>) => {
        if (dc.readyState !== "open") return;
        try {
          dc.send(JSON.stringify(payload));
        } catch {
          // Channel closed mid-send; the session is being torn down.
        }
      };
      dc.onopen = () => {
        const registered = toolsRef.current;
        if (registered && registered.length > 0) {
          sendEvent(buildRealtimeSessionUpdate(registered));
        }
      };
      dc.onmessage = (event) => {
        try {
          const msg: unknown = JSON.parse(String(event.data));
          if (!isVoicePacket(msg)) return;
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
            onSpeechStartedRef.current?.();
          } else if (
            msg.type === "response.function_call_arguments.done" &&
            msg.call_id &&
            msg.name
          ) {
            const handler = onToolCallRef.current;
            const callId = msg.call_id;
            const run = handler
              ? handler(msg.name, msg.arguments ?? "").catch((err: unknown) => ({
                  ok: false,
                  error: err instanceof Error ? err.message : String(err),
                }))
              : Promise.resolve({ ok: false, error: `unhandled_tool:${msg.name}` });
            void run.then((output) => {
              for (const evt of buildRealtimeToolOutputEvents(callId, output)) {
                sendEvent(evt);
              }
            });
          }
        } catch {
          // Ignore non-JSON control packets.
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      const sdpResponse = await externalFetch(session.webrtc_url, {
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
    sendScreenFrame,
  };
}
