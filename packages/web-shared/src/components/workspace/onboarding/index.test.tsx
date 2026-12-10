import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { OnboardingGuide } from "./index";

const openSettings = vi.hoisted(() => vi.fn());

vi.mock("@/core/events/event-bus", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/core/events/event-bus")>()),
  emitOpenSettings: openSettings,
}));

describe("OnboardingGuide", () => {
  beforeEach(() => {
    localStorage.clear();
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
});
