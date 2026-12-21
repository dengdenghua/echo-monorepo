import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WINDOW_TILE_EVENT } from "./app-window";
import { MissionControl, missionControlAppId } from "./mission-control";

describe("MissionControl Component", () => {
  const mockWindows = [
    { id: "win-1", title: "文件管理器", url: "/system/files" },
    { id: "win-2", title: "手机镜像", url: "/phone-mirror" },
    { id: "win-3", title: "Agent 工作台", url: "/workspace/agent" },
  ];

  it("does not render when closed", () => {
    const { container } = render(
      <MissionControl
        open={false}
        windows={mockWindows}
        onSelectWindow={vi.fn()}
        onCloseWindow={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders open windows cards and active window tag", () => {
    render(
      <MissionControl
        open={true}
        windows={mockWindows}
        activeWindowId="win-2"
        onSelectWindow={vi.fn()}
        onCloseWindow={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId("mission-control-overlay")).toBeInTheDocument();
    expect(screen.getByText("调度中心 · 窗口平铺全览")).toBeInTheDocument();
    expect(
      screen.getByText("当前空间 3 个窗口（共 3 个活动窗口）· 点击卡片切换"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("文件管理器").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("手机镜像").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Agent 工作台").length).toBeGreaterThanOrEqual(
      1,
    );
    expect(screen.getByText("当前活跃")).toBeInTheDocument();
  });

  it("shows each window's app icon and title, not its internal path", () => {
    render(
      <MissionControl
        open={true}
        windows={mockWindows}
        onSelectWindow={vi.fn()}
        onCloseWindow={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByText("/system/files")).not.toBeInTheDocument();
    expect(screen.queryByText("/phone-mirror")).not.toBeInTheDocument();
    const files = screen.getByTestId("mission-card-win-1");
    expect(
      files.querySelectorAll(
        '[data-app-id="system:files"] [data-echo-art="folder"] svg[data-art="liquid-glass"]',
      ),
    ).toHaveLength(2);
    const phone = screen.getByTestId("mission-card-win-2");
    expect(
      phone.querySelectorAll(
        '[data-app-id="echo:/phone-mirror"] [data-echo-art="phone"]',
      ),
    ).toHaveLength(2);
    const unknown = screen.getByTestId("mission-card-win-3");
    expect(unknown.querySelector("[data-echo-art]")).toBeNull();
    expect(unknown.querySelector(".lucide-app-window")).toBeTruthy();
  });

  it.each([
    ["/system/task-space", "system:tasks"],
    ["/system/device-link", "echo:/device-link"],
    ["/system/decision-inbox", "system:decision-inbox"],
    ["/workspace/organizations/45?mode=team", "echo:/workspace/organizations"],
    ["/workspace/knowledge/42#outline", "echo:/workspace/knowledge"],
    ["/workspace/realtime/thread-1", "echo:/workspace/realtime/new"],
    ["/workspace/observability/logs", "echo:/workspace/observability"],
    ["/workspace/settings/account", "system:settings"],
    ["/photos?tab=today", "echo:/photos"],
    ["/system/unknown", null],
  ] as const)("identifies the owning app of %s", (workspaceRoute, appId) => {
    expect(missionControlAppId({ ...mockWindows[0]!, workspaceRoute })).toBe(
      appId,
    );
  });

  it("uses a supplied native icon before the shared artwork at both sizes", () => {
    render(
      <MissionControl
        open
        windows={[{ ...mockWindows[0]!, iconUrl: "/native-file-icon.png" }]}
        onSelectWindow={vi.fn()}
        onCloseWindow={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const files = screen.getByTestId("mission-card-win-1");
    expect(
      files.querySelectorAll('img[src="/native-file-icon.png"]'),
    ).toHaveLength(2);
    expect(files.querySelector("[data-echo-art]")).toBeNull();
  });

  it("calls onSelectWindow and closes when clicking a window card", () => {
    const selectMock = vi.fn();
    const closeMock = vi.fn();

    render(
      <MissionControl
        open={true}
        windows={mockWindows}
        onSelectWindow={selectMock}
        onCloseWindow={vi.fn()}
        onClose={closeMock}
      />,
    );

    fireEvent.click(screen.getByTestId("mission-card-win-1"));
    expect(selectMock).toHaveBeenCalledWith("win-1");
  });

  it("calls onCloseWindow when clicking card close button", () => {
    const closeWinMock = vi.fn();

    render(
      <MissionControl
        open={true}
        windows={mockWindows}
        onSelectWindow={vi.fn()}
        onCloseWindow={closeWinMock}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("btn-close-card-win-2"));
    expect(closeWinMock).toHaveBeenCalledWith("win-2");
  });

  it("exits mission control on Escape key or close button", () => {
    const closeMock = vi.fn();

    render(
      <MissionControl
        open={true}
        windows={mockWindows}
        onSelectWindow={vi.fn()}
        onCloseWindow={vi.fn()}
        onClose={closeMock}
      />,
    );

    fireEvent.click(screen.getByTestId("btn-close-mission-control"));
    expect(closeMock).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(closeMock).toHaveBeenCalledTimes(2);
  });

  it("renders empty state when there are no open windows", () => {
    render(
      <MissionControl
        open={true}
        windows={[]}
        onSelectWindow={vi.fn()}
        onCloseWindow={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId("mission-control-empty")).toBeInTheDocument();
    expect(screen.getByText("当前空间没有打开的窗口")).toBeInTheDocument();
  });

  it("distinguishes an empty space from an empty desktop", () => {
    render(
      <MissionControl
        open
        windows={mockWindows}
        spaces={[{ id: "work", name: "工作" }, { id: "focus", name: "专注" }]}
        activeSpaceId="focus"
        windowSpaceMap={{ "win-1": "work", "win-2": "work", "win-3": "work" }}
        onSelectWindow={vi.fn()}
        onCloseWindow={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText(/当前空间 0 个窗口（共 3 个活动窗口）/)).toBeVisible();
    expect(screen.getByTestId("mission-control-empty")).toBeVisible();
    expect(screen.queryByText("当前活跃")).not.toBeInTheDocument();
  });

  it("supports arrow-key navigation, digit hotkeys, and card split-tiling", () => {
    const selectMock = vi.fn();
    const tiledEvents: unknown[] = [];
    const handler = (e: Event) =>
      tiledEvents.push((e as CustomEvent).detail);
    window.addEventListener(WINDOW_TILE_EVENT, handler);
    try {
      render(
        <MissionControl
          open={true}
          windows={mockWindows}
          activeWindowId="win-1"
          onSelectWindow={selectMock}
          onCloseWindow={vi.fn()}
          onClose={vi.fn()}
        />,
      );

      fireEvent.keyDown(window, { key: "ArrowRight" });
      fireEvent.keyDown(window, { key: "Enter" });
      expect(selectMock).toHaveBeenLastCalledWith("win-2");

      fireEvent.keyDown(window, { key: "3" });
      expect(selectMock).toHaveBeenLastCalledWith("win-3");

      fireEvent.click(screen.getByTestId("btn-tile-left-win-1"));
      expect(tiledEvents).toEqual([{ windowId: "win-1", mode: "left" }]);
      expect(selectMock).toHaveBeenLastCalledWith("win-1");
    } finally {
      window.removeEventListener(WINDOW_TILE_EVENT, handler);
    }
  });
});
