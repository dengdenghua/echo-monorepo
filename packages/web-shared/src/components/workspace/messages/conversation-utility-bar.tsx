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

function clearSearchHighlights(container: Element | null): void {
  if (!container) return;
  const marks = container.querySelectorAll("mark[data-echo-search-hit]");
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    parent.replaceChild(document.createTextNode(mark.textContent ?? ""), mark);
    parent.normalize();
  }
}

function applySearchHighlights(
  container: Element | null,
  rawQuery: string,
  activeIndex: number,
): number {
  clearSearchHighlights(container);
  const needle = rawQuery.trim().toLowerCase();
  if (!container || !needle) return 0;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (
        parent.closest(
          "script, style, textarea, input, button, [data-testid='conversation-search-bar']",
        )
      ) {
        return NodeFilter.FILTER_REJECT;
      }
      const value = node.nodeValue;
      if (!value || !value.toLowerCase().includes(needle)) {
        return NodeFilter.FILTER_SKIP;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const textNodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    if (current instanceof Text) {
      textNodes.push(current);
    }
    current = walker.nextNode();
  }
  const createdMarks: HTMLElement[] = [];
  const maxMarks = 80;
  for (const textNode of textNodes) {
    if (createdMarks.length >= maxMarks) break;
    const text = textNode.nodeValue ?? "";
    const lower = text.toLowerCase();
    let idx = lower.indexOf(needle);
    if (idx === -1) continue;
    const frag = document.createDocumentFragment();
    let cursor = 0;
    while (idx !== -1 && createdMarks.length < maxMarks) {
      if (idx > cursor) {
        frag.appendChild(document.createTextNode(text.slice(cursor, idx)));
      }
      const mark = document.createElement("mark");
      mark.setAttribute("data-echo-search-hit", "true");
      mark.className = "rounded-xs bg-amber-300/35 text-inherit px-0.5";
      mark.textContent = text.slice(idx, idx + needle.length);
      frag.appendChild(mark);
      createdMarks.push(mark);
      cursor = idx + needle.length;
      idx = lower.indexOf(needle, cursor);
    }
    if (cursor < text.length) {
      frag.appendChild(document.createTextNode(text.slice(cursor)));
    }
    textNode.parentNode?.replaceChild(frag, textNode);
  }
  if (createdMarks.length > 0) {
    const safeIdx =
      ((activeIndex % createdMarks.length) + createdMarks.length) %
      createdMarks.length;
    const active = createdMarks[safeIdx];
    if (active) {
      active.setAttribute("data-echo-search-active", "true");
      active.className =
        "rounded-xs bg-amber-400/85 text-slate-950 px-0.5 ring-1 ring-amber-500/60";
      active.scrollIntoView?.({ block: "center", behavior: "smooth" });
    }
  }
  return createdMarks.length;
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
  const rootRef = useRef<HTMLDivElement | null>(null);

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

  useEffect(() => {
    const logContainer =
      rootRef.current
        ?.closest('[data-message-scroll-root="true"]')
        ?.querySelector('[role="log"]') ?? null;
    if (!searchOpen || !query.trim()) {
      clearSearchHighlights(logContainer);
      return;
    }
    applySearchHighlights(logContainer, query, activeIdx);
    return () => {
      clearSearchHighlights(logContainer);
    };
  }, [searchOpen, query, activeIdx, messages.length]);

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
      ref={rootRef}
      className={cn(
        "flex items-center gap-1 transition-opacity duration-150",
        "max-sm:relative max-sm:z-20 max-sm:w-full max-sm:justify-end max-sm:px-3 max-sm:pt-1 max-sm:opacity-100",
        "sm:pointer-events-none sm:absolute sm:top-1.5 sm:right-[calc(var(--chat-controls-right-inset,0px)+0.75rem)] sm:z-30 sm:max-w-[calc(100%-var(--chat-controls-right-inset,0px)-1.5rem)]",
        searchOpen || vitals?.stalled
          ? "sm:opacity-100"
          : "sm:opacity-0 sm:group-hover/conversation:opacity-100 sm:focus-within:opacity-100",
      )}
    >
      <div className="pointer-events-auto flex h-8 items-center gap-1 rounded-full border border-border/50 bg-background/90 px-1.5 text-micro text-muted-foreground shadow-xs backdrop-blur-md">
        {searchOpen && (
          <div
            data-testid="conversation-search-bar"
            className="flex items-center gap-1 pr-1"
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
              className="h-6 w-36 bg-transparent pl-1 text-xs text-foreground outline-none placeholder:text-muted-foreground sm:w-44"
            />
            <span className="font-mono text-micro text-muted-foreground">
              {matches.length > 0 ? `${activeIdx + 1} / ${matches.length}` : "0 / 0"}
            </span>
            <button
              type="button"
              aria-label="上一处"
              disabled={matches.length === 0}
              onClick={() => jumpTo(activeIdx - 1)}
              className="inline-flex size-5 items-center justify-center rounded-full hover:bg-muted disabled:opacity-40"
            >
              <ChevronUpIcon className="size-3.5" />
            </button>
            <button
              type="button"
              aria-label="下一处"
              disabled={matches.length === 0}
              onClick={() => jumpTo(activeIdx + 1)}
              className="inline-flex size-5 items-center justify-center rounded-full hover:bg-muted disabled:opacity-40"
            >
              <ChevronDownIcon className="size-3.5" />
            </button>
            <button
              type="button"
              aria-label="关闭对话搜索"
              onClick={() => {
                setSearchOpen(false);
                setQuery("");
              }}
              className="inline-flex size-5 items-center justify-center rounded-full hover:bg-muted"
            >
              <XIcon className="size-3.5" />
            </button>
            <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-border/60" />
          </div>
        )}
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
