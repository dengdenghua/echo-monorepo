import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import { AgentAutomationsTab } from "./agent-automations-tab";

const api = vi.hoisted(() => ({
  listAutomations: vi.fn(),
  createAutomation: vi.fn(),
  updateAutomation: vi.fn(),
  deleteAutomation: vi.fn(),
  runAutomationNow: vi.fn(),
  listAutomationRuns: vi.fn(),
  updateAutomationRunInbox: vi.fn(),
  cancelAutomationRun: vi.fn(),
  deleteAutomationRun: vi.fn(),
}));

const nav = vi.hoisted(() => ({ navigate: vi.fn() }));

vi.mock("react-router-dom", async (original) => ({
  ...(await original<typeof import("react-router-dom")>()),
  useNavigate: () => nav.navigate,
}));

vi.mock("@/core/automation/agent-automations-api", async (original) => ({
  ...(await original<
    typeof import("@/core/automation/agent-automations-api")
  >()),
  listAutomations: api.listAutomations,
  createAutomation: api.createAutomation,
  updateAutomation: api.updateAutomation,
  deleteAutomation: api.deleteAutomation,
  runAutomationNow: api.runAutomationNow,
  listAutomationRuns: api.listAutomationRuns,
  updateAutomationRunInbox: api.updateAutomationRunInbox,
  cancelAutomationRun: api.cancelAutomationRun,
  deleteAutomationRun: api.deleteAutomationRun,
}));

vi.mock("@/core/engines/api", () => ({
  useEngines: () => ({ data: { engines: [{ id: "codex", state: "ready" }] } }),
}));

vi.mock("@/core/projects/hooks", () => ({
  useProjects: () => ({ data: [] }),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("AgentAutomationsTab", () => {
  it("runs an automation immediately and opens the resulting thread from Inbox", async () => {
    api.listAutomations.mockResolvedValue({
      automations: [
        {
          id: "auto_1",
          name: "每日代码巡检",
          prompt: "检查未提交改动与核心单测",
          cwd: "E:/AGENT/echo-ai",
          use_worktree: true,
          execution_engine: "codex",
          model: "",
          sandbox_mode: "workspaceWrite",
          schedule_kind: "daily",
          cron_expression: "0 9 * * *",
          timezone: "Asia/Shanghai",
          enabled: true,
          next_run_at: "2026-12-06T01:00:00+00:00",
          last_run_at: null,
          last_status: "completed",
          created_at: "2026-12-05T10:00:00+00:00",
          updated_at: "2026-12-05T10:00:00+00:00",
        },
      ],
      summary: { total: 1, enabled: 1, unread_runs: 1, running_runs: 0 },
    });
    api.listAutomationRuns.mockResolvedValue({
      runs: [
        {
          id: "arun_1",
          automation_id: "auto_1",
          automation_name: "每日代码巡检",
          trigger: "manual",
          thread_id: "auto-abc123",
          turn_id: "trn_1",
          status: "completed",
          inbox_state: "unread",
          execution_engine: "codex",
          model: "",
          cwd: "E:/worktrees/auto-1",
          worktree_path: "E:/worktrees/auto-1",
          worktree_branch: "echo/auto-1",
          summary: "所有单测通过，修改了 1 个文件。",
          changed_files: ["runtime/app.py"],
          error: null,
          duration_ms: 1200,
          started_at: "2026-12-05T10:05:00+00:00",
          finished_at: "2026-12-05T10:05:01+00:00",
        },
      ],
    });
    api.runAutomationNow.mockResolvedValue({ run: { id: "arun_2" } });
    api.updateAutomationRunInbox.mockResolvedValue({ run: { id: "arun_1" } });

    const user = userEvent.setup();
    renderWithProviders(<AgentAutomationsTab />, { locale: "zh-CN" });

    expect(await screen.findByText("1 未读")).toBeVisible();
    expect(screen.getByText("所有单测通过，修改了 1 个文件。")).toBeVisible();
    expect(screen.getByText("echo/auto-1")).toBeVisible();
    expect(screen.getByText("runtime/app.py")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "立即运行" }));
    await waitFor(() => expect(api.runAutomationNow).toHaveBeenCalledWith("auto_1"));

    await user.click(screen.getByRole("button", { name: "在对话中继续" }));
    await waitFor(() =>
      expect(api.updateAutomationRunInbox).toHaveBeenCalledWith(
        "arun_1",
        "read",
      ),
    );
    expect(nav.navigate).toHaveBeenCalledWith("/workspace/realtime/auto-abc123");
  });

  it("shows presets when empty and opens prefilled dialog on template click", async () => {
    api.listAutomations.mockResolvedValue({
      automations: [],
      summary: { total: 0, enabled: 0, unread_runs: 0, running_runs: 0 },
    });
    api.listAutomationRuns.mockResolvedValue({ runs: [] });

    const user = userEvent.setup();
    renderWithProviders(<AgentAutomationsTab />, { locale: "zh-CN" });

    expect(await screen.findByText("每日代码巡检与测试")).toBeVisible();
    const templateButtons = screen.getAllByRole("button", { name: "使用模板" });
    await user.click(templateButtons[0]);

    expect(
      await screen.findByRole("dialog", { name: "新建 Agent 自动化" }),
    ).toBeVisible();
    expect(screen.getByLabelText("任务名称")).toHaveValue("每日代码巡检与测试");
  });
});
