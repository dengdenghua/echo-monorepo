import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { AIMessage, Message, ToolMessage } from "@/core/api/types";
import { eventBus } from "@/core/events/event-bus";
import { renderWithProviders } from "@/test/harness";

import { MessageOutputSummary } from "./message-output-summary";
import {
  mockThread,
  renderMessageList,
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

describe("MessageList receipt wiring", () => {
  it("renders the verification list without a make-similar action", () => {
    const { human, verificationAi, verificationResult, finalAnswer } =
      verificationTurnMessages();
    const thread = mockThread({
      messages: [human, verificationAi, verificationResult, finalAnswer],
    });

    renderMessageList(thread);

    expect(screen.getByText("测试通过")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /做同款/ }),
    ).not.toBeInTheDocument();
  });

  it("keeps unknown verification tool names and protocol details out of receipts", () => {
    const human: Message = {
      id: "user-1",
      type: "human",
      content: "验证一下",
    };
    const verificationAi: AIMessage = {
      id: "ai-tools",
      type: "ai",
      content: "",
      tool_calls: [{ id: "verify-1", name: "verify_contract_case", args: {} }],
    };
    const verificationResult: ToolMessage = {
      id: "tool-verify-1",
      type: "tool",
      content: JSON.stringify({
        success: false,
        error:
          "Action: read_file\n失败原因：token=super-secret\nObservation: exec_shell returned 1",
      }),
      tool_call_id: "verify-1",
      status: "error",
    };
    renderWithProviders(
      <MessageOutputSummary
        messages={[human, verificationAi, verificationResult]}
      />,
      { locale: "zh-CN" },
    );

    expect(screen.getAllByText("验证").length).toBeGreaterThan(0);
    expect(screen.queryByText("verify_contract_case")).not.toBeInTheDocument();
    expect(
      screen.queryByText(/read_file|Observation|super-secret/i),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/失败原因：token=«redacted»/)).toBeInTheDocument();
    expect(screen.queryByText(/operation returned 1/i)).not.toBeInTheDocument();
  });
});

