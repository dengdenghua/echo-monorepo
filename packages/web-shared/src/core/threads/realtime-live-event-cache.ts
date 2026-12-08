import type { LiveToolEvent } from "@/components/workspace/live-tool-timeline";
import type {
  AgentPhaseSnapshot,
  Conversation,
  Item,
  PendingApproval,
  Turn,
  WorkbenchSnapshotV2,
  WorkspaceFocus,
} from "@/core/realtime/items";

import {
  approvalToLiveEvent,
  itemToLiveEvent,
  phaseSnapshotsToLiveEvent,
} from "./realtime-live-event-mappers";
import { liveEventIsReportLike } from "./report-deliverable";

// LiveToolEvent identity caches. The realtime reducer rebuilds only the
// turn/item a delta touched, so an unchanged ``Item`` reference implies
// unchanged event content except for the inputs that come from outside
// the item: the owning turn's ``completedAt`` (feeds finishFields) and
// the positional ``iteration``. Cache per item and validate those two so
// unchanged items yield reference-equal events across calls (downstream
// memo/snapshot layers key on identity). Conversation-scope and
// last-turn-scope caches are separate because the same item receives a
// different ``iteration`` in each. WeakMaps: entries die with the
// reducer state that owns the keys.
interface CachedItemEvent {
  event: LiveToolEvent;
  turnCompletedAt: Turn["completedAt"] | undefined;
  iteration: number;
  turnIndex: number;
}
interface CachedPhaseEvent {
  event: LiveToolEvent;
  turnId: string;
  turnStatus: Turn["status"];
  startedAt: string;
  completedAt: Turn["completedAt"] | undefined;
  workspaceFocus: WorkspaceFocus | null | undefined;
  workbenchSnapshot: WorkbenchSnapshotV2 | null | undefined;
  iteration: number;
  turnIndex: number;
}
interface CachedApprovalEvent {
  event: LiveToolEvent;
  iteration: number;
}
interface LiveEventScopeCache {
  items: WeakMap<Item, CachedItemEvent>;
  phases: WeakMap<AgentPhaseSnapshot[], CachedPhaseEvent>;
  approvals: WeakMap<PendingApproval, CachedApprovalEvent>;
}
const newLiveEventScopeCache = (): LiveEventScopeCache => ({
  items: new WeakMap(),
  phases: new WeakMap(),
  approvals: new WeakMap(),
});
const conversationEventCache = newLiveEventScopeCache();
const lastTurnEventCache = newLiveEventScopeCache();

// Scope-level array caches. The reducer only allocates a new ``turns`` array (and
// a new last-turn object) when a turn was added/replaced/streamed; a stable
// reference therefore implies the derived event array is unchanged. When the
// owning scope reference AND the ``pendingApprovals`` reference are both stable,
// the previously-computed ``LiveToolEvent[]`` array is returned as-is, so its
// identity is stable across calls and downstream memo/snapshot layers keyed on
// identity hold during streaming. WeakMaps: entries die with the reducer state.
interface CachedEventScope {
  pendingApprovals: PendingApproval[];
  events: LiveToolEvent[];
}
interface CachedTurnEventScope {
  turnIndex: number;
  events: LiveToolEvent[];
}
const conversationEventScopeCache = new WeakMap<Turn[], CachedEventScope>();
const conversationTurnEventScopeCache = new WeakMap<
  Turn,
  CachedTurnEventScope
>();
const lastTurnEventScopeCache = new WeakMap<Turn, CachedEventScope>();
const lastTurnEmptyScopeCache = new WeakMap<Turn[], CachedEventScope>();

// Stamp the report-deliverable flag on every freshly constructed event
// (cache-miss paths only). The page-level "requires report deliverable"
// check reads the flag instead of stringifying input/output on every
// render frame; the WeakMap caches above bound the stringify cost to
// once per changed item.
function withReportLikeFlag(event: LiveToolEvent): LiveToolEvent {
  event.isReportLike = liveEventIsReportLike(event);
  return event;
}

function cachedItemToLiveEvent(
  cache: LiveEventScopeCache,
  item: Item,
  turn: Turn,
  iteration: number,
  turnIndex: number,
): LiveToolEvent | null {
  const hit = cache.items.get(item);
  if (
    hit &&
    hit.turnCompletedAt === turn.completedAt &&
    hit.iteration === iteration &&
    hit.turnIndex === turnIndex
  ) {
    return hit.event;
  }
  const event = itemToLiveEvent(item, turn, iteration);
  if (event) {
    event.turnId = turn.id;
    event.turnIndex = turnIndex;
    cache.items.set(item, {
      event: withReportLikeFlag(event),
      turnCompletedAt: turn.completedAt,
      iteration,
      turnIndex,
    });
  }
  return event;
}

// Keyed by the phases array (stable across item deltas; replaced by the
// reducer on turn/plan/updated) because the turn object itself gets a
// new identity on every delta while streaming.
function cachedPhaseSnapshotsToLiveEvent(
  cache: LiveEventScopeCache,
  turn: Turn,
  iteration: number,
  turnIndex: number,
): LiveToolEvent | null {
  const phases = turn.phases;
  if (!phases || phases.length === 0) return null;
  const hit = cache.phases.get(phases);
  if (
    hit &&
    hit.turnId === turn.id &&
    hit.turnStatus === turn.status &&
    hit.startedAt === turn.startedAt &&
    hit.completedAt === turn.completedAt &&
    hit.workspaceFocus === turn.workspaceFocus &&
    hit.workbenchSnapshot === turn.workbenchSnapshot &&
    hit.iteration === iteration &&
    hit.turnIndex === turnIndex
  ) {
    return hit.event;
  }
  const event = phaseSnapshotsToLiveEvent(turn, iteration);
  if (event) {
    event.turnId = turn.id;
    event.turnIndex = turnIndex;
    cache.phases.set(phases, {
      event: withReportLikeFlag(event),
      turnId: turn.id,
      turnStatus: turn.status,
      startedAt: turn.startedAt,
      completedAt: turn.completedAt,
      workspaceFocus: turn.workspaceFocus,
      workbenchSnapshot: turn.workbenchSnapshot,
      iteration,
      turnIndex,
    });
  }
  return event;
}

