import type { MutableRefObject } from "react";

import type { SandboxPolicy } from "@/core/permissions";
import type { ReasoningEffort } from "@/core/threads";

import type { RealtimeClient } from "./client";
import {
  JsonRpcErrorCode,
  type JsonRpcRequest,
  type Notification,
} from "./envelope";
import {
  type Conversation,
  emptyConversation,
  type PendingApproval,
} from "./items";
import type { SequencedLoggedEvent } from "./replay";
import type { ReplayCacheStore } from "./replay-cache";
import type { StreamVitals } from "./stream-vitals";

// Item types that represent the agent actively doing work — a running one
// keeps a silent turn out of the "slow / maybe-stuck" bucket (a 60s command
// or a busy subagent produces no deltas yet is plainly still working).
// Also covers long internal reasoning / plan generation where the backend
// does not stream intermediate deltas to the client — without these, the
// status strip flips to "still going, a bit slow" the moment the model
// spends >10s thinking before producing its first text token.
export const WORK_ITEM_TYPES = new Set<string>([
  "commandExecution",
  "fileChange",
  "mcpToolCall",
  "subagent",
  "reasoning",
  "plan",
]);

export type WireNotification = Notification<Record<string, unknown>>;

export interface PreparedLiveNotification {
  notification: WireNotification;
  epoch: ThreadEpoch;
  /** IDs reserved in the live-only dedupe ledger while this notification was
   * prepared. They become unconfirmed only after the reducer applies them. */
  registeredEventIds: string[];
}

export interface ThreadEpoch {
  threadId: string;
  generation: number;
}

export interface ManualResumeBridge {
  epoch: ThreadEpoch;
  client: RealtimeClient;
  /** Claims the shared recovery single-flight slot. Null means another
   * recovery owns it or this thread is no longer online/current. */
  begin: () => Promise<number | null>;
  isCurrent: (sequence: number) => boolean;
  complete: (sequence: number, recoveredActive: boolean) => void;
  fail: (sequence: number, error: unknown) => void;
}

export function isSameThreadEpoch(
  left: ThreadEpoch,
  right: ThreadEpoch,
): boolean {
  return (
    left.threadId === right.threadId && left.generation === right.generation
  );
}

export const LIVE_DELTA_METHODS = new Set([
  "item/agentMessage/delta",
  "item/reasoning/textDelta",
  "item/plan/delta",
  "item/commandExecution/outputDelta",
]);

// These notifications are only useful when their referenced turn/item was
// present. A reducer no-op therefore means the live delivery was not applied
// (usually because an earlier start in the same frame was malformed). Keep
// its id replayable so the durable ordered log can repair the dependency.
export const LIVE_EVENTS_REQUIRING_STATE_CHANGE = new Set([
  "turn/started",
  "turn/completed",
  "turn/interrupted",
  "turn/diff/updated",
  "turn/plan/updated",
  "workbench/snapshot",
  "turn/metaSkill/hint",
  "turn/grounding",
  "item/started",
  "item/completed",
  "item/agentMessage/delta",
  "item/reasoning/textDelta",
  "item/plan/delta",
  "item/commandExecution/outputDelta",
  "item/fileChange/hunkDelta",
  "item/mcpToolCall/progress",
  "item/fileChange/hunkDecision",
  "error",
]);

/** Coalesce only after every durable id and per-envelope side effect has been
 * observed. At this point folding adjacent text deltas together is safe: the
 * replay ledger already remembers every constituent envelope. */
