import { describe, expect, it } from "vitest";
import {
  parseCodeBuddyModels,
  parseCodeBuddyStatus,
} from "./codebuddy-status";

describe("parseCodeBuddyStatus", () => {
  it("parses a ready status with observations", () => {
    const parsed = parseCodeBuddyStatus({
      available: true,
      reason_code: null,
      reason: null,
      authentication: "cli_managed",
      capability_checks: {
        chat: {
          state: "verified",
          model: "codebuddy/auto",
          checked_at: 1234.5,
        },
        web_search: { state: "untested" },
        tools: { state: "bogus" },
      },
    });
    expect(parsed.available).toBe(true);
    expect(parsed.reason).toBeNull();
    expect(parsed.capability_checks?.chat).toEqual({
      state: "verified",
      model: "codebuddy/auto",
      checked_at: 1234.5,
    });
    expect(parsed.capability_checks?.web_search).toEqual({
      state: "untested",
    });
    // Invalid states are dropped rather than trusted.
    expect(parsed.capability_checks?.tools).toBeUndefined();
  });

  it("parses the not-installed failure shape", () => {
    const parsed = parseCodeBuddyStatus({
      available: false,
      reason_code: "not_installed",
      reason: "请先安装 CodeBuddy CLI",
    });
    expect(parsed.available).toBe(false);
    expect(parsed.reason).toBe("请先安装 CodeBuddy CLI");
    expect(parsed.capability_checks).toBeUndefined();
  });

  it("treats non-boolean available as false", () => {
    expect(parseCodeBuddyStatus({ available: "yes" }).available).toBe(false);
    expect(parseCodeBuddyStatus(null).available).toBe(false);
    expect(parseCodeBuddyStatus(undefined).reason).toBe("invalid response");
  });

  it("parses ACP account fields and drops unknown secret keys", () => {
    const parsed = parseCodeBuddyStatus({
      available: true,
      login_launch_supported: true,
      terminal_fallback_supported: true,
      login_flow: "acp",
      authenticated: true,
      account: {
        user_id: "u-1",
        user_name: "Alice",
        user_nickname: "阿狸",
        enterprise_id: null,
        enterprise_name: "Tencent",
        enterprise: null,
        auth_type: "personal",
        token: "secret-token",
        accessToken: "secret-access",
      },
      auth_methods: [{ id: "internal", name: "Login with WeChat" }],
      login_pending: false,
      login_id: null,
      login_method: null,
      auth_url: "https://copilot.tencent.com/login?state=abc",
      login_error: null,
    });
    expect(parsed.authenticated).toBe(true);
    expect(parsed.login_flow).toBe("acp");
    expect(parsed.terminal_fallback_supported).toBe(true);
    expect(parsed.auth_url).toBe("https://copilot.tencent.com/login?state=abc");
    expect(parseCodeBuddyStatus({ available: true, auth_url: "javascript:alert(1)" }).auth_url).toBeNull();
    expect(parsed.account).toEqual({
      user_id: "u-1",
      user_name: "Alice",
      user_nickname: "阿狸",
      enterprise_id: null,
      enterprise_name: "Tencent",
      enterprise: null,
      auth_type: "personal",
    });
    expect("token" in (parsed.account ?? {})).toBe(false);
    expect(parsed.auth_methods).toEqual([
      { id: "internal", name: "Login with WeChat" },
    ]);
  });

  it("keeps reason as null when the field is missing", () => {
    expect(parseCodeBuddyStatus({ available: true }).reason).toBeNull();
  });
});

describe("parseCodeBuddyModels", () => {
  it("keeps string model ids only", () => {
    const parsed = parseCodeBuddyModels({
      models: ["auto", 42, "codebuddy/big", null],
    });
    expect(parsed.models).toEqual(["auto", "codebuddy/big"]);
  });

  it("returns an empty list for malformed payloads", () => {
    expect(parseCodeBuddyModels(null).models).toEqual([]);
    expect(parseCodeBuddyModels({ models: "auto" }).models).toEqual([]);
    expect(parseCodeBuddyModels({}).models).toEqual([]);
  });
});
