import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

const mocks = vi.hoisted(() => ({
  inspect: vi.fn(),
  join: vi.fn(),
  getOwnRequest: vi.fn(),
  withdraw: vi.fn(),
  dispatchUpdated: vi.fn(),
  writePreferred: vi.fn(),
  toastSuccess: vi.fn(),
  agents: [
    { name: "alpha", display_name: "Alpha", description: "", model: null, tool_groups: null },
    { name: "beta", display_name: "Beta", description: "", model: null, tool_groups: null },
    { name: "gamma", display_name: "Gamma", description: "", model: null, tool_groups: null },
    { name: "delta", display_name: "Delta", description: "", model: null, tool_groups: null },
  ],
}));

vi.mock("@/core/teams", () => ({
  inspectTeamInvite: mocks.inspect,
  joinTeamInvite: mocks.join,
  getOwnTeamJoinRequest: mocks.getOwnRequest,
  withdrawOwnTeamJoinRequest: mocks.withdraw,
  dispatchTeamUpdated: mocks.dispatchUpdated,
  writePreferredTeam: mocks.writePreferred,
  readOrCreateTeamParticipantId: () => "seat-bob",
}));

vi.mock("@/core/agents", () => ({
  useAgents: () => ({ agents: mocks.agents, isLoading: false, isFetching: false, error: null }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: vi.fn(),
  },
}));

import TeamJoinPage from "./page";

describe("TeamJoinPage bring your own AI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getOwnRequest.mockResolvedValue(null);
    mocks.inspect.mockResolvedValue({
      invite: {
        id: "inv-1",
        role: "member",
        status: "active",
        remaining_uses: 5,
      },
      team: {
        id: "room-1",
        name: "Core Team",
        member_count: 1,
        participant_count: 1,
      },
      join_policy: "direct_join",
      thread_id: "thread-team-1",
    });
    mocks.join.mockResolvedValue({
      outcome: "joined",
      join_policy: "direct_join",
      team: { id: "room-1", name: "Core Team" },
      participant: { id: "seat-bob", display_name: "Bob", role: "member" },
      thread_id: "thread-team-1",
      brought_agents: ["alpha", "beta", "gamma"],
    });
  });

  it("lets members bring up to 3 personal AI agents when joining", async () => {
    const user = userEvent.setup();
    renderWithProviders(<TeamJoinPage />, {
      initialRoute: "/workspace/team/join?token=tok-1",
      locale: "zh-CN",
    });

    expect(await screen.findByTestId("join-bring-agents")).toBeInTheDocument();

    await user.click(screen.getByTestId("join-bring-agent-alpha"));
    await user.click(screen.getByTestId("join-bring-agent-beta"));
    await user.click(screen.getByTestId("join-bring-agent-gamma"));

    expect(screen.getByTestId("join-bring-agent-delta")).toBeDisabled();

    await user.type(screen.getByPlaceholderText("你的显示名称"), "Bob");
    await user.click(screen.getByRole("button", { name: /加入/ }));

    await waitFor(() =>
      expect(mocks.join).toHaveBeenCalledWith("tok-1", {
        display_name: "Bob",
        participant_id: "seat-bob",
        bring_agents: mocks.agents.slice(0, 3),
      }),
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      expect.stringContaining("3 位 AI 助手"),
    );
  });

  it("hides the bring-agent picker for viewer invites", async () => {
    mocks.inspect.mockResolvedValueOnce({
      invite: {
        id: "inv-view",
        role: "viewer",
        status: "active",
        remaining_uses: 5,
      },
      team: {
        id: "room-1",
        name: "Core Team",
        member_count: 1,
        participant_count: 1,
      },
      join_policy: "direct_join",
      thread_id: "thread-team-1",
    });

    renderWithProviders(<TeamJoinPage />, {
      initialRoute: "/workspace/team/join?token=tok-view",
      locale: "zh-CN",
    });

    await screen.findByPlaceholderText("你的显示名称");
    expect(screen.queryByTestId("join-bring-agents")).not.toBeInTheDocument();
  });
});
