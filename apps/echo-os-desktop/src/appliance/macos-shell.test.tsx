import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BotIcon, FolderIcon, GlobeIcon } from "lucide-react";
import { describe, expect, it, vi } from "vitest";

import packageJson from "../../package.json";
import { I18nContext } from "@/core/i18n/context";
import type { Translations } from "@/core/i18n/locales";
import {
  MacControlCenter,
  MacDesktopIcon,
  MacAboutDialog,
  MacAppIcon,
  MacDesktopWallpaperArtwork,
  MacDesktopWidgets,
  MacLaunchpad,
  MacLiquidGlassPanel,
  MacMenuBar,
  MacNotificationCenter,
  MacSpotlight,
  MacSystemActionDialog,
  MacWorkspaceDropdown,
  launchpadGridFor,
  type MacShellApp,
} from "./macos-shell";
import {
  DYNAMIC_PILL_ACTIVITY_EVENT,
  MacDynamicPill,
} from "./shell/mac-dynamic-pill";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@/components/theme-provider";
import { DEFAULT_LIQUID_GLASS_TUNING } from "./liquid-glass-settings";

const apps: MacShellApp[] = [
  {
    id: "workspace",
    name: "工作台",
    subtitle: "对话、编程、项目",
    icon: BotIcon,
    gradient: "linear-gradient(#7c5cff, #2b54d6)",
    onOpen: vi.fn(),
  },
  {
    id: "files",
    name: "文件",
    subtitle: "文件",
    icon: FolderIcon,
    gradient: "linear-gradient(#6bc9ff, #1d78d4)",
    onOpen: vi.fn(),
  },
];