export function coalesceAcceptedLiveDeltas(
  notifications: PreparedLiveNotification[],
): PreparedLiveNotification[] {
  const merged: PreparedLiveNotification[] = [];
  let runParts: string[] = [];
  const closeRun = (): void => {
    if (runParts.length <= 1) {
      runParts = [];
      return;
    }
    const seed = merged[merged.length - 1];
    if (seed) {
      merged[merged.length - 1] = {
        ...seed,
        notification: {
          ...seed.notification,
          params: {
            ...seed.notification.params,
            delta: runParts.join(""),
          },
        },
      };
    }
    runParts = [];
  };

  for (const prepared of notifications) {
    const previous = merged[merged.length - 1];
    if (
      previous &&
      runParts.length > 0 &&
      canMergeAcceptedLiveDelta(previous.notification, prepared.notification)
    ) {
      runParts.push(String(prepared.notification.params.delta ?? ""));
      previous.registeredEventIds.push(...prepared.registeredEventIds);
      continue;
    }
    closeRun();
    merged.push({
      notification: prepared.notification,
      epoch: prepared.epoch,
      registeredEventIds: [...prepared.registeredEventIds],
    });
    if (LIVE_DELTA_METHODS.has(prepared.notification.method)) {
      runParts = [String(prepared.notification.params.delta ?? "")];
    }
  }
  closeRun();
  return merged;
}

export function canMergeAcceptedLiveDelta(
  left: WireNotification,
  right: WireNotification,
): boolean {
  if (left.method !== right.method || !LIVE_DELTA_METHODS.has(left.method)) {
    return false;
  }
  if (
    left.params.threadId !== right.params.threadId ||
    left.params.turnId !== right.params.turnId ||
    left.params.itemId !== right.params.itemId
  ) {
    return false;
  }
  return (
    left.method !== "item/reasoning/textDelta" ||
    left.params.contentIndex === right.params.contentIndex
  );
}

export interface UseRealtimeThreadArgs {
  threadId: string;
  /** Local replay cache (IndexedDB in the app, in-memory in tests).
   * Enables instant cold-start rendering from the persisted event log;
   * omit to disable the cache entirely. */
  replayCache?: ReplayCacheStore;
  // Inject for tests. Defaults to a real client backed by the raw WebSocket
  // transport URL (the packaged renderer uses a custom origin for HTTP only).
  clientFactory?: (deps: {
    onIncomingRequest: (req: JsonRpcRequest) => Promise<unknown>;
    onNotification: (n: WireNotification) => void;
    onNotificationBatch?: (notifications: WireNotification[]) => void;
  }) => RealtimeClient;
}

export type ThreadConnectionPhase =
  | "connecting"
  | "reconnecting"
  | "resuming"
  | "ready"
  | "recovery_error";

export function visibleConversationForThread(
  state: Conversation,
  threadId: string,
): Conversation {
  return state.threadId === threadId ? state : emptyConversation(threadId);
}

