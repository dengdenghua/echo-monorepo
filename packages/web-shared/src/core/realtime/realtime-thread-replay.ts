import type { MutableRefObject } from "react";

import type { RealtimeClient } from "./client";
import type { Conversation } from "./items";
import {
  collectBoundedEventPages,
  replayEvents,
  type SequencedLoggedEvent,
} from "./replay";
import type { ReplayCacheStore } from "./replay-cache";
import { seedVitalsFromResumedTurn, type VitalsMarks } from "./stream-vitals";
import {
  type EventDedupeLedgers,
  type EventFetchOutcome,
  EVENTS_PAGE_LIMIT,
  markSeenEventId,
  MAX_RECOVERY_EVENT_PAGES,
  RECOVERY_REQUEST_TIMEOUT_MS,
  type SetConversationState,
  type ThreadEventsResponse,
} from "./realtime-thread-types";

export function fetchThreadEventPages(
  client: RealtimeClient,
  threadId: string,
  afterSequence: number,
  eventStreamId: string | null,
): Promise<EventFetchOutcome> {
  return collectBoundedEventPages(
    (after: number) =>
      client.request<ThreadEventsResponse>(
        "thread/events",
        {
          threadId,
          afterSequence: after,
          ...(eventStreamId ? { eventStreamId } : {}),
          limit: EVENTS_PAGE_LIMIT,
        },
        { timeoutMs: RECOVERY_REQUEST_TIMEOUT_MS },
      ),
    afterSequence,
    MAX_RECOVERY_EVENT_PAGES,
  );
}

/** Fold one authoritative event slice and advance the shared cursor.
 * Returns null when drift makes a snapshot reset necessary. */
export function foldThreadEventSlice(
  events: SequencedLoggedEvent[],
  finalPage: ThreadEventsResponse,
  deps: {
    threadId: string;
    stateRef: MutableRefObject<Conversation>;
    setState: SetConversationState;
    resumeCursorRef: MutableRefObject<number | null>;
    resumeStreamIdRef: MutableRefObject<string | null>;
    vitalsMarksRef: MutableRefObject<VitalsMarks>;
    ledgers: EventDedupeLedgers;
    replayCache: ReplayCacheStore;
  },
): string | null {
  const confirmed = deps.ledgers.seenEventIdsRef.current;
  const liveUnconfirmed = deps.ledgers.unconfirmedLiveEventIdsRef.current;
  const fresh = events.filter(
    (event) =>
      typeof event.eventId !== "string" ||
      (!confirmed.has(event.eventId) && !liveUnconfirmed.has(event.eventId)),
  );
  const probe = replayEvents(fresh, {
    base: deps.stateRef.current,
  }).conversation;
  const lastTurn = probe.turns[probe.turns.length - 1];
  const tailDrift =
    typeof finalPage.lastTurnId === "string" &&
    (!lastTurn ||
      lastTurn.id !== finalPage.lastTurnId ||
      lastTurn.status !== finalPage.lastTurnStatus);
  const countDrift =
    typeof finalPage.turnCount === "number" &&
    deps.stateRef.current.hasMoreTurns === false &&
    probe.turns.length !== finalPage.turnCount;
  if (tailDrift || countDrift) return null;

  if (
    typeof finalPage.cursor === "number" &&
    Number.isFinite(finalPage.cursor) &&
    finalPage.cursor >= 0
  ) {
    deps.resumeCursorRef.current = finalPage.cursor;
  }
  if (typeof finalPage.streamId === "string") {
    deps.resumeStreamIdRef.current = finalPage.streamId;
  }
  void deps.replayCache
    .append(deps.threadId, events, {
      streamId: deps.resumeStreamIdRef.current,
      cursor: deps.resumeCursorRef.current ?? 0,
    })
    .catch(() => {});

  // Cursor confirmation comes before the React fold so a simultaneous
  // live duplicate cannot append the same delta twice.
  for (const event of events) {
    if (typeof event.eventId !== "string") continue;
    deps.ledgers.pendingLiveEventIdsRef.current.delete(event.eventId);
    liveUnconfirmed.delete(event.eventId);
    markSeenEventId(confirmed, event.eventId);
  }
  deps.setState((prev) => {
    const folded = replayEvents(fresh, { base: prev }).conversation;
    const next: Conversation = { ...folded, resumeState: "resumed" };
    const resumedActive = [...next.turns]
      .reverse()
      .find((turn) => turn.status === "inProgress");
    seedVitalsFromResumedTurn(
      deps.vitalsMarksRef.current,
      resumedActive ?? null,
      Date.now(),
    );
    deps.stateRef.current = next;
    return next;
  });
  return typeof finalPage.lastTurnStatus === "string"
    ? finalPage.lastTurnStatus
    : (lastTurn?.status ?? "");
}

