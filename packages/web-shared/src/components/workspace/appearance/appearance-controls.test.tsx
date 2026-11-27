import { act, fireEvent, screen } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";

import { openAppearanceDialog } from "@/hooks/use-appearance";
import { renderWithProviders } from "@/test/harness";

import { AppearanceQuickDialog } from "./appearance-quick-dialog";
import { DesktopShellBackdrop } from "./desktop-shell-backdrop";

function RouteEcho() {
  const location = useLocation();
  return <div data-testid="route-echo">{`${location.pathname}${location.search}`}</div>;
}

describe("AppearanceQuickDialog & DesktopShellBackdrop", () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.surfaceBg;
    delete document.documentElement.dataset.backdropSoftness;
  });

  it("opens via global event, switches palette and backdrop live, and navigates to settings", () => {
    renderWithProviders(
      <>
        <DesktopShellBackdrop />
        <AppearanceQuickDialog />
        <Routes>
          <Route path="*" element={<RouteEcho />} />
        </Routes>
      </>,
      { initialRoute: "/browser", locale: "zh-CN" },
    );

    expect(screen.queryByTestId("desktop-shell-backdrop")).toBeNull();
    expect(screen.queryByTestId("appearance-quick-dialog")).toBeNull();

    act(() => {
      openAppearanceDialog();
    });

    expect(screen.getByTestId("appearance-quick-dialog")).toBeVisible();

    fireEvent.click(screen.getByTestId("palette-option-forest"));
    expect(document.documentElement.dataset.theme).toBe("forest");
    const activeCheck = screen
      .getByTestId("palette-option-forest")
      .querySelector("svg");
    expect(activeCheck).toHaveClass("absolute");

    fireEvent.click(screen.getByTestId("surface-bg-aurora"));
    expect(screen.getByTestId("desktop-shell-backdrop")).toHaveAttribute(
      "data-mode",
      "aurora",
    );

    fireEvent.click(screen.getByTestId("surface-bg-wallpaper"));
    fireEvent.click(screen.getByTestId("wallpaper-option-clear"));
    expect(screen.getByTestId("desktop-shell-backdrop")).toHaveAttribute(
      "data-wallpaper-id",
      "clear",
    );

    fireEvent.click(
      screen.getByRole("button", { name: /更多外观设置/ }),
    );
    expect(screen.getByTestId("route-echo")).toHaveTextContent(
      "/workspace/settings?section=appearance",
    );
  });
});
