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
});
