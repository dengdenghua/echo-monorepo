import userEvent from "@testing-library/user-event";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";

import { renderWithProviders } from "@/test/harness";
import { eventBus } from "@/core/events/event-bus";
import { subagentViewCopy } from "@/core/i18n/locales/subagent-view";
import { SubagentProcessView } from "./subagent-process-view";
import type { AgentTile } from "../agent-workbench-utils";
import type { WorkBlock } from "../work-blocks";
import type { LiveToolEvent } from "../live-tool-timeline";
import { deriveAgentTilesFromEvents } from "../use-agent-workbench-i18n";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  dispatchSubagent: vi.fn(),
}));

vi.mock("@/core/agents/hooks", () => ({
  useAgents: () => ({ agents: [{ name: "kane" }], isLoading: false }),
}));

vi.mock("@/core/subagents/api", () => ({
  dispatchSubagent: mocks.dispatchSubagent,
}));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<object>();
  return {
    ...actual,
    useNavigate: () => mocks.navigate,
  };
});

const copy = subagentViewCopy("en-US");

describe("<SubagentProcessView /> interaction enhancements", () => {
  beforeEach(() => {
    mocks.navigate.mockClear();
  });

  const mockAgent: AgentTile = {
    id: "agent-sub-1",
    name: "planner-agent",
    profileId: "coder",
    codename: "规划专家",
    label: "01",
    task: "规划整体工程架构方案",
    status: "done",
    resultSummary: "架构规划方案已完成，建议分为三阶段推进。",
    blackboardWrites: [],
    filesTouched: [],
    eventCount: 1,
    startedAt: 1000,
  };

  const mockBlocks: WorkBlock[] = [
    {
      id: "block-1",
      event: {
        id: "event-1",
        name: "plan_architecture",
        status: "done",
        thought: "正在思考技术选型…",
        input: { target: "system" },
        startedAt: 1000,
        iteration: 1,
      },
      title: "规划架构",
      status: "done",
      outputText: "选型结论: React + Tailwind + FastAPI",
      kind: "tool_use",
      actionKey: "plan_architecture",
      target: "system",
      subtitle: "planner-agent",
      startedAt: 1000,
      inputText: '{ target: "system" }',
    },
  ];

  it("shows two plain actions without technical menus", async () => {
    renderWithProviders(
      <SubagentProcessView
        agent={mockAgent}
        blocks={mockBlocks}
        currentBlockId={null}
        onOpenMain={vi.fn()}
        onSelectBlock={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: copy.privateChat, exact: true }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: copy.shareToGroup, exact: true }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: copy.backToOverview }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "更多操作" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/固化|沙盒|独立会话|群聊草稿/),
    ).not.toBeInTheDocument();
  });

  it("does not duplicate tool observations as reasoning", () => {
    renderWithProviders(
      <SubagentProcessView
        agent={{ ...mockAgent, status: "running", resultSummary: undefined }}
        blocks={[
          {
            ...mockBlocks[0]!,
            event: {
              ...mockBlocks[0]!.event,
              thought: undefined,
              observation: "已读取协作配置。",
            },
          },
        ]}
        onOpenMain={vi.fn()}
      />,
    );
    expect(
      screen.queryByTestId("process-timeline-event-thinking"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId("process-timeline-event-execution"),
    ).toBeInTheDocument();
  });

  it("keeps the task collapsed and presents a fixed identity, status and result", async () => {
    renderWithProviders(
      <SubagentProcessView
        agent={{ ...mockAgent, prompt: "完整的任务输入", durationMs: 65000 }}
        blocks={mockBlocks}
        onOpenMain={vi.fn()}
      />,
    );
    const header = screen.getByTestId("member-process-header");
    expect(header).toHaveTextContent("规划专家");
    expect(header).toHaveTextContent("1:05");
    expect(screen.queryByText("完整的任务输入")).not.toBeInTheDocument();
    await userEvent.click(screen.getByText(copy.task));
    expect(await screen.findByText("完整的任务输入")).toBeVisible();
    expect(screen.getByRole("region", { name: copy.result })).toHaveTextContent(
      mockAgent.resultSummary!,
    );
    expect(screen.getByText(copy.privateChatHint)).toBeVisible();
  });

  it("closes completed tools even when they returned no text", () => {
    renderWithProviders(
      <SubagentProcessView
        agent={{ ...mockAgent, status: "running", resultSummary: undefined }}
        blocks={[
          {
            ...mockBlocks[0]!,
            outputText: "",
            event: { ...mockBlocks[0]!.event, thought: undefined },
          },
        ]}
        onOpenMain={vi.fn()}
      />,
    );
    expect(
      screen.getByTestId("process-timeline-event-execution"),
    ).toHaveAttribute("data-process-event-status", "done");
  });

  it("shares only the actual reply as a reviewable group draft", async () => {
    const emitSpy = vi.spyOn(eventBus, "emit");
    renderWithProviders(
      <SubagentProcessView
        agent={mockAgent}
        blocks={mockBlocks}
        onOpenMain={vi.fn()}
      />,
      { locale: "zh-CN" },
    );
    await userEvent.click(screen.getByRole("button", { name: "分享到群聊" }));
    expect(emitSpy).toHaveBeenCalledWith("composer:insert-mention", {
      text: `规划专家 的回复：\n\n${mockAgent.resultSummary}`,
      submit: false,
    });
    emitSpy.mockRestore();
  });

  it("follows the UI language for the share draft and follow-up bar", async () => {
    const emitSpy = vi.spyOn(eventBus, "emit");
    renderWithProviders(
      <SubagentProcessView
        agent={mockAgent}
        blocks={mockBlocks}
        onOpenMain={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("textbox", { name: copy.privateChatLabel("规划专家") }),
    ).toHaveAttribute("placeholder", copy.privateChatPlaceholder("规划专家"));
    await userEvent.click(
      screen.getByRole("button", { name: copy.shareToGroup }),
    );
    expect(emitSpy).toHaveBeenCalledWith("composer:insert-mention", {
      text: copy.sharedReply("规划专家", mockAgent.resultSummary ?? ""),
      submit: false,
    });
    emitSpy.mockRestore();
  });

  it("opens a private draft without publishing anything to the group", () => {
    const emitSpy = vi.spyOn(eventBus, "emit");
    renderWithProviders(
      <SubagentProcessView
        agent={mockAgent}
        blocks={mockBlocks}
        onOpenMain={vi.fn()}
      />,
    );
    fireEvent.change(
      screen.getByRole("textbox", { name: copy.privateChatLabel("规划专家") }),
      { target: { value: "请将方案细化到文件级别" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.privateChat, exact: true }),
    );
    expect(emitSpy).not.toHaveBeenCalled();
    const params = new URL(mocks.navigate.mock.calls[0][0], "http://localhost")
      .searchParams;
    expect(params.get("agent")).toBe("kane");
    expect(params.get("private")).toBe("1");
    expect(params.get("prompt")).toBe("请将方案细化到文件级别");
    emitSpy.mockRestore();
  });

  it("allows starting a private chat before typing", async () => {
    renderWithProviders(
      <SubagentProcessView
        agent={mockAgent}
        blocks={[]}
        onOpenMain={vi.fn()}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: copy.privateChat, exact: true }),
    );
    const params = new URL(mocks.navigate.mock.calls[0][0], "http://localhost")
      .searchParams;
    expect(params.get("private")).toBe("1");
    expect(params.has("prompt")).toBe(false);
  });

  it("opens the registered persona from a dispatch and runtime spawn, not its task id or codename", () => {
    const dispatch: LiveToolEvent = {
      id: "dispatch-1",
      name: "call_agent_parallel",
      status: "running",
      startedAt: 1000,
      iteration: 0,
      input: {
        specs: [
          {
            agent_id: "review-task-42",
            subagent_name: "coder",
            prompt: "Review the code",
          },
        ],
      },
    };
    const [pendingAgent] = deriveAgentTilesFromEvents([dispatch]);
    if (!pendingAgent) throw new Error("Missing pending member");
    const view = renderWithProviders(
      <SubagentProcessView
        agent={pendingAgent}
        blocks={[]}
        onOpenMain={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.privateChat, exact: true }),
    );
    expect(
      new URL(
        mocks.navigate.mock.calls[0][0],
        "http://localhost",
      ).searchParams.get("agent"),
    ).toBe("kane");

    const [agent] = deriveAgentTilesFromEvents([
      dispatch,
      {
        id: "spawn-1",
        name: "subagent",
        lifecycle: "spawned",
        status: "running",
        startedAt: 1100,
        iteration: 0,
        agentId: "review-task-42",
        subAgentRole: "coder",
        subagentCodename: "Spark-abc",
        parentToolUseId: "dispatch-1",
      },
    ]);
    if (!agent) throw new Error("Missing dispatched member");
    expect(agent.id).toBe("review-task-42");
    expect(agent.name).toBe("Spark-abc");
    view.rerender(
      <SubagentProcessView agent={agent} blocks={[]} onOpenMain={vi.fn()} />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.privateChat, exact: true }),
    );
    expect(
      new URL(
        mocks.navigate.mock.calls[1][0],
        "http://localhost",
      ).searchParams.get("agent"),
    ).toBe("kane");
  });

  it("does not route an unregistered temporary role through its display name or execution id", () => {
    renderWithProviders(
      <SubagentProcessView
        agent={{
          ...mockAgent,
          profileId: undefined,
          role: "temporary-reviewer",
          id: "kane",
          name: "kane",
        }}
        blocks={[]}
        onOpenMain={vi.fn()}
      />,
    );
    expect(
      screen.queryByTestId("subagent-followup-bar"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: copy.privateChatLabel("kane") }),
    ).not.toBeInTheDocument();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("keeps the full task in the expandable brief instead of duplicating it in the header", async () => {
    renderWithProviders(
      <SubagentProcessView
        agent={mockAgent}
        blocks={[]}
        onOpenMain={vi.fn()}
      />,
    );
    expect(screen.getByTestId("member-process-header")).not.toHaveTextContent(
      mockAgent.task!,
    );
    await userEvent.click(screen.getByText(copy.task));
    expect(screen.getByTestId("subagent-main-conversation")).toHaveTextContent(
      mockAgent.task!,
    );
  });

  it("does not present a task brief or an error as a shareable reply", () => {
    renderWithProviders(
      <SubagentProcessView
        agent={{
          ...mockAgent,
          resultSummary: undefined,
          status: "error",
          error: "执行失败",
        }}
        blocks={[]}
        onOpenMain={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", { name: copy.shareToGroup }),
    ).toBeDisabled();
  });

  it("steers an active coordination task in-place without navigating away", async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ steered: true })));
    vi.stubGlobal("fetch", fetchSpy);
    try {
      renderWithProviders(
        <SubagentProcessView
          threadId="thread-group-1"
          agent={{
            ...mockAgent,
            coordinationTaskId: "coord-live-1",
            status: "running",
            resultSummary: "正在整理",
          }}
          blocks={[]}
          onOpenMain={vi.fn()}
        />,
      );
      const input = screen.getByLabelText("原地向 规划专家 追加要求");
      await userEvent.type(input, "优先对比亮度");
      await userEvent.click(screen.getByRole("button", { name: "发送纠偏" }));
      expect(mocks.navigate).not.toHaveBeenCalled();
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining("/api/collab/thread-group-1/coordination/receipt"),
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            task_id: "coord-live-1",
            action: "steer",
            message: "优先对比亮度",
          }),
        }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows a stop button only for active processes and sends cancel receipt or cancelTask", async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ cancelled: true })));
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const { rerender } = renderWithProviders(
        <SubagentProcessView
          threadId="thread-group-1"
          agent={{
            ...mockAgent,
            coordinationTaskId: "coord-stop-1",
            status: "running",
          }}
          blocks={[]}
          onOpenMain={vi.fn()}
        />,
      );

      const stopBtn = screen.getByRole("button", { name: "停止 规划专家" });
      expect(stopBtn).toBeEnabled();
      await userEvent.click(stopBtn);
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining("/api/collab/thread-group-1/coordination/receipt"),
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            task_id: "coord-stop-1",
            action: "cancel",
          }),
        }),
      );

      rerender(
        <SubagentProcessView
          threadId="thread-group-1"
          agent={{
            ...mockAgent,
            coordinationTaskId: "coord-stop-1",
            status: "done",
          }}
          blocks={[]}
          onOpenMain={vi.fn()}
        />,
      );
      expect(
        screen.queryByRole("button", { name: "停止 规划专家" }),
      ).not.toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("supports inline follow-up questions in-place without leaving the group chat", async () => {
    mocks.dispatchSubagent.mockResolvedValueOnce({
      ok: true,
      result: {
        agent_id: "kane",
        output: "已补充并发死锁规避细节。",
        success: true,
        session_id: "sub-sess-99",
      },
    });
    renderWithProviders(
      <SubagentProcessView
        threadId="thread-group-1"
        agent={{
          ...mockAgent,
          profileId: "coder",
          status: "done",
          resultSummary: "初版架构建议已完成。",
        }}
        blocks={[]}
        onOpenMain={vi.fn()}
      />,
    );

    const input = screen.getByLabelText(copy.privateChatLabel("规划专家"));
    await userEvent.type(input, "怎么防止并发抢焦点");
    await userEvent.click(screen.getByRole("button", { name: "原地追问" }));

    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.dispatchSubagent).toHaveBeenCalledWith({
      subagent_type: "kane",
      prompt: "怎么防止并发抢焦点",
      thread_id: "thread-group-1",
    });
    expect(
      await screen.findByText("已补充并发死锁规避细节。"),
    ).toBeVisible();
  });

  it("shows quote-to-input instead of share-to-group in 1:1 solo chats", async () => {
    const emitSpy = vi.spyOn(eventBus, "emit");
    renderWithProviders(
      <SubagentProcessView
        agent={mockAgent}
        blocks={mockBlocks}
        isGroupConversation={false}
        onOpenMain={vi.fn()}
      />,
      { locale: "zh-CN" },
    );

    expect(
      screen.queryByRole("button", { name: "分享到群聊" }),
    ).not.toBeInTheDocument();
    const quoteBtn = screen.getByRole("button", { name: "引用到输入框" });
    expect(quoteBtn).toBeEnabled();
    await userEvent.click(quoteBtn);
    expect(emitSpy).toHaveBeenCalledWith("composer:insert-mention", {
      text: `规划专家 的回复：\n\n${mockAgent.resultSummary}`,
      submit: false,
    });
    emitSpy.mockRestore();
  });

  it("enables inline follow-up with continue_session_id for virtual subagents without showing private chat", async () => {
    mocks.dispatchSubagent.mockClear();
    mocks.dispatchSubagent.mockResolvedValueOnce({
      ok: true,
      result: {
        agent_id: "researcher",
        output: "已核对 fastmcp 版本要求。",
        success: true,
        session_id: "sub-virt-2",
      },
    });
    renderWithProviders(
      <SubagentProcessView
        threadId="thread-solo-1"
        isGroupConversation={false}
        agent={{
          ...mockAgent,
          id: "deps-researcher",
          name: "依赖调研",
          codename: "依赖调研",
          profileId: undefined,
          role: "researcher",
          sessionId: "sub-virt-1",
          status: "done",
          resultSummary: "核心依赖总结完成。",
        }}
        blocks={[]}
        onOpenMain={vi.fn()}
      />,
      { locale: "zh-CN" },
    );

    expect(screen.getByTestId("subagent-followup-bar")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /另开私聊/ }),
    ).not.toBeInTheDocument();

    const input = screen.getByLabelText("原地向 依赖调研 追问");
    await userEvent.type(input, "确认 fastmcp 的版本下限");
    await userEvent.click(screen.getByRole("button", { name: "原地追问" }));

    expect(mocks.dispatchSubagent).toHaveBeenCalledWith({
      subagent_type: "researcher",
      prompt: "确认 fastmcp 的版本下限",
      thread_id: "thread-solo-1",
      continue_session_id: "sub-virt-1",
    });
    expect(await screen.findByText("已核对 fastmcp 版本要求。")).toBeVisible();
  });

  it("displays an inline error alert when inline follow-up fails", async () => {
    mocks.dispatchSubagent.mockClear();
    mocks.dispatchSubagent.mockRejectedValueOnce(
      new Error("unknown subagent session 'sub-virt-missing'"),
    );
    renderWithProviders(
      <SubagentProcessView
        threadId="thread-solo-1"
        isGroupConversation={false}
        agent={{
          ...mockAgent,
          id: "deps-researcher",
          name: "依赖调研",
          codename: "依赖调研",
          profileId: undefined,
          role: "researcher",
          sessionId: "sub-virt-missing",
          status: "done",
          resultSummary: "核心依赖总结完成。",
        }}
        blocks={[]}
        onOpenMain={vi.fn()}
      />,
      { locale: "zh-CN" },
    );

    const input = screen.getByLabelText("原地向 依赖调研 追问");
    await userEvent.type(input, "确认失败提示");
    await userEvent.click(screen.getByRole("button", { name: "原地追问" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("unknown subagent session 'sub-virt-missing'");
  });
});
