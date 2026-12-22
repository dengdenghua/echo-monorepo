import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import {
  MacControlCenter,
  MacLiquidGlassPanel,
  MacMenuBar,
  MacNotificationCenter,
  MacSpotlight,
  MacWorkspaceDropdown,
} from "./macos-shell";
import {
  DYNAMIC_PILL_ACTIVITY_EVENT,
  MacDynamicPill,
} from "./shell/mac-dynamic-pill";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@/components/theme-provider";
import { DEFAULT_LIQUID_GLASS_TUNING } from "./liquid-glass-settings";
import { apps } from "./macos-shell.test-helpers";

describe("Echo desktop shell · controls, spotlight & dynamic pill", () => {  it("switches desktop atmosphere themes and closes on Escape from the liquid glass panel", async () => {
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

  it("shows the current desktop mode and explains switching windows", async () => {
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
    expect(trigger).toHaveAccessibleDescription("多窗口工作台");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    // One line at any width; at phone width the label is screen-reader only.
    expect(trigger).toHaveClass("whitespace-nowrap", "shrink-0");
    expect(screen.getByText("多窗口工作台")).toHaveClass("max-sm:sr-only");

    // Open dropdown
    await user.click(trigger);
    expect(screen.getByText("桌面模式")).toBeVisible();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAttribute(
      "aria-controls",
      screen.getByRole("dialog").id,
    );
    expect(screen.getByText(/^(Alt\+D|⌥D)$/)).toBeVisible();
    expect(
      screen.getByRole("button", { name: /多窗口工作台.*恢复工作区窗口/ }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("协作空间")).not.toBeInTheDocument();

    // Switch to pure mode
    await user.click(
      screen.getByRole("button", { name: /简洁桌面.*收起工作区窗口/ }),
    );
    expect(onToggleMode).toHaveBeenCalledOnce();
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    // Re-render in pure mode
    rerender(
      <MacWorkspaceDropdown desktopMode="pure" onToggleMode={onToggleMode} />,
    );
    expect(trigger).toHaveTextContent("简洁桌面");
    await user.click(trigger);
    await user.click(screen.getByRole("button", { name: /简洁桌面/ }));
    expect(onToggleMode).toHaveBeenCalledOnce();
  });

  it("navigates the workspace panel by keyboard and releases focus on Tab out", async () => {
    const user = userEvent.setup();
    const onSelectSpace = vi.fn();
    render(
      <>
        <MacWorkspaceDropdown
          desktopMode="workspace"
          onToggleMode={vi.fn()}
          spaces={[
            { id: "a", name: "设计" },
            { id: "b", name: "调研" },
          ]}
          activeSpaceId="a"
          onSelectSpace={onSelectSpace}
        />
        <button type="button">下一项</button>
      </>,
    );
    const trigger = screen.getByRole("button", { name: "空间与模式控制" });
    expect(trigger).toHaveAccessibleDescription("多窗口工作台，设计");
    await user.tab();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: /多窗口工作台/ })).toHaveFocus();
    await user.keyboard("{Home}");
    expect(screen.getByRole("button", { name: /简洁桌面/ })).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("button", { name: "调研" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onSelectSpace).toHaveBeenCalledWith("b");
    expect(trigger).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: /简洁桌面/ })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("button", { name: "调研" })).toHaveFocus();
    await user.tab();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "下一项" })).toHaveFocus();
  });

  it("navigates Command Hub sections via keyboard ArrowDown/Enter", () => {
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
  });

  it("triggers focus and layout presets from the workspace menu", async () => {
    const user = userEvent.setup();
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
    const layouts = screen.getByRole("button", { name: "办公预设" });
    expect(layouts).toHaveAttribute("aria-expanded", "false");
    await user.click(layouts);
    expect(layouts).toHaveAttribute("aria-expanded", "true");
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

  it("renders close buttons for virtual desktops when multiple spaces exist and invokes onDeleteSpace", async () => {
    const user = userEvent.setup();
    const onDeleteSpace = vi.fn();
    render(
      <MacWorkspaceDropdown
        desktopMode="workspace"
        onToggleMode={vi.fn()}
        spaces={[
          { id: "space-1", name: "桌面 1" },
          { id: "space-2", name: "桌面 2" },
        ]}
        activeSpaceId="space-1"
        onSelectSpace={vi.fn()}
        onDeleteSpace={onDeleteSpace}
      />,
    );
    await user.click(screen.getByRole("button", { name: "空间与模式控制" }));
    const deleteBtn = screen.getByTestId("dropdown-delete-space-space-2");
    expect(deleteBtn).toHaveAttribute("aria-label", "关闭 桌面 2");
    await user.click(deleteBtn);
    expect(onDeleteSpace).toHaveBeenCalledWith("space-2");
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
