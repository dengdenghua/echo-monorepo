import { afterEach, describe, expect, it, vi } from "vitest";

import {
  liveToolEventsFromConversation,
  liveToolEventsFromLastTurn,
} from "./use-thread-stream-realtime";
import {
  BASE_TS,
  makeConversation,
  makeConversationWithApproval,
  makeTurn,
  commandItem,
  mcpItem,
  fileChangeItem,
  todoItem,
  subagentItem,
  verificationItem,
  artifactItem,
} from "./use-thread-stream-realtime.test-helpers";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

vi.mock("@/core/realtime", () => ({
  useRealtimeThread: vi.fn(),
}));

vi.mock("@/core/i18n/hooks", () => ({
  useI18n: () => ({
    t: {
      agentWorkbenchPages: {
        inputsUploadedFiles: (count: number) => `${count} file(s) uploaded`,
      },
      chatInputBox: { uploadFailed: "Upload failed" },
      conversation: {
        previousMessagePending:
          "The previous message is still sending. Wait for confirmation, then retry.",
        steeringTurnUnavailable:
          "The original task is no longer running. Send this again as a new message.",
      },
    },
  }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("liveToolEventsFromConversation", () => {
  it("maps realtime tool items into LiveToolEvents", () => {
    const conv = makeConversation([
      makeTurn([commandItem(), mcpItem(), fileChangeItem(), todoItem()]),
    ]);

    const events = liveToolEventsFromConversation(conv);

    expect(events.map((event) => event.name)).toEqual([
      "list_cwd",
      "mcp:read",
      "file_change",
      "todo_write",
    ]);
    expect(events[0]).toMatchObject({
      id: "cmd-1",
      turnId: "turn-1",
      turnIndex: 0,
      status: "done",
      input: {
        path: ".",
        command: "list_cwd",
        tool: "list_cwd",
        cwd: "/repo",
        networkAccess: false,
      },
      output: "listed files",
    });
    expect(events[1]).toMatchObject({
      durationMs: 25,
      output: { ok: true },
    });
    expect(events[2]?.input).toMatchObject({
      changes: [{ path: "src/app.ts", op: "update" }],
      grantRoot: "/repo",
    });
    expect(events[3]?.input).toMatchObject({
      items: [{ content: "Inspect", status: "completed" }],
      explanation: "plan",
    });
  });

  it("stamps events with their owning turn instead of overloading iteration", () => {
    const conv = makeConversation([
      makeTurn([commandItem({ id: "turn-one-tool" })], "turn-one"),
      makeTurn([commandItem({ id: "turn-two-tool" })], "turn-two"),
    ]);

    const events = liveToolEventsFromConversation(conv);

    expect(
      events.map(({ id, turnId, turnIndex }) => ({ id, turnId, turnIndex })),
    ).toEqual([
      { id: "turn-one-tool", turnId: "turn-one", turnIndex: 0 },
      { id: "turn-two-tool", turnId: "turn-two", turnIndex: 1 },
    ]);
  });

  it("preserves interruption instead of claiming a completed operation", () => {
    const events = liveToolEventsFromConversation(
      makeConversation([
        makeTurn([
          commandItem({
            status: "interrupted",
            aggregatedOutput: "cancelled after live steering",
          }),
        ]),
      ]),
    );

    expect(events[0]).toMatchObject({
      id: "cmd-1",
      status: "interrupted",
      output: "cancelled after live steering",
    });
  });

  it("surfaces MCP progress without changing completed result shape when absent", () => {
    const conv = makeConversation([
      makeTurn([
        mcpItem({
          progress: {
            label: "Reading workbook",
            status: "running",
            percent: 42,
            current: 21,
            total: 50,
            preview: { sheet: "Revenue" },
            updatedAt: BASE_TS,
          },
        }),
      ]),
    ]);

    const [event] = liveToolEventsFromConversation(conv);

    expect(event.input).toMatchObject({
      progress: {
        label: "Reading workbook",
        percent: 42,
        current: 21,
        total: 50,
      },
    });
    expect(event.output).toMatchObject({
      result: { ok: true },
      progress: {
        label: "Reading workbook",
        preview: { sheet: "Revenue" },
      },
    });
  });

  it("appends server-authored turn phases as the preferred todo_write event", () => {
    const turn: Turn = {
      ...makeTurn([commandItem()]),
      phases: [
        {
          id: "phase-1",
          index: 1,
          total: 2,
          title: "Phase 1: Inspect context",
          status: "done",
        },
        {
          id: "phase-2",
          index: 2,
          total: 2,
          title: "Phase 2: Patch reducer",
          status: "running",
          activeItemId: "cmd-1",
        },
      ],
      workspaceFocus: {
        itemId: "cmd-1",
        view: "terminal",
        title: "Running tests",
      },
      workbenchSnapshot: {
        schemaVersion: 2,
        version: 3,
        status: "running",
        phases: [
          {
            id: "phase-1",
            index: 1,
            total: 2,
            title: "Phase 1: Inspect context",
            status: "done",
          },
          {
            id: "phase-2",
            index: 2,
            total: 2,
            title: "Phase 2: Patch reducer",
            status: "running",
            activeItemId: "cmd-1",
          },
        ],
        currentPhaseId: "phase-2",
        currentItemId: "cmd-1",
        workspaceFocus: {
          itemId: "cmd-1",
          view: "terminal",
          title: "Running tests",
        },
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    };

    const events = liveToolEventsFromLastTurn(makeConversation([turn]));
    const phaseEvent = events.at(-1);

    expect(phaseEvent?.id).toBe("server-phases:turn-1");
    expect(phaseEvent?.name).toBe("todo_write");
    expect(phaseEvent?.status).toBe("running");
    expect(phaseEvent?.input).toMatchObject({
      source: "turn.phases",
      workbenchSnapshot: { version: 3 },
      workspaceFocus: { itemId: "cmd-1", view: "terminal" },
      items: [
        { content: "Phase 1: Inspect context", status: "completed" },
        {
          content: "Phase 2: Patch reducer",
          status: "in_progress",
          activeItemId: "cmd-1",
        },
      ],
    });
  });

  it("maps first-class subagent, verification, and artifact items into LiveToolEvents", () => {
    const conv = makeConversation([
      makeTurn([
        subagentItem({ parentItemId: "parent-call-1" }),
        verificationItem(),
        artifactItem(),
      ]),
    ]);

    const events = liveToolEventsFromConversation(conv);

    expect(events.map((event) => event.name)).toEqual([
      "subagent",
      "verification:test",
      "artifact",
    ]);
    expect(events[0]).toMatchObject({
      agentId: "researcher-a",
      subAgentRole: "researcher",
      subagentCodename: "Spark-abc",
      parentToolUseId: "parent-call-1",
      iterationCount: 2,
      filesTouched: ["notes.md"],
    });
    expect(events[1]).toMatchObject({
      output: { exitCode: 0, summary: "passed" },
    });
    expect(events[2]).toMatchObject({
      input: {
        path: "reports/out.pdf",
        kind: "pdf",
        workspaceFocus: {
          itemId: "artifact-1",
          view: "artifact",
          title: "Report",
          subtitle: "reports/out.pdf",
          previewUrl: "/preview/report",
        },
      },
      output: { renderStatus: "rendered", validationStatus: "passed" },
    });
  });

  it("maps team swarm MCP items to the shared swarm event name", () => {
    const conv = makeConversation([
      makeTurn([
        mcpItem({
          id: "team-1",
          server: "team",
          tool: "team_swarm",
          arguments: {
            schema: "echo.group_fanout_run.v1",
            collaboration_run_id: "cowork-fanout:turn-1",
            specs: [{ agent_id: "db-agent", task: "check schema" }],
          },
          result: {
            schema: "echo.group_fanout_result.v1",
            replies: [{ agent_id: "db-agent", ok: true, reply: "done" }],
          },
        }),
      ]),
    ]);

    const events = liveToolEventsFromConversation(conv);

    expect(events[0]).toMatchObject({
      id: "team-1",
      name: "team_swarm",
      input: {
        server: "team",
        tool: "team_swarm",
        arguments: expect.objectContaining({
          collaboration_run_id: "cowork-fanout:turn-1",
        }),
      },
      output: {
        schema: "echo.group_fanout_result.v1",
      },
    });
  });

  it("precomputes isReportLike at mapping time", () => {
    const conv = makeConversation([
      makeTurn([
        commandItem({ id: "plain" }),
        commandItem({
          id: "report-output",
          aggregatedOutput: "wrote reports/out.docx",
        }),
        mcpItem({ id: "report-tool", tool: "report-writing" }),
      ]),
    ]);

    const events = liveToolEventsFromConversation(conv);

    expect(events.map((event) => [event.id, event.isReportLike])).toEqual([
      ["plain", false],
      ["report-output", true],
      ["report-tool", true],
    ]);
  });

  it("preserves running and failed statuses", () => {
    const conv = makeConversation([
      makeTurn([
        commandItem({ id: "running", status: "inProgress" }),
        commandItem({
          id: "failed",
          status: "failed",
          aggregatedOutput: "boom",
        }),
        commandItem({ id: "declined", status: "declined" }),
      ]),
    ]);

    expect(
      liveToolEventsFromConversation(conv).map((event) => event.status),
    ).toEqual(["running", "error", "error"]);
  });

  it("returns only the latest turn for lastTurnToolEvents", () => {
    const conv = makeConversation([
      makeTurn([commandItem({ id: "old", command: "read_file" })], "turn-old"),
      makeTurn([commandItem({ id: "new", command: "web_search" })], "turn-new"),
    ]);

    expect(
      liveToolEventsFromConversation(conv).map((event) => event.id),
    ).toEqual(["old", "new"]);
    expect(liveToolEventsFromLastTurn(conv).map((event) => event.id)).toEqual([
      "new",
    ]);
  });

  it("surfaces pending approvals as waiting tool events", () => {
    const conv = makeConversationWithApproval([
      makeTurn([commandItem({ id: "old", command: "read_file" })]),
    ]);

    const allEvents = liveToolEventsFromConversation(conv);
    const lastTurnEvents = liveToolEventsFromLastTurn(conv);

    expect(allEvents.at(-1)).toMatchObject({
      id: "cmd-approval",
      name: "exec_shell",
      status: "waiting_approval",
      input: {
        requestId: 7,
        argsPreview: "rm -rf /tmp/demo",
      },
    });
    expect(lastTurnEvents.at(-1)?.status).toBe("waiting_approval");
  });

  it("translates a __subagent_spawned__ marker into a lifecycle=spawned event", () => {
    const conv = makeConversation([
      makeTurn([
        mcpItem({
          id: "spawn-1",
          status: "inProgress",
          tool: "__subagent_spawned__",
          server: "subagent",
          arguments: {
            agent_id: "researcher_a",
            role: "researcher",
            codename: "Spark-abc",
            avatar: "🔍",
            prompt_preview: "explore vendor X",
            parent_tool_use_id: "parent-call-1",
          },
          result: null,
          durationMs: null,
        }),
      ]),
    ]);

    const events = liveToolEventsFromConversation(conv);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      id: "spawn-1",
      lifecycle: "spawned",
      status: "running",
      agentId: "researcher_a",
      subAgentRole: "researcher",
      subagentCodename: "Spark-abc",
      parentToolUseId: "parent-call-1",
      subagentAvatar: "🔍",
    });
  });

  it("recovers the requested lane id when custom siblings share one builtin role", () => {
    const conv = makeConversation([
      makeTurn([
        mcpItem({
          id: "spawn-custom-reader",
          status: "inProgress",
          tool: "__subagent_spawned__",
          server: "runtime",
          arguments: {
            agent_id: "explorer",
            role: "explorer",
            codename: "Spark-4f6",
            prompt_preview:
              "# Role: reader_readme\n\nYou are acting as reader_readme",
          },
          result: null,
          durationMs: null,
        }),
        mcpItem({
          id: "finish-custom-reader",
          tool: "__subagent_finished__",
          server: "runtime",
          arguments: {},
          result: {
            agent_id: "explorer",
            role: "explorer",
            codename: "Spark-4f6",
            ok: true,
          },
          durationMs: null,
        }),
      ]),
    ]);

    const events = liveToolEventsFromConversation(conv);
    expect(events.map((event) => event.agentId)).toEqual([
      "reader_readme",
      "reader_readme",
    ]);
  });

  it("uses codename for legacy same-role child tools instead of collapsing siblings", () => {
    const conv = makeConversation([
      makeTurn([
        mcpItem({
          id: "legacy-child-tool",
          server: "subagent",
          tool: "read_file",
          arguments: {
            agent_id: "explorer",
            sub_agent_role: "explorer",
            subagent_codename: "Spark-4f6",
            input: { path: "README.md" },
          },
          result: { output_preview: "ok" },
        }),
      ]),
    ]);

    expect(liveToolEventsFromConversation(conv)[0]?.agentId).toBe("Spark-4f6");
  });

  it("uses the same codename for a legacy same-role finish marker", () => {
    const conv = makeConversation([
      makeTurn([
        mcpItem({
          id: "legacy-child-progress",
          status: "inProgress",
          server: "subagent",
          tool: "__subagent_progress__",
          arguments: {
            agent_id: "explorer",
            sub_agent_role: "explorer",
            subagent_codename: "Spark-4f6",
          },
          result: null,
          durationMs: null,
        }),
        mcpItem({
          id: "legacy-child-finish",
          server: "runtime",
          tool: "__subagent_finished__",
          arguments: {},
          result: {
            requested_agent_id: "explorer",
            agent_id: "explorer",
            role: "explorer",
            codename: "Spark-4f6",
            ok: true,
          },
        }),
      ]),
    ]);

    expect(
      liveToolEventsFromConversation(conv).map((event) => event.agentId),
    ).toEqual(["Spark-4f6", "Spark-4f6"]);
  });

  it("attributes durable child tool steps to the matching agent lane", () => {
    const conv = makeConversation([
      makeTurn([
        mcpItem({
          id: "subagent-tool-search",
          server: "subagent",
          tool: "web_search",
          arguments: {
            agent_id: "researcher-a",
            sub_agent_role: "researcher",
            subagent_codename: "Spark-a1",
            subagent_avatar: "🔎",
            parent_tool_use_id: "orchestration-1",
            input: { query: "Echo Agent" },
          },
          result: { output_preview: "3 results", status: "success" },
          durationMs: 320,
        }),
      ]),
    ]);

    expect(liveToolEventsFromConversation(conv)[0]).toMatchObject({
      id: "subagent-tool-search",
      name: "web_search",
      status: "done",
      agentId: "researcher-a",
      subAgentRole: "researcher",
      subagentCodename: "Spark-a1",
      subagentAvatar: "🔎",
      parentToolUseId: "orchestration-1",
      durationMs: 320,
    });
  });

  it("maps streamed child prose to one public progress event", () => {
    const conv = makeConversation([
      makeTurn([
        mcpItem({
          id: "subagent-progress-a",
          status: "inProgress",
          server: "subagent",
          tool: "__subagent_progress__",
          arguments: {
            agent_id: "researcher-a",
            sub_agent_role: "researcher",
            subagent_codename: "Spark-a1",
            subagent_avatar: "🔎",
            parent_tool_use_id: "orchestration-1",
            round: 2,
          },
          progress: {
            label: "子智能体输出",
            status: "running",
            preview: "已查看两个来源，正在核对第三个来源",
            updatedAt: BASE_TS,
          },
          result: null,
          durationMs: null,
        }),
      ]),
    ]);

    expect(liveToolEventsFromConversation(conv)[0]).toMatchObject({
      id: "subagent-progress-a",
      name: "subagent_progress",
      status: "running",
      agentId: "researcher-a",
      subAgentRole: "researcher",
      subagentCodename: "Spark-a1",
      observation: "已查看两个来源，正在核对第三个来源",
    });
  });

  it("carries a failed sub-agent's reason onto the event", () => {
    // Regression: this mapper whitelists fields off `result` by name, and
    // `error` was not on the list. The backend had always sent a concrete
    // cause, but a failed lane reached the UI as `status: "error"` and
    // nothing else -- in thread teD7hPf9dkGOExwO0dIiBE the user asked
    // "why did it fail" three times because the screen could not say.
    const conv = makeConversation([
      makeTurn([
        mcpItem({
          id: "finish-fail",
          status: "completed",
          tool: "__subagent_finished__",
          server: "subagent",
          arguments: {},
          result: {
            codename: "Kite-1ae",
            avatar: "\u{1F50D}",
            role: "researcher",
            agent_id: "researcher",
            ok: false,
            duration_s: 132.75,
            iteration_count: 7,
            files_touched: [],
            error:
              "ConnectError: [SSL: UNEXPECTED_EOF_WHILE_READING] EOF occurred in violation of protocol (_ssl.c:1010)",
          },
          durationMs: null,
        }),
      ]),
    ]);

    const events = liveToolEventsFromConversation(conv);
    expect(events).toHaveLength(1);
    expect(events[0].status).toBe("error");
    expect(events[0].error).toContain("UNEXPECTED_EOF_WHILE_READING");
  });

  it("leaves error unset when a sub-agent succeeded", () => {
    const conv = makeConversation([
      makeTurn([
        mcpItem({
          id: "finish-ok",
          status: "completed",
          tool: "__subagent_finished__",
          server: "subagent",
          arguments: {},
          result: {
            codename: "Halo-59c",
            role: "researcher",
            agent_id: "researcher",
            ok: true,
            duration_s: 143.15,
            error: null,
          },
          durationMs: null,
        }),
      ]),
    ]);

    const events = liveToolEventsFromConversation(conv);
    expect(events[0].status).toBe("done");
    expect(events[0].error).toBeUndefined();
  });

  it("translates a __subagent_finished__ marker into a lifecycle=finished event", () => {
    const conv = makeConversation([
      makeTurn([
        mcpItem({
          id: "finish-1",
          status: "completed",
          tool: "__subagent_finished__",
          server: "subagent",
          arguments: {},
          result: {
            agent_id: "researcher_a",
            role: "researcher",
            codename: "Spark-abc",
            avatar: "🔍",
            parent_tool_use_id: "parent-call-1",
            ok: true,
            duration_s: 1.5,
            iteration_count: 3,
            files_touched: ["a.py", "b.py"],
            output: "找到了三篇相关专利",
          },
          durationMs: 1500,
        }),
      ]),
    ]);

    const events = liveToolEventsFromConversation(conv);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      id: "finish-1",
      lifecycle: "finished",
      status: "done",
      durationMs: 1500,
      agentId: "researcher_a",
      subAgentRole: "researcher",
      subagentCodename: "Spark-abc",
      subagentAvatar: "🔍",
      parentToolUseId: "parent-call-1",
      iterationCount: 3,
      filesTouched: ["a.py", "b.py"],
    });
    // The bridge now carries the answer text on result.output; it must be
    // surfaced as observation so the workbench can render a readable final
    // message instead of falling back to the raw result envelope.
    expect(events[0]?.observation).toBe("找到了三篇相关专利");
  });

  it("marks a __subagent_finished__ event as error when ok is false", () => {
    const conv = makeConversation([
      makeTurn([
        mcpItem({
          id: "finish-err",
          status: "completed",
          tool: "__subagent_finished__",
          server: "subagent",
          arguments: {},
          result: {
            agent_id: "researcher_a",
            role: "researcher",
            codename: "Spark-abc",
            avatar: "🔍",
            ok: false,
            duration_s: 0.5,
            iteration_count: 1,
            files_touched: [],
            error: "boom",
          },
          durationMs: 500,
        }),
      ]),
    ]);

    const events = liveToolEventsFromConversation(conv);
    expect(events[0]?.lifecycle).toBe("finished");
    expect(events[0]?.status).toBe("error");
  });
});
