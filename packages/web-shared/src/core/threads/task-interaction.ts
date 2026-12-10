export const FOLLOWUP_EVENT = "echo:queue-followup";
export const STEER_RECEIPT_EVENT = "echo:steer-receipt";
export const PAUSE_FOLLOWUPS_EVENT = "echo:pause-followups";
export const FOLLOWUP_ROUTE_COMMIT_EVENT = "echo:followup-route-commit";

// Only the immediate /new → saved conversation remount inherits a live queue.
// Reloading the document or revisiting a conversation keeps its queue paused.
let routeHandoff: { threadId: string; expires: number } | undefined;

export function prepareFollowupRouteCommit(threadId: string) {
  const detail = { threadId, active: false };
  window.dispatchEvent(new CustomEvent(FOLLOWUP_ROUTE_COMMIT_EVENT, { detail }));
  routeHandoff = detail.active ? { threadId, expires: Date.now() + 5000 } : undefined;
}

export function hasFollowupRouteHandoff(threadId: string) {
  return routeHandoff?.threadId === threadId && routeHandoff.expires > Date.now();
}

export function finishFollowupRouteHandoff(threadId: string) {
  if (routeHandoff?.threadId === threadId) routeHandoff = undefined;
}

export const SIDE_QUESTION_EVENT = "echo:side-question";

export function queueFollowup(
  threadId: string | undefined,
  text: string,
): boolean {
  if (!threadId || !text.trim()) return false;
  const request = { threadId, text, accepted: false };
  window.dispatchEvent(new CustomEvent(FOLLOWUP_EVENT, { detail: request }));
  return request.accepted;
}

export function quoteIntoTask(threadId: string | undefined, text: string) {
  if (!threadId) return;
  window.dispatchEvent(
    new CustomEvent("echo:quote-message", { detail: { threadId, text } }),
  );
}
