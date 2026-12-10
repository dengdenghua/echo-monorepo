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
  test("shows only observed context categories in the summary", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        events={[
          event({
            id: "read-context-1",
            name: "read_file",
            input: { path: "src/context.ts" },
            output: "export const context = true;",
          }),
          event({
            id: "write-context-1",
            name: "write_file",
            startedAt: 1500,
            input: {
              changes: [
                { path: "reports/market_report.md", op: "create" },
                { path: "scripts/analyze.py", op: "create" },
              ],
            },
          }),
          event({
            id: "todo-context-1",
            name: "todo_write",
            startedAt: 1750,
            input: {
              todos: [
                {
                  content: "Draft a context plan",
                  status: "pending",
                },
              ],
            },
          }),
          event({
            id: "search-context-1",
            name: "web_search",
            startedAt: 2000,
            input: { query: "AI market" },
            output: {
              results: [
                {
                  title: "AI Market Size Report",
                  url: "https://example.com/ai-market-size",
                  snippet: "Market sizing overview",
                },
                {
                  title: "Industry Forecast",
                  url: "https://research.example.org/forecast",
                },
              ],
            },
          }),
          event({
            id: "search-context-2",
            name: "web_search",
            startedAt: 2250,
            input: { query: "sleep tech" },
            output:
              '(real tool execution succeeded) web_search\n{"query":"sleep tech","backend":"ddg","results":[{"title":"Eight Sleep raises $50M","url":"https://techcrunch.com/eight-sleep-funding","snippet":"Funding news"},{"title":"Oura Ring 5 review","url":"https://www.tomsguide.com/reviews/oura-ring-5"}]}',
          }),
          event({
            id: "search-context-3",
            name: "web_search",
            startedAt: 2350,
            input: {
              query: "企业级AI Agent工作流自动化市场规模 2025 2026",
            },
            output:
              '(real tool execution succeeded) web_search\n{"query": "企业级AI Agent工作流自动化市场规模 2025 2026", "backend": "ddg", "results": [{"title": "企业 AI Agent 落地现状深度调研：从技术 Demo 到&quot;数字员工&quot;规模化实战【2026】 | QubitTool", "url": "https://qubittool.com/zh/blog/enterprise-ai-agent-status-2026", "snipp …(已截断)',
          }),
          event({
            id: "shell-context-1",
            name: "shell_command",
            startedAt: 2500,
            input: { command: "pnpm typecheck" },
            output: "Done in 10s",
          }),
        ]}
      />,
    );

    expandSummarySection(/参考资料/);

    expect(screen.getByText("参考资料")).toBeInTheDocument();
    expect(screen.queryByText("Repo Wiki")).not.toBeInTheDocument();
    expect(screen.queryByText("\u77e5\u8bc6\u5361")).not.toBeInTheDocument();
    expect(screen.queryByText("\u8bb0\u5fc6")).not.toBeInTheDocument();
    expect(screen.queryByText("todo_write")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /\u5f85\u529e plan/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "\u7ec8\u7aef 1 \u6761\u6765\u6e90",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "\u5176\u4ed6 1 \u6761\u6765\u6e90",
      }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("context.ts")).toBeInTheDocument();
    // Files this run wrote are its outputs, never sources it consulted.
    expect(screen.queryByText("market_report.md")).not.toBeInTheDocument();
    expect(screen.queryByText("analyze.py")).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "\u641c\u7d22/\u7f51\u9875 5 \u6761\u6765\u6e90",
      }),
    );
    expect(screen.getByText("AI Market Size Report")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /AI Market Size Report/ }),
    ).toHaveAttribute("href", "https://example.com/ai-market-size");
    expect(
      screen.queryByText("https://example.com/ai-market-size"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Industry Forecast")).toBeInTheDocument();
    expect(screen.getByText("Eight Sleep raises $50M")).toBeInTheDocument();
    expect(
      screen.queryByText("https://techcrunch.com/eight-sleep-funding"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Oura Ring 5 review")).toBeInTheDocument();
    expect(
      screen.getByText(
        '企业 AI Agent 落地现状深度调研：从技术 Demo 到"数字员工"规模化实战【2026】 | QubitTool',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "https://qubittool.com/zh/blog/enterprise-ai-agent-status-2026",
      ),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("AI market")).not.toBeInTheDocument();
    expect(screen.queryByText("sleep tech")).not.toBeInTheDocument();
  });

  test("shows confirmed local file-search matches as file context", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        events={[
          event({
            id: "glob-context-1",
            name: "glob_files",
            input: { pattern: "**/approval_gate.py", path: "." },
            output: {
              files: ["runtime/safety/approval/approval_gate.py"],
            },
          }),
          event({
            id: "grep-context-1",
            name: "grep_text",
            startedAt: 1250,
            input: { pattern: "waiting_user" },
            output: [
              {
                path: "runtime/sensing/gateway/computer_control_session.py",
                line: 131,
              },
            ],
          }),
          event({
            id: "empty-search-context-1",
            name: "search_files",
            startedAt: 1500,
            input: { pattern: "not-a-source" },
            output: [],
          }),
        ]}
      />,
    );

    expandSummarySection(/参考资料/);

    expect(screen.getByText("approval_gate.py")).toBeInTheDocument();
    expect(screen.getByText("computer_control_session.py")).toBeInTheDocument();
    expect(screen.queryByText("not-a-source")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "文件 2 条来源" }),
    ).toBeInTheDocument();
  });

  test("shows sources injected before tool execution in context", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        events={[
          event({
            id: "todo-only",
            name: "todo_write",
            input: { todos: [{ content: "Inspect", status: "in_progress" }] },
          }),
        ]}
        groundingSources={[
          {
            kind: "source",
            title: "approval_gate.py",
            path: "runtime/safety/approval/approval_gate.py:44",
          },
          {
            kind: "doc",
            title: "Runtime architecture",
            path: "docs/runtime-architecture.md",
          },
        ]}
      />,
    );

    expandSummarySection(/参考资料/);

    expect(screen.getByText("approval_gate.py")).toBeInTheDocument();
    expect(screen.getByText("Runtime architecture")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "文件 2 条来源" }),
    ).toBeInTheDocument();
  });

  test("shows typed workbench evidence without parsing tool output", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        events={[
          event({
            id: "snapshot-evidence",
            name: "todo_write",
            input: {
              workbenchSnapshot: {
                schemaVersion: 2,
                version: 3,
                status: "running",
                phases: [],
                evidence: [
                  {
                    id: "tool:read-1:runtime/protocol/items.py",
                    kind: "file",
                    title: "items.py",
                    uri: "runtime/protocol/items.py",
                    status: "observed",
                    origin: "tool",
                    sourceItemId: "read-1",
                  },
                ],
                updatedAt: "2026-08-12T00:00:00.000Z",
              },
            },
          }),
        ]}
      />,
    );

    expandSummarySection(/参考资料/);

    expect(screen.getByText("items.py")).toBeInTheDocument();
    expect(screen.queryByText("wrong.py")).not.toBeInTheDocument();
    expect(screen.queryByText("globals.cs")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "文件 1 条来源" }),
    ).toBeInTheDocument();
  });

  test("counts user-fed context files (uploaded + attachments) in context stats", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="agent"
        events={[
          event({
            id: "read-context-1",
            name: "read_file",
            input: { path: "src/app.ts" },
            output: "const app = 1;",
          }),
        ]}
        userInput={{
          text: "分析这些文件",
          uploadedFiles: [
            { filename: "report.pdf", path: "uploads/report.pdf" },
            { filename: "data.csv", path: "uploads/data.csv" },
          ],
          attachments: [{ filename: "spec.md" }],
        }}
      />,
    );

    expandSummarySection(/参考资料/);

    // 喂入的上下文文件应出现在 files 分类中
    expect(screen.getByText("report.pdf")).toBeInTheDocument();
    expect(screen.getByText("data.csv")).toBeInTheDocument();
    expect(screen.getByText("spec.md")).toBeInTheDocument();

    // 上传文件/附件 + 过程件 read_file 应合计为 4 条文件来源
    expect(
      screen.getByRole("button", {
        name: /\u6587\u4ef6 4 \u6761\u6765\u6e90/,
      }),
    ).toBeInTheDocument();
  });

  test("keeps references separate from composer context usage and compression", () => {
    const onCompressContext = vi.fn();
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="agent"
        events={[
          event({
            id: "read-context-window",
            name: "read_file",
            input: { path: "src/context-window.ts" },
            output: "export const contextWindow = true;",
          }),
        ]}
        contextTokens={118_000}
        maxContextTokens={200_000}
        onCompressContext={onCompressContext}
      />,
    );

    expandSummarySection(/参考资料/);

    expect(screen.getByTestId("agent-summary-scroll-viewport")).toHaveClass(
      "min-w-0",
      "overflow-x-hidden",
      "overflow-y-auto",
    );
    expect(
      screen.getByLabelText("本轮任务查阅的网页、文件和其他资料"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("workbench-context-usage-bar")).not.toBeInTheDocument();
    expect(screen.queryByText("59%")).not.toBeInTheDocument();
    const referenceList = screen.getByTestId("workbench-reference-list");
    expect(referenceList).toHaveClass("space-y-1", "overflow-x-hidden");
    expect(referenceList).not.toHaveClass("grid", "flex-1");
    expect(referenceList).not.toHaveClass("max-h-64", "overflow-y-auto");

    expect(screen.queryByRole("button", { name: "压缩" })).not.toBeInTheDocument();
    expect(onCompressContext).not.toHaveBeenCalled();
  });

  test("surfaces real sub-agents as task cards", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="subagents"
        events={[
          event({
            id: "agent-1",
            name: "subagent_spawned",
            agentId: "agent-1",
            agentName: "Researcher",
            subAgentRole: "researcher",
            subagentCodename: "Spark-01",
            thought: "Collect background sources",
            status: "running",
          }),
          event({
            id: "agent-2",
            name: "subagent_finished",
            agentId: "agent-2",
            agentName: "Writer",
            subAgentRole: "writer",
            subagentCodename: "Spark-02",
            observation: "Draft completed",
            status: "done",
            startedAt: 2000,
          }),
        ]}
      />,
    );

    // Summary page shows agent labels (codenames) inside the roster section
    expect(
      screen.queryByRole("tab", { name: "\u5b50\u667a\u80fd\u4f53" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /子智能体/ }));
    expect(screen.getAllByText("Spark-01").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Spark-02").length).toBeGreaterThan(0);
  });

  test("maps a legacy role focus to the sub-agent execution screen", async () => {
    const spawn = event({
      id: "spawn-1",
      name: "subagent",
      lifecycle: "spawned",
      status: "running",
      parentToolUseId: "parent-call-1",
      agentId: "designer-a",
      subAgentRole: "designer",
      subagentCodename: "Spark-Design",
      thought: "Create the interaction design direction",
    });
    const { rerender } = renderWorkbench(
      <AgentWorkbenchPanel events={[spawn]} />,
    );

    // The spawn event alone must not replace the main summary.
    expect(screen.queryByText("Agent 集群 - 创建助手")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "角色卡" }),
    ).not.toBeInTheDocument();

    // A later tool event still keeps the summary page normal.
    rerender(
      <AgentWorkbenchPanel
        events={[
          spawn,
          event({
            id: "read-1",
            name: "read_file",
            status: "running",
            parentToolUseId: "parent-call-1",
            subAgentRole: "designer",
            startedAt: 2000,
            input: { path: "design.md" },
          }),
        ]}
      />,
    );

    await waitFor(() => {
      expect(
        screen.queryByText("Agent 集群 - 创建助手"),
      ).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("tab", { name: /差异/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /终端/ })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("tab", { name: /浏览器/ }),
    ).not.toBeInTheDocument();

    // Old role focus intents remain safe, but land on the execution screen.
    rerender(
      <AgentWorkbenchPanel
        focusedAgentId="designer-a"
        focusedAgentView="role"
        focusedAgentNonce={1}
        events={[
          spawn,
          event({
            id: "read-1",
            name: "read_file",
            status: "running",
            parentToolUseId: "parent-call-1",
            subAgentRole: "designer",
            startedAt: 2000,
            input: { path: "design.md" },
          }),
        ]}
      />,
    );
    await waitFor(() => {
      expect(
        screen.getByTestId("member-process-view"),
      ).toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: "角色卡" }),
    ).not.toBeInTheDocument();
  });

  test("resolves a main-chat codename focus to the runtime agent tile", async () => {
    const onSelectTab = vi.fn();
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="agent"
        onSelectTab={onSelectTab}
        events={[
          event({
            id: "spawn-reviewer",
            name: "subagent",
            lifecycle: "spawned",
            status: "running",
            parentToolUseId: "parent-review",
            agentId: "reviewer-runtime-id",
            subAgentRole: "reviewer",
            subagentCodename: "Prism-fcc",
            thought: "Review the current frontend implementation",
          }),
        ]}
      />,
    );

    act(() => {
      window.dispatchEvent(
        new CustomEvent(AGENT_WORKBENCH_FOCUS_EVENT, {
          detail: {
            agentId: "Prism-fcc",
            tab: "agent",
            view: "screen",
          },
        }),
      );
    });

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "查看 Prism-fcc 独立进程" }),
      ).toHaveClass("border-foreground/25");
    });
    expect(onSelectTab).toHaveBeenCalledWith("agent");
  });

  test("keeps a historical main-chat agent inspectable after the workbench advances", async () => {
    renderWorkbench(
      <ThreadStreamingContext.Provider
        value={{ streamingMessage: null, subgraphStreams: {} }}
      >
        <ThreadValuesContext.Provider value={{ values: {} as never }}>
          <AgentWorkbenchPanel
            activeTab="agent"
            focusedAgentId="historic-reviewer"
            focusedAgentView="screen"
            focusedAgentNonce={1}
            focusedAgentSnapshot={{
              id: "historic-reviewer",
              name: "Prism-history",
              role: "reviewer",
              status: "done",
              task: "复核上一轮的前端视觉回归",
              summary: "已完成上一轮视觉回归并记录关键差异。",
              iterationCount: 3,
              filesTouchedCount: 2,
              index: 2,
            }}
            events={[]}
          />
        </ThreadValuesContext.Provider>
      </ThreadStreamingContext.Provider>,
    );

    fireEvent.click(await screen.findByText("任务说明"));
    await waitFor(() => {
      expect(screen.getByText("复核上一轮的前端视觉回归")).toBeInTheDocument();
    });
    expect(
      screen.getByText("已完成上一轮视觉回归并记录关键差异。"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("member-process-view"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "角色卡" }),
    ).not.toBeInTheDocument();
  });

  test("opens a completed child's result from its conversation receipt", async () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="agent"
        focusedAgentId="twin-health"
        focusedAgentView="summary"
        focusedAgentNonce={1}
        focusedAgentSnapshot={{
          id: "twin-health",
          name: "医疗健康协作分身",
          status: "done",
          task: "计算 19 × 23",
          summary: "HUB_FINAL_437",
        }}
        events={[
          event({
            id: "health-done",
            name: "subagent",
            lifecycle: "finished",
            agentId: "twin-health",
            status: "done",
          }),
        ]}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText("HUB_FINAL_437")).toBeInTheDocument(),
    );
    expect(screen.getByTestId("member-process-header")).toBeVisible();
    expect(screen.getByText("HUB_FINAL_437")).toBeInTheDocument();
  });

  test("shows only the focused sub-agent complete stream in the right workbench", async () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        focusedAgentId="agent-2"
        events={[
          event({
            id: "agent-1-spawn",
            name: "subagent_spawned",
            agentId: "agent-1",
            agentName: "Researcher",
            subAgentRole: "researcher",
            subagentCodename: "Spark-01",
            status: "running",
          }),
          event({
            id: "agent-1-read",
            name: "read_file",
            agentId: "agent-1",
            subAgentRole: "researcher",
            input: { path: "research.md" },
          }),
          event({
            id: "agent-2-spawn",
            name: "subagent_spawned",
            agentId: "agent-2",
            agentName: "Writer",
            subAgentRole: "writer",
            subagentCodename: "Spark-02",
            status: "running",
            startedAt: 2000,
          }),
          event({
            id: "agent-2-read",
            name: "read_file",
            agentId: "agent-2",
            subAgentRole: "writer",
            input: { path: "writer.md" },
            observation: "正在读取 writer.md",
            status: "running",
            startedAt: 2100,
          }),
        ]}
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
    expect(screen.getByTestId("live-exec-stream")).toHaveTextContent(
      "正在读取 writer.md",
    );
    expect(screen.queryByText("research.md")).not.toBeInTheDocument();
    expect(screen.queryByText("子智能体对话")).not.toBeInTheDocument();
  });

  test("renders a readable answer for a finished sub-agent without dumping metadata JSON", async () => {
    // Regression: the realtime bridge ships the sub-agent's answer text on
    // result.output (not observation), and the result envelope only carries
    // metadata (codename/role/duration_s/...). The process view must render the
    // answer text, not a JSON.stringify of the envelope.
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
                  avatar: "🔍",
                  ok: true,
                  duration_s: 2.5,
                  iteration_count: 4,
                  files_touched: ["reports/pricing.md"],
                  output: "调研完成：整理出三份定价策略报告",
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

    // The real answer text is shown...
    expect(
      screen.getByText("调研完成：整理出三份定价策略报告"),
    ).toBeInTheDocument();
    // ...and the metadata envelope is NOT rendered as the answer.
    expect(screen.queryByText(/"duration_s"/)).not.toBeInTheDocument();
    expect(screen.queryByText(/"iteration_count"/)).not.toBeInTheDocument();
    expect(screen.queryByText(/"agent_id"/)).not.toBeInTheDocument();
  });

  test("extracts a readable reason from a legacy stringified verdict", async () => {
    renderWorkbench(
      <ThreadStreamingContext.Provider
        value={{ streamingMessage: null, subgraphStreams: {} }}
      >
        <ThreadValuesContext.Provider value={{ values: {} as never }}>
          <AgentWorkbenchPanel
            activeTab="agent"
            focusedAgentId="historic-reviewer"
            focusedAgentView="screen"
            focusedAgentNonce={1}
            focusedAgentSnapshot={{
              id: "historic-reviewer",
              name: "Prism-history",
              role: "reviewer",
              status: "done",
              task: "复核审计发现",
              summary:
                '{"verdict":"drop","reason":"这只是运行状态，不是可执行的代码发现。"}',
              index: 2,
            }}
            events={[]}
          />
        </ThreadValuesContext.Provider>
      </ThreadStreamingContext.Provider>,
    );

    expect(
      await screen.findByText("这只是运行状态，不是可执行的代码发现。"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/"verdict"/)).not.toBeInTheDocument();
  });

});
