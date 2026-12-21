import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  DOCK_MAX_SCALE,
  Dock,
  DockItem,
  dockMagnification,
  dockTrackOverflow,
} from "./dock";

describe("Dock", () => {
  const renderDock = (props: { magnification?: boolean } = {}) => (
    <Dock className="mac-dock" {...props}>
      <DockItem title="文件">文件</DockItem>
      <DockItem title="应用库">应用库</DockItem>
    </Dock>
  );

  /** Deterministic jsdom geometry: 62px icons, 5px gap, 7px + 1px chrome. */
  function renderSizedDock(props: { magnification?: boolean } = {}) {
    const view = render(renderDock(props));
    const nav = screen.getByRole("navigation");
    nav.style.columnGap = "5px";
    nav.style.paddingLeft = "7px";
    nav.style.paddingRight = "7px";
    nav.style.borderLeftWidth = "1px";
    nav.style.borderRightWidth = "1px";
    nav.querySelectorAll<HTMLElement>(".dock-item-inner").forEach((inner) => {
      inner.style.width = "62px";
    });
    // Re-run the layout measurement after assigning deterministic sizes.
    view.rerender(renderDock(props));
    return { nav, items: screen.getAllByRole("button") };
  }

  it("moves focus between apps without launching one or trapping Tab", () => {
    const launch = vi.fn();
    render(
      <Dock className="mac-dock">
        <DockItem title="文件" onClick={launch} running>
          文件
        </DockItem>
        <span className="mac-dock-separator" />
        <button className="dock-item" disabled type="button">
          不可用
        </button>
        <DockItem title="应用库" onClick={launch}>
          应用库
        </DockItem>
        <DockItem title="系统设置" onClick={launch}>
          系统设置
        </DockItem>
      </Dock>,
    );
    const files = screen.getByRole("button", { name: "文件" });
    const library = screen.getByRole("button", { name: "应用库" });
    const settings = screen.getByRole("button", { name: "系统设置" });
    expect(files).toHaveAttribute("aria-description", "正在运行");
    expect(files).toHaveAttribute("data-running", "true");
    expect(library).not.toHaveAttribute("data-running");
    files.focus();
    fireEvent.keyDown(files, { key: "ArrowRight" });
    expect(library).toHaveFocus();
    fireEvent.keyDown(library, { key: "End" });
    expect(settings).toHaveFocus();
    fireEvent.keyDown(settings, { key: "ArrowRight" });
    expect(files).toHaveFocus();
    fireEvent.keyDown(files, { key: "ArrowLeft" });
    expect(settings).toHaveFocus();
    fireEvent.keyDown(settings, { key: "Home" });
    expect(files).toHaveFocus();
    expect(fireEvent.keyDown(files, { key: "Tab" })).toBe(true);
    expect(fireEvent.keyDown(files, { key: "ArrowRight", altKey: true })).toBe(
      true,
    );
    expect(files).toHaveFocus();
    expect(launch).not.toHaveBeenCalled();
  });

  it("measures a resting glass width from the unscaled icons", () => {
    const { nav } = renderSizedDock();
    const lens = nav.querySelector<HTMLElement>(".mac-dock-lens");

    expect(lens).toHaveAttribute("aria-hidden", "true");
    expect(lens?.querySelector("img")).toHaveAttribute(
      "src",
      "/echo/wallpaper-living-2560.webp",
    );
    expect(nav.style.getPropertyValue("--dock-glass-width")).toBe("145px");
  });

  it("magnifies icons near the pointer and settles back on leave", async () => {
    const { nav, items } = renderSizedDock();

    // jsdom lays the nav out at x = 0, so the resting row spans -72.5…72.5
    // and the first icon's resting centre sits at -33.5.
    fireEvent.pointerMove(nav, { clientX: -33.5, pointerType: "mouse" });

    await waitFor(() => expect(nav).toHaveAttribute("data-magnifying", "true"));
    expect(items[0]?.style.getPropertyValue("--dock-s")).toBe("1.6000");
    // One neighbour away (67px) on a three-neighbour cosine falloff.
    expect(items[1]?.style.getPropertyValue("--dock-s")).toBe("1.4500");
    // The glass widens by exactly the icons' extra width; its height is CSS.
    expect(nav.style.getPropertyValue("--dock-glass-width")).toBe("210px");

    fireEvent.pointerLeave(nav);

    expect(nav).not.toHaveAttribute("data-magnifying");
    expect(items[0]?.style.getPropertyValue("--dock-s")).toBe("");
    expect(items[1]?.style.getPropertyValue("--dock-s")).toBe("");
    expect(nav.style.getPropertyValue("--dock-glass-width")).toBe("145px");
  });

  it.each([
    ["a touch pointer", {}, "touch"],
    ["magnification turned off", { magnification: false }, "mouse"],
  ] as const)("never magnifies for %s", async (_, props, pointerType) => {
    const { nav, items } = renderSizedDock(props);

    fireEvent.pointerMove(nav, { clientX: -33.5, pointerType });
    await new Promise((resolve) => requestAnimationFrame(resolve));

    expect(nav).not.toHaveAttribute("data-magnifying");
    expect(items[0]?.style.getPropertyValue("--dock-s")).toBe("");
    expect(nav.style.getPropertyValue("--dock-glass-width")).toBe("145px");
  });

  it("falls off along a raised cosine over three neighbours", () => {
    expect(dockMagnification(0, 67)).toBeCloseTo(DOCK_MAX_SCALE);
    expect(dockMagnification(67, 67)).toBeCloseTo(1.45);
    expect(dockMagnification(-134, 67)).toBeCloseTo(1.15);
    expect(dockMagnification(201, 67)).toBe(1);
    expect(dockMagnification(500, 67)).toBe(1);
    expect(DOCK_MAX_SCALE).toBeGreaterThanOrEqual(1.5);
    expect(DOCK_MAX_SCALE).toBeLessThanOrEqual(1.7);
  });

  it("keeps icon geometry untouched while pressing", () => {
    render(
      <Dock className="mac-dock">
        <DockItem title="文件" running>
          文件
        </DockItem>
      </Dock>,
    );
    const item = screen.getByRole("button", { name: "文件" });
    expect(item).toHaveAttribute("data-liquid-icon");
    expect(item.querySelector(".mac-dock-running-dot")).toBeInTheDocument();
    expect(
      item.querySelector(".dock-item-inner .mac-dock-running-dot"),
    ).toBeNull();

    fireEvent.pointerDown(item);
    expect(item).not.toHaveAttribute("data-dock-pressed");
    expect(item.querySelector(".dock-item-spring")).not.toBeNull();

    fireEvent.pointerUp(item);
    expect(item).not.toHaveAttribute("data-dock-pressed");
  });

  it("shows semantic file drop hint on DockItem drag and invokes onFileDrop", () => {
    const onFileDrop = vi.fn();
    render(
      <Dock className="mac-dock">
        <DockItem
          title="照片"
          fileDropLabel="识别并归档到家庭相册"
          onFileDrop={onFileDrop}
        >
          照片
        </DockItem>
      </Dock>,
    );

    const item = screen.getByRole("button", { name: "照片" });
    fireEvent.dragEnter(item, {
      dataTransfer: { types: ["Files"], files: [] },
    });
    expect(screen.getByTestId("dock-file-drop-hint")).toHaveTextContent(
      "识别并归档到家庭相册",
    );

    const file = new File(["img"], "vacation.jpg", { type: "image/jpeg" });
    fireEvent.drop(item, {
      dataTransfer: { types: ["Files"], files: [file] },
    });
    expect(onFileDrop).toHaveBeenCalledWith([file]);
    expect(screen.queryByTestId("dock-file-drop-hint")).toBeNull();
  });
});

