import {
  ChevronDownIcon,
  ChevronRightIcon,
  Loader2Icon,
  PlusIcon,
  RotateCcwIcon,
  SendIcon,
  SparklesIcon,
  StopCircleIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useNavigate } from "react-router-dom";

import {
  AssistantSurface,
  useAssistantPresentation,
} from "@/components/browser/assistant-surface";
import { visibleUserText } from "@/components/browser/agentic-actions";
import { BrowserAgentPicker } from "@/components/browser/browser-agent-picker";
import { useActiveAgentId } from "@/core/agents/active";
import { primaryPersonaRoster } from "@/core/agents/agent-list";
import { useAgents } from "@/core/agents/hooks";
import { currentActorScope } from "@/core/auth/api";
import { useI18n } from "@/core/i18n/hooks";
import {
  getWorkbenchAssistantCopy,
  type WorkbenchAppKey,
} from "@/core/i18n/locales/workbench-assistant";
import { isAIMessage, isHumanMessage } from "@/core/api/types";
import { useThreadStream } from "@/core/threads/hooks";
import { personalAssistantThreadId } from "@/core/threads/assistant-thread";
import { publicExecutionErrorMessage } from "@/core/threads/errors";
import { useOptionalAuth } from "@/providers/AuthProvider";
import { isRecord } from "@/core/utils/guards";
import { swallow } from "@/core/utils/log";
import { cn } from "@/lib/utils";

import {
  WORKBENCH_ACTION_PROTOCOL,
  captureWorkbenchSnapshot,
  describeWorkbenchAction,
  formatWorkbenchActionResults,
  parseWorkbenchActions,
  runWorkbenchAction,
  stripActionBlocks,
  type WorkbenchAction,
  type WorkbenchActionResult,
} from "./workbench-actions";

// Keep AssistantSurface intentionally referenced only if needed by type users;
// WorkbenchApplicationLayout wraps this panel inside AssistantSurface.
void AssistantSurface;

interface PendingConfirmation {
  id: string;
  action: WorkbenchAction;
  error?: string;
  riskReasons?: string[];
}

interface ActionTurnSummary {
  okCount: number;
  failedError?: string;
}

const MAX_WORKBENCH_LOOP = 6;

function extractMessageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(
      (part): part is { type: "text"; text: string } =>
        isRecord(part) && part.type === "text" && typeof part.text === "string",
    )
    .map((part) => part.text)
    .join("");
}

function visibleWorkbenchRequest(raw: string) {
  // The internal follow-up carries the receipt and snapshot to the model.
  // The preceding action card already displays the outcome to the user.
  const boundary = "\n\n[当前工作台上下文]";
  if (raw.startsWith("[工作台操作执行结果]\n") && raw.includes(boundary)) {
    return "";
  }
  return visibleUserText(raw, [WORKBENCH_ACTION_PROTOCOL]);
}

