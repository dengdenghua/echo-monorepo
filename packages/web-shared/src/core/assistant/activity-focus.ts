import { useEffect, useMemo, useReducer } from "react";
import { assistantActivityRoute, type AssistantActivityItem } from "./activity";

const order = {
  decision: 0,
  followUp: 1,
  working: 2,
  failed: 3,
  completed: 4,
  history: 5,
};

export type FocusGroup = keyof typeof order;
export interface ActivityEntry {
  item: AssistantActivityItem;
  group: FocusGroup;
  status: string;
  deadline: number | null;
}

const decisions = ["waiting_approval", "waiting_input", "waiting_review"];
const closed = new Set([
  "cancelled",
  "canceled",
  "rejected",
  "stopped",
  "expired",
  "timed_out",
  "done",
  "completed",
]);

function classify(item: AssistantActivityItem, now: number): ActivityEntry {
  const entry = (
    group: FocusGroup,
    status = item.status,
    deadline: number | null = null,
  ) => ({ item, group, status, deadline });
  if (item.state !== "attention") return entry(item.state);
  if (closed.has(item.status)) return entry("history");
  if (item.status === "failed") return entry("failed");

  // A reason can be user-provided text. Only structured fields can signal a decision.
  const status =
    item.source !== "run" && item.run_id && !decisions.includes(item.status)
      ? item.linked_run_status || item.status
      : item.status;
  if (status === "failed") return entry("failed", status);
  if (closed.has(status)) return entry("history", status);
  let deadline = null;
  if (status === "waiting_approval") {
    if (item.approval_expires_at != null) {
      deadline = Date.parse(item.approval_expires_at);
      if (!Number.isFinite(deadline)) return entry("history", "unavailable");
      if (deadline <= now) return entry("history", "expired", deadline);
    }
    if (item.approval_required === false)
      return entry("history", "unavailable");
  }
  if (!assistantActivityRoute(item)) return entry("history", status);
  return entry(
    decisions.includes(status) ? "decision" : "followUp",
    status,
    deadline,
  );
}

export function rankActivity(
  items: readonly AssistantActivityItem[],
  now: number,
) {
  return items
    .map((item) => classify(item, now))
    .sort((a, b) => {
      if (a.group !== b.group) return order[a.group] - order[b.group];
      if (a.group === "decision") {
        const priority =
          decisions.indexOf(a.status) - decisions.indexOf(b.status);
        if (priority) return priority;
        if (a.deadline !== b.deadline)
          return (a.deadline ?? Infinity) - (b.deadline ?? Infinity);
      }
      return (
        (Date.parse(b.item.updated_at) || 0) -
          (Date.parse(a.item.updated_at) || 0) ||
        a.item.id.localeCompare(b.item.id)
      );
    });
}

const empty: AssistantActivityItem[] = [];

/** The deadline must still take effect if polling stalls or the tab was asleep. */
export function useActivityFocus(items = empty) {
  const [revision, refresh] = useReducer((n: number) => n + 1, 0);
  const entries = useMemo(
    () => rankActivity(items, Date.now()),
    [items, revision],
  );
  const deadline = entries.find(
    (e) => e.group === "decision" && e.deadline !== null,
  )?.deadline;
  useEffect(() => {
    if (deadline == null) return;
    const timer = window.setTimeout(
      refresh,
      Math.min(Math.max(0, deadline - Date.now()), 2_147_483_647),
    );
    window.addEventListener("focus", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [deadline, revision]);
  return entries;
}
