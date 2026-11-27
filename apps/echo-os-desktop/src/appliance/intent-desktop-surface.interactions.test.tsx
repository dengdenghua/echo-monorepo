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


describe("IntentDesktopSurface voice, shortcuts, and pure mode", () => {
  beforeEach(() => {
    localStorage.clear();
    clearCompanionFiles();
    authState.actor = "anonymous";
    vi.clearAllMocks();
  });

  describe("surface interactions", () => {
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
  });
});
