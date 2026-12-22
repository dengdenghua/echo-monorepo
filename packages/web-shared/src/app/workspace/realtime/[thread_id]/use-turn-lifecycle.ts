import { backgroundResumeMessageId } from "@/core/threads/background-resume";
import { retryPendingMessage } from "@/core/threads/optimistic-messages";
import { useI18n } from "@/core/i18n/hooks";
import { composerActionsCopy } from "@/core/i18n/locales/composer-actions";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import type { useThreadChat } from "@/components/workspace/chats";
import { useThreadStopController } from "@/components/workspace/use-thread-stop-controller";
import {
  useAdoptCompareWinnerHandler,
  useRegenerateHandler,
} from "@/components/workspace/use-thread-page";
import { useHydrateMessageBranches } from "@/core/threads/message-branches";
import { eventBus } from "@/core/events";
import {
  QUICK_REPLY_EVENT,
  requiresDirectApproval,
  acceptQuickReply,
} from "@/core/messages/quick-reply";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import { usePauseTask, type useTasks } from "@/core/tasks/hooks";
import { consumePendingNewSession } from "@/core/threads/pending-new-session";
import { approvalNotice } from "@/core/messages/report-retry";

import type {
  RealtimeSendMessage,
  RealtimeSettings,
  RealtimeSettingsSetter,
  RealtimeThread,
  RealtimeTranslations,
} from "./realtime-page-types";

/**
 * Thread routes (embedded Design chats keep their query) and the sidebar
 * run-status badges keyed by those routes.
 */
export function useThreadRouting({
  activeAgentId,
  embeddedDesignChat,
  embeddedDesignProject,
  embeddedCreationSpace,
  embeddedCreativeProject,
  embeddedDesignParentOrigin,
  locationSearch = "",
}: {
  activeAgentId: string;
  embeddedDesignChat: boolean;
  embeddedDesignProject: string;
  embeddedCreationSpace: string;
  embeddedCreativeProject: string;
  embeddedDesignParentOrigin: string;
  locationSearch?: string;
}) {
  const threadRouteFor = useCallback(
    (id: string) => {
      const path = `/workspace/realtime/${encodeURIComponent(id)}`;
      if (!embeddedDesignChat) {
        return preserveWorkbenchPresentation(path, locationSearch);
      }
      const query = new URLSearchParams({ embedded: "design" });
      if (embeddedDesignProject) query.set("project", embeddedDesignProject);
      if (embeddedCreationSpace)
        query.set("creation_space", embeddedCreationSpace);
      if (embeddedCreativeProject)
        query.set("creative_project", embeddedCreativeProject);
      if (embeddedDesignParentOrigin !== window.location.origin) {
        query.set("design_parent_origin", embeddedDesignParentOrigin);
      }
      return preserveWorkbenchPresentation(
        `${path}?${query.toString()}`,
        locationSearch,
      );
    },
    [
      embeddedCreativeProject,
      embeddedCreationSpace,
      embeddedDesignChat,
      embeddedDesignProject,
      embeddedDesignParentOrigin,
      locationSearch,
    ],
  );
  const markSidebarThreadRunning = useCallback(
    (id: string) => {
      const targetThreadId = id.trim();
      if (!targetThreadId) return;
      eventBus.emit("thread:run-status", {
        href: threadRouteFor(targetThreadId),
        state: "running",
        threadId: targetThreadId,
      });
    },
    [threadRouteFor],
  );
  const clearSidebarThreadStatus = useCallback(
    (id: string) => {
      const targetThreadId = id.trim();
      if (!targetThreadId) return;
      eventBus.emit("thread:run-status", {
        href: threadRouteFor(targetThreadId),
        state: null,
        threadId: targetThreadId,
      });
    },
    [threadRouteFor],
  );
  const newThreadRouteForMode = useCallback(
    (mode: string, prompt?: string) => {
      const agentId =
        mode === "react" || mode === "deep" ? activeAgentId : "general";
      return preserveWorkbenchPresentation(
        taskWorkspaceRoute({ agentId, prompt }),
        locationSearch,
      );
    },
    [activeAgentId, locationSearch],
  );
  return {
    threadRouteFor,
    markSidebarThreadRunning,
    clearSidebarThreadStatus,
    newThreadRouteForMode,
  };
}

