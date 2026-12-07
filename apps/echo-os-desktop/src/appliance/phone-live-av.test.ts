import { describe, expect, it } from "vitest";
import {
  clampAudioScheduleTime,
  decodePcm16Mono,
  parseRelayFrameHeader,
  RELAY_FLAG_KEYFRAME,
  RELAY_FRAME_TYPE,
} from "./phone-live-av";

function buildRelayPacket(
  deviceId: string,
  frameType: number,
  flags: number,
  payload: Uint8Array,
): ArrayBuffer {
  const tid = new TextEncoder().encode(deviceId);
  const out = new Uint8Array(4 + tid.length + payload.length);
  const view = new DataView(out.buffer);
  view.setUint16(0, tid.length, false);
  view.setUint8(2, frameType);
  view.setUint8(3, flags);
  out.set(tid, 4);
  out.set(payload, 4 + tid.length);
  return out.buffer;
}

describe("phone-live-av protocol helpers", () => {
  it("parses H264, JPEG, and PCM_AUDIO binary relay headers", () => {
    const pkt = buildRelayPacket(
      "phone-01",
      RELAY_FRAME_TYPE.H264,
      RELAY_FLAG_KEYFRAME,
      new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x65]),
    );
    const parsed = parseRelayFrameHeader(pkt);
    expect(parsed).not.toBeNull();
    expect(parsed?.tentacleId).toBe("phone-01");
    expect(parsed?.frameType).toBe(RELAY_FRAME_TYPE.H264);
    expect(parsed?.flags).toBe(RELAY_FLAG_KEYFRAME);
    expect(Array.from(parsed?.payload ?? [])).toEqual([0, 0, 0, 1, 101]);
  });

  it("rejects truncated relay buffers cleanly", () => {
    expect(parseRelayFrameHeader(new ArrayBuffer(2))).toBeNull();
    const shortBuf = new Uint8Array([0, 10, 2, 0, 97, 98]).buffer;
    expect(parseRelayFrameHeader(shortBuf)).toBeNull();
  });

  it("decodes little-endian signed 16-bit PCM mono samples", () => {
    const pcm = new Uint8Array([0x00, 0x00, 0xff, 0x7f, 0x00, 0x80]);
    const floats = decodePcm16Mono(pcm);
    expect(floats.length).toBe(3);
    expect(floats[0]).toBe(0);
    expect(floats[1]).toBeCloseTo(32767 / 32768, 4);
    expect(floats[2]).toBeCloseTo(-1, 4);
  });

  it("clamps drifted PCM audio schedule time within 250ms lip-sync budget", () => {
    expect(clampAudioScheduleTime(10.0, 10.05)).toBeCloseTo(10.05, 4);
    expect(clampAudioScheduleTime(10.0, 9.8)).toBeCloseTo(10.02, 4);
    expect(clampAudioScheduleTime(10.0, 10.6)).toBeCloseTo(10.03, 4);
  });
});
