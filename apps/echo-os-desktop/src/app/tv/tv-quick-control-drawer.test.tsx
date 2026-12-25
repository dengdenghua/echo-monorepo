import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const triggerTVScene = vi.fn();
const retryTVSceneFailedActions = vi.fn();
const executeTVCECAction = vi.fn();

vi.mock("@/core/tv/tv-os", () => ({
  triggerTVScene: (id: string) => triggerTVScene(id),
  retryTVSceneFailedActions: (id: string) => retryTVSceneFailedActions(id),
  executeTVCECAction: (action: string) => executeTVCECAction(action),
}));

import { TVQuickControlDrawer } from "./tv-quick-control-drawer";

describe("TVQuickControlDrawer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    triggerTVScene.mockResolvedValue({
      ok: false,
      verified: false,
      partial_failure: true,
    });
    retryTVSceneFailedActions.mockResolvedValue({
      ok: true,
      verified: true,
      partial_failure: false,
    });
    executeTVCECAction.mockResolvedValue({
      ok: true,
      verified: true,
      action: "mute",
    });
  });

  it("handles presets, partial-failure retry, CEC feedback, and screensaver trigger", async () => {
    const onSelectPicturePreset = vi.fn();
    const onSwitchProfile = vi.fn();
    const onStartScreensaver = vi.fn();
    const onClose = vi.fn();

    render(
      <TVQuickControlDrawer
        open
        onClose={onClose}
        profile="owner"
        picturePreset="standard"
        onSelectPicturePreset={onSelectPicturePreset}
        onSwitchProfile={onSwitchProfile}
        onStartScreensaver={onStartScreensaver}
      />,
    );

    expect(screen.getByTestId("tv-circadian-pill")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "影院" }));
    expect(onSelectPicturePreset).toHaveBeenCalledWith("cinema");

    fireEvent.click(screen.getByRole("button", { name: "观影模式" }));
    await waitFor(() => {
      expect(screen.getByTestId("btn-retry-scene-failed")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("btn-retry-scene-failed"));
    await waitFor(() => {
      expect(retryTVSceneFailedActions).toHaveBeenCalledWith("cinema");
      expect(screen.getByTestId("tv-quick-control-status")).toHaveTextContent(
        "失败设备已重试并验证恢复",
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "静音" }));
    await waitFor(() => {
      expect(executeTVCECAction).toHaveBeenCalledWith("mute");
    });

    fireEvent.click(screen.getByRole("button", { name: "进入家庭记忆屏保" }));
    expect(onClose).toHaveBeenCalled();
    expect(onStartScreensaver).toHaveBeenCalled();
  });
});
