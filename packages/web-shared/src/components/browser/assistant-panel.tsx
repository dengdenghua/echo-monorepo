/* Implementation note. */

import {
  Loader2Icon,
  SendIcon,
  SparklesIcon,
  XIcon,
  FileTextIcon,
  LanguagesIcon,
  ListIcon,
  ChevronDownIcon,
  StopCircleIcon,
  PlusIcon,
  ChevronRightIcon,
  LayersIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import { swallow } from "@/core/utils/log";
import { useThreadStream } from "@/core/threads/hooks";
import { isAIMessage, isHumanMessage } from "@/core/api/types";
import { useI18n } from "@/core/i18n/hooks";
import { datetimeWeatherCopy } from "@/core/i18n/locales/datetime-weather";
import { useActiveAgentId } from "@/core/agents/active";
import { useAgents } from "@/core/agents/hooks";
import { primaryPersonaRoster } from "@/core/agents/agent-list";
import { BrowserAgentPicker as AgentPicker } from "./browser-agent-picker";
import {
  BROWSER_AGENT_POLICY_EVENT,
  browserHttpOrigin,
  getBrowserAgentPermission,
  recordBrowserAgentAudit,
  setBrowserAgentPermission,
} from "@/core/browser/agent-permissions";
import { translateTabInPlace } from "@/core/browser/page-translation";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

import {
  BROWSER_ACTION_PROTOCOL,
  formatResults,
  parseActions,
  runActionWithRetry,
  runBrowserActionWithControl,
  runBrowserHandleActionWithControl,
  withActionTimeout,
  type AgentAction,
  type ActionResult,
  type BrowserControlOptions,
  pageContextBlock,
  visibleUserText,
  withModelContext,
} from "./agentic-actions";
import {
  BROWSER_ASSISTANT_ASK_EVENT,
  takeBrowserAssistantAsk,
} from "./assistant-ask";
import { useBrowserStore } from "./browser-store";
import { QuickAction } from "./assistant-quick-action";
import { useAssistantPresentation } from "./assistant-surface";

import type { WebviewTabHandle } from "./webview-tab";

interface Props {
  webviewHandle: WebviewTabHandle | null;
  /** Handles of other open tabs, for "引用标签页". */
  getTabHandle?: (tabId: string) => WebviewTabHandle | null;
  framed?: boolean;
}

interface PendingConfirmation {
  id: string;
  action: AgentAction;
  error?: string;
  detail?: Record<string, unknown>;
  createdAt: number;
}

interface PendingSiteAccess {
  origin: string;
  aiMessageId: string;
}

export function AssistantPanel({
  webviewHandle,
  getTabHandle,
  framed = false,
}: Props) {
  const presentation = useAssistantPresentation();
  const compact = presentation?.compact === true;
  const { t, locale } = useI18n();
  const { activeTab, state, setCopilotOpen, setCopilotWidth } =
    useBrowserStore();
  const [input, setInput] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // Last page URL whose text went to the model, per conversation, so the
  // same page is not resent on every turn.
  const pageContextUrlRef = useRef(new Map<string, string>());
  const [referencedTabIds, setReferencedTabIds] = useState<string[]>([]);
  const [gathering, setGathering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingConfirmations, setPendingConfirmations] = useState<
    PendingConfirmation[]
  >([]);
  const [pendingSiteAccess, setPendingSiteAccess] =
    useState<PendingSiteAccess | null>(null);
  const [policyVersion, setPolicyVersion] = useState(0);
  const [researchLog, setResearchLog] = useState<never[]>([]); // removed recorder log
  const listRef = useRef<HTMLDivElement>(null);

  // Implementation note.
  // Implementation note.
  const activeAgentId = useActiveAgentId();
  const agentName = activeAgentId ?? "general";
  const { agents } = useAgents();
  const primaryAgents = useMemo(() => primaryPersonaRoster(agents), [agents]);
  const activeAgent = useMemo(
    () => primaryAgents.find((a) => a.name === agentName) ?? null,
    [agentName, primaryAgents],
  );
  const activeOrigin = useMemo(
    () => browserHttpOrigin(activeTab?.url),
    [activeTab?.url],
  );
  const [activeSitePermission, setActiveSitePermission] = useState(() =>
    getBrowserAgentPermission(activeTab?.url),
  );

  useEffect(() => {
    setActiveSitePermission(getBrowserAgentPermission(activeTab?.url));
  }, [activeTab?.url, policyVersion]);

  useEffect(() => {
    const refresh = () => setPolicyVersion((value) => value + 1);
    window.addEventListener(BROWSER_AGENT_POLICY_EVENT, refresh);
    return () =>
      window.removeEventListener(BROWSER_AGENT_POLICY_EVENT, refresh);
  }, []);

  // Implementation note.
  // Implementation note.
  const threadId = useMemo(
    () => `assistant:${activeTab?.id ?? "none"}:${agentName}`,
    [activeTab?.id, agentName],
  );

  const [thread, sendMessage] = useThreadStream({
    threadId,
    context: { agent_name: agentName, mode: "chat" },
  });
  const expandConversation = presentation?.setExpanded;
  const recentMessage = [...thread.messages]
    .reverse()
    .find((message) => isAIMessage(message) || isHumanMessage(message));
  const recentRaw = recentMessage
    ? typeof recentMessage.content === "string"
      ? recentMessage.content
      : recentMessage.content
          .filter((part) => part.type === "text")
          .map((part) => (part as { text: string }).text)
          .join(" ")
    : "";
  const recentText = (
    recentMessage && isHumanMessage(recentMessage)
      ? visibleUserText(recentRaw, [BROWSER_ACTION_PROTOCOL])
      : recentRaw
  )
    .replace(/\s+/g, " ")
    .trim();
  useEffect(() => {
    if (
      compact &&
      (thread.isLoading ||
        errorMsg ||
        pendingSiteAccess ||
        pendingConfirmations.length)
    ) {
      expandConversation?.(true);
    }
  }, [
    compact,
    thread.isLoading,
    errorMsg,
    pendingSiteAccess,
    pendingConfirmations.length,
    expandConversation,
  ]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [thread.messages.length, thread.isLoading]);

  // ── Agentic loop ──────────────────────────────────────
  // Implementation note.
  // Implementation note.
  // Implementation note.
  const [autoBrowse, setAutoBrowse] = useState(true);
  const lastProcessedAiIdRef = useRef<string | null>(null);
  const protocolInjectedRef = useRef<Set<string>>(new Set());
  const loopCountRef = useRef(0);
  // Implementation note.
  const stopRequestedRef = useRef(false);
  const activeTabIdRef = useRef<string | null>(activeTab?.id ?? null);
  // Implementation note.
  // Implementation note.
  const [agentLoopActive, setAgentLoopActive] = useState(false);
  const MAX_AGENT_LOOP = 8;

  useEffect(() => {
    activeTabIdRef.current = activeTab?.id ?? null;
  }, [activeTab?.id]);

  // Implementation note.
  useEffect(() => {
    lastProcessedAiIdRef.current = null;
    loopCountRef.current = 0;
    stopRequestedRef.current = false;
    setAgentLoopActive(false);
  }, [threadId]);

  // Implementation note.
  // Implementation note.
  // Implementation note.
  const stopAgentLoop = useCallback(() => {
    stopRequestedRef.current = true;
    setAgentLoopActive(false);
    webviewHandle?.setControlIndicator?.("paused", {
      reason: "operator_stop",
    });
    // Implementation note.
    void sendMessage(threadId, {
      text: t.browser.assistant.stopAgentMessage,
      files: [],
    });
  }, [sendMessage, threadId, t, webviewHandle]);

  const addPendingConfirmation = useCallback(
    (action: AgentAction, result: ActionResult) => {
      const detail =
        result.detail && typeof result.detail === "object"
          ? (result.detail as Record<string, unknown>)
          : undefined;
      setPendingConfirmations((prev) => [
        ...prev.filter(
          (item) => actionIdentity(item.action) !== actionIdentity(action),
        ),
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          action,
          error: result.error,
          detail,
          createdAt: Date.now(),
        },
      ]);
    },
    [],
  );

  const buildBrowserControl = useCallback(
    (loopTabId: string | null): BrowserControlOptions => ({
      sessionId: `browser-${loopTabId || "active"}`,
      ownerId: "browser-assistant",
      ownerLabel: "Browser Assistant",
      surface: window.echo?.isElectron
        ? "electron_webview"
        : "backend_preview",
      targetId: loopTabId,
      getStopped: () =>
        stopRequestedRef.current || activeTabIdRef.current !== loopTabId,
      setIndicator: (mode, detail) =>
        webviewHandle?.setControlIndicator?.(mode, detail),
    }),
    [webviewHandle],
  );

  // Implementation note.
  // Implementation note.
  useEffect(() => {
    if (thread.isLoading && autoBrowse) setAgentLoopActive(true);
  }, [thread.isLoading, autoBrowse]);

  // Implementation note.
  useEffect(() => {
    if (!autoBrowse) return;
    if (thread.isLoading) return; // Implementation note.
    if (busy) return; // Implementation note.
    // Implementation note.
    if (stopRequestedRef.current) {
      stopRequestedRef.current = false;
      loopCountRef.current = 0;
      setAgentLoopActive(false);
      return;
    }
    const last = thread.messages[thread.messages.length - 1];
    if (!last || !isAIMessage(last)) return;
    const aiId = last.id ?? "";
    if (!aiId || lastProcessedAiIdRef.current === aiId) return;

    const text =
      typeof last.content === "string"
        ? last.content
        : last.content
            .filter(
              (c): c is { type: "text"; text: string } => c.type === "text",
            )
            .map((c) => c.text)
            .join("");
    const actions = parseActions(text);
    if (actions.length === 0) {
      // Implementation note.
      lastProcessedAiIdRef.current = aiId;
      loopCountRef.current = 0;
      setAgentLoopActive(false);
      return;
    }
    if (!activeOrigin || activeSitePermission === "block") {
      lastProcessedAiIdRef.current = aiId;
      const origin = activeOrigin ?? activeTab?.url ?? "internal-page";
      recordBrowserAgentAudit({
        origin,
        action: "site-access",
        outcome: "blocked",
        detail: "Agent access is blocked for this site",
      });
      void sendMessage(threadId, {
        text: `[浏览器权限] 已阻止智能体操作 ${origin}。可在浏览器数据与隐私中修改站点权限。`,
        files: [],
      });
      setAgentLoopActive(false);
      return;
    }
    if (activeSitePermission === "ask") {
      setPendingSiteAccess({ origin: activeOrigin, aiMessageId: aiId });
      setAgentLoopActive(false);
      return;
    }
    lastProcessedAiIdRef.current = aiId;

    if (webviewHandle && !window.echo) {
      const loopTabId = activeTabIdRef.current;
      const control = buildBrowserControl(loopTabId);
      if (loopCountRef.current >= MAX_AGENT_LOOP) {
        void sendMessage(threadId, {
          text: t.browser.assistant.maxLoopReached(MAX_AGENT_LOOP),
          files: [],
        });
        loopCountRef.current = 0;
        return;
      }
      loopCountRef.current += 1;

      void (async () => {
        setBusy(true);
        setErrorMsg(null);
        try {
          const results: ActionResult[] = [];
          for (const action of actions) {
            if (control.getStopped?.()) {
              results.push({
                action,
                ok: false,
                error: "browser control interrupted: operator_stop",
              });
              break;
            }
            const preflight = confirmationPreflight(action, t);
            if (preflight) {
              results.push(preflight);
              addPendingConfirmation(action, preflight);
              stopRequestedRef.current = true;
              setAgentLoopActive(false);
              break;
            }
            const r = await withActionTimeout(
              runBrowserHandleActionWithControl(webviewHandle, action, {
                control,
              }),
              action.type,
            );
            results.push(r);
            recordBrowserAgentAudit({
              origin: activeOrigin,
              action: actionIdentity(action),
              outcome: r.ok ? "allowed" : "failed",
              detail: r.error,
            });
            if (needsUserConfirmation(r)) {
              addPendingConfirmation(action, r);
              stopRequestedRef.current = true;
              setAgentLoopActive(false);
              break;
            }
            if (action.type === "wait" || action.type === "navigate") {
              await new Promise((res) => setTimeout(res, 300));
            }
          }
          const pageInfo = await withActionTimeout(
            webviewHandle.extractText(),
            "extractText",
          ).catch(() => null);
          const pageInfoLite = pageInfo
            ? {
                url: pageInfo.url,
                title: pageInfo.title,
                text: pageInfo.text,
                pageAgent: pageInfo.pageAgent,
              }
            : undefined;
          const summary = formatResults(results, pageInfoLite);
          void sendMessage(threadId, { text: summary, files: [] });
        } catch (err) {
          swallow(err);
          setErrorMsg(err instanceof Error ? err.message : String(err));
        } finally {
          setBusy(false);
        }
      })();
      return;
    }

    const api = window.echo;
    const wcId = webviewHandle?.getWebContentsId();
    if (!api || wcId == null) {
      void sendMessage(threadId, {
        text: t.browser.assistant.webviewNotReadyError,
        files: [],
      });
      return;
    }

    if (loopCountRef.current >= MAX_AGENT_LOOP) {
      void sendMessage(threadId, {
        text: t.browser.assistant.maxLoopReached(MAX_AGENT_LOOP),
        files: [],
      });
      loopCountRef.current = 0;
      return;
    }
    loopCountRef.current += 1;
    const loopTabId = activeTabIdRef.current;
    const control = buildBrowserControl(loopTabId);

    void (async () => {
      setBusy(true);
      setErrorMsg(null);
      try {
        const results: ActionResult[] = [];
        for (const action of actions) {
          if (control.getStopped?.()) {
            results.push({
              action,
              ok: false,
              error: "browser control interrupted: operator_stop",
            });
            break;
          }
          const preflight = confirmationPreflight(action, t);
          if (preflight) {
            results.push(preflight);
            addPendingConfirmation(action, preflight);
            stopRequestedRef.current = true;
            setAgentLoopActive(false);
            break;
          }
          const r = await withActionTimeout(
            runBrowserActionWithControl(
              action,
              () =>
                runActionWithRetry(api, wcId, action, {
                  navigate: (url: string) => {
                    webviewHandle?.loadURL(url);
                  },
                }),
              control,
            ),
            action.type,
          );
          results.push(r);
          recordBrowserAgentAudit({
            origin: activeOrigin,
            action: actionIdentity(action),
            outcome: r.ok ? "allowed" : "failed",
            detail: r.error,
          });
          // Implementation note.
          if (action.type === "wait" || action.type === "navigate") {
            await new Promise((res) => setTimeout(res, 300));
          }
        }
        // Implementation note.
        const pageInfo = await withActionTimeout(
          api.browser.extractText(wcId),
          "extractText",
        ).catch(() => null);
        const pageInfoLite = pageInfo
          ? {
              url: pageInfo.url,
              title: pageInfo.title,
              text: pageInfo.text,
            }
          : undefined;
        const summary = formatResults(results, pageInfoLite);
        // Implementation note.
        void sendMessage(threadId, { text: summary, files: [] });
      } catch (err) {
        swallow(err);
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    })();
  }, [
    autoBrowse,
    busy,
    sendMessage,
    t,
    thread.isLoading,
    thread.messages,
    threadId,
    webviewHandle,
    addPendingConfirmation,
    buildBrowserControl,
    activeOrigin,
    activeSitePermission,
    activeTab?.url,
  ]);

  const resolveSiteAccess = useCallback(
    (permission: "allow" | "block") => {
      if (!pendingSiteAccess) return;
      setBrowserAgentPermission(pendingSiteAccess.origin, permission);
      recordBrowserAgentAudit({
        origin: pendingSiteAccess.origin,
        action: "site-access",
        outcome: permission === "allow" ? "confirmed" : "blocked",
      });
      if (permission === "block") {
        lastProcessedAiIdRef.current = pendingSiteAccess.aiMessageId;
        stopRequestedRef.current = true;
      }
      setPendingSiteAccess(null);
      setPolicyVersion((value) => value + 1);
    },
    [pendingSiteAccess],
  );

  const confirmPendingAction = useCallback(
    async (pending: PendingConfirmation) => {
      if (!webviewHandle) return;
      setBusy(true);
      setErrorMsg(null);
      const loopTabId = activeTabIdRef.current;
      try {
        const result = await withActionTimeout(
          runBrowserHandleActionWithControl(webviewHandle, pending.action, {
            confirmDangerous: true,
            control: buildBrowserControl(loopTabId),
          }),
          pending.action.type,
        );
        recordBrowserAgentAudit({
          origin: activeOrigin ?? activeTab?.url ?? "internal-page",
          action: actionIdentity(pending.action),
          outcome: result.ok ? "confirmed" : "failed",
          detail: result.error,
        });
        setPendingConfirmations((prev) =>
          prev.filter((item) => item.id !== pending.id),
        );
        const pageInfo = await withActionTimeout(
          webviewHandle.extractText(),
          "extractText",
        ).catch(() => null);
        const pageInfoLite = pageInfo
          ? {
              url: pageInfo.url,
              title: pageInfo.title,
              text: pageInfo.text,
              pageAgent: pageInfo.pageAgent,
            }
          : undefined;
        const summary = `${t.browser.assistant.confirmedRiskyOperation}\n${formatResults([result], pageInfoLite)}`;
        void sendMessage(threadId, { text: summary, files: [] });
      } catch (err) {
        swallow(err);
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [
      sendMessage,
      threadId,
      webviewHandle,
      t,
      buildBrowserControl,
      activeOrigin,
      activeTab?.url,
    ],
  );

  const dismissPendingAction = useCallback((id: string) => {
    setPendingConfirmations((prev) => prev.filter((item) => item.id !== id));
  }, []);

  // Implementation note.
  // Implementation note.
  const buildOutgoingText = useCallback(
    (raw: string, context: readonly string[] = []): string => {
      const blocks: string[] = [];
      if (autoBrowse && !protocolInjectedRef.current.has(threadId)) {
        protocolInjectedRef.current.add(threadId);
        blocks.push(BROWSER_ACTION_PROTOCOL);
      }
      return withModelContext([...blocks, ...context], raw);
    },
    [autoBrowse, threadId],
  );

  // The current web page as model context: sent with the first question on
  // a page, then again only when the page changes (or when forced).
  const currentPageContext = useCallback(
    async (force: boolean): Promise<string | null> => {
      const url = activeTab?.url ?? "";
      // Resolve at read time: the tab's surface may have changed since render.
      const handle =
        (activeTab ? getTabHandle?.(activeTab.id) : null) ?? webviewHandle;
      if (!handle || !/^https?:\/\//i.test(url)) return null;
      if (!force && pageContextUrlRef.current.get(threadId) === url) return null;
      try {
        const page = await withActionTimeout(
          handle.extractText(),
          "extract page",
          6000,
        );
        pageContextUrlRef.current.set(threadId, url);
        return pageContextBlock(t.browser.assistant.currentPageLabel, page, {
          pageAgentLabel: t.browser.assistant.pageAgentCapabilityLabel,
        });
      } catch (err) {
        swallow(err);
        return null;
      }
    },
    [activeTab, getTabHandle, threadId, webviewHandle, t],
  );

  const otherTabs = useMemo(
    () =>
      state.tabs.filter(
        (tab) => tab.id !== activeTab?.id && /^https?:\/\//i.test(tab.url),
      ),
    [activeTab?.id, state.tabs],
  );

  const referencedTabsContext = useCallback(async (): Promise<string[]> => {
    const blocks: string[] = [];
    for (const tab of otherTabs) {
      if (!referencedTabIds.includes(tab.id)) continue;
      const handle = getTabHandle?.(tab.id);
      if (!handle) continue;
      try {
        const page = await withActionTimeout(
          handle.extractText(),
          "extract tab",
          6000,
        );
        blocks.push(
          pageContextBlock(`[另一个标签页] ${tab.title || tab.url}`, page, {
            maxChars: 6000,
          }),
        );
      } catch (err) {
        swallow(err);
      }
    }
    return blocks;
  }, [getTabHandle, otherTabs, referencedTabIds]);

  const send = useCallback(
    async (text: string, options: { pageBlock?: string } = {}) => {
      const request = text.trim();
      if (!request) return;
      setInput("");
      setGathering(true);
      try {
        const page = options.pageBlock ?? (await currentPageContext(false));
        const tabs = await referencedTabsContext();
        setReferencedTabIds([]);
        void sendMessage(threadId, {
          text: buildOutgoingText(request, [...(page ? [page] : []), ...tabs]),
          files: [],
        });
      } finally {
        setGathering(false);
      }
    },
    [
      buildOutgoingText,
      currentPageContext,
      referencedTabsContext,
      sendMessage,
      threadId,
    ],
  );

  // A question from the start page or the page's right-click menu arrives
  // here once this panel is open.
  useEffect(() => {
    const consume = () => {
      const request = takeBrowserAssistantAsk();
      if (!request) return;
      if (request.mode === "draft") {
        setInput(request.text);
        requestAnimationFrame(() => {
          const field = inputRef.current;
          field?.focus();
          field?.setSelectionRange(field.value.length, field.value.length);
        });
        return;
      }
      expandConversation?.(true);
      void send(request.text);
    };
    consume();
    window.addEventListener(BROWSER_ASSISTANT_ASK_EVENT, consume);
    return () =>
      window.removeEventListener(BROWSER_ASSISTANT_ASK_EVENT, consume);
  }, [expandConversation, send]);

  const onKey = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        void send(input);
      }
    },
    [input, send],
  );

  // Implementation note.
  // Quick actions always read the page fresh; the text goes to the model
  // as context, and the bubble shows only the instruction.
  const askWithPage = useCallback(
    async (instruction: string) => {
      const c = t.browser.assistant;
      if (!webviewHandle) {
        setErrorMsg(window.echo ? c.tabNotReadyError : c.needElectronError);
        return;
      }
      setBusy(true);
      setErrorMsg(null);
      try {
        const pageBlock = await currentPageContext(true);
        if (!pageBlock) throw new Error(c.tabNotReadyError);
        await send(instruction, { pageBlock });
      } catch (err) {
        swallow(err);
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [currentPageContext, send, webviewHandle, t],
  );

  // Implementation note.
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);
  const onResizeStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      dragRef.current = { startX: e.clientX, startW: state.copilotWidth };
      const onMove = (ev: MouseEvent) => {
        if (!dragRef.current) return;
        const delta = dragRef.current.startX - ev.clientX;
        setCopilotWidth(dragRef.current.startW + delta);
      };
      const onUp = () => {
        dragRef.current = null;
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [setCopilotWidth, state.copilotWidth],
  );

  return (
    <div
      // Implementation note.
      // Implementation note.
      // Implementation note.
      // Implementation note.
      // Implementation note.
      className={cn(
        "relative flex h-full w-full min-w-[280px] flex-1 flex-col bg-transparent",
      )}
    >
      {/* Implementation note. */}
      {!framed && (
        <div
          onMouseDown={onResizeStart}
          className="absolute left-0 top-0 z-10 h-full w-1 cursor-col-resize hover:bg-primary/30"
        />
      )}

      <div
        id={presentation?.contentId}
        role="region"
        aria-label="浏览器对话记录"
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-hidden",
          compact &&
            "mx-3 rounded-t-2xl border border-b-0 border-border-subtle bg-background shadow-[0_-8px_32px_rgba(0,0,0,0.08)]",
        )}
        style={{
          display: compact && !presentation?.expanded ? "none" : undefined,
        }}
      >
        {/* Implementation note. */}
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-white/24 bg-white/[0.06] px-3">
          {compact && presentation?.dragHandle}
          <AgentPicker
            activeAgent={activeAgent}
            agents={primaryAgents}
            activeAgentId={agentName}
          />
          {activeTab?.title && (
            <span
              className="min-w-0 flex-1 truncate text-mini text-muted-foreground"
              title={activeTab.title}
            >
              · {activeTab.title}
            </span>
          )}
          {/* Implementation note. */}
          {agentLoopActive && (
            <button
              onClick={stopAgentLoop}
              className="flex shrink-0 items-center gap-1 rounded bg-destructive/10 px-1.5 py-0.5 text-micro font-medium text-destructive transition-colors hover:bg-destructive/20 dark:text-destructive"
              title={t.browser.assistant.stopAgentTooltip}
            >
              <StopCircleIcon className="size-3" />
              {t.browser.assistant.stopAgent}
            </button>
          )}
          {/* Implementation note. */}
          <button
            onClick={() => setAutoBrowse((v) => !v)}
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
          {compact && presentation?.controls}
          {!framed && (
            <button
              onClick={() => setCopilotOpen(false)}
              className="grid size-7 shrink-0 place-items-center rounded text-muted-foreground hover:bg-white/18 hover:text-foreground"
              title={t.common.close}
            >
              <XIcon className="size-4" />
            </button>
          )}
        </div>

        {/* quick actions — they read the page, so not on Echo's own pages */}
        {activeTab?.url?.startsWith("echo://") ? null : (
        <div className="flex shrink-0 flex-wrap gap-1.5 border-b border-white/20 bg-white/[0.05] px-3 py-2">
          <QuickAction
            icon={FileTextIcon}
            label={t.browser.assistant.summarizePage}
            onClick={() => askWithPage(t.browser.assistant.summarizePagePrompt)}
            disabled={busy}
          />
          <QuickAction
            icon={ListIcon}
            label={t.browser.assistant.extractKeyPoints}
            onClick={() =>
              askWithPage(t.browser.assistant.extractKeyPointsPrompt)
            }
            disabled={busy}
          />
          <QuickAction
            icon={LanguagesIcon}
            label={t.browser.assistant.translateToChinese}
            onClick={() => {
              // Desktop: translate in place, like the address-bar button.
              const handle =
                (activeTab ? getTabHandle?.(activeTab.id) : null) ??
                webviewHandle;
              if (translateTabInPlace(activeTab, handle, locale)) return;
              askWithPage(t.browser.assistant.translateToChinesePrompt);
            }}
            disabled={busy}
          />
        </div>
        )}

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
                  onClick={() => resolveSiteAccess("allow")}
                  className="rounded bg-primary px-2 py-1 font-medium text-primary-foreground hover:bg-primary/90"
                >
                  允许此网站
                </button>
                <button
                  onClick={() => resolveSiteAccess("block")}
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
                    onClick={() => void confirmPendingAction(pending)}
                    disabled={busy}
                    className="rounded bg-warning px-2 py-1 font-medium text-white hover:bg-warning disabled:opacity-50"
                  >
                    {t.browser.assistant.confirmExecute}
                  </button>
                  <button
                    onClick={() => dismissPendingAction(pending.id)}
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

        {/* Implementation note. */}
        <div
          ref={listRef}
          className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3"
        >
          {thread.messages.length === 0 && !thread.isLoading && (
            <div className="flex h-full flex-col items-center justify-center text-center text-xs text-muted-foreground">
              <SparklesIcon className="mb-2 size-6 opacity-50" />
              <div>
                {activeTab?.url?.startsWith("echo://")
                  ? datetimeWeatherCopy(locale).browserAssistantEmptyHint
                  : t.browser.assistant.emptyHint}
              </div>
            </div>
          )}
          {thread.messages.map((m) => {
            const isUser = isHumanMessage(m);
            const isAi = isAIMessage(m);
            if (!isUser && !isAi) return null;
            const raw =
              typeof m.content === "string"
                ? m.content
                : m.content
                    .filter(
                      (c): c is { type: "text"; text: string } =>
                        c.type === "text",
                    )
                    .map((c) => c.text)
                    .join("");
            // The model also received the action protocol; the user sees
            // only what they typed.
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
                {/* Implementation note. */}
                <div className="whitespace-pre-wrap break-words">{text}</div>
              </div>
            );
          })}
          {thread.isLoading && (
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

        {/* input */}
      </div>
      {compact && (
        <button
          type="button"
          aria-label={presentation?.expanded ? "收起对话记录" : "展开对话记录"}
          aria-expanded={presentation?.expanded}
          aria-controls={presentation?.contentId}
          onClick={() => presentation?.setExpanded(!presentation.expanded)}
          className={cn(
            "mx-3 flex h-[38px] shrink-0 items-start gap-3 border border-border-subtle bg-background/95 px-3 pt-2 text-xs text-muted-foreground backdrop-blur-xl transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            presentation?.expanded ? "border-t-0" : "rounded-t-2xl",
          )}
        >
          <span className="shrink-0">
            {presentation?.expanded ? "收起对话" : "最近一条"}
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
              onClick={() => presentation?.setExpanded(true)}
              className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <PlusIcon className="size-4" />
            </button>
          )}
          {compact && thread.isLoading && (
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
                      setReferencedTabIds((current) =>
                        checked
                          ? [...current, tab.id]
                          : current.filter((id) => id !== tab.id),
                      )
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
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKey}
            placeholder={t.browser.assistant.inputPlaceholder}
            aria-label={t.browser.assistant.inputPlaceholder}
            rows={1}
            className="max-h-32 min-h-[24px] min-w-0 flex-1 resize-none bg-transparent text-sm outline-none"
          />
          <button
            type="button"
            onClick={() => void send(input)}
            disabled={!input.trim() || thread.isLoading || gathering}
            className="grid size-8 shrink-0 place-items-center rounded-full bg-foreground text-background transition-colors hover:bg-foreground/80 disabled:bg-muted disabled:text-muted-foreground"
            title={t.codeMode.send}
            aria-label={t.codeMode.send}
          >
            <SendIcon className="size-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

function needsUserConfirmation(result: ActionResult): boolean {
  if (result.ok) return false;
  if (!result.detail || typeof result.detail !== "object") return false;
  return (
    (result.detail as Record<string, unknown>).requiresConfirmation === true
  );
}

const SENSITIVE_ACTION_RE =
  /(submit|confirm|delete|remove|pay|payment|checkout|order|purchase|buy|login|signin|sign-in|logout|post|publish|send|save|upload|授权|确认|提交|删除|移除|支付|付款|下单|购买|登录|登出|发布|发送|保存|上传)/i;

function confirmationPreflight(
  action: AgentAction,
  t: {
    browser: {
      assistant: {
        confirmInputContent: string;
        confirmSubmitForm: string;
        confirmSensitiveClick: string;
        confirmSensitiveAction: string;
      };
    };
  },
): ActionResult | null {
  const reasons: string[] = [];
  if (action.type === "type" || action.type === "pageInput") {
    reasons.push(t.browser.assistant.confirmInputContent);
  }
  if (action.type === "press" && /^(enter|return)$/i.test(action.key)) {
    reasons.push(t.browser.assistant.confirmSubmitForm);
  }
  if (action.type === "click" && SENSITIVE_ACTION_RE.test(action.selector)) {
    reasons.push(t.browser.assistant.confirmSensitiveClick);
  }
  if (
    (action.type === "pageAction" || action.type === "pageCapability") &&
    SENSITIVE_ACTION_RE.test(action.id)
  ) {
    reasons.push(t.browser.assistant.confirmSensitiveAction);
  }
  if (reasons.length === 0) return null;
  return {
    action,
    ok: false,
    error: "requires user confirmation",
    detail: {
      requiresConfirmation: true,
      riskReasons: reasons,
      source: "echo-preflight",
    },
  };
}

function actionIdentity(action: AgentAction): string {
  if ("id" in action && typeof action.id === "string") {
    return `${action.type}:${action.id}`;
  }
  if ("selector" in action && typeof action.selector === "string") {
    return `${action.type}:${action.selector}`;
  }
  if (action.type === "press") return `${action.type}:${action.key}`;
  if (action.type === "navigate") return `${action.type}:${action.url}`;
  return action.type;
}

function describePendingAction(pending: PendingConfirmation): string {
  const action = pending.action;
  const reasons = Array.isArray(pending.detail?.riskReasons)
    ? pending.detail.riskReasons.filter(
        (item): item is string => typeof item === "string",
      )
    : [];
  const target =
    action.type === "pageCapability"
      ? `capability: ${action.id}`
      : action.type === "pageAction"
        ? `page action: ${action.id}`
        : action.type === "pageInput"
          ? `page input: ${action.id}`
          : action.type === "click"
            ? `click: ${action.selector}`
            : action.type === "type"
              ? `type: ${action.selector}`
              : action.type === "press"
                ? `press: ${action.key}`
                : action.type;
  const input =
    action.type === "pageCapability" && action.input
      ? ` · input=${JSON.stringify(action.input).slice(0, 180)}`
      : action.type === "pageInput"
        ? ` · text=${action.text.slice(0, 80)}`
        : action.type === "type"
          ? ` · text=${action.text.slice(0, 80)}`
          : "";
  const reasonText = reasons.length ? ` · risk=${reasons.join(", ")}` : "";
  return `${target}${input}${reasonText}`;
}
