import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createHash, webcrypto } from "node:crypto";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Message } from "@/core/api/types";
import * as playback from "@/hooks/use-streaming-text-buffer";

import { ThreadStreamingContext, ThreadValuesContext } from "./context";
import { MessageListItem } from "./message-list-item";

const renderTracker = vi.hoisted(() => ({
  markdown: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: renderTracker.success, error: renderTracker.error } }));

vi.mock("./markdown-content", () => ({
  MarkdownContent: ({ content }: { content: string }) => {
    renderTracker.markdown(content);
    return null;
  },
}));

vi.mock("@/core/i18n/hooks", () => ({
  useI18n: () => ({
    locale: "en-US",
    t: {
      common: {
        more: "More",
        fileSizeB: "B",
        fileSizeKB: "KB",
        fileSizeMB: "MB",
      },
      conversation: {
        quoteMessage: "Quote",
        goodResponse: "Good response",
        badResponse: "Bad response",
        regenerateResponse: "Regenerate",
        interruptedMessage: "interrupted",
        pausedMessage: "paused",
        cancelledMessage: "cancelled",
      },
      message: {
        attachmentFallback: "attachment",
      },
      clipboard: { copyToClipboard: "Copy", copiedToClipboard: "Copied", failedToCopyToClipboard: "Copy failed" },
    },
  }),
}));

describe("MessageListItem streaming isolation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("withholds the approval until the complete preview is visible in this thread", async () => {
    const partial = "已核对 2 条记录";
    // The final network event may arrive before text animation finishes.
    let draining = true;
    const buffer = playback.useStreamingTextBuffer;
    const spy = vi.spyOn(playback, "useStreamingTextBuffer").mockImplementation((input) => {
      const text = buffer(input);
      return draining ? partial : text;
    });
    const digest = vi.fn(webcrypto.subtle.digest.bind(webcrypto.subtle));
    vi.stubGlobal("crypto", { subtle: { digest } });
    const queryClient = new QueryClient();
    const key = "review." + "0".repeat(64);
    const body =
      "已核对 2 条记录，尚未生成文件。\n\nCedar and Fern\n\n确认后用 WPS 写入新文件夹「demo」。\n\n核对数据和来源后，请在 30 分钟内回复「确认生成文件」。";
    const code = createHash("sha256").update(key + "\n" + body).digest("hex").slice(0, 16);
    const answer = body + " 核对码 `" + code + "`";
    const receipt = {
      thread: "thread-1", answer: "review-1", office: true, key, expires: Date.now() + 60000,
    };
    const renderRow = (content: string, loading: boolean, active: boolean, thread = receipt.thread) => (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <MessageListItem
            threadId={thread}
            message={{
              id: receipt.answer, type: "ai", content,
              additional_kwargs: { research_menu: receipt },
            }}
            isLoading={loading}
            enableClarificationActions={active}
            isLastMessage={active}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const confirm = { name: "确认生成文件" };
    const view = render(renderRow(answer, false, true));
    view.rerender(renderRow(answer, false, true));
    expect(renderTracker.markdown).toHaveBeenLastCalledWith(partial);
    expect(digest).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", confirm)).toBeNull();
    draining = false;
    spy.mockRestore();
    view.rerender(renderRow(answer, false, true));
    expect(renderTracker.markdown).toHaveBeenLastCalledWith(answer);
    expect(await screen.findByRole("button", confirm)).toBeEnabled();
    view.rerender(renderRow(answer, false, false));
    expect(screen.queryByRole("button", confirm)).toBeNull();
    view.rerender(renderRow(answer, false, true, "thread-2"));
    expect(screen.queryByRole("button", confirm)).toBeNull();
    view.rerender(renderRow(answer, true, true));
    expect(screen.queryByRole("button", confirm)).toBeNull();
  });

  it("copies the complete answer through the native clipboard bridge", async () => {
    const writeText = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("echo", { clipboard: { writeText } });
    const queryClient = new QueryClient();
    const text = "中文回答\n\n**保留格式**\n```ts\nconst x = 1;\n```";
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <MessageListItem message={{ id: "copy-answer", type: "ai", content: text, additional_kwargs: {} } as Message} isLoading={false} isLastMessage={false} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(text));
    await waitFor(() => expect(renderTracker.success).toHaveBeenCalledWith("Copied"));
    expect(renderTracker.error).not.toHaveBeenCalled();
  });
  it("does not re-render a historical message when streaming or values contexts change", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const message = {
      id: "history-1",
      type: "ai",
      content: "settled history",
      additional_kwargs: {},
    } as Message;

    const tree = ({
      streamingMessage,
      values,
    }: {
      streamingMessage: Message | null;
      values: Record<string, unknown>;
    }) => (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ThreadStreamingContext.Provider
            value={{
              streamingMessage: streamingMessage as never,
              subgraphStreams: {} as never,
            }}
          >
            <ThreadValuesContext.Provider value={{ values: values as never }}>
              <MessageListItem
                message={message}
                isLoading={false}
                isLastMessage={false}
              />
            </ThreadValuesContext.Provider>
          </ThreadStreamingContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const view = render(tree({ streamingMessage: null, values: {} }));
    expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Regenerate" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("button", { name: "More" }), { key: "Enter" });
    expect(screen.getByRole("menuitem", { name: "Quote" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Regenerate" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    const initialRenderCount = renderTracker.markdown.mock.calls.length;
    expect(initialRenderCount).toBeGreaterThan(0);

    view.rerender(
      tree({
        streamingMessage: {
          id: "active-stream",
          type: "ai",
          content: "next delta",
          additional_kwargs: {},
        } as Message,
        values: {
          execution_plan: {
            plan_id: "unrelated-plan",
            title: "Unrelated",
            steps: [],
          },
        },
      }),
    );

    expect(renderTracker.markdown).toHaveBeenCalledTimes(initialRenderCount);
  });

  it("keeps the latest settled AI action bar calmly visible while older turns stay hover-revealed", () => {
    const queryClient = new QueryClient();
    const settledReply: Message = {
      id: "latest-1",
      type: "ai",
      content: "ready",
      additional_kwargs: {},
    };
    const view = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <MessageListItem
            message={settledReply}
            isLoading={false}
            isLastMessage={true}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("message-actions")).toHaveClass("opacity-85", "pointer-events-auto");

    view.rerender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <MessageListItem
            message={settledReply}
            isLoading={false}
            isLastMessage={false}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("message-actions")).toHaveClass("opacity-0", "pointer-events-none");
  });
});
