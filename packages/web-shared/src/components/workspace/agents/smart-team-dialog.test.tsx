import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentWorldAgent } from "@/core/agents/types";
import { consumeTaskCollaboratorPreset } from "@/core/collaboration/task-collaborator-preset";
import { SmartTeamDialog } from "./smart-team-dialog";

const mockNavigate = vi.fn();
const mockInstallAgent = vi.fn();
const mockInstallCloudExpert = vi.fn();
const mockListCloudStoreExperts = vi.fn();
const mockCreateTeam = vi.fn();
const mockWritePreferredTeam = vi.fn();
const mockDispatchTeamUpdated = vi.fn();
const mockToastError = vi.fn();
const mockToastWarning = vi.fn();

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock("@/core/agents/agent-world-api", () => ({
  listCloudStoreExperts: (...args: unknown[]) =>
    mockListCloudStoreExperts(...args),
  installAgent: (...args: unknown[]) => mockInstallAgent(...args),
  installCloudExpert: (...args: unknown[]) => mockInstallCloudExpert(...args),
}));

vi.mock("@/core/teams", () => ({
  createTeam: (...args: unknown[]) => mockCreateTeam(...args),
  writePreferredTeam: (...args: unknown[]) => mockWritePreferredTeam(...args),
  dispatchTeamUpdated: (...args: unknown[]) =>
    mockDispatchTeamUpdated(...args),
}));

vi.mock("@/core/api/request", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/core/api/request")>();
  return {
    ...actual,
    untypedApi: {
      ...actual.untypedApi,
      get: vi.fn().mockRejectedValue(new Error("offline")),
      post: vi.fn().mockRejectedValue(new Error("offline")),
    },
  };
});

vi.mock("@/core/i18n/hooks", () => ({
  useI18n: () => ({
    locale: "zh-CN",
    t: {},
    setLocale: vi.fn(),
  }),
}));

vi.mock("sonner", () => ({
  toast: {
    error: (...args: unknown[]) => mockToastError(...args),
    warning: (...args: unknown[]) => mockToastWarning(...args),
    success: vi.fn(),
  },
}));

const BASE_AGENTS: AgentWorldAgent[] = [
  {
    id: "semiconductor_analyst",
    name: "semiconductor_analyst",
    display_name: "行业研究员",
    description: "财报分析、估值与行业研究",
    category: "financial",
    tags: ["财报", "估值", "研究"],
    icon: "bot",
    version: "1.0.0",
    rating_count: 10,
    is_installed: true,
    is_featured: true,
    is_official: true,
    downloads: 100,
    rating: 5,
    author: "Echo",
    created_at: "2026-01-01",
    key_skills: ["finance"],
  },
  {
    id: "risk_expert",
    name: "risk_expert",
    display_name: "风险评估专家",
    description: "投资风险与财务审计复核",
    category: "financial",
    tags: ["风险", "审计", "财报"],
    icon: "shield",
    version: "1.0.0",
    rating_count: 8,
    is_installed: false,
    is_featured: false,
    is_official: true,
    downloads: 80,
    rating: 4.9,
    author: "Echo",
    created_at: "2026-01-01",
    key_skills: ["documents"],
  },
];

describe("SmartTeamDialog", () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockNavigate.mockReset();
    mockInstallAgent.mockReset();
    mockInstallCloudExpert.mockReset();
    mockListCloudStoreExperts.mockResolvedValue({
      agents: [],
      total: 0,
      page: 1,
      page_size: 80,
    });
    mockCreateTeam.mockReset();
    mockWritePreferredTeam.mockReset();
    mockDispatchTeamUpdated.mockReset();
    mockToastError.mockReset();
    mockToastWarning.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("applies quick-start scenario chips, edits team, and navigates to plugins tab", async () => {
    const onOpenChange = vi.fn();
    render(
      <MemoryRouter>
        <SmartTeamDialog
          open
          onOpenChange={onOpenChange}
          agents={BASE_AGENTS}
          onInstallChange={vi.fn()}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "财报与估值研判" }));

    expect(screen.getByRole("textbox", { name: "任务目标与背景" })).toHaveValue(
      "分析公司最新财报、核心财务指标、行业估值水平与潜在投资风险，并输出结构化投研结论",
    );
    expect(screen.getByText("推荐编制方案")).toBeInTheDocument();
    expect(screen.getByText("行业研究员")).toBeInTheDocument();
    expect(screen.getByText("风险评估专家")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "前往插件中心配置" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mockNavigate).toHaveBeenCalledWith("/workspace/agents?tab=plugins");
  });

  it("handles partial install failure gracefully and preserves prompt + saves team when checked", async () => {
    mockInstallAgent.mockRejectedValueOnce(new Error("install failed"));
    mockCreateTeam.mockResolvedValueOnce({
      id: "team-1",
      name: "投研专项小组",
      members: [],
      leaderId: "eve",
    });

    const onOpenChange = vi.fn();
    render(
      <MemoryRouter>
        <SmartTeamDialog
          open
          onOpenChange={onOpenChange}
          agents={BASE_AGENTS}
          onInstallChange={vi.fn()}
        />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByRole("textbox", { name: "任务目标与背景" }), {
      target: { value: "分析公司财报估值与风险" },
    });
    fireEvent.click(screen.getByLabelText("同时保存为长期团队"));
    fireEvent.click(
      screen.getByRole("button", { name: /一键组建并开始任务/ }),
    );

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledTimes(1);
    });

    expect(mockToastWarning).toHaveBeenCalled();
    expect(mockCreateTeam).toHaveBeenCalledTimes(1);
    expect(mockWritePreferredTeam).toHaveBeenCalledTimes(1);
    expect(mockDispatchTeamUpdated).toHaveBeenCalledTimes(1);

    const preset = consumeTaskCollaboratorPreset();
    expect(preset?.initialPrompt).toBe("分析公司财报估值与风险");
    expect(preset?.roleSummary).toContain("行业研究员");
    const navigatedUrl = mockNavigate.mock.calls[0]?.[0] as string;
    expect(navigatedUrl).toContain("/workspace/realtime/new?prompt=");
    expect(decodeURIComponent(navigatedUrl)).toContain("【建议分工】");
  });
});
