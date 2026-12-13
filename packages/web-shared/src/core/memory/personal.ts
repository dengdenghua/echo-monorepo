import type { MemoryFact } from "./types";

// No implicit project, role or team context on the personal assistant surface.
export function isCurrentPersonalFact(fact: MemoryFact): boolean {
  const now = Date.now();
  return (
    (fact.scope ?? "global") === "global" &&
    (fact.visibility ?? "private") === "private" &&
    !fact.project &&
    !fact.agent_id &&
    (fact.status ?? "active") === "active" &&
    !fact.superseded_by &&
    (!fact.valid_from || Date.parse(fact.valid_from) <= now) &&
    (!fact.valid_until || Date.parse(fact.valid_until) > now)
  );
}
