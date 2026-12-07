import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useConversationMode } from "./use-project-agent-mode";
import type {
  RealtimeSettings,
  RealtimeSettingsSetter,
} from "./realtime-page-types";
import { useComposerSettingsHandlers } from "./use-realtime-submit";

vi.mock("@/core/i18n/hooks", () => ({
  useI18n: () => ({ locale: "zh-CN" }),
}));

function runConversationMode(
  overrides: Partial<Parameters<typeof useConversationMode>[0]> = {},
) {
  const defaults: Parameters<typeof useConversationMode>[0] = {
    isProjectCodeMode: false,
    projectWorkspacePath: "",
    projectDetection: null,
    projectAgentMode: "develop",
    groupTaskStrategy: "auto",
    effectiveAgentId: "general",
    isEchoAssistant: false,
    routeMode: undefined,
    isAgentRoute: false,
    isRealtimeRoute: true,
    collaborationEnabled: false,
  };
  return renderHook(() => useConversationMode({ ...defaults, ...overrides }))
    .result.current;
}

describe("useConversationMode", () => {
  it("preserves explicit chat, flash, and thinking route modes instead of degrading to react or code", () => {
    for (const mode of ["chat", "flash", "thinking"] as const) {
      const result = runConversationMode({ routeMode: mode });
      expect(result.effectiveMode).toBe(mode);
      expect(result.streamMode).toBe(mode);
      expect(result.isCodingWorkspaceMode).toBe(false);
    }
  });

  it("keeps echo assistant in chat, default general realtime in code, named agents in react, and deep in deep", () => {
    expect(
      runConversationMode({ isEchoAssistant: true, effectiveAgentId: "echo" })
        .effectiveMode,
    ).toBe("chat");
    expect(runConversationMode().effectiveMode).toBe("code");
    expect(
      runConversationMode({ isProjectCodeMode: true, routeMode: "chat" })
        .effectiveMode,
    ).toBe("code");
    expect(
      runConversationMode({ effectiveAgentId: "researcher" }).effectiveMode,
    ).toBe("react");
    expect(
      runConversationMode({ effectiveAgentId: "researcher", routeMode: "deep" })
        .effectiveMode,
    ).toBe("deep");
  });
});

describe("useComposerSettingsHandlers", () => {
  it("allows in-place mode switching between code, chat, flash, and deep on realtime routes", () => {
    let context: RealtimeSettings["context"] = { mode: "code" };
    const setSettings = vi.fn((_key: "context", next: unknown) => {
      context = next as RealtimeSettings["context"];
    }) as unknown as RealtimeSettingsSetter;
    const navigate = vi.fn();

    const { result, rerender } = renderHook(
      ({ effectiveMode }: { effectiveMode: "code" | "chat" | "flash" | "deep" }) =>
        useComposerSettingsHandlers({
          settings: { context } as RealtimeSettings,
          setSettings,
          effectiveMode,
          isAgentRoute: false,
          isCodingWorkspaceMode: effectiveMode === "code",
          navigate,
          newThreadRouteForMode: (mode) => `/agents/${mode}`,
        }),
      { initialProps: { effectiveMode: "code" as const } },
    );

    act(() => result.current.handleModeChange("chat"));
    expect(context.mode).toBe("chat");
    expect(navigate).not.toHaveBeenCalled();

    rerender({ effectiveMode: "chat" });
    act(() => result.current.handleModeChange("flash"));
    expect(context.mode).toBe("flash");
    expect(navigate).not.toHaveBeenCalled();

    rerender({ effectiveMode: "flash" });
    act(() => result.current.handleModeChange("code"));
    expect(context.mode).toBe("code");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("navigates when switching modes from an agent route", () => {
    const setSettings = vi.fn() as unknown as RealtimeSettingsSetter;
    const navigate = vi.fn();
    const { result } = renderHook(() =>
      useComposerSettingsHandlers({
        settings: { context: {} } as RealtimeSettings,
        setSettings,
        effectiveMode: "react",
        isAgentRoute: true,
        isCodingWorkspaceMode: false,
        navigate,
        newThreadRouteForMode: (mode, prompt) =>
          `/workspace/realtime/new?mode=${mode}&prompt=${prompt ?? ""}`,
      }),
    );

    act(() => result.current.handleModeChange("chat", "hello"));
    expect(navigate).toHaveBeenCalledWith(
      "/workspace/realtime/new?mode=chat&prompt=hello",
      { replace: false },
    );
  });
});
