import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AutomationSetupDrawer } from "./automation-setup-drawer";
import { openExtensionFolder, getExtensionPath } from "@/core/browser/api";
import { captureComputerScreen, getComputerStatus } from "@/core/computer/api";
import {
  getBrowserRelayStatus,
  getDesktopAutomationPermissions,
  openDesktopAutomationPermission,
  subscribeBrowserRelayStatus,
  type BrowserRelayStatus,
} from "@/core/settings/automation-status-api";

const setSettingsMock = vi.fn();

vi.mock("@/appliance/auth", () => ({
  authHeader: () => ({ Authorization: "Bearer test" }),
}));

vi.mock("@/core/browser/api", () => ({
  getExtensionPath: vi.fn(),
  openExtensionFolder: vi.fn(),
}));

vi.mock("@/core/computer/api", () => ({
  getComputerStatus: vi.fn(),
  captureComputerScreen: vi.fn(),
}));

vi.mock("@/core/settings/automation-status-api", () => ({
  getBrowserRelayStatus: vi.fn(),
  getDesktopAutomationPermissions: vi.fn(),
  openDesktopAutomationPermission: vi.fn(),
  subscribeBrowserRelayStatus: vi.fn(),
}));

vi.mock("@/core/settings/hooks", () => ({
  useLocalSettings: () => [
    { context: { permission_mode: "default" } },
    setSettingsMock,
  ],
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

describe("AutomationSetupDrawer", () => {
  let relaySubscriber: ((status: BrowserRelayStatus) => void) | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    relaySubscriber = null;
    vi.mocked(getComputerStatus).mockResolvedValue({
      ok: true,
      ready: false,
      pyautogui_available: false,
      uia_available: true,
      screen: { width: 1920, height: 1080 },
      skills: [],
      mode: "sandbox",
    });
    vi.mocked(getDesktopAutomationPermissions).mockResolvedValue({
      platform: "darwin",
      supported: true,
      screenRecording: "denied",
      accessibility: "granted",
    });
    vi.mocked(openDesktopAutomationPermission).mockResolvedValue(true);
    vi.mocked(getBrowserRelayStatus).mockResolvedValue({
      connected: false,
      extension_version: null,
      pending_commands: 0,
      extension_path: "E:\\extensions\\echo-relay",
      active_tab: null,
      tabs: [],
      recent_human_activity: [],
    });
    vi.mocked(subscribeBrowserRelayStatus).mockImplementation((cb) => {
      relaySubscriber = cb;
      return () => {
        relaySubscriber = null;
      };
    });
    vi.mocked(getExtensionPath).mockResolvedValue({
      path: "E:\\extensions\\echo-relay",
      exists: true,
    });
    vi.mocked(openExtensionFolder).mockResolvedValue({
      opened: true,
      path: "E:\\extensions\\echo-relay",
    });
    vi.mocked(captureComputerScreen).mockResolvedValue({
      ok: true,
      data_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 404 }),
    );
  });

  it("renders live readiness checks, updates live via relay subscription, verifies screenshot, and changes approval policy", async () => {
    const onClose = vi.fn();
    const onOpenBrowser = vi.fn();
    const onOpenComputerConsole = vi.fn();
    const onOpenOperatorPip = vi.fn();

    render(
      <AutomationSetupDrawer
        open
        onClose={onClose}
        onOpenBrowser={onOpenBrowser}
        onOpenComputerConsole={onOpenComputerConsole}
        onOpenOperatorPip={onOpenOperatorPip}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("setup-readiness-score").textContent).toContain(
        "0 / 3",
      );
    });
    expect(screen.getByText("E:\\extensions\\echo-relay")).toBeTruthy();

    // System permission trigger calls Electron helper.
    fireEvent.click(screen.getByTestId("setup-open-screen-perm"));
    await waitFor(() => {
      expect(openDesktopAutomationPermission).toHaveBeenCalledWith(
        "screen-recording",
      );
    });

    // Open extension folder button works.
    fireEvent.click(screen.getByTestId("setup-open-ext-folder"));
    await waitFor(() => {
      expect(openExtensionFolder).toHaveBeenCalledTimes(1);
    });

    // Live WebSocket relay pairing flips score and badge immediately.
    act(() => {
      relaySubscriber?.({
        connected: true,
        extension_version: "1.2.0",
        pending_commands: 0,
        active_tab: {
          id: "12",
          title: "GitHub PR",
          url: "https://github.com/org/repo/pull/1",
        },
        tabs: [],
        recent_human_activity: [],
      });
    });

    expect(screen.getByTestId("setup-relay-badge").textContent).toContain(
      "已连接 · v1.2.0",
    );
    expect(screen.getByTestId("setup-readiness-score").textContent).toContain(
      "1 / 3",
    );

    // Screenshot test triggers live computer capture and displays preview.
    fireEvent.click(screen.getByTestId("setup-test-screen-btn"));
    await waitFor(() => {
      expect(captureComputerScreen).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByAltText("桌面截屏验证画面")).toBeTruthy();

    // Default approval policy switch calls useLocalSettings setter.
    fireEvent.click(screen.getByText("常规自动放行"));
    expect(setSettingsMock).toHaveBeenCalledWith("context", {
      permission_mode: "acceptEdits",
    });

    // Launching operator pip closes drawer and notifies caller.
    fireEvent.click(screen.getByText("打开实况接管窗"));
    expect(onClose).toHaveBeenCalled();
    expect(onOpenOperatorPip).toHaveBeenCalled();
  });
});
