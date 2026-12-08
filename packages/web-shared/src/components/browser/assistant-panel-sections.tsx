import {
  ChevronDownIcon,
  ChevronRightIcon,
  FileTextIcon,
  LanguagesIcon,
  LayersIcon,
  ListIcon,
  Loader2Icon,
  PlusIcon,
  SendIcon,
  SparklesIcon,
  StopCircleIcon,
  XIcon,
} from "lucide-react";
import type { KeyboardEvent, ReactNode, RefObject } from "react";

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Agent } from "@/core/agents/types";
import { isAIMessage, isHumanMessage, type Message } from "@/core/api/types";
import type { Locale } from "@/core/i18n";
import type { Translations } from "@/core/i18n/locales";
import { datetimeWeatherCopy } from "@/core/i18n/locales/datetime-weather";
import { translateTabInPlace } from "@/core/browser/page-translation";
import { cn } from "@/lib/utils";
import { BROWSER_ACTION_PROTOCOL, visibleUserText } from "./agentic-actions";
import {
  describePendingAction,
  type PendingConfirmation,
  type PendingSiteAccess,
} from "./assistant-panel-confirmations";
import { QuickAction } from "./assistant-quick-action";
import { BrowserAgentPicker as AgentPicker } from "./browser-agent-picker";
import type { BrowserTab } from "./browser-store";
import type { WebviewTabHandle } from "./webview-tab";

export function AssistantHeader({
  compact,
  framed,
  dragHandle,
  controls,
  activeAgent,
  agents,
  activeAgentId,
  activeTabTitle,
  agentLoopActive,
  autoBrowse,
  onStopAgentLoop,
  onToggleAutoBrowse,
  onClose,
  t,
}: {
  compact: boolean;
  framed: boolean;
  dragHandle?: ReactNode;
  controls?: ReactNode;
  activeAgent: Agent | null;
  agents: Agent[];
  activeAgentId: string;
  activeTabTitle?: string;
  agentLoopActive: boolean;
  autoBrowse: boolean;
  onStopAgentLoop: () => void;
  onToggleAutoBrowse: () => void;
  onClose: () => void;
  t: Translations;
}) {
  return (
    <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-white/24 bg-white/[0.06] px-3">
      {compact && dragHandle}
      <AgentPicker
        activeAgent={activeAgent}
        agents={agents}
        activeAgentId={activeAgentId}
      />
      {activeTabTitle && (
        <span
          className="min-w-0 flex-1 truncate text-mini text-muted-foreground"
          title={activeTabTitle}
        >
          · {activeTabTitle}
        </span>
      )}
      {agentLoopActive && (
        <button
          onClick={onStopAgentLoop}
          className="flex shrink-0 items-center gap-1 rounded bg-destructive/10 px-1.5 py-0.5 text-micro font-medium text-destructive transition-colors hover:bg-destructive/20 dark:text-destructive"
          title={t.browser.assistant.stopAgentTooltip}
        >
          <StopCircleIcon className="size-3" />
          {t.browser.assistant.stopAgent}
        </button>
      )}
      <button
        onClick={onToggleAutoBrowse}
        className={cn(
          "shrink-0 rounded px-1.5 py-0.5 text-micro font-medium transition-colors",
          autoBrowse
            ? "bg-primary/10 text-primary"
            : "border border-white/28 text-muted-foreground hover:bg-white/18",
        )}
        title={
          autoBrowse
            ? t.browser.assistant.autoBrowseOnTooltip
            : t.browser.assistant.autoBrowseOffTooltip
        }
      >
        {autoBrowse ? "AUTO" : "READ"}
      </button>
      {compact && controls}
      {!framed && (
        <button
          onClick={onClose}
          className="grid size-7 shrink-0 place-items-center rounded text-muted-foreground hover:bg-white/18 hover:text-foreground"
          title={t.common.close}
        >
          <XIcon className="size-4" />
        </button>
      )}
    </div>
  );
}

export function AssistantQuickActionsBar({
  activeTab,
  webviewHandle,
  getTabHandle,
  busy,
  locale,
  t,
  onAskWithPage,
}: {
  activeTab: BrowserTab | null | undefined;
  webviewHandle: WebviewTabHandle | null;
  getTabHandle?: (tabId: string) => WebviewTabHandle | null;
  busy: boolean;
  locale: Locale;
  t: Translations;
  onAskWithPage: (instruction: string) => void;
}) {
  if (activeTab?.url?.startsWith("echo://")) return null;
  return (
    <div className="flex shrink-0 flex-wrap gap-1.5 border-b border-white/20 bg-white/[0.05] px-3 py-2">
      <QuickAction
        icon={FileTextIcon}
        label={t.browser.assistant.summarizePage}
        onClick={() => onAskWithPage(t.browser.assistant.summarizePagePrompt)}
        disabled={busy}
      />
      <QuickAction
        icon={ListIcon}
        label={t.browser.assistant.extractKeyPoints}
        onClick={() => onAskWithPage(t.browser.assistant.extractKeyPointsPrompt)}
        disabled={busy}
      />
      <QuickAction
        icon={LanguagesIcon}
        label={t.browser.assistant.translateToChinese}
        onClick={() => {
          const handle =
            (activeTab ? getTabHandle?.(activeTab.id) : null) ?? webviewHandle;
          if (translateTabInPlace(activeTab, handle, locale)) return;
          onAskWithPage(t.browser.assistant.translateToChinesePrompt);
        }}
        disabled={busy}
      />
    </div>
  );
}