/**
 * If the first stream fails before onStart fires, isNewThread stays true
 * while a server receipt already rendered, producing a Welcome overlay on top
 * of the live conversation. Promote the /new route once the mapped server
 * state holds a message.
 */
export function useNewThreadRoutePromotion({
  threadId,
  isNewThread,
  persistedMessageCount,
  isLoading,
  setIsNewThread,
  threadRouteFor,
  stageThreadRoute,
  commitThreadRoute,
  localStartedThreadIdRef,
  onLocalThreadStart,
}: {
  threadId: string;
  isNewThread: boolean;
  persistedMessageCount: number;
  isLoading: boolean;
  setIsNewThread: ReturnType<typeof useThreadChat>["setIsNewThread"];
  threadRouteFor: (id: string) => string;
  stageThreadRoute: (path: string) => void;
  commitThreadRoute: () => void;
  localStartedThreadIdRef: { current: string | null };
  onLocalThreadStart: (threadId: string | null) => void;
}) {
  const fallbackStartedThreadIdRef = useRef<string | null>(null);

  // Only the mapped server state is an authoritative receipt here:
  // `thread.messages` also contains locally queued optimistic rows. Promoting
  // one of those rows would commit the UUID route, unmount this `/new`
  // connection, and discard the not-yet-delivered message.
  useEffect(() => {
    if (isNewThread && persistedMessageCount > 0) {
      if (isLoading) {
        fallbackStartedThreadIdRef.current = threadId;
        localStartedThreadIdRef.current = threadId;
        onLocalThreadStart(threadId);
      }
      setIsNewThread(false);
      const targetPath = threadRouteFor(threadId);
      // Same deferred route commit as onStart. This fallback can run before
      // the loading-edge callback on a fast first item; mutating the hash here
      // used to remount the page and interrupt the turn before any answer.
      stageThreadRoute(targetPath);
      eventBus.emit("thread:route-sync", {
        href: targetPath,
        threadId,
      });
      // A fast terminal failure can be reduced in one React batch, so the
      // usual loading edge never invokes onFinish. Commit immediately once
      // the first message is already terminal; otherwise `/new` remounts can
      // discard the only visible failure receipt and leave a ghost draft.
      if (!isLoading) {
        commitThreadRoute();
      }
    }
  }, [
    commitThreadRoute,
    isNewThread,
    persistedMessageCount,
    isLoading,
    localStartedThreadIdRef,
    onLocalThreadStart,
    setIsNewThread,
    stageThreadRoute,
    threadId,
    threadRouteFor,
  ]);

  useEffect(() => {
    if (isLoading || fallbackStartedThreadIdRef.current === null) return;
    if (
      localStartedThreadIdRef.current === fallbackStartedThreadIdRef.current
    ) {
      localStartedThreadIdRef.current = null;
    }
    fallbackStartedThreadIdRef.current = null;
    onLocalThreadStart(null);
  }, [isLoading, localStartedThreadIdRef, onLocalThreadStart]);
}

/**
 * 「环境受限」横幅授权：点「授权并重试」先写线程级 network_access，等它落到
 * settings.context 后再触发既有 regenerate —— 否则 sendMessage 的闭包仍拿着旧档。
 */
export function useNetworkAuthorizationRegen({
  threadId,
  settings,
  setSettings,
}: {
  threadId: string;
  settings: RealtimeSettings;
  setSettings: RealtimeSettingsSetter;
}) {
  const [pendingNetworkRegen, setPendingNetworkRegen] = useState<{
    threadId: string;
    tier: "common" | "full";
  } | null>(null);
  const pendingNetworkRegenRef = useRef(pendingNetworkRegen);
  pendingNetworkRegenRef.current = pendingNetworkRegen;
  const handleAuthorizeNetwork = useCallback(
    (tier: "common" | "full") => {
      if (pendingNetworkRegenRef.current?.threadId === threadId) return;
      const pending = { threadId, tier };
      pendingNetworkRegenRef.current = pending;
      setPendingNetworkRegen(pending);
      setSettings("context", {
        ...settings.context,
        network_access: tier,
      });
    },
    [setSettings, settings.context, threadId],
  );
  useEffect(() => {
    const pending = pendingNetworkRegenRef.current;
    if (!pending || pending.threadId === threadId) return;
    pendingNetworkRegenRef.current = null;
    setPendingNetworkRegen((current) => (current === pending ? null : current));
  }, [threadId]);
  useEffect(() => {
    if (!pendingNetworkRegen || pendingNetworkRegen.threadId !== threadId) {
      return;
    }
    if (settings.context.network_access !== pendingNetworkRegen.tier) return;
    if (pendingNetworkRegenRef.current !== pendingNetworkRegen) return;
    pendingNetworkRegenRef.current = null;
    setPendingNetworkRegen(null);
    window.dispatchEvent(
      new CustomEvent("echo:regenerate", { detail: { threadId } }),
    );
  }, [pendingNetworkRegen, settings.context.network_access, threadId]);
  return { pendingNetworkRegen, handleAuthorizeNetwork };
}

