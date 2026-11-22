import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  FAMILY_SHARED_CATEGORY,
  isThreadVisibleOnTV,
  pushCrossScreenHandoff,
} from "@/core/ambient";
import { actorScopedStorageKey } from "@/core/auth/scoped-storage";
import type { MemoryData } from "@/core/memory/types";
import { renderWithProviders } from "@/test/harness";
import TVPage from "./page";

const mocks = vi.hoisted(() => ({
  listNASFiles: vi.fn(),
  taskProjection: vi.fn(),
  startEchoTask: vi.fn(),
  loadMemory: vi.fn(),
  liveThread: vi.fn(),
}));

vi.mock(import("@/core/storage/api"), async (importOriginal) => ({
  ...(await importOriginal()),
  listNASFiles: mocks.listNASFiles,
  listNASSources: async () => [],
  listNASDirectory: async () => [],
  nasResourceId: () => undefined,
  getNASFileContentURL: (id: string) => `/api/storage/v1/files/${id}/content`,
}));

vi.mock("@/appliance/agent-health", () => ({
  useAgentDesktopHealth: () => ({ state: "ready" }),
}));

vi.mock("@/appliance/task-space", () => ({
  useEchoTaskProjection: mocks.taskProjection,
  startEchoTask: mocks.startEchoTask,
}));

vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({ user: { actor_id: "tv-test" } }),
  useOptionalAuth: () => ({ user: { actor_id: "tv-test" } }),
}));

vi.mock("@/core/coder/api", () => ({
  getCoderModelProfile: async () => ({ execution_available: true }),
}));

vi.mock(import("@/core/memory/api"), async (importOriginal) => ({
  ...(await importOriginal()),
  loadMemory: mocks.loadMemory,
}));

vi.mock("@/core/realtime/use-realtime-thread", () => ({
  useRealtimeThread: mocks.liveThread,
}));

function emptyMemory(facts: MemoryData["facts"] = []): MemoryData {
  return {
    version: "1",
    lastUpdated: "2026-11-22T00:00:00Z",
    user: {
      workContext: { summary: "私密办公项目 Alpha", updatedAt: "" },
      personalContext: { summary: "个人财务笔记", updatedAt: "" },
      topOfMind: { summary: "", updatedAt: "" },
    },
    history: {
      recentMonths: { summary: "", updatedAt: "" },
      earlierContext: { summary: "", updatedAt: "" },
      longTermBackground: { summary: "", updatedAt: "" },
    },
    facts,
  };
}

