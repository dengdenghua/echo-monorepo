import { screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import type { AIMessage, Message } from "@/core/api/types";
import type { BaseStream } from "@/core/api/use-stream-types";
import type { AgentThreadState } from "@/core/threads";
import { SubtasksProvider } from "@/core/tasks/context";
import { renderWithProviders } from "@/test/harness";

import { ThreadProviders } from "./context";
import { MessageList } from "./message-list";

vi.mock("../artifacts", () => ({
  useArtifacts: () => ({
    setOpen: vi.fn(),
    autoOpen: false,
    autoSelect: false,
    selectedArtifact: null,
    select: vi.fn(),
  }),
}));

vi.mock("@/core/settings", () => ({
  useLocalSettings: () => [
    {
      display: {
        chat_font_size: "medium",
      },
    },
    vi.fn(),
  ],
}));

describe("MessageList subagent deduplication", () => {
  test("coalesces call_agent_parallel and separate spawn/finish AIMessages into a single cluster without duplicate cards", () => {
    const messages: Message[] = [
      { id: "u1", type: "human", content: "并行调研仓库" },
      {
        id: "m-parallel",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "call-parallel",
            name: "echo.call_agent_parallel",
            args: {
              specs: [
                {
                  agent_id: "deps-researcher",
                  role: "researcher",
                  prompt: "读取 pyproject.toml 并整理核心依赖",
                },
                {
                  agent_id: "positioning-researcher",
                  role: "researcher",
                  prompt: "读取 README.md 总结项目定位",
                },
              ],
            },
          },
        ],
      } as AIMessage,
      {
        id: "m-spawn-1",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "spawn-1",
            name: "runtime.__subagent_spawned__",
            args: {
              requested_agent_id: "deps-researcher",
              role: "researcher",
              codename: "依赖调研",
              status: "inProgress",
            },
          },
        ],
      } as AIMessage,
      {
        id: "m-spawn-2",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "spawn-2",
            name: "runtime.__subagent_spawned__",
            args: {
              requested_agent_id: "positioning-researcher",
              role: "researcher",
              codename: "项目定位调研",
              status: "inProgress",
            },
          },
        ],
      } as AIMessage,
      {
        id: "m-finish-1",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "finish-1",
            name: "runtime.__subagent_finished__",
            args: {
              requested_agent_id: "deps-researcher",
              role: "researcher",
              codename: "依赖调研",
              ok: true,
              output: "核心依赖总结完成",
            },
          },
        ],
      } as AIMessage,
      {
        id: "m-finish-2",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "finish-2",
            name: "runtime.__subagent_finished__",
            args: {
              requested_agent_id: "positioning-researcher",
              role: "researcher",
              codename: "项目定位调研",
              ok: true,
              output: "项目定位总结完成",
            },
          },
        ],
      } as AIMessage,
      {
        id: "m-final",
        type: "ai",
        content: "整理完成。",
      } as AIMessage,
    ];

    const thread = {
      messages,
      values: { title: "Test", messages },
      isLoading: false,
      isThreadLoading: false,
      error: undefined,
      stop: vi.fn(),
      submit: vi.fn(),
    } as unknown as BaseStream<AgentThreadState>;

    renderWithProviders(
      <SubtasksProvider>
        <ThreadProviders threadId="t-dedupe" thread={thread}>
          <MessageList threadId="t-dedupe" thread={thread} />
        </ThreadProviders>
      </SubtasksProvider>,
      { locale: "zh-CN" },
    );

    expect(screen.getAllByRole("button", { name: /依赖调研/ })).toHaveLength(1);
    expect(
      screen.getAllByRole("button", { name: /项目定位调研/ }),
    ).toHaveLength(1);
    expect(screen.queryByText("运行中")).toBeNull();
  });
});
