import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TVPhoneCastOverlay } from "./phone-cast-overlay";
import { useDeviceDirectory } from "@/appliance/device-directory";
import { phoneRequest } from "@/appliance/phone-mirror-api";

vi.mock("@/appliance/device-directory", () => ({
  useDeviceDirectory: vi.fn(),
}));

vi.mock("@/appliance/phone-mirror-api", () => ({
  phoneRequest: vi.fn(),
}));

describe("TVPhoneCastOverlay", () => {
  beforeEach(() => {
    vi.mocked(useDeviceDirectory).mockReturnValue({
      status: {
        devices: [
          {
            id: "phone-1",
            platform: "android",
            online: true,
            currentApp: "com.ss.android.ugc.aweme",
          },
        ],
      } as never,
      error: "",
    });
    vi.mocked(phoneRequest).mockResolvedValue({
      jpeg: "ZmFrZQ==",
      width: 1080,
      height: 2400,
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("renders JPEG fallback frames, toggles audio mute, and responds to remote/app privacy protection", async () => {
    const onToggleMode = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(
      <TVPhoneCastOverlay
        deviceId="phone-1"
        deviceName="OPPO Find X8"
        mode="pip"
        onToggleMode={onToggleMode}
        onClose={onClose}
      />,
    );

    expect(await screen.findByAltText("手机投屏画面")).toBeInTheDocument();
    expect(
      screen.queryByTestId("tv-cast-privacy-shield"),
    ).not.toBeInTheDocument();

    const audioBtn = screen.getByTestId("tv-cast-audio-toggle");
    expect(audioBtn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(audioBtn);
    expect(audioBtn).toHaveAttribute("aria-pressed", "false");

    rerender(
      <TVPhoneCastOverlay
        deviceId="phone-1"
        deviceName="OPPO Find X8"
        mode="pip"
        remotePrivacyActive
        remotePrivacyApp="支付宝"
        onToggleMode={onToggleMode}
        onClose={onClose}
      />,
    );

    const shield = await screen.findByTestId("tv-cast-privacy-shield");
    expect(shield).toHaveTextContent("已自动隐藏敏感应用（支付宝）");

    fireEvent.keyDown(window, { key: "p" });
    await waitFor(() =>
      expect(
        screen.queryByTestId("tv-cast-privacy-shield"),
      ).not.toBeInTheDocument(),
    );

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
