import { QueryClient } from "@tanstack/react-query";
import { fireEvent, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { renderWithProviders } from "@/test/harness";
import { agentsQueryKey } from "@/core/agents/hooks";
import { InlineSubagentCards, deriveSubagentsFromMessages } from "./inline-subagent-cards";

test.each(["/api/agents/twin_health/avatar", null])(
  "uses the installed role visual for an older receipt (image=%s)",
  (avatarUrl) => {
    const client = new QueryClient();
    client.setQueryData(
      agentsQueryKey(),
      [
        {
          name: "twin_health",
          display_name: "医疗健康协作分身",
          icon: "🩺",
          avatar_url: avatarUrl,
        },
      ],
    );
    const { container } = renderWithProviders(
      <InlineSubagentCards
        settled
        agents={[
          {
            id: "twin_health",
            name: "医疗健康协作分身",
            avatar: "🐙",
            status: "done",
            task: "回归",
            filesTouchedCount: 0,
          },
        ]}
      />,
      { queryClient: client },
    );
    expect(screen.queryByText("🐙")).not.toBeInTheDocument();
    if (avatarUrl) {
      expect(container.querySelector("img")).toHaveAttribute("src", avatarUrl);
      // Compact roster URLs are optimistic; a missing image falls back to
      // a neutral monogram instead of leaving an invisible broken image.
      for (const img of container.querySelectorAll("img")) fireEvent.error(img);
    }
    // Emoji role glyphs are never drawn (ECHO brand): monogram of the name.
    expect(screen.queryByText("🩺")).not.toBeInTheDocument();
    expect(screen.getAllByText("医").length).toBeGreaterThan(0);
  },
);

test("unwraps MCP Arguments wrapper when deriving subagent cards", () => {
  const derived = deriveSubagentsFromMessages([
    {
      id: "ai-mcp-1",
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: "step-4",
          name: "call_agent",
          args: {
            ServerName: "echo",
            ToolName: "call_agent",
            Arguments: {
              agent_id: "kane",
              prompt: "Read pyproject.toml",
            },
          },
        },
      ],
    },
  ]);
  expect(derived).toHaveLength(1);
  expect(derived[0]?.id).toBe("kane");
  expect(derived[0]?.name).toBe("kane");
  expect(derived[0]?.task).toContain("Read pyproject.toml");
});

test("shows virtual role badge on ephemeral subagents and omits it on registered personas", () => {
  const client = new QueryClient();
  client.setQueryData(
    agentsQueryKey(),
    [
      {
        name: "twin_health",
        display_name: "医疗健康协作分身",
        icon: "🩺",
        avatar_url: null,
      },
    ],
  );
  const { container, rerender } = renderWithProviders(
    <InlineSubagentCards
      settled
      agents={[
        {
          id: "deps-auditor",
          name: "deps-auditor",
          role: "reviewer",
          status: "done",
          task: "Inspect pyproject.toml",
          filesTouchedCount: 0,
        },
      ]}
    />,
    { queryClient: client, locale: "zh-CN" },
  );
  expect(screen.getByTestId("virtual-subagent-badge")).toHaveTextContent(
    "临时 · reviewer",
  );
  const roleBadge = container.querySelector('[data-subagent-icon="reviewer"]');
  expect(roleBadge).not.toBeNull();
  expect(roleBadge?.querySelector("svg")).not.toBeNull();

  rerender(
    <InlineSubagentCards
      settled
      agents={[
        {
          id: "twin_health",
          name: "医疗健康协作分身",
          role: "cowork",
          status: "done",
          task: "回归",
          filesTouchedCount: 0,
        },
      ]}
    />,
  );
  expect(screen.queryByTestId("virtual-subagent-badge")).not.toBeInTheDocument();
  expect(screen.getAllByText("医").length).toBeGreaterThan(0);
});

test("shows concise live action hint while subagent is running and clears it once settled", () => {
  const runningEvents = [
    {
      id: "spawn-1",
      name: "subagent",
      lifecycle: "spawned" as const,
      status: "running" as const,
      startedAt: 1000,
      iteration: 0,
      agentId: "deps-researcher",
      subAgentRole: "researcher",
      subagentCodename: "依赖调研",
      input: { prompt_preview: "读取 pyproject.toml" },
    },
    {
      id: "child-read",
      name: "read_file",
      status: "running" as const,
      startedAt: 1100,
      iteration: 1,
      agentId: "deps-researcher",
      subAgentRole: "researcher",
      subagentCodename: "依赖调研",
      input: { path: "pyproject.toml" },
    },
  ];
  const { rerender } = renderWithProviders(
    <InlineSubagentCards events={runningEvents} />,
    { locale: "zh-CN" },
  );
  expect(screen.getByTestId("subagent-live-action")).toHaveTextContent(
    "正在读取 pyproject.toml",
  );

  rerender(
    <InlineSubagentCards
      events={[
        ...runningEvents,
        {
          id: "finish-1",
          name: "subagent",
          lifecycle: "finished" as const,
          status: "done" as const,
          startedAt: 1200,
          iteration: 2,
          agentId: "deps-researcher",
          subAgentRole: "researcher",
          subagentCodename: "依赖调研",
          output: { output: "已完成" },
        },
      ]}
    />,
  );
  expect(screen.queryByTestId("subagent-live-action")).not.toBeInTheDocument();
});