const unverifiedAgentHealth = {
  state: "ready" as const,
  version: "0.2.0",
  sourceId: null,
  verifiedBundle: false,
};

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

  it("toggles Wi-Fi in Control Center", async () => {
    const user = userEvent.setup();

    render(
      <MacControlCenter open onClose={vi.fn()} onOpenSettings={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: /Wi-Fi/ }));

    expect(
      screen.getByRole("button", { name: /Wi-Fi.*关闭/ }),
    ).toBeInTheDocument();
  });

  it("keeps the Focus control state available to assistive technology", async () => {
    const user = userEvent.setup();

    render(
      <MacControlCenter open onClose={vi.fn()} onOpenSettings={vi.fn()} />,
    );

    const focusControl = screen.getByRole("button", { name: "专注模式" });

    expect(focusControl).toHaveAttribute("aria-pressed", "false");

    await user.click(focusControl);

    expect(focusControl).toHaveAttribute("aria-pressed", "true");
  });

  it("invokes onOpenLiquidGlass and closes control center when liquid glass tile is clicked", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onOpenLiquidGlass = vi.fn();

    render(
      <MacControlCenter
        open
        onClose={onClose}
        onOpenSettings={vi.fn()}
        onOpenLiquidGlass={onOpenLiquidGlass}
      />,
    );

    const glassTile = screen.getByRole("button", { name: /流光玻璃/ });
    expect(glassTile).toBeInTheDocument();
    await user.click(glassTile);

    expect(onClose).toHaveBeenCalledOnce();
    expect(onOpenLiquidGlass).toHaveBeenCalledOnce();
  });

  it("projects native Linux radios and invokes the real control bridge", async () => {
    const user = userEvent.setup();
    const onSetWifiEnabled = vi.fn().mockResolvedValue(undefined);
    const onSetBluetoothEnabled = vi.fn().mockResolvedValue(undefined);

    render(
      <MacControlCenter
        open
        onClose={vi.fn()}
        onOpenSettings={vi.fn()}
        systemControls={{
          nativeShell: true,
          wifi: {
            available: true,
            enabled: true,
            connection: "Echo Lab",
          },
          bluetooth: {
            available: true,
            present: true,
            enabled: false,
            controller: "Echo Radio",
          },
          audio: { available: true, volume: 64, muted: false },
          display: { available: true, brightness: 71 },
          battery: {
            available: true,
            present: true,
            percentage: 67,
            state: "Discharging",
          },
        }}
        onSetWifiEnabled={onSetWifiEnabled}
        onSetBluetoothEnabled={onSetBluetoothEnabled}
      />,
    );

    expect(
      screen.getByRole("button", { name: /Wi-Fi.*Echo Lab/ }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("显示器亮度")).toHaveValue("71");
    expect(screen.getByLabelText("系统音量")).toHaveValue("64");

    await user.click(screen.getByRole("button", { name: /Wi-Fi/ }));
    await user.click(screen.getByRole("button", { name: /蓝牙/ }));
    expect(onSetWifiEnabled).toHaveBeenCalledWith(false);
    expect(onSetBluetoothEnabled).toHaveBeenCalledWith(true);
  });

  it("renders and dismisses real native session notifications", async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    const onClear = vi.fn();

    render(
      <MacNotificationCenter
        open
        onClose={vi.fn()}
        nativeServiceAvailable
        notifications={[
          {
            id: 7,
            appName: "文件",
            summary: "复制完成",
            body: "已复制 3 个项目。",
            createdAt: 1000,
            updatedAt: Date.now(),
          },
        ]}
        onDismiss={onDismiss}
        onClear={onClear}
      />,
    );

    expect(screen.getByText("复制完成")).toBeInTheDocument();
    expect(screen.getByText("已复制 3 个项目。")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "清除 文件 通知" }));
    expect(onDismiss).toHaveBeenCalledWith(7);
    await user.click(screen.getByRole("button", { name: "全部清除" }));
    expect(onClear).toHaveBeenCalledOnce();
  });

  it("exposes native menu-bar actions", async () => {
    const user = userEvent.setup();
    const onOpenAbout = vi.fn();

    render(
      <MacMenuBar
        controlCenterOpen={false}
        notificationsOpen={false}
        liquidGlassOpen={false}
        onOpenSpotlight={vi.fn()}
        onToggleControlCenter={vi.fn()}
        onToggleNotifications={vi.fn()}
        onToggleLiquidGlass={vi.fn()}
        onOpenAbout={onOpenAbout}
        onOpenFiles={vi.fn()}
        onOpenSettings={vi.fn()}
        appStoreAvailable={false}
        onOpenAppStore={vi.fn()}
        onOpenLaunchpad={vi.fn()}
        systemCapabilities={{
          lock: false,
          logout: false,
          suspend: false,
          restart: false,
          shutdown: false,
        }}
        onLockScreen={vi.fn()}
        onSystemAction={vi.fn()}
      />,
    );

    await user.click(screen.getByLabelText("ECHO 菜单"));
    await user.click(screen.getByRole("button", { name: "关于本机" }));

    expect(onOpenAbout).toHaveBeenCalledOnce();
  });

  it("opens Control Center from the Wi-Fi and battery status items", async () => {
    const user = userEvent.setup();
    const onToggleControlCenter = vi.fn();

    render(
      <MacMenuBar
        showBattery
        showWifi
        controlCenterOpen={false}
        notificationsOpen={false}
        liquidGlassOpen={false}
        onOpenSpotlight={vi.fn()}
        onToggleControlCenter={onToggleControlCenter}
        onToggleNotifications={vi.fn()}
        onToggleLiquidGlass={vi.fn()}
        onOpenAbout={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenSettings={vi.fn()}
        appStoreAvailable={false}
        onOpenAppStore={vi.fn()}
        onOpenLaunchpad={vi.fn()}
        systemCapabilities={{
          lock: false,
          logout: false,
          suspend: false,
          restart: false,
          shutdown: false,
        }}
        onLockScreen={vi.fn()}
        onSystemAction={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Wi-Fi" }));
    await user.click(screen.getByRole("button", { name: "电池" }));

    expect(onToggleControlCenter).toHaveBeenCalledTimes(2);
  });

  it("hides battery and Wi-Fi icons by default outside native shell", () => {
    const { rerender } = render(
      <MacMenuBar
        controlCenterOpen={false}
        notificationsOpen={false}
        liquidGlassOpen={false}
        onOpenSpotlight={vi.fn()}
        onToggleControlCenter={vi.fn()}
        onToggleNotifications={vi.fn()}
        onOpenAbout={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenSettings={vi.fn()}
        appStoreAvailable={false}
        onOpenAppStore={vi.fn()}
        onOpenLaunchpad={vi.fn()}
        systemCapabilities={{
          lock: false,
          logout: false,
          restart: false,
          shutdown: false,
        }}
        onLockScreen={vi.fn()}
        onSystemAction={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "电池" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Wi-Fi" }),
    ).not.toBeInTheDocument();

    rerender(
      <MacMenuBar
        controlCenterOpen={false}
        notificationsOpen={false}
        liquidGlassOpen={false}
        onOpenSpotlight={vi.fn()}
        onToggleControlCenter={vi.fn()}
        onToggleNotifications={vi.fn()}
        onOpenAbout={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenSettings={vi.fn()}
        appStoreAvailable={false}
        onOpenAppStore={vi.fn()}
        onOpenLaunchpad={vi.fn()}
        systemCapabilities={{
          lock: false,
          logout: false,
          restart: false,
          shutdown: false,
        }}
        systemControls={{
          nativeShell: true,
          battery: { present: false, percentage: null, charging: false },
          wifi: { enabled: true, connection: "Echo Lab" },
          bluetooth: { enabled: true },
          display: { available: true, brightness: 80 },
          audio: { available: true, volume: 60, muted: false },
        }}
        onLockScreen={vi.fn()}
        onSystemAction={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Wi-Fi Echo Lab" }),
    ).toBeInTheDocument();
  });

  it("keeps the active application name distinct from the File menu", () => {
    render(
      <MacMenuBar
        controlCenterOpen={false}
        notificationsOpen={false}
        liquidGlassOpen={false}
        onOpenSpotlight={vi.fn()}
        onToggleControlCenter={vi.fn()}
        onToggleNotifications={vi.fn()}
        onToggleLiquidGlass={vi.fn()}
        onOpenAbout={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenSettings={vi.fn()}
        appStoreAvailable={false}
        onOpenAppStore={vi.fn()}
        onOpenLaunchpad={vi.fn()}
        systemCapabilities={{
          lock: false,
          logout: false,
          suspend: false,
          restart: false,
          shutdown: false,
        }}
        onLockScreen={vi.fn()}
        onSystemAction={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: "文件管理器", exact: true }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "工作空间", exact: true }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "编排与审计", exact: true }),
    ).toBeInTheDocument();
  });

  it("exposes functional ECHO OS menus without dead shell placeholders", async () => {
    const user = userEvent.setup();
    const onOpenTaskSpace = vi.fn();
    render(
      <MacMenuBar
        activeApp="照片"
        controlCenterOpen={false}
        notificationsOpen={false}
        liquidGlassOpen={false}
        onOpenSpotlight={vi.fn()}
        onToggleControlCenter={vi.fn()}
        onToggleNotifications={vi.fn()}
        onToggleLiquidGlass={vi.fn()}
        onOpenAbout={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenSettings={vi.fn()}
        appStoreAvailable={false}
        onOpenAppStore={vi.fn()}
        onOpenLaunchpad={vi.fn()}
        onToggleMissionControl={vi.fn()}
        pendingApprovalCount={2}
        onOpenTaskSpace={onOpenTaskSpace}
        systemCapabilities={{
          lock: false,
          logout: false,
          suspend: false,
          restart: false,
          shutdown: false,
        }}
        onLockScreen={vi.fn()}
        onSystemAction={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "帮助", exact: true }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "全局搜索" })).toHaveAttribute(
      "title",
      expect.stringContaining("全局指挥中心"),
    );

    const approvalPill = screen.getByTestId("menubar-pending-approvals");
    expect(approvalPill).toHaveTextContent("待审批 2");
    await user.click(approvalPill);
    expect(onOpenTaskSpace).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "照片", exact: true }));
    expect(screen.getByRole("button", { name: "关于 照片" })).toBeEnabled();
    expect(screen.getByRole("button", { name: /设置…/ })).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: /隐藏 照片/ }),
    ).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    await user.click(
      screen.getByRole("button", { name: "编排与审计", exact: true }),
    );
    expect(screen.getByRole("button", { name: /^调度中心/ })).toHaveTextContent(
      /^调度中心F3$/,
    );
    expect(screen.getByRole("button", { name: "切换全屏显示" })).toBeEnabled();
  });

  it("lets the keyboard reach and walk the menu-bar menus", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();

    render(
      <MacMenuBar
        activeApp="照片"
        controlCenterOpen={false}
        notificationsOpen={false}
        liquidGlassOpen={false}
        onOpenSpotlight={vi.fn()}
        onToggleControlCenter={vi.fn()}
        onToggleNotifications={vi.fn()}
        onToggleLiquidGlass={vi.fn()}
        onOpenAbout={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenSettings={onOpenSettings}
        appStoreAvailable={false}
        onOpenAppStore={vi.fn()}
        onOpenLaunchpad={vi.fn()}
        systemCapabilities={{
          lock: false,
          logout: false,
          suspend: false,
          restart: false,
          shutdown: false,
        }}
        onLockScreen={vi.fn()}
        onSystemAction={vi.fn()}
      />,
    );

    // The first Tab lands on the Echo menu; arrows move between titles.
    await user.tab();
    expect(screen.getByLabelText("ECHO 菜单")).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    const appTitle = screen.getByRole("button", { name: "照片", exact: true });
    expect(appTitle).toHaveFocus();
    expect(appTitle).toHaveAttribute("aria-expanded", "false");

    // Down opens the menu on its first item and walks the items.
    await user.keyboard("{ArrowDown}");
    expect(appTitle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "关于 照片" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: /设置…/ })).toHaveFocus();

    // With a menu open, Right moves to the next menu's first item.
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("button", { name: /文件与资产/ })).toHaveFocus();
    expect(
      screen.queryByRole("button", { name: "关于 照片" }),
    ).not.toBeInTheDocument();

    // Escape closes it back onto its title.
    await user.keyboard("{Escape}");
    const workspaceTitle = screen.getByRole("button", {
      name: "工作空间",
      exact: true,
    });
    expect(workspaceTitle).toHaveFocus();
    expect(workspaceTitle).toHaveAttribute("aria-expanded", "false");

    // Enter on an item runs it.
    await user.keyboard("{ArrowLeft}{ArrowDown}{ArrowDown}{Enter}");
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });

  it("only enables power actions exposed by the native shell", async () => {
    const user = userEvent.setup();
    const onSystemAction = vi.fn();
    const onLockScreen = vi.fn();

    render(
      <MacMenuBar
        controlCenterOpen={false}
        notificationsOpen={false}
        liquidGlassOpen={false}
        onOpenSpotlight={vi.fn()}
        onToggleControlCenter={vi.fn()}
        onToggleNotifications={vi.fn()}
        onToggleLiquidGlass={vi.fn()}
        onOpenAbout={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenSettings={vi.fn()}
        appStoreAvailable={false}
        onOpenAppStore={vi.fn()}
        onOpenLaunchpad={vi.fn()}
        systemCapabilities={{
          lock: true,
          logout: true,
          suspend: false,
          restart: true,
          shutdown: true,
        }}
        onLockScreen={onLockScreen}
        onSystemAction={onSystemAction}
      />,
    );

    await user.click(screen.getByLabelText("ECHO 菜单"));
    expect(screen.getByRole("button", { name: "睡眠…" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "重新启动…" }));
    expect(onSystemAction).toHaveBeenCalledWith("restart");

    await user.click(screen.getByLabelText("ECHO 菜单"));
    await user.click(screen.getByRole("button", { name: /锁定屏幕/ }));
    expect(onLockScreen).toHaveBeenCalledOnce();

    await user.click(screen.getByLabelText("ECHO 菜单"));
    await user.click(screen.getByRole("button", { name: "退出登录…" }));
    expect(onSystemAction).toHaveBeenCalledWith("logout");
  });

  it("requires explicit confirmation before a destructive system action", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();

    render(
      <MacSystemActionDialog
        action="shutdown"
        busy={false}
        error={null}
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    expect(
      screen.getByRole("alertdialog", { name: "关闭 ECHO OS？" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "关机" }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it("closes the About dialog and cancels a system action with Escape", async () => {
    const user = userEvent.setup();
    const onCloseAbout = vi.fn();
    const onCancelAction = vi.fn();

    const about = render(
      <MacAboutDialog
        open
        onClose={onCloseAbout}
        onOpenSettings={vi.fn()}
        agentHealth={unverifiedAgentHealth}
      />,
    );
    expect(screen.getByRole("dialog", { name: "关于本机" })).toHaveAttribute(
      "aria-modal",
      "true",
    );
    await user.keyboard("{Escape}");
    expect(onCloseAbout).toHaveBeenCalledOnce();
    about.unmount();

    render(
      <MacSystemActionDialog
        action="restart"
        busy={false}
        error={null}
        onCancel={onCancelAction}
        onConfirm={vi.fn()}
      />,
    );
    await user.keyboard("{Escape}");
    expect(onCancelAction).toHaveBeenCalledOnce();
  });

  it("opens the native app store when the OS exposes it", async () => {
    const user = userEvent.setup();
    const onOpenAppStore = vi.fn();

    render(
      <MacMenuBar
        controlCenterOpen={false}
        notificationsOpen={false}
        liquidGlassOpen={false}
        onOpenSpotlight={vi.fn()}
        onToggleControlCenter={vi.fn()}
        onToggleNotifications={vi.fn()}
        onToggleLiquidGlass={vi.fn()}
        onOpenAbout={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenSettings={vi.fn()}
        appStoreAvailable
        onOpenAppStore={onOpenAppStore}
        onOpenLaunchpad={vi.fn()}
        systemCapabilities={{
          lock: false,
          logout: false,
          suspend: false,
          restart: false,
          shutdown: false,
        }}
        onLockScreen={vi.fn()}
        onSystemAction={vi.fn()}
      />,
    );

    await user.click(screen.getByLabelText("ECHO 菜单"));
    await user.click(screen.getByRole("button", { name: "应用中心…" }));
    expect(onOpenAppStore).toHaveBeenCalledOnce();
  });

  it("switches liquid glass style and optical intensity explicitly", async () => {
    const user = userEvent.setup();
    const onStyleChange = vi.fn();
    const onIntensityChange = vi.fn();
    const onTuningChange = vi.fn();
    const onResetTuning = vi.fn();

    render(
      <MacLiquidGlassPanel
        open
        style="crystal"
        intensity="balanced"
        tuning={DEFAULT_LIQUID_GLASS_TUNING}
        onStyleChange={onStyleChange}
        onIntensityChange={onIntensityChange}
        onTuningChange={onTuningChange}
        onResetTuning={onResetTuning}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: /晶透/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("group", { name: "材质模式" })).toBeVisible();
    expect(screen.getByRole("group", { name: "动效强度" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "应用净透液态预设" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /柔光/ }));
    await user.click(screen.getByRole("button", { name: "沉浸", exact: true }));
    await user.click(screen.getByRole("button", { name: "使用暖金滤镜" }));
    await user.click(
      screen.getByRole("button", { name: "恢复全部默认玻璃设置" }),
    );
    fireEvent.change(screen.getByRole("slider", { name: "透明度" }), {
      target: { value: "84" },
    });

    expect(onStyleChange).toHaveBeenCalledWith("softlight");
    expect(onIntensityChange).toHaveBeenCalledWith("strong");
    expect(onTuningChange).toHaveBeenCalledWith({ tint: "#ffe4b8" });
    expect(onTuningChange).toHaveBeenCalledWith({ transparency: 84 });
    expect(onResetTuning).toHaveBeenCalledOnce();
    expect(screen.getByRole("slider", { name: "透明度" })).toHaveValue("72");
    expect(screen.getByRole("slider", { name: "磨砂度" })).toHaveValue("32");
    expect(screen.getByRole("slider", { name: "折射率" })).toHaveValue("60");
    expect(screen.getByRole("slider", { name: "光学厚度" })).toHaveValue("8");
    expect(screen.getByRole("slider", { name: "色散 Δn" })).toHaveValue("8");
  });

  it("exposes the liquid glass studio from the menu bar", async () => {
    const user = userEvent.setup();
    const onToggleLiquidGlass = vi.fn();

    render(
      <MacMenuBar
        controlCenterOpen={false}
        notificationsOpen={false}
        liquidGlassOpen={false}
        onOpenSpotlight={vi.fn()}
        onToggleControlCenter={vi.fn()}
        onToggleNotifications={vi.fn()}
        onToggleLiquidGlass={onToggleLiquidGlass}
        onOpenAbout={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenSettings={vi.fn()}
        appStoreAvailable={false}
        onOpenAppStore={vi.fn()}
        onOpenLaunchpad={vi.fn()}
        systemCapabilities={{
          lock: false,
          logout: false,
          suspend: false,
          restart: false,
          shutdown: false,
        }}
        onLockScreen={vi.fn()}
        onSystemAction={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "流光玻璃设置" }));
    expect(onToggleLiquidGlass).toHaveBeenCalledOnce();
  });

  it("switches desktop atmosphere themes and closes on Escape from the liquid glass panel", async () => {
    const user = userEvent.setup();
    const onDesktopThemeChange = vi.fn();
    const onClose = vi.fn();

    render(
      <MacLiquidGlassPanel
        open={true}
        style="crystal"
        intensity="regular"
        tuning={DEFAULT_LIQUID_GLASS_TUNING}
        desktopTheme="theme-white"
        onDesktopThemeChange={onDesktopThemeChange}
        onStyleChange={vi.fn()}
        onIntensityChange={vi.fn()}
        onTuningChange={vi.fn()}
        onResetTuning={vi.fn()}
        onClose={onClose}
      />,
    );

    expect(screen.getByRole("group", { name: "桌面环境主题" })).toBeVisible();
    const whiteBtn = screen.getByRole("button", { name: /雪白/ });
    const glassBtn = screen.getByRole("button", { name: /神经玻璃/ });
    const darkBtn = screen.getByRole("button", { name: /石墨/ });

    expect(whiteBtn).toHaveAttribute("aria-pressed", "true");
    expect(glassBtn).toHaveAttribute("aria-pressed", "false");
    expect(darkBtn).toHaveAttribute("aria-pressed", "false");

    await user.click(glassBtn);
    expect(onDesktopThemeChange).toHaveBeenCalledWith("theme-glass");

    await user.click(darkBtn);
    expect(onDesktopThemeChange).toHaveBeenCalledWith("theme-dark");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("provides a quick desktop theme toggle in the menu bar", async () => {
    const user = userEvent.setup();
    const onToggleTheme = vi.fn();

    render(
      <MacMenuBar
        controlCenterOpen={false}
        notificationsOpen={false}
        liquidGlassOpen={false}
        desktopTheme="theme-glass"
        onToggleTheme={onToggleTheme}
        onOpenSpotlight={vi.fn()}
        onToggleControlCenter={vi.fn()}
        onToggleNotifications={vi.fn()}
        onToggleLiquidGlass={vi.fn()}
        onOpenAbout={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenSettings={vi.fn()}
        appStoreAvailable={false}
        onOpenAppStore={vi.fn()}
        onOpenLaunchpad={vi.fn()}
        systemCapabilities={{
          lock: false,
          logout: false,
          suspend: false,
          restart: false,
          shutdown: false,
        }}
        onLockScreen={vi.fn()}
        onSystemAction={vi.fn()}
      />,
    );

    const themeToggle = screen.getByRole("button", {
      name: "快速切换桌面主题",
    });
    expect(themeToggle).toBeVisible();
    await user.click(themeToggle);
    expect(onToggleTheme).toHaveBeenCalledOnce();
  });

  it("renders collapsed workspace capsule and toggles options via dropdown", async () => {
    const user = userEvent.setup();
    const onToggleMode = vi.fn();

    const { rerender } = render(
      <MacWorkspaceDropdown
        desktopMode="workspace"
        onToggleMode={onToggleMode}
      />,
    );

    const trigger = screen.getByRole("button", { name: "空间与模式控制" });
    expect(trigger).toBeVisible();
    expect(trigger).toHaveTextContent("多窗口工作台");
    // One line at any width; at phone width the label is screen-reader only.
    expect(trigger).toHaveClass("whitespace-nowrap", "shrink-0");
    expect(screen.getByText("多窗口工作台")).toHaveClass("max-sm:sr-only");

    // Open dropdown
    await user.click(trigger);
    expect(screen.getByText("桌面模式")).toBeVisible();
    expect(screen.queryByText("协作空间")).not.toBeInTheDocument();

    // Switch to pure mode
    await user.click(screen.getByRole("button", { name: /意图纯净态/ }));
    expect(onToggleMode).toHaveBeenCalledOnce();

    // Re-render in pure mode
    rerender(
      <MacWorkspaceDropdown
        desktopMode="pure"
        onToggleMode={onToggleMode}
      />,
    );
    expect(
      screen.getByRole("button", { name: "空间与模式控制" }),
    ).toHaveTextContent("意图纯净态");
  });

  it("navigates Command Hub sections via keyboard ArrowDown/Enter and triggers focus/layout presets", async () => {
    const user = userEvent.setup();
    const onFocusWindow = vi.fn();
    const onRunCommand = vi.fn();
    const onSelectAgent = vi.fn();
    const onClose = vi.fn();

    render(
      <MacSpotlight
        open
        query=""
        apps={apps}
        windows={[
          {
            id: "w-1",
            title: "工作台 · 新对话",
            subtitle: "/workspace/realtime/new",
            focused: true,
            onFocus: onFocusWindow,
          },
        ]}
        quickCommands={[
          {
            id: "cmd-coding",
            label: "编程双栏（工作台 + 浏览器）",
            shortcut: "布局",
            onRun: onRunCommand,
          },
        ]}
        agents={[
          {
            id: "eve",
            name: "Eve",
            avatarUrl: "https://cdn.example.invalid/eve.png",
            description: "私人秘书",
            onSelect: onSelectAgent,
          },
        ]}
        recentTasks={[
          {
            id: "t-1",
            title: "周报总结",
            statusLabel: "进行中",
            agentName: "Eve",
            onOpen: vi.fn(),
          },
        ]}
        onQueryChange={vi.fn()}
        onClose={onClose}
        onSubmit={vi.fn()}
      />,
    );

    const hub = screen.getByTestId("spotlight-command-hub");
    expect(hub).toHaveTextContent("已打开窗口");
    expect(hub).toHaveTextContent("办公快捷命令");
    expect(hub).toHaveTextContent("Agent 团队");
    expect(hub).toHaveTextContent("最近任务");

    const input =
      screen.getByPlaceholderText("搜索应用、系统指令或直接交代 Echo 任务…");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onRunCommand).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();

    const onToggleFocusMode = vi.fn();
    const onApplyLayoutPreset = vi.fn();
    render(
      <MacWorkspaceDropdown
        desktopMode="workspace"
        onToggleMode={vi.fn()}
        focusMode
        onToggleFocusMode={onToggleFocusMode}
        onApplyLayoutPreset={onApplyLayoutPreset}
      />,
    );
    expect(screen.getByTestId("workspace-focus-badge")).toHaveTextContent(
      "专注",
    );
    await user.click(screen.getByRole("button", { name: "空间与模式控制" }));
    await user.click(screen.getByTestId("workspace-focus-toggle"));
    expect(onToggleFocusMode).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "空间与模式控制" }));
    expect(screen.getByText("桌面模式")).toBeVisible();
    expect(screen.queryByText("协作空间")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("workspace-preset-coding"));
    expect(onApplyLayoutPreset).toHaveBeenCalledWith("coding");

    await user.click(screen.getByRole("button", { name: "空间与模式控制" }));
    await user.click(screen.getByTestId("workspace-preset-research"));
    expect(onApplyLayoutPreset).toHaveBeenCalledWith("research");

    await user.click(screen.getByRole("button", { name: "空间与模式控制" }));
    await user.click(screen.getByTestId("workspace-preset-focus"));
    expect(onApplyLayoutPreset).toHaveBeenCalledWith("focus");

    await user.click(screen.getByRole("button", { name: "空间与模式控制" }));
    expect(
      screen.getByRole("dialog", { name: "空间与模式面板" }),
    ).toBeVisible();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(
      screen.queryByRole("dialog", { name: "空间与模式面板" }),
    ).not.toBeInTheDocument();
  });

  it("renders local file search results and clipboard history inside MacSpotlight", async () => {
    const win = window as unknown as Record<string, unknown>;
    const prevEcho = win.echo;
    const searchFiles = vi.fn().mockResolvedValue([
      {
        name: "Echo-Plan-2026.md",
        path: "C:/Users/Test/Documents/Echo-Plan-2026.md",
        folder: "Documents",
        kind: "file",
      },
    ]);
    const getHistory = vi.fn().mockResolvedValue([
      {
        id: "clip-9",
        text: "Echo clipboard snippet",
        preview: "Echo clipboard snippet",
      },
    ]);
    win.echo = {
      desktop: { searchFiles, openItem: vi.fn() },
      clipboard: { getHistory, writeText: vi.fn() },
    };

    try {
      render(
        <MacSpotlight
          open
          query="Echo"
          apps={[]}
          onQueryChange={vi.fn()}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />,
      );
      await waitFor(() => {
        expect(screen.getByTestId("spotlight-file-Echo-Plan-2026.md")).toBeInTheDocument();
      });
      expect(screen.getByTestId("spotlight-clip-clip-9")).toHaveTextContent(
        "Echo clipboard snippet",
      );
    } finally {
      if (prevEcho === undefined) delete win.echo;
      else win.echo = prevEcho;
    }
  });

  it("wires Focus mode, live battery, and Echo Chromium toggle in MacControlCenter plus Calendar navigation in MacNotificationCenter", async () => {
    const user = userEvent.setup();
    const onToggleFocusMode = vi.fn();
    const launchBrowser = vi.fn().mockResolvedValue({ available: true, running: true });
    const win = window as unknown as Record<string, unknown>;
    const prevEcho = win.echo;
    win.echo = {
      isEchoShell: true,
      echoBrowser: {
        getStatus: vi.fn().mockResolvedValue({ available: true, running: false }),
        launch: launchBrowser,
      },
    };

    try {
      render(
        <MacControlCenter
          open
          onClose={vi.fn()}
          onOpenSettings={vi.fn()}
          focusMode
          onToggleFocusMode={onToggleFocusMode}
          systemControls={{
            nativeShell: true,
            wifi: { available: true, enabled: true, connection: "EchoWiFi" },
            bluetooth: { available: false, present: false, enabled: null },
            audio: { available: true, volume: 60, muted: false },
            display: { available: true, brightness: 80 },
            battery: { present: true, percentage: 91, state: "charging" },
          }}
        />,
      );

      const focusTile = screen.getByTestId("control-center-focus-tile");
      expect(focusTile).toHaveAttribute("aria-pressed", "true");
      await user.click(focusTile);
      expect(onToggleFocusMode).toHaveBeenCalledOnce();
      expect(screen.getByTestId("control-center-battery")).toHaveTextContent("91%");

      const browserBtn = await screen.findByTestId("control-center-echo-browser");
      await user.click(browserBtn);
      await waitFor(() => expect(launchBrowser).toHaveBeenCalledOnce());

      render(<MacNotificationCenter open onClose={vi.fn()} />);
      const today = new Date();
      const thisMonthLabel = `${today.getFullYear()}年${today.getMonth() + 1}月`;
      const nextDate = new Date(today.getFullYear(), today.getMonth() + 1, 1);
      const nextMonthLabel = `${nextDate.getFullYear()}年${nextDate.getMonth() + 1}月`;

      expect(screen.getByTestId("calendar-today")).toHaveTextContent(thisMonthLabel);
      await user.click(screen.getByTestId("calendar-next-month"));
      expect(screen.getByTestId("calendar-today")).toHaveTextContent(nextMonthLabel);
      await user.click(screen.getByTestId("calendar-today"));
      expect(screen.getByTestId("calendar-today")).toHaveTextContent(thisMonthLabel);
    } finally {
      if (prevEcho === undefined) delete win.echo;
      else win.echo = prevEcho;
    }
  });

  it("evaluates Spotlight math & unit conversions and toggles Control Center mute", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue({ ok: true });
    const setAudioMuted = vi.fn().mockResolvedValue({ ok: true });
    const win = window as unknown as Record<string, unknown>;
    const prevEcho = win.echo;
    win.echo = {
      clipboard: { writeText },
      systemControls: { setAudioMuted },
    };

    try {
      const { rerender } = render(
        <MacSpotlight
          open
          query="(128+64)*3.5"
          apps={[]}
          onQueryChange={vi.fn()}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />,
      );
      expect(screen.getByTestId("spotlight-calc-result")).toHaveTextContent("672");
      await user.click(screen.getByTestId("spotlight-calc-result"));
      expect(writeText).toHaveBeenCalledWith("672");

      rerender(
        <MacSpotlight
          open
          query="32gb to mb"
          apps={[]}
          onQueryChange={vi.fn()}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />,
      );
      expect(screen.getByTestId("spotlight-calc-result")).toHaveTextContent("32768 MB");

      rerender(
        <MacSpotlight
          open
          query="25c to f"
          apps={[]}
          onQueryChange={vi.fn()}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />,
      );
      expect(screen.getByTestId("spotlight-calc-result")).toHaveTextContent("77 °F");

      render(
        <MacControlCenter
          open
          onClose={vi.fn()}
          onOpenSettings={vi.fn()}
          systemControls={{
            nativeShell: true,
            wifi: { available: false, enabled: null, connection: null },
            bluetooth: { available: false, present: false, enabled: null },
            audio: { available: true, volume: 65, muted: false },
            display: { available: false, brightness: null },
          }}
        />,
      );
      const muteBtn = screen.getByTestId("control-center-mute-btn");
      expect(muteBtn).toHaveAttribute("aria-pressed", "false");
      await user.click(muteBtn);
      expect(setAudioMuted).toHaveBeenCalledWith(true);

      win.echo = {
        desktop: {
          searchFiles: vi.fn().mockResolvedValue([
            {
              name: "meeting.md",
              path: "C:/Users/Test/Documents/meeting.md",
              folder: "Documents",
              kind: "file",
              matchKind: "content",
              snippet: "…approved RK3588 budget…",
            },
          ]),
          readFilePreview: vi.fn().mockResolvedValue({
            ok: true,
            kind: "text",
            name: "meeting.md",
            text: "# RK3588 Summit Notes\nZero-Electron OS Ready",
          }),
        },
        systemControls: {
          listAudioSinks: vi.fn().mockResolvedValue({
            ok: true,
            sinks: [
              { id: 1, name: "Built-in Speaker", isDefault: true },
              { id: 2, name: "Echo AirPods Pro", isDefault: false },
            ],
          }),
          setDefaultAudioSink: vi.fn().mockResolvedValue({
            ok: true,
            sinks: [
              { id: 1, name: "Built-in Speaker", isDefault: false },
              { id: 2, name: "Echo AirPods Pro", isDefault: true },
            ],
          }),
        },
        kvm: {
          getState: vi.fn().mockResolvedValue({ serverRunning: false, serverPort: null }),
          startServer: vi.fn().mockResolvedValue({ serverRunning: true, serverPort: 49201 }),
        },
      };
      const spotlightOnClose = vi.fn();
      render(
        <MacSpotlight
          open
          query="RK3588"
          apps={[]}
          onQueryChange={vi.fn()}
          onClose={spotlightOnClose}
          onSubmit={vi.fn()}
        />,
      );
      const hit = await screen.findByTestId("spotlight-file-meeting.md");
      expect(hit).toHaveTextContent("内容命中");
      expect(hit).toHaveTextContent("approved RK3588 budget");

      // QuickLook modal preview & Escape dismisses QuickLook before Spotlight
      await user.click(screen.getByTestId("spotlight-preview-btn-meeting.md"));
      const qlModal = await screen.findByTestId("spotlight-quicklook-modal");
      expect(qlModal).toHaveTextContent("Zero-Electron OS Ready");
      fireEvent.keyDown(
        screen.getAllByPlaceholderText("搜索应用、系统指令或直接交代 Echo 任务…").at(-1)!,
        { key: "Escape" },
      );
      expect(screen.queryByTestId("spotlight-quicklook-modal")).toBeNull();
      expect(spotlightOnClose).not.toHaveBeenCalled();

      // Control Center audio sink switcher + KVM quick toggle
      render(
        <MacControlCenter
          open
          onClose={vi.fn()}
          onOpenSettings={vi.fn()}
          systemControls={{
            nativeShell: true,
            wifi: { available: false, enabled: null, connection: null },
            bluetooth: { available: false, present: false, enabled: null },
            audio: { available: true, volume: 65, muted: false },
            display: { available: false, brightness: null },
          }}
        />,
      );
      const sinkToggle = await screen.findByTestId("control-center-audio-sinks-toggle");
      expect(sinkToggle).toHaveTextContent("Built-in Speaker");
      await user.click(sinkToggle);
      await user.click(await screen.findByTestId("control-center-audio-sink-2"));
      expect((win.echo as { systemControls: { setDefaultAudioSink: ReturnType<typeof vi.fn> } }).systemControls.setDefaultAudioSink).toHaveBeenCalledWith(2);

      const ccKvm = await screen.findByTestId("control-center-kvm-toggle");
      await user.click(ccKvm);
      await waitFor(() => {
        expect(screen.getByTestId("control-center-kvm-toggle")).toHaveTextContent("KVM 运行中");
      });
    } finally {
      if (prevEcho === undefined) delete win.echo;
      else win.echo = prevEcho;
    }
  });

  it("renders MacDynamicPill only when AI/KVM/recording activity is present", async () => {
    const user = userEvent.setup();
    const onOpenTaskSpace = vi.fn();
    const { rerender } = render(
      <MacDynamicPill
        activeTaskCount={0}
        pendingApprovalCount={0}
        onOpenTaskSpace={onOpenTaskSpace}
      />,
    );
    expect(screen.queryByTestId("mac-dynamic-pill")).toBeNull();

    rerender(
      <MacDynamicPill
        activeTaskCount={2}
        pendingApprovalCount={0}
        onOpenTaskSpace={onOpenTaskSpace}
      />,
    );
    const pill = screen.getByTestId("mac-dynamic-pill");
    expect(pill).toHaveTextContent("AI 运行中 · 2 项");
    await user.click(pill);
    expect(onOpenTaskSpace).toHaveBeenCalledOnce();

    fireEvent(
      window,
      new CustomEvent(DYNAMIC_PILL_ACTIVITY_EVENT, {
        detail: { label: "已推送跨端剪贴板", tone: "emerald", durationMs: 3000 },
      }),
    );
    expect(await screen.findByTestId("mac-dynamic-pill")).toHaveTextContent(
      "已推送跨端剪贴板",
    );
  });

  it("renders live actionable items in MacNotificationCenter, mission queue popover in MacDynamicPill, and zero-script ThemeProvider", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    const onDismiss = vi.fn();
    const onCloseNc = vi.fn();

    const ncRender = render(
      <MacNotificationCenter
        open
        onClose={onCloseNc}
        actionableItems={[
          {
            id: "task-1",
            appName: "Eve",
            summary: "等待审批 · 整理桌面文件夹",
            body: "需要设备管理员确认",
            updatedAt: "2026-12-07T10:30:00Z",
            tone: "amber",
            actionLabel: "查看任务",
            onAction,
            onDismiss,
          },
        ]}
      />,
    );

    expect(screen.getByTestId("notification-card-task-1")).toHaveTextContent(
      "等待审批 · 整理桌面文件夹",
    );
    await user.click(screen.getByTestId("notification-action-task-1"));
    expect(onCloseNc).toHaveBeenCalledOnce();
    expect(onAction).toHaveBeenCalledOnce();
    ncRender.unmount();

    const onOpenTask = vi.fn();
    const onApproveTask = vi.fn();
    const pillRender = render(
      <MacDynamicPill
        activeTaskCount={1}
        pendingApprovalCount={1}
        liveTasks={[
          {
            id: "t-9",
            title: "备份本周实验报告",
            statusLabel: "等待审批",
            agentName: "Eve",
            tone: "amber",
            needsApproval: true,
          },
        ]}
        onOpenTaskSpace={vi.fn()}
        onOpenTask={onOpenTask}
        onApproveTask={onApproveTask}
      />,
    );

    await user.click(screen.getByTestId("mac-dynamic-pill"));
    expect(screen.getByTestId("dynamic-pill-popover")).toHaveTextContent(
      "备份本周实验报告",
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("dynamic-pill-popover")).toBeNull();

    await user.click(screen.getByTestId("mac-dynamic-pill"));
    await user.click(screen.getByTestId("dynamic-pill-approve-t-9"));
    expect(onApproveTask).toHaveBeenCalledWith("t-9", "approve");
    pillRender.unmount();

    const { container } = render(
      <MemoryRouter initialEntries={["/desktop"]}>
        <ThemeProvider defaultTheme="dark">
          <span>theme-ok</span>
        </ThemeProvider>
      </MemoryRouter>,
    );
    expect(container.querySelector("script")).toBeNull();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });
});
