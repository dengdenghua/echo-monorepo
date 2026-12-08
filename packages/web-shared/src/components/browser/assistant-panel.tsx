/* Implementation note. */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import { useActiveAgentId } from "@/core/agents/active";
import { primaryPersonaRoster } from "@/core/agents/agent-list";
import { useAgents } from "@/core/agents/hooks";
import { isAIMessage, isHumanMessage } from "@/core/api/types";
import {
  BROWSER_AGENT_POLICY_EVENT,
  browserHttpOrigin,
  getBrowserAgentPermission,
} from "@/core/browser/agent-permissions";
import { useI18n } from "@/core/i18n/hooks";
import { useThreadStream } from "@/core/threads/hooks";
import { swallow } from "@/core/utils/log";
import { cn } from "@/lib/utils";
import {
  BROWSER_ACTION_PROTOCOL,
  pageContextBlock,
  visibleUserText,
  withActionTimeout,
  withModelContext,
  type ActionResult,
  type AgentAction,
} from "./agentic-actions";
import {
  BROWSER_ASSISTANT_ASK_EVENT,
  takeBrowserAssistantAsk,
} from "./assistant-ask";
import {
  actionIdentity,
  type PendingConfirmation,
} from "./assistant-panel-confirmations";
import {
  AssistantFooter,
  AssistantHeader,
  AssistantMessageList,
  AssistantPermissionAlerts,
  AssistantQuickActionsBar,
} from "./assistant-panel-sections";
import { useAssistantPresentation } from "./assistant-surface";
import { useBrowserStore } from "./browser-store";
import { useBrowserAgentLoop } from "./use-browser-agent-loop";
import type { WebviewTabHandle } from "./webview-tab";

interface Props {
  webviewHandle: WebviewTabHandle | null;
  /** Handles of other open tabs, for "引用标签页". */
  getTabHandle?: (tabId: string) => WebviewTabHandle | null;
  framed?: boolean;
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
  const [policyVersion, setPolicyVersion] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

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

  const protocolInjectedRef = useRef<Set<string>>(new Set());
  const activeTabIdRef = useRef<string | null>(activeTab?.id ?? null);
  useEffect(() => {
    activeTabIdRef.current = activeTab?.id ?? null;
  }, [activeTab?.id]);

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

  const {
    autoBrowse,
    setAutoBrowse,
    agentLoopActive,
    pendingSiteAccess,
    stopAgentLoop,
    resolveSiteAccess,
    confirmPendingAction,
    dismissPendingAction,
  } = useBrowserAgentLoop({
    threadId,
    thread,
    sendMessage,
    webviewHandle,
    activeTabIdRef,
    activeTabUrl: activeTab?.url,
    activeOrigin,
    activeSitePermission,
    busy,
    setBusy,
    setErrorMsg,
    setPolicyVersion,
    addPendingConfirmation,
    needsUserConfirmation,
    setPendingConfirmations,
    t,
  });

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
      className={cn(
        "relative flex h-full w-full min-w-[280px] flex-1 flex-col bg-transparent",
      )}
    >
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
        <AssistantHeader
          compact={compact}
          framed={framed}
          dragHandle={presentation?.dragHandle}
          controls={presentation?.controls}
          activeAgent={activeAgent}
          agents={primaryAgents}
          activeAgentId={agentName}
          activeTabTitle={activeTab?.title}
          agentLoopActive={agentLoopActive}
          autoBrowse={autoBrowse}
          onStopAgentLoop={stopAgentLoop}
          onToggleAutoBrowse={() => setAutoBrowse((v) => !v)}
          onClose={() => setCopilotOpen(false)}
          t={t}
        />

        <AssistantQuickActionsBar
          activeTab={activeTab}
          webviewHandle={webviewHandle}
          getTabHandle={getTabHandle}
          busy={busy}
          locale={locale}
          t={t}
          onAskWithPage={(instruction) => {
            void askWithPage(instruction);
          }}
        />

        <AssistantPermissionAlerts
          errorMsg={errorMsg}
          pendingSiteAccess={pendingSiteAccess}
          pendingConfirmations={pendingConfirmations}
          busy={busy}
          t={t}
          onResolveSiteAccess={resolveSiteAccess}
          onConfirmPendingAction={(pending) => {
            void confirmPendingAction(pending);
          }}
          onDismissPendingAction={dismissPendingAction}
        />

        <AssistantMessageList
          listRef={listRef}
          messages={thread.messages}
          isLoading={thread.isLoading}
          activeTabUrl={activeTab?.url}
          locale={locale}
          t={t}
        />
      </div>

      <AssistantFooter
        compact={compact}
        expanded={presentation?.expanded}
        contentId={presentation?.contentId}
        recentText={recentText}
        onToggleExpanded={() =>
          presentation?.setExpanded(!presentation.expanded)
        }
        onExpand={() => presentation?.setExpanded(true)}
        isLoading={thread.isLoading}
        gathering={gathering}
        otherTabs={otherTabs}
        referencedTabIds={referencedTabIds}
        onToggleTabReference={(tabId, checked) =>
          setReferencedTabIds((current) =>
            checked ? [...current, tabId] : current.filter((id) => id !== tabId),
          )
        }
        inputRef={inputRef}
        input={input}
        onInputChange={setInput}
        onKeyDown={onKey}
        onSend={() => {
          void send(input);
        }}
        t={t}
      />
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
