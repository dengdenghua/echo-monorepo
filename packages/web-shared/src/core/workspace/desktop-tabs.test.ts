import { beforeEach, describe, expect, it } from "vitest";

import {
  clearUnpinnedDesktopTabs,
  closeDesktopTab,
  closeOtherDesktopTabs,
  detectFileBadgeKind,
  extractFileName,
  normalizeWebTabUrl,
  openDesktopTab,
  reorderDesktopTabs,
  resetDesktopDockTabsCache,
  resolveDockTabFromRoute,
  toggleDesktopTabPin,
  useDesktopDockTabs,
  workspaceFileTabRoute,
} from "./desktop-tabs";
import { renderHook, act } from "@testing-library/react";

describe("desktop-tabs store & file classifiers", () => {
  beforeEach(() => {
    localStorage.clear();
    resetDesktopDockTabsCache();
  });

  it("classifies file badge kinds cleanly across document, media, and code types", () => {
    expect(detectFileBadgeKind("季度汇报.PDF")).toBe("pdf");
    expect(detectFileBadgeKind("/docs/方案.docx")).toBe("word");
    expect(detectFileBadgeKind("budget.xlsx")).toBe("excel");
    expect(detectFileBadgeKind("deck.pptx")).toBe("ppt");
    expect(detectFileBadgeKind("README.md")).toBe("text");
    expect(detectFileBadgeKind("src/index.tsx")).toBe("code");
    expect(detectFileBadgeKind("photo.webp")).toBe("image");
    expect(detectFileBadgeKind("clip.mp4")).toBe("video");
    expect(detectFileBadgeKind("archive.bin")).toBe("generic");
    expect(extractFileName("C:\\work\\docs\\report.pdf")).toBe("report.pdf");
  });

  it("normalizes web tab URLs and rejects unsafe protocols", () => {
    expect(normalizeWebTabUrl("linear.app/team")).toBe(
      "https://linear.app/team",
    );
    expect(normalizeWebTabUrl("http://localhost:3000")).toBe(
      "http://localhost:3000/",
    );
    expect(normalizeWebTabUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeWebTabUrl("   ")).toBeNull();
  });

  it("resolves live file, web-app, and personal app dock tabs from routes", () => {
    const fileRoute = workspaceFileTabRoute({
      path: "docs/plan.docx",
      title: "方案.docx",
    });
    const fileTab = resolveDockTabFromRoute(
      "/workspace/file",
      fileRoute.split("?")[1] ? `?${fileRoute.split("?")[1]}` : "",
    );
    expect(fileTab).toMatchObject({
      id: "file:docs/plan.docx",
      kind: "file",
      title: "方案.docx",
      subtitle: "docs/plan.docx",
    });

    const webTab = resolveDockTabFromRoute(
      "/workspace/web-app",
      "?url=https%3A%2F%2Flinear.app%2Fteam&title=Linear",
      [
        {
          id: "web:https://linear.app/team",
          name: "Linear",
          url: "https://linear.app/team",
          logoUrl: "https://linear.app/favicon.ico",
        },
      ],
    );
    expect(webTab).toMatchObject({
      id: "web:https://linear.app/team",
      kind: "web",
      title: "Linear",
      subtitle: "linear.app",
      faviconUrl: "https://linear.app/favicon.ico",
    });

    const personalNames = new Map([["dep_1", "持仓复盘台"]]);
    const appTab = resolveDockTabFromRoute(
      "/workspace/workbench",
      "?app=dep_1",
      [],
      personalNames,
    );
    expect(appTab).toMatchObject({
      id: "app:dep_1",
      kind: "app",
      title: "持仓复盘台",
    });

    expect(
      resolveDockTabFromRoute("/workspace/workbench", "", [], personalNames),
    ).toBeNull();
    expect(
      resolveDockTabFromRoute("/workspace/mail", "", [], personalNames),
    ).toBeNull();
  });

  it("supports opening, pinning, clearing unpinned, and neighbor fallback on close", () => {
    const { result } = renderHook(() => useDesktopDockTabs());

    act(() => {
      openDesktopTab({
        id: "file:a.pdf",
        kind: "file",
        title: "a.pdf",
        to: "/workspace/file?path=a.pdf",
        subtitle: "a.pdf",
      });
      openDesktopTab({
        id: "web:https://example.com/",
        kind: "web",
        title: "Example",
        to: "/workspace/web-app?url=https%3A%2F%2Fexample.com%2F",
        subtitle: "example.com",
      });
    });
    expect(result.current).toHaveLength(2);

    act(() => {
      toggleDesktopTabPin("file:a.pdf");
      clearUnpinnedDesktopTabs();
    });
    expect(result.current.map((t) => t.id)).toEqual(["file:a.pdf"]);

    let nextRoute: string | null = "unset";
    act(() => {
      openDesktopTab({
        id: "file:b.xlsx",
        kind: "file",
        title: "b.xlsx",
        to: "/workspace/file?path=b.xlsx",
        subtitle: "b.xlsx",
      });
      nextRoute = closeDesktopTab("file:b.xlsx");
    });
    expect(nextRoute).toBe("/workspace/file?path=a.pdf");

    act(() => {
      nextRoute = closeDesktopTab("file:a.pdf");
    });
    expect(nextRoute).toBeNull();
    expect(result.current).toHaveLength(0);
  });

  it("reorders tabs, closes other tabs cleanly, and preserves threadId on file routes", () => {
    const route = workspaceFileTabRoute({
      path: "docs/plan.md",
      title: "plan.md",
      threadId: "thr_42",
    });
    expect(route).toBe("/workspace/file?path=docs%2Fplan.md&title=plan.md&threadId=thr_42");
    expect(
      resolveDockTabFromRoute("/workspace/file", `?${route.split("?")[1]}`),
    ).toMatchObject({
      id: "file:docs/plan.md",
      to: route,
    });

    const { result } = renderHook(() => useDesktopDockTabs());
    act(() => {
      openDesktopTab({
        id: "file:1.md",
        kind: "file",
        title: "1.md",
        to: "/workspace/file?path=1.md",
        subtitle: "1.md",
      });
      openDesktopTab({
        id: "file:2.docx",
        kind: "file",
        title: "2.docx",
        to: "/workspace/file?path=2.docx",
        subtitle: "2.docx",
      });
      openDesktopTab({
        id: "web:https://example.com/",
        kind: "web",
        title: "Example",
        to: "/workspace/web-app?url=https%3A%2F%2Fexample.com%2F",
        subtitle: "example.com",
      });
    });
    expect(result.current.map((t) => t.id)).toEqual([
      "file:1.md",
      "file:2.docx",
      "web:https://example.com/",
    ]);

    act(() => {
      reorderDesktopTabs("web:https://example.com/", "file:1.md");
    });
    expect(result.current.map((t) => t.id)).toEqual([
      "web:https://example.com/",
      "file:1.md",
      "file:2.docx",
    ]);

    act(() => {
      closeOtherDesktopTabs("file:1.md");
    });
    expect(result.current.map((t) => t.id)).toEqual(["file:1.md"]);
  });
});
