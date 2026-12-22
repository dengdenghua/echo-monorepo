import { useCallback, useEffect, useRef, useState } from "react";

import { externalFetch } from "@/core/api/request";
import { getToken } from "@/core/auth/api";
import { openAuthenticatedWebSocket } from "@/core/auth/websocket";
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
  transport: "webrtc" | "gemini_live_ws" | "fallback";
  ws_path?: string;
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
    isOneOf(value, ["webrtc", "gemini_live_ws", "fallback"]),
  ws_path: optional(isString),
  fallback: optional(isString),
  model: optional(isString),
  voice: optional(isString),
  webrtc_url: optional(isString),
  client_secret: optional(nullable(isString)),
  expires_at: optional(nullable(isNumber)),
  reason: optional(isString),
});

export function downsampleFloat32ToPcm16(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate = 16000,
): Int16Array {
  if (input.length === 0) return new Int16Array(0);
  if (inputSampleRate <= targetSampleRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i += 1) {
      const s = Math.max(-1, Math.min(1, input[i] ?? 0));
      out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
    }
    return out;
  }
  const ratio = inputSampleRate / targetSampleRate;
  const newLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(newLen);
  for (let i = 0; i < newLen; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j += 1) {
      sum += input[j] ?? 0;
      count += 1;
    }
    const sample = count > 0 ? sum / count : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }
  return out;
}

export function pcm16BytesToFloat32(buffer: ArrayBuffer): Float32Array {
  const view = new DataView(buffer);
  const sampleCount = Math.floor(buffer.byteLength / 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return out;
}

export function computeAudioRmsLevel(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i] ?? 0;
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  if (rms < 0.008) return 0;
  return Math.min(1, Math.pow(rms * 3.8, 0.72));
}

