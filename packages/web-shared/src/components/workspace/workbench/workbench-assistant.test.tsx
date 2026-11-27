import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  installPageAgentBridge,
  registerPageAgentCapability,
} from "@/core/page-agent-bridge";
import { renderWithProviders } from "@/test/harness";

import { WorkbenchApplicationLayout } from "./workbench-application-layout";

const threadMocks = vi.hoisted(() => ({
  messages: [] as Array<{
    id: string;
    type: "human" | "ai";
    content: string;
  }>,
  isLoading: false,
  sendMessage: vi.fn(),
  stop: vi.fn(),
}));

vi.mock("@/core/threads/hooks", () => ({
  useThreadStream: () => [
    {
      messages: threadMocks.messages,
      isLoading: threadMocks.isLoading,
      error: null,
      stop: threadMocks.stop,
    },
    threadMocks.sendMessage,
  ],
}));

vi.mock("@/core/agents/hooks", () => ({
  useAgents: () => ({
    agents: [
      {
        name: "general",
        display_name: "白幽灵",
        description: "通用协调助手",
      },
    ],
  }),
}));

vi.mock("@/core/workbench/use-workbench-packages", () => ({
  useWorkbenchPackages: () => ({
    installedSet: new Set(["projects"]),
    packageStatuses: new Map(),
    runtimeStatuses: new Map(),
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
    invalidate: vi.fn(),
  }),
}));

vi.mock("@/components/store/use-personal-apps", () => ({
  usePersonalApps: () => ({
    data: { apps: [] },
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

const folderSwitchSpy = vi.fn();
const sendDraftSpy = vi.fn();

function MockMailStage() {
  useEffect(() => {
    const cleanups = [
      registerPageAgentCapability({
        id: "mail.switchFolder",
        label: "切换邮箱文件夹",
        description: "Mock folder switch",
        risk: "low",
        riskReasons: [],
        requiresConfirmation: false,
        run: (input) => {
          folderSwitchSpy(input);
          return { folder: input?.folder ?? "inbox" };
        },
      }),
      registerPageAgentCapability({
        id: "mail.sendDraft",
        label: "发送当前邮件",
        description: "High-risk mail send",
        risk: "high",
        riskReasons: ["send"],
        requiresConfirmation: true,
        run: () => {
          sendDraftSpy();
          return { sent: true };
        },
      }),
    ];
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, []);

  return <div data-testid="mock-mail-stage">收件箱内容区</div>;
}

describe("Workbench AI Copilot", () => {
  beforeEach(() => {
    localStorage.clear();
    installPageAgentBridge();
    threadMocks.messages = [];
    threadMocks.isLoading = false;
    threadMocks.sendMessage.mockReset();
    threadMocks.stop.mockReset();
    folderSwitchSpy.mockReset();
    sendDraftSpy.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function renderMailWorkbench() {
    return renderWithProviders(
      <WorkbenchApplicationLayout returnTo="/workspace/realtime/new">
        <Routes>
          <Route path="/workspace/mail" element={<MockMailStage />} />
        </Routes>
      </WorkbenchApplicationLayout>,
      { initialRoute: "/workspace/mail", locale: "zh-CN" },
    );
  }

  it("toggles via header button & Ctrl+J, shows Mail quick actions, and leaves an active dot on minimize", async () => {
    const user = userEvent.setup();
    renderMailWorkbench();

    const toggle = screen.getByTestId("workbench-ai-toggle");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("workbench-ai-active-dot")).toBeNull();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");

    const surface = screen.getByTestId("workbench-assistant-surface");
    expect(surface).toBeVisible();
    await user.click(screen.getByRole("button", { name: "展开对话记录" }));
    expect(screen.getByTestId("workbench-ai-app-badge")).toHaveTextContent(
      "邮箱",
    );

    const quick = screen.getByTestId("workbench-ai-quick-actions");
    expect(within(quick).getByRole("button", { name: "总结当前邮件" })).toBeTruthy();
    expect(within(quick).getByRole("button", { name: "筛选未读邮件" })).toBeTruthy();
    expect(within(quick).getByRole("button", { name: "起草回复" })).toBeTruthy();
    expect(within(quick).getByRole("button", { name: "整理待办" })).toBeTruthy();

    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    await waitFor(() => {
      expect(screen.getByTestId("workbench-assistant-surface")).toHaveStyle({
        display: "none",
      });
    });
    expect(screen.getByTestId("workbench-ai-active-dot")).toBeVisible();
    expect(screen.queryByRole("button", { name: /继续对话/ })).toBeNull();
  });

  it("drives safe Workbench capabilities automatically in AUTO mode and pauses high-risk actions for confirmation", async () => {
    const user = userEvent.setup();
    const view = renderMailWorkbench();

    await user.click(screen.getByTestId("workbench-ai-toggle"));
    await user.click(screen.getByRole("button", { name: "展开对话记录" }));

    const input = screen.getByTestId("workbench-ai-input");
    await user.type(input, "切到已发送{Enter}");
    expect(threadMocks.sendMessage).toHaveBeenCalledTimes(1);

    threadMocks.messages = [
      { id: "u-1", type: "human", content: "切到已发送" },
      {
        id: "ai-1",
        type: "ai",
        content: [
          "我先切换到已发送文件夹。",
          "```action",
          '{"type":"pageCapability","id":"mail.switchFolder","input":{"folder":"sent"}}',
          "```",
        ].join("\n"),
      },
    ];
    view.rerender(
      <WorkbenchApplicationLayout returnTo="/workspace/realtime/new">
        <Routes>
          <Route path="/workspace/mail" element={<MockMailStage />} />
        </Routes>
      </WorkbenchApplicationLayout>,
    );

    await waitFor(() => {
      expect(folderSwitchSpy).toHaveBeenCalledWith({ folder: "sent" });
    });
    await waitFor(() => {
      expect(threadMocks.sendMessage).toHaveBeenCalledTimes(2);
    });

    threadMocks.messages = [
      ...threadMocks.messages,
      {
        id: "ai-2",
        type: "ai",
        content: [
          "准备发送邮件。",
          "```action",
          '{"type":"pageCapability","id":"mail.sendDraft"}',
          "```",
        ].join("\n"),
      },
    ];
    view.rerender(
      <WorkbenchApplicationLayout returnTo="/workspace/realtime/new">
        <Routes>
          <Route path="/workspace/mail" element={<MockMailStage />} />
        </Routes>
      </WorkbenchApplicationLayout>,
    );

    const confirmBanner = await screen.findByTestId(
      "workbench-ai-confirmations",
    );
    expect(confirmBanner).toBeVisible();
    expect(sendDraftSpy).not.toHaveBeenCalled();

    await user.click(within(confirmBanner).getByRole("button", { name: "确认执行" }));
    await waitFor(() => {
      expect(sendDraftSpy).toHaveBeenCalledTimes(1);
    });
  });
});