describe("MessageList failure visibility", () => {
  it("does not duplicate a visible empty-output assistant error with a failure receipt", () => {
    const messages: Message[] = [
      { id: "user-1", type: "human", content: "你好" },
      {
        id: "assistant-1",
        type: "ai",
        content:
          "出错了：模型执行结束但没有返回任何可见输出。请重试，或切换到其他可用模型后再试。",
      },
    ];
    const thread = mockThread({
      messages,
      error: new Error(
        "模型执行结束但没有返回任何可见输出。请重试，或切换到其他可用模型后再试。",
      ),
    });

    renderMessageList(thread);

    expect(
      screen.getByText(/模型执行结束但没有返回任何可见输出/),
    ).toBeInTheDocument();
    expect(screen.queryByText("任务未完成")).not.toBeInTheDocument();
    expect(screen.queryByText("失败原因")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("falls back to the error banner when the failed turn ends in a processing group", () => {
    const onRetryTask = vi.fn();
    const messages: Message[] = [
      { id: "user-1", type: "human", content: "first request" },
      { id: "assistant-1", type: "ai", content: "Earlier assistant answer." },
      { id: "user-2", type: "human", content: "second request" },
      {
        id: "assistant-2",
        type: "ai",
        content: "",
        tool_calls: [{ id: "tc-1", name: "web_search", args: { query: "q" } }],
      } as AIMessage,
    ];
    const thread = mockThread({
      messages,
      error: new Error("beak step 3 failed"),
    });

    renderMessageList(thread, "en-US", onRetryTask);

    const banner = screen.getByRole("alert");
    expect(banner).toHaveTextContent(
      "This turn stopped before finishing. Continue the chat or retry.",
    );
    expect(banner).not.toHaveTextContent("beak step 3 failed");

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetryTask).toHaveBeenCalledWith("second request");
  });

  it("offers retry from the fallback banner after a network interruption", () => {
    const onRetryTask = vi.fn();
    const messages: Message[] = [
      { id: "user-network", type: "human", content: "继续审计项目" },
      {
        id: "assistant-network",
        type: "ai",
        content: "",
        tool_calls: [
          { id: "tc-network", name: "web_search", args: { query: "q" } },
        ],
      } as AIMessage,
    ];
    const thread = mockThread({
      messages,
      error: new Error("websocket closed (1006)"),
    });

    renderMessageList(thread, "zh-CN", onRetryTask);

    const banner = screen.getByRole("alert");
    expect(banner).toHaveTextContent("模型连接中断");
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onRetryTask).toHaveBeenCalledWith("继续审计项目");
  });

  it("keeps a failed attachment send on its lossless message retry path", () => {
    const onRetryTask = vi.fn();
    const messages: Message[] = [
      {
        id: "user-upload-failed",
        type: "human",
        content: "分析这个附件",
        additional_kwargs: {
          delivery_state: "failed",
          delivery_error: "upload failed",
        },
      },
    ];

    renderMessageList(
      mockThread({ messages, error: new Error("upload failed") }),
      "zh-CN",
      onRetryTask,
    );

    const retryButtons = screen.getAllByRole("button", { name: "重试" });
    expect(retryButtons).toHaveLength(1);
    expect(retryButtons[0]).toHaveAttribute(
      "data-testid",
      "retry-pending-message",
    );
    fireEvent.click(retryButtons[0]!);
    expect(onRetryTask).not.toHaveBeenCalled();
  });

  it("shows a structured terminal handoff instead of replacing it with a generic failure", () => {
    const handoff =
      "最终汇总超过了单轮时限。已完成的工具结果仍保留；点击继续可从当前进度重新收敛。";
    const messages: Message[] = [
      { id: "user-1", type: "human", content: "继续完成分析" },
      {
        id: "failed-handoff",
        type: "ai",
        content: "",
        additional_kwargs: {
          response_state: "failed",
          error: {
            message: handoff,
            info: { code: "model_stall", disposition: "failed" },
          },
        },
      },
    ];

    renderMessageList(mockThread({ messages }));

    const receipt = screen.getByText(handoff);
    expect(receipt).toBeInTheDocument();
    expect(receipt.className).not.toContain("truncate");
    expect(receipt.className).toContain("whitespace-pre-wrap");
    expect(
      screen.queryByText("本轮任务未完成。可继续发送消息或重试。"),
    ).not.toBeInTheDocument();
  });

  it("never shows a live activity pulse beside an authoritative failure", () => {
    const messages: Message[] = [
      { id: "user-1", type: "human", content: "调研一个细分赛道" },
      {
        id: "assistant-tools",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "search-1",
            name: "web_search",
            args: { query: "personalized nutrition market" },
          },
        ],
      } as AIMessage,
    ];

    renderMessageList(
      mockThread({
        messages,
        isLoading: true,
        error: new Error("provider stopped before final answer"),
      }),
      "en-US",
    );

    expect(
      screen.queryByTestId("conversation-activity-pulse"),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("log")).toHaveAttribute("aria-busy", "false");
  });

  it("does not contradict a settled answer with a stale generic thread error", () => {
    const messages: Message[] = [
      { id: "user-1", type: "human", content: "调研一个细分赛道" },
      {
        id: "assistant-final",
        type: "ai",
        content: "赛道分析已经完成，下面是机会点、竞争格局和风险。",
      },
    ];

    renderMessageList(
      mockThread({
        messages,
        error: new Error("provider connection closed after completion"),
      }),
    );

    expect(
      screen.getByText("赛道分析已经完成，下面是机会点、竞争格局和风险。"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("任务未完成")).not.toBeInTheDocument();
  });

  it.each([
    ["zh-CN", "临时运行目录清理被安全检查拦截：目录路径或标记不符合预期。"],
    ["en-US", "Temporary runtime directory cleanup was blocked by a safety check: the path or marker did not match the expected location."],
  ] as const)("localizes persisted sidecar cleanup failures in %s", (locale, expected) => {
    const messages: Message[] = [
      { id: "user-1", type: "human", content: "Analyze" },
      { id: "failed-cleanup", type: "ai", content: "", additional_kwargs: {
        response_state: "failed",
        error: { message: "refusing to clean outside sidecar state_root: /local/scratch", info: { code: "agent_response_failed" } },
      } },
    ];
    renderMessageList(mockThread({ messages }), locale);
    expect(screen.getByText(expected)).toBeInTheDocument();
    expect(screen.queryByText(/refusing to clean outside/)).not.toBeInTheDocument();
  });

  it("renders historical structured failures as compact receipts with full detail in the workbench", () => {
    const rawDetail = [
      "任务未能完成：内部守卫缺少执行证据。",
      "Code mode cannot finish this implementation task yet: no successful file write/edit execution is recorded.",
    ].join("\n\n");
    const messages: Message[] = [
      { id: "user-1", type: "human", content: "分析代码" },
      {
        id: "failed-1",
        type: "ai",
        content: "",
        additional_kwargs: {
          response_state: "failed",
          error: {
            message: rawDetail,
            info: { code: "agent_response_failed" },
          },
        },
      },
      { id: "user-2", type: "human", content: "继续" },
      { id: "assistant-2", type: "ai", content: "后续任务已经完成。" },
    ];
    renderMessageList(mockThread({ messages }));

    expect(screen.getByText("先前尝试失败，后续已恢复")).toBeInTheDocument();
    expect(
      screen.queryByText(
        "该任务要求修改项目文件，但本轮没有产生有效的文件变更。",
      ),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("任务未完成")).not.toBeInTheDocument();
    expect(
      screen.queryByText(/implementation task yet/),
    ).not.toBeInTheDocument();
    // The "查看过程" button is intentionally not shown on failure — it was
    // borrowed from Kimi's share-case flow but adds no value here. The full
    // detail remains available in the Agent Workbench trace directly.
    expect(
      screen.queryByRole("button", { name: "查看过程" }),
    ).not.toBeInTheDocument();
  });

  it("does not present interrupted drafts as settled answers", () => {
    const messages: Message[] = [
      { id: "user-1", type: "human", content: "继续" },
      {
        id: "interrupted-1",
        type: "ai",
        content: "",
        additional_kwargs: {
          response_state: "interrupted",
          message_kind: "answer",
        },
      },
    ];

    renderMessageList(mockThread({ messages }));

    expect(
      screen.getByText("此回复在生成过程中被中断，可能不完整。"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "好的回复" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "重新生成回复" }),
    ).toBeInTheDocument();
  });

  it("mounts audit actions on the final assistant group when changes live in the processing group", () => {
    const human: Message = {
      id: "user-1",
      type: "human",
      content: "改一下配置",
    };
    // file_change lives on the tool-call message, which grouping puts into
    // the processing group — the plain assistant group only carries the
    // final answer text.
    const changeAi: AIMessage = {
      id: "ai-tools",
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: "change-1",
          name: "file_change",
          args: {
            changes: [
              {
                path: "src/config.ts",
                op: "update",
                diff: [
                  "--- a/src/config.ts",
                  "+++ b/src/config.ts",
                  "@@",
                  "-old",
                  "+new",
                ].join("\n"),
              },
            ],
          },
        },
      ],
    };
    const changeResult: ToolMessage = {
      id: "tool-change-1",
      type: "tool",
      content: "ok",
      tool_call_id: "change-1",
    };
    const finalAnswer: Message = {
      id: "ai-final",
      type: "ai",
      content: "配置已经改好了，请审核。",
    };
    const thread = mockThread({
      messages: [human, changeAi, changeResult, finalAnswer],
      error: new Error(
        "Code changes were produced without a verification step",
      ),
    });

    renderMessageList(thread);

    expect(
      screen.queryByRole("button", { name: /撤销/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("审核交给")).not.toBeInTheDocument();
    // The receipt owns the failure display; the fallback banner stays off.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the raw text when thread.error is a plain string", () => {
    const messages: Message[] = [
      { id: "user-1", type: "human", content: "first request" },
      { id: "assistant-1", type: "ai", content: "Earlier assistant answer." },
      { id: "user-2", type: "human", content: "second request" },
      {
        id: "assistant-2",
        type: "ai",
        content: "",
        tool_calls: [{ id: "tc-1", name: "web_search", args: { query: "q" } }],
      } as AIMessage,
    ];
    const thread = mockThread({
      messages,
      error: "boom exploded" as unknown as Error,
    });

    renderMessageList(thread, "en-US");

    const banner = screen.getByRole("alert");
    expect(banner).toHaveTextContent(
      "This turn stopped before finishing. Continue the chat or retry.",
    );
    expect(banner).not.toHaveTextContent("boom exploded");
    expect(banner).not.toHaveTextContent(/This reply was interrupted/i);
  });
});

