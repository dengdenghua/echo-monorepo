import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { UnifiedRoleCatalog } from "./unified-role-catalog";

const mocks = vi.hoisted(() => ({
  agents: [
    {
      name: "custom_helper",
      display_name: "Custom Helper",
      description: "Custom delegated helper",
      model: "sonnet",
      tool_groups: null,
    },
  ],
  refetch: vi.fn(),
  deleteAgent: vi.fn(),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@/core/agents/hooks", () => ({
  useAgents: () => ({
    agents: mocks.agents,
    isLoading: false,
    error: null,
    refetch: mocks.refetch,
  }),
}));

vi.mock("@/core/agents/api", () => ({
  deleteAgent: mocks.deleteAgent,
}));

vi.mock("@/core/agents/profession-catalog", () => ({
  mergeProfessions: () => [],
}));

vi.mock("@/components/workspace/agent-avatar", () => ({
  AgentAvatar: () => <span data-testid="agent-avatar" />,
}));

vi.mock("sonner", () => ({
  toast: mocks.toast,
}));

describe("UnifiedRoleCatalog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.refetch.mockResolvedValue(undefined);
    mocks.deleteAgent.mockResolvedValue(undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ agents: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ["en-US", "Role categories", "Digital employees", "All"],
    ["ja-JP", "ロールの分類", "デジタル従業員", "すべて"],
    ["ko-KR", "역할 분류", "디지털 직원", "전체"],
  ] as const)("uses %s for role filters while preserving names and descriptions", async (locale, categories, employees, all) => {
    renderWithProviders(
      <UnifiedRoleCatalog
        experts={[]}
        searchQuery=""
        loading={false}
        error={null}
        retry={vi.fn()}
        onDetail={vi.fn()}
        onAdd={vi.fn()}
      />,
      { locale },
    );
    const group = within(screen.getByRole("group", { name: categories }));
    const filter = group.getByRole("button", { name: employees });
    await userEvent.click(filter);
    expect(filter).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("Custom Helper")).not.toBeInTheDocument();
    await userEvent.click(group.getByRole("button", { name: all }));
    expect(screen.getByText("Custom Helper")).toBeVisible();
    expect(screen.getByText("Custom delegated helper")).toBeVisible();
  });

  it("opens the custom confirm dialog instead of window.confirm when removing a non-core agent", async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, "confirm");
    const onLocalRemoved = vi.fn();

    renderWithProviders(
      <UnifiedRoleCatalog
        experts={[]}
        searchQuery=""
        loading={false}
        error={null}
        retry={vi.fn()}
        onDetail={vi.fn()}
        onAdd={vi.fn()}
        onLocalRemoved={onLocalRemoved}
      />,
      { locale: "zh-CN" },
    );

    await user.click(screen.getByRole("button", { name: "移除" }));
    expect(confirmSpy).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("dialog", {
      name: "移除 Custom Helper？",
    });
    expect(dialog).toBeVisible();

    await user.click(within(dialog).getByRole("button", { name: "移除" }));

    await waitFor(() => {
      expect(mocks.deleteAgent).toHaveBeenCalledWith("custom_helper");
      expect(mocks.refetch).toHaveBeenCalledTimes(1);
      expect(onLocalRemoved).toHaveBeenCalledTimes(1);
      expect(mocks.toast.success).toHaveBeenCalledWith("已移除 Custom Helper");
    });
  });

  it("invokes onSelectLocalAgent when clicking 资料 on a local agent", async () => {
    const user = userEvent.setup();
    const onSelectLocalAgent = vi.fn();

    renderWithProviders(
      <UnifiedRoleCatalog
        experts={[]}
        searchQuery=""
        loading={false}
        error={null}
        retry={vi.fn()}
        onDetail={vi.fn()}
        onAdd={vi.fn()}
        onSelectLocalAgent={onSelectLocalAgent}
      />,
      { locale: "zh-CN" },
    );

    await user.click(screen.getByRole("button", { name: "资料" }));
    expect(onSelectLocalAgent).toHaveBeenCalledWith(mocks.agents[0]);
  });
});
