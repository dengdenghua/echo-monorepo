import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const readBrowserSource = (rel: string) => readFileSync(resolve(HERE, rel), "utf8");

const browserSource = readBrowserSource("page.tsx");
const urlBarSource = readBrowserSource("../../components/browser/url-bar.tsx");
const assistantSource = readBrowserSource(
  "../../components/browser/assistant-panel.tsx",
);
const surfaceSource = readBrowserSource(
  "../../components/browser/assistant-surface.tsx",
);
const homeSource = readBrowserSource("../../components/browser/browser-home.tsx");

describe("AI browser layout hierarchy", () => {
  it("places the web stage before the right-side AI workbench", () => {
    const contentStart = browserSource.indexOf(
      'className="flex min-h-0 flex-1 overflow-hidden"',
    );
    const contentEnd = browserSource.indexOf(
      "</div>\n        </div>",
      contentStart,
    );
    const content = browserSource.slice(contentStart, contentEnd);

    expect(content.indexOf("ref={stageRef}")).toBeLessThan(
      content.indexOf("state.copilotOpen"),
    );
    expect(surfaceSource).toContain("border-border-subtle");
    expect(surfaceSource).toContain('"border-l"');
    expect(assistantSource).toContain("dragRef.current.startX - ev.clientX");
    expect(assistantSource).toContain('className="absolute left-0');
  });

  it("keeps the primary toolbar compact and moves secondary actions into more", () => {
    expect(urlBarSource).toContain('className="flex h-12');
    expect(urlBarSource).toContain("canAttachScreenshot=");
    expect(urlBarSource).toContain("onGoHome={goHome}");
    expect(urlBarSource).toContain("<BrowserActionsMenu");

    const toolbarStart = urlBarSource.indexOf('className="flex h-12');
    const addressStart = urlBarSource.indexOf(
      "ref={addressBarRef}",
      toolbarStart,
    );
    const leadingControls = urlBarSource.slice(toolbarStart, addressStart);
    expect(leadingControls).not.toContain("attachScreenshotToNextComposer");
    expect(leadingControls).not.toContain("onClick={goHome}");
  });

  it("keeps desktop editing out of the default home surface", () => {
    expect(urlBarSource).toContain("canCustomizeHome=");
    expect(urlBarSource).toContain("BROWSER_EDIT_HOME_EVENT");
    expect(homeSource).toContain(
      "window.addEventListener(BROWSER_EDIT_HOME_EVENT, enterEditMode)",
    );

    expect(homeSource).not.toContain("{wt.editDesktop}");
    expect(homeSource).toContain("{wt.finishEditing}");
  });

  it("surfaces detected localhost previews beside recent visits", () => {
    expect(homeSource).toContain("detectLocalServices({ excludePorts })");
    expect(homeSource).toContain("{bp.localServices}");
    expect(homeSource).toContain("localServices.slice(0, 6).map");
    expect(homeSource).toContain("onClick={() => onOpen(service.url)}");
    expect(browserSource).toContain("isLocalPreviewUrl(activeTabUrl)");
    expect(browserSource).toContain('data-testid="local-preview-toolbar"');
    expect(browserSource).toContain("patchTab(activeTab.id, { device })");
    expect(browserSource).toContain("activeHandle?.reload()");
  });
});
