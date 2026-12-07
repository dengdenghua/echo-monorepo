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

describe("echo-ai phone-live-av protocol helpers", () => {
  it("parses H264 and PCM_AUDIO binary relay headers", () => {
    const pkt = buildRelayPacket(
      "phone-01",
      RELAY_FRAME_TYPE.H264,
      RELAY_FLAG_KEYFRAME,
      new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x65]),
    );
    const parsed = parseRelayFrameHeader(pkt);
    expect(parsed?.tentacleId).toBe("phone-01");
    expect(parsed?.frameType).toBe(RELAY_FRAME_TYPE.H264);
    expect(parsed?.flags).toBe(RELAY_FLAG_KEYFRAME);
  });

  it("decodes signed 16-bit PCM mono samples and clamps drifted timestamps", () => {
    const pcm = new Uint8Array([0x00, 0x00, 0xff, 0x7f, 0x00, 0x80]);
    const floats = decodePcm16Mono(pcm);
    expect(floats[1]).toBeCloseTo(32767 / 32768, 4);
    expect(floats[2]).toBeCloseTo(-1, 4);
    expect(clampAudioScheduleTime(10.0, 10.6)).toBeCloseTo(10.03, 4);
  });
});
