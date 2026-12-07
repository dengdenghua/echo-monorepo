import { describe, expect, it } from "vitest";

import { emptyConversation } from "./items";
import { reduce } from "./reducer";

describe("reducer thread/tokenUsage/updated", () => {
  it("merges throughput ticks without wiping engine context usage", () => {
    const withEngineContext = reduce(emptyConversation("th"), {
      method: "thread/tokenUsage/updated",
      params: {
        threadId: "th",
        tokenUsage: { last: { totalTokens: 32600 }, modelContextWindow: 258400 },
      },
    }).next;

    const afterThroughput = reduce(withEngineContext, {
      method: "thread/tokenUsage/updated",
      params: { threadId: "th", tokenUsage: { chars: 120, charsPerSec: 80 } },
    }).next;

    expect(afterThroughput.tokenUsage).toEqual({
      last: { totalTokens: 32600 },
      modelContextWindow: 258400,
      chars: 120,
      charsPerSec: 80,
    });
  });
});
