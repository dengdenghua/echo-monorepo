// Reducer tests for token usage, errors, hunk decisions, plan/workbench
// snapshots, MCP progress, grounding, and out-of-order event matrix.
import { describe, expect, it } from "vitest";

import { emptyConversation } from "./items";
import { reduce, type ConversationEvent } from "./reducer";
import { T0_ISO, apply, blankTurn } from "./reducer.test-helpers";

describe("reducer · events and snapshots", () => {
  it("token usage update preserves turns and items", () => {
    const before = apply(emptyConversation("th"), {
      method: "turn/started",
      params: { threadId: "th", turn: blankTurn("trn-1", "th") },
    });
    const after = reduce(before, {
      method: "thread/tokenUsage/updated",
      params: { threadId: "th", tokenUsage: { totalTokens: 42 } },
    }).next;
    expect(after.turns).toBe(before.turns);
    expect(after.tokenUsage).toEqual({ totalTokens: 42 });
  });

  it("error event surfaces an error item on the active turn", () => {
    const state = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("trn-1", "th") },
      },
      {
        method: "error",
        params: {
          threadId: "th",
          turnId: "trn-1",
          error: { message: "boom" },
          willRetry: false,
        },
      },
    );
    const errors = state.turns[0].items.filter((i) => i.type === "error");
    expect(errors).toHaveLength(1);
    if (errors[0].type === "error") {
      expect(errors[0].message).toBe("boom");
    }
  });

  it("unwraps JSON error envelopes and keeps raw diagnostics out of the title", () => {
    const raw = JSON.stringify({
      additionalDetails: null,
      codexErrorInfo: "other",
      message:
        "unexpected status 409 Conflict: Responses request replay was rejected, url: http://127.0.0.1:58238/v1/responses",
    });
    const state = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("trn-1", "th") },
      },
      {
        method: "error",
        params: {
          threadId: "th",
          turnId: "trn-1",
          error: { message: raw },
          willRetry: false,
        },
      },
    );
    const error = state.turns[0].items.find((item) => item.type === "error");
    expect(error).toMatchObject({
      type: "error",
      message:
        "unexpected status 409 Conflict: Responses request replay was rejected",
      errorInfo: {
        codexErrorInfo: "other",
        rawMessage: raw,
      },
    });
  });

  it("error item ids stay unique within the same millisecond", () => {
    const before = apply(emptyConversation("th"), {
      method: "turn/started",
      params: { threadId: "th", turn: blankTurn("trn-1", "th") },
    });
    const originalNow = Date.now;
    Date.now = () => 123;
    try {
      const state = apply(
        before,
        {
          method: "error",
          params: {
            threadId: "th",
            turnId: "trn-1",
            error: { message: "one" },
            willRetry: false,
          },
        },
        {
          method: "error",
          params: {
            threadId: "th",
            turnId: "trn-1",
            error: { message: "two" },
            willRetry: false,
          },
        },
      );
      const errors = state.turns[0].items.filter((i) => i.type === "error");
      expect(errors).toHaveLength(2);
      expect(new Set(errors.map((i) => i.id)).size).toBe(2);
    } finally {
      Date.now = originalNow;
    }
  });

  it("unknown method is a no-op", () => {
    const before = emptyConversation("th");
    // Cast through ``unknown`` — the goal is to prove the closed-set
    // switch silently ignores anything outside the union.
    const after = reduce(before, {
      method: "future/event",
      params: {},
    } as unknown as ConversationEvent).next;
    expect(after).toBe(before);
  });

  it("hunk decision marks only the targeted hunk on the target fileChange item", () => {
    const state = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("tn", "th") },
      },
      {
        method: "item/started",
        params: {
          threadId: "th",
          turnId: "tn",
          item: {
            id: "it-fc",
            type: "fileChange",
            status: "inProgress",
            createdAt: T0_ISO,
            changes: [
              {
                path: "foo.py",
                op: "update",
                hunks: [
                  {
                    id: "h1",
                    oldStart: 1,
                    oldLines: 1,
                    newStart: 1,
                    newLines: 1,
                    body: "-a\n+b\n",
                    decision: "pending",
                  },
                  {
                    id: "h2",
                    oldStart: 5,
                    oldLines: 1,
                    newStart: 5,
                    newLines: 1,
                    body: "-c\n+d\n",
                    decision: "pending",
                  },
                ],
              },
            ],
            grantRoot: null,
          },
        },
      },
      {
        method: "item/fileChange/hunkDecision",
        params: {
          threadId: "th",
          turnId: "tn",
          itemId: "it-fc",
          hunkId: "h1",
          decision: "accepted",
          path: "foo.py",
        },
      },
    );
    const fc = state.turns[0].items[0];
    if (fc.type !== "fileChange") throw new Error("expected fileChange");
    const hunks = fc.changes[0].hunks!;
    expect(hunks[0].decision).toBe("accepted");
    expect(hunks[1].decision).toBe("pending");
  });

  it("hunk decision on unknown item is a no-op", () => {
    const before = apply(emptyConversation("th"), {
      method: "turn/started",
      params: { threadId: "th", turn: blankTurn("tn", "th") },
    });
    const after = reduce(before, {
      method: "item/fileChange/hunkDecision",
      params: {
        threadId: "th",
        turnId: "tn",
        itemId: "missing",
        hunkId: "h1",
        decision: "accepted",
        path: "foo.py",
      },
    } as ConversationEvent).next;
    expect(after).toBe(before);
  });

  it("turn/plan/updated stores server-authored phases and workspace focus", () => {
    const before = apply(emptyConversation("th"), {
      method: "turn/started",
      params: { threadId: "th", turn: blankTurn("tn", "th") },
    });
    const result = reduce(before, {
      method: "turn/plan/updated",
      params: {
        threadId: "th",
        turnId: "tn",
        phases: [
          {
            id: "phase-1",
            index: 1,
            total: 2,
            title: "Inspect context",
            status: "done",
          },
          {
            id: "phase-2",
            index: 2,
            total: 2,
            title: "Patch reducer",
            status: "running",
            activeItemId: "tool-1",
          },
        ],
        workspaceFocus: {
          itemId: "tool-1",
          view: "terminal",
          title: "Running tests",
          subtitle: "pnpm test",
        },
        workbenchSnapshot: {
          schemaVersion: 2,
          version: 1,
          status: "running",
          phases: [
            {
              id: "phase-1",
              index: 1,
              total: 2,
              title: "Inspect context",
              status: "done",
            },
            {
              id: "phase-2",
              index: 2,
              total: 2,
              title: "Patch reducer",
              status: "running",
              activeItemId: "tool-1",
            },
          ],
          currentPhaseId: "phase-2",
          currentItemId: "tool-1",
          workspaceFocus: {
            itemId: "tool-1",
            view: "terminal",
            title: "Running tests",
          },
          updatedAt: T0_ISO,
        },
      },
    });

    expect(result.changedTurnIds).toEqual(["tn"]);
    expect(result.changedItemIds).toEqual([]);
    expect(result.next.turns[0].phases?.map((phase) => phase.title)).toEqual([
      "Inspect context",
      "Patch reducer",
    ]);
    expect(result.next.turns[0].workspaceFocus).toMatchObject({
      itemId: "tool-1",
      view: "terminal",
    });
    expect(result.next.turns[0].workbenchSnapshot).toMatchObject({
      version: 1,
      currentPhaseId: "phase-2",
      currentItemId: "tool-1",
    });
  });

  it("workbench/snapshot stores the current frame and mirrors phases/focus", () => {
    const before = apply(emptyConversation("th"), {
      method: "turn/started",
      params: { threadId: "th", turn: blankTurn("tn", "th") },
    });
    const result = reduce(before, {
      method: "workbench/snapshot",
      params: {
        threadId: "th",
        turnId: "tn",
        snapshot: {
          schemaVersion: 2,
          version: 2,
          status: "running",
          phases: [
            {
              id: "phase-a",
              index: 1,
              total: 1,
              title: "Browse docs",
              status: "running",
              activeItemId: "browser-1",
            },
          ],
          currentPhaseId: "phase-a",
          currentItemId: "browser-1",
          workspaceFocus: {
            itemId: "browser-1",
            view: "browser",
            title: "Browser",
          },
          updatedAt: T0_ISO,
        },
      },
    });

    expect(result.changedTurnIds).toEqual(["tn"]);
    expect(result.changedItemIds).toEqual([]);
    expect(result.next.turns[0].workbenchSnapshot?.version).toBe(2);
    expect(result.next.turns[0].phases?.[0]?.title).toBe("Browse docs");
    expect(result.next.turns[0].workspaceFocus?.view).toBe("browser");
  });

  it("item/mcpToolCall/progress updates the matching MCP item", () => {
    const before = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("tn", "th") },
      },
      {
        method: "item/started",
        params: {
          threadId: "th",
          turnId: "tn",
          item: {
            id: "mcp-1",
            type: "mcpToolCall",
            status: "inProgress",
            createdAt: T0_ISO,
            server: "browser",
            tool: "screenshot",
            arguments: {},
            result: null,
            error: null,
            durationMs: null,
          },
        },
      },
    );
    const result = reduce(before, {
      method: "item/mcpToolCall/progress",
      params: {
        threadId: "th",
        turnId: "tn",
        itemId: "mcp-1",
        progress: {
          label: "Capturing screenshot",
          status: "running",
          percent: 40,
          updatedAt: T0_ISO,
        },
        workspaceFocus: {
          itemId: "mcp-1",
          view: "browser",
          title: "Browser screenshot",
        },
      },
    });

    const item = result.next.turns[0].items[0];
    if (item.type !== "mcpToolCall") throw new Error("expected mcpToolCall");
    expect(result.changedItemIds).toEqual(["mcp-1"]);
    expect(item.progress).toMatchObject({
      label: "Capturing screenshot",
      percent: 40,
    });
    expect(result.next.turns[0].workspaceFocus?.view).toBe("browser");
  });

  it("item/fileChange/hunkDelta appends and replaces hunks idempotently", () => {
    const before = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("tn", "th") },
      },
      {
        method: "item/started",
        params: {
          threadId: "th",
          turnId: "tn",
          item: {
            id: "fc-1",
            type: "fileChange",
            status: "inProgress",
            createdAt: T0_ISO,
            changes: [],
            grantRoot: null,
          },
        },
      },
      {
        method: "item/fileChange/hunkDelta",
        params: {
          threadId: "th",
          turnId: "tn",
          itemId: "fc-1",
          path: "src/app.ts",
          op: "update",
          hunk: {
            id: "h1",
            oldStart: 1,
            oldLines: 1,
            newStart: 1,
            newLines: 1,
            body: "-old\n+new\n",
            decision: "pending",
          },
        },
      },
    );
    const after = reduce(before, {
      method: "item/fileChange/hunkDelta",
      params: {
        threadId: "th",
        turnId: "tn",
        itemId: "fc-1",
        path: "src/app.ts",
        op: "update",
        hunk: {
          id: "h1",
          oldStart: 1,
          oldLines: 1,
          newStart: 1,
          newLines: 2,
          body: "-old\n+new\n+again\n",
          decision: "pending",
        },
        workspaceFocus: {
          itemId: "fc-1",
          view: "diff",
          title: "Editing src/app.ts",
        },
      },
    }).next;

    const item = after.turns[0].items[0];
    if (item.type !== "fileChange") throw new Error("expected fileChange");
    expect(item.changes).toHaveLength(1);
    expect(item.changes[0].hunks).toHaveLength(1);
    expect(item.changes[0].hunks?.[0]?.newLines).toBe(2);
    expect(after.turns[0].workspaceFocus?.view).toBe("diff");
  });

  it("turn/metaSkill/hint attaches the hint to the matching turn", () => {
    const state = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("tn", "th") },
      },
      {
        method: "turn/metaSkill/hint",
        params: {
          threadId: "th",
          turnId: "tn",
          name: "bug-hunt",
          description: "安全漏洞猎手",
          kind: "skill_cluster",
          affinity: ["security", "code", "audit"],
          stepCount: 5,
        },
      },
    );
    expect(state.turns[0].metaSkillHint).toEqual({
      name: "bug-hunt",
      description: "安全漏洞猎手",
      kind: "skill_cluster",
      affinity: ["security", "code", "audit"],
      stepCount: 5,
    });
  });

  it("turn/metaSkill/hint for an unknown turn is a no-op", () => {
    // Race: the hint can arrive before turn/started in pathological
    // network ordering. Reducer must drop it silently rather than
    // creating a phantom turn.
    const before = apply(emptyConversation("th"));
    const result = reduce(before, {
      method: "turn/metaSkill/hint",
      params: {
        threadId: "th",
        turnId: "nope",
        name: "bug-hunt",
        description: "x",
        kind: "skill_cluster",
        affinity: [],
        stepCount: 1,
      },
    });
    expect(result.next).toBe(before);
    expect(result.changedTurnIds).toEqual([]);
  });

  it("turn/grounding attaches consulted sources to the turn", () => {
    const sources = [
      {
        kind: "doc" as const,
        title: "Hemolymph",
        path: "23-memory/hemolymph.md",
      },
      {
        kind: "source" as const,
        title: "react_loop.py",
        path: "runtime/react_loop.py:501",
      },
    ];
    const state = apply(
      emptyConversation("th"),
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("tn", "th") },
      },
      {
        method: "turn/grounding",
        params: { threadId: "th", turnId: "tn", sources },
      },
    );
    expect(state.turns[0].grounding).toEqual(sources);
  });

  it("turn/grounding with empty sources or unknown turn is a no-op", () => {
    const before = apply(emptyConversation("th"), {
      method: "turn/started",
      params: { threadId: "th", turn: blankTurn("tn", "th") },
    });
    // empty list → dropped
    const empty = reduce(before, {
      method: "turn/grounding",
      params: { threadId: "th", turnId: "tn", sources: [] },
    });
    expect(empty.next).toBe(before);
    // unknown turn (race before turn/started) → dropped silently
    const unknown = reduce(before, {
      method: "turn/grounding",
      params: {
        threadId: "th",
        turnId: "nope",
        sources: [{ kind: "doc", title: "X", path: "x.md" }],
      },
    });
    expect(unknown.next).toBe(before);
    expect(unknown.changedTurnIds).toEqual([]);
  });
});