/**
 * Refill the replay cache in the background after a full snapshot
 * resume. Pages the whole log from sequence 0 (bounded), appending
 * each authoritative slice; a mid-fill stream reset clears and stops.
 * Never interacts with React state — the cache only pays off on the
 * NEXT cold start.
 */
export async function backfillThreadReplayCache(
  client: RealtimeClient,
  threadId: string,
  streamId: string | null,
  replayCache: ReplayCacheStore,
  isCancelled: () => boolean,
): Promise<void> {
  try {
    const existing = await replayCache.load(threadId);
    if (existing && existing.events.length > 0) return;
    let after = 0;
    let knownStreamId = streamId;
    // Safety bound: 20 pages × EVENTS_PAGE_LIMIT events.
    for (let page = 0; page < 20; page += 1) {
      if (isCancelled()) return;
      // Backfill starts from an empty dedupe ledger and an empty cache,
      // so server-side `coalesce` is safe here (unlike incremental
      // event-mode resume) and cuts the payload dramatically.
      const result = await client.request<ThreadEventsResponse>(
        "thread/events",
        {
          threadId,
          afterSequence: after,
          ...(knownStreamId ? { eventStreamId: knownStreamId } : {}),
          limit: EVENTS_PAGE_LIMIT,
          mode: "coalesce",
        },
        { timeoutMs: RECOVERY_REQUEST_TIMEOUT_MS },
      );
      if (isCancelled()) return;
      if (result.requiresReset === true) {
        await replayCache.clear(threadId).catch(() => {});
        return;
      }
      const events = result.events ?? [];
      if (typeof result.streamId === "string") {
        knownStreamId = result.streamId;
      }
      await replayCache
        .append(threadId, events, {
          streamId: knownStreamId,
          cursor: result.cursor ?? after,
        })
        .catch(() => {});
      if (result.hasMore !== true || events.length === 0) return;
      // Page by the server's RAW cursor, not the last returned event:
      // coalescing may drop the raw tail events of a slice (their item
      // completed earlier in the same slice), so the last returned
      // sequence can lag behind what was actually consumed.
      after = result.cursor ?? events[events.length - 1]!.sequence;
    }
  } catch {
    // Backfill is best-effort; a failure costs the next open one
    // snapshot resume, nothing more.
  }
}

export async function hydrateThreadFromReplayCache(deps: {
  threadId: string;
  replayCache: ReplayCacheStore;
  ledgers: EventDedupeLedgers;
  resumeCursorRef: MutableRefObject<number | null>;
  resumeStreamIdRef: MutableRefObject<string | null>;
  stateRef: MutableRefObject<Conversation>;
  setState: SetConversationState;
  isCancelled: () => boolean;
}): Promise<void> {
  const cached = await deps.replayCache.load(deps.threadId);
  if (deps.isCancelled() || !cached || cached.events.length === 0) return;
  const replayed = replayEvents(cached.events, {
    threadId: deps.threadId,
  }).conversation;
  for (const event of cached.events) {
    if (typeof event.eventId === "string") {
      markSeenEventId(deps.ledgers.seenEventIdsRef.current, event.eventId);
    }
  }
  deps.resumeCursorRef.current = cached.cursor;
  deps.resumeStreamIdRef.current = cached.streamId;
  const hydrated: Conversation = {
    ...replayed,
    resumeState: "resumed",
    // A trimmed cache holds only the recent window; older turns
    // page in through the snapshot path as usual.
    hasMoreTurns: cached.partialFrom > 1,
  };
  deps.stateRef.current = hydrated;
  deps.setState(() => hydrated);
}