it('quota exhaustion offers engine switching without retry',()=>{
 const retry=vi.fn();
 renderWithProviders(<MessageOutputSummary messages={[{id:'quota-user',type:'human',content:'你好'}]} failure={{kind:'quota-exhausted',detail:'usageLimitExceeded',message:'引擎额度已耗尽'}} onRetryTask={retry}/>,{locale:'zh-CN'});
 expect(screen.getByRole('button',{name:'切换引擎'})).toBeTruthy();
 expect(screen.queryByRole('button',{name:'重试'})).toBeNull();
 expect(retry).not.toHaveBeenCalled();
});
it('switch engine prefers inline picker event and falls back to settings',()=>{
 const settingsSpy=vi.fn();
 const inlineSpy=vi.fn((event:Event)=>{event.preventDefault();});
 const offSettings=eventBus.on('ui:open-settings',settingsSpy);
 window.addEventListener('echo:open-inline-engine-picker',inlineSpy);
 renderWithProviders(<MessageOutputSummary messages={[{id:'quota-inline',type:'human',content:'你好'}]} failure={{kind:'quota-exhausted',detail:'usageLimitExceeded',message:'引擎额度已耗尽'}} onRetryTask={vi.fn()}/>,{locale:'zh-CN'});
 fireEvent.click(screen.getByRole('button',{name:'切换引擎'}));
 expect(inlineSpy).toHaveBeenCalledTimes(1);
 expect(settingsSpy).not.toHaveBeenCalled();
 window.removeEventListener('echo:open-inline-engine-picker',inlineSpy);
 fireEvent.click(screen.getByRole('button',{name:'切换引擎'}));
 expect(settingsSpy).toHaveBeenCalledTimes(1);
 expect(settingsSpy).toHaveBeenCalledWith({tab:'models'});
 offSettings();
});
it('raw quota failure renders actual reset time',()=>{
 const detail=JSON.stringify({codexErrorInfo:'usageLimitExceeded',message:'Please try again at Nov 14th, 2026 8:33 AM.'});
 renderMessageList(mockThread({messages:[{id:'quota-raw-user',type:'human',content:'你好'}],error:new Error(detail)}));
 expect(screen.getByText(/Nov 14th, 2026 8:33 AM/)).toBeTruthy();
 expect(screen.getByRole('button',{name:'切换引擎'})).toBeTruthy();
 expect(screen.queryByRole('button',{name:'重试'})).toBeNull();
});

