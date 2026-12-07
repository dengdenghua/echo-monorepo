import { getToken } from "@/core/auth/api";

export const RELAY_FRAME_TYPE = {
  H264: 0x01,
  JPEG: 0x02,
  WEBP: 0x03,
  PCM_AUDIO: 0x04,
} as const;

export const RELAY_FLAG_KEYFRAME = 0x01;

export type ParsedRelayFrame = {
  tentacleId: string;
  frameType: number;
  flags: number;
  payload: Uint8Array;
};

export type LiveAvStats = {
  fps: number;
  mode: "h264" | "jpeg" | "connecting";
  audioActive: boolean;
};

/**
 * Parse Tentacle ScreenRelay binary frame header (`!HBB` + UTF-8 tentacleId + payload).
 */
export function parseRelayFrameHeader(buffer: ArrayBuffer): ParsedRelayFrame | null {
  if (buffer.byteLength < 4) return null;
  const view = new DataView(buffer);
  const tidLen = view.getUint16(0, false);
  const frameType = view.getUint8(2);
  const flags = view.getUint8(3);
  const headerSize = 4 + tidLen;
  if (tidLen === 0 || buffer.byteLength < headerSize) return null;
  const tidBytes = new Uint8Array(buffer, 4, tidLen);
  const tentacleId = new TextDecoder().decode(tidBytes);
  const payload = new Uint8Array(buffer, headerSize);
  return { tentacleId, frameType, flags, payload };
}

/**
 * Convert Int16 little-endian mono PCM bytes to normalized [-1, 1] Float32 samples.
 */