interface TurnSenderInput {
  threadId: string;
  isLoading: boolean;
  readyForMutations: boolean;
  sendMessage: RealtimeSendMessage;
  markSidebarThreadRunning: (id: string) => void;
}

/**
 * Auto-send a one-shot hand-off when a fresh thread is opened by the
 * Assistant timeout or a legacy on-demand-owned conversation migration.
 * Session storage is consumed once, so refresh cannot duplicate the send.
 */
export function usePendingNewSessionSend({
  threadId,
  isNewThread,
  readyForMutations,
  sendMessage,
  markSidebarThreadRunning,
}: Omit<TurnSenderInput, "isLoading"> & { isNewThread: boolean }) {
  const { locale } = useI18n();
  const pendingNewSessionSentRef = useRef(false);
  useEffect(() => {
    if (!isNewThread) {
      // The page component survives hash-route transitions. Reset the
      // one-shot latch when returning to an existing thread so a later Retry
      // can hand off and auto-send another fresh task.
      pendingNewSessionSentRef.current = false;
      return;
    }
    if (pendingNewSessionSentRef.current) return;
    // Do not consume the one-shot hand-off until this thread has crossed its
    // resume barrier. It stays in session storage across reconnects/reloads.
    if (!readyForMutations) return;
    const timer = window.setTimeout(() => {
      // Consumption happens inside the cancellable ready-state window. If the
      // connection drops during this short hand-off window, effect cleanup
      // leaves the prompt durable for the next successful resume.
      const pendingText = consumePendingNewSession(() =>
        toast.info(approvalNotice(locale.startsWith("zh"))),
      );
      if (!pendingText || pendingNewSessionSentRef.current) return;
      pendingNewSessionSentRef.current = true;
      markSidebarThreadRunning(threadId);
      void sendMessage(threadId, { text: pendingText, files: [] });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [
    isNewThread,
    threadId,
    sendMessage,
    markSidebarThreadRunning,
    readyForMutations,
    locale,
  ]);
}

/**
 * One-click sends that bypass the composer: quick-reply chips in messages,
 * follow-up suggestions and the retry/resume affordances.
 */
export function useDirectTurnSenders({
  threadId,
  isLoading,
  readyForMutations,
  sendMessage,
  markSidebarThreadRunning,
  messages,
}: TurnSenderInput & { messages: RealtimeThread["messages"] }) {
  const { locale } = useI18n();
  useEffect(() => {
    const handleQuickReply = (event: Event) => {
      if (isLoading || !readyForMutations) return;
      const reply = acceptQuickReply(event, threadId, messages.at(-1));
      if (!reply) return;
      markSidebarThreadRunning(threadId);
      void sendMessage(threadId, { ...reply, files: [] });
    };
    window.addEventListener(QUICK_REPLY_EVENT, handleQuickReply);
    return () => {
      window.removeEventListener(QUICK_REPLY_EVENT, handleQuickReply);
    };
  }, [
    messages,
    markSidebarThreadRunning,
    sendMessage,
    isLoading,
    readyForMutations,
    threadId,
  ]);

  // Follow-up suggestion chips: send the picked prompt as if the user typed it.
  const handleSendFollowUp = useCallback(
    (prompt: string) => {
      const text = prompt.trim();
      if (!text || isLoading || !readyForMutations || requiresDirectApproval(text)) return;
      markSidebarThreadRunning(threadId);
      void sendMessage(threadId, { text, files: [] });
    },
    [
      markSidebarThreadRunning,
      sendMessage,
      isLoading,
      readyForMutations,
      threadId,
    ],
  );
  const retryDispatchGuardRef = useRef<{ threadId: string; at: number } | null>(
    null,
  );
  const handleRetryTask = useCallback(() => {
    if (isLoading || !readyForMutations) return;
    // React updates the loading flag after this click returns. Guard the
    // short gap so a double click cannot enqueue a second optimistic row
    // before the eager outbound ledger becomes visible to the page.
    const now = Date.now();
    const previous = retryDispatchGuardRef.current;
    if (previous?.threadId === threadId && now - previous.at < 2_000) return;
    retryDispatchGuardRef.current = { threadId, at: now };
    markSidebarThreadRunning(threadId);

    const lastHuman = [...messages].reverse().find((m) => m.type === "human");
    if (
      lastHuman?.id &&
      lastHuman.additional_kwargs?.delivery_state === "failed"
    ) {
      retryPendingMessage(threadId, lastHuman.id);
      return;
    }

    // Both the transcript's Retry and the composer's Continue resume the
    // same task. The original request is already in the journal; replaying
    // it as a visible new turn duplicates the request and may restart work.
    void sendMessage(threadId, {
      text: composerActionsCopy(locale).resumePrompt,
      files: [],
      clientMessageId: backgroundResumeMessageId(),
    });
  }, [
    markSidebarThreadRunning,
    sendMessage,
    isLoading,
    readyForMutations,
    threadId,
    messages,
    locale,
  ]);
  return { handleSendFollowUp, handleRetryTask };
}

/** Every current-turn recovery control uses the same callback and click guard. */
export function useConversationTurnSenders(
  input: TurnSenderInput & { thread: RealtimeThread },
) {
  const senders = useDirectTurnSenders({
    ...input,
    messages: input.thread.messages,
  });
  const { thread, sendMessage, threadId } = input;
  const stopped =
    thread.lastTurnStatus === "interrupted" || thread.lastTurnStatus === "cancelled";
  // Regeneration after an explicit stop starts the original request again.
  // The hidden continuation prompt is reserved for recovering a failed task.
  const recoverable =
    !stopped && (Boolean(thread.error) || thread.lastTurnStatus === "failed");
  useHydrateMessageBranches(threadId, thread.messages, {
    enabled: thread.messages.length > 0,
  });
  useAdoptCompareWinnerHandler(thread, threadId);
  useRegenerateHandler(
    thread,
    sendMessage,
    threadId,
    recoverable ? senders.handleRetryTask : undefined,
  );
  return senders;
}

/** Stop pauses this thread's active background task as well as its stream. */
export function useRealtimeStopController({
  threadId,
  t,
  tasks,
  stopThread,
  isLoading,
}: {
  threadId: string;
  t: RealtimeTranslations;
  tasks: ReturnType<typeof useTasks>;
  stopThread: RealtimeThread["stop"];
  isLoading: boolean;
}) {
  const pauseTask = usePauseTask();
  const activeTaskIds = useMemo(
    () =>
      (tasks.data?.active ?? [])
        .filter((task) => task.thread_id === threadId)
        .map((task) => task.task_id),
    [tasks.data?.active, threadId],
  );
  const realtimeTaskId = activeTaskIds.find((id) => id.startsWith("trn_"));
  const backgroundTaskIds = activeTaskIds.filter((id) => !id.startsWith("trn_"));
  const pauseActiveTasks = useCallback(async () => {
    await Promise.all(
      backgroundTaskIds.map((taskId) =>
        pauseTask.mutateAsync({
          taskId,
          reason: "user_request",
          note: t.chatPage.stopNote,
        }),
      ),
    );
  }, [backgroundTaskIds, pauseTask, t.chatPage.stopNote]);
  const reportStopFailure = useCallback(() => {
    toast.error(t.chatPage.stopFailed);
  }, [t.chatPage.stopFailed]);
  return useThreadStopController({
    threadId,
    stopThread: () => stopThread(realtimeTaskId),
    pauseActiveTask: backgroundTaskIds.length > 0 ? pauseActiveTasks : undefined,
    isRunning: isLoading || Boolean(realtimeTaskId),
    onFailure: reportStopFailure,
  });
}
