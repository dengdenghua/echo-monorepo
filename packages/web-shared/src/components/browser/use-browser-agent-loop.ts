import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";

import { isAIMessage, type Message } from "@/core/api/types";
import {
  recordBrowserAgentAudit,
  setBrowserAgentPermission,
  type BrowserAgentPermission,
} from "@/core/browser/agent-permissions";
import type { Translations } from "@/core/i18n/locales";
import { swallow } from "@/core/utils/log";
import {
  formatResults,
  parseActions,
  runActionWithRetry,
  runBrowserActionWithControl,
  runBrowserHandleActionWithControl,
  withActionTimeout,
  type ActionResult,
  type AgentAction,
  type BrowserControlOptions,
} from "./agentic-actions";
import {
  actionIdentity,
  confirmationPreflight,
  type PendingConfirmation,
  type PendingSiteAccess,
} from "./assistant-panel-confirmations";
import type { WebviewTabHandle } from "./webview-tab";

const MAX_AGENT_LOOP = 8;

interface ThreadLike {
  isLoading: boolean;
  messages: Message[];
}

interface UseBrowserAgentLoopParams {
  threadId: string;
  thread: ThreadLike;
  sendMessage: (
    threadId: string,
    payload: { text: string; files: never[] },
  ) => unknown;
  webviewHandle: WebviewTabHandle | null;
  activeTabIdRef: MutableRefObject<string | null>;
  activeTabUrl: string | undefined;
  activeOrigin: string | null;
  activeSitePermission: BrowserAgentPermission;
  busy: boolean;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setErrorMsg: Dispatch<SetStateAction<string | null>>;
  setPolicyVersion: Dispatch<SetStateAction<number>>;
  addPendingConfirmation: (action: AgentAction, result: ActionResult) => void;
  needsUserConfirmation: (result: ActionResult) => boolean;
  setPendingConfirmations: Dispatch<SetStateAction<PendingConfirmation[]>>;
  t: Translations;
}

/**
 * Manages the autonomous browser assistant action loop, site-access gating,
 * and sensitive-action confirmation state.
 */
export function useBrowserAgentLoop({
  threadId,
  thread,
  sendMessage,
  webviewHandle,
  activeTabIdRef,
  activeTabUrl,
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
}: UseBrowserAgentLoopParams) {
  const [autoBrowse, setAutoBrowse] = useState(true);
  const [pendingSiteAccess, setPendingSiteAccess] =
    useState<PendingSiteAccess | null>(null);
  const [agentLoopActive, setAgentLoopActive] = useState(false);

  const lastProcessedAiIdRef = useRef<string | null>(null);
  const loopCountRef = useRef(0);
  const stopRequestedRef = useRef(false);

  useEffect(() => {
    lastProcessedAiIdRef.current = null;
    loopCountRef.current = 0;
    stopRequestedRef.current = false;
    setAgentLoopActive(false);
  }, [threadId]);

  const stopAgentLoop = useCallback(() => {
    stopRequestedRef.current = true;
    setAgentLoopActive(false);
    webviewHandle?.setControlIndicator?.("paused", {
      reason: "operator_stop",
    });
    void sendMessage(threadId, {
      text: t.browser.assistant.stopAgentMessage,
      files: [],
    });
  }, [sendMessage, threadId, t, webviewHandle]);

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
    [activeTabIdRef, webviewHandle],
  );

  useEffect(() => {
    if (thread.isLoading && autoBrowse) setAgentLoopActive(true);
  }, [thread.isLoading, autoBrowse]);

  useEffect(() => {
    if (!autoBrowse || thread.isLoading || busy) return;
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
      lastProcessedAiIdRef.current = aiId;
      loopCountRef.current = 0;
      setAgentLoopActive(false);
      return;
    }
    if (!activeOrigin || activeSitePermission === "block") {
      lastProcessedAiIdRef.current = aiId;
      const origin = activeOrigin ?? activeTabUrl ?? "internal-page";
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

    const useHandleBridge = Boolean(webviewHandle && !window.echo);
    const api = window.echo;
    const wcId = webviewHandle?.getWebContentsId();
    if (!useHandleBridge && (!api || wcId == null)) {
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
            useHandleBridge && webviewHandle
              ? runBrowserHandleActionWithControl(webviewHandle, action, {
                  control,
                })
              : runBrowserActionWithControl(
                  action,
                  () =>
                    runActionWithRetry(api!, wcId!, action, {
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
          if (useHandleBridge && needsUserConfirmation(r)) {
            addPendingConfirmation(action, r);
            stopRequestedRef.current = true;
            setAgentLoopActive(false);
            break;
          }
          if (action.type === "wait" || action.type === "navigate") {
            await new Promise((res) => setTimeout(res, 300));
          }
        }
        // Both branches must widen to the handle shape: the IPC fallback returns
        // required `truncated`/`textLength`, so letting inference pick it would
        // reject the optional-field handle result below.
        const pageInfo = await withActionTimeout<
          Awaited<ReturnType<WebviewTabHandle["extractText"]>>
        >(
          useHandleBridge && webviewHandle
            ? webviewHandle.extractText()
            : api!.browser.extractText(wcId!),
          "extractText",
        ).catch(() => null);
        const pageInfoLite = pageInfo
          ? {
              url: pageInfo.url,
              title: pageInfo.title,
              text: pageInfo.text,
              ...("pageAgent" in pageInfo
                ? { pageAgent: pageInfo.pageAgent }
                : {}),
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
    needsUserConfirmation,
    buildBrowserControl,
    activeOrigin,
    activeSitePermission,
    activeTabUrl,
    activeTabIdRef,
    setBusy,
    setErrorMsg,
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
    [pendingSiteAccess, setPolicyVersion],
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
          origin: activeOrigin ?? activeTabUrl ?? "internal-page",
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
      activeTabUrl,
      activeTabIdRef,
      setBusy,
      setErrorMsg,
      setPendingConfirmations,
    ],
  );

  const dismissPendingAction = useCallback(
    (id: string) => {
      setPendingConfirmations((prev) => prev.filter((item) => item.id !== id));
    },
    [setPendingConfirmations],
  );

  return {
    autoBrowse,
    setAutoBrowse,
    agentLoopActive,
    pendingSiteAccess,
    stopAgentLoop,
    resolveSiteAccess,
    confirmPendingAction,
    dismissPendingAction,
  };
}
