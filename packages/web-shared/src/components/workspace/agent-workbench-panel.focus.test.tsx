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
  test("folds a trailing running step into a result once the sub-agent settles", async () => {
    // The last tool block never received a done event, but the agent reached
    // a terminal finished marker. The process view must stop showing a live
    // running window and surface the step's output as a completed result.
    renderWorkbench(
      <ThreadStreamingContext.Provider
        value={{ streamingMessage: null, subgraphStreams: {} }}
      >
        <ThreadValuesContext.Provider value={{ values: {} as never }}>
          <AgentWorkbenchPanel
            focusedAgentId="researcher-a"
            focusedAgentView="screen"
            events={[
              event({
                id: "spawn-1",
                name: "subagent",
                lifecycle: "spawned",
                status: "running",
                agentId: "researcher-a",
                subAgentRole: "researcher",
                subagentCodename: "Spark-01",
                startedAt: 1000,
              }),
              event({
                id: "read-1",
                name: "read_file",
                status: "running",
                agentId: "researcher-a",
                subAgentRole: "researcher",
                input: { path: "report.md" },
                output: "正在读取 report.md",
                startedAt: 1500,
              }),
              event({
                id: "finish-1",
                name: "subagent",
                lifecycle: "finished",
                status: "done",
                agentId: "researcher-a",
                subAgentRole: "researcher",
                subagentCodename: "Spark-01",
                startedAt: 2000,
                output: {
                  agent_id: "researcher-a",
                  role: "researcher",
                  codename: "Spark-01",
                  ok: true,
                  duration_s: 1.2,
                  iteration_count: 2,
                  output: "调研完成",
                },
              }),
            ]}
          ></AgentWorkbenchPanel>
        </ThreadValuesContext.Provider>
      </ThreadStreamingContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("member-process-view")).toBeInTheDocument();
    });
    expect(
      screen.getByTestId("subagent-main-conversation"),
    ).toBeInTheDocument();
    // Settled: no live typewriter window, but the step output is reachable.
    expect(screen.queryByTestId("live-exec-stream")).not.toBeInTheDocument();
    const conversation = screen.getByTestId("subagent-main-conversation");
    fireEvent.click(screen.getByText(/过程回放/));
    expect(conversation.textContent).toContain("正在读取 report.md");
  });

  test("keeps the summary view when the focus intent asks for it", async () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        focusedAgentId="agent-2"
        focusedAgentView="summary"
        events={[
          event({
            id: "agent-2-spawn",
            name: "subagent_spawned",
            agentId: "agent-2",
            agentName: "Writer",
            subAgentRole: "writer",
            subagentCodename: "Spark-02",
            status: "running",
          }),
          event({
            id: "agent-2-read",
            name: "read_file",
            agentId: "agent-2",
            subAgentRole: "writer",
            input: { path: "writer.md" },
            startedAt: 2000,
          }),
        ]}
      />,
    );

    // A member focus always opens that member's own process.
    await waitFor(() => {
      expect(screen.getByTestId("member-process-view")).toBeInTheDocument();
    });
    expect(screen.queryByText("Agent 集群 - 独立进程")).not.toBeInTheDocument();

    expect(
      screen.getByTestId("member-process-view"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("interleaved-process-timeline")).toBeInTheDocument();
    expect(screen.queryByText("research.md")).not.toBeInTheDocument();
  });

  test("keeps the focused sub-agent stream stable during snapshot churn", async () => {
    const focusEvents = [
      event({
        id: "agent-2-spawn",
        name: "subagent_spawned",
        agentId: "agent-2",
        agentName: "Writer",
        subAgentRole: "writer",
        subagentCodename: "Spark-02",
        status: "running",
      }),
      event({
        id: "agent-2-read",
        name: "read_file",
        agentId: "agent-2",
        subAgentRole: "writer",
        input: { path: "writer.md" },
        startedAt: 2000,
      }),
    ];
    const { rerender } = renderWorkbench(
      <AgentWorkbenchPanel focusedAgentId="agent-2" events={focusEvents} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("member-process-view")).toBeInTheDocument();
    });

    // Streaming churn rebuilds agentTiles with a fresh identity; the stale
    // focus intent must not yank the user back to the sub-agent view.
    rerender(
      <AgentWorkbenchPanel
        focusedAgentId="agent-2"
        events={[
          ...focusEvents,
          event({
            id: "agent-2-read-2",
            name: "read_file",
            agentId: "agent-2",
            subAgentRole: "writer",
            status: "running",
            input: { path: "writer-2.md" },
            startedAt: 2200,
          }),
        ]}
      />,
    );
    expect(screen.queryByText("Agent 集群 - 独立进程")).not.toBeInTheDocument();
    expect(
      screen.getByTestId("subagent-main-conversation"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("interleaved-process-timeline"),
    ).toBeInTheDocument();
  });

  test("switches a repeated focus intent from summary to the sub-agent stream", async () => {
    const focusEvents = [
      event({
        id: "agent-2-spawn",
        name: "subagent_spawned",
        agentId: "agent-2",
        agentName: "Writer",
        subAgentRole: "writer",
        subagentCodename: "Spark-02",
        status: "running",
      }),
      event({
        id: "agent-2-read",
        name: "read_file",
        agentId: "agent-2",
        subAgentRole: "writer",
        input: { path: "writer.md" },
        startedAt: 2000,
      }),
    ];
    const { rerender } = renderWorkbench(
      <AgentWorkbenchPanel
        focusedAgentId="agent-2"
        focusedAgentView="summary"
        focusedAgentNonce={1}
        events={focusEvents}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("member-process-view")).toBeInTheDocument();
    });
    expect(screen.queryByText("Agent 集群 - 独立进程")).not.toBeInTheDocument();

    // A fresh explicit screen intent opens the selected agent's conversation.
    rerender(
      <AgentWorkbenchPanel
        focusedAgentId="agent-2"
        focusedAgentView="screen"
        focusedAgentNonce={2}
        events={focusEvents}
      />,
    );
    await waitFor(() => {
      expect(screen.getByTestId("member-process-view")).toBeInTheDocument();
    });
    expect(
      screen.getByTestId("subagent-main-conversation"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("interleaved-process-timeline"),
    ).toBeInTheDocument();
  });

  test("keeps main-agent transcript selections out of a duplicate workbench trace", async () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        focusedEventId="write-2"
        focusedEventKind="execution"
        focusedEventView="trace"
        focusedEventNonce={1}
        events={[
          event({
            id: "read-1",
            name: "read_file",
            input: { path: "src/old.ts" },
          }),
          event({
            id: "write-2",
            name: "write_file",
            input: { path: "src/selected.ts" },
            startedAt: 2000,
          }),
        ]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("agent-summary-scroll-viewport")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "概要" })).not.toBeInTheDocument();
    });
    expect(screen.queryByText("活动轨迹")).not.toBeInTheDocument();
  });

  test("opens the matching evidence surface for a selected transcript action", async () => {
    const onSelectTab = vi.fn();
    const { rerender } = renderWorkbench(
      <AgentWorkbenchPanel
        focusedEventId="write-2"
        focusedEventKind="execution"
        focusedEventView="trace"
        focusedEventNonce={1}
        onSelectTab={onSelectTab}
        events={[
          event({
            id: "write-2",
            name: "write_file",
            input: { path: "src/selected.ts" },
          }),
        ]}
      />,
    );

    await waitFor(() => expect(onSelectTab).toHaveBeenCalledWith("diff"));

    rerender(
      <AgentWorkbenchPanel
        focusedEventId="shell-3"
        focusedEventKind="execution"
        focusedEventView="trace"
        focusedEventNonce={2}
        onSelectTab={onSelectTab}
        events={[
          event({
            id: "shell-3",
            name: "shell_command",
            input: { command: "pnpm test" },
          }),
        ]}
      />,
    );

    // The terminal tab is the user's own shell and cannot replay this
    // command, so a shell step lands on its trace instead of a new terminal.
    await waitFor(() => expect(onSelectTab).toHaveBeenLastCalledWith("agent"));
    expect(onSelectTab).not.toHaveBeenCalledWith("terminal");
  });

  // SKIPPED: focusedProcessEvent detail rendering was removed in recent refactor.
  // Design decision: "思考/执行详情均在对话框内完整展示，右侧不再重复渲染"
  // (see AgentSummaryPage in agent-summary-page.tsx)
  test.skip("renders selected public thinking detail in the summary panel", async () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        focusedEventId="thinking-7"
        focusedEventKind="thinking"
        focusedEventView="summary"
        focusedEventNonce={1}
        focusedProcessEvent={{
          kind: "thinking",
          summary: "已确认时间线顺序",
          detail:
            "已确认公开进展位于工具结果之后，最终回答之前；下一步检查刷新后的顺序是否保持。",
          status: "done",
          count: 2,
          phaseId: "phase-verify",
          timelineSequence: 7,
        }}
        events={[]}
      />,
    );

    // The detail text now renders in a thinking-detail card so the user can
    // read the full thought after clicking the thinking row in the chat.
    expect(
      screen.getByText(
        "已确认公开进展位于工具结果之后，最终回答之前；下一步检查刷新后的顺序是否保持。",
      ),
    ).toBeInTheDocument();
    // The summary label and transcript-only metadata stay out of the panel.
    expect(screen.queryByText("当前对话")).not.toBeInTheDocument();
    expect(screen.queryByText("phase-verify")).not.toBeInTheDocument();
    expect(screen.queryByText(/时间线第 7 条/)).not.toBeInTheDocument();
    expect(screen.queryByText("#7")).not.toBeInTheDocument();
    expect(
      screen.queryByText("暂无运行中的机器人进程"),
    ).not.toBeInTheDocument();
  });

  test.skip("renders selected execution detail in the summary panel", async () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        focusedEventId="write-9"
        focusedEventKind="execution"
        focusedEventView="summary"
        focusedEventNonce={1}
        focusedProcessEvent={{
          kind: "execution",
          summary: "已更新消息排版",
          detail: "修改了主对话里的进展行，右侧会展示对应证据。",
          status: "done",
          count: 1,
        }}
        events={[]}
      />,
    );

    // The detail text now renders in an execution-detail card.
    expect(
      screen.getByText("修改了主对话里的进展行，右侧会展示对应证据。"),
    ).toBeInTheDocument();
    expect(screen.queryByText("当前对话")).not.toBeInTheDocument();
    expect(screen.queryByText("执行日志")).not.toBeInTheDocument();
  });

  test("renders every selected sub-agent frame as an independent conversation", async () => {
    const baseEvents = [
      event({
        id: "server-phases:turn-1",
        name: "todo_write",
        status: "running",
        input: {
          items: [
            { content: "Phase 1: Research", status: "in_progress" },
            { content: "Phase 2: Write up", status: "pending" },
          ],
        },
      }),
      event({
        id: "agent-2-spawn",
        name: "subagent_spawned",
        agentId: "agent-2",
        agentName: "Writer",
        subAgentRole: "writer",
        subagentCodename: "Spark-02",
        status: "running",
      }),
      event({
        id: "agent-2-step-1",
        name: "read_file",
        agentId: "agent-2",
        subAgentRole: "writer",
        status: "done",
        input: { path: "history.md" },
        startedAt: 2000,
      }),
      event({
        id: "agent-2-step-2",
        name: "read_file",
        agentId: "agent-2",
        subAgentRole: "writer",
        status: "running",
        input: { path: "current.md" },
        startedAt: 2100,
      }),
    ];
    renderWorkbench(
      <AgentWorkbenchPanel focusedAgentId="agent-2" events={baseEvents} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("member-process-view")).toBeInTheDocument();
    });
    expect(
      screen.getByTestId("subagent-main-conversation"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("interleaved-process-timeline"),
    ).toBeInTheDocument();
    expect(screen.queryByText("子智能体对话")).not.toBeInTheDocument();
  });

  test("renders the deployed site in the browser tab once the run settles", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="browser"
        hasAnswer
        runSettled
        resultPreviewUrl="https://demo.vercel.app"
        events={[
          event({
            id: "read-1",
            name: "read_file",
            input: { path: "src/app.tsx" },
            output: "const value = 1;",
          }),
        ]}
      />,
    );

    expect(screen.getByTestId("mock-live-preview")).toHaveAttribute(
      "data-preview-url",
      "https://demo.vercel.app",
    );
    expect(
      screen.queryByTestId("mock-browser-preview"),
    ).not.toBeInTheDocument();
  });

  test("prefers the live inline preview while streaming and can switch to the deployed site", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="browser"
        resultPreviewUrl="https://demo.vercel.app"
        browserPreviewBlocks={{ html: "<div>hi</div>", css: "", js: "" }}
        events={[
          event({
            id: "read-1",
            name: "read_file",
            status: "running",
            input: { path: "src/app.tsx" },
          }),
        ]}
      />,
    );

    const preview = screen.getByTestId("mock-live-preview");
    expect(preview).toHaveAttribute("data-preview-url", "");
    expect(preview).toHaveAttribute("data-has-srcdoc", "true");

    fireEvent.click(screen.getByRole("button", { name: "已部署" }));
    expect(screen.getByTestId("mock-live-preview")).toHaveAttribute(
      "data-preview-url",
      "https://demo.vercel.app",
    );
  });

  test("uses server workspace focus as the default workbench tab", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        events={[
          event({
            id: "server-phases:turn-1",
            name: "todo_write",
            status: "running",
            input: {
              source: "turn.phases",
              workspaceFocus: {
                itemId: "file-change-1",
                view: "diff",
                title: "Editing src/app.ts",
              },
              items: [
                {
                  content: "Phase 1: Patch UI",
                  status: "in_progress",
                  activeItemId: "file-change-1",
                },
              ],
            },
          }),
        ]}
      />,
    );

    expect(screen.getByRole("tab", { name: "差异" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  test("keeps explicit activeTab ahead of server workspace focus", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="terminal"
        events={[
          event({
            id: "server-phases:turn-1",
            name: "todo_write",
            status: "running",
            input: {
              source: "turn.phases",
              workspaceFocus: {
                itemId: "file-change-1",
                view: "diff",
                title: "Editing src/app.ts",
              },
              items: [
                {
                  content: "Phase 1: Patch UI",
                  status: "in_progress",
                  activeItemId: "file-change-1",
                },
              ],
            },
          }),
        ]}
      />,
    );

    expect(screen.queryByRole("tab", { name: "CLI" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "终端" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.queryByRole("tab", { name: "差异" })).not.toBeInTheDocument();
  });

  test("maps terminal workspace focus to the terminal tab", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        events={[
          event({
            id: "shell-1",
            name: "shell_command",
            status: "running",
            input: { command: "pnpm test" },
          }),
          event({
            id: "server-phases:turn-1",
            name: "todo_write",
            status: "running",
            input: {
              source: "turn.phases",
              workspaceFocus: {
                itemId: "shell-1",
                view: "terminal",
                title: "Running tests",
              },
              items: [
                {
                  content: "Phase 1: Verify",
                  status: "in_progress",
                  activeItemId: "shell-1",
                },
              ],
            },
          }),
        ]}
      />,
    );

    expect(screen.getByRole("tab", { name: "终端" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  test("keeps the redundant subagent event stream tab removed", () => {
    renderWorkbench(<AgentWorkbenchPanel events={[]} />);

    expect(
      screen.queryByRole("tab", { name: /子线程事件流/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "智能体工作台" }),
    ).toBeInTheDocument();
  });

  test("keeps the subagent tab hidden while preserving summary observability", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="subagents"
        events={[
          event({
            id: "parent-call-1",
            name: "call_agent_parallel",
            status: "running",
            input: {
              specs: [{ agent_id: "researcher", prompt: "pricing lane" }],
            },
          }),
          event({
            id: "spawn-1",
            name: "subagent",
            lifecycle: "spawned",
            status: "running",
            parentToolUseId: "parent-call-1",
            agentId: "researcher-a",
            subAgentRole: "researcher",
            subagentCodename: "Spark-01",
            thought: "Research lane: collect pricing signals",
          }),
          event({
            id: "bb-1",
            name: "bb_write",
            status: "done",
            parentToolUseId: "parent-call-1",
            subAgentRole: "researcher",
            startedAt: 2000,
            input: { key: "market.pricing" },
          }),
          event({
            id: "write-1",
            name: "write_file",
            status: "done",
            parentToolUseId: "parent-call-1",
            subAgentRole: "researcher",
            startedAt: 3000,
            input: { path: "reports/pricing.md" },
          }),
          event({
            id: "finish-1",
            name: "subagent",
            lifecycle: "finished",
            status: "done",
            parentToolUseId: "parent-call-1",
            agentId: "researcher-a",
            subAgentRole: "researcher",
            subagentCodename: "Spark-01",
            durationMs: 1500,
            filesTouched: ["reports/pricing.md"],
            startedAt: 4000,
          }),
        ]}
      />,
    );

    expect(
      screen.queryByRole("tab", { name: "\u5b50\u667a\u80fd\u4f53" }),
    ).not.toBeInTheDocument();
    expect(screen.getByTitle("当前对话 · 执行任务中...")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "查看主电脑" }),
    ).toBeInTheDocument();
  });

});
