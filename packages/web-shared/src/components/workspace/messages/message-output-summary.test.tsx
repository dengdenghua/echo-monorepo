import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AIMessage, Message } from "@/core/api/types";
import { eventBus } from "@/core/events/event-bus";
import { renderWithProviders } from "@/test/harness";

import { AGENT_WORKBENCH_OPEN_EVENT } from "../agent-workbench-events";
import { MessageOutputSummary } from "./message-output-summary";
import {
  mockThread,
  verificationTurnMessages,
} from "./message-output-summary.test-helpers";

const selectArtifact = vi.fn();
const setArtifactsOpen = vi.fn();

vi.mock("../artifacts", () => ({
  useArtifacts: () => ({
    setOpen: setArtifactsOpen,
    autoOpen: false,
    autoSelect: false,
    selectedArtifact: null,
    select: selectArtifact,
  }),
}));

vi.mock("@/core/settings", () => ({
  useLocalSettings: () => [
    {
      display: {
        chat_font_size: "medium",
      },
    },
    vi.fn(),
  ],
}));

describe("MessageOutputSummary", () => {
  beforeEach(() => {
    selectArtifact.mockClear();
    setArtifactsOpen.mockClear();
    vi.unstubAllGlobals();
  });

  it("renders generated artifacts and opens the artifact panel", () => {
    const message: AIMessage = {
      id: "ai-1",
      type: "ai",
      content: "Done",
      tool_calls: [
        {
          id: "artifact-1",
          name: "artifact",
          args: {
            path: "reports/README.md",
            title: "README.md",
            kind: "Markdown",
          },
        },
      ],
    };

    renderWithProviders(<MessageOutputSummary messages={[message]} />, {
      locale: "zh-CN",
    });

    fireEvent.click(screen.getByText("README.md"));

    expect(screen.getByText("产物汇总")).toBeInTheDocument();
    expect(screen.getByText("Markdown")).toBeInTheDocument();
    expect(selectArtifact).toHaveBeenCalledWith("reports/README.md");
    expect(setArtifactsOpen).toHaveBeenCalledWith(true);
  });

  it("opens an absolute workspace report through the scoped preview endpoint", () => {
    const message: AIMessage = {
      id: "ai-1",
      type: "ai",
      content: "Done",
      tool_calls: [
        {
          id: "artifact-1",
          name: "artifact",
          args: {
            path: "/tmp/data/workspaces/thread-1/output/final/nas-report.md",
            title: "nas-report.md",
          },
        },
      ],
    };

    renderWithProviders(
      <MessageOutputSummary messages={[message]} threadId="thread-1" />,
      { locale: "zh-CN" },
    );

    fireEvent.click(screen.getByText("nas-report.md"));

    expect(selectArtifact).toHaveBeenCalledWith(
      "workspace-output:final:nas-report.md",
    );
  });

  it("delegates artifact navigation to the host workbench when provided", () => {
    const onOpenArtifact = vi.fn();
    const message: AIMessage = {
      id: "ai-workbench-artifact",
      type: "ai",
      content: "Done",
      tool_calls: [
        {
          id: "artifact-workbench-1",
          name: "artifact",
          args: { path: "output/final/report.md", title: "report.md" },
        },
      ],
    };

    renderWithProviders(
      <MessageOutputSummary
        messages={[message]}
        threadId="thread-1"
        onOpenArtifact={onOpenArtifact}
      />,
      { locale: "zh-CN" },
    );

    fireEvent.click(screen.getByText("report.md"));

    expect(onOpenArtifact).toHaveBeenCalledWith("output/final/report.md");
    expect(setArtifactsOpen).not.toHaveBeenCalled();
  });

  it("delegates failed-task retry so the host can preserve project context", () => {
    const onRetryTask = vi.fn();
    const human: Message = {
      id: "user-retry",
      type: "human",
      content: "分析该项目",
    };

    renderWithProviders(
      <MessageOutputSummary
        messages={[human]}
        failure={{
          message: "任务失败",
          detail: "redaction changed journal ownership scope",
          kind: "error",
        }}
        onRetryTask={onRetryTask}
      />,
      { locale: "zh-CN" },
    );

    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    expect(onRetryTask).toHaveBeenCalledWith("分析该项目");
    expect(window.location.hash).toBe("");
  });

  it("opens model settings instead of blindly retrying an auth failure", () => {
    const onRetryTask = vi.fn();
    const openSettings = vi.fn();
    const unsubscribe = eventBus.on("ui:open-settings", openSettings);
    const human: Message = {
      id: "user-auth-retry",
      type: "human",
      content: "继续任务",
    };

    renderWithProviders(
      <MessageOutputSummary
        messages={[human]}
        failure={{
          message: "模型登录已失效",
          detail: "credential refresh failed",
          kind: "auth",
        }}
        onRetryTask={onRetryTask}
      />,
      { locale: "zh-CN" },
    );

    fireEvent.click(screen.getByRole("button", { name: "打开模型设置" }));

    expect(onRetryTask).not.toHaveBeenCalled();
    expect(openSettings).toHaveBeenCalledTimes(1);
    expect(openSettings).toHaveBeenCalledWith({ tab: "models" });
    unsubscribe();
  });

  it("offers model configuration for a structured preflight block and retains same-task retry", () => {
    const resume = vi.fn();
    const settings = vi.fn();
    const unsubscribe = eventBus.on("ui:open-settings", settings);
    try {
      renderWithProviders(<MessageOutputSummary messages={[
        { id: "request", type: "human", content: "继续审计项目" },
        { id: "blocked", type: "ai", content: "", additional_kwargs: { error: { info: {
          code: "execution_unavailable", engine: "codex", reason: "account_required", disposition: "blocked_on_user",
        } } } },
      ]} failure={{ kind: "blocked", message: "账户未配置", detail: "account_required" }} onRetryTask={resume} />,
      { locale: "zh-CN" });
      fireEvent.click(screen.getByRole("button", { name: "打开模型设置" }));
      expect(settings).toHaveBeenCalledExactlyOnceWith({ tab: "models" });
      expect(resume).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "重试", exact: true }));
      expect(resume).toHaveBeenCalledExactlyOnceWith("继续审计项目");
    } finally { unsubscribe(); }
  });

  it("offers both model switching and retry for a rate limit", () => {
    const onRetryTask = vi.fn();
    const openSettings = vi.fn();
    const unsubscribe = eventBus.on("ui:open-settings", openSettings);
    const human: Message = {
      id: "user-rate-limit",
      type: "human",
      content: "审计项目",
    };

    renderWithProviders(
      <MessageOutputSummary
        messages={[human]}
        failure={{
          message: "模型暂时限流",
          detail: "http_429",
          kind: "rate-limit",
        }}
        onRetryTask={onRetryTask}
      />,
      { locale: "zh-CN" },
    );

    fireEvent.click(screen.getByRole("button", { name: "打开模型设置" }));
    expect(openSettings).toHaveBeenCalledWith({ tab: "models" });

    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onRetryTask).toHaveBeenCalledWith("审计项目");
    unsubscribe();
  });

  it("retries the original objective when the failed turn is punctuation-only", () => {
    const onRetryTask = vi.fn();
    const original: Message = {
      id: "user-original",
      type: "human",
      content: "调研 Eight Sleep 的专利诉讼",
    };
    const nudge: Message = {
      id: "user-nudge",
      type: "human",
      content: "？？",
    };

    renderWithProviders(
      <MessageOutputSummary
        messages={[]}
        turnMessages={[nudge]}
        retryContextMessages={[original, nudge]}
        failure={{ message: "任务中断", kind: "error" }}
        onRetryTask={onRetryTask}
      />,
      { locale: "zh-CN" },
    );

    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    expect(onRetryTask).toHaveBeenCalledWith("调研 Eight Sleep 的专利诉讼");
  });

  it("renders file changes as a reviewable completed change set", () => {
    const message: AIMessage = {
      id: "ai-1",
      type: "ai",
      content: "Done",
      tool_calls: [
        {
          id: "artifact-1",
          name: "artifact",
          args: {
            path: "workspace-output:final:nas_market_research_plan.md",
            title: "nas_market_research_plan.md",
            kind: "Markdown",
          },
        },
        {
          id: "change-1",
          name: "file_change",
          args: {
            changes: [
              {
                path: "runtime/safety/regeneration/native_llm_replay.py",
                op: "update",
                diff: [
                  "--- a/runtime/safety/regeneration/native_llm_replay.py",
                  "+++ b/runtime/safety/regeneration/native_llm_replay.py",
                  "@@",
                  "-old",
                  "+new",
                  "+another",
                ].join("\n"),
              },
            ],
          },
        },
      ],
    };

    renderWithProviders(<MessageOutputSummary messages={[message]} />, {
      locale: "zh-CN",
    });

    const opened: CustomEvent[] = [];
    const handleOpen = (event: Event) => opened.push(event as CustomEvent);
    window.addEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);

    expect(screen.getByText("已完成改动")).toBeInTheDocument();
    expect(screen.getByText("已编辑 1 个文件")).toBeInTheDocument();
    expect(screen.queryByText("任务产物")).not.toBeInTheDocument();
    const changeSet = screen.getByRole("region", {
      name: "文件变更汇总",
    });
    expect(changeSet).toHaveAttribute("data-testid", "output-change-set");
    expect(changeSet.className).toMatch(/\brounded-xl\b/);
    expect(changeSet.className).toMatch(/\bborder\b/);
    expect(
      screen.getByText("runtime/safety/regeneration/native_llm_replay.py"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("+2 -1")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "文件变更汇总" })[0]);

    expect(opened.at(-1)?.detail).toEqual({ tab: "diff" });
    window.removeEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);
  });

  it("does not multiply replayed file-change totals", () => {
    const repeatedCall = {
      id: "change-replayed",
      name: "file_change",
      args: {
        changes: [
          {
            path: "tests/appliance/test_docker_proxy.py",
            op: "update",
            diff: ["@@", "-old", "+new"].join("\n"),
          },
        ],
      },
    };
    const messages: AIMessage[] = [
      { id: "ai-live", type: "ai", content: "", tool_calls: [repeatedCall] },
      {
        id: "ai-replay",
        type: "ai",
        content: "",
        tool_calls: [{ ...repeatedCall, id: "change-reconstructed" }],
      },
    ];

    renderWithProviders(<MessageOutputSummary messages={messages} />, {
      locale: "zh-CN",
    });

    expect(screen.getByLabelText("+1 -1")).toBeInTheDocument();
    expect(screen.queryByLabelText("+2 -2")).not.toBeInTheDocument();
  });

  it("puts the hunk disclosure at the end of the file row", () => {
    const message: AIMessage = {
      id: "ai-hunks",
      type: "ai",
      content: "Done",
      tool_calls: [
        {
          id: "change-hunks",
          name: "file_change",
          args: {
            changes: [
              {
                path: "runtime/app.py",
                op: "update",
                diff: ["@@", "-old", "+new"].join("\n"),
                hunks: [
                  {
                    id: "hunk-1",
                    oldStart: 1,
                    oldLines: 1,
                    newStart: 1,
                    newLines: 1,
                    body: "-old\n+new",
                  },
                ],
              },
            ],
          },
        },
      ],
    };

    renderWithProviders(<MessageOutputSummary messages={[message]} />, {
      locale: "zh-CN",
    });

    // 展开箭头在行尾，不在文件名前面：文件名才是扫读目标。
    const path = screen.getByText("runtime/app.py");
    const toggle = screen
      .getByRole("region", { name: "文件变更汇总" })
      .querySelector("button[aria-expanded]");
    expect(toggle).not.toBeNull();
    expect(
      path.compareDocumentPosition(toggle!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("labels newly created files as generated artifacts", () => {
    const message: AIMessage = {
      id: "ai-1",
      type: "ai",
      content: "Done",
      tool_calls: [
        {
          id: "change-1",
          name: "file_change",
          args: {
            changes: [
              {
                path: "data/workspaces/thread-1/output/final/nas_market_research_plan.md",
                op: "create",
                diff: [
                  "--- /dev/null",
                  "+++ b/data/workspaces/thread-1/output/final/nas_market_research_plan.md",
                  "@@ -0,0 +1,2 @@",
                  "+# NAS市场调研计划",
                  "+正文",
                ].join("\n"),
              },
            ],
          },
        },
      ],
    };

    renderWithProviders(
      <MessageOutputSummary messages={[message]} threadId="thread-1" />,
      { locale: "zh-CN" },
    );

    expect(
      screen.queryByText(/任务完成 · 已生成 1 个产物/),
    ).not.toBeInTheDocument();
    expect(screen.getByText("已完成改动")).toBeInTheDocument();
    expect(screen.getByText("已生成 1 个产物")).toBeInTheDocument();
    expect(screen.queryByText("已编辑 1 个文件")).not.toBeInTheDocument();
    expect(screen.queryByText("新建")).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        "data/workspaces/thread-1/output/final/nas_market_research_plan.md",
      ),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText("nas_market_research_plan.md")).toHaveLength(1);
    expect(
      screen.queryByRole("button", { name: "接受" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /撤销/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("审核交给")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("nas_market_research_plan.md"));

    expect(selectArtifact).toHaveBeenCalledWith(
      "workspace-output:final:nas_market_research_plan.md",
    );
    expect(setArtifactsOpen).toHaveBeenCalledWith(true);
    expect(
      screen.queryByRole("button", { name: "查看过程" }),
    ).not.toBeInTheDocument();
  });

  it("keeps review controls out of the completed change set", () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
      statusText: "OK",
    });
    vi.stubGlobal("fetch", fetchMock);
    const message: AIMessage = {
      id: "ai-1",
      type: "ai",
      content: "Done",
      tool_calls: [
        {
          id: "change-1",
          name: "file_change",
          args: {
            changes: [
              {
                path: "runtime/generated/report.md",
                op: "create",
                diff: [
                  "--- /dev/null",
                  "+++ b/runtime/generated/report.md",
                  "@@ -0,0 +1 @@",
                  "+# Report",
                ].join("\n"),
              },
            ],
          },
        },
      ],
    };

    renderWithProviders(
      <MessageOutputSummary
        auditNotice="需要先审核这次产物变更"
        messages={[message]}
        threadId="thread-1"
      />,
      { locale: "zh-CN" },
    );

    expect(
      screen.queryByText("需要先审核这次产物变更"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("任务产物")).not.toBeInTheDocument();
    expect(screen.getByText("已完成改动")).toBeInTheDocument();
    expect(screen.getByText("已编辑 1 个文件")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /撤销/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("审核交给")).not.toBeInTheDocument();
    expect(screen.getByText("runtime/generated/report.md")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("scans the turn slice for verifications without a duplicate task action", () => {
    const { human, verificationAi, verificationResult, finalAnswer } =
      verificationTurnMessages();

    renderWithProviders(
      <MessageOutputSummary
        messages={[finalAnswer]}
        turnMessages={[human, verificationAi, verificationResult, finalAnswer]}
      />,
      { locale: "zh-CN" },
    );

    expect(screen.getByText("验证")).toBeInTheDocument();
    expect(screen.getByText("测试通过")).toBeInTheDocument();
    expect(screen.getByText("通过")).toBeInTheDocument();
    expect(screen.getByText(/任务完成.*验证 1\/1/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /做同款/ }),
    ).not.toBeInTheDocument();
  });
});

