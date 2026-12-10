import type { Conversation, Turn } from "./items";
import { reduce, type ConversationEvent } from "./reducer";

export const T0_ISO = "2026-01-01T00:00:00.000Z";

export function blankTurn(id: string, threadId: string): Turn {
  return {
    id,
    threadId,
    status: "inProgress",
    startedAt: T0_ISO,
    completedAt: null,
    items: [],
    error: null,
  };
}

export function apply(
  state: Conversation,
  ...events: ConversationEvent[]
): Conversation {
  return events.reduce((s, e) => reduce(s, e).next, state);
}
