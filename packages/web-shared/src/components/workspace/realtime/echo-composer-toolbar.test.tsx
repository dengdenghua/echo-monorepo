import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { EchoComposerToolbar } from "./echo-composer-toolbar";
import { renderWithProviders } from "@/test/harness";
import type { LiveToolEvent } from "@/components/workspace/live-tool-timeline-types";

vi.mock("@/core/agents", () => ({
  useAgents: () => ({
    agents: [
      { name: "echo", display_name: "Echo", description: "self", model: "auto", tool_groups: null },
      { name: "eve", display_name: "Eve", description: "首席助理", model: "auto", tool_groups: null },
      { name: "kane", display_name: "Kane", description: "工程搭档", model: "auto", tool_groups: null },
      { name: "zero", display_name: "Zero", description: "学术研究", model: "auto", tool_groups: null },
    ],
    isLoading: false,
  }),
}));

describe("EchoComposerToolbar", () => {
  it("shows a navigation control only on edges with more roles", () => {
    const { container } = renderWithProviders(
      <EchoComposerToolbar isLoading={false} events={[]} onInsertMention={vi.fn()} />,
      { locale: "zh-CN" },
    );
    const viewport = container.querySelector<HTMLDivElement>(".echo-quick-role-viewport")!;
    const previous = () => screen.queryByRole("button", { name: "向前浏览角色" });
    const next = () => screen.queryByRole("button", { name: "向后浏览角色" });
    expect(previous()).toBeNull();
    expect(next()).toBeNull();

    Object.defineProperties(viewport, {
      clientWidth: { value: 320 },
      scrollWidth: { value: 800 },
    });
    fireEvent.scroll(viewport);
    expect(previous()).toBeNull();
    expect(next()).toBeEnabled();

    viewport.scrollLeft = 200;
    fireEvent.scroll(viewport);
    expect(previous()).toBeEnabled();
    expect(next()).toBeEnabled();

    viewport.scrollLeft = 480;
    fireEvent.scroll(viewport);
    expect(previous()).toBeEnabled();
    expect(next()).toBeNull();
  });

  it("inserts @role mentions and surfaces live coordination strip while running", () => {
    const onInsertMention = vi.fn();
    const onOpenTeamRoster = vi.fn();
    const runningEvents: LiveToolEvent[] = [
      {
        id: "run-1",
        name: "call_agent_parallel",
        status: "running",
        startedAt: 1000,
        iteration: 1,
        input: {
          specs: [
            { agent_id: "kane", prompt: "分析构建失败" },
            { agent_id: "zero", prompt: "汇总测试基线" },
          ],
        },
      },
    ];

    renderWithProviders(
      <EchoComposerToolbar
        isLoading
        events={runningEvents}
        onInsertMention={onInsertMention}
        onOpenTeamRoster={onOpenTeamRoster}
      />,
      { locale: "zh-CN" },
    );

    const strip = screen.getByTestId("echo-live-coordination-strip");
    expect(strip).toHaveTextContent("小怪兽正在协调 Kane、Zero 并行处理中（2 项）");

    fireEvent.click(screen.getByRole("button", { name: "团队值班表" }));
    expect(onOpenTeamRoster).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "@Kane 工程" }));
    expect(onInsertMention).toHaveBeenCalledWith("@kane ");
  });
});
