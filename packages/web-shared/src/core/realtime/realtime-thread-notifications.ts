import type { MutableRefObject } from "react";

import { looseBody } from "@/core/api/response";
import { objectLike } from "@/core/utils/guards";
import { swallow } from "@/core/utils/log";

import type { RealtimeClient } from "./client";
import type { JsonRpcRequest } from "./envelope";
import type { Conversation, PendingApproval } from "./items";
import { isConversationEvent } from "./event-guards";
import { reduce, type ReducerDiagnostic } from "./reducer";
import {
  applyVitalNotification,
  type VitalsMarks,
} from "./stream-vitals";
import type { StreamTurnOutcome } from "./stream-telemetry";
import { turnContainsUserItem } from "./turn-delivery";
import {
  type ApprovalResolver,
  coalesceAcceptedLiveDeltas,
  type EventDedupeLedgers,
  isSameThreadEpoch,
  LIVE_EVENTS_REQUIRING_STATE_CHANGE,
  type PreparedLiveNotification,
  type SetConversationState,
  type ThreadEpoch,
  type TurnDeliveryWatch,
  UNCONFIRMED_LIVE_EVENT_ID_POLL_THRESHOLD,
  type WireNotification,
} from "./realtime-thread-types";

export function applyPreparedNotificationsToConversation(
  prev: Conversation,
  notifications: PreparedLiveNotification[],
  deps: {
    threadEpochRef: MutableRefObject<ThreadEpoch>;
    ledgers: EventDedupeLedgers;
    onReducerDiagnostic: (diagnostic: ReducerDiagnostic) => void;
  },
): Conversation {
  let next = prev;
  for (const prepared of notifications) {
    if (!isSameThreadEpoch(prepared.epoch, deps.threadEpochRef.current)) {
      continue;
    }
    const releaseEventIds = (): void => {
      for (const eventId of prepared.registeredEventIds) {
        deps.ledgers.pendingLiveEventIdsRef.current.delete(eventId);
      }
    };
    const commitEventIds = (): void => {
      for (const eventId of prepared.registeredEventIds) {
        deps.ledgers.pendingLiveEventIdsRef.current.delete(eventId);
        if (!deps.ledgers.seenEventIdsRef.current.has(eventId)) {
          deps.ledgers.unconfirmedLiveEventIdsRef.current.add(eventId);
        }
      }
    };
    try {
      const { notification } = prepared;
      // A durable poll may have folded this event while the live state
      // update was waiting for React. In that case the log path won;
      // never apply the same bytes a second time.
      if (
        prepared.registeredEventIds.some(
          (eventId) =>
            deps.ledgers.seenEventIdsRef.current.has(eventId) ||
            deps.ledgers.unconfirmedLiveEventIdsRef.current.has(eventId),
        )
      ) {
        releaseEventIds();
        continue;
      }
      // Second line of defense: reject events that belong to a different
      // thread than the one currently held in state. This guards against
      // any in-flight notifications from a previous thread's WebSocket
      // that slip through between cleanup and the socket actually closing.
      const nestedThread = objectLike(notification.params.thread);
      const eventThreadId = notification.params.threadId ?? nestedThread?.id;
      if (typeof eventThreadId === "string" && eventThreadId !== next.threadId) {
        releaseEventIds();
        continue;
      }
      const reduced = reduce(
        next,
        looseBody(notification, isConversationEvent),
        deps.onReducerDiagnostic,
      );
      if (
        reduced.next === next &&
        LIVE_EVENTS_REQUIRING_STATE_CHANGE.has(notification.method)
      ) {
        // The event parsed, but its referenced state was absent. This
        // is not a successful application: retaining the id would make
        // a later durable dependency repair skip it permanently.
        releaseEventIds();
        continue;
      }
      next = reduced.next;
      commitEventIds();
    } catch (error) {
      // One malformed event must not abort the rest of a transport
      // frame. Its reserved ids are transactional with the reducer:
      // releasing them lets thread/events replay the durable copy.
      releaseEventIds();
      swallow(error, "realtime-notification-reducer");
    }
  }
  return next;
}

