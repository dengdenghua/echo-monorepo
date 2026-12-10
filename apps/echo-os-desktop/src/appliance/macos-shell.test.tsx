import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BotIcon, FolderIcon, GlobeIcon } from "lucide-react";
import { describe, expect, it, vi } from "vitest";

import packageJson from "../../package.json";
import { I18nContext } from "@/core/i18n/context";
import type { Translations } from "@/core/i18n/locales";
import {
  MacAboutDialog,
  MacAppIcon,
  MacDesktopIcon,
  MacDesktopWallpaperArtwork,
  MacDesktopWidgets,
  MacLaunchpad,
  MacSpotlight,
  launchpadGridFor,
  type MacShellApp,
} from "./macos-shell";
import { apps, unverifiedAgentHealth } from "./macos-shell.test-helpers";
describe("Echo desktop shell", () => {
  it("uses the Echo precision vector artwork for built-in apps in every surface", () => {
    const { container } = render(
      <MacAppIcon
        icon={GlobeIcon}
        gradient="linear-gradient(#55c7ff, #087bd8)"
        appId="echo:/browser"
        liquidBackdrop
      />,
    );

    const icon = container.querySelector('[data-icon-source="glass"]');
    expect(icon).toBeInTheDocument();
    expect(icon).toHaveAttribute("data-echo-tone", "lagoon");
    expect(icon?.querySelector("svg.mac-app-icon-art-svg")).toBeInTheDocument();
    expect(icon?.querySelector(".mac-app-icon-glyph")).not.toBeInTheDocument();
    expect(icon?.querySelector(".mac-app-icon-specular")).toBeInTheDocument();
    expect(
      icon?.querySelector(".mac-app-icon-liquid-backdrop > img"),
    ).toHaveAttribute("src", "/echo/wallpaper-echo-2560.webp");
    expect(
      icon?.querySelector(".mac-app-icon-liquid-backdrop > svg"),
    ).toBeNull();
  });

  it("keeps glass icons free of the graphite family decorations", () => {
    const { container } = render(
      <MacAppIcon
        icon={FolderIcon}
        gradient="linear-gradient(#6bc9ff, #1d78d4)"
        appId="system:finder"
      />,
    );

    const icon = container.querySelector('[data-app-id="system:finder"]');
    expect(icon).toHaveAttribute("data-icon-source", "glass");
    expect(icon).toHaveAttribute("data-echo-tone", "ocean");
    expect(icon).not.toHaveAttribute("data-echo-family");
    expect(icon?.querySelector(".mac-app-icon-tech-field")).toBeNull();
    expect(icon?.querySelector(".mac-app-icon-echo-signal")).toBeNull();
    expect(icon?.querySelector(".mac-app-icon-optical-rim")).toBeNull();
  });

  it("falls back to the graphite family tile when an app has no glass art", () => {
    const { container } = render(
      <>
        <MacAppIcon
          icon={FolderIcon}
          gradient="linear-gradient(#f8fafc, #cbd5e1)"
          appId="system:launchpad"
        />
        <MacAppIcon
          icon={FolderIcon}
          gradient="linear-gradient(145deg, #54d59d, #0c8e66)"
          appId="echo:/workbench/unlisted"
        />
        <MacAppIcon
          icon={FolderIcon}
          gradient="linear-gradient(#fff, #000)"
          iconUrl="data:image/png;base64,iVBORw0KGgo="
          appId="native:example"
        />
      </>,
    );
    expect(
      container.querySelector('[data-app-id="system:launchpad"]'),
    ).toHaveAttribute("data-icon-source", "glass");
    const unlisted = container.querySelector(
      '[data-app-id="echo:/workbench/unlisted"]',
    );
    expect(unlisted).toHaveAttribute("data-echo-family", "true");
    expect(unlisted).not.toHaveAttribute("data-echo-surface");
    expect(
      (unlisted as HTMLElement).style.getPropertyValue("--echo-app-surface"),
    ).toBe("#16191e");
    const native = container.querySelector('[data-app-id="native:example"]');
    expect(native).not.toHaveAttribute("data-echo-family");
    expect(native).toHaveAttribute("data-icon-source", "image");
  });

  it("keeps desktop shortcut artwork independent from glass presets", () => {
    const { container } = render(<MacDesktopIcon app={apps[0]!} />);
    const icon = container.querySelector(".mac-app-icon");

    expect(icon).not.toHaveAttribute("data-liquid-backdrop", "true");
    expect(
      icon?.querySelector(".mac-app-icon-liquid-backdrop"),
    ).not.toBeInTheDocument();
  });

  it("exposes consistent active task and completion icon states", () => {
    const { container, rerender } = render(
      <MacAppIcon
        icon={BotIcon}
        gradient="linear-gradient(#141820, #020409)"
        appId="echo:/workspace/realtime/new"
        state="thinking"
      />,
    );

    expect(container.querySelector(".mac-app-icon")).toHaveAttribute(
      "data-icon-state",
      "thinking",
    );
    expect(
      container.querySelector(".mac-app-icon-thinking-ring"),
    ).toBeInTheDocument();

    rerender(
      <MacAppIcon
        icon={BotIcon}
        gradient="linear-gradient(#141820, #020409)"
        appId="echo:/workspace/realtime/new"
        state="complete"
      />,
    );
    expect(
      container.querySelector(".mac-app-icon-complete-badge"),
    ).toBeInTheDocument();
  });

  it("reserves the technology field for telemetry apps without glass art", () => {
    const { container } = render(
      <>
        <MacAppIcon
          icon={FolderIcon}
          gradient="linear-gradient(#46c7df, #1768cf)"
          appId="echo:/storage-center"
        />
      </>,
    );

    // Storage Center now has dedicated glass artwork, which replaces the
    // generic telemetry field.
    expect(
      container.querySelector('[data-app-id="echo:/storage-center"]'),
    ).toHaveAttribute("data-icon-source", "glass");
    expect(
      container.querySelector(".mac-app-icon-tech-field"),
    ).not.toBeInTheDocument();
  });

  it("uses the selected desktop wallpaper asset", () => {
    const { container } = render(<MacDesktopWallpaperArtwork />);
    const wallpaper = container.querySelector("img.desktop-wallpaper-art");

    expect(wallpaper).toBeInTheDocument();
    expect(wallpaper).toHaveAttribute("src", "/echo/wallpaper-echo-2560.webp");
    expect(wallpaper).toHaveAttribute("alt", "");
  });

  it("samples the Orbit wallpaper with viewport images", () => {
    const { container } = render(
      <MacDesktopWidgets
        agentHealth={unverifiedAgentHealth}
        onOpenWorkspace={vi.fn()}
      />,
    );

    const samples = container.querySelectorAll(
      ".mac-surface-lens-raster > img",
    );
    expect(samples.length).toBeGreaterThanOrEqual(2);
    samples.forEach((sample) => {
      expect(sample).toHaveAttribute("src", "/echo/wallpaper-echo-2560.webp");
    });
    expect(
      container.querySelector(".mac-surface-lens-raster > svg"),
    ).toBeNull();
  });

  it.each([
    ["checking", "正在连接 Echo Agent，打开 Agent", "正在连接 Echo"],
    [
      "ready",
      "Echo Agent 在线，Runtime 版本未知 · 来源未验证，开始新的 Agent 会话",
      "Echo Agent 在线",
    ],
    [
      "restart-required",
      "Echo Agent 等待重启，打开 Agent",
      "Echo Agent 等待重启",
    ],
    [
      "unavailable",
      "Echo Agent 未连接，打开 Agent 检查连接",
      "Echo Agent 未连接",
    ],
  ] as const)(
    "renders the %s Agent health state without claiming static readiness",
    (agentStatus, accessibleName, title) => {
      render(
        <MacDesktopWidgets
          agentHealth={{
            state: agentStatus,
            version: null,
            sourceId: null,
            verifiedBundle: false,
          }}
          onOpenWorkspace={vi.fn()}
        />,
      );

      expect(
        screen.getByRole("button", { name: accessibleName }),
      ).toHaveAttribute("data-agent-status", agentStatus);
      expect(screen.getByText(title)).toBeInTheDocument();
      expect(screen.queryByText("Echo 已就绪")).toBeNull();
    },
  );

  it("shows the verified Agent bundle version and source revision", () => {
    render(
      <MacDesktopWidgets
        agentHealth={{
          state: "ready",
          version: "0.2.0",
          sourceId: "a".repeat(40),
          verifiedBundle: true,
        }}
        onOpenWorkspace={vi.fn()}
      />,
    );

    expect(screen.getByText("Echo Agent 已验证")).toBeInTheDocument();
    expect(screen.getByText("v0.2.0 · aaaaaaaa")).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Echo Agent 已验证，v0.2.0 · aaaaaaaa，开始新的 Agent 会话",
      }),
    ).toHaveAttribute("data-agent-status", "ready");
  });

  it("opens notifications from the calendar widget when wired by the desktop", async () => {
    const user = userEvent.setup();
    const onOpenNotifications = vi.fn();

    render(
      <MacDesktopWidgets
        agentHealth={unverifiedAgentHealth}
        onOpenWorkspace={vi.fn()}
        onOpenNotifications={onOpenNotifications}
      />,
    );

    await user.click(screen.getByRole("button", { name: "日历" }));
    expect(onOpenNotifications).toHaveBeenCalledOnce();
  });

  it("shows an authenticated OS update and invokes only the fixed apply callback", async () => {
    const user = userEvent.setup();
    const onApplyUpdate = vi.fn();

    render(
      <MacAboutDialog
        open
        onClose={vi.fn()}
        onOpenSettings={vi.fn()}
        agentHealth={unverifiedAgentHealth}
        updateCapabilities={{
          nativeShell: true,
          status: true,
          apply: true,
        }}
        updateStatus={{
          schema: 1,
          state: "ready",
          phase: "fetch",
          version: "0.2.1",
          manifestSha256: "d".repeat(64),
          updatedAt: 1_800_000_000,
        }}
        onRefreshUpdate={vi.fn()}
        onApplyUpdate={onApplyUpdate}
      />,
    );

    expect(screen.getByText("ECHO OS 0.2.1 已认证")).toBeInTheDocument();
    expect(screen.getByText(/未启用的系统槽/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "安装更新…" }));
    expect(onApplyUpdate).toHaveBeenCalledOnce();
  });

  it("offers restart only after the inactive update slot is ready", async () => {
    const user = userEvent.setup();
    const onRestart = vi.fn();

    render(
      <MacAboutDialog
        open
        onClose={vi.fn()}
        onOpenSettings={vi.fn()}
        agentHealth={unverifiedAgentHealth}
        updateCapabilities={{
          nativeShell: true,
          status: true,
          apply: true,
        }}
        updateStatus={{
          schema: 1,
          state: "reboot-required",
          phase: "apply",
          version: "0.2.1",
          manifestSha256: "d".repeat(64),
          updatedAt: 1_800_000_000,
        }}
        onRestart={onRestart}
      />,
    );

    expect(screen.queryByRole("button", { name: "安装更新…" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "重新启动…" }));
    expect(onRestart).toHaveBeenCalledOnce();
  });

  it("shows the full verified Agent runtime identity in About Echo OS", () => {
    const sourceId = "a".repeat(40);
    render(
      <MacAboutDialog
        open
        onClose={vi.fn()}
        onOpenSettings={vi.fn()}
        agentHealth={{
          state: "ready",
          version: "0.2.0",
          sourceId,
          verifiedBundle: true,
        }}
      />,
    );

    expect(screen.getByText("已验证并在线")).toBeInTheDocument();
    expect(screen.getByText("0.2.0")).toBeInTheDocument();
    expect(screen.getByText(sourceId)).toBeInTheDocument();
    expect(screen.getByText("已验证镜像 bundle")).toBeInTheDocument();
  });

  it("speaks Chinese in a Chinese UI and keeps the English lines in English", () => {
    const about = (
      <MacAboutDialog
        open
        onClose={vi.fn()}
        onOpenSettings={vi.fn()}
        agentHealth={unverifiedAgentHealth}
      />
    );
    const { unmount } = render(about);
    expect(screen.getByText("个人智能体操作系统")).toBeInTheDocument();
    expect(screen.getByText("系统").nextElementSibling).toHaveTextContent(
      "Debian 设备层",
    );
    expect(screen.queryByText("Personal Agent Operating System")).toBeNull();
    unmount();

    render(
      <I18nContext.Provider
        value={{
          locale: "en-US",
          t: {} as Translations,
          setLocale: async () => undefined,
        }}
      >
        {about}
      </I18nContext.Provider>,
    );
    expect(
      screen.getByText("Personal Agent Operating System"),
    ).toBeInTheDocument();
    expect(screen.getByText("Debian Appliance Layer")).toBeInTheDocument();
  });

  it("shows the release the desktop was built from and a readable missing source", () => {
    render(
      <MacAboutDialog
        open
        onClose={vi.fn()}
        onOpenSettings={vi.fn()}
        agentHealth={{
          state: "ready",
          version: "9.9.9",
          sourceId: "",
          verifiedBundle: false,
        }}
      />,
    );

    const version = screen.getByText("版本").nextElementSibling;
    expect(version).toHaveTextContent(packageJson.version);
    expect(version).not.toHaveTextContent("Beta");
    // The Chinese fallback is not set in the 10px mono telemetry style.
    expect(screen.getByText("未提供")).not.toHaveClass(
      "mac-about-agent-source",
    );
  });

  it("opens the best Spotlight match and closes the overlay", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onClose = vi.fn();

    render(
      <MacSpotlight
        open
        query="工作"
        apps={[{ ...apps[0]!, onOpen }, apps[1]!]}
        onQueryChange={vi.fn()}
        onClose={onClose}
        onSubmit={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: /工作台/ }));

    expect(onOpen).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("prioritizes instant OS commands in MacSpotlight and triggers onExecuteInstantAction", () => {
    const onExecuteInstantAction = vi.fn();
    const onClose = vi.fn();

    render(
      <MacSpotlight
        open
        query="深色模式"
        apps={apps}
        onQueryChange={vi.fn()}
        onClose={onClose}
        onSubmit={vi.fn()}
        onExecuteInstantAction={onExecuteInstantAction}
      />,
    );

    expect(
      screen.getByTestId("spotlight-instant-result"),
    ).toBeInTheDocument();

    fireEvent.keyDown(
      screen.getByPlaceholderText("搜索应用、系统指令或直接交代 Echo 任务…"),
      { key: "Enter" },
    );

    expect(onExecuteInstantAction).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "theme-dark" }),
    );
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("dispatches unmatched natural language Spotlight queries to Echo Agent", () => {
    const onDispatchIntent = vi.fn();
    const onClose = vi.fn();

    render(
      <MacSpotlight
        open
        query="帮我整理本周财报"
        apps={apps}
        onQueryChange={vi.fn()}
        onClose={onClose}
        onSubmit={vi.fn()}
        onDispatchIntent={onDispatchIntent}
      />,
    );

    expect(
      screen.getByTestId("spotlight-agent-fallback"),
    ).toBeInTheDocument();

    fireEvent.keyDown(
      screen.getByPlaceholderText("搜索应用、系统指令或直接交代 Echo 任务…"),
      { key: "Enter" },
    );

    expect(onDispatchIntent).toHaveBeenCalledWith("帮我整理本周财报");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("filters Launchpad applications", async () => {
    const user = userEvent.setup();

    render(<MacLaunchpad open apps={apps} onClose={vi.fn()} />);

    expect(
      screen.getByRole("textbox", { name: "搜索应用" }),
    ).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText("搜索"), "文件");

    expect(screen.getByRole("button", { name: "文件" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "工作台" })).toBeNull();
  });

  it("closes Launchpad with Escape, after clearing a search first", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<MacLaunchpad open apps={apps} onClose={onClose} />);

    await user.type(screen.getByRole("textbox", { name: "搜索应用" }), "文件");
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "搜索应用" })).toHaveValue("");

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("closes Launchpad from the wallpaper but not from an app tile", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onOpen = vi.fn();
    render(
      <MacLaunchpad
        open
        apps={[{ ...apps[0]!, onOpen }, apps[1]!]}
        onClose={onClose}
      />,
    );

    expect(screen.getByRole("dialog", { name: "应用库" })).toBeInTheDocument();
    await user.click(screen.getByRole("textbox", { name: "搜索应用" }));
    expect(onClose).not.toHaveBeenCalled();

    await user.click(document.querySelector(".mac-launchpad-backdrop")!);
    expect(onClose).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "工作台" }));
    expect(onOpen).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("pages a long Launchpad with dots and arrow keys", async () => {
    const user = userEvent.setup();
    const many: MacShellApp[] = Array.from({ length: 40 }, (_, index) => ({
      ...apps[1]!,
      id: `app-${index}`,
      name: `应用 ${index + 1}`,
    }));
    const { columns, rows, perPage } = launchpadGridFor(
      window.innerWidth,
      window.innerHeight,
    );
    expect(perPage).toBe(columns * rows);
    render(<MacLaunchpad open apps={many} onClose={vi.fn()} />);

    const pages = Math.ceil(many.length / perPage);
    const dots = screen.getAllByRole("button", { name: /^第 \d+ 页$/ });
    expect(dots).toHaveLength(pages);
    expect(dots[0]).toHaveAttribute("aria-current", "page");
    // Only the current page is exposed; the rest wait off-screen, inert.
    expect(screen.getAllByRole("button", { name: /^应用 \d+$/ })).toHaveLength(
      perPage,
    );

    await user.click(dots[1]!);
    expect(dots[1]).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: `应用 ${perPage + 1}` })).toBe(
      screen.getAllByRole("button", { name: /^应用 \d+$/ })[0],
    );

    await user.keyboard("{ArrowLeft}");
    expect(dots[0]).toHaveAttribute("aria-current", "page");
  });

  it("uses seven Launchpad columns on a wide screen and fewer when narrow", () => {
    expect(launchpadGridFor(1600, 1000).columns).toBe(7);
    expect(launchpadGridFor(1100, 800).columns).toBe(6);
    expect(launchpadGridFor(390, 844).columns).toBe(3);
    expect(launchpadGridFor(1600, 500).rows).toBeGreaterThanOrEqual(2);
  });

  it("zooms Launchpad out before unmounting it", async () => {
    const { rerender } = render(
      <MacLaunchpad open apps={apps} onClose={vi.fn()} />,
    );
    rerender(<MacLaunchpad open={false} apps={apps} onClose={vi.fn()} />);

    const dialog = screen.getByRole("dialog", { name: "应用库" });
    expect(dialog).toHaveAttribute("data-state", "closed");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "应用库" })).toBeNull(),
    );
  });

});
