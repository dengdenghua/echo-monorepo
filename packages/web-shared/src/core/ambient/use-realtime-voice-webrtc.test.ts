import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildGeminiLiveWebSocketUrl,
  buildRealtimeImageFrameEvents,
  buildRealtimeSessionUpdate,
  buildRealtimeToolOutputEvents,
  computeAudioRmsLevel,
  downsampleFloat32ToPcm16,
  pcm16BytesToFloat32,
  requestRealtimeVoiceSession,
  useRealtimeVoiceWebRtc,
} from "./use-realtime-voice-webrtc";

class FakeDataChannel {
  readyState = "open";
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  send(raw: string) {
    this.sent.push(JSON.parse(raw) as Record<string, unknown>);
  }
  close() {
    this.readyState = "closed";
  }
}

function installFakeWebRtc() {
  const channel = new FakeDataChannel();
  // jsdom does not implement media playback; disconnect() pauses the remote audio.
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  class FakePeerConnection {
    ontrack: unknown = null;
    addTrack() {}
    createDataChannel() {
      return channel;
    }
    async createOffer() {
      return { type: "offer", sdp: "v=0" };
    }
    async setLocalDescription() {}
    async setRemoteDescription() {}
    close() {}
  }
  vi.stubGlobal("RTCPeerConnection", FakePeerConnection);
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [] }),
    },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (String(url).includes("/api/assistant/voice/realtime-session")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            available: true,
            transport: "webrtc",
            webrtc_url: "https://realtime.example/v1/realtime",
            client_secret: "ek_test",
          }),
        };
      }
      return { ok: true, status: 200, text: async () => "v=0 answer" };
    }),
  );
  return channel;
}

