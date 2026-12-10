import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));

const browserSource = readFileSync(resolve(HERE, "page.tsx"), "utf8");
const workspaceSource = readFileSync(
  resolve(HERE, "../workspace/layout.tsx"),
  "utf8",
);
const stylesSource = readFileSync(
  resolve(HERE, "../../styles/globals.css"),
  "utf8",
);

describe("shared persona theme scope", () => {
  it("uses the same persona theme contract in workspace and AI browser shells", () => {
    expect(workspaceSource).toMatch(
      /className=\{cn\(\s*"persona-shell workspace-shell/,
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
