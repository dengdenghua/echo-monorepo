import type { MutableRefObject } from "react";

import type { RealtimeClient } from "./client";
import type { Conversation } from "./items";
import type { SequencedLoggedEvent } from "./replay";
import type { ReplayCacheStore } from "./replay-cache";
import { seedVitalsFromResumedTurn, type VitalsMarks } from "./stream-vitals";
import {
  backfillThreadReplayCache,
  fetchThreadEventPages,
  foldThreadEventSlice,
  hydrateThreadFromReplayCache,
} from "./realtime-thread-replay";
import {
  ACTIVE_TAIL_POLL_INTERVAL_MS,
  ACTIVE_TAIL_POLL_MAX_BACKOFF_MS,
  type EventDedupeLedgers,
  isPermanentRecoveryError,
  isSameThreadEpoch,
  type ManualResumeBridge,
  markSeenEventId,
  projectResumedTurns,
  RECOVERY_REQUEST_TIMEOUT_MS,
  RESUME_RETRY_INITIAL_MS,
  RESUME_RETRY_MAX_MS,
  RESUME_TURN_LIMIT,
  type ResumeResponse,
  type SetConversationState,
  type ThreadConnectionPhase,
  type ThreadEpoch,
  type ThreadEventsResponse,
} from "./realtime-thread-types";

export interface ThreadRecoveryCoordinatorDeps {
  threadId: string;
  threadEpoch: ThreadEpoch;
  threadEpochRef: MutableRefObject<ThreadEpoch>;
  clientRef: MutableRefObject<RealtimeClient | null>;
  stateRef: MutableRefObject<Conversation>;
  setState: SetConversationState;
  setConnected: (connected: boolean) => void;
  setConnectionPhase: (phase: ThreadConnectionPhase) => void;
  resumeCursorRef: MutableRefObject<number | null>;
  resumeStreamIdRef: MutableRefObject<string | null>;
  vitalsMarksRef: MutableRefObject<VitalsMarks>;
  ledgers: EventDedupeLedgers;
  replayCache: ReplayCacheStore;
  clearApprovalsOnSocketDrop: () => void;
}

