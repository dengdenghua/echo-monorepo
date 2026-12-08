import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TeamDutyRosterTab } from "./team-duty-roster-tab";
import { renderWithProviders } from "@/test/harness";

const apiMocks = vi.hoisted(() => ({
  fetchConfig: vi.fn(),
  saveRule: vi.fn(),
  deleteRule: vi.fn(),
  updateGuardrails: vi.fn(),
}));

vi.mock("@/core/settings/delegation-routing-api", () => ({
  fetchDelegationRoutingConfig: apiMocks.fetchConfig,
  saveDelegationRoutingRule: apiMocks.saveRule,
  deleteDelegationRoutingRule: apiMocks.deleteRule,
  updateDelegationGuardrails: apiMocks.updateGuardrails,
}));

vi.mock("@/core/agents", () => ({
  useAgents: () => ({
    agents: [
      { name: "echo", display_name: "Echo", description: "Self", model: "auto", tool_groups: null },
      { name: "eve", display_name: "Eve", description: "首席助理", model: "gpt-6-astra", tool_groups: null },
      { name: "kane", display_name: "Kane", description: "工程搭档", model: "codex", tool_groups: null },
    ],
    isLoading: false,
  }),
}));

vi.mock("@/core/assistant/activity", () => ({
  useAssistantActivity: () => ({
    data: {
      schema: "echo.assistant_activity.v1",
      items: [
        {
          id: "act-1",
          source: "run",
          title: "代码审查",
          status: "running",
          state: "working",
          updated_at: "2026-12-08T00:00:00Z",
          thread_id: "t-1",
          project_id: null,
          room_id: null,
          task_id: null,
          run_id: null,
          agent_ids: ["kane"],
          project_name: null,
          room_name: null,
          reason: null,
        },
      ],
      summary: { working: 1, attention: 0, completed: 0 },
      has_more: false,
    },
  }),
}));

describe("TeamDutyRosterTab", () => {
  it("renders squad duty roster, manages routing rules, and updates guardrails", async () => {
    apiMocks.fetchConfig.mockResolvedValue({
      rules: [
        {
          id: "rule-mail",
          topic: "日程邮件",
          keywords: ["邮件", "会议"],
          agent_id: "eve",
          note: "",
        },
      ],
      guardrails: {
        max_parallel_delegations: 4,
        max_turn_usd: 2.0,
        require_approval_for_org_mutations: true,
        require_approval_for_high_risk_delegation: true,
      },
    });
    apiMocks.saveRule.mockResolvedValue({
      rule: {
        id: "rule-code",
        topic: "代码修复",
        keywords: ["bug", "react"],
        agent_id: "kane",
        note: "",
      },
      rules: [],
    });
    apiMocks.deleteRule.mockResolvedValue({ deleted: true, rules: [] });
    apiMocks.updateGuardrails.mockResolvedValue({
      guardrails: {
        max_parallel_delegations: 6,
        max_turn_usd: 2.0,
        require_approval_for_org_mutations: true,
        require_approval_for_high_risk_delegation: true,
      },
    });

    renderWithProviders(<TeamDutyRosterTab />, { locale: "zh-CN" });

    expect(await screen.findByTestId("team-duty-roster-tab")).toBeInTheDocument();
    expect(await screen.findByTestId("routing-rule-rule-mail")).toBeInTheDocument();
    expect(screen.getByText("团队值班状态 (2)")).toBeInTheDocument();
    expect(screen.getByText("执勤中")).toBeInTheDocument();
    expect(screen.getByText("空闲")).toBeInTheDocument();

    // Add routing rule
    fireEvent.change(screen.getByLabelText("路由领域"), {
      target: { value: "代码修复" },
    });
    fireEvent.change(screen.getByLabelText("路由关键词"), {
      target: { value: "bug, react" },
    });
    fireEvent.click(screen.getByRole("button", { name: "添加" }));

    await waitFor(() =>
      expect(apiMocks.saveRule).toHaveBeenCalledWith({
        topic: "代码修复",
        keywords: ["bug", "react"],
        agent_id: "kane",
        note: "",
      }),
    );

    // Delete routing rule
    fireEvent.click(screen.getByRole("button", { name: "删除路由 日程邮件" }));
    await waitFor(() =>
      expect(apiMocks.deleteRule).toHaveBeenCalledWith("rule-mail"),
    );

    // Update parallel guardrail
    fireEvent.change(screen.getByLabelText("单轮最大并行数"), {
      target: { value: "6" },
    });
    await waitFor(() =>
      expect(apiMocks.updateGuardrails).toHaveBeenCalledWith({
        max_parallel_delegations: 6,
      }),
    );
  });
});
