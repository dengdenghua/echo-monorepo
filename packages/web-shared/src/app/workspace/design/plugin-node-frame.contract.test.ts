import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "plugin-node-frame.tsx"),
  "utf8",
);

describe("plugin node frame contract", () => {
  it("scopes child state requests to the parent-selected capability", () => {
    expect(source).toContain('event.origin !== "null"');
    expect(source).toContain("event.source !== target");
    expect(source).toContain("encodeURIComponent(projectId)");
    expect(source).toContain("encodeURIComponent(nodeId)");
    expect(source).toContain("plugin_id: pluginId");
    expect(source).toContain('sandbox="allow-scripts allow-downloads"');
    expect(source).not.toContain("allow-same-origin");
  });

  it("supports revisioned get, set and delete without exposing auth", () => {
    expect(source).toContain('action: "get" | "set" | "delete"');
    expect(source).toContain("expected_revision");
    expect(source).toContain("echo.plugin-state.response");
    expect(source).not.toContain("Authorization:");
  });
});
