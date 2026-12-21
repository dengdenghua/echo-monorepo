import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GlobeIcon } from "lucide-react";
import { describe, expect, it, vi } from "vitest";

import { TVTileArt } from "@/app/tv/tile-art";
import { TV_TILE_ICONS } from "@/core/icons/echo-glass-icons";
import { MacAppIcon } from "./mac-app-icon";
import { MacControlCenter } from "./mac-control-center";
import { MacDesktopIcon } from "./mac-shell-core";
import { MacLaunchpad, launchpadGridFor } from "./mac-launchpad";
import { MacSpotlight } from "./mac-spotlight";
import { MacBatteryIcon } from "./mac-battery-icon";
import { apps } from "../macos-shell.test-helpers";

describe("Echo desktop and TV artwork", () => {
  it.each([
    ["echo:/workspace/realtime/new", "echo"],
    ["system:launchpad", "apps"],
    ["system:settings", "settings"],
    ["echo:/photos", "photos"],
    ["echo:/tv", "library"],
  ] as const)("keeps the same artwork in %s and %s", (appId, tile) => {
    const { container } = render(
      <>
        <MacAppIcon icon={GlobeIcon} gradient="none" appId={appId} />
        <TVTileArt app={tile} />
      </>,
    );
    const { icon, tone } = TV_TILE_ICONS[tile];
    const icons = container.querySelectorAll("[data-echo-art]");
    expect(icons).toHaveLength(2);
    for (const node of icons) {
      expect(node).toHaveAttribute("data-echo-art", icon);
      expect(node).toHaveAttribute("data-echo-tone", tone);
      expect(
        node.querySelectorAll("svg[data-art='liquid-glass']"),
      ).toHaveLength(1);
    }
    expect(icons[0]?.children).toHaveLength(1);
    for (const plane of ["back", "mid", "front"]) {
      expect(container.querySelector(".tv-layer-" + plane)).toBeTruthy();
    }
  });

  it("leaves a supplied app image untouched", () => {
    const { container } = render(
      <MacAppIcon
        icon={GlobeIcon}
        gradient="none"
        appId="echo:/browser"
        iconUrl="/custom-icon.png"
        liquidBackdrop
      />,
    );
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "/custom-icon.png",
    );
    expect(container.querySelector("[data-echo-art]")).toBeNull();
    expect(container.querySelector(".mac-app-icon")?.children).toHaveLength(1);
  });

  it("exposes the current radio states while preserving the visible labels", () => {
    render(
      <MacControlCenter open onClose={vi.fn()} onOpenSettings={vi.fn()} />,
    );
    const panel = within(screen.getByRole("region", { name: "控制中心" }));
    const wifi = panel.getByRole("button", { name: /Wi-Fi/ });
    expect(wifi).toHaveAttribute("aria-pressed", "true");
    expect(panel.getByRole("button", { name: /蓝牙/ })).toHaveAttribute(
      "aria-pressed",
    );
    fireEvent.click(wifi);
    expect(wifi).toHaveAttribute("aria-pressed", "false");
    expect(wifi.querySelector(".lucide-wifi-off")).toBeInTheDocument();
  });

  it("distinguishes low battery, charging and unknown readings", () => {
    const battery = {
      available: true,
      present: true,
      percentage: 11,
      state: "discharging",
    };
    const { container, rerender } = render(
      <MacBatteryIcon battery={battery} className="size-4" />,
    );
    expect(container.querySelector(".lucide-battery-low")).toBeTruthy();
    rerender(
      <MacBatteryIcon
        battery={{ ...battery, state: "charging" }}
        className="size-4"
      />,
    );
    expect(container.querySelector(".lucide-battery-charging")).toBeTruthy();
    rerender(<MacBatteryIcon className="size-4" />);
    expect(container.querySelector(".lucide-battery")).toBeTruthy();
  });
});

describe("Echo app activation", () => {
  it("opens a desktop shortcut once for either a double click or Enter", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(
      <MacDesktopIcon app={{ ...apps[0]!, iconState: "thinking", onOpen }} />,
    );
    const button = screen.getByRole("button", { name: "工作台" });
    expect(button).toHaveAttribute("aria-description", "正在处理");
    await user.dblClick(button);
    expect(onOpen).toHaveBeenCalledOnce();
    await user.keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it("moves through the app grid and across pages without opening a tile", () => {
    const grid = launchpadGridFor(window.innerWidth, window.innerHeight);
    const onOpen = vi.fn();
    const tiles = Array.from({ length: grid.perPage + 1 }, (_, n) => ({
      ...apps[0]!,
      id: "app-" + n,
      name: "应用 " + n,
      onOpen,
    }));
    render(<MacLaunchpad apps={tiles} open onClose={vi.fn()} />);
    const search = screen.getByRole("textbox", { name: "搜索应用" });
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(screen.getByRole("button", { name: "应用 0" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(
      screen.getByRole("button", { name: "应用 " + grid.columns }),
    ).toHaveFocus();
    fireEvent.keyDown(
      screen.getByRole("button", { name: "应用 " + (grid.perPage - 1) }),
      { key: "ArrowRight" },
    );
    const last = screen.getByRole("button", { name: "应用 " + grid.perPage });
    expect(last).toHaveFocus();
    fireEvent.keyDown(last, { key: "ArrowLeft" });
    expect(
      screen.getByRole("button", { name: "应用 " + (grid.perPage - 1) }),
    ).toHaveFocus();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("waits for Chinese text composition before launching a search match", () => {
    const onOpen = vi.fn();
    const onClose = vi.fn();
    const matches = [{ ...apps[1]!, onOpen, running: true }];
    const view = render(<MacLaunchpad apps={matches} open onClose={onClose} />);
    const search = screen.getByRole("textbox", { name: "搜索应用" });
    fireEvent.change(search, { target: { value: "文件" } });
    fireEvent.keyDown(search, { key: "Enter", isComposing: true });
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onOpen).toHaveBeenCalledOnce();
    view.unmount();

    render(
      <MacSpotlight
        apps={matches}
        open
        query=""
        onClose={onClose}
        onSubmit={vi.fn()}
        onQueryChange={vi.fn()}
      />,
    );
    const spotlight = screen.getByRole("textbox", {
      name: "搜索应用、系统指令或任务",
    });
    fireEvent.keyDown(spotlight, { key: "Enter", isComposing: true });
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: /文件/ })).toHaveAttribute(
      "aria-description",
      "正在运行",
    );
    fireEvent.keyDown(spotlight, { key: "Enter" });
    expect(onOpen).toHaveBeenCalledTimes(2);
  });
});
