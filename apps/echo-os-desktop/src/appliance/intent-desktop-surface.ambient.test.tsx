import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  IntentDesktopSurface,
  type DesktopAgentOption,
} from "./intent-desktop-surface";
import { clearCompanionFiles } from "@/components/companion/companion-file-queue";
import { I18nProvider } from "@/core/i18n/context";
import { zhCN } from "@/core/i18n/locales/zh-CN";
import {
  AGENTS,
  makeTask,
  render,
  renderSurface,
} from "./intent-desktop-surface.test-helpers";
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
describe("IntentDesktopSurface · HITL & Proactive Ambient OS", () => {
  beforeEach(() => {
    localStorage.clear();
    clearCompanionFiles();
    authState.actor = "anonymous";
    vi.clearAllMocks();
  });

  describe("Next-generation Intent-First & Proactive Ambient OS", () => {
    it("allows Human-in-the-Loop toggling of planned steps and appends steering preference on dispatch", async () => {
      const onDispatchIntent = vi.fn(async () => true);
      renderSurface({
        initialMode: "pure",
        onDispatchIntent,
      });

      const input = screen.getByTestId(
        "desktop-intent-input",
      ) as HTMLInputElement;
      fireEvent.change(input, {
        target: { value: "打开 https://example.com 比价" },
      });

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

      const summary = screen.getByRole("button", { name: whisper.title });
      const proposal = screen.getByTestId("proactive-ambient-whisper");
      expect(proposal).not.toBeVisible();
      fireEvent.click(summary);
      expect(proposal).toBeVisible();
      fireEvent.keyDown(screen.getByTestId("proactive-whisper-edit"), {
        key: "Escape",
      });
      expect(proposal).not.toBeVisible();
      expect(summary).toHaveFocus();
      fireEvent.click(summary);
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

    it("keeps service alerts and their actions visible without opening the routine insights", () => {
      const onExecuteProactiveWhisper = vi.fn();
      const alert = {
        id: "health:1",
        category: "health" as const,
        priority: 90,
        eyebrow: "服务诊断",
        title: "检测到一项系统服务健康告警",
        detail: "请检查服务状态",
        preparedPrompt: "核查服务状态",
        actionLabel: "检查状态",
      };
      renderSurface({
        initialMode: "pure",
        tasks: [],
        proactiveWhisper: alert,
        onExecuteProactiveWhisper,
      });
      const proposal = screen.getByTestId("proactive-ambient-whisper");
      expect(proposal).toBeVisible();
      const execute = within(proposal).getByRole("button", {
        name: "检查状态",
      });
      expect(execute).toBeVisible();
      fireEvent.click(execute);
      expect(onExecuteProactiveWhisper).toHaveBeenCalledWith(alert);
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

      expect(screen.getByTestId("foreground-window-child")).toBeInTheDocument();
      const floatingComposerWrap = document
        .querySelector("[data-intent-composer]")
        ?.closest('[aria-hidden="true"]');
      expect(floatingComposerWrap).not.toBeNull();
      expect(screen.queryByRole("menu", { name: "Agent 选择菜单" })).toBeNull();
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

      fireEvent.click(screen.getByRole("button", { name: "更多工具与设置" }));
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