export function createThreadRecoveryCoordinator(
  deps: ThreadRecoveryCoordinatorDeps,
) {
  let cancelled = false;
  let openedOnce = false;
  let cacheHydrated = false;
  let online = false;
  let resumeSeq = 0;
  let resumeInFlight = false;
  let resumeRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let resumeRetryAttempts = 0;
  let resumePermanentlyFailed = false;

  let tailPollActive = false;
  let tailPollInFlight = false;
  let tailPollSettlement: Promise<void> | null = null;
  let tailPollTimer: ReturnType<typeof setTimeout> | null = null;
  let tailPollGeneration = 0;
  let tailPollFailures = 0;
  let terminalDrainNeeded = false;
  let terminalDrainStarted = false;

  const clearResumeRetry = (resetAttempts = false): void => {
    if (resumeRetryTimer !== null) {
      clearTimeout(resumeRetryTimer);
      resumeRetryTimer = null;
    }
    if (resetAttempts) resumeRetryAttempts = 0;
  };

  const clearTailPollTimer = (): void => {
    if (tailPollTimer === null) return;
    clearTimeout(tailPollTimer);
    tailPollTimer = null;
  };

  const stopTailPolling = (): void => {
    tailPollActive = false;
    tailPollGeneration += 1;
    clearTailPollTimer();
    tailPollFailures = 0;
    terminalDrainNeeded = false;
    terminalDrainStarted = false;
  };

  const latestTailIsActive = (): boolean =>
    deps.stateRef.current.turns.at(-1)?.status === "inProgress";

  const clearIncrementalCursorAndLedgers = (): void => {
    deps.resumeCursorRef.current = null;
    deps.resumeStreamIdRef.current = null;
    deps.ledgers.seenEventIdsRef.current.clear();
    deps.ledgers.unconfirmedLiveEventIdsRef.current.clear();
    deps.ledgers.pendingLiveEventIdsRef.current.clear();
  };

  const fetchEventPages = (
    client: RealtimeClient,
    afterSequence: number,
    eventStreamId: string | null,
  ) => fetchThreadEventPages(client, deps.threadId, afterSequence, eventStreamId);

  const foldFetchedEvents = (
    events: SequencedLoggedEvent[],
    finalPage: ThreadEventsResponse,
  ): string | null => foldThreadEventSlice(events, finalPage, deps);

  const scheduleTailPoll = (client: RealtimeClient, delayMs: number): void => {
    if (
      cancelled ||
      !online ||
      !tailPollActive ||
      tailPollInFlight ||
      tailPollTimer !== null
    ) {
      return;
    }
    tailPollTimer = setTimeout(() => {
      tailPollTimer = null;
      void runTailPoll(client);
    }, delayMs);
  };

  const startTailPolling = (
    client: RealtimeClient,
    recoveredActive = false,
    initialDelayMs = ACTIVE_TAIL_POLL_INTERVAL_MS,
  ): void => {
    if (cancelled || !online || (!recoveredActive && !latestTailIsActive())) {
      return;
    }
    if (!tailPollActive) {
      tailPollActive = true;
      tailPollFailures = 0;
      terminalDrainNeeded = false;
      terminalDrainStarted = false;
    }
    if (initialDelayMs === 0 && !tailPollInFlight) {
      clearTailPollTimer();
    }
    scheduleTailPoll(client, initialDelayMs);
  };

  const observeTailTerminal = (client: RealtimeClient): void => {
    if (!tailPollActive || terminalDrainNeeded) return;
    terminalDrainNeeded = true;
    if (!tailPollInFlight) {
      clearTailPollTimer();
      scheduleTailPoll(client, 0);
    }
  };

  const backfillReplayCache = (
    client: RealtimeClient,
    streamId: string | null,
  ): Promise<void> =>
    backfillThreadReplayCache(
      client,
      deps.threadId,
      streamId,
      deps.replayCache,
      () => cancelled,
    );

  const scheduleResumeRetry = (
    client: RealtimeClient,
    mode: "preserve-live" | "replace",
  ): void => {
    if (
      cancelled ||
      !online ||
      resumeInFlight ||
      resumePermanentlyFailed ||
      resumeRetryTimer !== null
    ) {
      return;
    }
    const exponent = Math.min(resumeRetryAttempts, 10);
    const delayMs = Math.min(
      RESUME_RETRY_INITIAL_MS * 2 ** exponent,
      RESUME_RETRY_MAX_MS,
    );
    resumeRetryAttempts += 1;
    resumeRetryTimer = setTimeout(() => {
      resumeRetryTimer = null;
      if (cancelled || !online || resumePermanentlyFailed) return;
      requestResume(client, mode);
    }, delayMs);
  };

  const handleRecoveryFailure = (
    error: unknown,
    client: RealtimeClient,
    mode: "preserve-live" | "replace",
    seq: number,
  ): void => {
    if (cancelled || seq !== resumeSeq) return;
    resumeInFlight = false;
    deps.setState((prev) => {
      const next: Conversation = { ...prev, resumeState: "needsResume" };
      deps.stateRef.current = next;
      return next;
    });
    if (isPermanentRecoveryError(error)) {
      resumePermanentlyFailed = true;
      clearResumeRetry(true);
      if (online) deps.setConnectionPhase("recovery_error");
      return;
    }
    if (!online) return;
    deps.setConnectionPhase("resuming");
    scheduleResumeRetry(client, mode);
  };

  const resetToSnapshotResume = (client: RealtimeClient): void => {
    stopTailPolling();
    clearIncrementalCursorAndLedgers();
    resumeInFlight = false;
    // The stream was replaced or the window is unsafe — the cached
    // prefix is no longer interpretable either. Refilled by the
    // backfill after the snapshot resume lands.
    void deps.replayCache.clear(deps.threadId).catch(() => {});
    requestResume(client, "replace");
  };

  /**
   * Incremental resume in event mode: fetch only the persisted events
   * after our durable cursor and fold them through ``replayEvents``.
   */
  const runEventResume = (
    client: RealtimeClient,
    seq: number,
    afterSequence: number,
    eventStreamId: string | null,
    mode: "preserve-live" | "replace",
  ): void => {
    void fetchEventPages(client, afterSequence, eventStreamId)
      .then((outcome) => {
        if (cancelled || seq !== resumeSeq) return;
        if (outcome.reset) {
          resetToSnapshotResume(client);
          return;
        }
        const tailStatus = foldFetchedEvents(
          outcome.events,
          outcome.finalPage,
        );
        if (tailStatus === null) {
          if (import.meta.env.DEV) {
            console.warn(
              "[realtime] event-mode resume diverged from authoritative tail; falling back to snapshot resume",
            );
          }
          resetToSnapshotResume(client);
          return;
        }
        resumeInFlight = false;
        resumePermanentlyFailed = false;
        clearResumeRetry(true);
        if (online) deps.setConnectionPhase("ready");
        if (tailStatus === "inProgress") startTailPolling(client, true);
      })
      .catch((error: unknown) => {
        handleRecoveryFailure(error, client, mode, seq);
      });
  };

  async function runTailPoll(client: RealtimeClient): Promise<void> {
    if (cancelled || !online || !tailPollActive || tailPollInFlight) return;
    if (!terminalDrainNeeded && !latestTailIsActive()) {
      terminalDrainNeeded = true;
    }
    const isFinalDrain = terminalDrainNeeded && !terminalDrainStarted;
    if (terminalDrainNeeded && !isFinalDrain) return;
    const afterSequence = deps.resumeCursorRef.current;
    if (afterSequence === null) {
      stopTailPolling();
      requestResume(client, "replace");
      return;
    }

    const generation = tailPollGeneration;
    const eventStreamId = deps.resumeStreamIdRef.current;
    tailPollInFlight = true;
    if (isFinalDrain) terminalDrainStarted = true;
    const fetchPromise = fetchEventPages(client, afterSequence, eventStreamId);
    const settlement = fetchPromise.then(
      () => undefined,
      () => undefined,
    );
    tailPollSettlement = settlement;
    const releasePhysicalRequest = (): void => {
      if (tailPollSettlement !== settlement) return;
      tailPollSettlement = null;
      tailPollInFlight = false;
    };
    try {
      const outcome = await fetchPromise;
      releasePhysicalRequest();
      if (
        cancelled ||
        !online ||
        !tailPollActive ||
        generation !== tailPollGeneration
      ) {
        if (tailPollActive && online) {
          scheduleTailPoll(client, ACTIVE_TAIL_POLL_INTERVAL_MS);
        }
        return;
      }
      if (outcome.reset) {
        resetToSnapshotResume(client);
        return;
      }
      const tailStatus = foldFetchedEvents(outcome.events, outcome.finalPage);
      if (tailStatus === null) {
        resetToSnapshotResume(client);
        return;
      }

      tailPollFailures = 0;
      if (isFinalDrain) {
        stopTailPolling();
        return;
      }
      if (terminalDrainNeeded || tailStatus !== "inProgress") {
        terminalDrainNeeded = true;
        scheduleTailPoll(client, 0);
        return;
      }
      scheduleTailPoll(client, ACTIVE_TAIL_POLL_INTERVAL_MS);
    } catch (error) {
      releasePhysicalRequest();
      if (
        cancelled ||
        !online ||
        !tailPollActive ||
        generation !== tailPollGeneration
      ) {
        if (tailPollActive && online) {
          scheduleTailPoll(client, ACTIVE_TAIL_POLL_INTERVAL_MS);
        }
        return;
      }
      if (isPermanentRecoveryError(error)) {
        stopTailPolling();
        resumePermanentlyFailed = true;
        deps.setState((prev) => {
          const next: Conversation = {
            ...prev,
            resumeState: "needsResume",
          };
          deps.stateRef.current = next;
          return next;
        });
        deps.setConnectionPhase("recovery_error");
        return;
      }
      if (isFinalDrain) terminalDrainStarted = false;
      tailPollFailures += 1;
      const retryDelay = Math.min(
        ACTIVE_TAIL_POLL_INTERVAL_MS * 2 ** (tailPollFailures - 1),
        ACTIVE_TAIL_POLL_MAX_BACKOFF_MS,
      );
      scheduleTailPoll(client, retryDelay);
    }
  }

  function requestResume(
    client: RealtimeClient,
    mode: "preserve-live" | "replace",
  ): void {
    if (cancelled || resumeInFlight || resumePermanentlyFailed) return;
    clearResumeRetry();
    const pendingTailPoll = tailPollSettlement;
    stopTailPolling();
    const seq = ++resumeSeq;
    resumeInFlight = true;
    if (online) deps.setConnectionPhase("resuming");
    deps.setState((prev) => {
      if (prev.resumeState === "resuming") return prev;
      const next: Conversation = { ...prev, resumeState: "resuming" };
      deps.stateRef.current = next;
      return next;
    });
    const afterSequence = deps.resumeCursorRef.current;
    const eventStreamId = deps.resumeStreamIdRef.current;
    // Incremental reconnect: fold only the events we missed via
    // thread/events instead of re-pulling whole turn snapshots. The
    // snapshot path below remains the authoritative fallback (first
    // resume, stream replacement, drift).
    if (afterSequence !== null) {
      const beginEventResume = (): void => {
        if (cancelled || seq !== resumeSeq) return;
        runEventResume(client, seq, afterSequence, eventStreamId, mode);
      };
      // A transport can report close/open before a mocked or unusual
      // request implementation rejects its old poll. Preserve strict
      // single-flight across that boundary: catch-up starts only after the
      // physical request settles, not merely after its generation is stale.
      if (pendingTailPoll) {
        void pendingTailPoll.then(beginEventResume);
      } else {
        beginEventResume();
      }
      return;
    }
    const liveIdsBeforeSnapshot = new Set(
      deps.ledgers.unconfirmedLiveEventIdsRef.current,
    );
    void client
      .request<ResumeResponse>(
        "thread/resume",
        {
          threadId: deps.threadId,
          limit: RESUME_TURN_LIMIT,
        },
        { timeoutMs: RECOVERY_REQUEST_TIMEOUT_MS },
      )
      .then((result) => {
        if (cancelled || seq !== resumeSeq) return;
        resumeInFlight = false;
        resumePermanentlyFailed = false;
        clearResumeRetry(true);
        if (
          typeof result.nextEventSequence === "number" &&
          Number.isFinite(result.nextEventSequence) &&
          result.nextEventSequence >= 0
        ) {
          deps.resumeCursorRef.current = result.nextEventSequence;
          // These ids were already live-applied before the authoritative
          // snapshot was requested; its returned cursor is proof that the
          // snapshot covers their durable prefix. Live ids arriving while
          // the request was in flight remain unconfirmed for the next poll.
          for (const eventId of liveIdsBeforeSnapshot) {
            deps.ledgers.unconfirmedLiveEventIdsRef.current.delete(eventId);
            markSeenEventId(deps.ledgers.seenEventIdsRef.current, eventId);
          }
        }
        if (typeof result.eventStreamId === "string") {
          deps.resumeStreamIdRef.current = result.eventStreamId;
        }
        // A full snapshot means the cache is either empty (first open)
        // or was just cleared (reset) — refill it in the background so
        // the NEXT open takes the instant event-mode path. Read-only
        // RPC, fire-and-forget, never blocks the live flow.
        if (result.incremental !== true) {
          void backfillReplayCache(
            client,
            typeof result.eventStreamId === "string"
              ? result.eventStreamId
              : null,
          );
        }
        const current = deps.stateRef.current;
        const projectedTurns = projectResumedTurns(
          current.turns,
          current.threadId,
          result,
          mode,
        );
        deps.setState((prev) => {
          const turns = projectResumedTurns(
            prev.turns,
            prev.threadId,
            result,
            mode,
          );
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
            deps.vitalsMarksRef.current,
            resumedActive ?? null,
            Date.now(),
          );
          deps.stateRef.current = next;
          return next;
        });
        if (online) deps.setConnectionPhase("ready");
        if (projectedTurns.at(-1)?.status === "inProgress") {
          startTailPolling(client, true);
        }
      })
      .catch((error: unknown) => {
        handleRecoveryFailure(error, client, mode, seq);
      });
  }

  const handleClose = (code: number, _reason: string): void => {
    if (cancelled) return;
    online = false;
    resumeSeq += 1;
    resumeInFlight = false;
    clearResumeRetry(true);
    stopTailPolling();
    // Auth rejections (4401/4403/1008) do not auto-reconnect.
    deps.setConnected(false);
    deps.setConnectionPhase(
      code === 4401 || code === 4403 || code === 1008
        ? "recovery_error"
        : "reconnecting",
    );
    // The server cancels every pending approval future when the
    // connection drops (ApprovalManager.cancel_all), so the request
    // ids are dead. Drop the dialogs and timers now — replying after
    // reconnect would target a request the server no longer knows.
    deps.clearApprovalsOnSocketDrop();
    // Do not invent a turn outcome from a transport failure. The server
    // owns turn lifecycle and may still be running or may have persisted
    // an interruption. Keep the live timeline intact while disconnected;
    // incremental resume reconciles the authoritative snapshot on reopen.
  };

  const handleOpen = (): void => {
    if (cancelled) return;
    online = true;
    // Real socket open — only now can the client actually send / receive.
    deps.setConnected(true);
    if (resumePermanentlyFailed) {
      deps.setConnectionPhase("recovery_error");
      return;
    }
    deps.setConnectionPhase("resuming");
    const client = deps.clientRef.current;
    if (client && cacheHydrated && (openedOnce || !resumeInFlight)) {
      requestResume(client, "replace");
    } else {
      openedOnce = true;
    }
    openedOnce = true;
  };

  const createManualResumeBridge = (
    client: RealtimeClient,
  ): ManualResumeBridge => {
    const bridge: ManualResumeBridge = {
      epoch: deps.threadEpoch,
      client,
      begin: async () => {
        if (
          cancelled ||
          !online ||
          resumeInFlight ||
          deps.clientRef.current !== client ||
          !isSameThreadEpoch(deps.threadEpoch, deps.threadEpochRef.current)
        ) {
          return null;
        }
        const pendingTailPoll = tailPollSettlement;
        stopTailPolling();
        // A user action is an explicit new recovery attempt, so it may clear
        // the automatic retry suppression left by a permanent RPC error.
        resumePermanentlyFailed = false;
        clearResumeRetry(true);
        const seq = ++resumeSeq;
        resumeInFlight = true;
        deps.setConnectionPhase("resuming");
        deps.setState((prev) => {
          if (prev.resumeState === "resuming") return prev;
          const next: Conversation = { ...prev, resumeState: "resuming" };
          deps.stateRef.current = next;
          return next;
        });
        // Do not overlap a manual snapshot request with a physical tail poll
        // that was already on the wire. Its 15s request deadline bounds this
        // wait even when the transport stays open but stops responding.
        if (pendingTailPoll) await pendingTailPoll;
        if (
          cancelled ||
          !online ||
          seq !== resumeSeq ||
          !resumeInFlight ||
          deps.clientRef.current !== client ||
          !isSameThreadEpoch(deps.threadEpoch, deps.threadEpochRef.current)
        ) {
          return null;
        }
        return seq;
      },
      isCurrent: (seq) =>
        !cancelled &&
        online &&
        resumeInFlight &&
        seq === resumeSeq &&
        deps.clientRef.current === client &&
        isSameThreadEpoch(deps.threadEpoch, deps.threadEpochRef.current),
      complete: (seq, recoveredActive) => {
        if (!bridge.isCurrent(seq)) return;
        resumeInFlight = false;
        resumePermanentlyFailed = false;
        clearResumeRetry(true);
        deps.setConnectionPhase("ready");
        if (recoveredActive) startTailPolling(client, true);
      },
      fail: (seq, error) => {
        handleRecoveryFailure(error, client, "replace", seq);
      },
    };
    return bridge;
  };

  const hydrateAndStart = (client: RealtimeClient): void => {
    // Hydrate replay cache in parallel with WS connect so cold-start overlaps.
    let started = false;
    const start = (): void => {
      cacheHydrated = true;
      if (started || cancelled) return;
      started = true;
      requestResume(client, "preserve-live");
    };
    client.connect();
    void hydrateThreadFromReplayCache({
      ...deps,
      isCancelled: () => cancelled,
    })
      .catch(() => {})
      .finally(start);
  };

  const dispose = (): void => {
    cancelled = true;
    online = false;
    resumeSeq += 1;
    resumeInFlight = false;
    clearResumeRetry(true);
    stopTailPolling();
  };

  return {
    isCancelled: () => cancelled,
    startTailPolling,
    observeTailTerminal,
    handleClose,
    handleOpen,
    createManualResumeBridge,
    hydrateAndStart,
    dispose,
  };
}
