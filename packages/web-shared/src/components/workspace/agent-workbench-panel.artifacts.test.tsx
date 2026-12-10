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
  test("renders diff output as an Agent computer inner page", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="diff"
        hasAnswer
        runSettled
        events={[
          event({
            id: "write-1",
            name: "write_file",
            input: { path: "src/app.tsx" },
            output: {
              diff: "--- a/src/app.tsx\n+++ b/src/app.tsx\n@@\n-old\n+new",
            },
          }),
        ]}
      />,
    );

    expect(screen.getByRole("tab", { name: "差异" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("+++ b/src/app.tsx")).toBeInTheDocument();
    expect(screen.getByText("+new")).toBeInTheDocument();
    expect(screen.queryByText("Agent 01")).not.toBeInTheDocument();
  });

  test("keeps diff output hidden until the answer finishes", () => {
    const events = [
      event({
        id: "write-1",
        name: "write_file",
        input: { path: "src/app.tsx" },
        output: {
          diff: "--- a/src/app.tsx\n+++ b/src/app.tsx\n@@\n-old\n+new",
        },
      }),
    ];
    const { rerender } = renderWorkbench(
      <AgentWorkbenchPanel activeTab="diff" events={events} />,
    );

    expect(screen.getByRole("tab", { name: "差异" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.queryByText("+++ b/src/app.tsx")).not.toBeInTheDocument();
    expect(screen.queryByText("+new")).not.toBeInTheDocument();

    rerender(
      <AgentWorkbenchPanel
        activeTab="diff"
        hasAnswer
        runSettled
        events={events}
      />,
    );

    expect(screen.getByText("+++ b/src/app.tsx")).toBeInTheDocument();
    expect(screen.getByText("+new")).toBeInTheDocument();
  });

  test("defers generated artifacts and changed files while the answer streams", () => {
    const events = [
      event({
        id: "create-1",
        name: "write_file",
        input: {
          changes: [
            {
              path: "reports/nas_market_research_plan.md",
              op: "create",
              diff: [
                "--- /dev/null",
                "+++ b/reports/nas_market_research_plan.md",
                "@@ -0,0 +1,2 @@",
                "+# Plan",
                "+body",
              ].join("\n"),
            },
          ],
        },
      }),
      event({
        id: "edit-1",
        name: "edit_file",
        input: {
          changes: [
            {
              path: "src/app.tsx",
              op: "update",
              diff: "--- a/src/app.tsx\n+++ b/src/app.tsx\n@@\n-old\n+new",
            },
          ],
        },
      }),
    ];
    const generatedLabel = "\u751f\u6210\u4ea7\u7269";
    const changedLabel = "\u53d8\u66f4\u6587\u4ef6";
    const { rerender } = renderWorkbench(
      <AgentWorkbenchPanel events={events} />,
    );

    expect(screen.queryByText(generatedLabel)).not.toBeInTheDocument();
    expect(screen.queryByText(changedLabel)).not.toBeInTheDocument();

    rerender(<AgentWorkbenchPanel hasAnswer runSettled events={events} />);

    expect(screen.getByText(generatedLabel)).toBeInTheDocument();
    expect(screen.getByText(changedLabel)).toBeInTheDocument();
  });

  test("puts newly created files under generated artifacts in the summary", () => {
    const onSelectTab = vi.fn();
    renderWorkbench(
      <AgentWorkbenchPanel
        hasAnswer
        runSettled
        onSelectTab={onSelectTab}
        events={[
          event({
            id: "create-1",
            name: "write_file",
            input: {
              changes: [
                {
                  path: "reports/nas_market_research_plan.md",
                  op: "create",
                  diff: [
                    "--- /dev/null",
                    "+++ b/reports/nas_market_research_plan.md",
                    "@@ -0,0 +1,2 @@",
                    "+# Plan",
                    "+body",
                  ].join("\n"),
                },
              ],
            },
          }),
          event({
            id: "edit-1",
            name: "edit_file",
            input: {
              changes: [
                {
                  path: "src/app.tsx",
                  op: "update",
                  diff: "--- a/src/app.tsx\n+++ b/src/app.tsx\n@@\n-old\n+new",
                },
              ],
            },
          }),
        ]}
      />,
    );

    const generatedLabel = "\u751f\u6210\u4ea7\u7269";
    const changedLabel = "\u53d8\u66f4\u6587\u4ef6";
    const generatedList = listAfterSummaryLabel(generatedLabel);
    const changedList = listAfterSummaryLabel(changedLabel);

    expect(
      within(generatedList).getByText("nas_market_research_plan.md"),
    ).toBeInTheDocument();
    expect(
      within(generatedList).queryByText("app.tsx"),
    ).not.toBeInTheDocument();
    expect(within(changedList).getByText("app.tsx")).toBeInTheDocument();
    expect(
      within(changedList).queryByText("nas_market_research_plan.md"),
    ).not.toBeInTheDocument();
    expect(
      within(generatedList).queryByText("--- /dev/null"),
    ).not.toBeInTheDocument();
    expect(
      within(generatedList).queryByText(
        "+++ b/reports/nas_market_research_plan.md",
      ),
    ).not.toBeInTheDocument();

    fireEvent.click(
      within(generatedList).getByRole("button", {
        name: /reports\/nas_market_research_plan\.md/,
      }),
    );
    expect(onSelectTab).toHaveBeenCalledWith("artifacts");

    fireEvent.click(
      within(changedList).getByRole("button", { name: /src\/app\.tsx/ }),
    );
    expect(onSelectTab).toHaveBeenCalledWith("diff");
  });

  test("opens artifact rows through onOpenArtifact with the entry path", () => {
    const onSelectTab = vi.fn();
    const onOpenArtifact = vi.fn();
    renderWorkbench(
      <AgentWorkbenchPanel
        hasAnswer
        runSettled
        onSelectTab={onSelectTab}
        onOpenArtifact={onOpenArtifact}
        events={[
          event({
            id: "create-1",
            name: "write_file",
            input: {
              changes: [
                {
                  path: "reports/nas_market_research_plan.md",
                  op: "create",
                  diff: [
                    "--- /dev/null",
                    "+++ b/reports/nas_market_research_plan.md",
                    "@@ -0,0 +1,2 @@",
                    "+# Plan",
                    "+body",
                  ].join("\n"),
                },
              ],
            },
          }),
        ]}
      />,
    );

    expect(screen.getByRole("button", { name: /^产物/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    // The created file is listed as an output only, not also as a source.
    expect(screen.queryByRole("button", { name: /^参考资料/ })).toBeNull();

    const generatedLabel = "生成产物";
    const generatedList = listAfterSummaryLabel(generatedLabel);
    fireEvent.click(
      within(generatedList).getByRole("button", {
        name: /reports\/nas_market_research_plan\.md/,
      }),
    );
    expect(onOpenArtifact).toHaveBeenCalledWith(
      "reports/nas_market_research_plan.md",
    );
    expect(onSelectTab).not.toHaveBeenCalled();
  });

  test("treats final output writes as generated artifacts without a diff", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        hasAnswer
        runSettled
        events={[
          event({
            id: "final-write-1",
            name: "write_text_file",
            input: {
              path: "data/workspaces/thread-1/output/final/nas_market_research_plan.md",
            },
          }),
        ]}
      />,
    );

    const generatedLabel = "\u751f\u6210\u4ea7\u7269";
    const changedLabel = "\u53d8\u66f4\u6587\u4ef6";
    const generatedList = listAfterSummaryLabel(generatedLabel);

    expect(
      within(generatedList).getByText("nas_market_research_plan.md"),
    ).toBeInTheDocument();
    expect(screen.queryByText(changedLabel)).not.toBeInTheDocument();
  });

  test("prefers file_change create details over the write command summary", () => {
    const fullPath =
      "F:\\新建文件夹\\echo-ai\\data\\workspaces\\thread-1\\output\\final\\nas_market_research_plan.md";
    renderWorkbench(
      <AgentWorkbenchPanel
        hasAnswer
        runSettled
        events={[
          event({
            id: "write-command-1",
            name: "write_text_file",
            input: {
              path: "nas_market_research_plan.md",
            },
            output:
              '(real tool execution succeeded) write_text_file {"path": "' +
              fullPath +
              '"}',
          }),
          event({
            id: "file-change-1",
            name: "file_change",
            input: {
              changes: [
                {
                  path: fullPath,
                  op: "create",
                  diff:
                    "--- /dev/null\n+++ b/" +
                    fullPath +
                    "\n@@ -0,0 +1,1 @@\n+# Plan",
                },
              ],
            },
          }),
        ]}
      />,
    );

    const generatedLabel = "\u751f\u6210\u4ea7\u7269";
    const changedLabel = "\u53d8\u66f4\u6587\u4ef6";
    const generatedList = listAfterSummaryLabel(generatedLabel);

    expect(within(generatedList).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.queryByText(changedLabel)).not.toBeInTheDocument();
  });

  test("renders terminal as an Agent computer inner page", async () => {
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

    expect(screen.getByRole("tab", { name: "终端" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await screen.findByTestId("mock-terminal-panel")).toHaveTextContent(
      "F:\\repo",
    );
    expect(screen.queryByText("Agent 01")).not.toBeInTheDocument();
  });

  test("marks stale approval progress complete after an answer exists", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        hasAnswer
        runSettled
        events={[
          event({
            id: "approval-1",
            name: "write_text_file",
            status: "waiting_approval",
            input: { path: "plan.md" },
          }),
        ]}
      />,
    );

    expandSummarySection(/(?:待办事项|进展)/);

    expect(screen.getAllByText(/收拢答案/).length).toBeGreaterThan(0);
    expect(screen.getByTitle("当前对话 · 已完成")).toBeInTheDocument();
    // Summary page shows phases with StatusGlyph icons instead of text
  });

  test("keeps completed progress and context visible", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        hasAnswer
        runSettled
        events={[
          event({
            id: "research-1",
            name: "web_search",
            status: "done",
            input: { query: "agent ux research" },
            output: {
              results: [
                {
                  title: "Agent UX Research",
                  url: "https://example.com/agent-ux",
                },
              ],
            },
          }),
        ]}
      />,
    );

    const progress = screen.getByRole("button", { name: /进展/ });
    const context = screen.getByRole("button", { name: /参考资料/ });

    expect(progress).toHaveAttribute("aria-expanded", "true");
    expect(progress).not.toHaveTextContent("来源");
    expect(context).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByText(/估算 token/)).not.toBeInTheDocument();
    expect(screen.getByText("Agent UX Research")).toBeInTheDocument();
  });

  test("does not show waiting copy for a completed empty selected phase", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        hasAnswer
        runSettled
        events={[
          event({
            id: "todo-1",
            name: "todo_write",
            input: {
              todos: [
                { content: "draft plan", status: "completed" },
                { content: "write report", status: "completed" },
              ],
            },
          }),
          event({
            id: "write-1",
            name: "write_file",
            status: "done",
            input: { path: "report.md" },
            startedAt: 2000,
          }),
        ]}
      />,
    );

    expandSummarySection(/(?:待办事项|进展)/);

    expect(screen.getAllByText("已完成").length).toBeGreaterThan(0);
    expect(screen.queryByText("待开始")).not.toBeInTheDocument();
  });

  test("follows the running phase as streamed todo progress advances", () => {
    const phaseOne = event({
      id: "todo-1",
      name: "todo_write",
      status: "done",
      input: {
        todos: [
          { content: "write plan.md", status: "in_progress" },
          { content: "run research", status: "pending" },
        ],
      },
    });
    const { rerender } = renderWorkbench(
      <AgentWorkbenchPanel events={[phaseOne]} />,
    );

    expandSummarySection(/(?:待办事项|进展)/);
    // The current phase follows the streamed todo while preserving its title.
    expect(screen.getAllByText(/write plan\.md/).length).toBeGreaterThan(0);
    expect(screen.getAllByTitle(/write plan\.md/).length).toBeGreaterThan(0);

    rerender(
      <AgentWorkbenchPanel
        events={[
          phaseOne,
          event({
            id: "todo-2",
            name: "todo_write",
            status: "done",
            startedAt: 2000,
            input: {
              todos: [
                { content: "write plan.md", status: "completed" },
                { content: "run research", status: "in_progress" },
              ],
            },
          }),
        ]}
      />,
    );

    expect(screen.getAllByText(/run research/).length).toBeGreaterThan(0);
    expect(screen.getAllByTitle(/run research/).length).toBeGreaterThan(0);
  });
});

