// Reducer is the heart of the realtime client. Tests target it directly:
// no React, no WebSocket, no async — just pure transitions.
import { describe, expect, it } from "vitest";

import { emptyConversation, type Item } from "./items";
import {
  itemStreamText,
  reduce,
  type ConversationEvent,
  type ReducerDiagnostic,
} from "./reducer";
import { T0_ISO, apply, blankTurn } from "./reducer.test-helpers";

describe("reducer", () => {
  it.each(["agentMessage", "reasoning"] as const)(
    "keeps %s stream buffers immutable across probe and React folds",
    (type) => {
      const item = {
        id: "a",
        type,
        status: "inProgress" as const,
        createdAt: T0_ISO,
        ...(type === "agentMessage" ? { text: "" } : { content: "" }),
      } as Item;
      const base = {
        ...emptyConversation("th"),
        turns: [{ ...blankTurn("trn-1", "th"), items: [item] }],
      };
      const delta = (text: string): ConversationEvent => ({
        method:
          type === "agentMessage"
            ? "item/agentMessage/delta"
            : "item/reasoning/textDelta",
        params: { threadId: "th", turnId: "trn-1", itemId: "a", delta: text },
      });
      const first = apply(base, delta("前半段"));
      const probe = apply(first, delta("后半段"));
      const actual = apply(first, delta("后半段"));
      expect(itemStreamText(first.turns[0].items[0]!)).toBe("前半段");
      expect(itemStreamText(probe.turns[0].items[0]!)).toBe("前半段后半段");
      expect(itemStreamText(actual.turns[0].items[0]!)).toBe("前半段后半段");
      expect(itemStreamText(base.turns[0].items[0]!)).toBe("");
    },
  );

  it("uses the complete snapshot to repair missing text without repeating the answer", () => {
    const finalText =
      "产品更新趋势。\n\n更准的睡眠数据能否带来更好的睡眠，还需要验证。";
    const brokenText = "产品更新趋势。\n\n更准的睡眠数据能否，还需要验证。";
    const item = {
      id: "a",
      type: "agentMessage" as const,
      status: "inProgress" as const,
      createdAt: T0_ISO,
      text: brokenText,
    };
    let state = {
      ...emptyConversation("th"),
      turns: [{ ...blankTurn("trn-1", "th"), items: [item] }],
    } as Conversation;
    const completed: ConversationEvent = {
      method: "item/completed",
      params: {
        threadId: "th",
        turnId: "trn-1",
        itemId: "a",
        item: { ...item, status: "completed", text: finalText },
      },
    };
    for (let retry = 0; retry < 5; retry++) {
      state = apply(state, completed);
      expect(itemStreamText(state.turns[0].items[0]!)).toBe(finalText);
    }
  });

  it("accepts a shorter final correction and retains intentional repeated words", () => {
    const item = {
      id: "a",
      type: "agentMessage" as const,
      status: "inProgress" as const,
      createdAt: T0_ISO,
      text: "哈哈哈哈 provisional",
    };
    const base = {
      ...emptyConversation("th"),
      turns: [{ ...blankTurn("trn-1", "th"), items: [item] }],
    };
    const result = apply(base, {
      method: "item/completed",
      params: {
        threadId: "th",
        turnId: "trn-1",
        item: { ...item, status: "completed", text: "哈哈哈哈" },
      },
    });
    expect(itemStreamText(result.turns[0].items[0]!)).toBe("哈哈哈哈");
  });

  it("turn/started inserts and turn/completed replaces", () => {
    const state = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("trn-1", "th") },
      },
      {
        method: "turn/completed",
        params: {
          threadId: "th",
          turn: {
            ...blankTurn("trn-1", "th"),
            status: "completed",
            completedAt: T0_ISO,
          },
        },
      },
    );
    expect(state.turns).toHaveLength(1);
    expect(state.turns[0].status).toBe("completed");
  });

  it("turn/completed closes in-progress items missing from final payload", () => {
    const withItem = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("trn-1", "th") },
      },
      {
        method: "item/started",
        params: {
          threadId: "th",
          turnId: "trn-1",
          item: {
            id: "itm-c",
            type: "commandExecution",
            status: "inProgress",
            createdAt: T0_ISO,
            command: "npm test",
            cwd: null,
            aggregatedOutput: "",
            exitCode: null,
            processId: null,
            networkAccess: false,
          },
        },
      },
    );
    const result = reduce(withItem, {
      method: "turn/completed",
      params: {
        threadId: "th",
        turn: {
          ...blankTurn("trn-1", "th"),
          status: "completed",
          completedAt: T0_ISO,
        },
      },
    });

    expect(result.changedItemIds).toEqual(["itm-c"]);
    expect(result.next.turns[0].items[0].status).toBe("completed");
  });

  it("turn/completed marks dangling items interrupted when turn is interrupted", () => {
    const withItem = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("trn-1", "th") },
      },
      {
        method: "item/started",
        params: {
          threadId: "th",
          turnId: "trn-1",
          item: {
            id: "itm-a",
            type: "agentMessage",
            status: "inProgress",
            createdAt: T0_ISO,
            text: "partial",
          },
        },
      },
    );
    const state = reduce(withItem, {
      method: "turn/completed",
      params: {
        threadId: "th",
        turn: {
          ...blankTurn("trn-1", "th"),
          status: "interrupted",
          completedAt: T0_ISO,
        },
      },
    }).next;

    expect(state.turns[0].items[0].status).toBe("interrupted");
  });

  it("repairs a legacy completed public draft in an interrupted snapshot", () => {
    const withTurn = apply(emptyConversation("th"), {
      method: "turn/started",
      params: { threadId: "th", turn: blankTurn("trn-1", "th") },
    });
    const state = reduce(withTurn, {
      method: "turn/completed",
      params: {
        threadId: "th",
        turn: {
          ...blankTurn("trn-1", "th"),
          status: "interrupted",
          completedAt: T0_ISO,
          items: [
            {
              id: "draft-answer",
              type: "agentMessage",
              status: "completed",
              createdAt: T0_ISO,
              text: 'str = ""',
              messageKind: "commentary",
            },
          ],
        },
      },
    }).next;

    expect(state.turns[0].items[0].status).toBe("interrupted");
  });

  it("turn/interrupted optimistically closes the active turn", () => {
    const withItem = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("trn-1", "th") },
      },
      {
        method: "item/started",
        params: {
          threadId: "th",
          turnId: "trn-1",
          item: {
            id: "itm-a",
            type: "reasoning",
            status: "inProgress",
            createdAt: T0_ISO,
            content: "thinking",
          },
        },
      },
    );
    const state = reduce(withItem, {
      method: "turn/interrupted",
      params: { threadId: "th", turnId: "trn-1", completedAt: T0_ISO },
    }).next;

    expect(state.turns[0].status).toBe("interrupted");
    expect(state.turns[0].completedAt).toBe(T0_ISO);
    expect(state.turns[0].items[0].status).toBe("interrupted");
  });

  it("turn/interrupted invalidates only the last prose item, not completed evidence", () => {
    const withItems = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("trn-1", "th") },
      },
      {
        method: "item/started",
        params: {
          threadId: "th",
          turnId: "trn-1",
          item: {
            id: "tool-1",
            type: "commandExecution",
            status: "completed",
            createdAt: T0_ISO,
            command: "read_file",
            cwd: null,
            aggregatedOutput: "source",
            exitCode: 0,
            processId: null,
            networkAccess: false,
          },
        },
      },
      {
        method: "item/started",
        params: {
          threadId: "th",
          turnId: "trn-1",
          item: {
            id: "draft-answer",
            type: "agentMessage",
            status: "completed",
            createdAt: T0_ISO,
            text: "unfinished",
          },
        },
      },
    );
    const state = reduce(withItems, {
      method: "turn/interrupted",
      params: { threadId: "th", turnId: "trn-1", completedAt: T0_ISO },
    }).next;

    expect(
      state.turns[0].items.find((item) => item.id === "tool-1")?.status,
    ).toBe("completed");
    expect(
      state.turns[0].items.find((item) => item.id === "draft-answer")?.status,
    ).toBe("interrupted");
  });

  it("item/started inserts, item delta accumulates, item/completed replaces", () => {
    const turn = blankTurn("trn-1", "th");
    const state = apply(
      emptyConversation("th"),
      { method: "turn/started", params: { threadId: "th", turn } },
      {
        method: "item/started",
        params: {
          threadId: "th",
          turnId: "trn-1",
          item: {
            id: "itm-a",
            type: "agentMessage",
            status: "inProgress",
            createdAt: T0_ISO,
            text: "",
          },
        },
      },
      {
        method: "item/agentMessage/delta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: "itm-a",
          delta: "hello ",
        },
      },
      {
        method: "item/agentMessage/delta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: "itm-a",
          delta: "world",
        },
      },
      {
        method: "item/completed",
        params: {
          threadId: "th",
          turnId: "trn-1",
          item: {
            id: "itm-a",
            type: "agentMessage",
            status: "completed",
            createdAt: T0_ISO,
            text: "hello world",
          },
        },
      },
    );
    const item = state.turns[0].items.find((i) => i.id === "itm-a");
    expect(item?.type).toBe("agentMessage");
    if (item?.type === "agentMessage") {
      expect(item.text).toBe("hello world");
      expect(item.status).toBe("completed");
    }
  });

  it("replaces an in-progress subagent summary on a second item/started", () => {
    // The orchestrator bridge re-broadcasts item/started with a growing
    // summary so the workbench sub-agent view streams live instead of
    // waiting for the terminal item/completed snapshot. The reducer must
    // treat a second started-for-the-same-inProgress-item as a replace.
    const turn = blankTurn("trn-1", "th");
    const base = {
      id: "sub-1",
      type: "subagent",
      status: "inProgress",
      createdAt: T0_ISO,
      subagentId: "task-1",
      role: "researcher",
      summary: "",
    } as const;
    const state = apply(
      emptyConversation("th"),
      { method: "turn/started", params: { threadId: "th", turn } },
      {
        method: "item/started",
        params: { threadId: "th", turnId: "trn-1", item: base },
      },
      {
        method: "item/started",
        params: {
          threadId: "th",
          turnId: "trn-1",
          item: { ...base, summary: "已找到 1 篇" },
        },
      },
      {
        method: "item/started",
        params: {
          threadId: "th",
          turnId: "trn-1",
          item: {
            ...base,
            summary: "已找到 1 篇，正在阅读",
            status: "inProgress",
          },
        },
      },
    );
    const item = state.turns[0].items.find((i) => i.id === "sub-1");
    expect(item?.type).toBe("subagent");
    if (item?.type === "subagent") {
      expect(item.summary).toBe("已找到 1 篇，正在阅读");
      expect(item.status).toBe("inProgress");
    }
  });

  it("buffers streamed deltas and materializes them into the completed snapshot", () => {
    const turn = blankTurn("trn-1", "th");
    const state = apply(
      emptyConversation("th"),
      { method: "turn/started", params: { threadId: "th", turn } },
      {
        method: "item/started",
        params: {
          threadId: "th",
          turnId: "trn-1",
          item: {
            id: "itm-a",
            type: "agentMessage",
            status: "inProgress",
            createdAt: T0_ISO,
            text: "",
          },
        },
      },
      {
        method: "item/agentMessage/delta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: "itm-a",
          delta: "chunk-one ",
        },
      },
      {
        method: "item/agentMessage/delta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: "itm-a",
          delta: "chunk-two",
        },
      },
    );
    // While streaming, deltas live in the append buffer, not the wire
    // field — reads through the resolver see the accumulated text.
    const streaming = state.turns[0].items.find((i) => i.id === "itm-a");
    expect(streaming?.type).toBe("agentMessage");
    if (streaming?.type === "agentMessage") {
      expect(streaming.text).toBe("");
      expect(itemStreamText(streaming)).toBe("chunk-one chunk-two");
    }

    // A completed snapshot replaces the item; buffered chunks are
    // materialized INTO the wire field so the settled object is
    // self-contained (``itemStreamText`` keeps working too).
    const completed = reduce(state, {
      method: "item/completed",
      params: {
        threadId: "th",
        turnId: "trn-1",
        item: {
          id: "itm-a",
          type: "agentMessage",
          status: "completed",
          createdAt: T0_ISO,
          text: "",
        },
      },
    }).next;
    const settled = completed.turns[0].items.find((i) => i.id === "itm-a");
    if (settled?.type === "agentMessage") {
      expect(settled.text).toBe("chunk-one chunk-two");
      expect(itemStreamText(settled)).toBe("chunk-one chunk-two");
    }
  });

  it("materializes buffered deltas when the turn closes without an item snapshot", () => {
    const turn = blankTurn("trn-1", "th");
    const state = apply(
      emptyConversation("th"),
      { method: "turn/started", params: { threadId: "th", turn } },
      {
        method: "item/started",
        params: {
          threadId: "th",
          turnId: "trn-1",
          item: {
            id: "itm-r",
            type: "reasoning",
            status: "inProgress",
            createdAt: T0_ISO,
            summary: [],
            content: "",
          },
        },
      },
      {
        method: "item/reasoning/textDelta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: "itm-r",
          delta: "thinking…",
          contentIndex: 0,
        },
      },
    );
    const closed = reduce(state, {
      method: "turn/interrupted",
      params: { threadId: "th", turnId: "trn-1", completedAt: T0_ISO },
    }).next;
    const reasoning = closed.turns[0].items.find((i) => i.id === "itm-r");
    if (reasoning?.type === "reasoning") {
      expect(reasoning.status).toBe("interrupted");
      expect(reasoning.content).toBe("thinking…");
    }
  });

  it("reports a diagnostic when a delta lands on a settled item", () => {
    const turn = blankTurn("trn-1", "th");
    const state = apply(
      emptyConversation("th"),
      { method: "turn/started", params: { threadId: "th", turn } },
      {
        method: "item/started",
        params: {
          threadId: "th",
          turnId: "trn-1",
          item: {
            id: "itm-a",
            type: "agentMessage",
            status: "completed",
            createdAt: T0_ISO,
            text: "final",
          },
        },
      },
    );
    const diagnostics: ReducerDiagnostic[] = [];
    const next = reduce(
      state,
      {
        method: "item/agentMessage/delta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: "itm-a",
          delta: "late",
        },
      },
      (d) => diagnostics.push(d),
    ).next;
    const item = next.turns[0].items.find((i) => i.id === "itm-a");
    if (item?.type === "agentMessage") {
      expect(item.text).toBe("final");
    }
    expect(diagnostics).toEqual([
      {
        type: "lateDeltaDropped",
        turnId: "trn-1",
        itemId: "itm-a",
        kind: "agentMessage",
        itemStatus: "completed",
        deltaLength: 4,
      },
    ]);
  });

  it("passes first-class control/artifact items through lifecycle updates", () => {
    const artifact = {
      id: "itm-art",
      type: "artifact" as const,
      status: "inProgress" as const,
      createdAt: T0_ISO,
      artifactId: "art-1",
      kind: "pdf" as const,
      path: "reports/out.pdf",
      mimeType: "application/pdf",
      title: "Report",
      version: 1,
      createdByItemId: null,
      previewUrl: null,
      renderStatus: "rendering" as const,
      validationStatus: "pending" as const,
    };
    const state = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("trn-1", "th") },
      },
      {
        method: "item/started",
        params: { threadId: "th", turnId: "trn-1", item: artifact },
      },
      {
        method: "item/completed",
        params: {
          threadId: "th",
          turnId: "trn-1",
          item: {
            ...artifact,
            status: "completed",
            renderStatus: "rendered",
            validationStatus: "passed",
          },
        },
      },
    );
    const item = state.turns[0].items[0];
    expect(item.type).toBe("artifact");
    if (item.type === "artifact") {
      expect(item.renderStatus).toBe("rendered");
      expect(item.validationStatus).toBe("passed");
    }
  });

  it("delta for unknown item is a no-op (idempotent under loss)", () => {
    const state = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("trn-1", "th") },
      },
      {
        method: "item/agentMessage/delta",
        params: { threadId: "th", turnId: "trn-1", itemId: "lost", delta: "x" },
      },
    );
    expect(state.turns[0].items).toHaveLength(0);
  });

  it("item/started arriving after item/completed does not regress", () => {
    const completed = {
      id: "itm-x",
      type: "agentMessage" as const,
      status: "completed" as const,
      createdAt: T0_ISO,
      text: "final",
    };
    const inflight = { ...completed, status: "inProgress" as const, text: "" };
    const state = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("trn-1", "th") },
      },
      {
        method: "item/completed",
        params: { threadId: "th", turnId: "trn-1", item: completed },
      },
      {
        method: "item/started",
        params: { threadId: "th", turnId: "trn-1", item: inflight },
      },
    );
    const item = state.turns[0].items[0];
    expect(item.status).toBe("completed");
    if (item.type === "agentMessage") expect(item.text).toBe("final");
  });
});
