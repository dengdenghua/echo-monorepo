import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { emitCommandPalette } from "@/core/events";
import { renderWithProviders } from "@/test/harness";

import { CommandPalette } from "./command-palette";
import { WorkspaceWindowFocusContext } from "./embedded-window-bridge";

function LocationProbe() {
  const location = useLocation();
  return (
    <output data-testid="palette-location">
      {`${location.pathname}${location.search}`}
    </output>
  );
}

describe("CommandPalette", () => {
  it("preserves presentation=workbench when navigating to a page", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Routes>
        <Route
          path="*"
          element={
            <>
              <LocationProbe />
              <CommandPalette openSignal={1} />
            </>
          }
        />
      </Routes>,
      {
        initialRoute: "/workspace/realtime/new?presentation=workbench",
        locale: "zh-CN",
      },
    );

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: /运行中心/ }));

    expect(screen.getByTestId("palette-location")).toHaveTextContent(
      "/workspace/observability?presentation=workbench",
    );
  });

  it("opens settings from the standalone workbench palette", async () => {
    const user = userEvent.setup();
    renderWithProviders(<><LocationProbe /><CommandPalette openSignal={1} /></>, {
      initialRoute: "/workspace/workbench", locale: "zh-CN",
    });
    await user.click(await screen.findByRole("option", { name: /设置/ }));
    expect(screen.getByTestId("palette-location")).toHaveTextContent("/workspace/settings");
  });

  it("ignores global events and shortcuts when WorkspaceWindowFocusContext is false", () => {
    renderWithProviders(
      <WorkspaceWindowFocusContext.Provider value={false}>
        <CommandPalette embeddedInWindow />
      </WorkspaceWindowFocusContext.Provider>,
      {
        initialRoute: "/workspace/realtime/new",
        locale: "zh-CN",
      },
    );

    act(() => {
      emitCommandPalette();
      window.dispatchEvent(new Event("echo:command-palette"));
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }),
      );
    });

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens on ui:command-palette when WorkspaceWindowFocusContext is true in embedded window", async () => {
    renderWithProviders(
      <WorkspaceWindowFocusContext.Provider value>
        <CommandPalette embeddedInWindow />
      </WorkspaceWindowFocusContext.Provider>,
      {
        initialRoute: "/workspace/realtime/new",
        locale: "zh-CN",
      },
    );

    act(() => {
      emitCommandPalette();
    });

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });
});
