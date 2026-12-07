import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import { DesktopTakeoverBar } from "./desktop-takeover-bar";

const computerApi = vi.hoisted(() => ({
  getStatus: vi.fn(),
  emergencyStop: vi.fn(),
}));

vi.mock("@/core/computer/api", () => ({
  getComputerStatus: computerApi.getStatus,
  emergencyStopComputer: computerApi.emergencyStop,
}));

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("DesktopTakeoverBar", () => {
  it("surfaces current desktop holder, waiters, and triggers emergency takeover", async () => {
    computerApi.getStatus.mockResolvedValue({
      ok: true,
      pyautogui_available: true,
      skills: [],
      mode: "ready",
      screen: { width: 1920, height: 1080 },
      pending_count: 1,
      lease: {
        held: true,
        owner_id: "kane",
        owner_label: "Kane",
        ttl_seconds: 25,
        lease_ttl_seconds: 30,
        waiters: [{ owner_id: "luna", owner_label: "Luna" }],
        last_completed_action: {
          action: "click",
          summary: "点击目标窗口确认按钮",
        },
      },
    });
    computerApi.emergencyStop.mockResolvedValue({
      ok: true,
      cleared_pending: 1,
      last_completed_action: { summary: "点击目标窗口确认按钮" },
    });

    const user = userEvent.setup();
    renderWithProviders(<DesktopTakeoverBar />);

    expect(
      await screen.findByText("Kane 正在操作桌面 · Luna 等待桌面"),
    ).toBeVisible();
    expect(screen.getByText(/点击目标窗口确认按钮/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "查看画面" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "暂停并接管" }));
    await waitFor(() =>
      expect(computerApi.emergencyStop).toHaveBeenCalledTimes(1),
    );
  });
});
