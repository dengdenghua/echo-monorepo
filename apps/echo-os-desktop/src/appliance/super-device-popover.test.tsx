import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SuperDevicePopover } from "./super-device-popover";
import { useDeviceDirectory } from "./device-directory";
import { dispatchTVCommand } from "@/core/tv/tv-os";
import {
  clearCrossDeviceClipboard,
  fetchCrossDeviceClipboard,
  pushCrossDeviceClipboard,
} from "./super-device-clipboard";

vi.mock("./device-directory", () => ({
  useDeviceDirectory: vi.fn(),
}));

vi.mock("@/core/tv/tv-os", () => ({
  dispatchTVCommand: vi.fn().mockResolvedValue({ ok: true }),
}));

vi.mock("./super-device-clipboard", () => ({
  fetchCrossDeviceClipboard: vi.fn(),
  pushCrossDeviceClipboard: vi.fn(),
  clearCrossDeviceClipboard: vi.fn(),
  useCrossDeviceClipboard: vi.fn(),
}));

import { useCrossDeviceClipboard } from "./super-device-clipboard";

describe("SuperDevicePopover", () => {
  const onOpenTV = vi.fn();
  const onOpenPhoneMirror = vi.fn();
  const onOpenPhoneCollab = vi.fn();
  const onOpenDeviceLink = vi.fn();
  const onRelayToWorkbench = vi.fn();

  beforeEach(() => {
    vi.mocked(useDeviceDirectory).mockReturnValue({
      status: {
        devices: [
          {
            id: "phone-1",
            type: "phone",
            platform: "android",
            brand: "HUAWEI",
            model: "Mate 70",
            version: "1.0",
            status: "online",
            online: true,
            busy: false,
            battery: 88,
            charging: true,
            currentApp: "微信",
            pairedAt: 1,
            lastSeenAt: 1,
            capabilities: [],
            totalCapabilities: 0,
            individuallyRevocable: true,
          },
        ],
      } as never,
      error: "",
    });
    vi.mocked(useCrossDeviceClipboard).mockReturnValue({
      state: {
        schema: "echo.clipboard.v1",
        latest: {
          id: "clip-1",
          text: "https://media.example.com/demo.mp4",
          kind: "url",
          sourceDevice: "HUAWEI Mate 70",
          sourcePlatform: "android",
          updatedAt: 1700000000,
        },
        items: [],
      },
      loading: false,
      error: "",
      refresh: vi.fn(),
      push: vi.fn(pushCrossDeviceClipboard) as never,
      uploadFile: vi.fn().mockResolvedValue({}),
      remove: vi.fn(),
      clear: vi.fn(clearCrossDeviceClipboard) as never,
    });
    vi.mocked(fetchCrossDeviceClipboard).mockResolvedValue({
      schema: "echo.clipboard.v1",
      latest: null,
      items: [],
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("renders 3D spherical orbit, TV cast action, and relays clipboard to AI", async () => {
    render(
      <SuperDevicePopover
        onOpenTV={onOpenTV}
        onOpenPhoneMirror={onOpenPhoneMirror}
        onOpenPhoneCollab={onOpenPhoneCollab}
        onOpenDeviceLink={onOpenDeviceLink}
        onRelayToWorkbench={onRelayToWorkbench}
        activeBrowserUrl="https://example.com/video.mp4"
      />,
    );

    fireEvent.click(screen.getByTestId("super-device-trigger"));
    expect(screen.getByTestId("super-device-popover")).toBeInTheDocument();
    expect(screen.queryByTestId("super-device-quick-guide")).toBeNull();
    fireEvent.click(screen.getByTestId("super-device-quick-guide-toggle"));
    expect(screen.getByTestId("super-device-quick-guide")).toHaveTextContent(
      "30秒零配置配对指南",
    );
    expect(screen.getAllByText("HUAWEI Mate 70").length).toBeGreaterThanOrEqual(
      1,
    );
    expect(screen.getByTestId("orbit-node-phone-phone-1")).toHaveTextContent(
      "HUAWEI Mate 70",
    );

    fireEvent.click(screen.getByRole("button", { name: "投电视" }));
    await waitFor(() =>
      expect(dispatchTVCommand).toHaveBeenCalledWith("cast.phone_mirror", {
        deviceId: "phone-1",
        deviceName: "HUAWEI Mate 70",
        mode: "pip",
      }),
    );

    // Clicking the SuperHub orb switches the contextual dock to the Hub actions.
    fireEvent.click(screen.getByTestId("orbit-node-clipboard"));
    fireEvent.click(screen.getByRole("button", { name: "带入 AI" }));
    expect(onRelayToWorkbench).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "跨端剪贴板 · HUAWEI Mate 70",
      }),
    );
  });

  it("triggers mirror and phone-collab split actions from phone context dock", () => {
    render(
      <SuperDevicePopover
        onOpenTV={onOpenTV}
        onOpenPhoneMirror={onOpenPhoneMirror}
        onOpenPhoneCollab={onOpenPhoneCollab}
        onOpenDeviceLink={onOpenDeviceLink}
        onRelayToWorkbench={onRelayToWorkbench}
      />,
    );

    fireEvent.click(screen.getByTestId("super-device-trigger"));
    fireEvent.click(screen.getByRole("button", { name: "协同双栏" }));
    expect(onOpenPhoneCollab).toHaveBeenCalledWith(
      expect.objectContaining({ id: "phone-1" }),
    );
  });

  it("supports drag-and-drop Super Device orbit connections and nearby discovery pills", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          available: true,
          devices: [{ id: "nearby-9", name: "Vivo X200", address: "192.168.1.88" }],
        }),
      }),
    );

    render(
      <SuperDevicePopover
        onOpenTV={onOpenTV}
        onOpenPhoneMirror={onOpenPhoneMirror}
        onOpenPhoneCollab={onOpenPhoneCollab}
        onOpenDeviceLink={onOpenDeviceLink}
        onRelayToWorkbench={onRelayToWorkbench}
      />,
    );

    fireEvent.click(screen.getByTestId("super-device-trigger"));
    expect(screen.getByTestId("super-device-orbit")).toBeInTheDocument();
    expect(
      screen.getByTestId("super-device-edge-control-btn"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("super-device-snap-phone-btn"),
    ).toBeInTheDocument();
    expect(await screen.findByTestId("orbit-node-nearby-nearby-9")).toBeInTheDocument();

    const phoneNode = screen.getByTestId("orbit-node-phone-phone-1");
    const tvNode = screen.getByTestId("orbit-node-tv");
    const desktopNode = screen.getByTestId("orbit-node-desktop");

    fireEvent.dragStart(phoneNode, {
      dataTransfer: { setData: vi.fn(), getData: () => "phone:phone-1" },
    });
    fireEvent.dragOver(tvNode);
    fireEvent.drop(tvNode, {
      dataTransfer: { getData: () => "phone:phone-1" },
    });

    await waitFor(() =>
      expect(dispatchTVCommand).toHaveBeenCalledWith("cast.phone_mirror", {
        deviceId: "phone-1",
        deviceName: "HUAWEI Mate 70",
        mode: "pip",
      }),
    );

    fireEvent.dragStart(phoneNode, {
      dataTransfer: { setData: vi.fn(), getData: () => "phone:phone-1" },
    });
    fireEvent.dragOver(desktopNode);
    fireEvent.drop(desktopNode, {
      dataTransfer: { getData: () => "phone:phone-1" },
    });

    expect(onOpenPhoneCollab).toHaveBeenCalledWith(
      expect.objectContaining({ id: "phone-1" }),
    );
    vi.unstubAllGlobals();
  });
});
