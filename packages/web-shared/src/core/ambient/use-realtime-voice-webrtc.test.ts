import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildRealtimeImageFrameEvents,
  buildRealtimeSessionUpdate,
  buildRealtimeToolOutputEvents,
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
});