export function createIncomingApprovalHandler(deps: {
  approvalResolvers: MutableRefObject<Map<string | number, ApprovalResolver>>;
  approvalTimers: MutableRefObject<
    Map<string | number, ReturnType<typeof setTimeout>>
  >;
  setState: SetConversationState;
  stateRef: MutableRefObject<Conversation>;
}) {
  const onIncomingRequest = async (req: JsonRpcRequest): Promise<unknown> =>
    new Promise((resolve) => {
      const pending: PendingApproval = {
        requestId: req.id,
        method: req.method,
        params: req.params,
        createdAt: new Date().toISOString(),
      };
      deps.setState((prev) => {
        const next: Conversation = {
          ...prev,
          pendingApprovals: [...prev.pendingApprovals, pending],
        };
        deps.stateRef.current = next;
        return next;
      });
      deps.approvalResolvers.current.set(req.id, (decision) => {
        // Strip from pendingApprovals once resolved.
        deps.setState((prev) => {
          const next: Conversation = {
            ...prev,
            pendingApprovals: prev.pendingApprovals.filter(
              (p) => p.requestId !== req.id,
            ),
          };
          deps.stateRef.current = next;
          return next;
        });
        deps.approvalResolvers.current.delete(req.id);
        const timer = deps.approvalTimers.current.get(req.id);
        if (timer !== undefined) {
          clearTimeout(timer);
          deps.approvalTimers.current.delete(req.id);
        }
        resolve(decision);
      });
      // Expire in lockstep with the server: once its timeout lapses
      // the request id is dead — the server already denied — so a
      // reply would go nowhere. Auto-decline locally to drop the
      // dialog and settle the promise (an unsettled promise here
      // leaks the client's reply tracker entry forever).
      const timeoutMs =
        typeof req.params?.timeoutMs === "number" && req.params.timeoutMs > 0
          ? req.params.timeoutMs
          : 600_000;
      deps.approvalTimers.current.set(
        req.id,
        setTimeout(() => {
          deps.approvalResolvers.current.get(req.id)?.({
            action: "decline",
            reason: "timeout",
          });
        }, timeoutMs),
      );
    });

  const clearOnSocketDrop = (): void => {
    for (const timer of deps.approvalTimers.current.values()) {
      clearTimeout(timer);
    }
    deps.approvalTimers.current.clear();
    deps.approvalResolvers.current.clear();
    if (deps.stateRef.current.pendingApprovals.length > 0) {
      deps.setState((prev) => {
        const next: Conversation = { ...prev, pendingApprovals: [] };
        deps.stateRef.current = next;
        return next;
      });
    }
  };

  return { onIncomingRequest, clearOnSocketDrop };
}

function recordTurnTelemetryFromNotification(
  note: WireNotification,
  persistTurnTelemetry: (
    turnId: string,
    outcome: StreamTurnOutcome,
    completedAt?: number,
  ) => void,
): void {
  if (note.method === "turn/completed") {
    const turn = objectLike(note.params?.turn);
    const outcome = turn?.status;
    if (
      typeof turn?.id === "string" &&
      (outcome === "completed" ||
        outcome === "paused" ||
        outcome === "cancelled" ||
        outcome === "interrupted" ||
        outcome === "failed")
    ) {
      persistTurnTelemetry(turn.id, outcome);
    }
  } else if (note.method === "turn/interrupted") {
    const turnId = note.params?.turnId;
    if (typeof turnId === "string") {
      persistTurnTelemetry(turnId, "interrupted");
    }
  }
}

function markDeliveryWatchesFromNotification(
  note: WireNotification,
  watches: Set<TurnDeliveryWatch>,
): void {
  if (note.method === "turn/started") {
    // Match the durable input coordinate: peer starts can arrive while
    // this request is waiting and must never acknowledge its delivery.
    for (const watch of watches) {
      if (
        !watch.delivered &&
        watch.clientItemId &&
        turnContainsUserItem(note.params?.turn, watch.clientItemId)
      ) {
        watch.delivered = true;
      }
    }
  } else if (note.method === "item/started") {
    // The durable user-item receipt is an equally authoritative delivery
    // anchor. In a fast failure the detached turn can publish item/started
    // while the originating socket misses turn/started; treating the later
    // RPC rejection as a send failure then restores an already-persisted
    // draft and invites a duplicate retry.
    const item = objectLike(note.params?.item);
    if (typeof item?.id === "string") {
      for (const watch of watches) {
        if (!watch.delivered && watch.clientItemId === item.id) {
          watch.delivered = true;
          break;
        }
      }
    }
  }
}

