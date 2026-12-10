// Reducer tests for late/duplicate turn starts, timeline ordering,
// reasoning deltas/buckets, and commandExecution output deltas.
import { describe, expect, it } from "vitest";

import { emptyConversation } from "./items";
import { itemStreamText, reduce } from "./reducer";
import { T0_ISO, apply, blankTurn } from "./reducer.test-helpers";

describe("reducer · replay ordering and reasoning", () => {
  it("keeps a completed turn authoritative when its start arrives late", () => {
    const completedTurn = {
      ...blankTurn("trn-1", "th"),
      status: "completed" as const,
      completedAt: T0_ISO,
      items: [
        {
          id: "user",
          type: "userMessage" as const,
          status: "completed" as const,
          createdAt: T0_ISO,
          text: "inspect",
        },
        {
          id: "answer",
          type: "agentMessage" as const,
          status: "completed" as const,
          createdAt: T0_ISO,
          text: "done",
          timelineSequence: 3,
          parentItemId: "tool",
        },
        {
          id: "commentary",
          type: "agentMessage" as const,
          status: "completed" as const,
          createdAt: T0_ISO,
          text: "checking",
          messageKind: "commentary" as const,
          timelineSequence: 1,
        },
        {
          id: "tool",
          type: "commandExecution" as const,
          status: "completed" as const,
          createdAt: T0_ISO,
          command: "read_file",
          cwd: null,
          aggregatedOutput: "ok",
          exitCode: 0,
          processId: null,
          networkAccess: false,
          timelineSequence: 2,
          parentItemId: "commentary",
        },
      ],
    };
    const staleStart = {
      ...blankTurn("trn-1", "th"),
      items: [completedTurn.items[0]!],
    };

    const state = apply(
      emptyConversation("th"),
      {
        method: "turn/completed",
        params: { threadId: "th", turn: completedTurn },
      },
      {
        method: "turn/started",
        params: { threadId: "th", turn: staleStart },
      },
    );

    expect(state.turns).toHaveLength(1);
    expect(state.turns[0]?.status).toBe("completed");
    expect(state.turns[0]?.items.map((item) => item.id)).toEqual([
      "user",
      "commentary",
      "tool",
      "answer",
    ]);
  });

  it("does not let a duplicate turn start erase streamed item content", () => {
    const turn = blankTurn("trn-1", "th");
    const state = apply(
      emptyConversation("th"),
      { method: "turn/started", params: { threadId: "th", turn } },
      {
        method: "item/started",
        params: {
          threadId: "th",
          turnId: turn.id,
          item: {
            id: "answer",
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
          turnId: turn.id,
          itemId: "answer",
          delta: "streamed text",
        },
      },
      {
        method: "turn/started",
        params: {
          threadId: "th",
          turn: {
            ...turn,
            items: [
              {
                id: "answer",
                type: "agentMessage",
                status: "inProgress",
                createdAt: T0_ISO,
                text: "",
                timelineSequence: 2,
                parentItemId: "commentary",
              },
              {
                id: "commentary",
                type: "agentMessage",
                status: "completed",
                createdAt: T0_ISO,
                text: "working",
                messageKind: "commentary",
                timelineSequence: 1,
              },
            ],
          },
        },
      },
    );

    expect(state.turns[0]?.items.map((item) => item.id)).toEqual([
      "commentary",
      "answer",
    ]);
    const answer = state.turns[0]?.items.find((item) => item.id === "answer");
    expect(answer?.timelineSequence).toBe(2);
    if (answer?.type === "agentMessage") {
      expect(itemStreamText(answer)).toBe("streamed text");
    }
  });

  it("treats an identical duplicate turn start as a true no-op", () => {
    const turn = blankTurn("trn-1", "th");
    const state = apply(emptyConversation("th"), {
      method: "turn/started",
      params: { threadId: "th", turn },
    });

    const result = reduce(state, {
      method: "turn/started",
      params: { threadId: "th", turn: { ...turn, items: [] } },
    });

    expect(result.next).toBe(state);
    expect(result.changedTurnIds).toEqual([]);
    expect(result.changedItemIds).toEqual([]);
  });

  it("orders late lifecycle snapshots by server timeline sequence", () => {
    const turn = blankTurn("trn-1", "th");
    const state = apply(
      emptyConversation("th"),
      { method: "turn/started", params: { threadId: "th", turn } },
      {
        method: "item/started",
        params: {
          threadId: "th",
          turnId: turn.id,
          item: {
            id: "answer",
            type: "agentMessage",
            status: "inProgress",
            createdAt: T0_ISO,
            text: "",
            timelineSequence: 3,
            parentItemId: "tool",
          },
        },
      },
      {
        method: "item/started",
        params: {
          threadId: "th",
          turnId: turn.id,
          item: {
            id: "commentary",
            type: "agentMessage",
            status: "inProgress",
            createdAt: T0_ISO,
            text: "Checking the implementation.",
            messageKind: "commentary",
            timelineSequence: 1,
          },
        },
      },
      {
        method: "item/started",
        params: {
          threadId: "th",
          turnId: turn.id,
          item: {
            id: "tool",
            type: "commandExecution",
            status: "inProgress",
            createdAt: T0_ISO,
            command: "read_file",
            cwd: null,
            aggregatedOutput: "",
            exitCode: null,
            processId: null,
            networkAccess: false,
            timelineSequence: 2,
            parentItemId: "commentary",
          },
        },
      },
    );

    expect(state.turns[0].items.map((item) => item.id)).toEqual([
      "commentary",
      "tool",
      "answer",
    ]);
  });

  it("keeps legacy user slots fixed while ordering coordinated replay items", () => {
    const user = {
      id: "user",
      type: "userMessage" as const,
      status: "completed" as const,
      createdAt: T0_ISO,
      text: "go",
    };
    const answer = {
      id: "answer",
      type: "agentMessage" as const,
      status: "completed" as const,
      createdAt: T0_ISO,
      text: "done",
      timelineSequence: 2,
    };
    const commentary = {
      id: "commentary",
      type: "agentMessage" as const,
      status: "completed" as const,
      createdAt: T0_ISO,
      text: "working",
      messageKind: "commentary" as const,
      timelineSequence: 1,
    };
    const state = apply(emptyConversation("th"), {
      method: "turn/started",
      params: {
        threadId: "th",
        turn: {
          ...blankTurn("trn-1", "th"),
          items: [user, answer, commentary],
        },
      },
    });

    expect(state.turns[0].items.map((item) => item.id)).toEqual([
      "user",
      "commentary",
      "answer",
    ]);
  });

  it("reasoning delta accumulates onto reasoning content", () => {
    const reasoning = {
      id: "itm-r",
      type: "reasoning" as const,
      status: "inProgress" as const,
      createdAt: T0_ISO,
      summary: [],
      content: "",
    };
    const state = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("trn-1", "th") },
      },
      {
        method: "item/started",
        params: { threadId: "th", turnId: "trn-1", item: reasoning },
      },
      {
        method: "item/reasoning/textDelta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: "itm-r",
          delta: "step one. ",
          contentIndex: 0,
        },
      },
      {
        method: "item/reasoning/textDelta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: "itm-r",
          delta: "step two.",
          contentIndex: 0,
        },
      },
    );
    const item = state.turns[0].items[0];
    if (item.type === "reasoning") {
      expect(itemStreamText(item)).toBe("step one. step two.");
    } else {
      expect.fail("expected a reasoning item");
    }
  });

  it("reasoning deltas bucket by contentIndex and join in index order", () => {
    // Interleaved deltas across two contentIndex buckets — the server
    // may stream chain-of-thought (index 0) and encrypted content
    // (index 1) concurrently. The reducer must bucket them separately
    // and concatenate in ascending index order on read.
    const reasoning = {
      id: "itm-r",
      type: "reasoning" as const,
      status: "inProgress" as const,
      createdAt: T0_ISO,
      summary: [],
      content: "",
    };
    const state = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("trn-1", "th") },
      },
      {
        method: "item/started",
        params: { threadId: "th", turnId: "trn-1", item: reasoning },
      },
      // Interleave: idx0 chunk, idx1 chunk, idx0 chunk, idx1 chunk
      {
        method: "item/reasoning/textDelta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: "itm-r",
          delta: "A",
          contentIndex: 0,
        },
      },
      {
        method: "item/reasoning/textDelta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: "itm-r",
          delta: "X",
          contentIndex: 1,
        },
      },
      {
        method: "item/reasoning/textDelta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: "itm-r",
          delta: "B",
          contentIndex: 0,
        },
      },
      {
        method: "item/reasoning/textDelta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: "itm-r",
          delta: "Y",
          contentIndex: 1,
        },
      },
    );
    const item = state.turns[0].items[0];
    if (item.type === "reasoning") {
      // Bucket 0: "AB", Bucket 1: "XY" → "ABXY"
      expect(itemStreamText(item)).toBe("ABXY");
      // Wire field stays clean while streaming — chunks are buffered.
      expect(item.content).toBe("");
    } else {
      expect.fail("expected a reasoning item");
    }
  });

  it("reasoning contentIndex defaults to 0 (backward compatible)", () => {
    // Servers that omit contentIndex (or send 0) must behave exactly
    // like the pre-bucketing single-stream path.
    const reasoning = {
      id: "itm-r",
      type: "reasoning" as const,
      status: "inProgress" as const,
      createdAt: T0_ISO,
      summary: [],
      content: "",
    };
    const state = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("trn-1", "th") },
      },
      {
        method: "item/started",
        params: { threadId: "th", turnId: "trn-1", item: reasoning },
      },
      {
        method: "item/reasoning/textDelta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: "itm-r",
          delta: "only. ",
          contentIndex: 0,
        },
      },
      {
        method: "item/reasoning/textDelta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: "itm-r",
          delta: "bucket.",
          contentIndex: 0,
        },
      },
    );
    const item = state.turns[0].items[0];
    if (item.type === "reasoning") {
      expect(itemStreamText(item)).toBe("only. bucket.");
    }
  });

  it("materializes reasoning buckets into content on turn close", () => {
    // When the turn closes, buffered reasoning buckets must land in the
    // wire ``content`` field so the settled item is self-contained.
    const reasoning = {
      id: "itm-r",
      type: "reasoning" as const,
      status: "inProgress" as const,
      createdAt: T0_ISO,
      summary: [],
      content: "",
    };
    const state = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("trn-1", "th") },
      },
      {
        method: "item/started",
        params: { threadId: "th", turnId: "trn-1", item: reasoning },
      },
      {
        method: "item/reasoning/textDelta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: "itm-r",
          delta: "hello ",
          contentIndex: 0,
        },
      },
      {
        method: "item/reasoning/textDelta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: "itm-r",
          delta: "world",
          contentIndex: 1,
        },
      },
    );
    const closed = reduce(state, {
      method: "turn/completed",
      params: {
        threadId: "th",
        turn: {
          ...blankTurn("trn-1", "th"),
          status: "completed",
          completedAt: T0_ISO,
        },
      },
    }).next;
    const item = closed.turns[0].items[0];
    if (item.type === "reasoning") {
      // Buckets materialized: index 0 ("hello ") + index 1 ("world")
      expect(item.content).toBe("hello world");
      expect(itemStreamText(item)).toBe("hello world");
      expect(item.status).toBe("completed");
    }
  });

  it("commandExecution outputDelta accumulates aggregatedOutput", () => {
    const cmd = {
      id: "itm-c",
      type: "commandExecution" as const,
      status: "inProgress" as const,
      createdAt: T0_ISO,
      command: "ls",
      cwd: null,
      aggregatedOutput: "",
      exitCode: null,
      processId: null,
      networkAccess: false,
    };
    const state = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("trn-1", "th") },
      },
      {
        method: "item/started",
        params: { threadId: "th", turnId: "trn-1", item: cmd },
      },
      {
        method: "item/commandExecution/outputDelta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: "itm-c",
          delta: "line1\n",
        },
      },
      {
        method: "item/commandExecution/outputDelta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: "itm-c",
          delta: "line2\n",
        },
      },
    );
    const item = state.turns[0].items[0];
    if (item.type === "commandExecution") {
      expect(itemStreamText(item)).toBe("line1\nline2\n");
    } else {
      expect.fail("expected commandExecution");
    }
  });
});
