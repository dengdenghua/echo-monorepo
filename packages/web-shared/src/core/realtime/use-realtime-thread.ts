// React hook bridging RealtimeClient + reducer to component state.
//
// Usage:
//
//   const { state, startTurn, resolveApproval } = useRealtimeThread({
//     threadId: "thread-abc",
//   });
//
// State is a Conversation; ``startTurn`` returns when the server emits
// turn/completed for that turn — or, if the socket drops mid-turn after
// its durable user-item receipt was observed, it resolves
// early and leaves turn-state recovery to reconnect + resume. It only
// rejects when the turn was never delivered. Approvals show up as
// ``state.pendingApprovals`` and are resolved via ``resolveApproval``.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { getToken } from "@/core/auth/api";
import { getBackendTransportBaseURL } from "@/core/config";

import { createDefaultClient, type RealtimeClient } from "./client";
import { JsonRpcErrorCode, type JsonRpcRequest } from "./envelope";
import { type Conversation, emptyConversation } from "./items";
import type { ReducerDiagnostic } from "./reducer";
import {
  createDefaultReplayCache,
  type ReplayCacheStore,
} from "./replay-cache";
import {
  appendStreamTelemetry,
  createStreamTurnTelemetry,
  type StreamTurnOutcome,
} from "./stream-telemetry";
import {
  emptyVitalsMarks,
  seedVitalsFromResumedTurn,
  type VitalsMarks,
} from "./stream-vitals";
import { createTurnDeliveryWatch } from "./turn-delivery";
import { useStreamVitals } from "./use-stream-vitals";
import {
  applyPreparedNotificationsToConversation,
  createIncomingApprovalHandler,
  createNotificationStreamHandlers,
} from "./realtime-thread-notifications";
import { createThreadRecoveryCoordinator } from "./realtime-thread-recovery";
import {
  type ApprovalResolver,
  isSameThreadEpoch,
  type ManualResumeBridge,
  mergeTurnSnapshots,
  type PreparedLiveNotification,
  RECOVERY_REQUEST_TIMEOUT_MS,
  RESUME_TURN_LIMIT,
  type ResumeResponse,
  type ThreadConnectionPhase,
  type ThreadEpoch,
  type TurnDeliveryWatch,
  type UseRealtimeThreadArgs,
  type UseRealtimeThreadValue,
  visibleConversationForThread,
  type WireNotification,
  WORK_ITEM_TYPES,
} from "./realtime-thread-types";

export type {
  ThreadConnectionPhase,
  UseRealtimeThreadArgs,
  UseRealtimeThreadValue,
} from "./realtime-thread-types";
export { visibleConversationForThread } from "./realtime-thread-types";