function cachedApprovalToLiveEvent(
  cache: LiveEventScopeCache,
  approval: PendingApproval,
  iteration: number,
): LiveToolEvent {
  const hit = cache.approvals.get(approval);
  if (hit && hit.iteration === iteration) return hit.event;
  const event = withReportLikeFlag(approvalToLiveEvent(approval, iteration));
  cache.approvals.set(approval, { event, iteration });
  return event;
}

/** Normalize aliases within one turn after all items have been mapped.
 *
 * Legacy lifecycle snapshots only persisted the requested custom id on the
 * spawn prompt; finish/tool rows used the generated codename. The spawn mapper
 * recovers the custom id, then this pass rewrites sibling rows to that same id
 * so every consumer (dock, workbench filtering, process trace) sees one lane.
 */
function normalizeTurnSubagentAliases(
  events: LiveToolEvent[],
): LiveToolEvent[] {
  const aliases = new Map<string, string>();
  for (const event of events) {
    if (
      event.lifecycle === "spawned" &&
      event.agentId &&
      event.agentId !== "__main__" &&
      event.subagentCodename &&
      event.subagentCodename !== event.agentId
    ) {
      aliases.set(event.subagentCodename, event.agentId);
    }
  }
  if (aliases.size === 0) return events;
  return events.map((event) => {
    const canonical = event.agentId ? aliases.get(event.agentId) : undefined;
    return canonical ? { ...event, agentId: canonical } : event;
  });
}

function liveToolEventsFromTurn(
  turn: Turn,
  turnIndex: number,
): LiveToolEvent[] {
  const cached = conversationTurnEventScopeCache.get(turn);
  if (cached?.turnIndex === turnIndex) return cached.events;
  const rawEvents = turn.items
    .map((item, itemIndex) =>
      cachedItemToLiveEvent(
        conversationEventCache,
        item,
        turn,
        turnIndex + itemIndex + 1,
        turnIndex,
      ),
    )
    .filter((event): event is LiveToolEvent => event !== null);
  const itemEvents = normalizeTurnSubagentAliases(rawEvents);
  const phaseEvent = cachedPhaseSnapshotsToLiveEvent(
    conversationEventCache,
    turn,
    turnIndex + turn.items.length + 1,
    turnIndex,
  );
  const events = phaseEvent ? [...itemEvents, phaseEvent] : itemEvents;
  conversationTurnEventScopeCache.set(turn, { turnIndex, events });
  return events;
}

export function liveToolEventsFromConversation(
  conv: Conversation,
): LiveToolEvent[] {
  const cached = conversationEventScopeCache.get(conv.turns);
  if (cached && cached.pendingApprovals === conv.pendingApprovals) {
    return cached.events;
  }
  const itemEvents = conv.turns.flatMap(liveToolEventsFromTurn);
  const events = [
    ...itemEvents,
    ...conv.pendingApprovals.map((approval, index) =>
      cachedApprovalToLiveEvent(
        conversationEventCache,
        approval,
        conv.turns.length + index + 1,
      ),
    ),
  ];
  conversationEventScopeCache.set(conv.turns, {
    pendingApprovals: conv.pendingApprovals,
    events,
  });
  return events;
}

export function liveToolEventsFromLastTurn(
  conv: Conversation,
): LiveToolEvent[] {
  const last = conv.turns[conv.turns.length - 1];
  if (!last) {
    const cached = lastTurnEmptyScopeCache.get(conv.turns);
    if (cached && cached.pendingApprovals === conv.pendingApprovals) {
      return cached.events;
    }
    const events = conv.pendingApprovals.map((approval, index) =>
      cachedApprovalToLiveEvent(lastTurnEventCache, approval, index + 1),
    );
    lastTurnEmptyScopeCache.set(conv.turns, {
      pendingApprovals: conv.pendingApprovals,
      events,
    });
    return events;
  }
  const cached = lastTurnEventScopeCache.get(last);
  if (cached && cached.pendingApprovals === conv.pendingApprovals) {
    return cached.events;
  }
  const rawItemEvents = last.items
    .map((item, index) =>
      cachedItemToLiveEvent(
        lastTurnEventCache,
        item,
        last,
        index + 1,
        conv.turns.length - 1,
      ),
    )
    .filter((event): event is LiveToolEvent => event !== null);
  const itemEvents = normalizeTurnSubagentAliases(rawItemEvents);
  const phaseEvent = cachedPhaseSnapshotsToLiveEvent(
    lastTurnEventCache,
    last,
    itemEvents.length + 1,
    conv.turns.length - 1,
  );
  const eventsWithPhase = phaseEvent ? [...itemEvents, phaseEvent] : itemEvents;
  const events = [
    ...eventsWithPhase,
    ...conv.pendingApprovals.map((approval, index) =>
      cachedApprovalToLiveEvent(
        lastTurnEventCache,
        approval,
        eventsWithPhase.length + index + 1,
      ),
    ),
  ];
  lastTurnEventScopeCache.set(last, {
    pendingApprovals: conv.pendingApprovals,
    events,
  });
  return events;
}
