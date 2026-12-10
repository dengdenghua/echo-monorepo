import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/harness";
import {
  fetchTaskRecoveryQueue,
  takeoverTaskRun,
} from "@/core/agent-trace/api";
import { getTask } from "@/core/tasks/api";
import { resumeTaskExecution } from "@/core/tasks/recovery-api";
import { EchoTaskRecovery } from "./echo-task-recovery";

vi.mock("@/core/agent-trace/api", () => ({
  fetchTaskRecoveryQueue: vi.fn(),
  takeoverTaskRun: vi.fn(),
}));
vi.mock("@/core/tasks/api", () => ({ getTask: vi.fn() }));
vi.mock("@/core/tasks/recovery-api", () => ({ resumeTaskExecution: vi.fn() }));

const item = {
  task_id: "task-a",
  thread_id: "thread-a",
  status: "paused",
  title: "Prepare the agenda",
  pause_reason: "approval_required",
  pause_detail: "Approval timed out",
  recommended_action: "resume_paused_task",
  priority: 75,
  can_resume: true,
  can_takeover: false,
  has_checkpoint: true,
  latest_checkpoint_id: 41,
};
const queue = {
  schema: "echo.task_recovery_queue.v1",
  count: 1,
  total: 1,
  limit: 32,
  items: [item],
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(fetchTaskRecoveryQueue).mockResolvedValue(queue);
  vi.mocked(getTask).mockResolvedValue({
    task_id: item.task_id,
    is_paused: true,
    is_pending_pause: false,
    pause_request: null,
    last_checkpoint: {
      iteration_completed: 1,
      max_iterations: 5,
      steps_count: 3,
      has_final_answer: false,
    },
  });
});

it("shows recorded progress and resumes the original task once after its approval expires", async () => {
  vi.mocked(fetchTaskRecoveryQueue).mockResolvedValue({
    ...queue,
    items: [
      item,
      {
        ...item,
        task_id: "other",
        thread_id: "another",
        title: "Unrelated task",
      },
    ],
  });
  vi.mocked(resumeTaskExecution).mockResolvedValue({
    schema: "echo.task_run_resume_execution.v1",
    accepted: true,
    state: "queued",
    task_id: item.task_id,
    thread_id: item.thread_id,
    turn_id: null,
    request_id: "request",
  });
  renderWithProviders(
    <EchoTaskRecovery threadId="thread-a" locale="zh-CN" turns={[]} />,
  );
  expect(await screen.findByText(/已保存检查点 41.*审批已过期/)).toBeVisible();
  expect(await screen.findByText("已记录 3 个执行步骤")).toBeVisible();
  expect(screen.queryByText("Unrelated task")).toBeNull();
  const resume = screen.getByRole("button", { name: "从检查点继续" });
  fireEvent.click(resume);
  fireEvent.click(resume);
  expect(
    await screen.findByRole("button", { name: "已请求继续" }),
  ).toBeDisabled();
  expect(resumeTaskExecution).toHaveBeenCalledExactlyOnceWith(
    item.task_id,
    expect.any(String),
  );
});

it("takes over once and retries the same recovery request if resuming fails", async () => {
  vi.mocked(fetchTaskRecoveryQueue).mockResolvedValue({
    ...queue,
    items: [{ ...item, can_takeover: true }],
  });
  vi.mocked(resumeTaskExecution)
    .mockRejectedValueOnce(new Error("connection lost"))
    .mockResolvedValue({
      schema: "echo.task_run_resume_execution.v1",
      accepted: true,
      state: "queued",
      task_id: item.task_id,
      thread_id: item.thread_id,
      turn_id: null,
      request_id: "request",
    });
  renderWithProviders(
    <EchoTaskRecovery threadId="thread-a" locale="en-US" turns={[]} />,
  );
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Take over and resume from checkpoint",
    }),
  );
  await waitFor(() =>
    expect(takeoverTaskRun).toHaveBeenCalledWith(item.task_id),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("connection lost");
  fireEvent.click(
    screen.getByRole("button", { name: "Resume from checkpoint" }),
  );
  await waitFor(() => expect(resumeTaskExecution).toHaveBeenCalledTimes(2));
  expect(takeoverTaskRun).toHaveBeenCalledTimes(1);
  const calls = vi.mocked(resumeTaskExecution).mock.calls;
  expect(calls[1]).toEqual(calls[0]);
  expect(vi.mocked(takeoverTaskRun).mock.invocationCallOrder[0]).toBeLessThan(
    vi.mocked(resumeTaskExecution).mock.invocationCallOrder[0]!,
  );
});

it("takes over a task awaiting approval without starting execution", async () => {
  vi.mocked(fetchTaskRecoveryQueue).mockResolvedValue({
    ...queue,
    items: [
      {
        ...item,
        status: "waiting_approval",
        can_resume: false,
        can_takeover: true,
      },
    ],
  });
  renderWithProviders(
    <EchoTaskRecovery threadId="thread-a" locale="en-US" turns={[]} />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Take over interrupted task" }),
  );
  await waitFor(() => expect(fetchTaskRecoveryQueue).toHaveBeenCalledTimes(2));
  expect(resumeTaskExecution).not.toHaveBeenCalled();
});
