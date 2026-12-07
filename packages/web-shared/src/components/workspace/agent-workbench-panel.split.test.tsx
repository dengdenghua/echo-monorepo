import { describe, expect, test } from "vitest";

import { __testing } from "./agent-workbench-panel";

const { avatarForRole, ROLE_AVATAR, DEFAULT_AVATAR } = __testing;

describe("avatarForRole", () => {
  test("maps known roles to emoji", () => {
    expect(avatarForRole("researcher")).toBe("🔍");
    expect(avatarForRole("critic")).toBe("🛡️");
    expect(avatarForRole("synthesizer")).toBe("✍️");
    expect(avatarForRole("architect")).toBe("🏗️");
    expect(avatarForRole("implementer")).toBe("🔧");
    expect(avatarForRole("debugger")).toBe("🐛");
  });

  test("is case insensitive + trims whitespace", () => {
    expect(avatarForRole("Researcher")).toBe("🔍");
    expect(avatarForRole("CRITIC")).toBe("🛡️");
    expect(avatarForRole("  synthesizer  ")).toBe("✍️");
  });

  test("falls back to echo mascot for unknown role", () => {
    expect(avatarForRole("unknown_role_x")).toBe(DEFAULT_AVATAR);
  });

  test("returns undefined for empty / null", () => {
    expect(avatarForRole("")).toBeUndefined();
    expect(avatarForRole(null)).toBeUndefined();
    expect(avatarForRole(undefined)).toBeUndefined();
  });

  test("default avatar is echo", () => {
    expect(DEFAULT_AVATAR).toBe("🤖");
  });

  test("ROLE_AVATAR has the canonical role keys", () => {
    const required = [
      "researcher",
      "critic",
      "synthesizer",
      "architect",
      "implementer",
      "debugger",
      "fact_checker",
    ];
    for (const role of required) {
      expect(ROLE_AVATAR).toHaveProperty(role);
    }
  });
});
