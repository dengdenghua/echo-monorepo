import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Message } from "@/core/api/types";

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
  afterEach(() => vi.unstubAllGlobals());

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
    expect(screen.getByTestId("message-actions")).toHaveClass("opacity-75");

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
    expect(screen.getByTestId("message-actions")).toHaveClass("opacity-0");
  });
});