it("clears stale error banner when a same-turn retry produces a settled non-error assistant answer", () => {
  const messages: Message[] = [
    { id: "retry-user", type: "human", content: "派发只读 subagent 巡检" },
    {
      id: "retry-failed-ai",
      type: "ai",
      content: "",
      additional_kwargs: {
        error: {
          message: "turn failed during earlier attempt",
          info: { code: "turn_failed" },
        },
      },
    },
    {
      id: "retry-settled-ai",
      type: "ai",
      content: "已完成只读巡检汇总。",
    },
  ];

  renderMessageList(
    mockThread({
      messages,
      error: new Error("turn failed during earlier attempt"),
    }),
  );

  expect(screen.getByText("已完成只读巡检汇总。")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByText(/turn failed during earlier attempt/)).not.toBeInTheDocument();
});

it("still renders the structured error when an error occurs after an earlier assistant answer", () => {
  const messages: Message[] = [
    { id: "after-user", type: "human", content: "修改并验证" },
    { id: "after-ok-ai", type: "ai", content: "先说明一下上下文。" },
    {
      id: "after-failed-ai",
      type: "ai",
      content: "",
      additional_kwargs: {
        error: {
          message: "Sandbox denied write permission.",
          info: { code: "permission_denied", failure_kind: "environment" },
        },
      },
    },
  ];

  renderMessageList(
    mockThread({
      messages,
      error: new Error("Sandbox denied write permission."),
    }),
  );

  expect(screen.getByText(/Sandbox denied write permission\./)).toBeInTheDocument();
});