// ===========================================================================
// Out-of-order event matrix
//
// The reducer's race safety currently lives in comments (mergeStartedTurn
// guards terminal turns; mergeDelta drops late deltas; mergeCompletedTurn
// keeps a completed snapshot authoritative). This block pins those
// invariants down with exhaustive orderings so a future refactor can't
// silently reopen a terminal turn, regress settled text, or crash on a
// reordered stream.
// ===========================================================================

function permute<T>(arr: T[]): T[][] {
  if (arr.length <= 1) return [arr];
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += 1) {
    const rest = [...arr.slice(0, i), ...arr.slice(i + 1)];
    for (const tail of permute(rest)) {
      out.push([arr[i]!, ...tail]);
    }
  }
  return out;
}

describe("reducer · out-of-order event matrix", () => {
  const FINAL_ITEM = {
    id: "itm-a",
    type: "agentMessage" as const,
    status: "completed" as const,
    createdAt: T0_ISO,
    text: "final answer",
    timelineSequence: 1,
  };
  const INFLIGHT_ITEM = {
    ...FINAL_ITEM,
    status: "inProgress" as const,
    text: "",
  };

  const events = () => [
    {
      method: "turn/started",
      params: { threadId: "th", turn: blankTurn("trn-1", "th") },
    },
    {
      method: "item/started",
      params: { threadId: "th", turnId: "trn-1", item: INFLIGHT_ITEM },
    },
    {
      method: "item/agentMessage/delta",
      params: {
        threadId: "th",
        turnId: "trn-1",
        itemId: FINAL_ITEM.id,
        // Prefix of the settled snapshot so an authoritative snapshot
        // always supersedes the accumulated live text (see
        // preserveCompletedStreamText).
        delta: "final ",
      },
    },
    {
      method: "item/completed",
      params: { threadId: "th", turnId: "trn-1", item: FINAL_ITEM },
    },
    {
      method: "turn/completed",
      params: {
        threadId: "th",
        turn: {
          ...blankTurn("trn-1", "th"),
          status: "completed",
          completedAt: T0_ISO,
          items: [FINAL_ITEM],
        },
      },
    },
  ];

  it("converges to a completed turn with full text under every lifecycle ordering", () => {
    for (const order of permute(events())) {
      const label = order.map((e) => e.method).join("→");
      const state = apply(emptyConversation("th"), ...order);
      const turn = state.turns[0];
      expect(turn?.status, label).toBe("completed");
      expect(turn?.id, label).toBe("trn-1");
      const item = turn?.items.find((i) => i.id === FINAL_ITEM.id);
      expect(item?.status, label).toBe("completed");
      if (item?.type === "agentMessage") {
        expect(item.text, label).toBe("final answer");
      }
    }
  });

  it("never reopens a terminal turn or regresses settled text with a late started/delta", () => {
    // Start from the converged terminal state, then replay the earliest
    // events (stale turn/started, stale inflight item, stale delta) on top.
    const converged = apply(emptyConversation("th"), ...events());
    const stale = [
      {
        method: "turn/started",
        params: { threadId: "th", turn: blankTurn("trn-1", "th") },
      },
      {
        method: "item/started",
        params: { threadId: "th", turnId: "trn-1", item: INFLIGHT_ITEM },
      },
      {
        method: "item/agentMessage/delta",
        params: {
          threadId: "th",
          turnId: "trn-1",
          itemId: FINAL_ITEM.id,
          delta: " late",
        },
      },
    ];
    const state = apply(converged, ...stale);
    expect(state.turns[0]?.status).toBe("completed");
    const item = state.turns[0]?.items.find((i) => i.id === FINAL_ITEM.id);
    expect(item?.status).toBe("completed");
    if (item?.type === "agentMessage") expect(item.text).toBe("final answer");
  });

  it("keeps the turn terminal when interrupt and completed arrive in any order", () => {
    const start = {
      method: "turn/started",
      params: { threadId: "th", turn: blankTurn("trn-1", "th") },
    };
    const interrupted = {
      method: "turn/interrupted",
      params: { threadId: "th", turnId: "trn-1" },
    };
    const completed = {
      method: "turn/completed",
      params: {
        threadId: "th",
        turn: {
          ...blankTurn("trn-1", "th"),
          status: "completed",
          completedAt: T0_ISO,
          items: [FINAL_ITEM],
        },
      },
    };
    for (const order of permute([start, interrupted, completed])) {
      const label = order.map((e) => e.method).join("→");
      const state = apply(emptyConversation("th"), ...order);
      const status = state.turns[0]?.status;
      // Last terminal lifecycle event is authoritative; a terminal turn is
      // never left in-progress regardless of arrival order.
      expect(["completed", "interrupted"], label).toContain(status);
      expect(status, label).not.toBe("inProgress");
    }
  });

  it("replaying the same completed sequence twice is idempotent", () => {
    const once = apply(emptyConversation("th"), ...events());
    const twice = apply(once, ...events());
    expect(twice.turns).toEqual(once.turns);
    expect(twice.turns[0]?.status).toBe("completed");
  });

  it("workflow/completed records a bounded notification list", () => {
    const evt: ConversationEvent = {
      method: "workflow/completed",
      params: {
        threadId: "th",
        workflowName: "deploy",
        workflowDescription: "ship it",
        runId: "run-1",
        stopReason: "completed",
        success: true,
        agentsStarted: 3,
        error: null,
      },
    };
    const state = apply(emptyConversation("th"), evt);
    expect(state.workflowNotifications).toHaveLength(1);
    const note = state.workflowNotifications[0]!;
    expect(note.workflowName).toBe("deploy");
    expect(note.runId).toBe("run-1");
    expect(note.success).toBe(true);
    expect(note.agentsStarted).toBe(3);
    expect(note.receivedAt).toBeTruthy();

    // Bounded: 21 notifications keep only the latest 20.
    const many = apply(
      emptyConversation("th"),
      ...Array.from({ length: 21 }, (_, i) => ({
        method: "workflow/completed" as const,
        params: {
          threadId: "th",
          workflowName: `wf-${i}`,
          workflowDescription: "",
          runId: `run-${i}`,
          stopReason: "done",
          success: true,
          agentsStarted: 1,
          error: null,
        },
      })),
    );
    expect(many.workflowNotifications).toHaveLength(20);
    expect(many.workflowNotifications[19]!.workflowName).toBe("wf-20");
  });

  it("turn/orchestrator/phase updates turn.orchestratorPhase without disturbing items", () => {
    const startEvt: ConversationEvent = {
      method: "turn/started",
      params: {
        threadId: "th",
        turn: {
          id: "t1",
          threadId: "th",
          status: "inProgress",
          startedAt: "2026-12-15T00:00:00Z",
          completedAt: null,
          items: [],
          error: null,
        },
      },
    };
    const phaseEvt: ConversationEvent = {
      method: "turn/orchestrator/phase",
      params: {
        threadId: "th",
        turnId: "t1",
        orchestrator: {
          phase: "executing",
          previousPhase: "planning",
          model: "exec-fast",
          previousModel: "planner-pro",
          plannerModel: "planner-pro",
          executorModel: "exec-fast",
          twoTierActive: true,
          reason: "plan_to_execute",
          roundIndex: 1,
          plannerRounds: 1,
          executorRounds: 1,
          phaseSwitches: 1,
        },
      },
    };
    const state = apply(emptyConversation("th"), startEvt, phaseEvt);
    expect(state.turns[0]?.orchestratorPhase?.phase).toBe("executing");
    expect(state.turns[0]?.orchestratorPhase?.model).toBe("exec-fast");
    expect(state.turns[0]?.orchestratorPhase?.twoTierActive).toBe(true);
    expect(state.turns[0]?.orchestratorPhase?.phaseSwitches).toBe(1);
  });
});