describe("chat workbench without the duplicate main overview", () => {
  test("keeps research references and progress out of the main surface", () => {
    renderWorkbench(<AgentWorkbenchPanel hideMainOverview activeTab="agent" events={[
      event({name: "web_search", input: {query: "research"}, output: {results: [{title: "Research source", url: "https://example.com/report"}]}}),
    ]} hasAnswer runSettled />);
    expect(screen.queryByTestId("agent-summary-scroll-viewport")).not.toBeInTheDocument();
    expect(screen.queryByText("参考资料")).not.toBeInTheDocument();
    expect(screen.queryByText("任务进展")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("工作台能力")).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "产物" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  test("keeps explicit terminal and subagent views available", async () => {
    const {rerender} = renderWorkbench(<AgentWorkbenchPanel hideMainOverview activeTab="terminal" threadId="thread-tools" events={[]} />);
    expect(await screen.findByTestId("mock-terminal-panel")).toBeInTheDocument();
    rerender(<AgentWorkbenchPanel hideMainOverview activeTab="agent" focusedAgentId="researcher" focusedAgentView="summary" events={[
      event({id: "spawn", name: "subagent_spawned", agentId: "researcher", agentName: "Researcher", subAgentRole: "researcher", status: "running"}),
    ]} />);
    expect(screen.getByTestId("member-process-view")).toBeInTheDocument();
    expect(screen.getByTestId("member-process-view")).toBeInTheDocument();
  });
});


 test("removes the development landing tab and resolves old links to Diff", () => {
   renderWorkbench(<AgentWorkbenchPanel personaId="kane" hideMainOverview activeTab="workspace" events={[
     event({name: "read_file", input: {path: "src/app.ts"}}),
   ]} />);
   expect(screen.queryByLabelText("工作台能力")).not.toBeInTheDocument();
   fireEvent.pointerDown(screen.getByRole("button", {name: "标签页列表"}), {button: 0, ctrlKey: false, pointerType: "mouse"});
   expect(screen.queryByRole("menuitem", {name: "开发"})).not.toBeInTheDocument();
   expect(screen.getByRole("menuitem", {name: /差异/})).toBeInTheDocument();
   expect(screen.getByRole("menuitem", {name: /终端/})).toBeInTheDocument();
 });

 test("removes static workspace home tab for default and eve personas", () => {
   renderWorkbench(<AgentWorkbenchPanel personaId="eve" hideMainOverview activeTab="workspace" events={[]} />);
   expect(screen.queryByRole("tab", {name: /工作台首页|协作工作台/})).not.toBeInTheDocument();
   expect(screen.queryByLabelText("工作台能力")).not.toBeInTheDocument();
   fireEvent.pointerDown(screen.getByRole("button", {name: "标签页列表"}), {button: 0, ctrlKey: false, pointerType: "mouse"});
   expect(screen.queryByRole("menuitem", {name: /工作台首页|协作工作台/})).not.toBeInTheDocument();
   expect(screen.getByRole("menuitem", {name: /产物/})).toBeInTheDocument();
   expect(screen.getByRole("menuitem", {name: /差异/})).toBeInTheDocument();
 });
