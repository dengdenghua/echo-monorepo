import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const pushLivingRoomMemoryPhoto = vi.fn();
const createAndroidTVPairCode = vi.fn();
const listAndroidTVClients = vi.fn();
const triggerTVScene = vi.fn();
const executeTVCECAction = vi.fn();

vi.mock("@/core/tv/family-showcase-api", () => ({
  pushLivingRoomMemoryPhoto: (input: Record<string, unknown>) =>
    pushLivingRoomMemoryPhoto(input),
  createAndroidTVPairCode: () => createAndroidTVPairCode(),
  listAndroidTVClients: () => listAndroidTVClients(),
}));

vi.mock("@/core/tv/tv-os", () => ({
  triggerTVScene: (id: string) => triggerTVScene(id),
  executeTVCECAction: (action: string) => executeTVCECAction(action),
}));

import { TVCompanionLivingRoomPanel } from "./tv-companion-living-room-panel";

describe("TVCompanionLivingRoomPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listAndroidTVClients.mockResolvedValue([
      {
        client_id: "atv_1",
        device_name: "客厅索尼电视",
        vendor: "sony",
        vendor_hint: "",
        space_id: "space_home",
        profile_id: "owner",
        status: "paired",
      },
    ]);
    pushLivingRoomMemoryPhoto.mockResolvedValue(true);
    createAndroidTVPairCode.mockResolvedValue({
      code: "654321",
      pair_uri: "echo-tv://pair?code=654321",
      space_id: "space_home",
      profile_id: "owner",
      expires_at: "2026-12-25T12:00:00Z",
      no_root_required: true,
      no_system_uninstall: true,
      revert_to_stock_supported: true,
    });
  });

  it("pushes a family memory photo and generates a 6-digit Android TV pairing code", async () => {
    render(<TVCompanionLivingRoomPanel />);

    await waitFor(() => {
      expect(screen.getByText("客厅索尼电视")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("屏保照片标题"), {
      target: { value: "跨年全家福" },
    });
    fireEvent.change(screen.getByLabelText("屏保照片链接"), {
      target: { value: "https://example.com/family.jpg" },
    });
    fireEvent.click(screen.getByTestId("btn-push-screensaver-photo"));

    await waitFor(() => {
      expect(pushLivingRoomMemoryPhoto).toHaveBeenCalledWith({
        title: "跨年全家福",
        uri: "https://example.com/family.jpg",
      });
    });

    fireEvent.click(screen.getByTestId("btn-generate-android-tv-code"));
    await waitFor(() => {
      expect(screen.getByTestId("android-tv-pair-code-box")).toHaveTextContent("654321");
    });
  });
});
