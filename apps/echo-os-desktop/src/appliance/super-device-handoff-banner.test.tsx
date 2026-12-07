import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SuperDeviceHandoffBanner } from "./super-device-handoff-banner";
import { fetchCrossDeviceClipboard } from "./super-device-clipboard";
import { dispatchTVCommand } from "@/core/tv/tv-os";

vi.mock("./super-device-clipboard", () => ({
  fetchCrossDeviceClipboard: vi.fn(),
}));

vi.mock("@/core/tv/tv-os", () => ({
  dispatchTVCommand: vi.fn().mockResolvedValue({ ok: true }),
}));

describe("SuperDeviceHandoffBanner", () => {
  const onRelayToWorkbench = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("ignores initial baseline and pops up when mobile pushes a new link", async () => {
    vi.mocked(fetchCrossDeviceClipboard)
      .mockResolvedValueOnce({
        schema: "echo.clipboard.v1",
        latest: {
          id: "clip-old",
          text: "pre-existing",
          kind: "text",
          sourceDevice: "Find X8",
          sourcePlatform: "android",
          updatedAt: 100,
        },
        items: [],
      })
      .mockResolvedValueOnce({
        schema: "echo.clipboard.v1",
        latest: {
          id: "clip-new",
          text: "https://example.com/live.m3u8",
          kind: "url",
          sourceDevice: "Find X8",
          sourcePlatform: "android",
          updatedAt: 200,
        },
        items: [],
      });

    render(<SuperDeviceHandoffBanner onRelayToWorkbench={onRelayToWorkbench} />);

    await act(async () => {
      await Promise.resolve();
    });
    expect(
      screen.queryByTestId("super-device-handoff-banner"),
    ).not.toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(5100);
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(
        screen.getByTestId("super-device-handoff-banner"),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText(/Find X8 · 跨端接力/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "甩电视" }));
    await waitFor(() =>
      expect(dispatchTVCommand).toHaveBeenCalledWith("cast.media_url", {
        url: "https://example.com/live.m3u8",
        title: "来自 Find X8",
      }),
    );
  });

  it("relays incoming item straight to ECHO AI workbench", async () => {
    vi.mocked(fetchCrossDeviceClipboard)
      .mockResolvedValueOnce({
        schema: "echo.clipboard.v1",
        latest: null,
        items: [],
      })
      .mockResolvedValueOnce({
        schema: "echo.clipboard.v1",
        latest: {
          id: "clip-ai",
          text: "总结这份产品调研要点",
          kind: "text",
          sourceDevice: "Mate 70",
          sourcePlatform: "android",
          updatedAt: 300,
        },
        items: [],
      });

    render(<SuperDeviceHandoffBanner onRelayToWorkbench={onRelayToWorkbench} />);
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      vi.advanceTimersByTime(5100);
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(
        screen.getByTestId("super-device-handoff-banner"),
      ).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "交给 AI" }));
    expect(onRelayToWorkbench).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "跨端接力 · Mate 70",
      }),
    );
  });

  it("highlights OTP code banner and copies only digits on one click", async () => {
    vi.mocked(fetchCrossDeviceClipboard)
      .mockResolvedValueOnce({
        schema: "echo.clipboard.v1",
        latest: null,
        items: [],
      })
      .mockResolvedValueOnce({
        schema: "echo.clipboard.v1",
        latest: {
          id: "clip-otp",
          text: "【招商银行】您的登录验证码为 482910，5分钟内有效",
          kind: "otp",
          otpCode: "482910",
          sourceDevice: "Find X8",
          sourcePlatform: "android-otp",
          updatedAt: 400,
        },
        items: [],
      });

    render(<SuperDeviceHandoffBanner onRelayToWorkbench={onRelayToWorkbench} />);
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      vi.advanceTimersByTime(5100);
      await Promise.resolve();
    });

    expect(await screen.findByTestId("handoff-otp-code")).toHaveTextContent("482910");
    fireEvent.click(screen.getByRole("button", { name: "一键复制验证码 482910" }));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith("482910"),
    );
  });
});
