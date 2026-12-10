import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { describe, expect, test, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import {
  ThreadStreamingContext,
  ThreadValuesContext,
} from "@/components/workspace/messages/context";

import {
  AgentWorkbenchPanel,
  hasAgentWorkbenchContent,
} from "./agent-workbench-panel";
import { AGENT_WORKBENCH_FOCUS_EVENT } from "./agent-workbench-events";
import type { LiveToolEvent } from "./live-tool-timeline";
import { deriveAgentTilesFromEvents } from "./use-agent-workbench-i18n";

import {
  event,
  expandSummarySection,
  listAfterSummaryLabel,
  renderWorkbench,
} from "./agent-workbench-panel.test-helpers";

vi.mock("@/components/workspace/terminal-panel", () => ({
  TerminalPanel: ({ cwd, sessionId }: { cwd?: string; sessionId: string }) => (
    <div data-testid="mock-terminal-panel">
      Terminal {sessionId} {cwd}
    </div>
  ),
}));

vi.mock("./live-preview-panel", () => ({
  LivePreviewPanel: ({
    previewUrl,
    htmlContent,
  }: {
    previewUrl?: string | null;
    htmlContent?: string;
  }) => (
    <div
      data-testid="mock-live-preview"
      data-preview-url={previewUrl ?? ""}
      data-has-srcdoc={htmlContent ? "true" : "false"}
    />
  ),
}));

vi.mock("./browser-preview-panel", () => ({
  BrowserPreviewPanel: () => <div data-testid="mock-browser-preview" />,
}));

// Streamdown ships a package-level CSS side-effect. Rendering behavior is
// covered elsewhere; this workbench suite only needs deterministic text so a
// React.lazy import cannot escape Vitest's CSS transform after the test ends.
vi.mock("@/components/ai-elements/streamdown-host", () => ({
  default: ({ children }: { children?: ReactNode }) => <>{children}</>,
  LocalizedStreamdown: ({ children }: { children?: ReactNode }) => (
    <>{children}</>
  ),
}));

describe("<AgentWorkbenchPanel />", () => {
  test("merges dispatch specs with same-role runtime lifecycle by requested id", () => {
    const tiles = deriveAgentTilesFromEvents([
      event({
        id: "parallel-call-1",
        name: "call_agent_parallel",
        status: "running",
        input: {
          specs: [
            { agent_id: "reader_readme", prompt: "read README" },
            { agent_id: "reader_pyproject", prompt: "read pyproject" },
          ],
        },
      }),
      event({
        id: "spawn-readme",
        name: "subagent",
        lifecycle: "spawned",
        status: "running",
        agentId: "reader_readme",
        subAgentRole: "explorer",
        subagentCodename: "Spark-4f6",
        parentToolUseId: "parallel-call-1",
      }),
      event({
        id: "finish-readme",
        name: "subagent",
        lifecycle: "finished",
        status: "done",
        agentId: "reader_readme",
        subAgentRole: "explorer",
        subagentCodename: "Spark-4f6",
        parentToolUseId: "parallel-call-1",
      }),
      event({
        id: "spawn-pyproject",
        name: "subagent",
        lifecycle: "spawned",
        status: "running",
        agentId: "reader_pyproject",
        subAgentRole: "explorer",
        subagentCodename: "Aurora-108",
        parentToolUseId: "parallel-call-1",
      }),
    ]);

    expect(tiles).toHaveLength(2);
    expect(tiles.map((tile) => tile.id)).toEqual([
      "reader_readme",
      "reader_pyproject",
    ]);
    expect(tiles.map((tile) => tile.codename)).toEqual([
      "Spark-4f6",
      "Aurora-108",
    ]);
  });

  test("ignores a legacy identity-less spawn when dispatch specs already define the seats", () => {
    const tiles = deriveAgentTilesFromEvents([
      event({
        id: "parallel-call-legacy",
        name: "call_agent_parallel",
        status: "done",
        input: {
          specs: [
            { agent_id: "reader", prompt: "read sources" },
            { agent_id: "reviewer", prompt: "review risks" },
            { agent_id: "writer", prompt: "write report" },
          ],
        },
        output: {
          successes: [
            { agent_id: "reader", output: "done" },
            { agent_id: "reviewer", output: "done" },
            { agent_id: "writer", output: "done" },
          ],
        },
      }),
      event({
        id: "truncated-spawn-marker",
        name: "subagent",
        lifecycle: "spawned",
        status: "running",
        parentToolUseId: "parallel-call-legacy",
      }),
    ]);

    expect(tiles).toHaveLength(3);
    expect(tiles.map((tile) => tile.id)).toEqual([
      "reader",
      "reviewer",
      "writer",
    ]);
    expect(tiles.every((tile) => tile.status === "done")).toBe(true);
  });

  test("keeps an agent running when one of its child tools settles", () => {
    const active = deriveAgentTilesFromEvents([
      event({
        id: "spawn-reader",
        name: "subagent",
        lifecycle: "spawned",
        status: "running",
        agentId: "reader",
        subagentCodename: "Quark-d9c",
      }),
      event({
        id: "report-reader",
        name: "report",
        status: "done",
        agentId: "reader",
        subagentCodename: "Quark-d9c",
      }),
      event({
        id: "read-reader",
        name: "read_file",
        status: "error",
        agentId: "reader",
        subagentCodename: "Quark-d9c",
        output: "missing file",
      }),
    ]);

    expect(active).toHaveLength(1);
    expect(active[0]?.status).toBe("running");
    expect(active[0]?.error).toBeUndefined();

    const finished = deriveAgentTilesFromEvents([
      ...[
        event({
          id: "spawn-reader",
          name: "subagent",
          lifecycle: "spawned",
          status: "running",
          agentId: "reader",
          subagentCodename: "Quark-d9c",
        }),
        event({
          id: "report-reader",
          name: "report",
          status: "done",
          agentId: "reader",
          subagentCodename: "Quark-d9c",
        }),
      ],
      event({
        id: "finish-reader",
        name: "subagent",
        lifecycle: "finished",
        status: "done",
        agentId: "reader",
        subagentCodename: "Quark-d9c",
      }),
    ]);
    expect(finished[0]?.status).toBe("done");
  });

  test("does not create workbench seats for a rejected zero-spawn batch", () => {
    expect(
      deriveAgentTilesFromEvents([
        event({
          id: "parallel-invalid",
          name: "call_agent_parallel",
          status: "error",
          input: {
            specs: [
              { role: "reader", goal: "read README" },
              { role: "reader", goal: "read pyproject" },
            ],
          },
          output:
            '(工具失败) status=success error=structured_error\n{"ok":false,"count":0}',
        }),
      ]),
    ).toEqual([]);
  });

  test("keeps failed auto-parallel bootstrap attempts out of Agent seats", () => {
    expect(
      deriveAgentTilesFromEvents([
        event({
          id: "auto-probe-failure",
          name: "subagent",
          status: "error",
          agentId: "task-auto-failed",
          subAgentRole: "general-purpose",
          output: { error: "empty_result_contract_violation" },
        }),
      ]),
    ).toEqual([]);
  });

  test("does not mark a successful settled run anomalous for internal bootstrap failures", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        hasAnswer
        runSettled
        events={[
          event({
            id: "auto-probe-failure",
            name: "subagent",
            status: "error",
            iteration: 1,
            agentId: "task-auto-failed",
            subAgentRole: "general-purpose",
            output: { error: "empty_result_contract_violation" },
          }),
          event({
            id: "server-phases:turn-1",
            name: "todo_write",
            status: "error",
            iteration: 1,
            input: {
              source: "turn.phases",
              items: [
                {
                  content: "Gather context",
                  status: "error",
                  phaseId: "phase-1",
                  index: 1,
                  total: 2,
                },
              ],
            },
          }),
          event({
            id: "child-read-retry",
            name: "read_file",
            status: "error",
            iteration: 1,
            agentId: "reader-a",
            subAgentRole: "explorer",
            input: {
              server: "subagent",
              tool: "read_file",
              arguments: { path: "README.md", limit: "1" },
            },
            output: { error: "invalid limit" },
          }),
          event({
            id: "explicit-agent-finished",
            name: "subagent",
            status: "done",
            iteration: 2,
            lifecycle: "finished",
            agentId: "reader-a",
            subAgentRole: "explorer",
            subagentCodename: "Volt-01",
          }),
        ]}
      />,
    );

    const progressButton = screen.getByRole("button", {
      name: /(?:进展|待办事项) 2\/2 已完成/,
    });
    expect(progressButton).not.toHaveTextContent("异常");
  });

  test("keeps the main workstation status independent from subagent failures", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        events={[
          event({
            id: "main-approval",
            name: "write_text_file",
            status: "waiting_approval",
            input: { path: "docs/notes.md" },
          }),
          event({
            id: "agent-error",
            name: "read_file",
            status: "error",
            parentToolUseId: "dispatch-1",
            subAgentRole: "reviewer",
            subagentCodename: "Review-03",
            input: { path: "missing/replay.json" },
            output: { error: "Replay artifact was not found" },
          }),
        ]}
      />,
    );

    expect(screen.getByTitle("当前对话 · 待确认")).toBeInTheDocument();
    expect(screen.queryByTitle("当前对话 · 遇到问题")).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "查看 Review-03 独立进程" }),
    );

    expect(
      screen.getByTestId("member-process-view"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Agent 集群 - 独立进程")).not.toBeInTheDocument();
  });

  test("surfaces call_agent_parallel result outputs and failures", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        events={[
          event({
            id: "parent-call-1",
            name: "call_agent_parallel",
            status: "done",
            input: {
              specs: [
                { agent_id: "researcher", prompt: "pricing lane" },
                { agent_id: "reviewer", prompt: "risk lane" },
              ],
            },
            output: {
              ok: true,
              partial: true,
              successes: [
                {
                  agent_id: "researcher",
                  spec_index: 0,
                  task_label: "pricing lane",
                  output: "Pricing lane result is ready.",
                  iteration_count: 4,
                },
              ],
              failures: [
                {
                  agent_id: "reviewer",
                  spec_index: 1,
                  task_label: "risk lane",
                  error: "ROUND_CAP_EXCEEDED",
                  error_type: "round_cap_exceeded",
                  partial_output: "Risk lane partial notes.",
                  rounds_completed: 25,
                  round_cap_exceeded: true,
                },
              ],
            },
          }),
        ]}
      />,
    );

    expandSummarySection(/子智能体/);

    expect(
      screen.getByText("Pricing lane result is ready."),
    ).toBeInTheDocument();
    expect(screen.getByText("ROUND_CAP_EXCEEDED")).toBeInTheDocument();
    expect(screen.getAllByText("1/2 已完成").length).toBeGreaterThan(0);
    expect(screen.getByText("1 异常")).toBeInTheDocument();
    expect(screen.getByText(/失败 lane: risk lane/)).toBeInTheDocument();
  });

  test("hides the workstation dock on tool tabs", async () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="terminal"
        events={[
          event({
            id: "shell-1",
            name: "shell_command",
            input: { command: "pnpm typecheck", cwd: "F:\\repo" },
            output: "Done in 10s",
          }),
        ]}
      />,
    );

    expect(await screen.findByTestId("mock-terminal-panel")).toBeInTheDocument();
    expect(screen.queryByText("工位")).not.toBeInTheDocument();
  });

  test("renders readable work steps and selected tool details", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        events={[
          event({ id: "transport-1", name: "stream_connection" }),
          event({
            id: "read-1",
            name: "read_file",
            input: { path: "src/app.tsx" },
            output: "const value = 1;",
          }),
          event({
            id: "shell-1",
            name: "shell_command",
            status: "running",
            startedAt: 2000,
            input: { command: "npm run typecheck" },
          }),
          event({
            id: "child-1",
            name: "grep",
            parentToolUseId: "shell-1",
            input: { pattern: "Agent Workspace" },
          }),
        ]}
      />,
    );

    expect(screen.getByRole("tablist", { name: /看板/ })).toBeInTheDocument();
    expandSummarySection(/(?:待办事项|进展)/);
    expect(screen.getAllByText("处理线索").length).toBeGreaterThan(0);
    expect(screen.queryByText("电脑视图")).not.toBeInTheDocument();
    expect(screen.getByTitle("当前对话 · 执行任务中...")).toBeInTheDocument();

    expect(screen.queryByText("活动轨迹")).not.toBeInTheDocument();
  });

  test("groups screen frames by phase while keeping phase titles visible", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        events={[
          event({
            id: "read-server",
            name: "read_file",
            input: { path: "src/context.ts" },
          }),
          event({
            id: "snapshot-1",
            name: "todo_write",
            startedAt: 1200,
            input: {
              workbenchSnapshot: {
                schemaVersion: 2,
                version: 1,
                status: "running",
                phases: [
                  {
                    id: "phase-read",
                    index: 1,
                    total: 2,
                    title: "Phase 1: Read context",
                    status: "running",
                    activeItemId: "read-server",
                  },
                  {
                    id: "phase-test",
                    index: 2,
                    total: 2,
                    title: "Phase 2: Run tests",
                    status: "pending",
                  },
                ],
                currentPhaseId: "phase-read",
                currentItemId: "read-server",
                updatedAt: "2026-01-01T00:00:00.000Z",
              },
            },
          }),
          event({
            id: "shell-server",
            name: "shell_command",
            status: "running",
            startedAt: 2000,
            input: { command: "pnpm test" },
          }),
          event({
            id: "snapshot-2",
            name: "todo_write",
            startedAt: 2200,
            input: {
              workbenchSnapshot: {
                schemaVersion: 2,
                version: 2,
                status: "running",
                phases: [
                  {
                    id: "phase-read",
                    index: 1,
                    total: 2,
                    title: "Phase 1: Read context",
                    status: "done",
                  },
                  {
                    id: "phase-test",
                    index: 2,
                    total: 2,
                    title: "Phase 2: Run tests",
                    status: "running",
                    activeItemId: "shell-server",
                  },
                ],
                currentPhaseId: "phase-test",
                currentItemId: "shell-server",
                updatedAt: "2026-01-01T00:00:01.000Z",
              },
            },
          }),
        ]}
      />,
    );

    expandSummarySection(/(?:待办事项|进展)/);

    // Backend phase titles stay visible after their machine prefix is removed.
    const taskPlan = screen.getByTestId("workbench-task-plan");
    expect(taskPlan).toHaveTextContent(/Read context/);
    expect(taskPlan).toHaveTextContent(/Run tests/);
    expect(screen.getByTitle(/Read context/)).toBeInTheDocument();
    expect(screen.getByTitle(/Run tests/)).toBeInTheDocument();

    expect(screen.queryByText("电脑视图")).not.toBeInTheDocument();
  });

  test("shows verification-required audit as waiting instead of many failed reads", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        events={[
          event({
            id: "read-package",
            name: "read_file",
            status: "done",
            input: { path: "package.json" },
          }),
          event({
            id: "read-context",
            name: "read_file",
            status: "done",
            startedAt: 1200,
            input: { path: "src/context.tsx" },
          }),
          event({
            id: "verify-required",
            name: "verification:manual",
            status: "error",
            startedAt: 2000,
            input: { command: "verification required" },
            output: {
              summary:
                "Code changes were produced but no verification step was recorded before final answer.",
            },
          }),
        ]}
      />,
    );

    expandSummarySection(/(?:待办事项|进展)/);

    expect(screen.getByTestId("workbench-task-plan")).toHaveTextContent(
      /补齐上下文/,
    );
    expect(screen.getByTestId("workbench-task-plan")).toHaveTextContent(
      /收拢答案/,
    );
    expect(screen.getByTitle("当前对话 · 待确认")).toBeInTheDocument();
    expect(screen.queryByTitle("当前对话 · 遇到问题")).not.toBeInTheDocument();

    expect(screen.queryByText("电脑视图")).not.toBeInTheDocument();
  });

  test("prefers compact phase tasks over a duplicated narrative outline", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        events={[
          event({
            id: "read-1",
            name: "read_file",
            input: { path: "src/app.tsx" },
            output: "const value = 1;",
          }),
        ]}
        progressOutline={[
          {
            iteration: 1,
            intentText: "先查看项目结构",
            executionCount: 2,
            facts: ["已确认入口文件位置"],
          },
          {
            iteration: 2,
            intentText: "修复构建错误",
            executionCount: 1,
            facts: ["已确认配置存在"],
          },
          {
            iteration: 3,
            intentText: "运行测试验证",
            executionCount: 3,
            facts: ["测试全部通过"],
          },
        ]}
      />,
    );

    expandSummarySection(/(?:待办事项|进展)/);

    expect(screen.getByText("P1")).toBeInTheDocument();
    expect(screen.getByTestId("workbench-task-plan")).toHaveTextContent(
      /补齐上下文|了解代码结构/,
    );
    expect(screen.queryByText("先查看项目结构")).not.toBeInTheDocument();
    expect(screen.queryByText("修复构建错误")).not.toBeInTheDocument();
    expect(screen.queryByText("运行测试验证")).not.toBeInTheDocument();
    expect(screen.queryByText("已确认入口文件位置")).not.toBeInTheDocument();
    expect(screen.queryByText("已确认配置存在")).not.toBeInTheDocument();
    expect(screen.queryByText("测试全部通过")).not.toBeInTheDocument();
  });

  test("falls back to the phase list when the progress outline is empty", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        events={[
          event({
            id: "read-1",
            name: "read_file",
            input: { path: "src/app.tsx" },
            output: "const value = 1;",
          }),
        ]}
        progressOutline={[]}
      />,
    );

    expandSummarySection(/(?:待办事项|进展)/);

    expect(screen.getByTestId("workbench-task-plan")).toHaveTextContent(
      /补齐上下文|收拢答案|Read context/,
    );
  });

  test("shows recovered tool failures as warnings instead of failing the phase", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        events={[
          event({
            id: "read-package",
            name: "read_file",
            status: "done",
            input: { path: "frontend/package.json" },
          }),
          event({
            id: "read-page-failed",
            name: "read_file",
            status: "error",
            startedAt: 1200,
            input: { path: "frontend/src/app/workspace/page.tsx" },
            output:
              "(工具失败) status=failed error=TypeError\n请在下一轮 Thought 中分析失败原因，然后换一种方式重试",
          }),
          event({
            id: "fallback-read",
            name: "ipython",
            status: "done",
            startedAt: 1400,
            input: { command: "read via pathlib" },
            output: "frontend/src/app/workspace/page.tsx",
          }),
        ]}
        hasAnswer
        runSettled
      />,
    );

    expandSummarySection(/(?:待办事项|进展)/);

    expect(screen.getByText(/补齐上下文/)).toBeInTheDocument();
    expect(screen.getByTitle("当前对话 · 已完成")).toBeInTheDocument();
    expect(screen.queryByTitle("当前对话 · 遇到问题")).not.toBeInTheDocument();

    expect(screen.queryByText("电脑视图")).not.toBeInTheDocument();
  });

});