export function WorkbenchAssistantPanel({
  appKey,
  appLabel,
  route,
  pendingPrompt = null,
  onConsumePendingPrompt,
}: {
  appKey: WorkbenchAppKey;
  appLabel: string;
  route: string;
  pendingPrompt?: string | null;
  onConsumePendingPrompt?: () => void;
}) {
  const presentation = useAssistantPresentation();
  const compact = presentation?.compact === true;
  const { locale, t } = useI18n();
  const copy = getWorkbenchAssistantCopy(locale);
  const navigate = useNavigate();

  const activeAgentId = useActiveAgentId();
  const agentName = activeAgentId ?? "general";
  const { agents } = useAgents();
  const primaryAgents = useMemo(() => primaryPersonaRoster(agents), [agents]);
  const activeAgent = useMemo(
    () => primaryAgents.find((a) => a.name === agentName) ?? null,
    [agentName, primaryAgents],
  );

  const actorScope = currentActorScope(useOptionalAuth()?.user);
  const [sessionId, setSessionId] = useState("s0");
  const [input, setInput] = useState("");
  const [autoDrive, setAutoDrive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingConfirmations, setPendingConfirmations] = useState<
    PendingConfirmation[]
  >([]);
  const [actionLogs, setActionLogs] = useState<
    Record<string, ActionTurnSummary>
  >({});

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false);
  const unmountedRef = useRef(false);
  const loopCountRef = useRef(0);
  const stopRequestedRef = useRef(false);
  const awaitingResponseRef = useRef(false);
  const lastProcessedAiIdRef = useRef<string | null>(null);
  const injectedProtocolRef = useRef(new Set<string>());

  const threadId = useMemo(
    () => `workbench-${appKey}-${personalAssistantThreadId(JSON.stringify([actorScope, agentName]))}-${sessionId}`,
    [actorScope, agentName, appKey, sessionId],
  );
  const activeThreadRef = useRef(threadId);
  activeThreadRef.current = threadId;

  const [thread, sendMessage] = useThreadStream({
    threadId,
    context: { agent_name: agentName, mode: "chat" },
  });
  const streamError = thread.error?.message
    ? publicExecutionErrorMessage(thread.error.message, locale)
    : thread.connectionPhase === "recovery_error"
      ? t.chatInputBox.connectionRecoveryFailed
      : null;
  const visibleError = errorMsg ?? streamError;

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  useEffect(() => {
    lastProcessedAiIdRef.current = null;
    loopCountRef.current = 0;
    stopRequestedRef.current = false;
    awaitingResponseRef.current = false;
    busyRef.current = false;
    setPendingConfirmations([]);
    setErrorMsg(null);
    setBusy(false);
  }, [threadId]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread.messages.length, thread.isLoading, pendingConfirmations.length]);

  const buildOutgoingText = useCallback(
    (userText: string) => {
      const blocks: string[] = [];
      if (autoDrive && !injectedProtocolRef.current.has(threadId)) {
        blocks.push(WORKBENCH_ACTION_PROTOCOL);
        injectedProtocolRef.current.add(threadId);
      }
      blocks.push(captureWorkbenchSnapshot(appLabel, route));
      const trimmed = userText.trim();
      return `${blocks.join("\n\n---\n\n")}\n\n=== 用户请求 ===\n\n${trimmed}`;
    },
    [appLabel, autoDrive, route, threadId],
  );

  const sendPrompt = useCallback(
    (rawPrompt: string) => {
      const text = rawPrompt.trim();
      if (!text || thread.isLoading || busy) return;
      setInput("");
      setErrorMsg(null);
      loopCountRef.current = 0;
      stopRequestedRef.current = false;
      awaitingResponseRef.current = true;
      void sendMessage(threadId, {
        text: buildOutgoingText(text),
        files: [],
      });
    },
    [buildOutgoingText, busy, sendMessage, thread.isLoading, threadId],
  );

  useEffect(() => {
    if (!pendingPrompt) return;
    const text = pendingPrompt.trim();
    onConsumePendingPrompt?.();
    if (!text) return;
    presentation?.setExpanded(true);
    sendPrompt(text);
  }, [onConsumePendingPrompt, pendingPrompt, presentation, sendPrompt]);

  useEffect(() => {
    if (
      !autoDrive ||
      thread.isLoading ||
      busyRef.current ||
      !awaitingResponseRef.current
    ) {
      return;
    }
    const messages = thread.messages;
    if (!messages.length) return;
    const last = messages[messages.length - 1];
    if (!last || !isAIMessage(last)) return;
    const aiId =
      typeof last.id === "string" && last.id
        ? last.id
        : `idx:${messages.length - 1}`;
    if (lastProcessedAiIdRef.current === aiId) return;

    const actions = parseWorkbenchActions(extractMessageText(last.content));
    lastProcessedAiIdRef.current = aiId;
    if (actions.length === 0) {
      awaitingResponseRef.current = false;
      loopCountRef.current = 0;
      return;
    }

    if (stopRequestedRef.current) {
      awaitingResponseRef.current = false;
      return;
    }

    if (loopCountRef.current >= MAX_WORKBENCH_LOOP) {
      awaitingResponseRef.current = false;
      loopCountRef.current = 0;
      setErrorMsg(copy.maxLoopReached(MAX_WORKBENCH_LOOP));
      return;
    }
    loopCountRef.current += 1;

    const runThreadId = threadId;
    const isStale = () =>
      unmountedRef.current ||
      stopRequestedRef.current ||
      activeThreadRef.current !== runThreadId;

    busyRef.current = true;
    setBusy(true);

    void (async () => {
      try {
        const results: WorkbenchActionResult[] = [];
        let pausedForConfirm = false;

        for (const action of actions) {
          if (isStale()) break;
          const result = await runWorkbenchAction(action, {
            navigate: (to) => void navigate(to),
          });
          results.push(result);
          if (result.requiresConfirmation) {
            pausedForConfirm = true;
            if (!isStale()) {
              setPendingConfirmations((prev) => [
                ...prev,
                {
                  id: `${aiId}:${prev.length}:${action.type}`,
                  action,
                  error: result.error,
                  riskReasons: result.riskReasons,
                },
              ]);
            }
            break;
          }
        }

        if (isStale()) {
          awaitingResponseRef.current = false;
          return;
        }

        const okCount = results.filter((item) => item.ok).length;
        const firstFailure = results.find(
          (item) => !item.ok && !item.requiresConfirmation,
        );
        setActionLogs((prev) => ({
          ...prev,
          [aiId]: {
            okCount,
            ...(firstFailure?.error ? { failedError: firstFailure.error } : {}),
          },
        }));

        if (pausedForConfirm) {
          awaitingResponseRef.current = false;
          return;
        }

        // Let React state settle briefly so the fresh snapshot captures updated UI.
        await new Promise((resolve) => window.setTimeout(resolve, 120));
        if (isStale()) {
          awaitingResponseRef.current = false;
          return;
        }

        const nextSnapshot = captureWorkbenchSnapshot(appLabel, route);
        awaitingResponseRef.current = true;
        void sendMessage(runThreadId, {
          text: formatWorkbenchActionResults(results, nextSnapshot),
          files: [],
        });
      } catch (error) {
        swallow(error);
        awaitingResponseRef.current = false;
        if (!unmountedRef.current) {
          setErrorMsg(error instanceof Error ? error.message : String(error));
        }
      } finally {
        busyRef.current = false;
        if (!unmountedRef.current) setBusy(false);
      }
    })();
  }, [
    appLabel,
    autoDrive,
    copy,
    navigate,
    route,
    sendMessage,
    thread.isLoading,
    thread.messages,
    threadId,
  ]);

  const confirmAction = useCallback(
    async (pending: PendingConfirmation) => {
      setBusy(true);
      setErrorMsg(null);
      try {
        const result = await runWorkbenchAction(pending.action, {
          navigate: (to) => void navigate(to),
          confirm: true,
        });
        setPendingConfirmations((prev) =>
          prev.filter((item) => item.id !== pending.id),
        );
        await new Promise((resolve) => window.setTimeout(resolve, 120));
        const nextSnapshot = captureWorkbenchSnapshot(appLabel, route);
        awaitingResponseRef.current = true;
        void sendMessage(threadId, {
          text: formatWorkbenchActionResults([result], nextSnapshot),
          files: [],
        });
      } catch (error) {
        swallow(error);
        setErrorMsg(error instanceof Error ? error.message : String(error));
      } finally {
        setBusy(false);
      }
    },
    [appLabel, navigate, route, sendMessage, threadId],
  );

  const dismissConfirmation = useCallback((id: string) => {
    setPendingConfirmations((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const stopAll = useCallback(() => {
    stopRequestedRef.current = true;
    awaitingResponseRef.current = false;
    busyRef.current = false;
    setBusy(false);
    void thread.stop();
  }, [thread]);

  const resetChat = useCallback(() => {
    stopRequestedRef.current = true;
    awaitingResponseRef.current = false;
    busyRef.current = false;
    setBusy(false);
    setPendingConfirmations([]);
    setActionLogs({});
    setSessionId(crypto.randomUUID());
  }, []);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        sendPrompt(input);
      }
    },
    [input, sendPrompt],
  );

  const recentMessage = [...thread.messages]
    .reverse()
    .find((msg) => isAIMessage(msg) || isHumanMessage(msg));
  const recentRaw = recentMessage ? extractMessageText(recentMessage.content) : "";
  const recentText = recentMessage
    ? isHumanMessage(recentMessage)
      ? visibleWorkbenchRequest(recentRaw)
      : stripActionBlocks(recentRaw) || recentRaw
    : copy.inputPlaceholder;

  const quickChips = copy.quickActions[appKey] ?? copy.quickActions.home;

  return (
    <div className="relative flex h-full w-full min-w-[280px] flex-1 flex-col bg-transparent">
      <div
        id={presentation?.contentId}
        role="region"
        aria-label={copy.surfaceLabel}
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-hidden",
          compact &&
            "mx-3 rounded-t-2xl border border-b-0 border-border-subtle bg-background shadow-[0_-8px_32px_rgba(0,0,0,0.08)]",
        )}
        style={{
          display: compact && !presentation?.expanded ? "none" : undefined,
        }}
      >
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-background/70 px-3">
          {compact && presentation?.dragHandle}
          <BrowserAgentPicker
            activeAgent={activeAgent}
            agents={primaryAgents}
            activeAgentId={agentName}
          />
          <span
            data-testid="workbench-ai-app-badge"
            className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
            title={appLabel}
          >
            · {appLabel}
          </span>
          {(thread.isLoading || busy) && (
            <button
              type="button"
              onClick={stopAll}
              className="flex shrink-0 items-center gap-1 rounded bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive transition-colors hover:bg-destructive/20"
            >
              <StopCircleIcon className="size-3" />
              {copy.stop}
            </button>
          )}
          <button
            type="button"
            data-testid="workbench-ai-mode-toggle"
            aria-pressed={autoDrive}
            onClick={() => setAutoDrive((prev) => !prev)}
            title={autoDrive ? copy.autoModeTooltip : copy.readModeTooltip}
            className={cn(
              "shrink-0 rounded px-1.5 py-0.5 text-xs font-medium transition-colors",
              autoDrive
                ? "bg-primary/12 text-primary"
                : "border border-border text-muted-foreground hover:bg-muted",
            )}
          >
            {autoDrive ? copy.autoMode : copy.readMode}
          </button>
          <button
            type="button"
            data-testid="workbench-ai-new-chat"
            onClick={resetChat}
            title={copy.newChat}
            aria-label={copy.newChat}
            className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <RotateCcwIcon className="size-3.5" />
          </button>
          {compact && presentation?.controls}
        </div>

        <div
          data-testid="workbench-ai-quick-actions"
          className="flex shrink-0 flex-wrap gap-1.5 border-b border-border-subtle bg-muted/20 px-3 py-2"
        >
          {quickChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              disabled={busy || thread.isLoading}
              onClick={() => {
                presentation?.setExpanded(true);
                sendPrompt(chip.prompt);
              }}
              className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-background px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-primary/5 disabled:pointer-events-none disabled:opacity-45"
            >
              <SparklesIcon className="size-3 text-primary" />
              <span>{chip.label}</span>
            </button>
          ))}
        </div>

        {pendingConfirmations.length > 0 && (
          <div
            data-testid="workbench-ai-confirmations"
            className="shrink-0 space-y-2 border-b border-border-subtle bg-warning/10 px-3 py-2"
          >
            {pendingConfirmations.map((pending) => (
              <div
                key={pending.id}
                className="rounded-lg border border-warning/35 bg-background/90 p-2.5 text-xs"
              >
                <div className="font-semibold text-warning">
                  {copy.confirmTitle}
                </div>
                <div className="mt-1 text-muted-foreground">
                  {describeWorkbenchAction(pending.action)}
                </div>
                {pending.error && (
                  <div className="mt-1 text-warning">{pending.error}</div>
                )}
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void confirmAction(pending)}
                    className="rounded-md bg-warning px-2.5 py-1 font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    {copy.confirmExecute}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => dismissConfirmation(pending.id)}
                    className="rounded-md border border-border px-2.5 py-1 text-muted-foreground hover:bg-muted disabled:opacity-50"
                  >
                    {copy.confirmCancel}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div
          ref={listRef}
          className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3"
        >
          {thread.messages.length === 0 && !thread.isLoading && (
            <div className="flex h-full flex-col items-center justify-center px-4 text-center text-xs text-muted-foreground">
              <SparklesIcon className="mb-2 size-6 opacity-50" />
              <p className="max-w-xs leading-relaxed">{copy.emptyHint}</p>
            </div>
          )}

          {thread.messages.map((message, index) => {
            const isUser = isHumanMessage(message);
            const isAi = isAIMessage(message);
            if (!isUser && !isAi) return null;
            const raw = extractMessageText(message.content);
            const displayText = isUser
                ? visibleWorkbenchRequest(raw)
              : stripActionBlocks(raw);
            const messageKey =
              typeof message.id === "string" && message.id
                ? message.id
                : `idx:${index}`;
            const turnLog = actionLogs[messageKey];
            if (!displayText && !turnLog) return null;

            return (
              <div
                key={messageKey}
                className={cn(
                  "rounded-xl px-3 py-2 text-[13px] leading-relaxed",
                  isUser
                    ? "ml-6 bg-primary/10 text-foreground"
                    : "mr-6 border border-border-subtle bg-muted/35 text-foreground",
                )}
              >
                {displayText ? (
                  <div className="whitespace-pre-wrap break-words">
                    {displayText}
                  </div>
                ) : null}
                {turnLog ? (
                  <div className="mt-1.5 text-xs text-muted-foreground">
                    {turnLog.failedError
                      ? copy.actionFailedLabel(turnLog.failedError)
                      : copy.actionSuccessLabel(turnLog.okCount)}
                  </div>
                ) : null}
              </div>
            );
          })}

          {(thread.isLoading || busy) && (
            <div className="mr-6 flex items-center gap-2 rounded-xl border border-border-subtle bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
              <Loader2Icon className="size-3.5 animate-spin" />
              <span>
                {busy ? copy.executingActions : copy.thinking}
              </span>
            </div>
          )}
        </div>
      </div>

      {visibleError && (
        <div
          role="alert"
          className="shrink-0 border-t border-destructive/20 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {visibleError}
        </div>
      )}
      {compact && (
        <button
          type="button"
          aria-label={
            presentation?.expanded ? copy.collapseHistory : copy.expandHistory
          }
          aria-expanded={presentation?.expanded}
          aria-controls={presentation?.contentId}
          onClick={() => presentation?.setExpanded(!presentation.expanded)}
          className={cn(
            "mx-3 flex h-[38px] shrink-0 items-start gap-3 border border-border-subtle bg-background/95 px-3 pt-2 text-xs text-muted-foreground backdrop-blur-xl transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            presentation?.expanded ? "border-t-0" : "rounded-t-2xl",
          )}
        >
          <span className="shrink-0">
            {presentation?.expanded ? copy.collapseLabel : copy.recentLabel}
          </span>
          <span className="min-w-0 flex-1 truncate text-left">
            {recentText}
          </span>
          {presentation?.expanded ? (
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
            : "h-[62px] border-t border-border-subtle bg-background p-2",
        )}
      >
        <div className="flex w-full items-center gap-2 rounded-full px-1 py-1">
          {compact && (
            <button
              type="button"
              aria-label={copy.quickToolsTooltip}
              title={copy.quickToolsTooltip}
              onClick={() => presentation?.setExpanded(true)}
              className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <PlusIcon className="size-4" />
            </button>
          )}
          {compact && (thread.isLoading || busy) && (
            <Loader2Icon
              className="size-4 shrink-0 animate-spin text-muted-foreground"
              aria-label={copy.thinking}
            />
          )}
          <textarea
            ref={inputRef}
            data-testid="workbench-ai-input"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={copy.inputPlaceholder}
            aria-label={copy.inputPlaceholder}
            rows={1}
            className="max-h-32 min-h-[24px] min-w-0 flex-1 resize-none bg-transparent text-sm outline-none"
          />
          <button
            type="button"
            data-testid="workbench-ai-send"
            onClick={() => sendPrompt(input)}
            disabled={!input.trim() || thread.isLoading || busy}
            className="grid size-8 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:bg-muted disabled:text-muted-foreground"
            title={copy.sendLabel}
            aria-label={copy.sendLabel}
          >
            <SendIcon className="size-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
