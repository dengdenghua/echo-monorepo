import {
  ChevronDownIcon,
  ChevronUpIcon,
  Columns2Icon,
  DownloadIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import type { Message } from "@/core/api/types";
import { useI18n } from "@/core/i18n/hooks";
import { compareCopy } from "@/core/i18n/locales/workspace-tools";
import {
  downloadMarkdownFile,
  exportMessagesToMarkdown,
} from "@/core/messages/export-markdown";
import { extractTextFromMessage, type MessageGroup } from "@/core/messages/utils";
import type { StreamVitals } from "@/core/realtime/stream-vitals";
import { objectLike, stringAt } from "@/core/utils/guards";
import {
  OPEN_SPLIT_COMPARE_EVENT,
  type CompareContextMessage,
} from "@/components/workspace/realtime/split-compare-dialog";
import { cn } from "@/lib/utils";
import type { MessageTurnSlice } from "./message-list-turns";

const SplitCompareDialog = lazy(() =>
  import("@/components/workspace/realtime/split-compare-dialog").then((m) => ({
    default: m.SplitCompareDialog,
  })),
);

export interface TurnSearchItem {
  key: string;
  text: string;
}

export function buildTurnSearchItems(
  messageTurns: readonly MessageTurnSlice[],
  groupedMessages: readonly MessageGroup[],
): TurnSearchItem[] {
  const items: TurnSearchItem[] = [];
  for (const turn of messageTurns) {
    if (!turn.key.startsWith("human:")) continue;
    const chunks: string[] = [];
    for (const groupIndex of turn.groupIndexes) {
      const group = groupedMessages[groupIndex];
      if (!group) continue;
      for (const message of group.messages) {
        const text = extractTextFromMessage(message).trim();
        if (text) chunks.push(text);
      }
    }
    if (chunks.length > 0) {
      items.push({ key: turn.key, text: chunks.join("\n") });
    }
  }
  return items;
}

function formatSec(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
}

export function ConversationUtilityBar({
  threadId,
  messages,
  messageTurns,
  groupedMessages,
  turns: explicitTurns,
  vitals,
  onSelectTurn,
}: {
  threadId: string;
  messages: readonly Message[];
  messageTurns?: readonly MessageTurnSlice[];
  groupedMessages?: readonly MessageGroup[];
  turns?: readonly TurnSearchItem[];
  vitals?: StreamVitals | null;
  onSelectTurn: (key: string) => void;
}) {
  const { locale } = useI18n();
  const compare = compareCopy(locale);
  const [searchOpen, setSearchOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareSeedPrompt, setCompareSeedPrompt] = useState("");
  const [compareSource, setCompareSource] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [matchCursor, setMatchCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const latestHumanPrompt = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m?.type === "human") {
        const text = extractTextFromMessage(m).trim();
        if (text) return text;
      }
    }
    return "";
  }, [messages]);

  const recentContextMessages = useMemo<CompareContextMessage[]>(() => {
    if (!compareOpen) return [];
    const context: CompareContextMessage[] = [];
    for (let i = messages.length - 1; i >= 0 && context.length < 8; i -= 1) {
      const m = messages[i];
      if (m?.type !== "human" && m?.type !== "ai") continue;
      const content = extractTextFromMessage(m).trim();
      if (!content) continue;
      context.push({
        role: m.type === "human" ? "user" : "assistant",
        content,
      });
    }
    return context.reverse();
  }, [compareOpen, messages]);

  const latestAnswerId = messages.at(-1)?.type === "ai" ? messages.at(-1)?.id ?? null : null;

  useEffect(() => {
    const onOpenCompare = (event: Event) => {
      const detail = event instanceof CustomEvent ? objectLike(event.detail) : undefined;
      setCompareSource(latestAnswerId);
      setCompareSeedPrompt((detail && stringAt(detail, "prompt")?.trim()) || latestHumanPrompt);
      setCompareOpen(true);
    };
    window.addEventListener(OPEN_SPLIT_COMPARE_EVENT, onOpenCompare);
    return () =>
      window.removeEventListener(OPEN_SPLIT_COMPARE_EVENT, onOpenCompare);
  }, [latestHumanPrompt, latestAnswerId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setSearchOpen(true);
        setTimeout(() => inputRef.current?.focus(), 0);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const hasSearchableTurns = explicitTurns
    ? explicitTurns.length > 0
    : Boolean(messageTurns?.some((t) => t.key.startsWith("human:")));

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!searchOpen || !q) return [];
    const searchable =
      explicitTurns ??
      (messageTurns && groupedMessages
        ? buildTurnSearchItems(messageTurns, groupedMessages)
        : []);
    return searchable.filter((item) => item.text.toLowerCase().includes(q));
  }, [searchOpen, query, explicitTurns, messageTurns, groupedMessages]);

  const activeIdx = matches.length > 0 ? matchCursor % matches.length : 0;

  const jumpTo = (nextIdx: number) => {
    if (matches.length === 0) return;
    const wrapped = (nextIdx + matches.length) % matches.length;
    setMatchCursor(wrapped);
    const target = matches[wrapped];
    if (target) onSelectTurn(target.key);
  };

  const showVitals =
    vitals != null &&
    vitals.phase !== "idle" &&
    (vitals.elapsedMs > 0 || vitals.ttftMs != null);

  if (!showVitals && !hasSearchableTurns && messages.length === 0 && !compareOpen) {
    return null;
  }

  return (
    <div
      className={cn(
        "pointer-events-none absolute top-2 right-[calc(var(--chat-controls-right-inset,0px)+0.75rem)] z-20 flex flex-col items-end gap-1.5 transition-opacity duration-150",
        searchOpen || vitals?.stalled
          ? "opacity-100"
          : "opacity-0 group-hover/conversation:opacity-100 focus-within:opacity-100",
      )}
    >
      <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-border/40 bg-background/75 px-1.5 py-0.5 text-micro text-muted-foreground/80 shadow-xs backdrop-blur-sm">
        {showVitals && vitals && (
          <span
            data-testid="stream-vitals-pill"
            className={cn(
              "inline-flex items-center gap-1.5 px-1.5 font-mono text-micro",
              vitals.stalled ? "text-warning" : "text-muted-foreground",
            )}
          >
            <span
              className={cn(
                "size-1.5 rounded-full",
                vitals.stalled
                  ? "bg-warning animate-pulse"
                  : "bg-primary animate-pulse",
              )}
            />
            {vitals.ttftMs != null && <span>首字 {formatSec(vitals.ttftMs)}</span>}
            <span>用时 {formatSec(vitals.elapsedMs)}</span>
            {vitals.stalled && <span>· 停滞</span>}
          </span>
        )}
        {hasSearchableTurns && (
          <button
            type="button"
            aria-label="搜索当前对话"
            title="搜索当前对话 (Ctrl/Cmd+Shift+F)"
            onClick={() => {
              setSearchOpen((prev) => !prev);
              setTimeout(() => inputRef.current?.focus(), 0);
            }}
            className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted/70 hover:text-foreground"
          >
            <SearchIcon className="size-3" />
          </button>
        )}
        {messages.length > 0 && (
          <button
            type="button"
            aria-label={compare.buttonLabel}
            title={compare.buttonTitle}
            onClick={() => {
              setCompareSource(latestAnswerId);
              setCompareSeedPrompt(latestHumanPrompt);
              setCompareOpen(true);
            }}
            className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted/70 hover:text-foreground"
          >
            <Columns2Icon className="size-3" />
          </button>
        )}
        {messages.length > 0 && (
          <button
            type="button"
            aria-label="导出对话 Markdown"
            title="导出对话为 Markdown"
            onClick={() => {
              const md = exportMessagesToMarkdown(messages, { threadId });
              const safeId = (threadId || "chat").replace(/[^a-zA-Z0-9_-]/g, "_");
              downloadMarkdownFile(`echo-chat-${safeId}.md`, md);
              toast.success("已导出对话 Markdown");
            }}
            className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted/70 hover:text-foreground"
          >
            <DownloadIcon className="size-3" />
          </button>
        )}
      </div>

      {searchOpen && (
        <div
          data-testid="conversation-search-bar"
          className="pointer-events-auto flex items-center gap-1 rounded-lg border border-border bg-popover/95 px-2 py-1 text-xs shadow-md backdrop-blur"
        >
          <input
            ref={inputRef}
            aria-label="搜索对话关键词"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setMatchCursor(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                jumpTo(e.shiftKey ? activeIdx - 1 : activeIdx + 1);
              } else if (e.key === "Escape") {
                setSearchOpen(false);
              }
            }}
            placeholder="检索当前对话…"
            className="h-6 w-40 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
          />
          <span className="font-mono text-micro text-muted-foreground">
            {matches.length > 0 ? `${activeIdx + 1} / ${matches.length}` : "0 / 0"}
          </span>
          <button
            type="button"
            aria-label="上一处"
            disabled={matches.length === 0}
            onClick={() => jumpTo(activeIdx - 1)}
            className="inline-flex size-5 items-center justify-center rounded hover:bg-muted disabled:opacity-40"
          >
            <ChevronUpIcon className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label="下一处"
            disabled={matches.length === 0}
            onClick={() => jumpTo(activeIdx + 1)}
            className="inline-flex size-5 items-center justify-center rounded hover:bg-muted disabled:opacity-40"
          >
            <ChevronDownIcon className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label="关闭对话搜索"
            onClick={() => setSearchOpen(false)}
            className="inline-flex size-5 items-center justify-center rounded hover:bg-muted"
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
      )}
      {compareOpen ? (
        <Suspense fallback={null}>
          <SplitCompareDialog
            open={compareOpen}
            onOpenChange={setCompareOpen}
            initialPrompt={compareSeedPrompt}
            sourceMessageId={compareSource}
            threadId={threadId}
            contextMessages={recentContextMessages}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
