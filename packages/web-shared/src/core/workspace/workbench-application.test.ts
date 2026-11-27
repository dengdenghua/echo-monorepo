import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import {
  clearRecentWorkbenchItems,
  isWorkbenchApplication,
  readLastWorkbenchRoute,
  readWorkbenchSidebarOpen,
  recordRecentWorkbenchItem,
  resetLastWorkbenchRouteCache,
  resetRecentWorkbenchCache,
  resolveActiveWorkbenchTarget,
  saveLastWorkbenchRoute,
  saveWorkbenchSidebarOpen,
  useLastWorkbenchRoute,
  useRecentWorkbenchItems,
  workbenchPersonalAppRoute,
} from "./workbench-application";

describe("isWorkbenchApplication", () => {
  it("matches workbench home and all unified business/web app routes", () => {
    expect(isWorkbenchApplication("/workspace/workbench")).toBe(true);
    expect(isWorkbenchApplication("/workspace/workbench/sub")).toBe(true);
    expect(isWorkbenchApplication("/workspace/projects")).toBe(true);
    expect(isWorkbenchApplication("/workspace/paper-trading")).toBe(true);
    expect(isWorkbenchApplication("/workspace/design")).toBe(true);
    expect(isWorkbenchApplication("/workspace/narrative")).toBe(true);
    expect(isWorkbenchApplication("/workspace/intelligence")).toBe(true);
    expect(isWorkbenchApplication("/workspace/evolution")).toBe(true);
    expect(isWorkbenchApplication("/workspace/community")).toBe(true);
    expect(isWorkbenchApplication("/workspace/mail")).toBe(true);
    expect(isWorkbenchApplication("/workspace/web-app")).toBe(true);
  });

  it("does not match independent top-level surfaces", () => {
    expect(isWorkbenchApplication("/workspace/realtime/new")).toBe(false);
    expect(isWorkbenchApplication("/workspace/storage")).toBe(false);
    expect(isWorkbenchApplication("/workspace/knowledge")).toBe(false);
    expect(isWorkbenchApplication("/workspace/agents")).toBe(false);
    expect(isWorkbenchApplication("/workspace/organizations")).toBe(false);
  });
});

describe("resolveActiveWorkbenchTarget", () => {
  it("distinguishes home, personal apps, web apps, and builtin apps", () => {
    expect(resolveActiveWorkbenchTarget("/workspace/workbench", "")).toEqual({
      kind: "home",
    });
    expect(
      resolveActiveWorkbenchTarget("/workspace/workbench", "?app=dep_123"),
    ).toEqual({
      kind: "personal",
      id: "dep_123",
    });
    expect(
      resolveActiveWorkbenchTarget(
        "/workspace/web-app",
        "?url=https%3A%2F%2Fexample.com&title=Example",
      ),
    ).toEqual({
      kind: "web",
      url: "https://example.com",
      title: "Example",
    });
    const trading = resolveActiveWorkbenchTarget(
      "/workspace/paper-trading",
      "",
    );
    expect(trading.kind).toBe("builtin");
    if (trading.kind === "builtin") {
      expect(trading.app.id).toBe("paper-trading");
    }
  });

  it("builds stable personal app routes", () => {
    expect(workbenchPersonalAppRoute("dep/abc")).toBe(
      "/workspace/workbench?app=dep%2Fabc",
    );
  });
});

describe("workbench sidebar preference and recent history", () => {
  beforeEach(() => {
    localStorage.clear();
    resetRecentWorkbenchCache();
  });

  it("persists collapsed and expanded sidebar states", () => {
    expect(readWorkbenchSidebarOpen()).toBe(true);
    saveWorkbenchSidebarOpen(false);
    expect(readWorkbenchSidebarOpen()).toBe(false);
    saveWorkbenchSidebarOpen(true);
    expect(readWorkbenchSidebarOpen()).toBe(true);
  });

  it("deduplicates, caps at six items, and clears recent records", () => {
    const { result } = renderHook(() => useRecentWorkbenchItems());
    expect(result.current).toEqual([]);

    act(() => {
      for (let i = 1; i <= 8; i++) {
        recordRecentWorkbenchItem({
          key: `item:${i}`,
          kind: "builtin",
          label: `App ${i}`,
          to: `/workspace/app-${i}`,
        });
      }
      recordRecentWorkbenchItem({
        key: "item:3",
        kind: "builtin",
        label: "App 3",
        to: "/workspace/app-3",
      });
    });

    expect(result.current).toHaveLength(6);
    expect(result.current[0]?.key).toBe("item:3");
    expect(result.current.map((item) => item.key)).toEqual([
      "item:3",
      "item:8",
      "item:7",
      "item:6",
      "item:5",
      "item:4",
    ]);

    act(() => {
      clearRecentWorkbenchItems();
    });
    expect(result.current).toEqual([]);
  });

  it("remembers the last visited Workbench route while ignoring /workspace/web-app", () => {
    resetLastWorkbenchRouteCache();
    expect(readLastWorkbenchRoute()).toBe("/workspace/workbench");

    const { result } = renderHook(() => useLastWorkbenchRoute());
    expect(result.current).toBe("/workspace/workbench");

    act(() => {
      saveLastWorkbenchRoute("/workspace/evolution?section=overview");
    });
    expect(readLastWorkbenchRoute()).toBe("/workspace/evolution?section=overview");
    expect(result.current).toBe("/workspace/evolution?section=overview");

    // Web apps live in the lower dock, so visiting one must not overwrite last Workbench route
    act(() => {
      saveLastWorkbenchRoute("/workspace/web-app?url=https%3A%2F%2Flinear.app");
    });
    expect(readLastWorkbenchRoute()).toBe("/workspace/evolution?section=overview");

    // Non-workbench routes are also ignored
    act(() => {
      saveLastWorkbenchRoute("/workspace/storage");
    });
    expect(readLastWorkbenchRoute()).toBe("/workspace/evolution?section=overview");
  });
});
