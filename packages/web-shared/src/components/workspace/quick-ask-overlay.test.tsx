import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { OPEN_QUICK_ASK_EVENT, QuickAskOverlay } from "./quick-ask-overlay";

const copilotMocks = vi.hoisted(() => ({
  fetchStatus: vi.fn(),
  steer: vi.fn(),
  takeover: vi.fn(),
  clearAnnotations: vi.fn(),
}));

vi.mock("@/core/computer/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/core/computer/api")>();
  return {
    ...actual,
    fetchComputerCopilotStatus: (...args: unknown[]) => copilotMocks.fetchStatus(...args),
    sendComputerCopilotSteer: (...args: unknown[]) => copilotMocks.steer(...args),
    triggerComputerCopilotTakeover: (...args: unknown[]) => copilotMocks.takeover(...args),
    clearComputerAnnotations: (...args: unknown[]) => copilotMocks.clearAnnotations(...args),
  };
});

describe("QuickAskOverlay", () => {
  beforeEach(() => {
    copilotMocks.fetchStatus.mockReset();
    copilotMocks.fetchStatus.mockResolvedValue({ ok: true, active_run: null, active_count: 0 });
    copilotMocks.steer.mockReset();
    copilotMocks.takeover.mockReset();
    copilotMocks.clearAnnotations.mockReset();
  });
  it("opens via Alt+Space or custom event and closes on Escape", () => {
    renderWithProviders(<QuickAskOverlay />, { locale: "en-US" });
    expect(screen.queryByTestId("quick-ask-overlay")).toBeNull();

    fireEvent.keyDown(window, { altKey: true, code: "Space" });
    expect(screen.getByTestId("quick-ask-overlay")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("quick-ask-overlay")).toBeNull();

    act(() => {
      window.dispatchEvent(
        new CustomEvent(OPEN_QUICK_ASK_EVENT, {
          detail: { text: "Selected text" },
        }),
      );
    });
    expect(screen.getByText("Selected text")).toBeInTheDocument();
  });

  it("opens Split Compare with the typed Quick-Ask prompt", () => {
    const compareListener = vi.fn();
    window.addEventListener("echo:open-split-compare", compareListener);

    renderWithProviders(<QuickAskOverlay />, { locale: "en-US" });
    act(() => {
      window.dispatchEvent(new CustomEvent(OPEN_QUICK_ASK_EVENT));
    });

    fireEvent.change(screen.getByTestId("quick-ask-input"), {
      target: { value: "Compare Rust vs Go" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Split Compare/i }));

    expect(compareListener).toHaveBeenCalledOnce();
    const evt = compareListener.mock.calls[0]?.[0] as CustomEvent<{
      prompt?: string;
    }>;
    expect(evt.detail?.prompt).toBe("Compare Rust vs Go");
    window.removeEventListener("echo:open-split-compare", compareListener);
  });

  it("keeps a rejected live correction in the editor instead of sending it to chat", async () => {
    copilotMocks.fetchStatus.mockResolvedValue({
      ok: true, active_run: { run_id: "retired", goal: "Export table" },
    });
    copilotMocks.steer.mockResolvedValue({ ok: false, accepted: false, reason: "stale_run" });
    renderWithProviders(<QuickAskOverlay />, { locale: "zh-CN" });
    fireEvent.keyDown(window, { ctrlKey: true, code: "Space" });
    await screen.findByTestId("quick-ask-active-run");
    const editor = screen.getByTestId("quick-ask-input");
    fireEvent.change(editor, { target: { value: "导出之前先停下" } });
    await act(async () => {
      fireEvent.keyDown(editor, { key: "Enter" });
    });
    expect(copilotMocks.steer).toHaveBeenCalledWith("导出之前先停下", {
      runId: "retired", source: "text",
    });
    expect(screen.getByTestId("quick-ask-input")).toHaveValue("导出之前先停下");
    expect(editor).not.toHaveAttribute("readonly");
    expect(screen.getByTestId("quick-ask-active-run")).toBeInTheDocument();
  });

  it("opens on Ctrl+Space, toggles voice on Ctrl+D, and steers or stops an active Co-Pilot run", async () => {
    copilotMocks.fetchStatus.mockResolvedValue({
      ok: true,
      active_count: 1,
      active_run: {
        run_id: "run-42",
        goal: "把图表改成柱状图",
        guide_only: false,
        iteration: 2,
        uia_fast_steps: 2,
        vision_steps: 0,
        redacted_regions: 0,
        last_intent: "点击图表",
        queued_steering: 0,
        takeover_requested: false,
      },
    });
    copilotMocks.steer.mockResolvedValue({ ok: true, accepted: true, run_id: "run-42" });
    copilotMocks.takeover.mockResolvedValue({ ok: true, active: true, run_id: "run-42" });

    const voiceListener = vi.fn();
    window.addEventListener("echo:assistant-toggle-voice", voiceListener);

    renderWithProviders(<QuickAskOverlay />, { locale: "zh-CN" });
    fireEvent.keyDown(window, { ctrlKey: true, code: "Space" });
    expect(screen.getByTestId("quick-ask-overlay")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("quick-ask-active-run")).toBeInTheDocument());

    // Enter steers the active run directly.
    fireEvent.change(screen.getByTestId("quick-ask-input"), {
      target: { value: "图例放右边" },
    });
    fireEvent.keyDown(screen.getByTestId("quick-ask-input"), { key: "Enter" });
    await waitFor(() =>
      expect(copilotMocks.steer).toHaveBeenCalledWith("图例放右边", {
        runId: "run-42",
        source: "text",
      }),
    );

    // Reopen and click Stop to trigger takeover.
    fireEvent.keyDown(window, { ctrlKey: true, code: "Space" });
    await waitFor(() => expect(screen.getByTestId("quick-ask-active-run")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /停止/i }));
    await waitFor(() =>
      expect(copilotMocks.takeover).toHaveBeenCalledWith("capsule_stop", "run-42"),
    );

    // Ctrl+D toggles voice mode.
    fireEvent.keyDown(window, { ctrlKey: true, key: "d" });
    expect(voiceListener).toHaveBeenCalledOnce();
    window.removeEventListener("echo:assistant-toggle-voice", voiceListener);
  });
});