describe("Dock at phone width", () => {
  it("reveals the next focused app on a scrolling right-to-left Dock", () => {
    render(
      <Dock className="mac-dock">
        <DockItem title="文件">文件</DockItem>
        <DockItem title="系统设置">系统设置</DockItem>
        <DockItem title="废纸篓">废纸篓</DockItem>
      </Dock>,
    );
    const nav = screen.getByRole("navigation");
    nav.style.direction = "rtl";
    const files = screen.getByRole("button", { name: "文件" });
    const settings = screen.getByRole("button", { name: "系统设置" });
    const reveal = vi.fn();
    settings.scrollIntoView = reveal;
    Object.defineProperties(nav.querySelector(".mac-dock-track")!, {
      scrollWidth: { value: 500 },
      clientWidth: { value: 358 },
    });
    files.focus();
    fireEvent.keyDown(files, { key: "ArrowLeft" });
    expect(settings).toHaveFocus();
    expect(reveal).toHaveBeenCalledWith({
      block: "nearest",
      inline: "nearest",
      behavior: "instant",
    });
  });

  it("keeps every item in one track the phone layout can scroll", () => {
    render(
      <Dock className="mac-dock">
        <DockItem title="文件">文件</DockItem>
        <DockItem title="系统设置">系统设置</DockItem>
        <DockItem title="废纸篓">废纸篓</DockItem>
      </Dock>,
    );
    const nav = screen.getByRole("navigation", { name: "程序坞" });
    const track = nav.querySelector<HTMLElement>(":scope > .mac-dock-track");

    expect(track).not.toBeNull();
    expect(track).toHaveAttribute("data-overflow", "none");
    expect(
      Array.from(track?.children ?? []).map((item) =>
        item.getAttribute("aria-label"),
      ),
    ).toEqual(["文件", "系统设置", "废纸篓"]);
  });

  it.each([
    [{ scrollLeft: 0, scrollWidth: 500, clientWidth: 500 }, "none"],
    [{ scrollLeft: 0, scrollWidth: 500, clientWidth: 358 }, "end"],
    [{ scrollLeft: 60, scrollWidth: 500, clientWidth: 358 }, "both"],
    [{ scrollLeft: 142, scrollWidth: 500, clientWidth: 358 }, "start"],
  ] as const)("marks the hidden ends of %o as %s", (track, expected) => {
    expect(dockTrackOverflow(track)).toBe(expected);
  });
});
