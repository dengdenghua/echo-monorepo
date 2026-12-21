// Isolated test view. The only input is a completed, local test turn.
// Capturing a click cannot send it to a project or grant any permission.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { ChatInputBox } from "@/components/workspace/chat-input-box";
import { createRoot } from "react-dom/client";
import { Streamdown } from "streamdown";
import { I18nProvider } from "@/core/i18n/context";
import { zhCN } from "@/core/i18n/locales";
import { CitationLink } from "@/components/workspace/citations/citation-link";
import { MarkdownTable } from "@/components/workspace/messages/markdown-table";
import { ResearchChoiceCard } from "@/components/workspace/messages/research-choice-card";
import { conversationToAgentThreadState } from "@/core/threads/realtime-adapter";
import { activeResearchReceipt } from "@/core/messages/research-choices";
import {
  acceptQuickReply,
  QUICK_REPLY_EVENT,
} from "@/core/messages/quick-reply";
import type { Turn } from "@/core/realtime/items";
import "@/styles/globals.css";

const clicks: string[] = [];
let connected = true;
function setConnected(value: boolean) {
  connected = value;
}
const root = createRoot(document.getElementById("mount")!);
function showResearchMenu(turn: Turn) {
  const state = conversationToAgentThreadState({
    threadId: turn.threadId,
    turns: [turn],
    pendingApprovals: [],
    tokenUsage: null,
    resumeState: "resumed",
  });
  const message = state.messages.at(-1);
  const receipt = message?.additional_kwargs?.research_menu;
  if (
    message?.type !== "ai" ||
    !message.id ||
    !activeResearchReceipt(receipt, turn.threadId, message.id) ||
    typeof message.content !== "string"
  )
    throw new Error("unverified_test_receipt");
  window.addEventListener(QUICK_REPLY_EVENT, (event) => {
    if (!connected) return;
    const reply = acceptQuickReply(event, turn.threadId, message);
    if (!reply || acceptQuickReply(event, turn.threadId, message))
      throw new Error("wrong_answer");
    clicks.push(reply.text);
  });
  root.render(
    <I18nProvider initialLocale="zh-CN" initialTranslations={zhCN}>
      <main role="dialog" className="bg-background text-foreground p-3">
        <ResearchChoiceCard
          thread={turn.threadId}
          answer={message.id}
          receipt={receipt}
          content={message.content}
        >
          {receipt.key.startsWith("review.") ? (
            <article className="chat-markdown mx-auto mb-4 min-w-0 text-sm leading-6 [overflow-wrap:anywhere]">
              <Streamdown
                mode="static"
                controls={false}
                components={{ table: MarkdownTable, a: CitationLink }}
              >
                {message.content}
              </Streamdown>
            </article>
          ) : (
            <p>Waiting for matching receipt</p>
          )}
        </ResearchChoiceCard>
        {receipt.key.startsWith("headings.") && (
          <QueryClientProvider
            client={
              new QueryClient({
                defaultOptions: {
                  queries: { retry: false, refetchOnWindowFocus: false },
                },
              })
            }
          >
            <MemoryRouter
              initialEntries={["/workspace/realtime/" + turn.threadId]}
            >
              <ChatInputBox
                allowAgentModes
                threadId={turn.threadId}
                mode="react"
                executionEngine="echo"
                executionEngineReady
                projectAgentMode="develop"
                onSubmit={({ text }) => {
                  clicks.push(text ?? "");
                }}
              />
            </MemoryRouter>
          </QueryClientProvider>
        )}
      </main>
    </I18nProvider>,
  );
}
Object.assign(window, { showResearchMenu, clicks, setConnected });
