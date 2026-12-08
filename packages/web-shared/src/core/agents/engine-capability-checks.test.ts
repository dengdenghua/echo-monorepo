import { describe, expect, it } from "vitest";
import {
  engineVerificationLabel,
  parseCapabilityChecks,
  parseOptionalBoolean,
  summarizeEngineAccount,
} from "./engine-capability-checks";

describe("engine verification labels", () => {
  it("does not confuse configuration with a real call", () => {
    expect(engineVerificationLabel(undefined, "zh-CN")).toBe("配置就绪，尚无近期调用验证");
  });
  it("expires old evidence and rejects future timestamps", () => {
    const checks = { chat: { state: "verified" as const, checked_at: 1000 } };
    expect(engineVerificationLabel(checks, "zh-CN", 1001_000)).toBe("最近会话调用通过");
    expect(engineVerificationLabel(checks, "zh-CN", 1300_000)).toBe("配置就绪，尚无近期调用验证");
    expect(engineVerificationLabel(checks, "zh-CN", 999_000)).toBe("配置就绪，尚无近期调用验证");
  });
  it("reports failure as recent evidence with retry available", () => {
    expect(engineVerificationLabel({ chat: { state: "failed", checked_at: 1000 } }, "en-US", 1001_000))
      .toBe("Recent session call failed; retry available");
  });
  it("speaks Japanese and Korean too", () => {
    expect(engineVerificationLabel(undefined, "ja-JP")).toBe("設定済み。最近の呼び出し検証はまだありません");
    expect(engineVerificationLabel(undefined, "ko-KR")).toBe("구성 완료, 최근 호출 검증 없음");
  });
});

describe("parseCapabilityChecks", () => {
  it("keeps valid entries and drops unknown states", () => {
    expect(
      parseCapabilityChecks({
        chat: { state: "verified", model: "m", checked_at: 1 },
        tools: { state: "bogus" },
        web_search: "nope",
      }),
    ).toEqual({ chat: { state: "verified", model: "m", checked_at: 1 } });
  });

  it("returns undefined for empty or malformed payloads", () => {
    expect(parseCapabilityChecks(null)).toBeUndefined();
    expect(parseCapabilityChecks({ tools: { state: "x" } })).toBeUndefined();
  });
});

describe("parseOptionalBoolean", () => {
  it("only trusts real booleans", () => {
    expect(parseOptionalBoolean(true)).toBe(true);
    expect(parseOptionalBoolean(false)).toBe(false);
    expect(parseOptionalBoolean("true")).toBeNull();
    expect(parseOptionalBoolean(undefined)).toBeNull();
  });
});

describe("summarizeEngineAccount", () => {
  it.each([
    [undefined, true, "loading"],
    [undefined, false, "not_installed"],
    [{ available: false }, false, "not_installed"],
    [
      {
        available: true,
        authenticated: false,
        capability_checks: { chat: { state: "verified" as const } },
      },
      false,
      "verified",
    ],
    [{ available: true, authenticated: true }, false, "signed_in"],
    [{ available: true, authenticated: false }, false, "not_signed_in"],
    [{ available: true, authenticated: null }, false, "ready"],
  ])("%j pending=%s -> %s", (status, pending, expected) => {
    expect(summarizeEngineAccount(status, pending)).toBe(expected);
  });
});
