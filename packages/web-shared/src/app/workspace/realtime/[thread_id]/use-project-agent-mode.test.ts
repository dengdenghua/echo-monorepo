import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { DEFAULT_PRIMARY_AGENT_ID } from "@/core/agents/persona-policy";
import { parseDesignCapabilities } from "@/core/design/capabilities";
import { permissionRuntimeConfig } from "@/core/permissions";
import { DEFAULT_LOCAL_SETTINGS } from "@/core/settings/local";
import { buildOutboundMetadataContext } from "@/core/threads/outbound-context";

import { buildRealtimeStreamContext } from "./realtime-stream-context";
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
  it.each(["eve", "project"] as const)(
    "keeps the %s Computer Use trial aligned with workspace routing and permissions",
    (profile) => {
      const fixturePath = resolve(
        dirname(fileURLToPath(import.meta.url)),
        "../../../../../../echo-runtime/runtime/evals/computer_client_context.json",
      );
      const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as Record<
        "shared" | "eve" | "project",
        Record<string, unknown>
      >;
      const model = "unit-model";
      const settingsContext = {
        ...DEFAULT_LOCAL_SETTINGS.context,
        model_name: model,
      };
      const isProjectCodeMode = profile === "project";
      const projectWorkspacePath = isProjectCodeMode ? "E:/fixture" : "";
      const mode = runConversationMode({
        effectiveAgentId: DEFAULT_PRIMARY_AGENT_ID,
        routeMode: settingsContext.mode,
        isProjectCodeMode,
        projectWorkspacePath,
      });
      const rawContext = buildRealtimeStreamContext({
        ...mode,
        settingsContext,
        customInstructions: "",
        effectiveReasoningEffort: undefined,
        isProjectCodeMode,
        projectWorkspacePath,
        personalWorkspacePath: "",
        projectAgentMode: "develop",
        designCapabilities: parseDesignCapabilities(null),
        embeddedDesignChat: false,
        embeddedDesignContext: null,
        executionEnginePreference: "echo",
        selectedExecutionEngine: "echo",
        automationTarget: null,
        collaborationContext: {},
        isGroupConversation: false,
        privateConversation: false,
        mainPerspectiveAgentId: DEFAULT_PRIMARY_AGENT_ID,
        workLocation: { kind: "local" },
      });
      const permissionRuntime = permissionRuntimeConfig(
        settingsContext.permission_mode,
        settingsContext.network_access,
      );
      const { metadataContext, projectCwd } = buildOutboundMetadataContext({
        rawContext,
        model,
        budgetModel: model,
        modelControlPrincipal: "unit",
        composerMode: undefined,
        permissionRuntime,
      });
      expect(metadataContext).toMatchObject({
        ...fixture.shared,
        ...fixture[profile],
        model_name: model,
      });
      expect(metadataContext.workspace_path).toBe(
        projectWorkspacePath || undefined,
      );
      expect(projectCwd).toBe(projectWorkspacePath || undefined);
      expect(permissionRuntime.approvalPolicy).toBe("on-request");
      expect(permissionRuntime.sandboxPolicy).toEqual({
        type: "workspaceWrite",
        networkAccess: false,
      });
      if (!isProjectCodeMode) {
        expect(metadataContext.capability_mode).toBeUndefined();
        expect(metadataContext.mode_preset).toBeUndefined();
      }
    },
  );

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
