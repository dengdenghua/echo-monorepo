import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import { WorkbenchDiffTab } from "./workbench-diff-tab";

const swarmApi = vi.hoisted(() => ({
  listSessions: vi.fn(),
  inspectPatch: vi.fn(),
  applyPatch: vi.fn(),
}));

vi.mock("@/core/swarm/api", () => ({
  listSwarmSessions: swarmApi.listSessions,
  inspectSwarmPatch: swarmApi.inspectPatch,
  applySwarmPatch: swarmApi.applyPatch,
}));

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("WorkbenchDiffTab", () => {
  it("surfaces unapplied Worktree patches inside the Diff tab and lets the user inspect and apply them", async () => {
    const hash = "e".repeat(64);
    swarmApi.listSessions.mockResolvedValue({
      sessions: [
        {
          session_id: "swm-diff-1",
          title: "Diff Swarm",
          goal: "Modify handler",
          status: "active",
          created_at: "2026-12-06T00:00:00Z",
          updated_at: "2026-12-06T00:00:00Z",
          watchdog_timeout_s: 120,
          fallback_models: [],
          workers: {
            "coder-1": {
              name: "coder-1",
              role: "coder",
              brief: "Patch handler",
              model: "",
              workspace_mode: "worktree",
              status: "completed",
              candidate_patch_hash: hash,
              patch_applied: false,
              result_preview: "patched",
              steering_notes: [],
              retry_count: 0,
              fallback_model: "",
            },
          },
          messages: [],
        },
      ],
      orchestrator: null,
    });
    swarmApi.inspectPatch.mockResolvedValue({
      ok: true,
      status: "inspected",
      inspection_id: "insp-diff-1",
      files: ["runtime/app.py"],
      diff: "+print('patched')",
    });
    swarmApi.applyPatch.mockResolvedValue({ ok: true, status: "applied" });

    const user = userEvent.setup();
    renderWithProviders(<WorkbenchDiffTab threadId="thread-diff" entries={[]} />);

    expect(
      await screen.findByText("蜂群 Worktree 待合入补丁（1）"),
    ).toBeVisible();
    expect(screen.getByText("@coder-1")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "预览补丁" }));
    expect(await screen.findByText("+print('patched')")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "确认应用" }));
    await waitFor(() =>
      expect(swarmApi.applyPatch).toHaveBeenCalledWith({
        inspection_id: "insp-diff-1",
      }),
    );
  });
});
