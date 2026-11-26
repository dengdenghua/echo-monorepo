import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { resolveFrontendSource } from "@/test/resolve-source";

const browserSource = readFileSync(
  resolveFrontendSource("src/app/browser/page.tsx"),
  "utf8",
);
const workspaceSource = readFileSync(
  resolveFrontendSource("src/app/workspace/layout.tsx"),
  "utf8",
);
const stylesSource = readFileSync(
  resolveFrontendSource("src/styles/globals.css"),
  "utf8",
);

describe("shared persona theme scope", () => {
  it("uses the same persona theme contract in workspace and AI browser shells", () => {
    expect(workspaceSource).toContain(
      'className="persona-shell workspace-shell',
    );
    expect(workspaceSource).toContain("data-persona-theme={personaThemeId}");
    expect(browserSource).toMatch(/className=\{cn\(\s*"persona-shell browser-shell/);
    expect(browserSource).toContain("data-persona-theme={personaThemeId}");
    expect(browserSource).toContain(
      "workspacePresetForAgent(activeAgentId).themeId",
    );
    expect(stylesSource).toContain('.persona-shell[data-persona-theme="noah"]');
    expect(stylesSource).toContain(".dark .persona-shell[data-persona-theme]");
  });
});
