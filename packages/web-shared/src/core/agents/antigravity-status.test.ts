import { describe, expect, it } from "vitest";

import {
  parseAntigravityModels,
  parseAntigravityStatus,
} from "./antigravity-status";

describe("antigravity-status parsers", () => {
  it("parses status payloads safely and rejects invalid shapes", () => {
    expect(parseAntigravityStatus(null)).toEqual({
      available: false,
      reason: "invalid response",
    });

    expect(
      parseAntigravityStatus({
        available: true,
        reason: null,
        auth_hint: "configured",
        authenticated: true,
        login_launch_supported: true,
        capability_checks: {
          chat: { state: "verified", model: "gemini-4-neon", checked_at: 42 },
          unknown: { state: "verified" },
        },
      }),
    ).toEqual({
      available: true,
      reason: null,
      auth_hint: "configured",
      account: null,
      authenticated: true,
      login_launch_supported: true,
      capability_checks: {
        chat: { state: "verified", model: "gemini-4-neon", checked_at: 42 },
      },
    });
  });

  it("keeps an account email and rejects non-string account values", () => {
    const email = "operator@example.test";
    expect(parseAntigravityStatus({ account: email }).account).toBe(email);
    for (const account of [null, false, 42, [email], { email }]) {
      expect(parseAntigravityStatus({ account }).account).toBeNull();
    }
  });

  it("parses model lists, display names, capabilities, and controls", () => {
    expect(parseAntigravityModels("bad")).toEqual({ models: [] });

    expect(
      parseAntigravityModels({
        models: ["gemini-4-neon", 123, "gemini-3.8-flash"],
        controls: { effort: true, autocompact: false },
        model_capabilities: {
          "gemini-4-neon": {
            display_name: "Gemini 4 Neon",
            context_window: 512000,
            reasoning_efforts: ["low", "medium", "high", "xhigh", 99],
            default_reasoning_effort: "medium",
          },
          "gemini-3.8-flash": {
            display_name: "Gemini 3.8 Flash",
            context_window: -1,
            reasoning_efforts: "invalid",
          },
        },
      }),
    ).toEqual({
      models: ["gemini-4-neon", "gemini-3.8-flash"],
      controls: { effort: true, autocompact: false },
      model_capabilities: {
        "gemini-4-neon": {
          display_name: "Gemini 4 Neon",
          context_window: 512000,
          context_source: "engine_input",
          reasoning_efforts: ["low", "medium", "high", "xhigh"],
          default_reasoning_effort: "medium",
        },
        "gemini-3.8-flash": {
          display_name: "Gemini 3.8 Flash",
          context_window: undefined,
          context_source: "engine_input",
          reasoning_efforts: [],
          default_reasoning_effort: undefined,
        },
      },
    });
  });
});