export interface UseRealtimeThreadValue {
  state: Conversation;
  /** Physical websocket state kept for backwards compatibility. Consumers
   * should gate thread mutations on ``readyForMutations`` instead. */
  connected: boolean;
  /** Thread-scoped transport/recovery phase. A socket being open is only
   * ``resuming`` until authoritative history reconciliation succeeds. */
  connectionPhase: ThreadConnectionPhase;
  /** True only after this thread's current socket is open and its resume
   * barrier has completed successfully. */
  readyForMutations: boolean;
  startTurn: (params: {
    input: string;
    /** Explicit local project directory. The backend validates/rewrites this
     * at the authenticated boundary before it becomes the execution cwd. */
    cwd?: string;
    /** Stable client-minted id reused by the server's UserMessageItem. */
    clientItemId?: string;
    attachments?: Record<string, unknown>[];
    approvalPolicy?: "never" | "on-request" | "untrusted";
    sandboxPolicy?: SandboxPolicy;
    planningMode?: boolean;
    model?: string;
    executionEngine?: "auto" | "echo" | "codex" | "opencode" | "codebuddy" | "antigravity" | "dsh" | "acp";
    effort?: ReasoningEffort;
    metadata?: Record<string, unknown>;
    /** Optional topology id for callers that explicitly need the
     * runtime to route through the team topology path instead of
     * single-agent ReAct. The unified chat workspace sets this when
     * collaborators are pulled into the current task in 集群 mode.
     */
    topologyId?: string;
  }) => Promise<void>;
  /** Add a user correction to the currently running turn. The runtime
   * consumes it at the next safe model boundary (never halfway through a
   * tool side effect). */
  steer: (params: { input: string; itemId?: string }) => Promise<void>;
  resolveApproval: (
    requestId: string | number,
    accept: boolean,
    preparedRoles?: Record<string, string>,
  ) => void;
  /** Live streaming vitals for the active turn (TTFT, delta cadence, stall
   * detection). Lets the status strip tell "model still working" apart
   * from "connection stuck". ``phase: "idle"`` between turns. */
  vitals: StreamVitals;
  resume: () => Promise<void>;
  /** Page backwards: prepend the next batch of turns older than the
   * current `state.turns[0]`. No-op when `state.hasMoreTurns` is
   * false or a load is already in flight. */
  loadOlderTurns: () => Promise<void>;
  /** Cancel the turn that's currently in progress, if any. No-op when
   * no turn is live. The returned promise resolves once the server has
   * acknowledged the interrupt RPC — not when the turn actually ends;
   * watch ``state.turns[last].status === "interrupted"`` for that. */
  interrupt: (activeTaskId?: string) => Promise<void>;
  /** Persist a compacted summary turn for older history, then refresh. */
  compact: (options?: {
    force?: boolean;
    focus?: string;
  }) => Promise<{
    compacted: boolean;
    reason?: string;
    turnCount?: number;
    keepRecent?: number;
    beforeTokens?: number;
    afterTokens?: number;
    supersededCount?: number;
  }>;
  /** Accept or reject a single hunk on a FileChange item. Rejection
   * reverse-applies that hunk's diff on the server; acceptance is
   * informational (the file already has the patched form). The
   * server broadcasts ``item/fileChange/hunkDecision`` so every
   * connected client updates uniformly. */
  decideHunk: (args: {
    turnId: string;
    itemId: string;
    hunkId: string;
    path: string;
    decision: "accepted" | "rejected";
    diff?: string;
  }) => Promise<void>;
}

// Newest turns fetched per thread/resume page. Large threads resume
// with the most recent window; older history pages in on demand via
// loadOlderTurns().
export const RESUME_TURN_LIMIT = 20;

export interface ResumeResponse {
  thread?: { id: string; path?: string };
  turns: Conversation["turns"];
  hasMore?: boolean;
  totalTurns?: number;
  lastTurnId?: string | null;
  lastTurnStatus?: string | null;
  incremental?: boolean;
  nextEventSequence?: number;
  eventStreamId?: string | null;
}

/** thread/events response — raw sequenced log slice for client-side
 * replay. Drift-check metadata describes the same authoritative snapshot
 * the events were cut from (meaningful on the final page). */
export interface ThreadEventsResponse {
  thread?: { id: string; path?: string };
  events?: SequencedLoggedEvent[];
  cursor?: number;
  streamId?: string | null;
  requiresReset?: boolean;
  hasMore?: boolean;
  turnCount?: number;
  lastTurnId?: string | null;
  lastTurnStatus?: string | null;
}

export type EventFetchOutcome =
  | { reset: true }
  | {
      reset: false;
      events: SequencedLoggedEvent[];
      finalPage: ThreadEventsResponse;
    };

// Events fetched per thread/events page. Paging keeps a single response
// bounded for threads with huge logs; the client loops until hasMore.
export const EVENTS_PAGE_LIMIT = 5000;
export const MAX_RECOVERY_EVENT_PAGES = 200;

// Recovery requests must not hold the resume barrier forever on a live but
// wedged socket. Unlike turn/start, these bounded read requests are safe to
// time out and retry.
export const RECOVERY_REQUEST_TIMEOUT_MS = 15_000;
export const RESUME_RETRY_INITIAL_MS = 500;
export const RESUME_RETRY_MAX_MS = 8_000;

export function isPermanentRecoveryError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }
  const code = error.code;
  return (
    code === JsonRpcErrorCode.INVALID_REQUEST ||
    code === JsonRpcErrorCode.METHOD_NOT_FOUND ||
    code === JsonRpcErrorCode.INVALID_PARAMS ||
    code === JsonRpcErrorCode.THREAD_NOT_FOUND ||
    code === JsonRpcErrorCode.UNAUTHORIZED
  );
}

