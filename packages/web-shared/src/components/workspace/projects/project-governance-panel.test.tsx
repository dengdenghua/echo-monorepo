import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

const mutateMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

vi.mock("@/core/projects/hooks", async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    "@/core/projects/hooks",
  );
  return {
    ...actual,
    useProjectOwnerDecision: () => ({
      mutateAsync: mutateMock,
      isPending: false,
    }),
  };
});

import { ProjectGovernancePanel } from "./project-governance-panel";

describe("ProjectGovernancePanel", () => {
  it("renders inline deliverables preview and submits 1-click autoRun acceptance", () => {
    mutateMock.mockClear();
    const onChanged = vi.fn();
    renderWithProviders(
      <ProjectGovernancePanel
        projectId="P-1"
        onChanged={onChanged}
        governance={{
          blocked_reason: "owner_acceptance",
          plan_fingerprint: "pf",
          initiation: {
            state: "approved",
            required: false,
            fingerprint: "if",
            proposed_phase_agents: ["general"],
            staffing_available: true,
          },
          phase: null,
          acceptance: [
            {
              milestone_id: "MS1",
              name: "需求梳理",
              fingerprint: "df-1",
              success_criteria: ["全部需求确认"],
              has_content: true,
              deliverables: [
                {
                  task_id: "T1",
                  goal: "输出系统方案",
                  status: "done",
                  qa_approved: true,
                  output_preview: "包含完整 API 协议与迁移计划",
                },
              ],
            },
          ],
        }}
      />,
      { locale: "zh-CN" },
    );

    expect(screen.getByText("内联交付预览（1 项）")).toBeInTheDocument();
    expect(screen.getByText("输出系统方案")).toBeInTheDocument();
    expect(
      screen.getByText("包含完整 API 协议与迁移计划"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "验收通过并推进" }));
    expect(mutateMock).toHaveBeenCalledWith({
      projectId: "P-1",
      decision: {
        kind: "acceptance",
        milestoneId: "MS1",
        fingerprint: "df-1",
        autoRun: true,
      },
    });
  });
});
