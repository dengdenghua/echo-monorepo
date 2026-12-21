import type { UseRealtimeThreadValue } from "./realtime-thread-types";

export function buildTurnStartParams(
  threadId: string,
  input: Parameters<UseRealtimeThreadValue["startTurn"]>[0],
  userItemId: string,
) {
  return {
    threadId,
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
    userItemId,
    ...(input.cwd ? { cwd: input.cwd } : {}),
    approvalPolicy: input.approvalPolicy ?? "on-request",
    ...(input.sandboxPolicy ? { sandboxPolicy: input.sandboxPolicy } : {}),
    ...(input.planningMode ? { planningMode: input.planningMode } : {}),
    ...(input.effort ? { effort: input.effort } : {}),
    model: input.model,
    executionEngine: input.executionEngine ?? "auto",
    ...(input.topologyId ? { topologyId: input.topologyId } : {}),
  };
}

// A peer's turn start is not a receipt for this user's queued input.
export function createTurnDeliveryWatch(clientItemId?: string) {
  const suffix =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(16).slice(2)}`;
  return {
    delivered: false,
    clientItemId: clientItemId ?? `itm_user_${suffix}`,
  };
}

export function turnContainsUserItem(
  turn: unknown,
  clientItemId: string,
): boolean {
  if (typeof turn !== "object" || turn === null || !("items" in turn))
    return false;
  return (
    Array.isArray(turn.items) &&
    turn.items.some(
      (item: unknown) =>
        typeof item === "object" &&
        item !== null &&
        "type" in item &&
        item.type === "userMessage" &&
        "id" in item &&
        item.id === clientItemId,
    )
  );
}
