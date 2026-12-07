import { describe, expect, it } from "vitest";
import { subagentMessages } from "./subagent-process-messages";
import type { AgentTile } from "../agent-workbench-utils";
import type { WorkBlock } from "../work-blocks";

const baseAgent: AgentTile = {
  id: "deps-auditor",
  name: "deps-auditor",
  label: "deps-auditor",
  status: "done",
  task: "Audit dependencies",
  blackboardWrites: [],
  filesTouched: [],
  eventCount: 1,
  startedAt: 1000,
};

function makeCallBlock(
  outputText: string,
  observation?: string,
  lifecycle?: "spawned" | "finished",
): WorkBlock {
  return {
    id: "block-call-1",
    event: {
      id: "call-1",
      name: lifecycle ? "subagent" : "call_agent",
      lifecycle,
      status: "done",
      observation,
      output: outputText,
      startedAt: 1000,
      iteration: 1,
    },
    title: "deps-auditor",
    status: "done",
    outputText,
    kind: "tool_use",
    actionKey: lifecycle ? "subagent" : "call_agent",
    target: "deps-auditor",
    subtitle: "deps-auditor",
    startedAt: 1000,
    inputText: "{}",
  };
}

describe("subagentMessages", () => {
  it("extracts readable Markdown from complete JSON subagent receipts", () => {
    const raw = JSON.stringify({
      agent_id: "deps-auditor",
      success: true,
      output: "# Core Deps\n- fastapi\n- pydantic",
    });
    const projectedFromLifecycle = subagentMessages(baseAgent, [
      makeCallBlock(raw, raw, "finished"),
    ]);
    expect(projectedFromLifecycle.answer?.content).toBe(
      "# Core Deps\n- fastapi\n- pydantic",
    );

    const projectedFromSummary = subagentMessages(
      { ...baseAgent, resultSummary: raw },
      [makeCallBlock(raw, raw)],
    );
    expect(projectedFromSummary.answer?.content).toBe(
      "# Core Deps\n- fastapi\n- pydantic",
    );
    expect(projectedFromSummary.process[1]?.content).toBe(
      "# Core Deps\n- fastapi\n- pydantic",
    );
  });

  it("recovers clean Markdown when legacy persisted JSON receipt is truncated mid-object", () => {
    const truncated =
      '{"agent_id": "deps-auditor", "success": true, "session_id": "sub_1", ' +
      '"output": "## 依赖清单\\n- \\"fastapi\\": web framework\\n- uvicorn: asgi server';
    const projectedFromLifecycle = subagentMessages(baseAgent, [
      makeCallBlock(truncated, truncated, "finished"),
    ]);
    expect(projectedFromLifecycle.answer?.content).toBe(
      '## 依赖清单\n- "fastapi": web framework\n- uvicorn: asgi server',
    );

    const projectedFromSummary = subagentMessages(
      { ...baseAgent, resultSummary: truncated },
      [makeCallBlock(truncated, truncated)],
    );
    expect(projectedFromSummary.answer?.content).toBe(
      '## 依赖清单\n- "fastapi": web framework\n- uvicorn: asgi server',
    );
    expect(projectedFromSummary.process[1]?.content).toBe(
      '## 依赖清单\n- "fastapi": web framework\n- uvicorn: asgi server',
    );
  });

  it("unwraps Codex MCP contentItems JSON previews and omits outer call_agent wrapper when child steps exist", () => {
    const mcpArrayPreview = JSON.stringify([
      {
        type: "inputText",
        text: JSON.stringify({
          path: "pyproject.toml",
          lines: 467,
          bytes: 16947,
          content: "[project]\nname = 'echo'",
        }),
      },
    ]);
    const truncatedMcpPreview =
      '[{"type":"inputText","text":"{\\"path\\":\\"README.md\\",\\"lines\\":120,\\"bytes\\":5120,\\"content\\":\\"# Echo';

    const childReadBlock: WorkBlock = {
      id: "block-child-1",
      event: {
        id: "child-1",
        name: "read_file",
        status: "done",
        observation: mcpArrayPreview,
        output: mcpArrayPreview,
        startedAt: 1100,
        iteration: 1,
      },
      title: "read_file",
      status: "done",
      outputText: mcpArrayPreview,
      kind: "read",
      actionKey: "read_file",
      target: "pyproject.toml",
      subtitle: "pyproject.toml",
      startedAt: 1100,
      inputText: '{"path":"pyproject.toml"}',
    };
    const childTruncatedBlock: WorkBlock = {
      ...childReadBlock,
      id: "block-child-2",
      event: {
        ...childReadBlock.event,
        id: "child-2",
        observation: truncatedMcpPreview,
        output: truncatedMcpPreview,
      },
      outputText: truncatedMcpPreview,
    };

    const outerWrapper = makeCallBlock(
      JSON.stringify({ agent_id: "deps-auditor", success: true, output: "Final Answer" }),
    );
    const projected = subagentMessages(
      { ...baseAgent, resultSummary: "Final Answer" },
      [outerWrapper, childReadBlock, childTruncatedBlock],
    );

    const toolNames = projected.process.flatMap((msg) =>
      msg.type === "ai" ? (msg.tool_calls ?? []).map((c) => c.name) : [],
    );
    expect(toolNames).toEqual(["read_file", "read_file"]);
    expect(projected.process[1]?.content).toBe("467 lines, 16947 bytes");
    expect(projected.process[3]?.content).toBe("# Echo");
  });
});
