import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import {
  MacAboutDialog,
  MacControlCenter,
  MacLiquidGlassPanel,
  MacMenuBar,
  MacNotificationCenter,
  MacSystemActionDialog,
} from "./macos-shell";
import { DEFAULT_LIQUID_GLASS_TUNING } from "./liquid-glass-settings";
import { unverifiedAgentHealth } from "./macos-shell.test-helpers";

describe("Echo desktop shell · menu bar & control center", () => {  it("toggles Wi-Fi in Control Center", async () => {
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
    const onOpenDecisionInbox = vi.fn();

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
        onOpenDecisionInbox={onOpenDecisionInbox}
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

    // A quiet desktop has no approval icon in the Dock.
    await user.click(screen.getByLabelText("ECHO 菜单"));
    await user.click(screen.getByRole("button", { name: "审批收件箱" }));
    expect(onOpenDecisionInbox).toHaveBeenCalledOnce();
    expect(screen.getByLabelText("ECHO 菜单")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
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

});
