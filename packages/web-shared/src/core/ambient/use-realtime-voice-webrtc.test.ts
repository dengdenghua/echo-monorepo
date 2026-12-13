import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  requestRealtimeVoiceSession,
  useRealtimeVoiceWebRtc,
} from "./use-realtime-voice-webrtc";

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
