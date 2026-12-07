import {
  act,
  fireEvent,
  render as renderRTL,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  IntentDesktopSurface,
  roomForAgent,
  type DesktopAgentOption,
} from "./intent-desktop-surface";
import { selectDesktopTasks, taskStatusView } from "./task-presentation";
import type { EchoTaskProjection } from "./task-space";
import { toast } from "sonner";
import type { ReactElement } from "react";
import { I18nProvider } from "@/core/i18n/context";
import { zhCN } from "@/core/i18n/locales/zh-CN";
import {
  DEFAULT_LOCAL_SETTINGS,
  saveLocalSettings,
} from "@/core/settings/local";
import {
  clearCompanionFiles,
  enqueueCompanionFiles,
} from "@/components/companion/companion-file-queue";

function render(ui: ReactElement) {
  return renderRTL(ui, {
    wrapper: ({ children }) => (
      <I18nProvider initialLocale="zh-CN" initialTranslations={zhCN}>
        {children}
      </I18nProvider>
    ),
  });
}

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

// `currentActorId()` 在测试模式下恒为 "anonymous"（canUseBrowserStorage 会因
// import.meta.env.MODE === "test" 短路），因此必须注入 actor 才能验证账号作用域。
// 用 hoisted 状态避免 vi.mock 工厂被提升到 `let` 初始化之前而触发 TDZ。
const authState = vi.hoisted(() => ({ actor: "alice" }));
vi.mock("@/core/auth/api", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, currentActorId: () => authState.actor };
});

const NOW = Date.parse("2026-10-08T12:00:00Z");

function makeTask(overrides: Partial<EchoTaskProjection>): EchoTaskProjection {
  return {
    id: "task",
    source: "echo-agent",
    threadId: "thread",
    parentTaskId: null,
    kind: "agent",
    title: "任务",
    summary: null,
    status: "running",
    displayStatus: "running",
    progressPercent: null,
    mode: "agent",
    agentId: "general",
    runtimeCapabilityGroups: [],
    capabilityDecisions: [],
    approval: null,
    activity: [],
    startedAt: "2026-10-08T11:00:00Z",
    updatedAt: "2026-10-08T11:30:00Z",
    completedAt: null,
    terminalReason: null,
    latestCheckpointId: null,
    ...overrides,
  };
}

const AGENTS: DesktopAgentOption[] = [
  { id: "general", name: "Echo", icon: "🐙", description: "通用助理" },
  {
    id: "coder",
    name: "编码助手",
    icon: "💻",
    description: "写代码与修复测试",
  },
];

const RUNNING = makeTask({
  id: "t-running",
  threadId: "thread-running",
  title: "整理下载文件夹",
  summary: "已归档 42 个文件",
  progressPercent: 40,
  agentId: "general",
  resultArtifacts: [
    {
      resourceId: "res-1",
      area: "final",
      relativePath: "reports/archive.md",
      name: "archive.md",
      size: 10,
      modified: 0,
    },
  ],
});
const WAITING = makeTask({
  id: "t-waiting",
  threadId: "thread-waiting",
  title: "清理旧的照片索引",
  status: "waiting_approval",
  displayStatus: "waiting_approval",
  agentId: "coder",
  approval: {
    required: true,
    tool: "shell",
    action: "rm",
    reason: "需要删除 3 个缓存目录",
  },
});

function renderSurface(
  props: Partial<Parameters<typeof IntentDesktopSurface>[0]> = {},
) {
  return render(
    <IntentDesktopSurface
      initialMode="workspace"
      agents={AGENTS}
      tasks={[RUNNING, WAITING]}
      {...props}
    />,
  );
}

describe("desktop task selection", () => {
  it("keeps tasks that need attention first and drops stale finished ones", () => {
    const stale = makeTask({
      id: "old",
      status: "completed",
      displayStatus: "completed",
      updatedAt: "2026-10-05T00:00:00Z",
    });
    const recentDone = makeTask({
      id: "done",
      status: "completed",
      displayStatus: "completed",
      updatedAt: "2026-10-08T11:59:00Z",
    });
    const selected = selectDesktopTasks(
      [recentDone, stale, RUNNING, WAITING],
      NOW,
    );
    expect(selected.map((task) => task.id)).toEqual([
      "t-waiting",
      "t-running",
      "done",
    ]);
  });

  it("maps real agents to rooms by role", () => {
    expect(roomForAgent("general")).toBe("researcher");
    expect(roomForAgent("coder")).toBe("builder");
    expect(roomForAgent("senior_developer")).toBe("builder");
    expect(roomForAgent("desktop_operator")).toBe("operator");
    expect(roomForAgent(null)).toBe("researcher");
  });

  it("labels recovery before the raw status", () => {
    const task = makeTask({
      leaseHealth: {
        state: "stale",
        recoveryNeeded: true,
        canTakeover: true,
        canResume: false,
        recommendedAction: null,
        reason: null,
      },
    });
    expect(taskStatusView(task)).toEqual({
      label: "需要恢复",
      tone: "attention",
    });
  });

  it("labels a task whose approval ran out instead of calling it cancelled", () => {
    const approvalExpired = {
      tool: "write_text_file",
      action: "ask",
      reason: null,
      expiredAt: "2026-10-14T03:00:00Z",
    };
    expect(
      taskStatusView(
        makeTask({
          status: "cancelled",
          displayStatus: "cancelled",
          approvalExpired,
        }),
      ),
    ).toEqual({ label: "审批已失效", tone: "attention" });
    // Still wrapping up: the live status stays.
    expect(
      taskStatusView(
        makeTask({
          status: "running",
          displayStatus: "running",
          approvalExpired,
        }),
      ).label,
    ).toBe("执行中");
  });
});

