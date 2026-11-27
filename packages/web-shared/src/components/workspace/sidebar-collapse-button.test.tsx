import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";

import { emitToggleSidebar } from "@/core/events";
import { useCollapsibleSidebar } from "@/hooks/use-collapsible-sidebar";
import { renderWithProviders } from "@/test/harness";

import { SidebarCollapseButton } from "./sidebar-collapse-button";

function SidebarHarness({
  storageKey,
  listenShortcut = false,
  sectionLabel,
}: {
  storageKey: string;
  listenShortcut?: boolean;
  sectionLabel?: string;
}) {
  const { open, toggle } = useCollapsibleSidebar(storageKey, {
    listenShortcut,
  });
  return (
    <div>
      <SidebarCollapseButton
        open={open}
        onToggle={toggle}
        sectionLabel={sectionLabel}
        testId="toggle-btn"
      />
      <output data-testid="sidebar-state">{open ? "open" : "collapsed"}</output>
    </div>
  );
}

describe("SidebarCollapseButton and useCollapsibleSidebar", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("defaults to open, persists collapse/expand across remount, and renders sidebar labels", async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(
      <SidebarHarness storageKey="echo:test-sidebar.v1" />,
      { locale: "zh-CN" },
    );

    const btn = screen.getByTestId("toggle-btn");
    expect(screen.getByTestId("sidebar-state")).toHaveTextContent("open");
    expect(btn).toHaveAttribute("aria-expanded", "true");
    expect(btn).toHaveAccessibleName("收起侧栏 (Ctrl/⌘+B)");

    await user.click(btn);
    expect(screen.getByTestId("sidebar-state")).toHaveTextContent("collapsed");
    expect(btn).toHaveAttribute("aria-expanded", "false");
    expect(btn).toHaveAccessibleName("展开侧栏 (Ctrl/⌘+B)");
    expect(localStorage.getItem("echo:test-sidebar.v1")).toBe("false");
    unmount();

    renderWithProviders(
      <SidebarHarness storageKey="echo:test-sidebar.v1" />,
      { locale: "zh-CN" },
    );
    expect(screen.getByTestId("sidebar-state")).toHaveTextContent("collapsed");
    expect(screen.getByTestId("toggle-btn")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("renders section-specific labels when sectionLabel is set and listens to ui:toggle-sidebar only when enabled", () => {
    renderWithProviders(
      <>
        <SidebarHarness
          storageKey="echo:top-sidebar.v1"
          listenShortcut
        />
        <div data-testid="nested">
          <SidebarHarness
            storageKey="echo:nested-sidebar.v1"
            sectionLabel="邮箱"
          />
        </div>
      </>,
      { locale: "zh-CN" },
    );

    const [topBtn, nestedBtn] = screen.getAllByTestId("toggle-btn");
    expect(nestedBtn).toHaveAccessibleName("收起邮箱");

    fireEvent(window, new Event("noop"));
    act(() => {
      emitToggleSidebar();
    });

    expect(topBtn).toHaveAttribute("aria-expanded", "false");
    expect(nestedBtn).toHaveAttribute("aria-expanded", "true");
    expect(nestedBtn).toHaveAccessibleName("收起邮箱");

    fireEvent.click(nestedBtn!);
    expect(nestedBtn).toHaveAttribute("aria-expanded", "false");
    expect(nestedBtn).toHaveAccessibleName("展开邮箱");
  });
});
