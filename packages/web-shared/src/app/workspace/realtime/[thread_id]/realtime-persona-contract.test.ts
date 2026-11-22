import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const realtimeDir = dirname(fileURLToPath(import.meta.url));
const pageSource = readFileSync(
  join(realtimeDir, "page.tsx"),
  "utf8",
);

describe("fresh realtime persona contract", () => {
  it("does not let temporary /new thread metadata override the requested persona", () => {
    const start = pageSource.indexOf("const effectiveAgentId =");
    const end = pageSource.indexOf("// A bound project owns", start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);

    const resolver = pageSource.slice(start, end);
    expect(resolver).toContain("isNewThread");
    expect(resolver).toContain("? activeAgentId");
    expect(resolver.indexOf("? activeAgentId")).toBeLessThan(
      resolver.indexOf("resolvedThreadOwnerAgentId"),
    );
  });
});
