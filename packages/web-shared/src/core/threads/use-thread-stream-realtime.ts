/**
 * Realtime-backed implementation of `useThreadStream`.
 *
 * It opens the realtime WebSocket, maps `Conversation` to the
 * `AgentThreadState` shape consumed by workspace pages, and exposes
 * live tool events derived from realtime items.
 */

import { useCallback, useContext, useEffect, useMemo, useRef } from "react";
import { QueryClientContext } from "@tanstack/react-query";

import type { LiveToolEvent } from "@/components/workspace/live-tool-timeline";
import type { BaseStream } from "@/core/api/use-stream-types";
import {
  permissionRuntimeConfig,
  type ApprovalPolicy,
  type NetworkAccessMode,
  type SandboxPolicy,
} from "@/core/permissions";
import {
  useRealtimeThread,
  type StreamVitals,
  type ThreadConnectionPhase,
} from "@/core/realtime";
import { COMPANION_ACTIVITY_EVENT } from "@/core/realtime/companion-activity";
import type {
  Conversation,
  Item,
  PendingApproval,
  Turn,
} from "@/core/realtime/items";
import type { ToolEndEvent } from "@/core/threads/hooks";
import {
  conversationIsLoading,
  conversationLastError,
  conversationStreamingMessage,
  conversationToAgentThreadState,
} from "@/core/threads/realtime-adapter";
import type { AgentThreadState } from "@/core/threads/types";
import { swallow } from "@/core/utils/log";
import { useOptionalAuth } from "@/providers/AuthProvider";

import { queuesGroupInput } from "./group-turn-policy";
import {
  liveToolEventsFromConversation,
  liveToolEventsFromLastTurn,
} from "./realtime-live-event-cache";
import { commandExecutionToolName } from "./realtime-tool-compat";
import { useTeamThreadUpdateRefresh } from "./use-team-thread-refresh";
import {
  isSameThreadEpoch,
  type SendMessageFn,
  type ThreadEpoch,
  useThreadStreamDelivery,
} from "./use-thread-stream-delivery";

export { uploadPromptInputFiles } from "./attachment-upload";
export {
  liveToolEventsFromConversation,
  liveToolEventsFromLastTurn,
} from "./realtime-live-event-cache";

/** File payload accepted by `sendMessage`. */
export interface FileInMessage {
  file_id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
}

/** Full BaseStream shape consumed by workspace pages. */
type ExposedRealtimeThread = Omit<BaseStream<AgentThreadState>, "stop"> & {
  stop: (activeTaskId?: string) => Promise<void>;
  connectionPhase: ThreadConnectionPhase;
  readyForMutations: boolean;
  lastTurnStatus?: Turn["status"];
  turns: readonly Turn[];
  /** The engine's own usage report (thread/tokenUsage/updated), if any. */
  tokenUsage?: Record<string, unknown> | null;
};

export type UseThreadStreamRealtimeResult = readonly [
  ExposedRealtimeThread & { vitals: StreamVitals },
  SendMessageFn,
  boolean,
  LiveToolEvent[],
  LiveToolEvent[],
  {
    pendingApprovals: PendingApproval[];
    loadedItemIds: string[];
    resolveApproval: (
      requestId: string | number,
      accept: boolean,
      preparedRoles?: Record<string, string>,
    ) => void;
    hasMoreTurns: boolean;
    loadOlderTurns: () => Promise<void>;
  },
];

export interface UseThreadStreamRealtimeOptions {
  threadId: string;
  /** Persisted "remember this model" picked by the page header. */
  model?: string;
  /** Default approval policy for new turns. Code page is permissive. */
  approvalPolicy?: ApprovalPolicy;
  /** Sandbox policy paired with the permission preset. */
  sandboxPolicy?: SandboxPolicy;
  /** Lifecycle callbacks derived from realtime conversation transitions. */
  onStart?: (threadId: string) => void;
  onFinish?: (state: AgentThreadState) => void;
  onToolEnd?: (event: ToolEndEvent) => void;
  /** Opaque settings bag surfaced to the server as turn context. */
  context?: unknown;
}

