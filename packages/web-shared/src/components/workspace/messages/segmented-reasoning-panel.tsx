import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useState, type ComponentProps } from "react";

import { cn } from "@/lib/utils";

import { emitOpenAgentWorkbench } from "../agent-workbench-events";

import type { MarkdownContent } from "./markdown-content";

type MarkdownRenderProps = Pick<
  ComponentProps<typeof MarkdownContent>,
  "components" | "rehypePlugins" | "chatFontSize"
>;

export function SegmentedReasoningPanel({
  publicThinkingSummary,
  isLoading,
  messageId,
}: MarkdownRenderProps & {
  publicThinkingSummary?: string | null;
  isLoading: boolean;
  messageId?: string;
}) {
  const [inlineOpen, setInlineOpen] = useState(false);
  const replyThinking = publicThinkingSummary?.trim() || null;
  if (!replyThinking) return null;
  const summary = replyThinking.replace(/\s+/g, " ").trim();

  const openInWorkbench = () =>
    emitOpenAgentWorkbench({
      tab: "agent",
      eventId: messageId,
      eventKind: "thinking",
      view: "summary",
      processEvent: {
        kind: "thinking",
        summary,
        detail: replyThinking,
        status: isLoading ? "running" : "done",
        count: 1,
      },
    });

  return (
    <div className="mb-1 space-y-1">
      <div className="flex w-full min-w-0 items-center gap-1">
        <button
          type="button"
          onClick={openInWorkbench}
          className="group/thinking-row flex min-w-0 flex-1 items-center gap-1.5 rounded-full border border-border/50 bg-muted/40 px-2.5 py-1 text-left text-xs leading-4 text-muted-foreground transition-colors hover:border-border hover:text-muted-foreground"
          data-process-event-id={messageId}
          data-process-event-kind="thinking"
          data-testid="assistant-thinking-event"
          aria-label={summary}
        >
          <span
            className={cn(
              "inline-flex size-1.5 shrink-0 rounded-full bg-muted-foreground/35",
              isLoading && "animate-pulse bg-primary/55",
            )}
          />
          <span className="min-w-0 flex-1 truncate">{summary}</span>
        </button>
        <button
          type="button"
          data-testid="assistant-thinking-inline-toggle"
          aria-expanded={inlineOpen}
          aria-label={inlineOpen ? "收起思考过程" : "展开思考过程"}
          title={inlineOpen ? "收起思考过程" : "原地展开思考过程"}
          onClick={() => setInlineOpen((prev) => !prev)}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-border/50 bg-muted/30 text-muted-foreground transition-colors hover:border-border hover:bg-muted/60"
        >
          {inlineOpen ? (
            <ChevronDownIcon className="size-3.5" aria-hidden="true" />
          ) : (
            <ChevronRightIcon className="size-3.5" aria-hidden="true" />
          )}
        </button>
      </div>
      {inlineOpen && (
        <div
          data-testid="assistant-thinking-inline-body"
          className="rounded-lg border border-border/60 bg-muted/25 px-3 py-2 text-xs leading-5 text-muted-foreground"
        >
          <div className="whitespace-pre-wrap break-words">{replyThinking}</div>
          <div className="mt-1.5 flex justify-end">
            <button
              type="button"
              onClick={openInWorkbench}
              className="text-[11px] font-medium text-primary hover:underline"
            >
              在工作台查看完整过程
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
