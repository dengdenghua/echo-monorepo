import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Model } from "@/core/models/types";
import { renderWithProviders } from "@/test/harness";

import { OnboardingGuide } from "./index";

const openSettings = vi.hoisted(() => vi.fn());
const addPulseTopic = vi.hoisted(() => vi.fn());
const engineState = vi.hoisted(() => ({
  engines: [] as Array<{ id: string; name: string; supported: boolean; state: string }>,
}));
const modelState = vi.hoisted(() => ({
  models: [] as Model[],
  isLoading: false,
}));

vi.mock("@/core/events/event-bus", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/core/events/event-bus")>()),
  emitOpenSettings: openSettings,
}));
vi.mock("@/core/models/hooks", () => ({
  useModels: () => ({
    models: modelState.models,
    isLoading: modelState.isLoading,
    error: null,
  }),
}));
vi.mock("@/core/engines/api", () => ({
  useEngines: () => ({
    data: { engines: engineState.engines },
  }),
}));
vi.mock("@/core/assistant/control", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/core/assistant/control")>()),
  useAddPulseTopic: () => ({
    isPending: false,
    mutate: addPulseTopic,
  }),
}));

describe("OnboardingGuide", () => {
  beforeEach(() => {
    localStorage.clear();
    modelState.models = [];
    modelState.isLoading = false;
    engineState.engines = [];
    addPulseTopic.mockReset();
  });

  afterEach(() => {
    openSettings.mockReset();
    localStorage.clear();
  });

  it("supports button and ArrowRight/ArrowLeft navigation and opens model settings on the last step", () => {
    renderWithProviders(<OnboardingGuide />, { locale: "zh-CN" });

    expect(screen.getByText("欢迎使用 ECHO AI")).toBeInTheDocument();
    expect(screen.queryByTestId("onboarding-open-model-settings")).toBeNull();

    // Advance via button click -> step 2
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    expect(screen.getByText("任务能力")).toBeInTheDocument();

    // Advance via keyboard ArrowRight -> step 3 -> step 4
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText("核心功能")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText("快捷提示")).toBeInTheDocument();

    // Step back via ArrowLeft then forward again
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByText("核心功能")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText("快捷提示")).toBeInTheDocument();

    // Last step offers direct model settings setup button
    const modelBtn = screen.getByTestId("onboarding-open-model-settings");
    fireEvent.click(modelBtn);
    expect(openSettings).toHaveBeenCalledWith("models");
    expect(screen.queryByText("快捷提示")).toBeNull();
  });

  it("surfaces live model readiness on step 1 and launches hero tasks from step 4", () => {
    const injectSpy = vi.fn();
    const handler = (e: Event) => {
      injectSpy((e as CustomEvent<{ text?: string }>).detail);
    };
    window.addEventListener("echo:inject-composer-images", handler);
    try {
      renderWithProviders(<OnboardingGuide />, { locale: "zh-CN" });

      const readiness = screen.getByTestId("onboarding-model-readiness");
      expect(readiness).toHaveTextContent("尚未配置模型");

      fireEvent.click(screen.getByTestId("onboarding-quick-model-setup"));
      expect(openSettings).toHaveBeenCalledWith("models");

      // Re-open by clearing completion flag to verify Step 4 hero task launchpad
      localStorage.clear();
      openSettings.mockReset();
    } finally {
      window.removeEventListener("echo:inject-composer-images", handler);
    }

    const injectSpy2 = vi.fn();
    const handler2 = (e: Event) => {
      injectSpy2((e as CustomEvent<{ text?: string }>).detail);
    };
    window.addEventListener("echo:inject-composer-images", handler2);
    try {
      modelState.models = [
        { id: "deepseek-chat", name: "deepseek-chat", display_name: "DeepSeek" },
      ];
      renderWithProviders(<OnboardingGuide />, { locale: "zh-CN" });
      expect(screen.getByTestId("onboarding-model-readiness")).toHaveTextContent(
        "模型已就绪",
      );
      expect(screen.queryByTestId("onboarding-quick-model-setup")).toBeNull();

      fireEvent.keyDown(window, { key: "ArrowRight" });
      fireEvent.keyDown(window, { key: "ArrowRight" });
      fireEvent.keyDown(window, { key: "ArrowRight" });

      expect(screen.getByTestId("onboarding-hero-tasks")).toBeInTheDocument();
      fireEvent.click(screen.getByTestId("onboarding-hero-task-refactor"));
      expect(injectSpy2).toHaveBeenCalledTimes(1);
      expect(injectSpy2.mock.calls[0]?.[0]?.text).toBeTruthy();
      expect(screen.queryByText("快捷提示")).toBeNull();
    } finally {
      window.removeEventListener("echo:inject-composer-images", handler2);
    }
  });

  it("shows detected local engines, toggles A/B workspace mode, and subscribes Echo Pulse presets", () => {
    engineState.engines = [
      { id: "codex", name: "Codex", supported: true, state: "ready" },
      { id: "antigravity", name: "Antigravity", supported: true, state: "update_available" },
    ];
    renderWithProviders(<OnboardingGuide />, { locale: "zh-CN" });

    // Local engines detected on Step 1 mark readiness as ready even without cloud models
    expect(screen.getByTestId("onboarding-model-readiness")).toHaveTextContent("模型已就绪");
    const detected = screen.getByTestId("onboarding-detected-engines");
    expect(detected).toHaveTextContent("已自动探测 2 个就绪本机引擎");
    expect(detected).toHaveTextContent("Codex");
    expect(detected).toHaveTextContent("Antigravity");

    // Choosing Personal Focus mode persists to echo:workspace-focus-view
    fireEvent.click(screen.getByTestId("onboarding-mode-personal"));
    expect(localStorage.getItem("echo:workspace-focus-view")).toBe("focus");
    expect(screen.getByTestId("onboarding-mode-personal")).toHaveAttribute("aria-pressed", "true");

    // Choosing Team Workbench restores full mode
    fireEvent.click(screen.getByTestId("onboarding-mode-team"));
    expect(localStorage.getItem("echo:workspace-focus-view")).toBeNull();

    // Advance to Step 4 and 1-click subscribe an Echo Pulse preset topic
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowRight" });

    const presetBtn = screen.getByTestId("onboarding-pulse-preset-ai-agent");
    fireEvent.click(presetBtn);
    expect(addPulseTopic).toHaveBeenCalledWith(
      expect.objectContaining({ label: "AI Agent 进展" }),
      expect.any(Object),
    );
    expect(presetBtn).toHaveAttribute("aria-pressed", "true");

    // Verify new starter tasks panel & companion quick-open flow on Step 3 & Step 4
    expect(screen.getByTestId("onboarding-starter-tasks")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByTestId("onboarding-companion-strip")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("onboarding-open-companion-qr"));
    expect(openSettings).toHaveBeenCalledWith("appearance");
  });
});
