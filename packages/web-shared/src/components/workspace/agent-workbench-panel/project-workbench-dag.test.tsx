import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { MilestonePipelineGraph } from "./project-workbench-dag";
import type { MilestoneView, ProjectTaskReadModel } from "./project-workbench-types";

describe("MilestonePipelineGraph", () => {
  const milestones: MilestoneView[] = [
    {
      id: "MS1",
      name: "方案与设计",
      status: "in_progress",
      health: "on_track",
      priority: "P1",
      due_at: "",
      done: 1,
      total: 2,
      failed: 0,
      progress: 0.5,
      progressPercent: 50,
    },
  ];

  const tasks: ProjectTaskReadModel[] = [
    {
      id: "T1",
      milestone_id: "MS1",
      type: "research",
      goal: "竞品架构调研",
      assigned_role: "research",
      assigned_agent: "general",
      team_mode: "swarm",
      priority: "P1",
      estimate: 1,
      due_at: "",
      acceptance_criteria: [],
      status: "done",
      attempts: 1,
      depends_on: [],
    },
    {
      id: "T2",
      milestone_id: "MS1",
      type: "code",
      goal: "核心状态机重构",
      assigned_role: "engineer",
      assigned_agent: "general",
      team_mode: "single",
      execution_depth: "standard",
      priority: "P0",
      estimate: 2,
      due_at: "",
      acceptance_criteria: [],
      status: "pending",
      attempts: 0,
      depends_on: ["T1"],
    },
  ];

  it("renders topological layers and triggers inline configure + steer controls", () => {
    const onConfigure = vi.fn();
    const onSteer = vi.fn();
    renderWithProviders(
      <MilestonePipelineGraph
        milestones={milestones}
        tasks={tasks}
        onConfigureTask={onConfigure}
        onSteerTask={onSteer}
      />,
      { locale: "zh-CN" },
    );

    expect(screen.getByText("阶段流水线 & 任务拓扑")).toBeInTheDocument();
    expect(screen.getByText("并行起点")).toBeInTheDocument();
    expect(screen.getByText("第 2 级下游（依赖完成后启动）")).toBeInTheDocument();

    fireEvent.click(screen.getByText("核心状态机重构"));
    fireEvent.click(screen.getByRole("button", { name: "开启持久" }));
    expect(onConfigure).toHaveBeenCalledWith("T2", {
      executionDepth: "persistent",
    });

    const steerInput = screen.getByPlaceholderText("补充纠偏指示（立即注入节点）…");
    fireEvent.change(steerInput, { target: { value: "保留向后兼容" } });
    fireEvent.click(steerInput.parentElement!.querySelector("button")!);
    expect(onSteer).toHaveBeenCalledWith("T2", "保留向后兼容");
  });
});