export function AssistantPermissionAlerts({
  errorMsg,
  pendingSiteAccess,
  pendingConfirmations,
  busy,
  t,
  onResolveSiteAccess,
  onConfirmPendingAction,
  onDismissPendingAction,
}: {
  errorMsg: string | null;
  pendingSiteAccess: PendingSiteAccess | null;
  pendingConfirmations: PendingConfirmation[];
  busy: boolean;
  t: Translations;
  onResolveSiteAccess: (permission: "allow" | "block") => void;
  onConfirmPendingAction: (pending: PendingConfirmation) => void;
  onDismissPendingAction: (id: string) => void;
}) {
  return (
    <>
      {errorMsg && (
        <div className="shrink-0 border-b border-white/20 bg-destructive/10 px-3 py-1.5 text-mini text-destructive">
          {errorMsg}
        </div>
      )}

      {pendingSiteAccess && (
        <div className="shrink-0 border-b border-white/20 bg-primary/8 px-3 py-2">
          <div className="rounded-md border border-primary/25 bg-white/10 p-2 text-mini">
            <div className="font-medium text-foreground">
              允许智能体操作此网站？
            </div>
            <div className="mt-1 break-all text-muted-foreground">
              {pendingSiteAccess.origin}
            </div>
            <div className="mt-1 text-muted-foreground">
              允许后，智能体
              可以读取页面并点击、输入和滚动；提交、支付、删除等敏感操作仍需单独确认。
            </div>
            <div className="mt-2 flex gap-2">
              <button
                onClick={() => onResolveSiteAccess("allow")}
                className="rounded bg-primary px-2 py-1 font-medium text-primary-foreground hover:bg-primary/90"
              >
                允许此网站
              </button>
              <button
                onClick={() => onResolveSiteAccess("block")}
                className="rounded border border-white/28 px-2 py-1 text-muted-foreground hover:bg-white/18"
              >
                阻止
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingConfirmations.length > 0 && (
        <div className="shrink-0 space-y-2 border-b border-white/20 bg-warning/10 px-3 py-2">
          {pendingConfirmations.map((pending) => (
            <div
              key={pending.id}
              className={cn(
                "rounded-md border-warning/30 p-2 text-mini",
                "bg-white/10",
              )}
            >
              <div className="font-medium text-warning">
                {t.browser.assistant.needsUserConfirmationTitle}
              </div>
              <div className="mt-1 text-muted-foreground">
                {describePendingAction(pending)}
              </div>
              {pending.error && (
                <div className="mt-1 break-words text-warning">
                  {pending.error}
                </div>
              )}
              <div className="mt-2 flex gap-2">
                <button
                  onClick={() => onConfirmPendingAction(pending)}
                  disabled={busy}
                  className="rounded bg-warning px-2 py-1 font-medium text-white hover:bg-warning disabled:opacity-50"
                >
                  {t.browser.assistant.confirmExecute}
                </button>
                <button
                  onClick={() => onDismissPendingAction(pending.id)}
                  disabled={busy}
                  className="rounded border border-white/28 px-2 py-1 text-muted-foreground hover:bg-white/18 disabled:opacity-50"
                >
                  {t.common.cancel}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export function AssistantMessageList({
  listRef,
  messages,
  isLoading,
  activeTabUrl,
  locale,
  t,
}: {
  listRef: RefObject<HTMLDivElement | null>;
  messages: Message[];
  isLoading: boolean;
  activeTabUrl: string | undefined;
  locale: Locale;
  t: Translations;
}) {
  return (
    <div
      ref={listRef}
      className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3"
    >
      {messages.length === 0 && !isLoading && (
        <div className="flex h-full flex-col items-center justify-center text-center text-xs text-muted-foreground">
          <SparklesIcon className="mb-2 size-6 opacity-50" />
          <div>
            {activeTabUrl?.startsWith("echo://")
              ? datetimeWeatherCopy(locale).browserAssistantEmptyHint
              : t.browser.assistant.emptyHint}
          </div>
        </div>
      )}
      {messages.map((m) => {
        const isUser = isHumanMessage(m);
        const isAi = isAIMessage(m);
        if (!isUser && !isAi) return null;
        const raw =
          typeof m.content === "string"
            ? m.content
            : m.content
                .filter(
                  (c): c is { type: "text"; text: string } => c.type === "text",
                )
                .map((c) => c.text)
                .join("");
        const text = isUser
          ? visibleUserText(raw, [BROWSER_ACTION_PROTOCOL])
          : raw;
        return (
          <div
            key={m.id}
            className={cn(
              "rounded-lg px-3 py-2 text-[13px] leading-relaxed",
              isUser
                ? cn("ml-6 text-foreground", "bg-white/10")
                : cn("mr-6 text-foreground", "bg-white/10"),
            )}
          >
            <div className="whitespace-pre-wrap break-words">{text}</div>
          </div>
        );
      })}
      {isLoading && (
        <div
          className={cn(
            "mr-6 flex items-center gap-2 rounded-lg px-3 py-2 text-[13px] text-muted-foreground",
            "bg-white/10",
          )}
        >
          <Loader2Icon className="size-3.5 animate-spin" />
          {t.browser.assistant.thinking}
        </div>
      )}
    </div>
  );
}

export function AssistantFooter({
  compact,
  expanded,
  contentId,
  recentText,
  onToggleExpanded,
  onExpand,
  isLoading,
  gathering,
  otherTabs,
  referencedTabIds,
  onToggleTabReference,
  inputRef,
  input,
  onInputChange,
  onKeyDown,
  onSend,
  t,
}: {
  compact: boolean;
  expanded?: boolean;
  contentId?: string;
  recentText: string;
  onToggleExpanded: () => void;
  onExpand: () => void;
  isLoading: boolean;
  gathering: boolean;
  otherTabs: BrowserTab[];
  referencedTabIds: string[];
  onToggleTabReference: (tabId: string, checked: boolean) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  input: string;
  onInputChange: (value: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  onSend: () => void;
  t: Translations;
}) {
  return (
    <>
      {compact && (
        <button
          type="button"
          aria-label={expanded ? "收起对话记录" : "展开对话记录"}
          aria-expanded={expanded}
          aria-controls={contentId}
          onClick={onToggleExpanded}
          className={cn(
            "mx-3 flex h-[38px] shrink-0 items-start gap-3 border border-border-subtle bg-background/95 px-3 pt-2 text-xs text-muted-foreground backdrop-blur-xl transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            expanded ? "border-t-0" : "rounded-t-2xl",
          )}
        >
          <span className="shrink-0">{expanded ? "收起对话" : "最近一条"}</span>
          <span className="min-w-0 flex-1 truncate text-left">{recentText}</span>
          {expanded ? (
            <ChevronDownIcon className="size-3.5 shrink-0" />
          ) : (
            <ChevronRightIcon className="size-3.5 shrink-0" />
          )}
        </button>
      )}
      <div
        className={cn(
          "flex shrink-0 items-center",
          compact
            ? "relative -mt-[8px] h-[48px] rounded-full border border-border-subtle bg-background px-2 shadow-[0_4px_20px_rgba(0,0,0,0.07)] focus-within:ring-2 focus-within:ring-primary/15"
            : "h-[62px] border-t border-border-subtle p-2",
        )}
      >
        <div
          className={cn(
            "flex w-full items-center gap-2 rounded-full px-1 py-1",
          )}
        >
          {compact && (
            <button
              type="button"
              aria-label="查看网页工具"
              title="总结、提取与翻译网页"
              onClick={onExpand}
              className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <PlusIcon className="size-4" />
            </button>
          )}
          {compact && isLoading && (
            <Loader2Icon
              className="size-4 shrink-0 animate-spin text-muted-foreground"
              aria-label="正在回复"
            />
          )}
          {otherTabs.length > 0 ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="引用其他标签页"
                  title="把其他标签页的内容一起发给 AI"
                  className={cn(
                    "relative grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                    referencedTabIds.length > 0 && "text-primary",
                  )}
                >
                  <LayersIcon className="size-4" />
                  {referencedTabIds.length > 0 ? (
                    <span className="absolute -right-0.5 -top-0.5 grid size-4 place-items-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground">
                      {referencedTabIds.length}
                    </span>
                  ) : null}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" side="top" className="w-72">
                <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                  一起发给 AI 的标签页
                </DropdownMenuLabel>
                {otherTabs.map((tab) => (
                  <DropdownMenuCheckboxItem
                    key={tab.id}
                    checked={referencedTabIds.includes(tab.id)}
                    onSelect={(event) => event.preventDefault()}
                    onCheckedChange={(checked) =>
                      onToggleTabReference(tab.id, Boolean(checked))
                    }
                    className="text-xs"
                  >
                    <span className="truncate">{tab.title || tab.url}</span>
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {gathering ? (
            <Loader2Icon
              className="size-4 shrink-0 animate-spin text-muted-foreground"
              aria-label="正在读取网页"
            />
          ) : null}
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={t.browser.assistant.inputPlaceholder}
            aria-label={t.browser.assistant.inputPlaceholder}
            rows={1}
            className="max-h-32 min-h-[24px] min-w-0 flex-1 resize-none bg-transparent text-sm outline-none"
          />
          <button
            type="button"
            onClick={onSend}
            disabled={!input.trim() || isLoading || gathering}
            className="grid size-8 shrink-0 place-items-center rounded-full bg-foreground text-background transition-colors hover:bg-foreground/80 disabled:bg-muted disabled:text-muted-foreground"
            title={t.codeMode.send}
            aria-label={t.codeMode.send}
          >
            <SendIcon className="size-3.5" />
          </button>
        </div>
      </div>
    </>
  );
}
