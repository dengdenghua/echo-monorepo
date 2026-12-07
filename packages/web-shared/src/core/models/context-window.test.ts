import { describe, expect, it } from "vitest";

import {
  resolveKeepRecentTurnsForWindow,
  resolveModelContextWindow,
} from "./context-window";
import type { Model } from "./types";

function model(id: string, contextWindow?: number): Model {
  return {
    id,
    name: id,
    model: id,
    display_name: id,
    context_window: contextWindow,
  };
}

describe("resolveModelContextWindow", () => {
  it("uses the explicit 1M setting returned by model configuration", () => {
    expect(resolveModelContextWindow(model("deepseek-v4-pro", 1_000_000))).toBe(
      1_000_000,
    );
  });

  it("infers modern windows instead of falling back to 128k everywhere", () => {
    expect(resolveModelContextWindow(model("gpt-6.2-astra"))).toBe(1_050_000);
    expect(resolveModelContextWindow(model("gpt-6.1-sol"))).toBe(500_000);
    expect(resolveModelContextWindow(model("gpt-4.1"))).toBe(1_000_000);
    expect(resolveModelContextWindow(model("gpt-5"))).toBe(400_000);
    expect(resolveModelContextWindow(model("glm-5"))).toBe(256_000);
    expect(resolveModelContextWindow(model("claude-sonnet-4-5"))).toBe(200_000);
  });

  it("keeps ordinary custom models at the safe default", () => {
    expect(resolveModelContextWindow(model("custom-model"))).toBe(128_000);
  });

  it("scales keep-recent turns with model context window", () => {
    expect(resolveKeepRecentTurnsForWindow(64_000)).toBe(6);
    expect(resolveKeepRecentTurnsForWindow(128_000)).toBe(8);
    expect(resolveKeepRecentTurnsForWindow(200_000)).toBe(12);
    expect(resolveKeepRecentTurnsForWindow(1_000_000)).toBe(16);
  });
});
