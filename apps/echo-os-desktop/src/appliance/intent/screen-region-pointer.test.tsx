import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ScreenRegionPointerOverlay } from "./screen-region-pointer";

describe("ScreenRegionPointerOverlay", () => {
  it("captures dragged screen region and dispatches prompt or stages to SuperHub", () => {
    const onClose = vi.fn();
    const onDispatchWithRegion = vi.fn();
    const onStageToSuperHub = vi.fn();
    const onOpenEphemeralPreview = vi.fn();

    render(
      <div>
        <article data-task-card="true" aria-label="季度报价表">
          <p>供应商 B 报价异常上浮 34%</p>
        </article>
        <ScreenRegionPointerOverlay
          open
          onClose={onClose}
          onDispatchWithRegion={onDispatchWithRegion}
          onStageToSuperHub={onStageToSuperHub}
          onOpenEphemeralPreview={onOpenEphemeralPreview}
        />
      </div>,
    );

    const overlay = screen.getByTestId("screen-region-overlay");
    fireEvent.pointerDown(overlay, { clientX: 20, clientY: 20 });
    fireEvent.pointerMove(overlay, { clientX: 280, clientY: 160 });
    fireEvent.pointerUp(overlay, { clientX: 280, clientY: 160 });

    expect(screen.getByTestId("screen-region-box")).toBeTruthy();
    expect(screen.getByTestId("screen-region-popover")).toBeTruthy();

    fireEvent.change(screen.getByTestId("region-prompt-input"), {
      target: { value: "把这个异常项整理出来" },
    });
    fireEvent.click(screen.getByTestId("region-prompt-submit"));

    expect(onDispatchWithRegion).toHaveBeenCalledTimes(1);
    expect(onDispatchWithRegion.mock.calls[0]?.[1]).toBe(
      "把这个异常项整理出来",
    );
    expect(onClose).toHaveBeenCalled();
  });

  it("supports Escape dismissal and ephemeral preview shortcut", () => {
    const onClose = vi.fn();
    const onOpenEphemeralPreview = vi.fn();

    render(
      <ScreenRegionPointerOverlay
        open
        onClose={onClose}
        onDispatchWithRegion={vi.fn()}
        onOpenEphemeralPreview={onOpenEphemeralPreview}
      />,
    );

    const overlay = screen.getByTestId("screen-region-overlay");
    fireEvent.pointerDown(overlay, { clientX: 100, clientY: 100 });
    fireEvent.pointerUp(overlay, { clientX: 100, clientY: 100 });

    fireEvent.click(screen.getByTestId("region-quick-ephemeral"));
    expect(onOpenEphemeralPreview).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});
