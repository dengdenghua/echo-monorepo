import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Brand rule: English eyebrows and telemetry are uppercase and tracked;
 * Chinese is never letter-spaced (BRAND.md 字体). Workbench text is
 * translated, so a tracked label renders as spaced-out Chinese in the zh UI
 * (运 营 闭 环). Tracking stays only on labels that are Latin in every locale.
 *
 * Ratchet: a new tracked label anywhere in the workbench fails here. If it
 * really is Latin-only (an ID, a code, an English eyebrow), add it below.
 */
const ROOTS = [
  "src/components/workspace",
  "src/app/workspace",
  "src/components/store",
  "../../packages/web-shared/src/components/workspace",
  "../../packages/web-shared/src/app/workspace",
  "../../packages/web-shared/src/components/ui",
  "../../packages/web-shared/src/components/store",
  "../../packages/web-shared/src/components/ai-elements",
];

const TRACKING =
  /\btracking-(?:eyebrow|caps|wide|wider|widest|\[0?\.\d+em\])(?=[\s"'`\]]|$)/g;

/** Latin-only tracked labels, per file. */
const LATIN_ONLY: Record<string, number> = {
  "../../packages/web-shared/src/app/workspace/agents/new/page.tsx": 1,
  "../../packages/web-shared/src/app/workspace/design/design-comfyui-workflows.tsx": 1,
  "../../packages/web-shared/src/app/workspace/narrative/page.tsx": 1,
  "../../packages/web-shared/src/app/workspace/observability/hemolymph-panel.tsx": 1,
  "../../packages/web-shared/src/app/workspace/observability/observability-ui.tsx": 2,
  "../../packages/web-shared/src/app/workspace/observability/swarm-panel.tsx": 1,
  "../../packages/web-shared/src/app/workspace/reflex/gepa-convergence-chart.tsx": 1,
  "../../packages/web-shared/src/app/workspace/reflex/gepa-rows.tsx": 1,
  "../../packages/web-shared/src/app/workspace/reflex/page.tsx": 1,
  "../../packages/web-shared/src/app/workspace/reflex/variant-performance-panel.tsx": 1,
  "../../packages/web-shared/src/components/ui/command.tsx": 1,
  "../../packages/web-shared/src/components/ui/dropdown-menu.tsx": 1,
  "../../packages/web-shared/src/components/ui/number-ticker.tsx": 1,
  "../../packages/web-shared/src/components/workspace/a2a-agent-info.tsx": 4,
  "../../packages/web-shared/src/components/workspace/a2a-agent-tasks.tsx": 1,
  "../../packages/web-shared/src/components/workspace/a2a-agents-panel.tsx": 1,
  "../../packages/web-shared/src/components/workspace/agent-operator/index.tsx": 1,
  "../../packages/web-shared/src/components/workspace/agent-operator/operator-primitives.tsx": 1,
  "../../packages/web-shared/src/components/workspace/agents/agent-core-visual.tsx": 8,
  "../../packages/web-shared/src/components/workspace/agents/arms-editor-permissions-tab.tsx": 4,
  "../../packages/web-shared/src/components/workspace/agents/arms-editor.tsx": 3,
  "../../packages/web-shared/src/components/workspace/browser-preview-action-log.tsx": 1,
  "../../packages/web-shared/src/components/workspace/chats-drawer.tsx": 2,
  "../../packages/web-shared/src/components/workspace/coder-account-panels.tsx": 3,
  "../../packages/web-shared/src/components/workspace/evolution-control-panel/index.tsx": 1,
  "../../packages/web-shared/src/components/workspace/evolution-control-panel/protocol-drift-section.tsx": 2,
  "../../packages/web-shared/src/components/workspace/evolution-control-panel/ui.tsx": 1,
  "../../packages/web-shared/src/components/workspace/file-tree.tsx": 1,
  "../../packages/web-shared/src/components/workspace/gene-lock-badge.tsx": 1,
  "../../packages/web-shared/src/components/workspace/intelligence-panel.tsx": 1,
  "../../packages/web-shared/src/components/workspace/live-tool-timeline.tsx": 1,
  "../../packages/web-shared/src/components/workspace/mention-autocomplete.tsx": 1,
  "../../packages/web-shared/src/components/workspace/messages/message-output-summary.tsx": 1,
  "../../packages/web-shared/src/components/workspace/messages/parallel-subtasks-grid.tsx": 1,
  "../../packages/web-shared/src/components/workspace/run-review-panel.tsx": 5,
  "../../packages/web-shared/src/components/workspace/workdir-local-sections.tsx": 2,
  "../../packages/web-shared/src/components/workspace/workdir-remote-panel.tsx": 1,
  "../../packages/web-shared/src/components/workspace/workspace-switcher.tsx": 1,
};

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("Chinese is never letter-spaced in the workbench", () => {
  it("keeps tracking only on Latin-only labels", () => {
    const found: Record<string, number> = {};
    for (const root of ROOTS) {
      for (const file of sourceFiles(join(process.cwd(), root))) {
        const count = readFileSync(file, "utf8").match(TRACKING)?.length ?? 0;
        if (count > 0) {
          found[relative(process.cwd(), file).replaceAll("\\", "/")] = count;
        }
      }
    }
    expect(found).toEqual(LATIN_ONLY);
  });
});
