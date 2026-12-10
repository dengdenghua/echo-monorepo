import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import {
  WORKBENCH_BUILTIN_APPS,
  clearWorkspaceWebShortcutsForScope,
  resetWorkspaceWebShortcutCache,
  setWorkspaceWebShortcut,
  useWorkspaceWebShortcuts,
  workspaceWebAppRoute,
  workspaceWebShortcutKey,
} from "./apps";

describe("built-in workbench apps", () => {
  it("ships Narrative Studio as a removable runtime plugin application", () => {
    expect(
      WORKBENCH_BUILTIN_APPS.find((app) => app.id === "narrative"),
    ).toEqual({
      id: "narrative",
      moduleId: "narrative",
      name: "叙事工坊",
      description: "角色、世界观、剧情分支与正典协作",
      workspaceRoute: "/workspace/narrative",
      launchUrl: "echo://workspace/narrative",
      icon: "narrative",
      delivery: "remote",
      cloudId: "workbench_narrative",
      packageId: "narrative_studio",
      runtimePlugin: "narrative_studio",
      presentation: "workbench",
      supportedPresentations: ["standalone", "workbench"],
    });
  });

  it("keeps the narrative icon and native browser mount wired", () => {
    const sharedSrc = resolve(__dirname, "../..");
    const browserHome = readFileSync(
      resolve(sharedSrc, "components/browser/browser-home.tsx"),
      "utf8",
    );
    const browserTab = readFileSync(
      resolve(sharedSrc, "components/browser/webview-tab.tsx"),
      "utf8",
    );
    // Every surface that draws a workbench app reads one shared icon map.
    const sidebar = readFileSync(
      resolve(sharedSrc, "components/workspace/module-icons.ts"),
      "utf8",
    );
    const hub = readFileSync(
      resolve(sharedSrc, "components/workspace/agents/hub-workbench-section.tsx"),
      "utf8",
    );

    expect(sidebar).toContain("narrative: BookOpenIcon");
    expect(browserHome).toContain("WORKBENCH_APP_ICONS[app.icon]");
    expect(hub).toContain("EchoEntityIcon");
    expect(hub).toContain("iconKey={app.icon}");
    expect(browserTab).toContain("<RemoteWorkbenchSurface");
    expect(browserTab).not.toContain(
      'import("@/app/workspace/narrative/page")',
    );
  });

  it("ships Automation (intelligence) as a built-in core app with native browser mount", () => {
    expect(
      WORKBENCH_BUILTIN_APPS.find((app) => app.id === "intelligence"),
    ).toEqual({
      id: "intelligence",
      moduleId: "intelligence",
      name: "自动化",
      description: "定时 Agent 任务、运行收件箱与情报订阅",
      workspaceRoute: "/workspace/intelligence?surface=chat",
      launchUrl: "echo://workspace/intelligence",
      icon: "intelligence",
      delivery: "core",
      presentation: "workbench",
      supportedPresentations: ["standalone", "workbench"],
    });

    const sharedSrc = resolve(__dirname, "../..");
    const browserTab = readFileSync(
      resolve(sharedSrc, "components/browser/webview-tab.tsx"),
      "utf8",
    );
    expect(browserTab).toContain(
      'intelligence: lazy(() => import("@/app/workspace/intelligence/page"))',
    );
  });
});

describe("workspace web shortcuts", () => {
  beforeEach(() => {
    localStorage.clear();
    resetWorkspaceWebShortcutCache();
  });

  it("pins, updates and removes a browser app for the workspace sidebar", () => {
    const { result } = renderHook(() => useWorkspaceWebShortcuts());

    act(() => {
      setWorkspaceWebShortcut(
        { name: "ChatGPT", url: "https://chatgpt.com/" },
        true,
      );
    });
    expect(result.current).toEqual([
      {
        id: "web:https://chatgpt.com/",
        name: "ChatGPT",
        url: "https://chatgpt.com/",
      },
    ]);

    act(() => {
      setWorkspaceWebShortcut(
        { name: "GPT", url: "https://chatgpt.com/" },
        true,
      );
    });
    expect(result.current).toHaveLength(1);
    expect(result.current[0]?.name).toBe("GPT");

    act(() => {
      setWorkspaceWebShortcut(
        { name: "GPT", url: "https://chatgpt.com/" },
        false,
      );
    });
    expect(result.current).toEqual([]);
  });

  it("keeps web shortcuts in disjoint account namespaces", () => {
    expect(workspaceWebShortcutKey("local:owner")).not.toBe(
      workspaceWebShortcutKey("local:reader"),
    );
    window.localStorage.setItem(
      workspaceWebShortcutKey("local:owner"),
      JSON.stringify([{ id: "web:x", name: "Owner", url: "https://x.test/" }]),
    );
    clearWorkspaceWebShortcutsForScope("local:reader");
    expect(
      window.localStorage.getItem(workspaceWebShortcutKey("local:owner")),
    ).not.toBeNull();
    clearWorkspaceWebShortcutsForScope("local:owner");
    expect(
      window.localStorage.getItem(workspaceWebShortcutKey("local:owner")),
    ).toBeNull();
  });

  it("rejects unsafe non-web targets", () => {
    const { result } = renderHook(() => useWorkspaceWebShortcuts());
    act(() => {
      setWorkspaceWebShortcut(
        { name: "Bad", url: "javascript:alert(1)" },
        true,
      );
    });
    expect(result.current).toEqual([]);
  });

  it("builds a workspace-local embedded app route", () => {
    expect(
      workspaceWebAppRoute({
        name: "ChatGPT",
        url: "https://chatgpt.com/?model=gpt-5",
      }),
    ).toBe(
      "/workspace/web-app?url=https%3A%2F%2Fchatgpt.com%2F%3Fmodel%3Dgpt-5&title=ChatGPT",
    );
  });
});
