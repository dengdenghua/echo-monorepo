import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildDepartmentTree } from "@/components/organizations/department-panel";
import { extractInviteToken } from "@/components/organizations/org-hub-panels";
import type * as AgentsApi from "@/core/agents/api";
import type { User } from "@/core/auth/types";
import type * as OrgApi from "@/core/organizations/api";
import type { OrgDetails, Organization } from "@/core/organizations/api";
import type * as TeamsApi from "@/core/teams";
import { renderWithProviders } from "@/test/harness";

const mocks = vi.hoisted(() => ({
  user: { user_id: "owner", username: "Owner", roles: ["admin"] } as User,
  listOrgs: vi.fn(),
  orgDetails: vi.fn(),
  listAgents: vi.fn(),
  fetchTeams: vi.fn(),
}));

vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({
    user: mocks.user,
    isAuthenticated: true,
    authStatus: { enabled: true },
    isLoading: false,
  }),
}));

vi.mock("@/components/workspace/workspace-container", () => ({
  WorkspaceContainer: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  WorkspaceBody: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock("@/core/organizations/api", async (original) => ({
  ...(await original<typeof OrgApi>()),
  listOrganizations: mocks.listOrgs,
  getOrgDetails: mocks.orgDetails,
}));

vi.mock("@/core/agents/api", async (original) => ({
  ...(await original<typeof AgentsApi>()),
  listAgents: mocks.listAgents,
}));

vi.mock("@/core/teams", async (original) => ({
  ...(await original<typeof TeamsApi>()),
  fetchTeams: mocks.fetchTeams,
}));

vi.mock("@/core/backend/readiness", () => ({
  waitForBackendAvailability: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/components/store/workbuddy-cloud-store-panel", () => ({
  WorkBuddyCloudStorePanel: ({
    embedded,
    showTeamFilter,
    searchQuery,
    onSelectLocalAgent,
  }: {
    embedded?: boolean;
    showTeamFilter?: boolean;
    searchQuery?: string;
    onSelectLocalAgent?: (agent: AgentsApi.Agent) => void;
  }) => (
    <div
      data-testid="workbuddy-talent-market"
      data-embedded={String(embedded)}
      data-show-team-filter={String(showTeamFilter)}
      data-search={searchQuery ?? ""}
    >
      {onSelectLocalAgent ? (
        <button
          type="button"
          onClick={() =>
            onSelectLocalAgent({
              name: "kane",
              display_name: "Kane",
              description: "Engineering specialist",
              model: "sonnet",
              tool_groups: null,
            })
          }
        >
          Inspect local agent profile
        </button>
      ) : null}
    </div>
  ),
}));

vi.mock("@/components/workspace/a2a-agents-panel", () => ({
  A2AAgentsPanel: () => <div data-testid="a2a-agents-panel" />,
}));

vi.mock("@/components/workspace/agents/agent-role-profile-dialog", () => ({
  AgentRoleProfileDialog: ({
    agent,
  }: {
    agent: { display_name: string } | null;
  }) => (
    <div data-testid="agent-role-profile-dialog">
      {agent?.display_name ?? ""}
    </div>
  ),
}));

import OrganizationsPage from "./page";

function LocationSpy() {
  const { pathname, search } = useLocation();
  return <div data-testid="location-spy">{`${pathname}${search}`}</div>;
}

const sampleOrg: Organization = {
  id: "org-1",
  name: "Echo Corp",
  owner_id: "owner",
};

const sampleDetails: OrgDetails = {
  members: [
    {
      member_id: "owner",
      kind: "human",
      role: "owner",
      display_name: "Owner",
    },
    {
      member_id: "eve",
      kind: "agent",
      role: "member",
      display_name: "Eve",
    },
  ],
  departments: [
    { id: "d-root", name: "HQ", parent_id: null },
    { id: "d-eng", name: "Engineering", parent_id: "d-root" },
  ],
  channels: [
    {
      id: "c-build",
      name: "build-alerts",
      kind: "channel",
      department_id: "d-eng",
    },
  ],
};

describe("DingTalk unified organization hub helpers", () => {
  it("extracts invite tokens from full URLs, hash URLs, and raw tokens", () => {
    expect(
      extractInviteToken(
        "https://echo.example.com/#/workspace/team/join?token=tok_abc123",
      ),
    ).toBe("tok_abc123");
    expect(
      extractInviteToken("/workspace/team/join?token=tok_rel&source=copy"),
    ).toBe("tok_rel");
    expect(extractInviteToken("  tok_raw_99  ")).toBe("tok_raw_99");
    expect(extractInviteToken("")).toBe("");
    expect(extractInviteToken("https://echo.example.com/no-token")).toBe("");
  });

  it("orders nested department trees and terminates safely on cycles", () => {
    const nested = buildDepartmentTree([
      { id: "d2", name: "Platform", parent_id: "d1" },
      { id: "d1", name: "R&D", parent_id: null },
      { id: "d3", name: "Core", parent_id: "d2" },
    ]);
    expect(nested.map((node) => [node.department.id, node.depth])).toEqual([
      ["d1", 0],
      ["d2", 1],
      ["d3", 2],
    ]);

    const cyclic = buildDepartmentTree([
      { id: "a", name: "A", parent_id: "b" },
      { id: "b", name: "B", parent_id: "a" },
    ]);
    expect(cyclic).toHaveLength(2);
    expect(cyclic.map((node) => node.department.id)).toEqual(["a", "b"]);
  });
});

describe("DingTalk unified organization hub UI", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetAllMocks();
    mocks.user = { user_id: "owner", username: "Owner", roles: ["admin"] };
    mocks.listOrgs.mockResolvedValue([sampleOrg]);
    mocks.orgDetails.mockResolvedValue(sampleDetails);
    mocks.listAgents.mockResolvedValue([
      {
        name: "kane",
        display_name: "Kane",
        description: "Engineering specialist",
        model: "sonnet",
        tool_groups: null,
      },
    ]);
    mocks.fetchTeams.mockResolvedValue([
      {
        id: "team-1",
        name: "Product Squad",
        thread_id: "th-team-1",
        members: [],
        leaderId: null,
        is_project_group: false,
      },
    ]);
  });

  it("switches sidebar directory views and filters org sub-sections", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <LocationSpy />
        <OrganizationsPage />
      </>,
      { initialRoute: "/workspace/organizations" },
    );

    await screen.findByRole("article", { name: "Echo Corp" });
    // Lazily skips agents & teams queries while viewing an org.
    expect(mocks.listAgents).not.toHaveBeenCalled();
    expect(mocks.fetchTeams).not.toHaveBeenCalled();

    const sidebar = screen.getByRole("complementary", {
      name: "Organization directory",
    });
    const orgArticle = screen.getByRole("article", { name: "Echo Corp" });

    // Switch sub-sections via the main panel tabs (not duplicated in sidebar): Org structure only.
    await user.click(
      within(orgArticle).getByRole("button", { name: "Org structure" }),
    );
    expect(
      screen.getByRole("region", { name: "Departments" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Members" }),
    ).not.toBeInTheDocument();

    // Switch to Internal channels via main panel tabs.
    await user.click(
      within(orgArticle).getByRole("button", { name: "Internal channels" }),
    );
    expect(
      screen.getByRole("region", { name: "Internal channels" }),
    ).toBeInTheDocument();

    // Switch to Manage in sidebar (all overview sections restored).
    await user.click(within(sidebar).getByRole("button", { name: "Manage" }));
    expect(screen.getByRole("region", { name: "Members" })).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Departments" }),
    ).toBeInTheDocument();

    // Switch to AI digital employees (unified full scenes + directory workspace)
    // and verify the URL ?view= param stays synchronized.
    await user.click(
      screen.getByRole("button", { name: "AI digital employees" }),
    );
    await waitFor(() => expect(mocks.listAgents).toHaveBeenCalled());
    expect(screen.getByTestId("location-spy")).toHaveTextContent(
      "/workspace/organizations?view=agents",
    );
    expect(screen.getByTestId("workbuddy-talent-market")).toHaveAttribute(
      "data-embedded",
      "true",
    );
    expect(screen.getByTestId("workbuddy-talent-market")).toHaveAttribute(
      "data-show-team-filter",
      "true",
    );
    expect(
      screen.getByTestId("workbuddy-talent-market"),
    ).not.toHaveAttribute("data-kind");
    await user.click(
      screen.getByRole("button", { name: "Inspect local agent profile" }),
    );
    expect(
      await screen.findByTestId("agent-role-profile-dialog"),
    ).toHaveTextContent("Kane");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(
      screen.getByRole("menuitem", { name: "Create AI member" }),
    ).toBeVisible();
    await user.keyboard("{Escape}");
    await user.click(
      screen.getByRole("button", { name: "Connect external agent" }),
    );
    expect(screen.getByTestId("a2a-agents-panel")).toBeVisible();
    await user.keyboard("{Escape}");

    // Switch to Collaboration teams & groups.
    await user.click(
      screen.getByRole("button", { name: "Collaboration teams & groups" }),
    );
    await waitFor(() => expect(mocks.fetchTeams).toHaveBeenCalled());
    expect(await screen.findByText("Product Squad")).toBeVisible();

    // Switch to Org & team invites.
    await user.click(
      screen.getByRole("button", { name: "Org & team invites" }),
    );
    expect(
      await screen.findByRole("region", { name: "Join via invite link or token" }),
    ).toBeVisible();

    // Switch to Create or join org / team.
    await user.click(
      screen.getByRole("button", { name: "Create or join org / team" }),
    );
    expect(
      await screen.findByRole("region", { name: "Create collaboration team" }),
    ).toBeVisible();
  });

  it("opens the unified AI employee workspace and remote dialog from deep-link query params", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <LocationSpy />
        <OrganizationsPage />
      </>,
      {
        initialRoute: "/workspace/organizations?view=agents&remote=1",
      },
    );

    await waitFor(() => expect(mocks.listAgents).toHaveBeenCalled());
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(screen.getByTestId("a2a-agents-panel")).toBeVisible();

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId("location-spy")).toHaveTextContent(
      "/workspace/organizations?view=agents",
    );
  });

  it("renders sidebar Overview and empty-state shortcuts when no organizations exist", async () => {
    const user = userEvent.setup();
    mocks.listOrgs.mockResolvedValue([]);
    renderWithProviders(
      <>
        <LocationSpy />
        <OrganizationsPage />
      </>,
      { initialRoute: "/workspace/organizations" },
    );

    expect(await screen.findByText("No organizations yet.")).toBeVisible();
    expect(screen.queryByRole("navigation")).toBeNull();

    const sidebar = screen.getByRole("complementary", {
      name: "Organization directory",
    });
    const overviewBtn = within(sidebar).getByRole("button", {
      name: "Overview",
    });
    expect(overviewBtn).toHaveAttribute("aria-current", "page");

    expect(
      screen.getByRole("link", { name: "AI digital employees" }),
    ).toHaveAttribute("href", "/workspace/organizations?view=agents");
    expect(
      screen.getByRole("link", { name: "Create or join org / team" }),
    ).toHaveAttribute("href", "/workspace/organizations?view=create-join");

    await user.click(
      within(sidebar).getByRole("button", { name: "AI digital employees" }),
    );
    expect(screen.getByTestId("location-spy")).toHaveTextContent(
      "/workspace/organizations?view=agents",
    );

    await user.click(overviewBtn);
    await waitFor(() => {
      expect(screen.getByTestId("location-spy")).toHaveTextContent(
        "/workspace/organizations",
      );
    });
    expect(overviewBtn).toHaveAttribute("aria-current", "page");
  });

  it("collapses and re-expands the organization directory sidebar", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <LocationSpy />
        <OrganizationsPage />
      </>,
      { locale: "zh-CN", initialRoute: "/workspace/organizations" },
    );

    expect(await screen.findByTestId("org-directory-sidebar")).toBeVisible();
    expect(screen.queryByTestId("org-sidebar-expand")).toBeNull();

    await user.click(screen.getByTestId("org-sidebar-collapse"));
    expect(screen.queryByTestId("org-directory-sidebar")).toBeNull();
    const expandBtn = screen.getByTestId("org-sidebar-expand");
    expect(expandBtn).toHaveAccessibleName("展开侧栏 (Ctrl/⌘+B)");

    await user.click(expandBtn);
    expect(await screen.findByTestId("org-directory-sidebar")).toBeVisible();
    expect(screen.queryByTestId("org-sidebar-expand")).toBeNull();
  });
});
