import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { OPEN_QUICK_ASK_EVENT, QuickAskOverlay } from "./quick-ask-overlay";

describe("QuickAskOverlay", () => {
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
});
