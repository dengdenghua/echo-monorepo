import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalTimeMachineBar } from "./local-time-machine-bar";

describe("LocalTimeMachineBar", () => {
  const win = window as unknown as Record<string, unknown>;
  const prevEcho = win.echo;

  afterEach(() => {
    if (prevEcho === undefined) delete win.echo;
    else win.echo = prevEcho;
  });

  it("creates and restores a snapshot when window.echo.timeMachine is present", async () => {
    const user = userEvent.setup();
    const listSnapshots = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: "snap-101",
          targetDir: "C:/Users/Test/Documents",
          folderName: "Documents",
          label: "AI 时间机器保护点",
          fileCount: 4,
          totalBytes: 2048,
          createdAt: Date.now(),
        },
      ]);
    const createSnapshot = vi.fn().mockResolvedValue({
      ok: true,
      snapshot: { id: "snap-101", fileCount: 4 },
    });
    const restoreSnapshot = vi.fn().mockResolvedValue({
      ok: true,
      restoredFiles: 4,
    });

    win.echo = {
      timeMachine: { listSnapshots, createSnapshot, restoreSnapshot },
    };

    render(<LocalTimeMachineBar targetDir="C:/Users/Test/Documents" />);
    expect(screen.getByTestId("local-time-machine-bar")).toBeInTheDocument();

    await user.click(screen.getByTestId("time-machine-create-btn"));
    await waitFor(() => expect(createSnapshot).toHaveBeenCalledOnce());
    const restoreBtn = await screen.findByTestId("time-machine-restore-snap-101");
    await user.click(restoreBtn);
    await waitFor(() => expect(restoreSnapshot).toHaveBeenCalledWith("snap-101"));
    expect(screen.getByTestId("time-machine-status")).toHaveTextContent("已 1 秒回滚 4 个文件");
  });
});