export function useRealtimeThread(
  args: UseRealtimeThreadArgs,
): UseRealtimeThreadValue {
  // React keeps this hook instance alive while the route swaps threads. A
  // synchronous generation invalidates public async operations on the first
  // render of B (and distinguishes A -> B -> A), before effect cleanup runs.
  const threadEpochRef = useRef<ThreadEpoch>({
    threadId: args.threadId,
    generation: 0,
  });
  if (threadEpochRef.current.threadId !== args.threadId) {
    threadEpochRef.current = {
      threadId: args.threadId,
      generation: threadEpochRef.current.generation + 1,
    };
  }
  const threadEpoch = threadEpochRef.current;
  const [state, setState] = useState<Conversation>(() =>
    emptyConversation(args.threadId),
  );
  const [connected, setConnected] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<{
    threadId: string;
    phase: ThreadConnectionPhase;
  }>(() => ({ threadId: args.threadId, phase: "connecting" }));

  // Pending approvals are surfaced through state, but the resolution
  // map (requestId → resolver) lives here so we can reply on the
  // socket without round-tripping through React render cycles.
  const approvalResolvers = useRef<Map<string | number, ApprovalResolver>>(
    new Map(),
  );
  // Client-side expiry timers, keyed like the resolvers. The server
  // denies on its own timeout (params.timeoutMs); these keep the
  // dialog from outliving that decision as a zombie prompt.
  const approvalTimers = useRef<
    Map<string | number, ReturnType<typeof setTimeout>>
  >(new Map());
  const clientRef = useRef<RealtimeClient | null>(null);
  // Public `resume()` lives outside the client lifecycle effect, while the
  // recovery coordinator's timers and single-flight flags must stay scoped to
  // that exact effect epoch. This bridge lets manual retries join the same
  // state machine without exposing mutable coordinator internals.
  const manualResumeBridgeRef = useRef<ManualResumeBridge | null>(null);
  // Streaming-vitals timestamps, mutated off the notification stream (no
  // re-render) and read by a ticking hook. A ref so the ``onNotification``
  // closure sees the live object across reconnects.
  const vitalsMarksRef = useRef<VitalsMarks>(emptyVitalsMarks());
  // Latest reduced snapshot for callbacks that don't want React's stale
  // closure semantics. Updated synchronously alongside ``setState``.
  const stateRef = useRef<Conversation>(state);
  // One-based physical event-log cursor returned by thread/resume. It is
  // intentionally independent of rendered item sequence: reconnect asks
  // only for turns changed after this durable server position.
  const resumeCursorRef = useRef<number | null>(null);
  // Stable identity of the append-only stream behind the numeric cursor.
  // If a log is replaced or restored, the server returns a full snapshot
  // instead of interpreting the old cursor inside unrelated history.
  const resumeStreamIdRef = useRef<string | null>(null);
  // Event ids whose physical log position has been observed by
  // thread/events. These can use the bounded FIFO because the resume cursor
  // is already beyond them.
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  // Live event ids without a confirmed log position. Never FIFO-trim these:
  // a slow/cross-worker poll may fetch the matching delta much later. A
  // fetched page moves the id into ``seenEventIdsRef``.
  const unconfirmedLiveEventIdsRef = useRef<Set<string>>(new Set());
  // IDs accepted from the socket but not yet committed by the React state
  // reducer. Durable polling must not treat these as applied: whichever path
  // folds first wins and the other observes the confirmed/applied ledger.
  const pendingLiveEventIdsRef = useRef<Set<string>>(new Set());
  const isCurrentThreadClient = useCallback(
    (epoch: ThreadEpoch, client: RealtimeClient): boolean =>
      isSameThreadEpoch(epoch, threadEpochRef.current) &&
      clientRef.current === client &&
      stateRef.current.threadId === epoch.threadId,
    [],
  );
  // Lazily created default replay cache (IndexedDB where available).
  // Explicit ``args.replayCache`` wins; ``null`` here means "not yet
  // created", so tests injecting their own store never pay for one.
  const defaultReplayCacheRef = useRef<ReplayCacheStore | null>(null);
  if (!defaultReplayCacheRef.current) {
    defaultReplayCacheRef.current = createDefaultReplayCache();
  }
  const replayCache = args.replayCache ?? defaultReplayCacheRef.current;
  // Delivery watches for in-flight turn/start requests.
  const turnDeliveryWatchesRef = useRef<Set<TurnDeliveryWatch>>(new Set());

  const onReducerDiagnostic = useCallback(
    (diagnostic: ReducerDiagnostic): void => {
      if (diagnostic.type !== "lateDeltaDropped") return;
      vitalsMarksRef.current.lateDeltaDrops += 1;
      if (import.meta.env.DEV) {
        console.warn(
          `[realtime] late delta dropped for ${diagnostic.kind} item ${diagnostic.itemId} (status=${diagnostic.itemStatus}, +${diagnostic.deltaLength} chars)`,
        );
      }
    },
    [],
  );

  const persistTurnTelemetry = useCallback(
    (turnId: string, outcome: StreamTurnOutcome, completedAt = Date.now()) => {
      const record = createStreamTurnTelemetry({
        threadId: args.threadId,
        turnId,
        outcome,
        marks: vitalsMarksRef.current,
        completedAt,
      });
      if (record) appendStreamTelemetry(record);
    },
    [args.threadId],
  );

  const applyNotificationEvents = useCallback(
    (notifications: PreparedLiveNotification[]) => {
      if (notifications.length === 0) return;
      setState((prev) => {
        const next = applyPreparedNotificationsToConversation(
          prev,
          notifications,
          {
            threadEpochRef,
            ledgers: {
              seenEventIdsRef,
              unconfirmedLiveEventIdsRef,
              pendingLiveEventIdsRef,
            },
            onReducerDiagnostic,
          },
        );
        stateRef.current = next;
        return next;
      });
    },
    [onReducerDiagnostic],
  );

  // Build/teardown the client when threadId changes.
  useEffect(() => {
    setState(emptyConversation(args.threadId));
    stateRef.current = emptyConversation(args.threadId);
    setConnectionStatus({ threadId: args.threadId, phase: "connecting" });
    resumeCursorRef.current = null;
    resumeStreamIdRef.current = null;
    vitalsMarksRef.current = emptyVitalsMarks();
    const resolvers = approvalResolvers.current;
    const timers = approvalTimers.current;
    const ledgers = {
      seenEventIdsRef,
      unconfirmedLiveEventIdsRef,
      pendingLiveEventIdsRef,
    };
    ledgers.seenEventIdsRef.current.clear();
    ledgers.unconfirmedLiveEventIdsRef.current.clear();
    ledgers.pendingLiveEventIdsRef.current.clear();

    const { onIncomingRequest, clearOnSocketDrop } =
      createIncomingApprovalHandler({
        approvalResolvers,
        approvalTimers,
        setState,
        stateRef,
      });

    const setConnectionPhase = (phase: ThreadConnectionPhase): void => {
      setConnectionStatus((current) =>
        current.threadId === args.threadId && current.phase === phase
          ? current
          : { threadId: args.threadId, phase },
      );
    };

    const coordinator = createThreadRecoveryCoordinator({
      threadId: args.threadId,
      threadEpoch,
      threadEpochRef,
      clientRef,
      stateRef,
      setState,
      setConnected,
      setConnectionPhase,
      resumeCursorRef,
      resumeStreamIdRef,
      vitalsMarksRef,
      ledgers,
      replayCache,
      clearApprovalsOnSocketDrop: clearOnSocketDrop,
    });

    const { onNotification, onNotificationBatch } =
      createNotificationStreamHandlers({
        threadId: args.threadId,
        threadEpoch,
        isCancelled: coordinator.isCancelled,
        ledgers,
        vitalsMarksRef,
        turnDeliveryWatchesRef,
        clientRef,
        persistTurnTelemetry,
        startTailPolling: coordinator.startTailPolling,
        observeTailTerminal: coordinator.observeTailTerminal,
        applyNotificationEvents,
      });

    const factory =
      args.clientFactory ??
      ((deps: {
        onIncomingRequest: (req: JsonRpcRequest) => Promise<unknown>;
        onNotification: (n: WireNotification) => void;
        onNotificationBatch?: (notifications: WireNotification[]) => void;
        onOpen?: () => void;
        onClose?: (code: number, reason: string) => void;
      }) =>
        createDefaultClient({
          baseURL: getBackendTransportBaseURL(),
          authToken: () => getToken(),
          onIncomingRequest: deps.onIncomingRequest,
          onNotification: deps.onNotification,
          onNotificationBatch: deps.onNotificationBatch,
          onOpen: deps.onOpen,
          onClose: deps.onClose,
        }));

    const client = factory({
      onIncomingRequest,
      onNotification,
      onNotificationBatch,
      onOpen: coordinator.handleOpen,
      onClose: coordinator.handleClose,
    });
    clientRef.current = client;
    const manualResumeBridge = coordinator.createManualResumeBridge(client);
    manualResumeBridgeRef.current = manualResumeBridge;
    coordinator.hydrateAndStart(client);

    return () => {
      coordinator.dispose();
      if (manualResumeBridgeRef.current === manualResumeBridge) {
        manualResumeBridgeRef.current = null;
      }
      client.close();
      for (const resolvePending of Array.from(resolvers.values())) {
        resolvePending({ action: "decline", reason: "client disconnected" });
      }
      clientRef.current = null;
      resolvers.clear();
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
      setConnected(false);
    };
  }, [
    args.threadId,
    args.clientFactory,
    replayCache,
    applyNotificationEvents,
    persistTurnTelemetry,
    threadEpoch,
  ]);

  const startTurn = useCallback<UseRealtimeThreadValue["startTurn"]>(
    async (input) => {
      const client = clientRef.current;
      if (!client) throw new Error("realtime client not ready");
      const watch = createTurnDeliveryWatch(input.clientItemId);
      turnDeliveryWatchesRef.current.add(watch);
      try {
        await client.request("turn/start", {
          threadId: args.threadId,
          queueIfBusy: true,
          input: [
            {
              type: "text",
              text: input.input,
              ...(input.attachments && input.attachments.length > 0
                ? { attachments: input.attachments }
                : {}),
              ...(input.metadata ? { metadata: input.metadata } : {}),
            },
          ],
          userItemId: watch.clientItemId,
          ...(input.cwd ? { cwd: input.cwd } : {}),
          approvalPolicy: input.approvalPolicy ?? "on-request",
          ...(input.sandboxPolicy
            ? { sandboxPolicy: input.sandboxPolicy }
            : {}),
          ...(input.planningMode ? { planningMode: input.planningMode } : {}),
          ...(input.effort ? { effort: input.effort } : {}),
          model: input.model,
          executionEngine: input.executionEngine ?? "auto",
          ...(input.topologyId ? { topologyId: input.topologyId } : {}),
        });
      } catch (err) {
        const persistedAfterStart = stateRef.current.turns.some((turn) =>
          turn.items.some((item) => item.id === watch.clientItemId),
        );
        if (!watch.delivered && !persistedAfterStart) throw err;
      } finally {
        turnDeliveryWatchesRef.current.delete(watch);
      }
    },
    [args.threadId],
  );

  const steer = useCallback<UseRealtimeThreadValue["steer"]>(
    async ({ input, itemId }) => {
      const client = clientRef.current;
      if (!client) throw new Error("realtime client not ready");
      const turns = stateRef.current.turns;
      const active = turns.length > 0 ? turns[turns.length - 1] : null;
      if (!active || active.status !== "inProgress") {
        throw new Error("there is no active turn to steer");
      }
      const text = input.trim();
      if (!text) return;
      const generatedId =
        itemId ??
        `itm_steer_${
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `${Date.now()}_${Math.random().toString(16).slice(2)}`
        }`;
      await client.request("turn/steer", {
        threadId: args.threadId,
        turnId: active.id,
        itemId: generatedId,
        text,
      });
    },
    [args.threadId],
  );

  const resolveApproval = useCallback<
    UseRealtimeThreadValue["resolveApproval"]
  >((requestId, accept, preparedRoles) => {
    const resolver = approvalResolvers.current.get(requestId);
    if (!resolver) return;
    resolver({
      action: accept ? "accept" : "decline",
      ...(preparedRoles ? { preparedRoles } : {}),
    });
  }, []);

  const resume = useCallback(async () => {
    const client = clientRef.current;
    const operationEpoch = threadEpoch;
    const bridge = manualResumeBridgeRef.current;
    if (
      !client ||
      !bridge ||
      bridge.client !== client ||
      !isSameThreadEpoch(bridge.epoch, operationEpoch) ||
      !isCurrentThreadClient(operationEpoch, client)
    ) {
      return;
    }
    const recoverySeq = await bridge.begin();
    if (recoverySeq === null) return;
    const afterSequence = resumeCursorRef.current;
    const eventStreamId = resumeStreamIdRef.current;
    let result: ResumeResponse;
    try {
      result = await client.request<ResumeResponse>(
        "thread/resume",
        {
          threadId: operationEpoch.threadId,
          limit: RESUME_TURN_LIMIT,
          ...(afterSequence !== null ? { afterSequence } : {}),
          ...(afterSequence !== null && eventStreamId ? { eventStreamId } : {}),
        },
        { timeoutMs: RECOVERY_REQUEST_TIMEOUT_MS },
      );
    } catch (error) {
      if (
        !isCurrentThreadClient(operationEpoch, client) ||
        manualResumeBridgeRef.current !== bridge
      ) {
        return;
      }
      bridge.fail(recoverySeq, error);
      throw error;
    }
    if (
      !isCurrentThreadClient(operationEpoch, client) ||
      manualResumeBridgeRef.current !== bridge
    ) {
      return;
    }
    if (result.thread?.id && result.thread.id !== operationEpoch.threadId) {
      bridge.fail(recoverySeq, {
        code: JsonRpcErrorCode.INVALID_REQUEST,
        message: "thread/resume returned a different thread",
      });
      return;
    }
    if (!bridge.isCurrent(recoverySeq)) return;
    const serverTurns = result.turns ?? [];
    const projectedTurns =
      result.incremental === true
        ? mergeTurnSnapshots(stateRef.current.turns, serverTurns)
        : serverTurns;
    if (
      typeof result.nextEventSequence === "number" &&
      Number.isFinite(result.nextEventSequence) &&
      result.nextEventSequence >= 0
    ) {
      resumeCursorRef.current = result.nextEventSequence;
    }
    if (typeof result.eventStreamId === "string") {
      resumeStreamIdRef.current = result.eventStreamId;
    }
    setState((prev) => {
      if (
        !isCurrentThreadClient(operationEpoch, client) ||
        prev.threadId !== operationEpoch.threadId
      ) {
        return prev;
      }
      const turns =
        result.incremental === true
          ? mergeTurnSnapshots(prev.turns, serverTurns)
          : serverTurns;
      const next: Conversation = {
        ...prev,
        turns,
        resumeState: "resumed",
        hasMoreTurns:
          result.incremental === true
            ? prev.hasMoreTurns
            : result.hasMore === true,
      };
      const resumedActive = [...turns]
        .reverse()
        .find((turn) => turn.status === "inProgress");
      seedVitalsFromResumedTurn(
        vitalsMarksRef.current,
        resumedActive ?? null,
        Date.now(),
      );
      stateRef.current = next;
      return next;
    });
    bridge.complete(
      recoverySeq,
      projectedTurns.at(-1)?.status === "inProgress",
    );
  }, [isCurrentThreadClient, threadEpoch]);

  // Guards concurrent backwards-pagination; a ref (not state) because
  // double-invocation protection must be synchronous.
  const loadingOlderRef = useRef<{
    epoch: ThreadEpoch;
    client: RealtimeClient;
  } | null>(null);

  const loadOlderTurns = useCallback(async () => {
    const client = clientRef.current;
    const operationEpoch = threadEpoch;
    if (!client || !isCurrentThreadClient(operationEpoch, client)) return;
    const activeLoad = loadingOlderRef.current;
    if (
      activeLoad &&
      activeLoad.client === client &&
      isSameThreadEpoch(activeLoad.epoch, operationEpoch)
    ) {
      return;
    }
    const current = stateRef.current;
    if (!current.hasMoreTurns) return;
    const oldest = current.turns[0];
    if (!oldest) return;
    const operation = { epoch: operationEpoch, client };
    loadingOlderRef.current = operation;
    try {
      const result = await client.request<{
        thread?: { id: string };
        turns: Conversation["turns"];
        hasMore?: boolean;
      }>(
        "thread/resume",
        {
          threadId: operationEpoch.threadId,
          limit: RESUME_TURN_LIMIT,
          beforeTurnId: oldest.id,
        },
        { timeoutMs: RECOVERY_REQUEST_TIMEOUT_MS },
      );
      if (
        !isCurrentThreadClient(operationEpoch, client) ||
        (result.thread?.id && result.thread.id !== operationEpoch.threadId)
      ) {
        return;
      }
      setState((prev) => {
        if (
          !isCurrentThreadClient(operationEpoch, client) ||
          prev.threadId !== operationEpoch.threadId
        ) {
          return prev;
        }
        // Drop any overlap defensively (the cursor is exclusive, but a
        // concurrent full resume may have already prepended them).
        const known = new Set(prev.turns.map((t) => t.id));
        const older = (result.turns ?? []).filter((t) => !known.has(t.id));
        const next: Conversation = {
          ...prev,
          turns: [...older, ...prev.turns],
          hasMoreTurns: result.hasMore === true,
        };
        stateRef.current = next;
        return next;
      });
    } finally {
      if (loadingOlderRef.current === operation) {
        loadingOlderRef.current = null;
      }
    }
  }, [isCurrentThreadClient, threadEpoch]);

  const interrupt = useCallback<
    UseRealtimeThreadValue["interrupt"]
  >(async (activeTaskId) => {
    const client = clientRef.current;
    if (!client) return;
    const turns = stateRef.current.turns;
    const active = turns.length ? turns[turns.length - 1] : null;
    const turnId = active?.status === "inProgress" ? active.id : activeTaskId;
    if (!turnId) return;
    const result = await client.request<{ interrupted?: boolean }>(
      "turn/interrupt",
      {
        threadId: args.threadId,
        turnId,
      },
    );
    if (result.interrupted !== true) {
      await resume();
      throw new Error("the active turn could not be interrupted");
    }

    for (const pending of stateRef.current.pendingApprovals) {
      if (pending.params.turnId !== turnId) continue;
      approvalResolvers.current.get(pending.requestId)?.({
        action: "decline",
        reason: "turn interrupted",
      });
    }
  }, [args.threadId, resume]);

  const compact = useCallback<UseRealtimeThreadValue["compact"]>(
    async (options) => {
      const client = clientRef.current;
      if (!client) throw new Error("realtime client not ready");
      const payload = {
        threadId: args.threadId,
        ...(options?.force ? { force: true } : {}),
        ...(options?.focus ? { focus: options.focus } : {}),
      };
      const result = await client.request<{
        compacted: boolean;
        reason?: string;
        turnCount?: number;
        keepRecent?: number;
        beforeTokens?: number;
        afterTokens?: number;
        supersededCount?: number;
      }>("thread/compact", payload);
      await resume();
      return result;
    },
    [args.threadId, resume],
  );

  const decideHunk = useCallback<UseRealtimeThreadValue["decideHunk"]>(
    async ({ turnId, itemId, hunkId, path, decision, diff }) => {
      const client = clientRef.current;
      if (!client) throw new Error("realtime client not ready");
      await client.request("item/fileChange/hunkDecide", {
        threadId: args.threadId,
        turnId,
        itemId,
        hunkId,
        path,
        decision,
        diff,
      });
    },
    [args.threadId],
  );

  const visibleState = useMemo(
    () => visibleConversationForThread(state, args.threadId),
    [args.threadId, state],
  );
  const connectionPhase: ThreadConnectionPhase =
    connectionStatus.threadId === args.threadId
      ? connectionStatus.phase
      : "connecting";
  const readyForMutations =
    connected &&
    connectionPhase === "ready" &&
    visibleState.resumeState === "resumed";

  const activeTurn = visibleState.turns[visibleState.turns.length - 1];
  const turnActive = activeTurn?.status === "inProgress";
  const hasRunningWork = useMemo(() => {
    if (!activeTurn || activeTurn.status !== "inProgress") return false;
    return activeTurn.items.some(
      (it) => it.status === "inProgress" && WORK_ITEM_TYPES.has(it.type),
    );
  }, [activeTurn]);

  const vitals = useStreamVitals({
    marksRef: vitalsMarksRef,
    connected: readyForMutations,
    turnActive,
    hasRunningWork,
  });

  return useMemo(
    () => ({
      state: visibleState,
      connected,
      connectionPhase,
      readyForMutations,
      vitals,
      startTurn,
      steer,
      resolveApproval,
      resume,
      loadOlderTurns,
      interrupt,
      compact,
      decideHunk,
    }),
    [
      visibleState,
      connected,
      connectionPhase,
      readyForMutations,
      vitals,
      startTurn,
      steer,
      resolveApproval,
      resume,
      loadOlderTurns,
      interrupt,
      compact,
      decideHunk,
    ],
  );
}
