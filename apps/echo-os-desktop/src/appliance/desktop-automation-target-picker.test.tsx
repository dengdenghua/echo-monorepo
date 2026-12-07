import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAutomationTargetPicker } from "./desktop-automation-target-picker";
import { getRelayStatus } from "@/core/browser/api";
import {
  captureComputerAppshot,
  listComputerTargets,
} from "@/core/computer/api";

vi.mock("@/core/browser/api", () => ({
  getRelayStatus: vi.fn(),
}));

vi.mock("@/core/computer/api", () => ({
  listComputerTargets: vi.fn(),
  captureComputerAppshot: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

describe("DesktopAutomationTargetPicker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getRelayStatus).mockResolvedValue({
      connected: true,
      extension_version: "1.0.0",
      pending_commands: 0,
      active_tab: {
        id: 99,
        title: "Example Shop",
        url: "https://example.com/item",
      },
    });
    vi.mocked(listComputerTargets).mockResolvedValue({
      schema: "echo.automation_targets.v1",
      count: 1,
      backend: "uia",
      targets: [
        {
          kind: "desktop_window",
          source: "computer",
          id: "win32:1024:77",
          title: "订单 ERP",
          app_name: "ERP.exe",
          frontmost: true,
        },
      ],
    });
    vi.mocked(captureComputerAppshot).mockResolvedValue({
      schema: "echo.appshot.v1",
      ok: true,
      snapshot_id: "snap-1",
      created_at: 1700000000,
      target: {
        kind: "desktop_window",
        source: "computer",
        id: "win32:1024:77",
        title: "订单 ERP",
        app_name: "ERP.exe",
      },
      screenshot: {
        ok: true,
        data_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==",
      },
      accessibility: { available: true },
    });
  });

  it("lists Chrome Relay tab, OS window, and Echo work computer, and binds selection", async () => {
    const onChange = vi.fn();
    render(<DesktopAutomationTargetPicker value={null} onChange={onChange} />);

    fireEvent.click(screen.getByTestId("desktop-automation-target-trigger"));

    await waitFor(() => {
      expect(screen.getByTestId("automation-target-browser-tab")).toBeInTheDocument();
    });
    expect(screen.getByText("Example Shop")).toBeInTheDocument();
    expect(screen.getByText("订单 ERP")).toBeInTheDocument();
    expect(screen.getByTestId("automation-target-work-computer")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("automation-target-browser-tab"));
    expect(onChange).toHaveBeenCalledWith({
      kind: "target",
      target: expect.objectContaining({
        kind: "browser_tab",
        source: "browser_relay",
        id: "99",
        title: "Example Shop",
      }),
    });

    fireEvent.click(screen.getByTestId("desktop-automation-target-trigger"));
    await waitFor(() => {
      expect(listComputerTargets).toHaveBeenCalledTimes(2);
    });
    fireEvent.click(screen.getByTestId("automation-target-work-computer"));
    expect(onChange).toHaveBeenCalledWith({ kind: "work-computer" });
  });

  it("captures Appshot on click and attaches image File plus target", async () => {
    const onChange = vi.fn();
    const onAttachAppshot = vi.fn();
    render(
      <DesktopAutomationTargetPicker
        value={null}
        onChange={onChange}
        onAttachAppshot={onAttachAppshot}
      />,
    );

    fireEvent.click(screen.getByTestId("desktop-automation-target-trigger"));
    await waitFor(() => {
      expect(screen.getByTestId("desktop-capture-appshot")).toBeInTheDocument();
      expect(listComputerTargets).toHaveBeenCalledOnce();
    });

    fireEvent.click(screen.getByTestId("desktop-capture-appshot"));

    await waitFor(() => {
      expect(captureComputerAppshot).toHaveBeenCalledOnce();
      expect(onAttachAppshot).toHaveBeenCalledWith(
        expect.any(File),
        expect.objectContaining({ id: "win32:1024:77", title: "订单 ERP" }),
      );
    });
    expect(onChange).toHaveBeenCalledWith({
      kind: "target",
      target: expect.objectContaining({ id: "win32:1024:77" }),
    });
  });

  it("shows Echo Chromium 159 native engine when available and binds Pipe target", async () => {
    const win = window as unknown as Record<string, unknown>;
    const prevEcho = win.echo;
    const launchMock = vi.fn().mockResolvedValue({
      available: true,
      running: true,
      pipeName: "\\\\.\\pipe\\ego-ui-test",
    });
    win.echo = {
      echoBrowser: {
        getStatus: vi.fn().mockResolvedValue({
          available: true,
          running: false,
          pipeName: "\\\\.\\pipe\\ego-ui-test",
        }),
        launch: launchMock,
      },
    };
    try {
      const onChange = vi.fn();
      render(<DesktopAutomationTargetPicker value={null} onChange={onChange} />);
      fireEvent.click(screen.getByTestId("desktop-automation-target-trigger"));
      const echoItem = await screen.findByTestId("automation-target-echo-chromium");
      expect(echoItem).toHaveTextContent("Echo Chromium 159 原生引擎");
      fireEvent.click(echoItem.querySelector("button")!);
      await waitFor(() => expect(launchMock).toHaveBeenCalledOnce());
      expect(onChange).toHaveBeenCalledWith({
        kind: "target",
        target: expect.objectContaining({
          kind: "browser_tab",
          source: "echo_chromium",
          id: "\\\\.\\pipe\\ego-ui-test",
        }),
      });
    } finally {
      if (prevEcho === undefined) delete win.echo;
      else win.echo = prevEcho;
    }
  });

  it("renders live Echo Chromium tabs and runs Teach-by-Demo recording workflow", async () => {
    const win = window as unknown as Record<string, unknown>;
    const prevEcho = win.echo;
    const startRecording = vi.fn().mockResolvedValue({
      ok: true,
      recording: { id: "demo-1", name: "浏览器演示技能", steps: [] },
    });
    const recordStep = vi.fn().mockResolvedValue({ ok: true, stepCount: 1 });
    const stopRecording = vi.fn().mockResolvedValue({
      ok: true,
      workflow: {
        id: "demo-1",
        stepCount: 1,
        replayPrompt: "在 Echo Chromium 159 中执行演示",
      },
    });
    win.echo = {
      echoBrowser: {
        getStatus: vi.fn().mockResolvedValue({
          available: true,
          running: true,
          pipeName: "\\\\.\\pipe\\ego-live-test",
        }),
        listTabs: vi.fn().mockResolvedValue({
          ok: true,
          tabs: [
            {
              tabId: 3,
              targetId: "TAB-LIVE-3",
              title: "Portal Admin",
              url: "https://portal.echo.local",
              active: true,
            },
          ],
        }),
        listRecordings: vi.fn().mockResolvedValue({ ok: true, activeRecording: null, recordings: [] }),
        startRecording,
        recordStep,
        stopRecording,
      },
    };
    try {
      const onChange = vi.fn();
      render(<DesktopAutomationTargetPicker value={null} onChange={onChange} />);
      fireEvent.click(screen.getByTestId("desktop-automation-target-trigger"));

      const liveTabBtn = await screen.findByTestId("automation-target-echo-tab-0");
      expect(liveTabBtn).toHaveTextContent("Portal Admin");

      fireEvent.click(screen.getByTestId("echo-demo-start-btn"));
      await waitFor(() => expect(startRecording).toHaveBeenCalledOnce());

      fireEvent.click(await screen.findByTestId("echo-demo-step-btn"));
      await waitFor(() => expect(recordStep).toHaveBeenCalledOnce());

      fireEvent.click(screen.getByTestId("echo-demo-stop-btn"));
      await waitFor(() => expect(stopRecording).toHaveBeenCalledOnce());

      fireEvent.click(screen.getByTestId("automation-target-echo-tab-0"));
      expect(onChange).toHaveBeenCalledWith({
        kind: "target",
        target: expect.objectContaining({
          kind: "browser_tab",
          source: "echo_chromium",
          id: "TAB-LIVE-3",
          title: "Portal Admin",
        }),
      });
    } finally {
      if (prevEcho === undefined) delete win.echo;
      else win.echo = prevEcho;
    }
  });
});