// A recovered in-flight turn may be owned by a different gateway worker,
// which means this socket cannot rely on that worker's in-memory live fanout.
// Poll the durable log while such a tail is active. The loop self-schedules
// only after the previous request settles, so a slow request can never stack
// another one on top of it.
export const ACTIVE_TAIL_POLL_INTERVAL_MS = 750;
export const ACTIVE_TAIL_POLL_MAX_BACKOFF_MS = 3_000;
// Normal same-worker turns primarily use live fanout. If their live-first
// dedupe ledger reaches this watermark, immediately start durable polling to
// confirm and compact it instead of letting it grow for the life of a tab.
export const UNCONFIRMED_LIVE_EVENT_ID_POLL_THRESHOLD = 512;

// Live notifications and log-folded events both carry the persisted
// ``eventId``. Either path can deliver an event first (live push vs.
// incremental thread/events fetch), so each id is applied exactly once.
// Confirmed ids may be bounded because the durable cursor has moved beyond
// them. Live ids are held in a separate, unbounded-until-confirmed ledger
// below: trimming one before thread/events supplies its log coordinate could
// duplicate a delta when live fanout and polling overlap.
export const SEEN_EVENT_ID_LIMIT = 10_000;

export function markSeenEventId(seen: Set<string>, eventId: string): void {
  if (seen.has(eventId)) {
    // Refresh recency so hot ids survive the FIFO trim.
    seen.delete(eventId);
    seen.add(eventId);
    return;
  }
  seen.add(eventId);
  if (seen.size > SEEN_EVENT_ID_LIMIT) {
    const excess = seen.size - SEEN_EVENT_ID_LIMIT + 1_000;
    let removed = 0;
    for (const oldest of seen) {
      seen.delete(oldest);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

/** Replace changed turn snapshots without disturbing the surrounding
 * timeline. The server returns whole snapshots for affected turns, so
 * reconnect recovery never has to replay individual deltas in the UI. */
export function mergeTurnSnapshots(
  existing: Conversation["turns"],
  changed: Conversation["turns"],
): Conversation["turns"] {
  if (changed.length === 0) return existing;
  const changedById = new Map(changed.map((turn) => [turn.id, turn]));
  const existingIds = new Set(existing.map((turn) => turn.id));
  return [
    ...existing.map((turn) => changedById.get(turn.id) ?? turn),
    ...changed.filter((turn) => !existingIds.has(turn.id)),
  ];
}

export function projectResumedTurns(
  existingTurns: Conversation["turns"],
  existingThreadId: string,
  result: ResumeResponse,
  mode: "preserve-live" | "replace",
): Conversation["turns"] {
  const serverTurns = result.turns ?? [];
  if (result.incremental === true) {
    return mergeTurnSnapshots(existingTurns, serverTurns);
  }
  // A full snapshot is authoritative about the tail lifecycle. Do not preserve
  // a locally hydrated in-progress turn when the server has already reaped it
  // and reports a terminal tail; that combination leaves the UI stuck on
  // "thinking" after a dropped socket or a stale replay-cache entry.
  const authoritativeTerminal =
    typeof result.lastTurnStatus === "string" &&
    result.lastTurnStatus !== "inProgress";
  if (
    mode === "preserve-live" &&
    !authoritativeTerminal &&
    existingTurns.length > 0 &&
    (!result.thread?.id || existingThreadId === result.thread.id)
  ) {
    return mergeTurnSnapshots(serverTurns, existingTurns);
  }
  return serverTurns;
}

export type ApprovalResolver = (decision: {
  action: string;
  reason?: string;
  preparedRoles?: Record<string, string>;
}) => void;

export interface TurnDeliveryWatch {
  delivered: boolean;
  clientItemId?: string;
}

export interface EventDedupeLedgers {
  seenEventIdsRef: MutableRefObject<Set<string>>;
  unconfirmedLiveEventIdsRef: MutableRefObject<Set<string>>;
  pendingLiveEventIdsRef: MutableRefObject<Set<string>>;
}

export type SetConversationState = (
  updater: (prev: Conversation) => Conversation,
) => void;