function isTerminalTurnNotification(note: WireNotification): boolean {
  const turn = objectLike(note.params?.turn);
  return (
    (note.method === "turn/completed" &&
      (turn?.status === "completed" ||
        turn?.status === "paused" ||
        turn?.status === "cancelled" ||
        turn?.status === "interrupted" ||
        turn?.status === "failed")) ||
    note.method === "turn/interrupted"
  );
}

export function createNotificationStreamHandlers(deps: {
  threadId: string;
  threadEpoch: ThreadEpoch;
  isCancelled: () => boolean;
  ledgers: EventDedupeLedgers;
  vitalsMarksRef: MutableRefObject<VitalsMarks>;
  turnDeliveryWatchesRef: MutableRefObject<Set<TurnDeliveryWatch>>;
  clientRef: MutableRefObject<RealtimeClient | null>;
  persistTurnTelemetry: (
    turnId: string,
    outcome: StreamTurnOutcome,
    completedAt?: number,
  ) => void;
  startTailPolling: (
    client: RealtimeClient,
    recoveredActive?: boolean,
    initialDelayMs?: number,
  ) => void;
  observeTailTerminal: (client: RealtimeClient) => void;
  applyNotificationEvents: (notifications: PreparedLiveNotification[]) => void;
}) {
  const prepareNotification = (
    note: WireNotification,
  ): PreparedLiveNotification | null => {
    if (deps.isCancelled()) return null;
    const belongsToThread = note.params?.threadId === deps.threadId;
    const registeredEventIds: string[] = [];
    // Live-first ids stay unconfirmed until a fetched cursor includes the
    // same persisted event. This prevents a long recovered turn from
    // FIFO-evicting an id and then double-appending its delta via polling.
    const eventId = note.params?.eventId;
    if (belongsToThread && typeof eventId === "string") {
      if (
        deps.ledgers.seenEventIdsRef.current.has(eventId) ||
        deps.ledgers.unconfirmedLiveEventIdsRef.current.has(eventId) ||
        deps.ledgers.pendingLiveEventIdsRef.current.has(eventId)
      ) {
        return null;
      }
      deps.ledgers.pendingLiveEventIdsRef.current.add(eventId);
      registeredEventIds.push(eventId);
      if (
        deps.ledgers.unconfirmedLiveEventIdsRef.current.size +
          deps.ledgers.pendingLiveEventIdsRef.current.size >=
        UNCONFIRMED_LIVE_EVENT_ID_POLL_THRESHOLD
      ) {
        const activeClient = deps.clientRef.current;
        if (activeClient) deps.startTailPolling(activeClient, true, 0);
      }
    }
    // Record liveness telemetry before the reducer runs. Cheap, pure,
    // ref-mutating — never triggers a render on its own.
    if (belongsToThread) {
      applyVitalNotification(deps.vitalsMarksRef.current, note, Date.now());
      recordTurnTelemetryFromNotification(note, deps.persistTurnTelemetry);
      markDeliveryWatchesFromNotification(note, deps.turnDeliveryWatchesRef.current);
      if (isTerminalTurnNotification(note)) {
        const activeClient = deps.clientRef.current;
        if (activeClient) deps.observeTailTerminal(activeClient);
      }
    }
    return {
      notification: note,
      epoch: deps.threadEpoch,
      registeredEventIds,
    };
  };

  const safelyPrepareNotification = (
    note: WireNotification,
  ): PreparedLiveNotification | null => {
    try {
      return prepareNotification(note);
    } catch (error) {
      // Preparation also performs per-envelope telemetry/delivery side
      // effects. Undo an id that may already have entered the live-only
      // ledger so a durable replay can still repair this event.
      const eventId = note.params?.eventId;
      if (
        note.params?.threadId === deps.threadId &&
        typeof eventId === "string"
      ) {
        deps.ledgers.pendingLiveEventIdsRef.current.delete(eventId);
      }
      swallow(error, "realtime-notification-prepare");
      return null;
    }
  };

  const onNotification = (note: WireNotification): void => {
    const accepted = safelyPrepareNotification(note);
    if (accepted) deps.applyNotificationEvents([accepted]);
  };

  const onNotificationBatch = (notifications: WireNotification[]): void => {
    if (deps.isCancelled() || notifications.length === 0) return;
    const accepted: PreparedLiveNotification[] = [];
    for (const notification of notifications) {
      const prepared = safelyPrepareNotification(notification);
      if (prepared) accepted.push(prepared);
    }
    deps.applyNotificationEvents(coalesceAcceptedLiveDeltas(accepted));
  };

  return { onNotification, onNotificationBatch };
}
