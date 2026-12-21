import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { liveCompanionCopy } from "@/core/i18n/locales/live-companion";
import {
  clearCompanionFiles,
  enqueueCompanionFiles,
} from "@/components/companion/companion-file-queue";
import {
  makeTask,
  renderSurface,
  WAITING,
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
describe("IntentDesktopSurface · composer, HMAF route & pure-mode pulse", () => {
  beforeEach(() => {
    localStorage.clear();
    clearCompanionFiles();
    authState.actor = "anonymous";
    vi.clearAllMocks();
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
          liveCompanionCopy("zh-CN").micPermission,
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

    it("dispatches autoStart Skydive Mini event from the live voice orb and swaps focus on input", () => {
      const events: CustomEvent[] = [];
      const listener = (event: Event) => {
        events.push(event as CustomEvent);
      };
      window.addEventListener("echo:open-skydive-mini", listener);
      try {
        renderSurface({ tasks: [] });
        const orb = screen.getByTestId("intent-live-voice-orb");
        expect(orb.className).toContain("bg-foreground");

        fireEvent.click(orb);
        expect(events).toHaveLength(1);
        expect(events[0]?.detail).toEqual({ autoStart: true });

        fireEvent.change(screen.getByTestId("desktop-intent-input"), {
          target: { value: "整理今天的文件" },
        });
        expect(orb.className).not.toContain("bg-foreground");
        expect(screen.getByRole("button", { name: "提交意图" })).toBeEnabled();
      } finally {
        window.removeEventListener("echo:open-skydive-mini", listener);
      }
    });

  });
});