function activeConversationThreadId(
  conv: Conversation,
  fallbackThreadId: string,
): string {
  const lastTurnThreadId = conv.turns[conv.turns.length - 1]?.threadId;
  if (lastTurnThreadId && lastTurnThreadId !== "new") {
    return lastTurnThreadId;
  }
  if (conv.threadId && conv.threadId !== "new") {
    return conv.threadId;
  }
  return fallbackThreadId;
}

export function useThreadStreamRealtime(
  opts: UseThreadStreamRealtimeOptions,
): UseThreadStreamRealtimeResult {
  const {
    threadId,
    model,
    approvalPolicy,
    sandboxPolicy,
    onStart,
    onFinish,
    onToolEnd,
    context,
  } = opts;
  const modelControlCache = useContext(QueryClientContext);
  const modelControlUser = useOptionalAuth()?.user;
  const modelControlPrincipal =
    modelControlUser?.actor_id || modelControlUser?.user_id || "local";
  const queuesGroup = queuesGroupInput(context);
  const realtime = useRealtimeThread({ threadId });
  const {
    state,
    connected,
    connectionPhase: realtimeConnectionPhase,
    readyForMutations: realtimeReadyForMutations,
    startTurn,
    steer,
    interrupt,
    resume,
    compact,
    resolveApproval,
    loadOlderTurns,
    vitals,
  } = realtime;
  // Keep the adapter tolerant of older injected realtime implementations and
  // test doubles while the public readiness contract rolls out.
  const readyForMutations =
    realtimeReadyForMutations ?? (connected && state.resumeState === "resumed");
  const connectionPhase: ThreadConnectionPhase =
    realtimeConnectionPhase ??
    (readyForMutations ? "ready" : connected ? "resuming" : "reconnecting");

  const threadEpochRef = useRef<ThreadEpoch>({
    threadId,
    generation: 0,
  });
  if (threadEpochRef.current.threadId !== threadId) {
    threadEpochRef.current = {
      threadId,
      generation: threadEpochRef.current.generation + 1,
    };
  }
  const threadEpoch = threadEpochRef.current;
  const isCurrentThreadEpoch = useCallback(
    (epoch: ThreadEpoch) => isSameThreadEpoch(epoch, threadEpochRef.current),
    [],
  );

  const permissionRuntime = useMemo(
    () =>
      permissionRuntimeConfig(
        (context as { permission_mode?: unknown } | null | undefined)
          ?.permission_mode,
        (context as { network_access?: NetworkAccessMode } | null | undefined)
          ?.network_access,
      ),
    [context],
  );
  const effectiveApprovalPolicy =
    approvalPolicy ?? permissionRuntime.approvalPolicy;
  const effectiveSandboxPolicy =
    sandboxPolicy ?? permissionRuntime.sandboxPolicy;

  const mapped = useMemo<AgentThreadState>(
    () => conversationToAgentThreadState(state),
    [state],
  );
  const isLoading = useMemo(() => conversationIsLoading(state), [state]);
  const runningTurnId = isLoading
    ? state.turns[state.turns.length - 1]?.id
    : undefined;

  const {
    isUploading,
    sendError,
    setSendErrorForEpoch,
    visibleMessages,
    isAwaitingTurnStart,
    sendMessage,
  } = useThreadStreamDelivery({
    threadId,
    threadEpoch,
    isCurrentThreadEpoch,
    readyForMutations,
    isLoading,
    runningTurnId,
    queuesGroup,
    mapped,
    model,
    modelControlCache,
    modelControlPrincipal,
    context,
    permissionRuntime,
    effectiveApprovalPolicy,
    effectiveSandboxPolicy,
    startTurn,
    steer,
  });

  const liveToolEvents = useMemo(
    () => liveToolEventsFromConversation(state),
    [state],
  );
  const lastTurnToolEvents = useMemo(
    () => liveToolEventsFromLastTurn(state),
    [state],
  );
  const approvalControls = useMemo(
    () => ({
      pendingApprovals: state.pendingApprovals,
      // Include items folded into process replay or coalesced by the adapter:
      // their room projections must not reappear as separate chat bubbles.
      loadedItemIds: state.turns.flatMap((turn) =>
        turn.items.map((item) => item.id),
      ),
      resolveApproval,
      // Backwards pagination — thread/resume returns the newest window
      // for large threads; older history pages in on demand.
      hasMoreTurns: state.hasMoreTurns,
      loadOlderTurns,
    }),
    [
      state.pendingApprovals,
      state.turns,
      resolveApproval,
      state.hasMoreTurns,
      loadOlderTurns,
    ],
  );

  const isUiLoading = isLoading || isAwaitingTurnStart;
  const realtimeError = useMemo(() => conversationLastError(state), [state]);
  const error = useMemo(
    () => (sendError ? new Error(sendError) : realtimeError),
    [sendError, realtimeError],
  );
  const streamingMessage = useMemo(
    () => conversationStreamingMessage(state),
    [state],
  );
  const isThreadLoading =
    state.resumeState === "resuming" && visibleMessages.length === 0;
  const activeThreadId = useMemo(
    () => activeConversationThreadId(state, threadId),
    [state, threadId],
  );

  // Lifecycle callbacks (onStart / onFinish / onToolEnd).
  const loadingLifecycleRef = useRef<
    (ThreadEpoch & { isLoading: boolean }) | null
  >(null);
  const toolStatusesRef = useRef<
    | (ThreadEpoch & {
        statuses: Map<string, Item["status"]>;
        callbacksArmed: boolean;
      })
    | null
  >(null);
  const callbacksRef = useRef({ onStart, onFinish, onToolEnd });
  useEffect(() => {
    callbacksRef.current = { onStart, onFinish, onToolEnd };
  }, [onStart, onFinish, onToolEnd]);

  useEffect(() => {
    if (!isCurrentThreadEpoch(threadEpoch)) return;
    const previous = loadingLifecycleRef.current;
    // Thread identity is part of the lifecycle state. In particular, an
    // active A followed by an idle B is not a busy -> idle edge for B.
    if (!previous || !isSameThreadEpoch(previous, threadEpoch)) {
      loadingLifecycleRef.current = { ...threadEpoch, isLoading };
      if (isLoading) {
        setSendErrorForEpoch(threadEpoch, null);
        try {
          callbacksRef.current.onStart?.(activeThreadId || "");
        } catch (e) {
          swallow(e);
        }
      }
      return;
    }
    // Edge: idle -> busy -> call onStart with the active thread id.
    if (!previous.isLoading && isLoading) {
      setSendErrorForEpoch(threadEpoch, null);
      try {
        callbacksRef.current.onStart?.(activeThreadId || "");
      } catch (e) {
        swallow(e);
      }
    }
    // Edge: busy -> idle -> call onFinish with the final state.
    if (previous.isLoading && !isLoading) {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(COMPANION_ACTIVITY_EVENT));
      }
      if (modelControlCache) {
        void modelControlCache.invalidateQueries({ queryKey: ["assistant", "activity"] });
        void modelControlCache.invalidateQueries({ queryKey: ["tasks"] });
      }
      try {
        callbacksRef.current.onFinish?.(mapped);
      } catch (e) {
        swallow(e);
      }
    }
    loadingLifecycleRef.current = { ...threadEpoch, isLoading };
  }, [
    activeThreadId,
    isCurrentThreadEpoch,
    isLoading,
    mapped,
    modelControlCache,
    setSendErrorForEpoch,
    threadEpoch,
  ]);

  useEffect(() => {
    if (!isCurrentThreadEpoch(threadEpoch)) return;
    const nextStatuses = new Map<string, Item["status"]>();
    for (const turn of state.turns) {
      for (const item of turn.items) {
        if (item.type !== "commandExecution" && item.type !== "mcpToolCall") {
          continue;
        }
        nextStatuses.set(item.id, item.status);
      }
    }
    const previous = toolStatusesRef.current;
    const previousForEpoch =
      previous && isSameThreadEpoch(previous, threadEpoch) ? previous : null;
    if (previousForEpoch?.callbacksArmed) {
      const cb = callbacksRef.current.onToolEnd;
      if (cb) {
        for (const turn of state.turns) {
          for (const item of turn.items) {
            const priorStatus = previousForEpoch.statuses.get(item.id);
            if (
              (item.type === "commandExecution" ||
                item.type === "mcpToolCall") &&
              item.status !== "inProgress" &&
              (priorStatus === "inProgress" ||
                (priorStatus === undefined && turn.status === "inProgress"))
            ) {
              try {
                cb({
                  name:
                    item.type === "commandExecution"
                      ? commandExecutionToolName(item)
                      : "mcp",
                  data: item,
                });
              } catch (e) {
                swallow(e);
              }
            }
          }
        }
      }
    }
    toolStatusesRef.current = {
      ...threadEpoch,
      statuses: nextStatuses,
      callbacksArmed:
        Boolean(previousForEpoch?.callbacksArmed) ||
        state.resumeState === "resumed",
    };
  }, [isCurrentThreadEpoch, state, threadEpoch]);

  // Stable `stop` ref so callers can `useRef(thread.stop)` without tearing on
  // every render. Concurrent calls share one interrupt request.
  const stopInFlightRef = useRef<{
    interrupt: typeof interrupt;
    promise: Promise<void>;
  } | null>(null);
  const stopRef = useRef<(activeTaskId?: string) => Promise<void>>(() => Promise.resolve());
  stopRef.current = (activeTaskId) => {
    const current = stopInFlightRef.current;
    if (current?.interrupt === interrupt) return current.promise;

    const operation = {
      interrupt,
      promise: Promise.resolve(),
    };
    operation.promise = (async () => {
      try {
        await interrupt(activeTaskId);
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent(COMPANION_ACTIVITY_EVENT));
        }
        if (modelControlCache) {
          void modelControlCache.invalidateQueries({ queryKey: ["assistant", "activity"] });
          void modelControlCache.invalidateQueries({ queryKey: ["tasks"] });
        }
      } finally {
        if (stopInFlightRef.current === operation) {
          stopInFlightRef.current = null;
        }
      }
    })();
    stopInFlightRef.current = operation;
    return operation.promise;
  };
  const stop = useCallback((activeTaskId?: string) => stopRef.current(activeTaskId), []);

  const refresh = useCallback(() => resume(), [resume]);
  const lastTurnStatus = state.turns.at(-1)?.status;
  useTeamThreadUpdateRefresh(threadId, lastTurnStatus, resume);

  const exposedThread = useMemo<
    ExposedRealtimeThread & { compact: typeof compact; vitals: typeof vitals }
  >(
    () => ({
      messages: visibleMessages,
      streamingMessage,
      subgraphStreams: {},
      values: mapped,
      isLoading: isUiLoading,
      isThreadLoading,
      error,
      stop,
      refresh,
      // Realtime sends through ``sendMessage`` -> ``startTurn`` (BaseStream shape compat).
      submit: () => {},
      threadId: activeThreadId || null,
      compact,
      vitals,
      connectionPhase,
      readyForMutations,
      lastTurnStatus,
      turns: state.turns,
      tokenUsage: state.tokenUsage,
    }),
    [
      mapped,
      visibleMessages,
      streamingMessage,
      isUiLoading,
      isThreadLoading,
      error,
      stop,
      refresh,
      activeThreadId,
      vitals,
      compact,
      connectionPhase,
      readyForMutations,
      lastTurnStatus,
      state.turns,
      state.tokenUsage,
    ],
  );

  return [
    exposedThread,
    sendMessage,
    isUploading,
    liveToolEvents,
    lastTurnToolEvents,
    approvalControls,
  ] as const;
}