export function buildGeminiLiveWebSocketUrl(
  wsPath: string,
  backendBaseUrl: string,
): string {
  const normalizedPath = wsPath.startsWith("/") ? wsPath : `/${wsPath}`;
  const trimmedBase = backendBaseUrl.trim().replace(/\/+$/, "");
  if (trimmedBase) {
    const parsed = new URL(trimmedBase);
    const proto = parsed.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${parsed.host}${normalizedPath}`;
  }
  if (typeof window !== "undefined" && window.location) {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${window.location.host}${normalizedPath}`;
  }
  return `ws://127.0.0.1:18310${normalizedPath}`;
}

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
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveAudioContextCtor(): typeof AudioContext | undefined {
  if (typeof window === "undefined") return undefined;
  if (typeof window.AudioContext === "function") return window.AudioContext;
  if ("webkitAudioContext" in window) {
    const legacy = Reflect.get(window, "webkitAudioContext");
    if (typeof legacy === "function") {
      return legacy;
    }
  }
  return undefined;
}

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
  const [audioLevel, setAudioLevel] = useState(0);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sinkGainRef = useRef<GainNode | null>(null);
  const playbackSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextPlayTimeRef = useRef(0);
  const outputSampleRateRef = useRef(24000);
  const micStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const assistantBufRef = useRef("");
  const imageItemIdsRef = useRef<string[]>([]);
  const imageSeqRef = useRef(0);
  const lastImageSigRef = useRef<string | null>(null);
  const lastImageSentAtRef = useRef(0);
  const smoothedLevelRef = useRef(0);
  const lastLevelUpdateAtRef = useRef(0);
  const levelTimerRef = useRef<number | null>(null);

  const resetAudioLevel = useCallback(() => {
    smoothedLevelRef.current = 0;
    lastLevelUpdateAtRef.current = 0;
    setAudioLevel(0);
  }, []);

  const pushAudioSamples = useCallback((samples: Float32Array) => {
    const raw = computeAudioRmsLevel(samples);
    const prev = smoothedLevelRef.current;
    const next = raw > prev ? prev * 0.35 + raw * 0.65 : prev * 0.72 + raw * 0.28;
    smoothedLevelRef.current = next < 0.02 ? 0 : next;
    const now = Date.now();
    if (now - lastLevelUpdateAtRef.current < 60 && next > 0.02) return;
    lastLevelUpdateAtRef.current = now;
    setAudioLevel(Math.round(smoothedLevelRef.current * 50) / 50);
  }, []);

  const stopPlaybackQueue = useCallback(() => {
    for (const source of playbackSourcesRef.current) {
      try {
        source.stop();
        source.disconnect();
      } catch {
        // Ignore nodes that already stopped.
      }
    }
    playbackSourcesRef.current.clear();
    nextPlayTimeRef.current = 0;
  }, []);

  const disconnect = useCallback(() => {
    if (levelTimerRef.current !== null) {
      window.clearInterval(levelTimerRef.current);
      levelTimerRef.current = null;
    }
    stopPlaybackQueue();
    resetAudioLevel();
    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
      } catch {}
      processorRef.current = null;
    }
    if (sinkGainRef.current) {
      try {
        sinkGainRef.current.disconnect();
      } catch {}
      sinkGainRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        void audioCtxRef.current.close();
      } catch {}
      audioCtxRef.current = null;
    }
    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: "close" }));
        }
        wsRef.current.close();
      } catch {}
      wsRef.current = null;
    }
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
  }, [resetAudioLevel, stopPlaybackQueue]);

  useEffect(() => disconnect, [disconnect]);

  const sendScreenFrame = useCallback(
    (
      imageUrl: string,
      frameOptions?: { signature?: string | null; minIntervalMs?: number; force?: boolean },
    ): boolean => {
      if (!imageUrl || !imageUrl.startsWith("data:image/")) return false;
      const dc = dcRef.current;
      const ws = wsRef.current;
      const dcOpen = Boolean(dc && dc.readyState === "open");
      const wsOpen = Boolean(ws && ws.readyState === WebSocket.OPEN);
      if (!dcOpen && !wsOpen) return false;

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

      if (dcOpen && dc) {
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
      } else if (wsOpen && ws) {
        const splitIdx = imageUrl.indexOf(";base64,");
        if (splitIdx < 0) return false;
        const mimeType = imageUrl.slice(5, splitIdx).split(";", 1)[0]?.trim() || "image/jpeg";
        const dataBase64 = imageUrl.slice(splitIdx + 8);
        if (!dataBase64) return false;
        try {
          ws.send(
            JSON.stringify({
              type: "image",
              mime_type: mimeType,
              data_base64: dataBase64,
            }),
          );
        } catch {
          return false;
        }
      }

      if (sig) lastImageSigRef.current = sig;
      lastImageSentAtRef.current = now;
      return true;
    },
    [maxRetainedImages],
  );

  const bargeIn = useCallback(() => {
    stopPlaybackQueue();
    resetAudioLevel();
    const dc = dcRef.current;
    if (dc && dc.readyState === "open") {
      try {
        dc.send(JSON.stringify({ type: "response.cancel" }));
      } catch {}
    }
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: "barge_in" }));
      } catch {}
    }
    setPhase((prev) => (prev === "speaking" ? "connected" : prev));
  }, [resetAudioLevel, stopPlaybackQueue]);

  const connect = useCallback(async (): Promise<boolean> => {
    if (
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
      if (session.available && session.transport === "gemini_live_ws" && session.ws_path) {
        if (typeof WebSocket === "undefined") {
          setPhase("fallback");
          onFallback?.("websocket_unsupported");
          return false;
        }
        const wsUrl = buildGeminiLiveWebSocketUrl(session.ws_path, getBackendBaseURL());
        const ws = openAuthenticatedWebSocket(wsUrl, getToken());
        ws.binaryType = "arraybuffer";
        wsRef.current = ws;

        const playPcmChunk = (buffer: ArrayBuffer) => {
          const ctx = audioCtxRef.current;
          if (!ctx || buffer.byteLength < 2) return;
          const samples = pcm16BytesToFloat32(buffer);
          if (samples.length === 0) return;
          pushAudioSamples(samples);
          const audioBuffer = ctx.createBuffer(1, samples.length, outputSampleRateRef.current);
          audioBuffer.getChannelData(0).set(samples);
          const source = ctx.createBufferSource();
          source.buffer = audioBuffer;
          source.connect(ctx.destination);
          const startAt = Math.max(ctx.currentTime, nextPlayTimeRef.current);
          nextPlayTimeRef.current = startAt + audioBuffer.duration;
          playbackSourcesRef.current.add(source);
          source.onended = () => {
            playbackSourcesRef.current.delete(source);
            if (playbackSourcesRef.current.size === 0) {
              resetAudioLevel();
              setPhase((prev) => (prev === "speaking" ? "connected" : prev));
            }
          };
          source.start(startAt);
          setPhase("speaking");
        };

        await new Promise<void>((resolve, reject) => {
          let settled = false;
          const timer = window.setTimeout(() => {
            if (!settled) {
              settled = true;
              reject(new Error("gemini_live_ready_timeout"));
            }
          }, 12_000);
          const settleOk = () => {
            if (!settled) {
              settled = true;
              window.clearTimeout(timer);
              resolve();
            }
          };
          const settleErr = (reason: string) => {
            if (!settled) {
              settled = true;
              window.clearTimeout(timer);
              reject(new Error(reason));
            }
          };
          ws.onopen = () => {
            try {
              ws.send(
                JSON.stringify({
                  type: "init",
                  voice,
                  instructions,
                  tools: toolsRef.current ?? [],
                }),
              );
            } catch (err) {
              settleErr(err instanceof Error ? err.message : "gemini_live_init_failed");
            }
          };
          ws.onmessage = (event) => {
            if (event.data instanceof ArrayBuffer) {
              playPcmChunk(event.data);
              return;
            }
            try {
              const parsed: unknown = JSON.parse(String(event.data));
              if (!isPlainRecord(parsed)) return;
              const msg = parsed;
              const kind = typeof msg.type === "string" ? msg.type : "";
              if (kind === "ready") {
                if (typeof msg.output_sample_rate === "number" && msg.output_sample_rate > 0) {
                  outputSampleRateRef.current = msg.output_sample_rate;
                }
                settleOk();
              } else if (kind === "assistant_transcript" && typeof msg.delta === "string") {
                assistantBufRef.current += msg.delta;
                setLiveTranscript(assistantBufRef.current);
                onAssistantTranscript?.(assistantBufRef.current, false);
              } else if (kind === "user_transcript" && typeof msg.text === "string") {
                onSpeechStartedRef.current?.();
                onUserTranscript?.(msg.text);
              } else if (kind === "interrupted") {
                stopPlaybackQueue();
                resetAudioLevel();
                assistantBufRef.current = "";
                setPhase("connected");
                onSpeechStartedRef.current?.();
              } else if (kind === "turn_complete") {
                const final = assistantBufRef.current;
                assistantBufRef.current = "";
                resetAudioLevel();
                setPhase("connected");
                if (final) onAssistantTranscript?.(final, true);
              } else if (
                kind === "tool_call" &&
                typeof msg.call_id === "string" &&
                typeof msg.name === "string"
              ) {
                const handler = onToolCallRef.current;
                const callId = msg.call_id;
                const name = msg.name;
                const rawArgs = typeof msg.arguments === "string" ? msg.arguments : "{}";
                const run = handler
                  ? handler(name, rawArgs).catch((err: unknown) => ({
                      ok: false,
                      error: err instanceof Error ? err.message : String(err),
                    }))
                  : Promise.resolve({ ok: false, error: `unhandled_tool:${name}` });
                void run.then((output) => {
                  if (ws.readyState === WebSocket.OPEN) {
                    try {
                      ws.send(
                        JSON.stringify({
                          type: "tool_response",
                          call_id: callId,
                          name,
                          output,
                        }),
                      );
                    } catch {
                      // Socket closing; ignore.
                    }
                  }
                });
              } else if (kind === "error") {
                const reason =
                  typeof msg.reason === "string" ? msg.reason : "gemini_live_upstream_error";
                if (!settled) {
                  settleErr(reason);
                } else {
                  disconnect();
                  setError(reason);
                  setPhase("fallback");
                  onFallback?.(reason);
                }
              }
            } catch {
              // Ignore non-JSON control frames.
            }
          };
          ws.onerror = () => settleErr("gemini_live_ws_error");
          ws.onclose = () => {
            if (!settled) settleErr("gemini_live_ws_closed");
          };
        });

        const micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        micStreamRef.current = micStream;

        const AudioCtxCtor = resolveAudioContextCtor();
        if (AudioCtxCtor) {
          const audioCtx = new AudioCtxCtor();
          audioCtxRef.current = audioCtx;
          if (audioCtx.state === "suspended") {
            await audioCtx.resume().catch(() => {});
          }
          if (
            typeof audioCtx.createMediaStreamSource === "function" &&
            typeof audioCtx.createScriptProcessor === "function" &&
            typeof audioCtx.createGain === "function"
          ) {
            const source = audioCtx.createMediaStreamSource(micStream);
            const processor = audioCtx.createScriptProcessor(4096, 1, 1);
            const silentGain = audioCtx.createGain();
            silentGain.gain.value = 0;
            processor.onaudioprocess = (ev) => {
              const channelData = ev.inputBuffer.getChannelData(0);
              pushAudioSamples(channelData);
              if (ws.readyState !== WebSocket.OPEN) return;
              const pcm = downsampleFloat32ToPcm16(
                channelData,
                audioCtx.sampleRate,
                16000,
              );
              if (pcm.length > 0) {
                try {
                  ws.send(pcm.buffer);
                } catch {
                  // Ignore send failures during shutdown.
                }
              }
            };
            source.connect(processor);
            processor.connect(silentGain);
            silentGain.connect(audioCtx.destination);
            processorRef.current = processor;
            sinkGainRef.current = silentGain;
          }
        }

        setPhase("connected");
        return true;
      }

      if (typeof RTCPeerConnection === "undefined") {
        setPhase("fallback");
        onFallback?.("webrtc_unsupported");
        return false;
      }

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
      let remoteAnalyser: AnalyserNode | null = null;
      let micAnalyser: AnalyserNode | null = null;
      const WebRtcAudioCtxCtor = resolveAudioContextCtor();
      const ensureWebRtcAudioCtx = () => {
        if (!WebRtcAudioCtxCtor) return null;
        if (!audioCtxRef.current) {
          audioCtxRef.current = new WebRtcAudioCtxCtor();
        }
        return audioCtxRef.current;
      };
      const attachStreamAnalyser = (stream: MediaStream): AnalyserNode | null => {
        const ctx = ensureWebRtcAudioCtx();
        if (
          !ctx ||
          typeof ctx.createMediaStreamSource !== "function" ||
          typeof ctx.createAnalyser !== "function"
        ) {
          return null;
        }
        try {
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          return analyser;
        } catch {
          return null;
        }
      };
      pc.ontrack = (event) => {
        const remoteStream = event.streams[0] ?? null;
        audioEl.srcObject = remoteStream;
        if (remoteStream) {
          remoteAnalyser = attachStreamAnalyser(remoteStream);
        }
      };

      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      micStreamRef.current = micStream;
      micAnalyser = attachStreamAnalyser(micStream);
      if (micAnalyser || remoteAnalyser) {
        const sampleBuf = new Float32Array(128);
        levelTimerRef.current = window.setInterval(() => {
          let peakRaw = 0;
          let chosen: Float32Array | null = null;
          for (const analyser of [remoteAnalyser, micAnalyser]) {
            if (!analyser) continue;
            analyser.getFloatTimeDomainData(sampleBuf);
            const lvl = computeAudioRmsLevel(sampleBuf);
            if (lvl >= peakRaw) {
              peakRaw = lvl;
              chosen = sampleBuf.slice();
            }
          }
          if (chosen) pushAudioSamples(chosen);
        }, 75);
      }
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
            resetAudioLevel();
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
    pushAudioSamples,
    resetAudioLevel,
    stopPlaybackQueue,
    voice,
  ]);

  return {
    phase,
    connected: phase === "connected" || phase === "speaking",
    speaking: phase === "speaking",
    connecting: phase === "connecting",
    error,
    liveTranscript,
    audioLevel,
    connect,
    disconnect,
    bargeIn,
    sendScreenFrame,
  };
}
