import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../../../../..");
const readShared = (rel: string) =>
  readFileSync(resolve(HERE, "../..", rel), "utf8");

const routerSource = [
  readFileSync(resolve(REPO_ROOT, "apps/echo-ai-web/src/router.tsx"), "utf8"),
  readShared("app/workspace/workspace-routes.tsx"),
].join("\n");
const browserSource = readShared("app/browser/page.tsx");
const switchSource = readShared(
  "components/workspace/workspace-surface-switch.tsx",
);
const routingSource = readShared("core/workspace/sidebar-routing.ts");

describe("AI browser mode ownership", () => {
  it("keeps the complete browser at the top level and previews in workbench", () => {
    expect(routerSource).not.toContain("function LegacyBrowserRedirect()");
    expect(routerSource).toContain(
      '<Route path="/browser" element={<TopBrowserPage />} />',
    );
    expect(routerSource).toContain('return <Navigate to="/browser" replace />');
    expect(switchSource).toContain("BROWSER_WORKSPACE_ROUTE");
    expect(switchSource).toMatch(
      /to:\s+inWorkbenchPresentation[\s\S]*:\s+BROWSER_WORKSPACE_ROUTE/,
    );
    expect(routingSource).toContain(
      'export const BROWSER_WORKSPACE_ROUTE = "/browser"',
    );
  });

  it("renders desktop browsing and retains thread-owned task previews", () => {
    expect(browserSource).toContain("function BrowserShell()");
    expect(browserSource).toContain("<BrowserShell />");
    expect(browserSource).toContain('WorkspaceSurfaceHeader active="browser"');
    expect(browserSource).toContain("<WebviewTab");
    expect(browserSource).toContain("tab.taskPreview ? (");
    expect(browserSource).toContain("threadId={tab.taskPreview.threadId}");
    expect(browserSource).toContain(
      "sharedSessionId={tab.taskPreview.sessionId}",
    );
  });
});