describe("OSTA × Muse Living-Room TV privacy shield, dual-tier memory, voice & handoff", () => {
  beforeEach(() => {
    localStorage.clear();
    HTMLElement.prototype.scrollTo = vi.fn();
    mocks.listNASFiles.mockReset().mockResolvedValue([]);
    mocks.startEchoTask.mockReset();
    mocks.loadMemory.mockReset().mockResolvedValue(emptyMemory([]));
    mocks.taskProjection.mockReset().mockReturnValue({
      projection: { tasks: [] },
      refresh: vi.fn(),
      decideApproval: vi.fn(),
    });
    mocks.liveThread.mockReset().mockReturnValue({
      connected: true,
      state: {
        resumeState: "resumed",
        hasMoreTurns: false,
        pendingApprovals: [],
        turns: [
          {
            id: "turn-1",
            status: "completed",
            items: [
              {
                id: "msg-1",
                type: "agentMessage",
                text: "已整理好客厅影音清单",
                status: "completed",
              },
            ],
          },
        ],
      },
      startTurn: vi.fn(),
      resolveApproval: vi.fn(),
      interrupt: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shields personal desktop tasks by default on #/tv while showing TV-started and handed-off threads", async () => {
    mocks.taskProjection.mockReturnValue({
      projection: {
        tasks: [
          {
            id: "desk-secret-1",
            threadId: "thread-desk-secret",
            title: "核对个人薪资报税表与期权协议",
            status: "running",
            displayStatus: "running",
          },
          {
            id: "desk-secret-2",
            threadId: "thread-desk-medical",
            title: "整理年度体检私人报告",
            status: "completed",
            displayStatus: "completed",
          },
        ],
      },
      refresh: vi.fn(),
      decideApproval: vi.fn(),
    });

    renderWithProviders(<TVPage />, { initialRoute: "/tv" });
    fireEvent.click(screen.getByRole("button", { name: "呼出 Echo" }));
    const dialog = screen.getByRole("dialog", { name: "Echo 对话" });

    // Private desktop tasks must NEVER leak into the live banner on the shared living-room TV.
    expect(
      within(dialog).queryByText("核对个人薪资报税表与期权协议"),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).queryByText(/后台任务正在运行/),
    ).not.toBeInTheDocument();

    const shield = within(dialog).getByTestId("tv-privacy-shield");
    expect(shield).toHaveTextContent(
      "隐私护盾 · 已保护（已隐藏 2 条桌面私密记录）",
    );

    // Open history list: private records remain hidden behind an explicit notice.
    fireEvent.click(within(dialog).getByRole("button", { name: "对话记录" }));
    expect(
      within(dialog).queryByText("核对个人薪资报税表与期权协议"),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "已为你隐藏 2 条个人桌面记录，避免在客厅大屏泄露隐私",
      ),
    ).toBeInTheDocument();

    // User can explicitly expand all records temporarily, then re-lock the shield.
    fireEvent.click(
      within(dialog).getByRole("button", { name: "临时查看全部记录" }),
    );
    expect(within(dialog).getByTestId("tv-privacy-shield")).toHaveTextContent(
      "隐私护盾 · 已临时展开全部记录",
    );
    expect(
      within(dialog.querySelector(".tv-history-list") as HTMLElement).getByText(
        "核对个人薪资报税表与期权协议",
      ),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByTestId("tv-privacy-shield"));
    expect(
      within(dialog).queryByText("核对个人薪资报税表与期权协议"),
    ).not.toBeInTheDocument();

    // Return to welcome view and start a new task from TV: it registers as TV-visible!
    fireEvent.click(within(dialog).getByRole("button", { name: "返回对话" }));
    mocks.startEchoTask.mockResolvedValue({ thread_id: "thread-tv-family" });

    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "给 Agent 的任务" }),
      { target: { value: "挑选今晚全家一起看的自然纪录片" } },
    );
    const sendButton = await within(dialog).findByRole("button", {
      name: "发送任务",
    });
    await waitFor(() => expect(sendButton).toBeEnabled());
    fireEvent.click(sendButton);

    await waitFor(() =>
      expect(isThreadVisibleOnTV("thread-tv-family", "tv-test")).toBe(true),
    );
  });

  it("never renders personal private memory facts on TV while exposing clickable family_shared memory pills", async () => {
    mocks.loadMemory.mockResolvedValue(
      emptyMemory([
        {
          id: "private-1",
          content: "个人网银登录提示与税务申报密码提示",
          category: "personal",
          confidence: 0.99,
          createdAt: "2026-11-22T00:00:00Z",
          source: "user",
          scope: "global",
        },
        {
          id: "private-2",
          content: "下周与猎头进行私密面试沟通",
          category: "preference",
          confidence: 0.95,
          createdAt: "2026-11-22T00:00:00Z",
          source: "user",
          scope: "global",
        },
        {
          id: "family-1",
          content: "周末全家喜欢看 4K 海洋纪录片",
          category: FAMILY_SHARED_CATEGORY,
          confidence: 1,
          createdAt: "2026-11-22T00:00:00Z",
          source: "user",
          scope: "global",
        },
        {
          id: "family-2",
          content: "[家庭共享] 孩子晚上九点后音量不超过 30%",
          category: "preference",
          confidence: 1,
          createdAt: "2026-11-22T00:00:00Z",
          source: "user",
          scope: "global",
        },
      ]),
    );

    renderWithProviders(<TVPage />, { initialRoute: "/tv" });
    fireEvent.click(screen.getByRole("button", { name: "呼出 Echo" }));
    const dialog = screen.getByRole("dialog", { name: "Echo 对话" });

    const familyStrip = await within(dialog).findByTestId("tv-family-memories");
    expect(
      within(familyStrip).getByRole("button", {
        name: "家庭偏好：周末全家喜欢看 4K 海洋纪录片",
      }),
    ).toBeInTheDocument();
    expect(
      within(familyStrip).getByRole("button", {
        name: "家庭偏好：孩子晚上九点后音量不超过 30%",
      }),
    ).toBeInTheDocument();

    // Fail-closed: zero personal facts or personal context summaries appear anywhere in the TV DOM!
    expect(document.body.textContent).not.toContain(
      "个人网银登录提示与税务申报密码提示",
    );
    expect(document.body.textContent).not.toContain(
      "下周与猎头进行私密面试沟通",
    );
    expect(document.body.textContent).not.toContain("私密办公项目 Alpha");

    // Clicking a family memory pill incorporates it into prompt and focuses submit.
    const sendButton = await within(dialog).findByRole("button", {
      name: "发送任务",
    });
    await waitFor(() => expect(sendButton).toBeDisabled());
    fireEvent.click(
      within(familyStrip).getByRole("button", {
        name: "家庭偏好：周末全家喜欢看 4K 海洋纪录片",
      }),
    );
    expect(
      within(dialog).getByRole("textbox", { name: "给 Agent 的任务" }),
    ).toHaveValue("参考家庭偏好「周末全家喜欢看 4K 海洋纪录片」：");
    await waitFor(() => expect(sendButton).toBeEnabled());
    expect(sendButton).toHaveFocus();
  });

  it("supports 10-foot remote voice dictation into prompt and focuses submit", async () => {
    const speechControl: {
      emitResult: ((event: unknown) => void) | null;
      emitEnd: (() => void) | null;
    } = {
      emitResult: null,
      emitEnd: null,
    };

    class MockSpeechRecognition {
      lang = "zh-CN";
      continuous = false;
      interimResults = true;
      onstart: (() => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((event: { error?: string }) => void) | null = null;
      onresult: ((event: unknown) => void) | null = null;
      start() {
        speechControl.emitResult = (event) => this.onresult?.(event);
        speechControl.emitEnd = () => this.onend?.();
        this.onstart?.();
      }
      stop() {
        this.onend?.();
      }
      abort() {}
    }

    vi.stubGlobal("webkitSpeechRecognition", MockSpeechRecognition);

    renderWithProviders(<TVPage />, { initialRoute: "/tv" });
    fireEvent.click(screen.getByRole("button", { name: "呼出 Echo" }));
    const dialog = screen.getByRole("dialog", { name: "Echo 对话" });
    await waitFor(() =>
      expect(
        within(dialog).queryByText("正在检查助手…"),
      ).not.toBeInTheDocument(),
    );

    const voiceButton = within(dialog).getByTestId("tv-voice-button");
    expect(voiceButton).toHaveTextContent("语音输入");

    fireEvent.click(voiceButton);
    expect(voiceButton).toHaveTextContent("停止聆听");

    act(() => {
      speechControl.emitResult?.({
        resultIndex: 0,
        results: {
          length: 1,
          0: {
            isFinal: false,
            length: 1,
            0: { transcript: "播放宫崎骏" },
          },
        },
      });
    });
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "正在聆听：播放宫崎骏",
    );

    const sendButton = await within(dialog).findByRole("button", {
      name: "发送任务",
    });
    act(() => {
      speechControl.emitResult?.({
        resultIndex: 0,
        results: {
          length: 1,
          0: {
            isFinal: true,
            length: 1,
            0: { transcript: "播放宫崎骏动画电影" },
          },
        },
      });
      speechControl.emitEnd?.();
    });

    expect(voiceButton).toHaveTextContent("语音输入");
    expect(
      within(dialog).getByRole("textbox", { name: "给 Agent 的任务" }),
    ).toHaveValue("播放宫崎骏动画电影");
    await waitFor(() => expect(sendButton).toBeEnabled());
    expect(sendButton).toHaveFocus();
  });

  it("bridges desktop-to-tv handoff on TVHome + TVAgentPanel and pushes tv-to-desktop handoff from TVThread", async () => {
    mocks.taskProjection.mockReturnValue({
      projection: {
        tasks: [
          {
            id: "task-handoff-1",
            threadId: "thread-shared-trip",
            title: "国庆家庭云南旅行幻灯片",
            summary: "已筛选 24 张 4K 合影",
            status: "completed",
            displayStatus: "completed",
          },
        ],
      },
      refresh: vi.fn(),
      decideApproval: vi.fn(),
    });

    pushCrossScreenHandoff(
      {
        direction: "desktop-to-tv",
        threadId: "thread-shared-trip",
        title: "国庆家庭云南旅行幻灯片",
        summary: "已筛选 24 张 4K 合影",
      },
      "tv-test",
    );

    renderWithProviders(<TVPage />, { initialRoute: "/tv" });

    // 1. TVHome ambient whisper highlights the incoming desktop handoff,
    //    and the non-overlapping interactive strip lets the user open or dismiss it.
    expect(
      screen.getByText(
        "桌面投送了「国庆家庭云南旅行幻灯片」· 按确认键呼出 Echo 接力",
      ),
    ).toBeInTheDocument();
    const handoffStrip = screen.getByTestId("tv-home-handoff-strip");
    expect(handoffStrip).toHaveTextContent("来自桌面接力：国庆家庭云南旅行幻灯片");
    expect(
      within(handoffStrip).getByRole("button", { name: "打开 Echo 接力" }),
    ).toBeInTheDocument();
    expect(
      within(handoffStrip).getByRole("button", { name: "忽略桌面接力" }),
    ).toBeInTheDocument();

    // 2. Open Echo overlay -> prominent desktop handoff banner appears!
    fireEvent.click(screen.getByRole("button", { name: "呼出 Echo" }));
    const dialog = screen.getByRole("dialog", { name: "Echo 对话" });
    const banner = within(dialog).getByTestId("tv-desktop-handoff-banner");
    expect(banner).toHaveTextContent("来自桌面的接力：国庆家庭云南旅行幻灯片");

    // Clicking "打开接力对话" dismisses the banner and opens the handed-off thread!
    fireEvent.click(
      within(banner).getByRole("button", { name: "打开接力对话" }),
    );
    expect(
      within(dialog).queryByTestId("tv-desktop-handoff-banner"),
    ).not.toBeInTheDocument();
    expect(
      await within(dialog).findByText("已整理好客厅影音清单"),
    ).toBeInTheDocument();

    // 3. Inside TVThread, clicking "转交桌面处理" pushes a tv-to-desktop handoff!
    const toDesktopBtn = within(dialog).getByTestId("tv-handoff-to-desktop");
    expect(toDesktopBtn).toHaveTextContent("转交桌面处理");
    fireEvent.click(toDesktopBtn);

    expect(
      within(dialog).getByText("已推送到办公桌面，回到电脑即可继续深加工"),
    ).toBeInTheDocument();

    const storedRaw = localStorage.getItem(
      actorScopedStorageKey("echo:cross-screen-handoff:v1", "tv-test"),
    );
    expect(storedRaw).toBeTruthy();
    const handoffs = JSON.parse(storedRaw!) as Array<{
      direction: string;
      threadId: string | null;
      title: string;
      summary?: string | null;
    }>;
    expect(handoffs).toEqual([
      expect.objectContaining({
        direction: "tv-to-desktop",
        threadId: "thread-shared-trip",
        title: "国庆家庭云南旅行幻灯片",
        summary: "已筛选 24 张 4K 合影",
      }),
    ]);
  });

  it("fills prompt from a prompt-only desktop-to-tv handoff and supports dismissing incoming handoffs", async () => {
    pushCrossScreenHandoff(
      {
        direction: "desktop-to-tv",
        threadId: null,
        title: "周末家庭影院片单草稿",
        prompt: "帮我们从影视库挑选两部适合全家观看的喜剧片",
      },
      "tv-test",
    );

    renderWithProviders(<TVPage />, { initialRoute: "/tv" });
    fireEvent.click(screen.getByRole("button", { name: "呼出 Echo" }));
    const dialog = screen.getByRole("dialog", { name: "Echo 对话" });

    const banner = within(dialog).getByTestId("tv-desktop-handoff-banner");
    expect(banner).toHaveTextContent("来自桌面的接力：周末家庭影院片单草稿");

    const sendButton = await within(dialog).findByRole("button", {
      name: "发送任务",
    });
    await waitFor(() => expect(sendButton).toBeDisabled());

    fireEvent.click(
      within(banner).getByRole("button", { name: "打开接力对话" }),
    );
    expect(
      within(dialog).queryByTestId("tv-desktop-handoff-banner"),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).getByRole("textbox", { name: "给 Agent 的任务" }),
    ).toHaveValue("帮我们从影视库挑选两部适合全家观看的喜剧片");
    await waitFor(() => expect(sendButton).toBeEnabled());
    expect(sendButton).toHaveFocus();

    // Push a second handoff and dismiss it via "忽略".
    act(() => {
      pushCrossScreenHandoff(
        {
          direction: "desktop-to-tv",
          threadId: null,
          title: "稍后提醒事项",
          prompt: "忽略这条",
        },
        "tv-test",
      );
    });
    const secondBanner = within(dialog).getByTestId(
      "tv-desktop-handoff-banner",
    );
    fireEvent.click(within(secondBanner).getByRole("button", { name: "忽略" }));
    expect(
      within(dialog).queryByTestId("tv-desktop-handoff-banner"),
    ).not.toBeInTheDocument();

    // Close dialog, push a third handoff, and verify inline strip dismiss works cleanly.
    fireEvent.keyDown(dialog, { key: "Escape" });
    act(() => {
      pushCrossScreenHandoff(
        {
          direction: "desktop-to-tv",
          threadId: null,
          title: "测试忽略横幅",
          prompt: "忽略条测试",
        },
        "tv-test",
      );
    });
    const inlineStrip = screen.getByTestId("tv-home-handoff-strip");
    fireEvent.click(
      within(inlineStrip).getByRole("button", { name: "忽略桌面接力" }),
    );
    expect(
      screen.queryByTestId("tv-home-handoff-strip"),
    ).not.toBeInTheDocument();
  });
});