describe("IntentDesktopSurface", () => {
  beforeEach(() => {
    localStorage.clear();
    clearCompanionFiles();
    // 每个用例从确定的身份起步，避免作用域用例之间互相串账号
    authState.actor = "anonymous";
    vi.clearAllMocks();
  });

  it("shows the same saved permission as the workbench before dispatch", () => {
    saveLocalSettings({
      ...DEFAULT_LOCAL_SETTINGS,
      context: {
        ...DEFAULT_LOCAL_SETTINGS.context,
        permission_mode: "bypassPermissions",
      },
    });
    render(<IntentDesktopSurface onDispatchIntent={vi.fn()} />);
    expect(
      screen.getByRole("button", { name: "权限: 完全访问" }),
    ).toBeVisible();
  });

  it("renders only real tasks and never falls back to demo content", () => {
    renderSurface();
    expect(screen.getByText("多窗口工作台")).toBeInTheDocument();
    expect(
      screen.getByRole("article", { name: "整理下载文件夹" }),
    ).toBeVisible();
    expect(
      screen.getByRole("article", { name: "清理旧的照片索引" }),
    ).toBeVisible();
    expect(screen.queryByText(/DeepSeek|RK3576|演示/)).not.toBeInTheDocument();
  });

  it("shows an honest empty state when there is nothing to do", () => {
    const onOpenTaskSpace = vi.fn();
    renderSurface({ tasks: [], onOpenTaskSpace });
    expect(screen.getByTestId("desktop-task-empty")).toHaveTextContent(
      "现在没有需要你关注的任务",
    );
    fireEvent.click(screen.getByRole("button", { name: "查看全部任务" }));
    expect(onOpenTaskSpace).toHaveBeenCalledWith();
    // Graphite surfaces come from tokens, not the navy slate palette.
    expect(screen.getByTestId("desktop-task-empty").className).not.toMatch(
      /slate-/,
    );
  });

  it("says when the task service is unavailable", () => {
    renderSurface({ tasks: [], tasksAvailable: false });
    expect(screen.getByTestId("desktop-task-empty")).toHaveTextContent(
      "任务服务暂时不可用",
    );
  });

  it("does not render an empty state while tasks are still loading", () => {
    renderSurface({ tasks: undefined });
    expect(screen.queryByTestId("desktop-task-empty")).not.toBeInTheDocument();
  });

  it("presents agent, status, progress and artifacts from the projection", () => {
    const onOpenTask = vi.fn();
    renderSurface({ onOpenTask });
    const card = screen.getByRole("article", { name: "整理下载文件夹" });
    expect(within(card).getByText("Echo")).toBeInTheDocument();
    expect(within(card).getByText("执行中 40%")).toBeInTheDocument();
    expect(within(card).getByText("已归档 42 个文件")).toBeInTheDocument();
    expect(within(card).getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "40",
    );

    fireEvent.click(within(card).getByRole("button", { name: /archive\.md/ }));
    expect(onOpenTask).toHaveBeenLastCalledWith(RUNNING, "res-1");

    fireEvent.click(within(card).getByRole("button", { name: "打开 →" }));
    expect(onOpenTask).toHaveBeenLastCalledWith(RUNNING, undefined);
  });

  it("routes approvals and details to the task space instead of approving inline", () => {
    const onOpenTaskSpace = vi.fn();
    renderSurface({ onOpenTaskSpace });
    const card = screen.getByRole("article", { name: "清理旧的照片索引" });
    expect(within(card).getByText("待你批准")).toBeInTheDocument();
    expect(within(card).getByText("需要删除 3 个缓存目录")).toBeInTheDocument();

    fireEvent.click(within(card).getByRole("button", { name: "去处理" }));
    expect(onOpenTaskSpace).toHaveBeenLastCalledWith("t-waiting");
    fireEvent.click(within(card).getByRole("button", { name: "查看详情" }));
    expect(onOpenTaskSpace).toHaveBeenLastCalledWith("t-waiting");
    expect(
      within(card).queryByRole("button", { name: "批准" }),
    ).not.toBeInTheDocument();
  });

  it("exposes inline verified approve and reject actions when onRequestApprovalDecision is wired", () => {
    const onRequestApprovalDecision = vi.fn();
    const onOpenTaskSpace = vi.fn();
    renderSurface({ onRequestApprovalDecision, onOpenTaskSpace });
    const card = screen.getByRole("article", { name: "清理旧的照片索引" });

    fireEvent.click(within(card).getByRole("button", { name: "批准" }));
    expect(onRequestApprovalDecision).toHaveBeenLastCalledWith(WAITING, true);

    fireEvent.click(within(card).getByRole("button", { name: "拒绝" }));
    expect(onRequestApprovalDecision).toHaveBeenLastCalledWith(WAITING, false);

    // "去处理" remains available alongside inline actions.
    fireEvent.click(within(card).getByRole("button", { name: "去处理" }));
    expect(onOpenTaskSpace).toHaveBeenLastCalledWith("t-waiting");
  });

  it("withholds inline approve and reject buttons for policy-blocked or interrupted tasks", () => {
    const onRequestApprovalDecision = vi.fn();
    const blockedTask = makeTask({
      ...WAITING,
      id: "t-blocked",
      title: "策略拦截任务",
      approval: {
        required: false,
        tool: "shell",
        action: "deny",
        reason: "策略禁止该操作",
      },
    });
    const interruptedTask = makeTask({
      ...WAITING,
      id: "t-interrupted",
      title: "租约中断任务",
      leaseHealth: {
        state: "stale",
        recoveryNeeded: true,
        canTakeover: true,
        canResume: false,
        recommendedAction: null,
        reason: null,
      },
    });

    renderSurface({
      tasks: [blockedTask, interruptedTask],
      onRequestApprovalDecision,
    });

    expect(
      screen.queryByRole("button", { name: "批准" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "拒绝" }),
    ).not.toBeInTheDocument();
  });

  it("renders custom real-context suggestions and applies the first suggestion on Tab", () => {
    renderSurface({
      suggestions: [
        {
          label: "清理废纸篓 (3)",
          prompt: "帮我检查废纸篓里的 3 个项目",
          icon: { icon: "trash-full", tone: "graphite" },
        },
        {
          label: "协同 Pixel 9",
          prompt: "查看已连接设备 Pixel 9 的状态",
          icon: { icon: "phone", tone: "ocean" },
        },
      ],
    });
    const input = screen.getByPlaceholderText(/输入意图/i) as HTMLInputElement;

    fireEvent.click(screen.getByRole("button", { name: "协同 Pixel 9" }));
    expect(input.value).toBe("查看已连接设备 Pixel 9 的状态");

    fireEvent.change(input, { target: { value: "" } });
    fireEvent.keyDown(input, { key: "Tab" });
    expect(input.value).toBe("帮我检查废纸篓里的 3 个项目");
  });

  it("hides a card from the desktop without touching the task", () => {
    renderSurface();
    const card = screen.getByRole("article", { name: "整理下载文件夹" });
    fireEvent.click(within(card).getByRole("button", { name: "从桌面隐藏" }));
    expect(
      screen.queryByRole("article", { name: "整理下载文件夹" }),
    ).not.toBeInTheDocument();
    expect(toast.info).toHaveBeenCalledWith(
      "已从桌面隐藏，任务本身不受影响",
      expect.anything(),
    );
  });

  it("hands the intent to the workbench with the chosen real agent, without inventing a card", () => {
    const onOpenWorkbench = vi.fn();
    renderSurface({ initialMode: "pure", onOpenWorkbench, tasks: [] });

    const input = screen.getByPlaceholderText(/输入意图/i);
    expect(input).toHaveAttribute(
      "placeholder",
      expect.stringContaining("Echo"),
    );

    fireEvent.click(screen.getByTestId("agent-selector-trigger"));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /编码助手/ }));
    fireEvent.change(input, { target: { value: "修复失败的单元测试" } });
    fireEvent.click(screen.getByRole("button", { name: "提交意图" }));

    expect(onOpenWorkbench).toHaveBeenCalledWith("修复失败的单元测试", "coder");
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    // 从纯净态提交会展开工作台，方便看到接手的窗口。
    expect(screen.getByText("多窗口工作台")).toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith(
      "已在工作台准备好任务",
      expect.objectContaining({ description: "确认后交给 编码助手 执行" }),
    );
  });

  it("dispatches the intent to the agent on Enter and keeps drafting as an explicit choice", async () => {
    const onDispatchIntent = vi.fn().mockResolvedValue(true);
    const onOpenWorkbench = vi.fn();
    renderSurface({ onDispatchIntent, onOpenWorkbench, tasks: [] });
    const input = screen.getByPlaceholderText(/输入意图/i);

    // 输入框为空时不显示"在工作台中编辑"。
    expect(
      screen.queryByRole("button", { name: "在工作台中编辑" }),
    ).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: "整理下载文件夹" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onDispatchIntent).toHaveBeenCalledWith("整理下载文件夹", "general");
    expect(onOpenWorkbench).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "已交给 Echo，在后台执行",
        expect.anything(),
      ),
    );
    expect((input as HTMLInputElement).value).toBe("");

    fireEvent.change(input, { target: { value: "写本周周报" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(onOpenWorkbench).toHaveBeenLastCalledWith("写本周周报", "general");

    fireEvent.change(input, { target: { value: "总结照片" } });
    fireEvent.click(screen.getByRole("button", { name: "在工作台中编辑" }));
    expect(onOpenWorkbench).toHaveBeenLastCalledWith("总结照片", "general");
    expect(onDispatchIntent).toHaveBeenCalledTimes(1);
  });

  it("does not announce a dispatch the server did not accept", async () => {
    const onDispatchIntent = vi.fn().mockResolvedValue(false);
    renderSurface({ onDispatchIntent, tasks: [] });
    const input = screen.getByPlaceholderText(/输入意图/i);
    fireEvent.change(input, { target: { value: "整理下载文件夹" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(onDispatchIntent).toHaveBeenCalledTimes(1));
    // 让 dispatch 的 then 回调跑完再断言。
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("ignores Enter while an input method is composing", () => {
    const onDispatchIntent = vi.fn();
    renderSurface({ onDispatchIntent, tasks: [] });
    const input = screen.getByPlaceholderText(/输入意图/i);
    fireEvent.change(input, { target: { value: "zheng li" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(onDispatchIntent).not.toHaveBeenCalled();
  });

  it("falls back to the workbench default agent when the roster is unavailable", () => {
    const onOpenWorkbench = vi.fn();
    renderSurface({ agents: [], onOpenWorkbench });
    fireEvent.click(screen.getByTestId("agent-selector-trigger"));
    expect(screen.getByRole("menu")).toHaveTextContent("暂时读不到 Agent 名册");

    fireEvent.change(screen.getByPlaceholderText(/输入意图/i), {
      target: { value: "写本周周报" },
    });
    fireEvent.click(screen.getByRole("button", { name: "提交意图" }));
    expect(onOpenWorkbench).toHaveBeenCalledWith("写本周周报", undefined);
  });

  it("fills the input from an example and with Tab on an empty input", () => {
    renderSurface();
    const input = screen.getByPlaceholderText(/输入意图/i) as HTMLInputElement;
    fireEvent.click(screen.getByRole("button", { name: "检查存储健康" }));
    expect(input.value).toContain("存储池");

    fireEvent.change(input, { target: { value: "" } });
    fireEvent.keyDown(input, { key: "Tab" });
    expect(input.value).toContain("下载文件夹");
  });

  it("watches the most urgent task in picture-in-picture and sends approvals to the task space", async () => {
    const onOpenTaskSpace = vi.fn();
    renderSurface({ onOpenTaskSpace });
    // 等待审批的任务优先；画中画默认收起为胶囊。
    fireEvent.click(await screen.findByRole("button", { name: "展开任务画中画" }));
    const pip = await screen.findByTestId("agent-pip-monitor");
    expect(pip).toHaveTextContent("清理旧的照片索引");
    expect(pip).not.toHaveTextContent("演示");
    fireEvent.click(within(pip).getByRole("button", { name: "去处理" }));
    expect(onOpenTaskSpace).toHaveBeenCalledWith("t-waiting");
  });

  it("pins a chosen task into picture-in-picture", async () => {
    renderSurface();
    const card = screen.getByRole("article", { name: "整理下载文件夹" });
    fireEvent.click(within(card).getByRole("button", { name: "钉在画中画" }));
    expect(await screen.findByText(/Echo 画中画 · 40%/)).toBeInTheDocument();
  });

  it("toggles between workspace and pure mode on mode button click", () => {
    renderSurface();
    fireEvent.click(screen.getByRole("button", { name: /多窗口工作台/i }));

    expect(screen.getByText("意图纯净态")).toBeInTheDocument();
    expect(toast.info).toHaveBeenCalledWith(
      expect.stringContaining("已进入意图纯净态"),
      expect.anything(),
    );

    fireEvent.click(screen.getByRole("button", { name: /意图纯净态/i }));
    expect(screen.getByText("多窗口工作台")).toBeInTheDocument();
  });

  it("toggles mode on clicking blank backdrop surface", () => {
    renderSurface();
    fireEvent.click(screen.getByTestId("intent-desktop-surface"));
    expect(screen.getByText("意图纯净态")).toBeInTheDocument();
  });

  it("switches themes when clicking theme buttons", () => {
    renderSurface();
    fireEvent.click(screen.getByRole("button", { name: /神经玻璃/i }));
    expect(toast.success).toHaveBeenCalledWith("桌面主题已切换为：神经玻璃");
    fireEvent.click(screen.getByRole("button", { name: /石墨/i }));
    expect(toast.success).toHaveBeenCalledWith("桌面主题已切换为：石墨");
  });

  it("supports keyboard shortcuts Space and Alt+D to toggle mode", () => {
    renderSurface();
    fireEvent.keyDown(window, { key: " ", code: "Space" });
    expect(screen.getByText("意图纯净态")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "d", altKey: true });
    expect(screen.getByText("多窗口工作台")).toBeInTheDocument();
  });

  it("shows the active task count on the switcher in pure mode", () => {
    renderSurface({ initialMode: "pure" });
    const badge = screen.getByRole("button", { name: "双态形态切换" });
    expect(badge).toHaveTextContent("打开任务视图 · 1 个进行中");
    fireEvent.click(badge);
    expect(badge).toHaveTextContent("收起到纯净态");
  });

  it("keeps cards out of the way in pure mode", () => {
    renderSurface({ initialMode: "pure", tasks: [] });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "今天想完成什么？",
    );
    expect(screen.getByPlaceholderText(/输入意图/i)).toBeInTheDocument();
    // 纯净态里任务层整体隐藏（invisible + aria-hidden），空状态不会挡住输入框。
    const layer = screen
      .getByTestId("desktop-task-empty")
      .closest("[aria-hidden='true']");
    expect(layer).not.toBeNull();
    expect(layer).toHaveClass("invisible");
  });

  it("toggles mode when clicking blank area with desktop children present", () => {
    render(
      <IntentDesktopSurface initialMode="workspace" tasks={[]}>
        <div data-testid="desktop-child-container">
          <div data-testid="blank-widget-gap">空白间隙</div>
          <button type="button">交互桌面图标</button>
        </div>
      </IntentDesktopSurface>,
    );

    fireEvent.click(screen.getByRole("button", { name: /交互桌面图标/i }));
    expect(screen.getByText("多窗口工作台")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("blank-widget-gap"));
    expect(screen.getByText("意图纯净态")).toBeInTheDocument();
  });

  it("supports dragging task cards by their header", () => {
    renderSurface();
    const header = screen.getAllByTitle("按住拖动可移动卡片")[0]!;

    fireEvent.pointerDown(header, { clientX: 100, clientY: 100, button: 0 });
    fireEvent(
      window,
      new MouseEvent("pointermove", {
        clientX: 250,
        clientY: 200,
        bubbles: true,
      }),
    );
    fireEvent(window, new MouseEvent("pointerup", { bubbles: true }));

    const card = header.closest("[data-task-card='true']") as HTMLElement;
    expect(card.style.transform).toContain("translate3d(150px, 100px, 0)");
  });

  // 桌面形态（pure / workspace）按账号作用域保存 —— 边界依据见
  // docs/desktop-workbench-ux-optimization.md：设备级只保留"硬件桌面外观"，
  // "工作形态"类偏好一律 actor 作用域。
  describe("desktop mode storage scope", () => {
    const setActor = (id: string) => {
      authState.actor = id;
    };

    it("persists the mode under the actor-scoped key, not the bare device key", () => {
      setActor("alice");
      render(<IntentDesktopSurface initialMode="workspace" />);

      fireEvent.click(screen.getByRole("button", { name: /多窗口工作台/i }));
      expect(screen.getByText("意图纯净态")).toBeInTheDocument();

      expect(localStorage.getItem("echo-desktop-mode:alice")).toBe("pure");
      expect(localStorage.getItem("echo-desktop-mode")).toBeNull();
    });

    it("isolates the mode between two accounts on the same device", () => {
      setActor("alice");
      const { rerender } = render(
        <IntentDesktopSurface initialMode="workspace" />,
      );
      fireEvent.click(screen.getByRole("button", { name: /多窗口工作台/i }));
      expect(localStorage.getItem("echo-desktop-mode:alice")).toBe("pure");

      // bob 在同一台设备上不该继承 alice 的形态
      setActor("bob");
      rerender(<IntentDesktopSurface initialMode="workspace" />);
      fireEvent.click(screen.getByRole("button", { name: /多窗口工作台/i }));
      fireEvent.click(screen.getByRole("button", { name: /意图纯净态/i }));

      expect(localStorage.getItem("echo-desktop-mode:bob")).toBe("workspace");
      // alice 的记录未被 bob 的操作覆盖
      expect(localStorage.getItem("echo-desktop-mode:alice")).toBe("pure");
    });

    it("migrates the legacy device-wide key to the current actor once", () => {
      setActor("alice");
      localStorage.setItem("echo-desktop-mode", "pure");

      render(<IntentDesktopSurface initialMode="workspace" />);

      // 读到旧设备值即归属当前账号，并删除旧键（迁移助手语义）
      expect(screen.getByText("意图纯净态")).toBeInTheDocument();
      expect(localStorage.getItem("echo-desktop-mode:alice")).toBe("pure");
      expect(localStorage.getItem("echo-desktop-mode")).toBeNull();
    });

    it("reloads the mode on actor change instead of leaking the previous account's posture", () => {
      setActor("alice");
      localStorage.setItem("echo-desktop-mode:alice", "pure");

      const { rerender } = render(
        <IntentDesktopSurface initialMode="workspace" />,
      );
      expect(screen.getByText("意图纯净态")).toBeInTheDocument();

      // 切到 bob：他没有自己的形态记录，应回落到 initialMode，
      // 而不是继续沿用 alice 的"意图纯净态"。
      setActor("bob");
      rerender(<IntentDesktopSurface initialMode="workspace" />);

      expect(screen.getByText("多窗口工作台")).toBeInTheDocument();
      expect(screen.queryByText("意图纯净态")).not.toBeInTheDocument();
    });
  });

  describe("OSTA × Muse multi-modal composer, HMAF route, Sentinel & TV handoff", () => {
    it("attaches files via input and drag-drop, previews images, revokes URLs, and synthesizes a prompt when empty", async () => {
      const createUrlSpy = vi
        .spyOn(URL, "createObjectURL")
        .mockReturnValue("blob:echo-preview-1");
      const revokeUrlSpy = vi
        .spyOn(URL, "revokeObjectURL")
        .mockImplementation(() => {});

      const onDispatchIntent = vi.fn().mockResolvedValue(true);
      const onOpenWorkbench = vi.fn();

      try {
        renderSurface({ onDispatchIntent, onOpenWorkbench, tasks: [] });

        const attachBtn = screen.getByTestId("intent-attach-button");
        expect(attachBtn).toHaveAttribute("aria-label", "添加文件或图片附件");

        const fileInput = screen.getByTestId(
          "intent-file-input",
        ) as HTMLInputElement;
        const imgFile = new File(["png-bytes"], "receipt.png", {
          type: "image/png",
        });
        fireEvent.change(fileInput, { target: { files: [imgFile] } });

        expect(createUrlSpy).toHaveBeenCalledWith(imgFile);
        expect(screen.getByAltText("receipt.png")).toHaveAttribute(
          "src",
          "blob:echo-preview-1",
        );

        // Removing the chip revokes the object URL immediately.
        fireEvent.click(
          screen.getByRole("button", { name: "移除附件 receipt.png" }),
        );
        expect(revokeUrlSpy).toHaveBeenCalledWith("blob:echo-preview-1");
        expect(screen.queryByAltText("receipt.png")).not.toBeInTheDocument();

        // Drag-and-drop onto [data-intent-composer] shows Liquid Glass hint and attaches file.
        const composer = document.querySelector(
          "[data-intent-composer]",
        ) as HTMLElement;
        const pdfFile = new File(["x".repeat(2048)], "report.pdf", {
          type: "application/pdf",
        });

        fireEvent.dragEnter(composer, { dataTransfer: { files: [pdfFile] } });
        expect(
          screen.getByText("松手投喂文件或图片给 Echo"),
        ).toBeInTheDocument();

        fireEvent.dragLeave(composer, { relatedTarget: document.body });
        expect(
          screen.queryByText("松手投喂文件或图片给 Echo"),
        ).not.toBeInTheDocument();

        fireEvent.dragOver(composer, { dataTransfer: { files: [pdfFile] } });
        fireEvent.drop(composer, { dataTransfer: { files: [pdfFile] } });
        expect(screen.getByText("report.pdf")).toBeInTheDocument();
        expect(screen.getByText("2 KB")).toBeInTheDocument();

        // Submitting with empty text input synthesizes the default attachment analysis prompt.
        fireEvent.click(screen.getByRole("button", { name: "提交意图" }));
        await waitFor(() =>
          expect(onDispatchIntent).toHaveBeenCalledWith(
            "请分析我投喂的附件并告诉我关键结论",
            "general",
            [pdfFile],
          ),
        );
      } finally {
        createUrlSpy.mockRestore();
        revokeUrlSpy.mockRestore();
      }
    });

    it("drives voice dictation, shows interim transcript, appends final text, and toasts errors", () => {
      interface FakeRecognition {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onstart: (() => void) | null;
        onend: (() => void) | null;
        onerror: ((event: { error?: string }) => void) | null;
        onresult: ((event: unknown) => void) | null;
        start: () => void;
        stop: () => void;
        abort: () => void;
      }
      let latestInstance: FakeRecognition | null = null;
      class MockSpeechRecognition implements FakeRecognition {
        lang = "";
        continuous = false;
        interimResults = false;
        onstart: (() => void) | null = null;
        onend: (() => void) | null = null;
        onerror: ((event: { error?: string }) => void) | null = null;
        onresult: ((event: unknown) => void) | null = null;
        constructor() {
          // eslint-disable-next-line @typescript-eslint/no-this-alias
          latestInstance = this;
        }
        start() {
          this.onstart?.();
        }
        stop() {
          this.onend?.();
        }
        abort() {
          this.onend?.();
        }
      }

      const win = window as unknown as Record<string, unknown>;
      const prevSR = win.SpeechRecognition;
      win.SpeechRecognition = MockSpeechRecognition;

      try {
        renderSurface({ tasks: [] });
        const voiceBtn = screen.getByTestId("intent-voice-button");
        expect(voiceBtn).toHaveAttribute("aria-label", "开始语音听写");

        fireEvent.click(voiceBtn);
        expect(voiceBtn).toHaveAttribute("aria-label", "停止语音听写");
        expect(screen.getByRole("status")).toHaveTextContent("正在聆听…");

        act(() => {
          latestInstance?.onresult?.({
            resultIndex: 0,
            results: {
              length: 1,
              0: {
                isFinal: false,
                length: 1,
                0: { transcript: "帮我整理" },
              },
            },
          });
        });
        expect(screen.getByRole("status")).toHaveTextContent("帮我整理");

        act(() => {
          latestInstance?.onresult?.({
            resultIndex: 0,
            results: {
              length: 1,
              0: {
                isFinal: true,
                length: 1,
                0: { transcript: "帮我整理桌面截图" },
              },
            },
          });
        });

        const input = screen.getByPlaceholderText(
          /输入意图/i,
        ) as HTMLInputElement;
        expect(input.value).toBe("帮我整理桌面截图");

        act(() => {
          latestInstance?.onerror?.({ error: "not-allowed" });
        });
        expect(toast.error).toHaveBeenCalledWith(
          expect.stringContaining("麦克风权限未授权"),
        );
      } finally {
        win.SpeechRecognition = prevSR;
      }
    });

    it("switches HMAF execution route pill dynamically and wires memory/sentinel entry + insert ref", () => {
      const onOpenMemorySentinel = vi.fn();
      const insertRef = { current: null as ((snippet: string) => void) | null };

      renderSurface({
        tasks: [],
        trustedMcpCount: 3,
        onlineAndroidDeviceCount: 2,
        onOpenMemorySentinel,
        exposeInsertTextRef: insertRef,
      });

      const track = screen.getByTestId("intent-execution-track");
      expect(track).toHaveTextContent("协议直连 · 原生 + 3 MCP");

      const input = screen.getByPlaceholderText(
        /输入意图/i,
      ) as HTMLInputElement;

      fireEvent.change(input, {
        target: { value: "帮我在手机美团点一份外卖" },
      });
      expect(track).toHaveTextContent("设备触手 · 2 台在线");

      fireEvent.change(input, {
        target: { value: "打开 https://example.com 比价" },
      });
      expect(track).toHaveTextContent("沙箱网页 · Sentinel 守卫");

      // Surrogate credential handle insertion appends and focuses input.
      act(() => {
        insertRef.current?.("@cred://nas_media");
      });
      expect(input.value).toBe(
        "打开 https://example.com 比价 @cred://nas_media",
      );
      expect(document.activeElement).toBe(input);

      const sentinelBtn = screen.getByTestId("open-memory-sentinel");
      expect(sentinelBtn).toHaveTextContent("记忆与守卫");
      fireEvent.click(sentinelBtn);
      expect(onOpenMemorySentinel).toHaveBeenCalledTimes(1);
    });

    it("renders incoming TV handoff banner, task Sentinel taint badge, and handoff-to-TV button", () => {
      const onAcceptHandoff = vi.fn();
      const onDismissHandoff = vi.fn();
      const onHandoffTaskToTV = vi.fn();

      const taintedTask = makeTask({
        id: "t-tainted",
        threadId: "thread-tainted",
        title: "网页抓取并写入报告",
        runtimeCapabilityGroups: ["browser"],
        approval: {
          required: true,
          tool: "write_file",
          action: "write",
          reason: "准备覆盖本地配置",
        },
        status: "waiting_approval",
        displayStatus: "waiting_approval",
      });

      renderSurface({
        tasks: [taintedTask],
        onHandoffTaskToTV,
        incomingHandoffs: [
          {
            id: "handoff-tv-1",
            direction: "tv-to-desktop",
            threadId: "thread-tv-99",
            title: "周末家庭观影排片",
            createdAt: Date.now(),
          },
        ],
        onAcceptHandoff,
        onDismissHandoff,
      });

      const banner = screen.getByTestId("desktop-tv-handoff-banner");
      expect(banner).toHaveTextContent("来自客厅大屏的接力：周末家庭观影排片");
      fireEvent.click(within(banner).getByRole("button", { name: "继续处理" }));
      expect(onAcceptHandoff).toHaveBeenCalledWith(
        expect.objectContaining({ id: "handoff-tv-1" }),
      );
      fireEvent.click(within(banner).getByRole("button", { name: "忽略" }));
      expect(onDismissHandoff).toHaveBeenCalledWith("handoff-tv-1");

      const card = screen.getByRole("article", { name: "网页抓取并写入报告" });
      expect(within(card).getByText("Sentinel 污点守卫")).toBeInTheDocument();

      const handoffBtn = within(card).getByTestId("handoff-task-to-tv");
      expect(handoffBtn).toHaveTextContent("投送到客厅");
      fireEvent.click(handoffBtn);
      expect(onHandoffTaskToTV).toHaveBeenCalledWith(taintedTask);
    });
  });

  describe("Next-generation Intent-First & Proactive Ambient OS", () => {
    it("opens spatial desktop drop portal across surface, ingests pasted/companion files, and dispatches 1-click smart file actions", async () => {
      const onDispatchIntent = vi.fn(async () => true);
      renderSurface({ initialMode: "pure", onDispatchIntent });

      const surface = screen.getByTestId("intent-desktop-surface");
      const receipt = new File(["img"], "invoice.png", { type: "image/png" });

      fireEvent.dragEnter(surface, { dataTransfer: { files: [receipt] } });
      expect(
        screen.getByTestId("desktop-spatial-drop-overlay"),
      ).toHaveTextContent("松手投喂文件或图片给 Echo");

      fireEvent.drop(surface, { dataTransfer: { files: [receipt] } });
      expect(
        screen.queryByTestId("desktop-spatial-drop-overlay"),
      ).not.toBeInTheDocument();

      const actionsBar = screen.getByTestId("intent-file-actions");
      expect(within(actionsBar).getByText("猜你想做")).toBeInTheDocument();
      fireEvent.click(
        within(actionsBar).getByRole("button", { name: "识别关键信息" }),
      );
      await waitFor(() =>
        expect(onDispatchIntent).toHaveBeenCalledWith(
          "请识别这些图片里的关键信息，用要点总结给我",
          "general",
          [receipt],
        ),
      );

      // Paste clipboard file into intent input
      const input = screen.getByTestId("desktop-intent-input");
      const report = new File(["pdf"], "summary.pdf", {
        type: "application/pdf",
      });
      fireEvent.paste(input, {
        clipboardData: {
          files: [report],
          items: [],
        },
      });
      expect(screen.getByText("summary.pdf")).toBeInTheDocument();
      expect(
        within(screen.getByTestId("intent-file-actions")).getByRole("button", {
          name: "提炼要点与待办",
        }),
      ).toBeInTheDocument();

      // Companion Pet forwarded file drop
      const csvFile = new File(["a,b\n1,2"], "metrics.csv", {
        type: "text/csv",
      });
      act(() => {
        window.dispatchEvent(
          new CustomEvent("echo:companion-file-drop", {
            detail: { files: [csvFile] },
          }),
        );
      });
      expect(screen.getByText("metrics.csv")).toBeInTheDocument();
    });

    it("resolves instant OS actions on click and Alt+Enter while keeping plain Enter bound to Agent", async () => {
      const onExecuteInstantAction = vi.fn(() => true);
      const onDispatchIntent = vi.fn(async () => true);
      renderSurface({
        initialMode: "pure",
        onExecuteInstantAction,
        onDispatchIntent,
      });

      const input = screen.getByTestId("desktop-intent-input");
      fireEvent.change(input, { target: { value: "进入娱乐模式" } });

      const instantBanner = screen.getByTestId("intent-instant-action");
      expect(instantBanner).toHaveTextContent("瞬时直达 · 本地直连");
      expect(instantBanner).toHaveTextContent("切换到客厅娱乐模式");

      fireEvent.keyDown(input, { key: "Enter", altKey: true });
      expect(onExecuteInstantAction).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "open-tv" }),
      );
      expect(onDispatchIntent).not.toHaveBeenCalled();

      // Plain Enter continues routing to Agent
      fireEvent.change(input, { target: { value: "进入娱乐模式" } });
      fireEvent.keyDown(input, { key: "Enter" });
      await waitFor(() =>
        expect(onDispatchIntent).toHaveBeenCalledWith("进入娱乐模式", "general"),
      );
    });

    it("renders Pure-Mode Live Activity Pulse with verified approval guard and icon-backed 1-click proposal chips", async () => {
      const onRequestApprovalDecision = vi.fn();
      const onOpenTaskSpace = vi.fn();
      const onDispatchIntent = vi.fn(async () => true);
      const onAcceptSuggestion = vi.fn();
      const onDismissSuggestion = vi.fn();

      const view = renderSurface({
        initialMode: "pure",
        tasks: [WAITING],
        onRequestApprovalDecision,
        onOpenTaskSpace,
        onDispatchIntent,
        onAcceptSuggestion,
        onDismissSuggestion,
        suggestions: [
          {
            label: "整理工作台周报",
            prompt: "帮我汇总本周工作台进展",
            icon: { icon: "quill", tone: "violet" },
            badge: "AI 提案",
            source: "ambient",
            ambientId: "amb-1",
          },
        ],
      });

      const pulse = screen.getByTestId("pure-live-pulse");
      expect(pulse).toHaveTextContent("需要授权");
      fireEvent.click(within(pulse).getByRole("button", { name: "批准" }));
      expect(onRequestApprovalDecision).toHaveBeenCalledWith(WAITING, true);

      // Recovery-needed lease must suppress inline approve/reject in Pure pulse too
      const recoveryWaiting = makeTask({
        ...WAITING,
        id: "task-wait-recovery",
        leaseHealth: {
          state: "missing_lease",
          recoveryNeeded: true,
          reason: "stale",
        },
      });
      view.unmount();

      renderSurface({
        initialMode: "pure",
        tasks: [recoveryWaiting],
        onRequestApprovalDecision,
        onOpenTaskSpace,
        onDispatchIntent,
        onAcceptSuggestion,
        onDismissSuggestion,
        suggestions: [
          {
            label: "整理工作台周报",
            prompt: "帮我汇总本周工作台进展",
            icon: { icon: "quill", tone: "violet" },
            badge: "AI 提案",
            source: "ambient",
            ambientId: "amb-1",
          },
        ],
      });

      const guardedPulse = screen.getByTestId("pure-live-pulse");
      expect(
        within(guardedPulse).queryByRole("button", { name: "批准" }),
      ).not.toBeInTheDocument();
      fireEvent.click(within(guardedPulse).getByRole("button", { name: "查看" }));
      expect(onOpenTaskSpace).toHaveBeenCalledWith("task-wait-recovery");

      // Ambient suggestion chip supports dismiss & 1-click dispatch
      fireEvent.click(
        screen.getByRole("button", { name: "立即执行 整理工作台周报" }),
      );
      expect(onAcceptSuggestion).toHaveBeenCalledWith(
        expect.objectContaining({ ambientId: "amb-1" }),
      );
      await waitFor(() =>
        expect(onDispatchIntent).toHaveBeenCalledWith(
          "帮我汇总本周工作台进展",
          "general",
        ),
      );
      fireEvent.click(
        screen.getByRole("button", { name: "忽略建议 整理工作台周报" }),
      );
      expect(onDismissSuggestion).toHaveBeenCalledWith(
        expect.objectContaining({ ambientId: "amb-1" }),
      );
    });

    it("supports pure moment eyebrow, deduplicated local route track, parameterized instant actions, window-level paste, URL pills, plan preview, history recall & workflow pinning, and queued companion file drain", async () => {
      const queuedReport = new File(["pdf"], "queued-from-tv.pdf", {
        type: "application/pdf",
      });
      enqueueCompanionFiles([queuedReport]);

      const onExecuteInstantAction = vi.fn(() => true);
      const onDispatchIntent = vi.fn(async () => true);

      renderSurface({
        initialMode: "pure",
        onExecuteInstantAction,
        onDispatchIntent,
        children: (
          <input data-testid="other-app-input" aria-label="其他窗口输入" />
        ),
      });

      // Queued companion file drains automatically on mount
      expect(screen.getByText("queued-from-tv.pdf")).toBeInTheDocument();
      fireEvent.click(
        screen.getByRole("button", { name: "移除附件 queued-from-tv.pdf" }),
      );

      // Pure mode displays dynamic desktop moment eyebrow
      expect(screen.getByTestId("desktop-moment-eyebrow")).toBeInTheDocument();

      // Parameterized instant action deduplicates route track label
      const input = screen.getByTestId(
        "desktop-intent-input",
      ) as HTMLInputElement;
      fireEvent.change(input, { target: { value: "搜索 React 19 编译器" } });
      expect(screen.getByTestId("intent-instant-action")).toHaveTextContent(
        "用 AI 浏览器搜索：React 19 编译器",
      );
      expect(screen.getByTestId("intent-execution-track")).toHaveTextContent(
        "本地直连 · 零延迟",
      );
      fireEvent.keyDown(input, { key: "Enter", altKey: true });
      expect(onExecuteInstantAction).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "search-browser",
          payload: "React 19 编译器",
        }),
      );

      // Window-level paste ignores other text inputs and catches body paste
      const otherInput = screen.getByTestId("other-app-input");
      otherInput.focus();
      const ignoredImg = new File(["img"], "ignored.png", { type: "image/png" });
      fireEvent.paste(otherInput, {
        clipboardData: { files: [ignoredImg], items: [] },
      });
      expect(screen.queryByText("ignored.png")).not.toBeInTheDocument();

      otherInput.blur();
      document.body.focus();
      const desktopScreenshot = new File(["shot"], "screen-grab.png", {
        type: "image/png",
      });
      fireEvent.paste(document.body, {
        clipboardData: { files: [desktopScreenshot], items: [] },
      });
      expect(screen.getByText("screen-grab.png")).toBeInTheDocument();
      fireEvent.click(
        screen.getByRole("button", { name: "移除附件 screen-grab.png" }),
      );

      // URL quick pills + Plan preview + Pin custom workflow + History recall
      fireEvent.change(input, {
        target: { value: "打开 https://example.com 比价" },
      });
      const urlActions = screen.getByTestId("intent-url-actions");
      expect(
        within(urlActions).getByRole("button", { name: "读取并提炼网页要点" }),
      ).toBeInTheDocument();

      const planPreview = screen.getByTestId("intent-plan-preview");
      expect(planPreview).toHaveTextContent("Sentinel 沙箱网页");
      expect(planPreview).toHaveTextContent("多源对照");
      fireEvent.click(within(planPreview).getByRole("button", { name: "收起" }));
      expect(screen.queryByTestId("intent-plan-preview")).not.toBeInTheDocument();

      // Pin workflow chip & unpin
      fireEvent.click(screen.getByTestId("intent-pin-button"));
      expect(
        screen.getByRole("button", { name: "取消固定 example.com · 比价" }),
      ).toBeInTheDocument();

      // Submit to record history, then recall with ArrowUp and return with ArrowDown
      fireEvent.keyDown(input, { key: "Enter" });
      await waitFor(() =>
        expect(onDispatchIntent).toHaveBeenCalledWith(
          "打开 https://example.com 比价",
          "general",
        ),
      );
      expect(input.value).toBe("");
      fireEvent.keyDown(input, { key: "ArrowUp" });
      expect(input.value).toBe("打开 https://example.com 比价");
      fireEvent.keyDown(input, { key: "ArrowDown" });
      expect(input.value).toBe("");

      fireEvent.click(
        screen.getByRole("button", { name: "取消固定 example.com · 比价" }),
      );
      expect(
        screen.queryByRole("button", { name: "取消固定 example.com · 比价" }),
      ).not.toBeInTheDocument();
    });

    it("allows Human-in-the-Loop toggling of planned steps and appends steering preference on dispatch", async () => {
      const onDispatchIntent = vi.fn(async () => true);
      renderSurface({
        initialMode: "pure",
        onDispatchIntent,
      });

      const input = screen.getByTestId(
        "desktop-intent-input",
      ) as HTMLInputElement;
      fireEvent.change(input, { target: { value: "打开 https://example.com 比价" } });

      const planPreview = screen.getByTestId("intent-plan-preview");
      const sandboxStep = within(planPreview).getByRole("button", {
        name: /Sentinel 沙箱网页/,
      });
      const compareStep = within(planPreview).getByRole("button", {
        name: /多源对照/,
      });
      expect(sandboxStep).toHaveAttribute("aria-pressed", "true");
      expect(compareStep).toHaveAttribute("aria-pressed", "true");

      fireEvent.click(sandboxStep);
      expect(sandboxStep).toHaveAttribute("aria-pressed", "false");
      expect(sandboxStep).toHaveTextContent("已跳过");
      expect(planPreview).toHaveTextContent("1/2 步");

      fireEvent.keyDown(input, { key: "Enter" });
      await waitFor(() =>
        expect(onDispatchIntent).toHaveBeenCalledWith(
          expect.stringContaining("（执行偏好：仅执行"),
          "general",
        ),
      );
      expect(onDispatchIntent).toHaveBeenCalledWith(
        expect.stringContaining("横向比对关键差异与推荐结论"),
        "general",
      );
    });

    it("renders bound automation target pill, updates HMAF track label, and triggers live PiP", () => {
      const onAutomationBindingChange = vi.fn();
      const onOpenOperatorPip = vi.fn();

      renderSurface({
        initialMode: "pure",
        automationBinding: {
          kind: "target",
          target: {
            kind: "browser_tab",
            source: "browser_relay",
            id: "tab-88",
            title: "京东商品详情页",
            url: "https://item.jd.com/123.html",
            app_name: "Chrome",
          },
        },
        onAutomationBindingChange,
        onOpenOperatorPip,
      });

      const pill = screen.getByTestId("desktop-automation-target-pill");
      expect(pill).toHaveTextContent("操控目标：京东商品详情页");
      expect(screen.getByTestId("intent-execution-track")).toHaveTextContent(
        "浏览器中继 · 实时操控",
      );

      fireEvent.click(screen.getByRole("button", { name: "实况画面" }));
      expect(onOpenOperatorPip).toHaveBeenCalledOnce();

      fireEvent.click(screen.getByRole("button", { name: "解除绑定操控目标" }));
      expect(onAutomationBindingChange).toHaveBeenCalledWith(null);
    });

    it("renders proactive ambient whisper and ephemeral ready pill in Pure Mode", () => {
      const onExecuteProactiveWhisper = vi.fn();
      const onDismissProactiveWhisper = vi.fn();
      const onOpenEphemeralResult = vi.fn();
      const onDismissEphemeralResult = vi.fn();
      const recentIso = new Date().toISOString();

      const completedTask = makeTask({
        id: "t-done-table",
        threadId: "thread-done",
        title: "对比酒店方案",
        status: "completed",
        displayStatus: "completed",
        summary: "| 酒店 | 价格 |\n| --- | --- |\n| 京都酒店 | ¥890 |",
        updatedAt: recentIso,
        completedAt: recentIso,
      });

      const whisper = {
        id: "storage:86:9",
        category: "storage" as const,
        priority: 70,
        eyebrow: "主动感知 · 存储健康",
        title: "磁盘已用 86%",
        detail: "先按安全策略体检并列清单供你勾选清理",
        preparedPrompt: "审计当前存储并列出安全清理清单",
        actionLabel: "生成清理清单",
      };

      renderSurface({
        initialMode: "pure",
        tasks: [completedTask],
        proactiveWhisper: whisper,
        onExecuteProactiveWhisper,
        onDismissProactiveWhisper,
        ephemeralReadyTask: completedTask,
        onOpenEphemeralResult,
        onDismissEphemeralResult,
      });

      expect(screen.getByTestId("proactive-ambient-whisper")).toBeTruthy();
      expect(screen.getByTestId("pure-ephemeral-ready-pill")).toHaveTextContent(
        "对比酒店方案",
      );

      fireEvent.click(screen.getByTestId("proactive-whisper-edit"));
      expect(screen.getByRole("textbox")).toHaveValue(whisper.preparedPrompt);

      fireEvent.click(screen.getByTestId("proactive-whisper-execute"));
      expect(onExecuteProactiveWhisper).toHaveBeenCalledWith(whisper);

      fireEvent.click(screen.getByTestId("proactive-whisper-dismiss"));
      expect(onDismissProactiveWhisper).toHaveBeenCalledWith(whisper);

      fireEvent.click(screen.getByTestId("pure-ephemeral-open-btn"));
      expect(onOpenEphemeralResult).toHaveBeenCalledWith(completedTask);

      fireEvent.click(screen.getByTestId("pure-ephemeral-dismiss-btn"));
      expect(onDismissEphemeralResult).toHaveBeenCalledWith(completedTask.id);
    });

    it("renders 微界面 button on completed workspace task cards", () => {
      const onOpenEphemeralResult = vi.fn();
      const recentIso = new Date().toISOString();
      const completedTask = makeTask({
        id: "t-ws-done",
        threadId: "thread-ws-done",
        title: "周报整理",
        status: "completed",
        displayStatus: "completed",
        summary: "| 模块 | 进展 |\n| --- | --- |\n| 桌面端 | 已发布 |",
        updatedAt: recentIso,
        completedAt: recentIso,
      });

      renderSurface({
        initialMode: "workspace",
        tasks: [completedTask],
        onOpenEphemeralResult,
      });

      const btn = screen.getByTestId("open-ephemeral-result");
      expect(btn).toHaveTextContent("微界面");
      fireEvent.click(btn);
      expect(onOpenEphemeralResult).toHaveBeenCalledWith(completedTask);
    });

    it("renders circular agent avatars with fallback and suppresses background composer when foreground windows are open", () => {
      const agentsWithAvatars: DesktopAgentOption[] = [
        {
          id: "eve",
          name: "Eve",
          avatarUrl: "https://cdn.example.invalid/eve.png",
          description:
            "个人中枢秘书，协助梳理每日任务、整理会话纪要并在需要时协调团队成员处理重点事项。",
        },
        {
          id: "kane",
          name: "Kane",
          description: "代码研发专家",
        },
      ];

      const { rerender } = render(
        <I18nProvider initialLocale="zh-CN" initialTranslations={zhCN}>
          <IntentDesktopSurface
            mode="workspace"
            suppressBackgroundSurface={false}
            agents={agentsWithAvatars}
            tasks={[
              makeTask({
                id: "bg-task-1",
                title: "背景任务卡",
                status: "running",
                displayStatus: "running",
              }),
            ]}
          >
            <div data-testid="foreground-window-child">前置工作台</div>
          </IntentDesktopSurface>
        </I18nProvider>,
      );

      const trigger = screen.getByTestId("agent-selector-trigger");
      const triggerImg = trigger.querySelector("img");
      expect(triggerImg).not.toBeNull();
      expect(triggerImg).toHaveAttribute(
        "src",
        "https://cdn.example.invalid/eve.png",
      );

      fireEvent.click(trigger);
      const menu = screen.getByRole("menu", { name: "Agent 选择菜单" });
      const descEl = within(menu).getByText(/个人中枢秘书/);
      expect(descEl).toHaveClass("line-clamp-2");
      expect(descEl).not.toHaveClass("block");

      // Error on avatar image cleanly falls back without crashing
      if (triggerImg) fireEvent.error(triggerImg);

      // Now turn on foreground-window suppression and ensure composer/cards recede while children stay live
      rerender(
        <I18nProvider initialLocale="zh-CN" initialTranslations={zhCN}>
          <IntentDesktopSurface
            mode="workspace"
            suppressBackgroundSurface={true}
            agents={agentsWithAvatars}
            tasks={[
              makeTask({
                id: "bg-task-1",
                title: "背景任务卡",
                status: "running",
                displayStatus: "running",
              }),
            ]}
          >
            <div data-testid="foreground-window-child">前置工作台</div>
          </IntentDesktopSurface>
        </I18nProvider>,
      );

      expect(
        screen.getByTestId("foreground-window-child"),
      ).toBeInTheDocument();
      const floatingComposerWrap = document
        .querySelector("[data-intent-composer]")
        ?.closest('[aria-hidden="true"]');
      expect(floatingComposerWrap).not.toBeNull();
      expect(
        screen.queryByRole("menu", { name: "Agent 选择菜单" }),
      ).toBeNull();
    });

    it("deduplicates Pure mode whisper/suggestions during failed-task pulse and executes slash office commands", () => {
      const onQuickOfficeLayout = vi.fn();
      const failedTask = makeTask({
        id: "t-fail-1",
        title: "排查依赖安装错误",
        status: "failed",
        displayStatus: "failed",
        updatedAt: new Date().toISOString(),
      });
      renderSurface({
        initialMode: "pure",
        tasks: [failedTask],
        proactiveWhisper: {
          id: "storage-health:warn",
          category: "storage",
          eyebrow: "主动感知 · 存储健康",
          title: "磁盘已用 80%",
          detail: "先按安全策略体检并列清单",
          actionLabel: "生成清理清单",
          preparedPrompt: "清理磁盘",
        },
        suggestions: [
          {
            label: "排查 2 个失败任务",
            prompt: "排查失败任务",
            icon: { icon: "checklist", tone: "rose" },
          },
          {
            label: "整理下载文件夹",
            prompt: "整理下载文件夹",
            icon: { icon: "folder", tone: "blue" },
          },
        ],
        onQuickOfficeLayout,
      });

      // Pure live pulse stays visible; bottom whisper is suppressed to avoid sandwiching the composer
      expect(screen.getByTestId("pure-live-pulse")).toBeInTheDocument();
      expect(screen.queryByTestId("proactive-ambient-whisper")).toBeNull();
      // Duplicate failed-task suggestion pill is filtered out while unrelated suggestion stays
      expect(screen.queryByText("排查 2 个失败任务")).toBeNull();
      expect(screen.getByText("整理下载文件夹")).toBeInTheDocument();

      // Quick coding pill in pure footer works
      fireEvent.click(screen.getByTestId("pure-quick-coding-btn"));
      expect(onQuickOfficeLayout).toHaveBeenCalledWith("coding");

      // Slash office command popover and plain Enter dispatch
      const input = screen.getByTestId("desktop-intent-input");
      fireEvent.change(input, { target: { value: "/focus" } });
      expect(screen.getByTestId("intent-slash-commands")).toBeInTheDocument();
      fireEvent.keyDown(input, { key: "Enter" });
      expect(onQuickOfficeLayout).toHaveBeenLastCalledWith("focus");
    });

    it("renders AmbientContextRack, ConcurrentOrchestrationStrip lanes, and companion text drop", () => {
      const onRequestApprovalDecision = vi.fn();
      const onOpenTaskSpace = vi.fn();
      const onExecuteProactiveWhisper = vi.fn();
      const waitingTask = makeTask({
        id: "t-wait-1",
        title: "归档财务目录",
        status: "waiting_approval",
        displayStatus: "waiting_approval",
        approval: {
          required: true,
          version: "v1",
          tool: "files",
          action: "files.organize.apply",
          reason: "需要批准移动 3 个文件",
        },
      });
      const runningTask = makeTask({
        id: "t-run-2",
        title: "巡检存储健康",
        status: "running",
        displayStatus: "running",
        progressPercent: 45,
        changeProvider: "echo-os.files",
      });

      const { rerender } = renderSurface({
        initialMode: "workspace",
        tasks: [waitingTask, runningTask],
        stagedHubCount: 2,
        onOpenSuperHub: vi.fn(),
        onRequestApprovalDecision,
        onOpenTaskSpace,
      });

      expect(
        screen.getByTestId("concurrent-orchestration-strip"),
      ).toHaveTextContent("待审批 1");
      expect(
        screen.getByTestId("concurrent-orchestration-strip"),
      ).toHaveTextContent("运行中 1");
      expect(
        screen.getByTestId("concurrent-orchestration-lanes"),
      ).toBeInTheDocument();
      expect(screen.getByTestId("task-card-changes-btn")).toBeInTheDocument();

      fireEvent.click(screen.getByTestId("task-card-changes-btn"));
      expect(onOpenTaskSpace).toHaveBeenCalledWith("t-run-2");

      const lane = screen.getByTestId("orchestration-lane-t-wait-1");
      fireEvent.click(lane.querySelector("button")!);
      expect(onRequestApprovalDecision).toHaveBeenCalledWith(waitingTask, true);

      rerender(
        <IntentDesktopSurface
          initialMode="pure"
          tasks={[]}
          agents={AGENTS}
          ambientContextCards={[
            {
              id: "superhub:2:notes",
              category: "superhub",
              priority: 65,
              eyebrow: "情境自驱 · 超级中转站",
              title: "中转站有 2 项待处理暂存",
              detail: "notes.md",
              preparedPrompt: "汇总 notes.md",
              actionLabel: "打包交由 Echo",
            },
          ]}
          onExecuteProactiveWhisper={onExecuteProactiveWhisper}
        />,
      );

      expect(screen.getByTestId("ambient-context-rack")).toBeInTheDocument();
      fireEvent.click(screen.getByTestId("ambient-card-action-superhub"));
      expect(onExecuteProactiveWhisper).toHaveBeenCalledOnce();

      act(() => {
        window.dispatchEvent(
          new CustomEvent("echo:companion-text-drop", {
            detail: { text: "https://example.com/spec", claimed: false },
          }),
        );
      });
      expect(screen.getByTestId("desktop-intent-input")).toHaveValue(
        "https://example.com/spec",
      );
    });
  });
});
