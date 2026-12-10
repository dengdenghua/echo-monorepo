import { describe, expect, it } from "vitest";

import { userMessageToHuman } from "./realtime-adapter-message-builders";
import type { HumanMessage, Message } from "@/core/api/types";

import {
  acknowledgedClientMessageIds,
  mergeOptimisticHumanMessages,
  optimisticMessageReducer,
  pendingOutboundToHumanMessage,
  type PendingOutboundMessage,
} from "./optimistic-messages";

function pending(
  overrides: Partial<PendingOutboundMessage> = {},
): PendingOutboundMessage {
  return {
    clientMessageId: "itm_user_client_1",
    threadId: "thread-send-contract",
    intent: "start",
    message: { text: "先确认根因", files: [] },
    displayText: "先确认根因",
    createdAt: "2026-08-22T12:00:00.000Z",
    deliveryState: "sending",
    ...overrides,
  };
}

function serverHuman(
  id: string,
  content: string,
  additionalKwargs: HumanMessage["additional_kwargs"] = {},
): HumanMessage {
  return {
    id,
    type: "human",
    content,
    additional_kwargs: additionalKwargs,
  };
}

describe("optimistic realtime message reconciliation", () => {
  it("renders attachment names identically before acknowledgement and during replay", () => {
    const text = "核对表格\n\n<referenced_files>\n- upload=upload/u1/订单.csv workspace=local\n</referenced_files>";
    const optimistic = pendingOutboundToHumanMessage(pending({ displayText: text }));
    const replay = userMessageToHuman({
      id: "user", type: "userMessage", status: "completed", text,
      createdAt: "2026-12-08T00:00:00Z",
    });
    expect(optimistic.content).toBe("核对表格\n\n📎 订单.csv");
    expect(replay.content).toEqual(optimistic.content);
    expect(userMessageToHuman({
      id: "user", type: "userMessage", status: "completed", text: "解释 <referenced_files>",
      createdAt: "2026-12-08T00:00:00Z",
    }).content).toBe("解释 <referenced_files>");
  });

  it("keeps a failed send above later replies and a successful retry", () => {
    const failed = pending({
      afterMessageId: "answer-1",
      deliveryState: "failed",
    });
    const history: Message[] = [
      serverHuman("original", "start"),
      { id: "answer-1", type: "ai", content: "First answer" },
      serverHuman("retry", "continue"),
      { id: "answer-2", type: "ai", content: "Retry answer" },
    ];
    expect(
      mergeOptimisticHumanMessages(history, [failed]).map((m) => m.id),
    ).toEqual([
      "original",
      "answer-1",
      failed.clientMessageId,
      "retry",
      "answer-2",
    ]);
  });

  it("keeps failures from an empty conversation before new server messages", () => {
    const failed = pending({ afterMessageId: null, deliveryState: "failed" });
    const later = serverHuman("later", "try again");
    expect(
      mergeOptimisticHumanMessages([later], [failed]).map((m) => m.id),
    ).toEqual([failed.clientMessageId, "later"]);
  });

  it("preserves multiple failures at the same position and removes only the acknowledged retry", () => {
    const first = pending({
      afterMessageId: "original",
      deliveryState: "failed",
    });
    const second = pending({
      afterMessageId: "original",
      clientMessageId: "second",
      deliveryState: "failed",
    });
    const history: Message[] = [
      serverHuman("original", "start"),
      { id: "answer", type: "ai", content: "Later output" },
    ];
    expect(
      mergeOptimisticHumanMessages(history, [first, second]).map((m) => m.id),
    ).toEqual(["original", first.clientMessageId, "second", "answer"]);
    history.push(serverHuman(first.clientMessageId, first.displayText));
    expect(
      mergeOptimisticHumanMessages(history, [first, second]).map((m) => m.id),
    ).toEqual(["original", "second", "answer", first.clientMessageId]);
  });

  it("shows an outbound message before the server receipt exists", () => {
    const outbound = pending();
    const state = optimisticMessageReducer([], {
      type: "enqueue",
      message: outbound,
    });

    expect(mergeOptimisticHumanMessages([], state)).toEqual([
      expect.objectContaining({
        id: outbound.clientMessageId,
        type: "human",
        content: "先确认根因",
        additional_kwargs: expect.objectContaining({
          delivery_state: "sending",
        }),
      }),
    ]);
  });

  it("replaces the optimistic new-turn row with one canonical user message", () => {
    const outbound = pending();
    const canonical = serverHuman(
      outbound.clientMessageId,
      outbound.displayText,
    );

    const visible = mergeOptimisticHumanMessages([canonical], [outbound]);

    expect(visible).toEqual([canonical]);
    expect(visible.filter((message) => message.type === "human")).toHaveLength(
      1,
    );
  });

  it("deduplicates a running-turn steering receipt by the same item id", () => {
    const original = serverHuman("itm_user_original", "开始检查");
    const outbound = pending({
      clientMessageId: "itm_user_steer_1",
      message: { text: "顺便检查许可证", files: [] },
      displayText: "顺便检查许可证",
    });
    const steering = serverHuman(
      outbound.clientMessageId,
      outbound.displayText,
      {
        steering: true,
        target_turn_id: "turn-running",
      },
    );

    const visible = mergeOptimisticHumanMessages(
      [original, steering],
      [outbound],
    );

    expect(visible.map((message) => message.id)).toEqual([
      "itm_user_original",
      "itm_user_steer_1",
    ]);
    expect(visible).toHaveLength(2);
  });

  it("keeps a failed row retryable and reuses its stable id", () => {
    const outbound = pending();
    const failed = optimisticMessageReducer([outbound], {
      type: "set-delivery",
      clientMessageId: outbound.clientMessageId,
      deliveryState: "failed",
      error: "socket closed before turn/started",
    });

    const failedHuman = pendingOutboundToHumanMessage(failed[0]!);
    expect(failedHuman.id).toBe(outbound.clientMessageId);
    expect(failedHuman.additional_kwargs).toMatchObject({
      delivery_state: "failed",
      retryable: true,
      delivery_error: "socket closed before turn/started",
    });

    const retried = optimisticMessageReducer(failed, {
      type: "set-delivery",
      clientMessageId: outbound.clientMessageId,
      deliveryState: "sending",
    });
    expect(retried).toEqual([
      expect.objectContaining({
        clientMessageId: outbound.clientMessageId,
        deliveryState: "sending",
        error: undefined,
      }),
    ]);
  });

  it("drops pending state after resume observes the canonical server id", () => {
    const outbound = pending({ deliveryState: "queued" });
    const resumedMessages: Message[] = [
      serverHuman(outbound.clientMessageId, outbound.displayText),
    ];
    const acknowledged = acknowledgedClientMessageIds(resumedMessages);

    const reconciled = optimisticMessageReducer([outbound], {
      type: "acknowledge",
      clientMessageIds: acknowledged,
    });

    expect(acknowledged).toEqual(new Set([outbound.clientMessageId]));
    expect(reconciled).toEqual([]);
  });

  it("keeps the same array identity when an acknowledge drops nothing", () => {
    const outbound = pending({ deliveryState: "sending" });
    const state = [outbound];

    const unrelated = optimisticMessageReducer(state, {
      type: "acknowledge",
      clientMessageIds: new Set(["some-other-message"]),
    });

    expect(unrelated).toBe(state);
  });
});
