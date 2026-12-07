import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  WindowSwitcherHud,
  type WindowSwitcherItem,
} from "./window-switcher-hud";

const ITEMS: WindowSwitcherItem[] = [
  {
    id: "agent-window:1",
    title: "工作台",
    subtitle: "/workspace/realtime/new",
    kind: "workspace",
    active: true,
  },
  {
    id: "system:browser",
    title: "AI 浏览器",
    subtitle: "/system/browser",
    kind: "browser",
  },
  {
    id: "system:files",
    title: "文件",
    subtitle: "/system/files",
    kind: "files",
    minimized: true,
  },
];

describe("WindowSwitcherHud", () => {
  it("renders nothing when closed", () => {
    render(
      <WindowSwitcherHud
        open={false}
        items={ITEMS}
        selectedIndex={0}
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("window-switcher-hud")).toBeNull();
  });

  it("renders MRU window cards with active highlight and invokes callbacks", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();

    render(
      <WindowSwitcherHud
        open
        items={ITEMS}
        selectedIndex={1}
        onSelect={onSelect}
        onClose={onClose}
      />,
    );

    const hud = screen.getByTestId("window-switcher-hud");
    expect(hud).toHaveTextContent("工作台");
    expect(hud).toHaveTextContent("AI 浏览器");
    expect(hud).toHaveTextContent("已最小化");
    expect(hud).toHaveTextContent("Alt+Tab 切换");

    expect(
      screen.getByTestId("window-switcher-item-system:browser"),
    ).toHaveAttribute("data-selected", "true");
    expect(
      screen.getByTestId("window-switcher-item-agent-window:1"),
    ).toHaveAttribute("data-selected", "false");

    fireEvent.click(screen.getByTestId("window-switcher-item-system:files"));
    expect(onSelect).toHaveBeenCalledWith("system:files");
  });

  it("closes a card cleanly via quick close button without triggering selection", () => {
    const onSelect = vi.fn();
    const onCloseWindow = vi.fn();

    render(
      <WindowSwitcherHud
        open
        items={ITEMS}
        selectedIndex={0}
        onSelect={onSelect}
        onCloseWindow={onCloseWindow}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("window-switcher-close-system:browser"));
    expect(onCloseWindow).toHaveBeenCalledWith("system:browser");
    expect(onSelect).not.toHaveBeenCalled();
  });
});
