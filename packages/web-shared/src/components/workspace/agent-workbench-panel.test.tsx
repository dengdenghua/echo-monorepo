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
  test("reports no workbench content for low-level transport events only", () => {
    expect(
      hasAgentWorkbenchContent([
        event({ id: "transport-1", name: "turn_request" }),
        event({ id: "transport-2", name: "response_stream" }),
      ]),
    ).toBe(false);
  });

  test("reports workbench content for visible work events", () => {
    expect(
      hasAgentWorkbenchContent([
        event({
          id: "search-1",
          name: "web_search",
          input: { query: "AI market" },
        }),
      ]),
    ).toBe(true);
  });

  test("renders an empty shell for low-level transport events only", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="subagents"
        events={[
          event({ id: "transport-1", name: "turn_request" }),
          event({ id: "transport-2", name: "response_stream" }),
        ]}
      />,
    );

    expect(
      screen.getByRole("button", { name: "当前对话 · 等待中" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /差异/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /终端/ })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("tab", { name: /浏览器/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("当前还没有活跃的协作过程。")).toBeInTheDocument();
    expect(screen.queryByText("等待开机")).not.toBeInTheDocument();
  });

  test("keeps a visible close control in the workbench header", () => {
    const onClose = vi.fn();
    renderWorkbench(
      <AgentWorkbenchPanel activeTab="agent" events={[]} onClose={onClose} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "关闭工作台" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("lets temporary workbench tabs close themselves", () => {
    const onSelectTab = vi.fn();
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="diff"
        onSelectTab={onSelectTab}
        events={[
          event({
            id: "diff-tab-file",
            name: "write_file",
            input: {
              changes: [{ path: "src/app.tsx", op: "update", diff: "+change" }],
            },
          }),
        ]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "关闭标签页：差异" }));
    expect(onSelectTab).toHaveBeenCalledWith("agent");
    expect(
      screen.queryByRole("button", { name: "关闭标签页：协作工作台" }),
    ).not.toBeInTheDocument();
  });

  test("hides capability decisions when the turn has no decision trace", () => {
    renderWorkbench(<AgentWorkbenchPanel activeTab="agent" events={[]} />);

    expect(screen.queryByText("能力决策")).not.toBeInTheDocument();
    expect(screen.queryByText("本轮暂无能力决策")).not.toBeInTheDocument();
  });

  test("keeps explanatory capability decisions out of the persistent workbench UI", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="agent"
        isLoading
        events={[
          event({
            id: "legacy-noise",
            name: "grep_text",
            output: "oklch(0.55 0.13 215) globals.cs runtime/wrong.py",
          }),
          event({
            id: "visibility-1",
            name: "visibility",
            input: {
              summary: "本轮能力路由 / 委派 / 技能目录决策",
              steps: [
                {
                  decision_point: "context.delegation_cap",
                  conclusion: "委派工具隐藏",
                  basis: "未命中委派条件",
                },
                {
                  decision_point: "context.skill_catalog",
                  conclusion: "技能目录 42 条（未截断）",
                  basis: "总数未超过上限",
                },
              ],
            },
          }),
        ]}
      />,
    );

    expect(
      screen.queryByRole("button", { name: /能力决策/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("委派工具隐藏")).not.toBeInTheDocument();
    expect(
      screen.queryByText("技能目录 42 条（未截断）"),
    ).not.toBeInTheDocument();
  });

  test("surfaces only capability decisions that need user attention", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="agent"
        events={[
          event({
            id: "visibility-action-required",
            name: "visibility",
            input: {
              summary: "本轮能力路由 / 权限决策",
              steps: [
                {
                  decision_point: "context.skill_catalog",
                  conclusion: "技能目录已加载",
                  basis: "能力检查已完成",
                },
                {
                  decision_point: "permission.browser",
                  conclusion: "需要授权浏览器控制",
                  basis: "当前浏览器控制权限未开启",
                  details: {
                    status: "permission_required",
                    requires_user_action: true,
                  },
                },
              ],
            },
          }),
        ]}
      />,
    );

    const trigger = screen.getByRole("button", { name: /能力决策/ });
    expect(trigger).toHaveTextContent("需要处理");
    expect(trigger).toHaveTextContent("1");
    fireEvent.click(trigger);

    expect(screen.getByText("决策 1")).toBeInTheDocument();
    expect(screen.getByText("需要授权浏览器控制")).toBeInTheDocument();
    expect(screen.getByText("当前浏览器控制权限未开启")).toBeInTheDocument();
    expect(screen.queryByText("技能目录已加载")).not.toBeInTheDocument();
    expect(screen.queryByText("permission.browser")).not.toBeInTheDocument();
    expect(
      screen.queryByText("本轮能力路由 / 权限决策"),
    ).not.toBeInTheDocument();
  });

  test("keeps free-form todo phase titles visible", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="agent"
        events={[
          event({
            id: "todo-1",
            name: "todo_write",
            input: {
              items: [
                { content: "阅读鉴权模块源码", status: "completed" },
                { content: "修改登录页实现", status: "in_progress" },
              ],
            },
          }),
        ]}
      />,
    );

    // The visible plan remains specific to this task rather than replacing
    // every row with a generic business bucket label.
    const taskPlan = screen.getByTestId("workbench-task-plan");
    expect(taskPlan).toHaveTextContent("阅读鉴权模块源码");
    expect(taskPlan).toHaveTextContent("修改登录页实现");
    expect(screen.getByTitle("阅读鉴权模块源码")).toBeInTheDocument();
    expect(screen.getByTitle("修改登录页实现")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /待办事项.*1\/2.*进行中/ }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("workbench-todo-list")).toHaveClass(
      "max-h-72",
      "overflow-y-auto",
    );
    expect(taskPlan).toHaveClass("border-b");
    expect(taskPlan.querySelector(".h-1")).toBeNull();
    expect(screen.queryByText("P1")).not.toBeInTheDocument();
    const todoRows = within(
      screen.getByTestId("workbench-todo-list"),
    ).getAllByRole("listitem");
    expect(todoRows[0]).toHaveAttribute("data-task-status", "done");
    expect(todoRows[1]).toHaveAttribute("data-task-status", "running");
  });

  test("keeps a planned active run focused on the task list", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="agent"
        events={[
          event({
            id: "todo-focused-active",
            name: "todo_write",
            input: {
              items: [
                { content: "整理创作需求", status: "completed" },
                { content: "生成主视觉", status: "in_progress" },
                { content: "整理交付物", status: "pending" },
              ],
            },
          }),
          event({
            id: "active-output",
            name: "write_file",
            input: {
              changes: [
                {
                  path: "output/brief.md",
                  op: "create",
                  diff: "+# Brief",
                },
              ],
            },
          }),
        ]}
      />,
    );

    const progress = screen.getByRole("button", { name: /待办事项.*1\/3/ });
    expect(progress).not.toHaveTextContent("产物");
    expect(screen.queryByTestId("workbench-current-objective")).toBeNull();
    expect(screen.queryByTestId("workbench-result-receipt")).toBeNull();
    expect(screen.queryByRole("heading", { name: "产物" })).toBeNull();
    // A written file is an output, so it does not open a references section.
    expect(screen.queryByRole("button", { name: /^参考资料/ })).toBeNull();
  });

  test("keeps the todo list visible after a transcript process event is focused", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="agent"
        focusedEventId="search-2"
        focusedEventKind="execution"
        focusedEventView="summary"
        focusedEventNonce={1}
        focusedProcessEvent={{
          kind: "execution",
          summary: "已完成市场搜索",
          detail: "搜索结果已返回，继续整理厂商清单。",
          status: "done",
          count: 1,
        }}
        events={[
          event({
            id: "todo-focused",
            name: "todo_write",
            input: {
              items: [
                { content: "规划调研框架", status: "completed" },
                { content: "收集市场数据", status: "in_progress" },
                { content: "整理完整报告", status: "pending" },
              ],
            },
          }),
        ]}
      />,
    );

    expect(screen.getByTestId("workbench-todo-list")).toBeInTheDocument();
    const taskPlan = screen.getByTestId("workbench-task-plan");
    expect(taskPlan).toHaveTextContent("规划调研框架");
    expect(taskPlan).toHaveTextContent("收集市场数据");
    expect(taskPlan).toHaveTextContent("整理完整报告");
  });

  test("renders the main agent workstation dock placeholder", () => {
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
      />,
    );

    expect(
      screen.getByRole("button", { name: "当前对话 · 已完成" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("工位")).not.toBeInTheDocument();
  });

  test("does not expose an internal thread id as the workspace label", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        events={[
          event({
            id: "report-1",
            name: "read_file",
            input: {
              path: "/tmp/data/workspaces/thread-internal-1/output/final/report.md",
            },
          }),
        ]}
        threadId="thread-internal-1"
        workDir="/tmp/data/workspaces/thread-internal-1"
        runSettled
      />,
    );

    expect(screen.queryByText("thread-internal-1")).not.toBeInTheDocument();
    const workbenchHeader = screen.getByRole("banner");
    expect(
      within(workbenchHeader).getByTitle("当前对话 · 已完成"),
    ).toBeInTheDocument();
  });

  test("empty shell says the controller is idle when no turn is running", () => {
    renderWorkbench(<AgentWorkbenchPanel activeTab="agent" events={[]} />);
    expect(screen.getByText("当前还没有活跃的协作过程。")).toBeInTheDocument();
  });

  test("empty shell marks a settled answer as completed", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="agent"
        events={[]}
        hasAnswer
        runSettled
      />,
    );
    expect(
      screen.getByRole("button", { name: "当前对话 · 已完成" }),
    ).toBeInTheDocument();
  });

  test.each(["new", "allocated-thread-before-first-send"])(
    "an empty task %s does not inherit a completed badge",
    (threadId) => {
      renderWorkbench(
        <AgentWorkbenchPanel
          activeTab="agent"
          events={[]}
          threadId={threadId}
          runSettled
          hasAnswer={false}
        />,
      );
      expect(
        screen.getByRole("button", { name: "当前对话 · 等待中" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "当前对话 · 已完成" }),
      ).not.toBeInTheDocument();
    },
  );

  test("shows an interrupted turn honestly instead of claiming completion", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="agent"
        events={[
          event({
            id: "todo-interrupted",
            name: "todo_write",
            input: {
              items: [
                { content: "读取相关文件", status: "completed" },
                { content: "核对中断状态", status: "completed" },
              ],
            },
          }),
        ]}
        runSettled
        runInterrupted
      />,
    );

    expect(
      screen.getByRole("button", { name: "当前对话 · 已中断" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /(?:待办事项|进展).*1\/2.*已完成.*已中断/,
      }),
    ).toBeInTheDocument();
    const interruptedTodos = within(
      screen.getByTestId("workbench-todo-list"),
    ).getAllByRole("listitem");
    expect(interruptedTodos[0]).toHaveAttribute("data-task-status", "done");
    expect(interruptedTodos[1]).toHaveAttribute("data-task-status", "warning");
    expect(interruptedTodos[1]).toHaveTextContent("已中断");
    expect(
      screen.queryByRole("button", { name: "当前对话 · 已完成" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("最新一轮")).not.toBeInTheDocument();
  });

  test("empty shell admits the turn is live before the first tool event", () => {
    // The panel is event-driven, so a turn that has started but not yet run
    // a tool leaves it with zero blocks. It must not claim nothing is
    // running — that window is exactly when the user is watching for signs
    // of life.
    renderWorkbench(
      <AgentWorkbenchPanel activeTab="agent" events={[]} isLoading />,
    );
    expect(
      screen.getByText("已进入协作现场，正在等待第一个可见动作…"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("当前还没有活跃的协作过程。"),
    ).not.toBeInTheDocument();
  });

  test("keeps a compact task marker when a turn has no tool events", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="agent"
        events={[]}
        hasAnswer
        progressOutline={[
          {
            iteration: 1,
            intentText: "核对本轮上下文",
            executionCount: 0,
            facts: ["本轮已返回一条具体结论"],
          },
        ]}
        runSettled
      />,
    );

    expect(
      screen.getByRole("button", { name: "当前对话 · 已完成" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /进展/ })).toBeInTheDocument();
    expect(screen.getByText("T1")).toBeInTheDocument();
    expect(screen.queryByText("核对本轮上下文")).not.toBeInTheDocument();
    expect(
      screen.queryByText("本轮已返回一条具体结论"),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText("1 条确认")).toHaveLength(2);
    expect(
      screen.queryByText("当前还没有活跃的协作过程。"),
    ).not.toBeInTheDocument();
  });

  test("renders invited collaborators as workstation seats before they run", () => {
    const { container } = renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="agent"
        events={[]}
        rosterSeats={[
          {
            id: "general",
            name: "Eve",
            role: "tl",
            avatarUrl: "/api/agents/general/avatar",
          },
          { id: "codex-cli", name: "Codex CLI", role: "member" },
          { id: "claude-code", name: "Claude Code", role: "member" },
        ]}
      />,
    );

    expect(screen.getByRole("button", { name: "Eve · 群主" })).toHaveAttribute(
      "title",
      "Eve · 群主",
    );
    expect(
      container.querySelector('button[aria-label="Eve · 群主"] img'),
    ).toHaveAttribute("src", "/api/agents/general/avatar");
    expect(screen.getByText("群主")).toBeInTheDocument();
    expect(screen.queryByText("工位")).not.toBeInTheDocument();
    const workbenchHeader = screen.getByRole("banner");
    expect(
      within(workbenchHeader).queryByRole("button", {
        name: "Codex CLI · 协作 · 在场",
      }),
    ).not.toBeInTheDocument();
    const bottomRail = screen.getByTestId("workstation-bottom-rail");
    const codexSeat = within(bottomRail).getByRole("button", {
      name: "Codex CLI · 协作 · 在场",
    });
    expect(codexSeat).toHaveAttribute("title", "Codex CLI · 协作 · 在场");
    expect(
      screen.getByRole("button", { name: "Claude Code · 协作 · 在场" }),
    ).toHaveAttribute("title", "Claude Code · 协作 · 在场");
    expect(screen.queryByText("Codex CLI")).not.toBeInTheDocument();
    expect(screen.queryByText("Claude Code")).not.toBeInTheDocument();
    expect(screen.queryByText("协作")).not.toBeInTheDocument();

    fireEvent.click(codexSeat);
    expect(screen.getByTestId("member-process-view")).toBeInTheDocument();
    expect(screen.queryByText("暂无独立进程活动")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "执行画面" }),
    ).not.toBeInTheDocument();

    const mainComputerButton = screen.getByRole("button", {
      name: "当前对话 · 等待中",
    });
    expect(mainComputerButton).toHaveClass("text-muted-foreground");
    expect(mainComputerButton.querySelector(".bg-warning")).toBeInTheDocument();

    fireEvent.click(mainComputerButton);

    expect(screen.queryByText("暂无独立进程活动")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Eve · 群主" }),
    ).toBeInTheDocument();
  });

  test("keeps human room participants out of the Agent machine rail", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="agent"
        events={[]}
        rosterSeats={[
          { id: "general", name: "Eve", role: "tl", kind: "agent" },
          { id: "coder", name: "Coder", role: "member", kind: "agent" },
          { id: "local", name: "Local user", role: "群主", kind: "human" },
        ]}
      />,
    );

    const bottomRail = screen.getByTestId("workstation-bottom-rail");
    expect(
      within(bottomRail).getByRole("button", {
        name: "Coder · 协作 · 在场",
      }),
    ).toBeInTheDocument();
    expect(within(bottomRail).queryByText("Local user")).toBeNull();
  });

  test("can move team roster avatars out while retaining runtime machine seats", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="agent"
        events={[]}
        showMachineRosterRail={false}
        rosterSeats={[
          { id: "general", name: "Eve", role: "tl", kind: "agent" },
          { id: "coder", name: "Coder", role: "member", kind: "agent" },
        ]}
      />,
    );

    expect(screen.queryByTestId("workstation-bottom-rail")).toBeNull();
    expect(screen.queryByRole("button", { name: /Eve · 群主/ })).toBeNull();
  });

  test("keeps the legacy machine rail hidden when runtime subagents appear", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        events={[
          event({
            id: "parent-call-hidden-rail",
            name: "call_agent_parallel",
            status: "running",
            input: {
              specs: [
                { agent_id: "researcher", prompt: "pricing lane" },
                { agent_id: "reviewer", prompt: "risk lane" },
              ],
            },
          }),
        ]}
        showMachineScopeRail={false}
      />,
    );

    expect(screen.queryByTestId("workstation-bottom-rail")).toBeNull();
    expect(screen.queryByTitle("researcher: pricing lane")).toBeNull();
    expect(screen.queryByTitle("reviewer: risk lane")).toBeNull();
  });

  test("uses the leader avatar for the main workstation in solo mode", () => {
    const { container } = renderWorkbench(
      <AgentWorkbenchPanel
        activeTab="agent"
        events={[]}
        rosterSeats={[
          {
            id: "general",
            name: "Eve",
            role: "tl",
            avatarUrl: "/api/agents/general/avatar",
          },
        ]}
      />,
    );

    expect(screen.getByRole("button", { name: "Eve" })).toHaveAttribute(
      "title",
      "Eve",
    );
    expect(
      container.querySelector('button[aria-label="Eve"] img'),
    ).toHaveAttribute("src", "/api/agents/general/avatar");
    expect(screen.queryByText("群主")).not.toBeInTheDocument();
    expect(screen.queryByText("工位")).not.toBeInTheDocument();
  });

  test("renders dispatched subagent seats before lifecycle events arrive", () => {
    renderWorkbench(
      <AgentWorkbenchPanel
        events={[
          event({
            id: "parent-call-1",
            name: "call_agent_parallel",
            status: "running",
            input: {
              specs: [
                { agent_id: "researcher", prompt: "pricing lane" },
                { agent_id: "reviewer", prompt: "risk lane" },
                { agent_id: "writer", prompt: "summary lane" },
              ],
            },
          }),
        ]}
      />,
    );

    expect(screen.getByTitle("researcher: pricing lane")).toBeInTheDocument();
    expect(screen.getByTitle("reviewer: risk lane")).toBeInTheDocument();
    const writerSeat = screen.getByTitle("writer: summary lane");
    expect(writerSeat).toBeInTheDocument();

    fireEvent.click(writerSeat);

    // Clicking a sub-role opens its execution process; identity details live
    // on the avatar profile card, not in this sidebar.
    expect(screen.getByTestId("member-process-header")).toHaveTextContent("writer");

    expect(
      screen.getByTestId("member-process-view"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("member-process-header")).toHaveTextContent("writer");
  });

});