export function decodePcm16Mono(bytes: Uint8Array): Float32Array {
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const out = new Float32Array(sampleCount);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

/**
 * Clamp Web Audio scheduling timestamp so buffered latency cannot drift above 250ms.
 */
export function clampAudioScheduleTime(
  currentTime: number,
  nextAudioTime: number,
): number {
  const safeMin = currentTime + 0.02;
  if (nextAudioTime > currentTime + 0.25) {
    return currentTime + 0.03;
  }
  return Math.max(safeMin, nextAudioTime);
}

export function buildLiveMirrorWsUrl(deviceId: string, bitrate?: number): string {
  const loc = typeof window !== "undefined" ? window.location : undefined;
  const proto = loc?.protocol === "https:" ? "wss:" : "ws:";
  const host = loc?.host || "localhost";
  const token = getToken();
  const base = `${proto}//${host}/api/appliance/device-link/devices/${encodeURIComponent(deviceId)}/mirror/live-ws`;
  const params = new URLSearchParams();
  if (token) params.set("token", token);
  if (typeof bitrate === "number" && Number.isFinite(bitrate) && bitrate > 0) {
    params.set("bitrate", String(Math.round(bitrate)));
  }
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

export interface LiveAvCallbacks {
  deviceId: string;
  canvas: HTMLCanvasElement;
  muted?: boolean;
  bitrate?: number;
  onDimensions?: (width: number, height: number) => void;
  onStats?: (stats: LiveAvStats) => void;
  onFallback?: (reason: string) => void;
}

/**
 * Manages a 60fps WebSocket live A/V session (`H.264` WebCodecs + `JPEG` bitmap fallback + 16kHz PCM audio).
 */
export class PhoneLiveAvSession {
  private ws: WebSocket | null = null;
  private decoder: VideoDecoder | null = null;
  private audioCtx: AudioContext | null = null;
  private nextAudioTime = 0;
  private closed = false;
  private muted: boolean;
  private waitingForKeyframe = true;
  private h264TimestampUs = 0;
  private frameCounter = 0;
  private currentMode: "h264" | "jpeg" | "connecting" = "connecting";
  private lastAudioTs = 0;
  private lastKeyframeRequestTs = 0;
  private reconnectAttempts = 0;
  private reconnectTimer = 0;
  private statsTimer = 0;
  private connectTimeoutTimer = 0;
  private hasReceivedVideo = false;
  private readonly callbacks: LiveAvCallbacks;

  constructor(callbacks: LiveAvCallbacks) {
    this.callbacks = callbacks;
    this.muted = Boolean(callbacks.muted);
    this.start();
  }

  public requestKeyframe(): void {
    const now = performance.now();
    if (now - this.lastKeyframeRequestTs < 1500) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.lastKeyframeRequestTs = now;
    try {
      this.ws.send(JSON.stringify({ action: "keyframe" }));
    } catch {
      // Ignore transient WS send errors.
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted && this.audioCtx) {
      this.nextAudioTime = 0;
    }
  }

  public setBitrate(bitrate: number): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify({ action: "bitrate", bitrate: Math.round(bitrate) }));
    } catch {
      // Ignore transient WS send errors.
    }
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    window.clearInterval(this.statsTimer);
    window.clearTimeout(this.connectTimeoutTimer);
    window.clearTimeout(this.reconnectTimer);
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send("stop");
        }
        this.ws.close();
      } catch {
        // Ignore close errors.
      }
      this.ws = null;
    }
    if (this.decoder) {
      try {
        if (this.decoder.state !== "closed") this.decoder.close();
      } catch {
        // Ignore decoder close errors.
      }
      this.decoder = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }

  private start(): void {
    if (typeof WebSocket === "undefined") {
      this.triggerFallback("WebSocket 不可用");
      return;
    }
    try {
      const ws = new WebSocket(
        buildLiveMirrorWsUrl(this.callbacks.deviceId, this.callbacks.bitrate),
      );
      ws.binaryType = "arraybuffer";
      this.ws = ws;

      this.connectTimeoutTimer = window.setTimeout(() => {
        if (!this.closed && !this.hasReceivedVideo) {
          this.triggerFallback("实时音画流握手超时，已切回极速帧");
        }
      }, 4500);

      this.statsTimer = window.setInterval(() => {
        if (this.closed) return;
        const fps = this.frameCounter;
        this.frameCounter = 0;
        const audioActive =
          !this.muted && performance.now() - this.lastAudioTs < 1000;
        this.callbacks.onStats?.({
          fps,
          mode: this.currentMode,
          audioActive,
        });
      }, 1000);

      ws.onmessage = (event: MessageEvent) => {
        if (this.closed || !(event.data instanceof ArrayBuffer)) return;
        const parsed = parseRelayFrameHeader(event.data);
        if (!parsed) return;
        if (parsed.frameType === RELAY_FRAME_TYPE.H264) {
          this.handleH264Frame(parsed.payload, parsed.flags);
        } else if (
          parsed.frameType === RELAY_FRAME_TYPE.JPEG ||
          parsed.frameType === RELAY_FRAME_TYPE.WEBP
        ) {
          void this.handleRasterFrame(
            parsed.payload,
            parsed.frameType === RELAY_FRAME_TYPE.WEBP ? "image/webp" : "image/jpeg",
          );
        } else if (parsed.frameType === RELAY_FRAME_TYPE.PCM_AUDIO) {
          this.handlePcmAudio(parsed.payload);
        }
      };

      ws.onerror = () => {
        if (!this.closed && !this.hasReceivedVideo) {
          this.triggerFallback("实时音画通道连接失败");
        }
      };

      ws.onclose = () => {
        if (this.closed) return;
        window.clearInterval(this.statsTimer);
        window.clearTimeout(this.connectTimeoutTimer);
        if (this.hasReceivedVideo && this.reconnectAttempts < 1) {
          this.reconnectAttempts += 1;
          this.waitingForKeyframe = true;
          this.ws = null;
          this.reconnectTimer = window.setTimeout(() => {
            if (!this.closed) this.start();
          }, 800);
          return;
        }
        this.triggerFallback("实时音画通道已断开");
      };
    } catch {
      this.triggerFallback("无法建立 WebSocket 音画通道");
    }
  }

  private triggerFallback(reason: string): void {
    const onFallback = this.callbacks.onFallback;
    this.close();
    onFallback?.(reason);
  }

  private drawToCanvas(source: CanvasImageSource, width: number, height: number): void {
    if (this.closed || width <= 0 || height <= 0) return;
    const canvas = this.callbacks.canvas;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      this.callbacks.onDimensions?.(width, height);
    }
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.drawImage(source, 0, 0, width, height);
    }
    this.hasReceivedVideo = true;
    this.frameCounter += 1;
    window.clearTimeout(this.connectTimeoutTimer);
  }

  private async handleRasterFrame(payload: Uint8Array, mime: string): Promise<void> {
    if (this.closed || typeof createImageBitmap !== "function") return;
    this.currentMode = "jpeg";
    try {
      const copy = new Uint8Array(payload.byteLength);
      copy.set(payload);
      const bitmap = await createImageBitmap(new Blob([copy], { type: mime }));
      try {
        this.drawToCanvas(bitmap, bitmap.width, bitmap.height);
      } finally {
        bitmap.close();
      }
    } catch {
      // Drop corrupt frame safely.
    }
  }

  private ensureH264Decoder(): VideoDecoder | null {
    if (this.decoder) return this.decoder;
    if (
      typeof VideoDecoder === "undefined" ||
      typeof EncodedVideoChunk === "undefined"
    ) {
      return null;
    }
    try {
      const decoder = new VideoDecoder({
        output: (videoFrame) => {
          try {
            this.drawToCanvas(
              videoFrame,
              videoFrame.displayWidth,
              videoFrame.displayHeight,
            );
          } finally {
            videoFrame.close();
          }
        },
        error: () => {
          this.waitingForKeyframe = true;
          this.requestKeyframe();
        },
      });
      decoder.configure({
        codec: "avc1.42E01F",
        optimizeForLatency: true,
      });
      this.decoder = decoder;
      return decoder;
    } catch {
      return null;
    }
  }

  private handleH264Frame(payload: Uint8Array, flags: number): void {
    const decoder = this.ensureH264Decoder();
    if (!decoder) {
      return;
    }
    const isKey = (flags & RELAY_FLAG_KEYFRAME) !== 0;
    if (this.waitingForKeyframe) {
      if (!isKey) return;
      this.waitingForKeyframe = false;
    }
    this.currentMode = "h264";
    try {
      const copy = new Uint8Array(payload.byteLength);
      copy.set(payload);
      const chunk = new EncodedVideoChunk({
        type: isKey ? "key" : "delta",
        timestamp: this.h264TimestampUs,
        data: copy,
      });
      this.h264TimestampUs += 16_667;
      decoder.decode(chunk);
    } catch {
      this.waitingForKeyframe = true;
      this.requestKeyframe();
    }
  }

  private handlePcmAudio(payload: Uint8Array): void {
    if (this.muted || this.closed || payload.byteLength < 2) return;
    const AudioCtx =
      typeof window !== "undefined"
        ? window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext
        : undefined;
    if (!AudioCtx) return;
    if (!this.audioCtx) {
      try {
        this.audioCtx = new AudioCtx({ sampleRate: 16000 });
      } catch {
        return;
      }
    }
    const ctx = this.audioCtx;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    const samples = decodePcm16Mono(payload);
    if (samples.length === 0) return;
    const buffer = ctx.createBuffer(1, samples.length, 16000);
    buffer.getChannelData(0).set(samples);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    const startAt = clampAudioScheduleTime(ctx.currentTime, this.nextAudioTime);
    source.start(startAt);
    this.nextAudioTime = startAt + buffer.duration;
    this.lastAudioTs = performance.now();
  }
}
