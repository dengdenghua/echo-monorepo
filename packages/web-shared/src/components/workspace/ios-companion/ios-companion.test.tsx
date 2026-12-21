import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AssistantMobileCompanion } from "@/components/workspace/assistant-mobile-companion";
import { IosApprovalTray } from "@/components/workspace/ios-companion/ios-approval-tray";
import { IosInstallBanner } from "@/components/workspace/ios-companion/ios-install-banner";
import { renderWithProviders } from "@/test/harness";

const untypedGetMock = vi.hoisted(() => vi.fn());
const untypedPostMock = vi.hoisted(() => vi.fn());

vi.mock("@/core/api/request", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/core/api/request")>()),
  untypedApi: {
    get: untypedGetMock,
    post: untypedPostMock,
  },
}));

describe("iOS Companion Surface", () => {
  beforeEach(() => {
    untypedGetMock.mockReset();
    untypedPostMock.mockReset();
    localStorage.clear();
  });

  it("loads waiting_approval tasks and dispatches CAS approval decision", async () => {
    const version = "a".repeat(64);
    untypedGetMock.mockResolvedValue({
      items: [
        {
          approval_version: version,
          task_run: {
            task_id: "tsk-ios-1",
            status: "waiting_approval",
            title: "Run cleanup script",
            metadata: {
              approval_tool_name: "bash",
              approval_hold: { args_preview: "rm -rf ./tmp" },
            },
          },
        },
      ],
    });
    untypedPostMock.mockResolvedValue({ schema: "echo.task_run_approval_decision.v1" });

    const onCount = vi.fn();
    renderWithProviders(<IosApprovalTray onPendingCountChange={onCount} />, { locale: "zh-CN" });

    await waitFor(() =>
      expect(screen.getByTestId("ios-approval-item-tsk-ios-1")).toBeInTheDocument(),
    );
    expect(onCount).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByTestId("ios-approval-approve-tsk-ios-1"));
    await waitFor(() =>
      expect(untypedPostMock).toHaveBeenCalledWith(
        "/api/task-runs/tsk-ios-1/approval-decision",
        expect.objectContaining({
          body: expect.objectContaining({
            approved: true,
            expected_approval_version: version,
          }),
        }),
      ),
    );
  });

  it("renders iOS Add-to-Home-Screen install guide and switches companion tabs cleanly", async () => {
    untypedGetMock.mockResolvedValue({ items: [] });

    renderWithProviders(<IosInstallBanner forceShow />, { locale: "zh-CN" });
    expect(screen.getByTestId("ios-install-banner")).toBeInTheDocument();

    renderWithProviders(<AssistantMobileCompanion />, { locale: "zh-CN" });
    expect(screen.getByTestId("assistant-mobile-voice-card")).toBeInTheDocument();
    expect(screen.getByTestId("ios-approval-tray")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("ios-tab-vault"));
    expect(screen.getByTestId("sovereign-vault-card")).toBeInTheDocument();
    expect(screen.getByTestId("ios-palette-ocean")).toBeInTheDocument();
  });
});