describe("useRealtimeVoiceWebRtc", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("falls back cleanly when RTCPeerConnection is unavailable", async () => {
    vi.stubGlobal("RTCPeerConnection", undefined);
    const onFallback = vi.fn();
    const { result } = renderHook(() => useRealtimeVoiceWebRtc({ onFallback }));

    let connected = true;
    await act(async () => {
      connected = await result.current.connect();
    });
    expect(connected).toBe(false);
    expect(result.current.phase).toBe("fallback");
    expect(onFallback).toHaveBeenCalledWith("webrtc_unsupported");
  });

  it("builds session.update and function_call_output events", () => {
    const tool = {
      type: "function" as const,
      name: "computer_status",
      description: "d",
      parameters: { type: "object" },
    };
    expect(buildRealtimeSessionUpdate([tool])).toEqual({
      type: "session.update",
      session: { tools: [tool], tool_choice: "auto" },
    });
    expect(buildRealtimeToolOutputEvents("call_1", { ok: true })).toEqual([
      {
        type: "conversation.item.create",
        item: { type: "function_call_output", call_id: "call_1", output: '{"ok":true}' },
      },
      { type: "response.create" },
    ]);
  });

  it("registers tools on open and answers model function calls", async () => {
    const channel = installFakeWebRtc();
    const onToolCall = vi.fn().mockResolvedValue({ ok: true, running: false });
    const tools = [
      {
        type: "function" as const,
        name: "computer_status",
        description: "status",
        parameters: { type: "object" },
      },
    ];
    const { result, unmount } = renderHook(() => useRealtimeVoiceWebRtc({ tools, onToolCall }));

    let connected = false;
    await act(async () => {
      connected = await result.current.connect();
    });
    expect(connected).toBe(true);

    channel.onopen?.();
    expect(channel.sent[0]).toEqual({
      type: "session.update",
      session: { tools, tool_choice: "auto" },
    });

    await act(async () => {
      channel.onmessage?.({
        data: JSON.stringify({
          type: "response.function_call_arguments.done",
          call_id: "call_9",
          name: "computer_status",
          arguments: "{}",
        }),
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onToolCall).toHaveBeenCalledWith("computer_status", "{}");
    expect(channel.sent.slice(1)).toEqual([
      {
        type: "conversation.item.create",
        item: {
          type: "function_call_output",
          call_id: "call_9",
          output: '{"ok":true,"running":false}',
        },
      },
      { type: "response.create" },
    ]);
    unmount();
  });

  it("builds image frame events with eviction of stale screen items", () => {
    expect(
      buildRealtimeImageFrameEvents("sf_2", "data:image/jpeg;base64,AAA", ["sf_1"]),
    ).toEqual([
      { type: "conversation.item.delete", item_id: "sf_1" },
      {
        type: "conversation.item.create",
        item: {
          id: "sf_2",
          type: "message",
          role: "user",
          content: [{ type: "input_image", image_url: "data:image/jpeg;base64,AAA" }],
        },
      },
    ]);
  });

  it("deduplicates screen frames by signature, throttles bursts, evicts old frames, and fires onSpeechStarted", async () => {
    const channel = installFakeWebRtc();
    const onSpeechStarted = vi.fn();
    let now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);

    const { result, unmount } = renderHook(() =>
      useRealtimeVoiceWebRtc({ onSpeechStarted, maxRetainedImages: 1 }),
    );

    await act(async () => {
      await result.current.connect();
    });

    // 1. First frame is sent.
    expect(
      result.current.sendScreenFrame("data:image/jpeg;base64,FRAME1", {
        signature: "sig-1",
        minIntervalMs: 2000,
      }),
    ).toBe(true);
    expect(channel.sent).toHaveLength(1);
    expect(channel.sent[0]).toMatchObject({
      type: "conversation.item.create",
      item: {
        id: "sf_1",
        content: [{ type: "input_image", image_url: "data:image/jpeg;base64,FRAME1" }],
      },
    });

    // 2. Identical signature is skipped even after cooldown (0 tokens).
    now += 5000;
    expect(
      result.current.sendScreenFrame("data:image/jpeg;base64,FRAME1", {
        signature: "sig-1",
        minIntervalMs: 2000,
      }),
    ).toBe(false);
    expect(channel.sent).toHaveLength(1);

    // 3. New signature within cooldown is throttled.
    now += 500; // only 5500ms since frame 1? Wait: lastSent was 10000, so now is 15500 (>2000).
    // Send frame 2 first, then test cooldown immediately after.
    expect(
      result.current.sendScreenFrame("data:image/jpeg;base64,FRAME2", {
        signature: "sig-2",
        minIntervalMs: 2000,
      }),
    ).toBe(true);
    // Old frame sf_1 is evicted before inserting sf_2.
    expect(channel.sent.slice(1)).toEqual([
      { type: "conversation.item.delete", item_id: "sf_1" },
      {
        type: "conversation.item.create",
        item: {
          id: "sf_2",
          type: "message",
          role: "user",
          content: [{ type: "input_image", image_url: "data:image/jpeg;base64,FRAME2" }],
        },
      },
    ]);

    // 4. Different signature within 2000ms cooldown is skipped.
    now += 500;
    expect(
      result.current.sendScreenFrame("data:image/jpeg;base64,FRAME3", {
        signature: "sig-3",
        minIntervalMs: 2000,
      }),
    ).toBe(false);
    expect(channel.sent).toHaveLength(3);

    // 5. speech_started callback fires.
    act(() => {
      channel.onmessage?.({
        data: JSON.stringify({ type: "input_audio_buffer.speech_started" }),
      });
    });
    expect(onSpeechStarted).toHaveBeenCalledOnce();

    unmount();
  });

  it("returns fallback session info when backend reports non-OK", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 503 }),
    );
    const session = await requestRealtimeVoiceSession({ voice: "nova" });
    expect(session.available).toBe(false);
    expect(session.transport).toBe("fallback");
  });

  it("converts PCM16 audio and builds Gemini Live WebSocket URLs", () => {
    const src = new Float32Array([0, 0.5, -0.5, 1, -1, 0]);
    const pcm = downsampleFloat32ToPcm16(src, 32000, 16000);
    expect(pcm.length).toBe(3);
    const restored = pcm16BytesToFloat32(pcm.buffer);
    expect(restored.length).toBe(3);
    expect(Math.abs(restored[0] - 0.25)).toBeLessThan(0.01);
    expect(Math.abs(restored[2] + 0.5)).toBeLessThan(0.01);

    expect(
      buildGeminiLiveWebSocketUrl("/api/assistant/voice/gemini-live", "http://127.0.0.1:18310/"),
    ).toBe("ws://127.0.0.1:18310/api/assistant/voice/gemini-live");
    expect(
      buildGeminiLiveWebSocketUrl("/api/assistant/voice/gemini-live", "https://echo.example"),
    ).toBe("wss://echo.example/api/assistant/voice/gemini-live");
  });

  it("connects via gemini_live_ws, sends throttled images, handles tool calls, and barges in", async () => {
    const sent: Record<string, unknown>[] = [];
    let latestWs: FakeWs | null = null;
    class FakeWs {
      static OPEN = 1;
      readyState = 1;
      binaryType = "";
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string | ArrayBuffer }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      constructor(public url: string) {
        latestWs = this;
        queueMicrotask(() => {
          this.onopen?.();
          this.onmessage?.({
            data: JSON.stringify({
              type: "ready",
              model: "gemini-2.5-flash-native-audio-latest",
              output_sample_rate: 24000,
            }),
          });
        });
      }
      send(payload: string | ArrayBuffer) {
        if (typeof payload === "string") {
          sent.push(JSON.parse(payload) as Record<string, unknown>);
        }
      }
      close() {
        this.readyState = 3;
      }
    }

    vi.stubGlobal("WebSocket", FakeWs);
    vi.stubGlobal("RTCPeerConnection", undefined);
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }),
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          available: true,
          transport: "gemini_live_ws",
          ws_path: "/api/assistant/voice/gemini-live",
          model: "gemini-2.5-flash-native-audio-latest",
        }),
      })),
    );

    const onToolCall = vi.fn().mockResolvedValue({ ok: true });
    const onSpeechStarted = vi.fn();
    const { result, unmount } = renderHook(() =>
      useRealtimeVoiceWebRtc({ voice: "nova", onToolCall, onSpeechStarted }),
    );

    let connected = false;
    await act(async () => {
      connected = await result.current.connect();
    });
    expect(connected).toBe(true);
    expect(result.current.connected).toBe(true);
    expect(sent[0]).toMatchObject({ type: "init", voice: "nova" });

    // Throttled screen frame upload over Gemini Live WS
    expect(
      result.current.sendScreenFrame("data:image/jpeg;base64,IMG1", {
        signature: "s1",
        minIntervalMs: 2000,
      }),
    ).toBe(true);
    expect(sent[1]).toEqual({
      type: "image",
      mime_type: "image/jpeg",
      data_base64: "IMG1",
    });
    expect(
      result.current.sendScreenFrame("data:image/jpeg;base64,IMG1", {
        signature: "s1",
        minIntervalMs: 2000,
      }),
    ).toBe(false);

    // Tool call dispatch -> tool_response
    await act(async () => {
      latestWs?.onmessage?.({
        data: JSON.stringify({
          type: "tool_call",
          call_id: "g1",
          name: "computer_status",
          arguments: "{}",
        }),
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onToolCall).toHaveBeenCalledWith("computer_status", "{}");
    expect(sent[2]).toEqual({
      type: "tool_response",
      call_id: "g1",
      name: "computer_status",
      output: { ok: true },
    });

    // Interruption + barge-in
    act(() => {
      latestWs?.onmessage?.({ data: JSON.stringify({ type: "interrupted" }) });
    });
    expect(onSpeechStarted).toHaveBeenCalledOnce();
    act(() => {
      result.current.bargeIn();
    });
    expect(sent[3]).toEqual({ type: "barge_in" });
    unmount();
  });

  it("computes normalized audio RMS levels with a quiet noise floor", () => {
    expect(computeAudioRmsLevel(new Float32Array(0))).toBe(0);
    expect(computeAudioRmsLevel(new Float32Array([0.002, -0.003, 0.001]))).toBe(0);
    const speech = computeAudioRmsLevel(new Float32Array([0.12, -0.15, 0.1, -0.14]));
    expect(speech).toBeGreaterThan(0.2);
    expect(speech).toBeLessThanOrEqual(1);
    expect(computeAudioRmsLevel(new Float32Array([1, -1, 1, -1]))).toBe(1);

    const { result } = renderHook(() => useRealtimeVoiceWebRtc());
    expect(result.current.audioLevel).toBe(0);
  });
});
