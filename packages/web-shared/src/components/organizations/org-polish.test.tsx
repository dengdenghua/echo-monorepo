import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import type * as OrgApi from "@/core/organizations/api";
import { ORG_COPY } from "@/core/organizations/copy";
import { OrganizationDetail } from "./organization-detail";
import { OrgCreateJoinPanel } from "./org-hub-panels";

const orgMocks = vi.hoisted(() => ({
  getOrgDetails: vi.fn(),
  updateOrganization: vi.fn(),
  updateOrgDepartment: vi.fn(),
  updateOrgChannel: vi.fn(),
  syncDepartmentToChannel: vi.fn(),
  getOrgAudit: vi.fn(),
  exportOrgAuditBundle: vi.fn(),
  listOrgBlueprints: vi.fn(),
  applyOrgBlueprint: vi.fn(),
  listOrgInvites: vi.fn(),
  createOrgInvite: vi.fn(),
  revokeOrgInvite: vi.fn(),
  redeemOrgInvite: vi.fn(),
  createOrganization: vi.fn(),
  saveOrgMember: vi.fn(),
  listAgents: vi.fn(),
  createTeam: vi.fn(),
}));

vi.mock("@/core/organizations/api", async (original) => ({
  ...(await original<typeof OrgApi>()),
  getOrgDetails: orgMocks.getOrgDetails,
  updateOrganization: orgMocks.updateOrganization,
  updateOrgDepartment: orgMocks.updateOrgDepartment,
  updateOrgChannel: orgMocks.updateOrgChannel,
  syncDepartmentToChannel: orgMocks.syncDepartmentToChannel,
  getOrgAudit: orgMocks.getOrgAudit,
  exportOrgAuditBundle: orgMocks.exportOrgAuditBundle,
  listOrgBlueprints: orgMocks.listOrgBlueprints,
  applyOrgBlueprint: orgMocks.applyOrgBlueprint,
  listOrgInvites: orgMocks.listOrgInvites,
  createOrgInvite: orgMocks.createOrgInvite,
  revokeOrgInvite: orgMocks.revokeOrgInvite,
  redeemOrgInvite: orgMocks.redeemOrgInvite,
  createOrganization: orgMocks.createOrganization,
  saveOrgMember: orgMocks.saveOrgMember,
  listChannelMembers: vi.fn(async () => [
    { member_id: "alice", role: "owner" },
    { member_id: "engineer", role: "member" },
  ]),
}));

vi.mock("@/core/agents/api", () => ({
  listAgents: orgMocks.listAgents,
}));

vi.mock("@/core/teams", async (original) => ({
  ...(await original<typeof import("@/core/teams")>()),
  createTeam: orgMocks.createTeam,
  writePreferredTeam: vi.fn(),
  dispatchTeamUpdated: vi.fn(),
  fetchTeams: vi.fn(async () => []),
}));

describe("Organization Full Polish", () => {
  const copy = ORG_COPY["zh-CN"];

  beforeEach(() => {
    vi.clearAllMocks();
    orgMocks.listAgents.mockResolvedValue([
      {
        id: "engineer",
        name: "engineer",
        display_name: "Engineer Bot",
        description: "全栈研发工程师",
      },
    ]);
    orgMocks.listOrgBlueprints.mockResolvedValue({
      blueprints: [
        {
          id: "engineering_team",
          name: "全栈研发团队",
          description: "研发/产品/运维",
          department_count: 3,
          channel_count: 3,
          agent_count: 3,
          departments: ["研发部"],
          channels: ["研发总频道"],
        },
      ],
    });
    orgMocks.getOrgDetails.mockResolvedValue({
      members: [
        { member_id: "alice", kind: "human", role: "owner", display_name: "Alice" },
        {
          member_id: "engineer",
          kind: "agent",
          role: "member",
          display_name: "Engineer Bot",
          department_id: "dept-1",
          title: "全栈工程师",
        },
      ],
      departments: [{ id: "dept-1", name: "研发部", parent_id: null }],
      channels: [{ id: "ch-1", name: "研发总频道", kind: "channel", department_id: "dept-1" }],
    });
    orgMocks.getOrgAudit.mockResolvedValue({
      events: [
        {
          event_id: "oa_1",
          event_type: "org_member_add",
          actor: "alice",
          org_id: "org-1",
          target: "engineer",
          timestamp: "2026-12-09T12:00:00Z",
          detail: { role: "member" },
        },
      ],
      integrity: { ok: true, count: 1 },
    });
    orgMocks.listOrgInvites.mockResolvedValue({
      invites: [
        {
          token: "org_inv_abc123",
          org_id: "org-1",
          department_id: "dept-1",
          role: "member",
          created_by: "alice",
          max_uses: 5,
          uses: 0,
          expires_at: 9999999999,
          revoked: false,
          created_at: 1000,
        },
      ],
    });
    orgMocks.createTeam.mockResolvedValue({
      id: "team-1",
      name: "研发总频道",
      thread_id: "thr-1",
      members: [],
      leaderId: "engineer",
    });
  });

  it("supports AI employee picker, channel collab launch, org rename, invites tab, and audit log HMAC status", async () => {
    let section: "all" | "departments" | "members" | "channels" | "invites" | "audit" = "all";
    const { rerender } = renderWithProviders(
      <OrganizationDetail
        organization={{ id: "org-1", name: "Acme AI", owner_id: "alice" }}
        actor="alice"
        copy={copy}
        section={section}
        onSectionChange={(next) => {
          section = next;
        }}
        reloadOrganizations={async () => {}}
      />,
    );

    await screen.findByText("研发总频道");
    expect(screen.getByText("全栈工程师")).toBeInTheDocument();

    // Switch member form to Agent mode and pick an AI digital employee.
    const kindSelect = screen.getByLabelText(copy.kind);
    fireEvent.change(kindSelect, { target: { value: "agent" } });
    const aiPicker = await screen.findByLabelText(copy.selectAiEmployee);
    fireEvent.change(aiPicker, { target: { value: "engineer" } });
    expect(screen.getByLabelText(copy.memberId)).toHaveValue("engineer");

    // Rename org inline.
    fireEvent.click(screen.getByRole("button", { name: copy.renameOrg }));
    fireEvent.change(screen.getByRole("textbox", { name: copy.renameOrg }), {
      target: { value: "Echo Corp" },
    });
    orgMocks.updateOrganization.mockResolvedValue({
      id: "org-1",
      name: "Echo Corp",
      owner_id: "alice",
    });
    fireEvent.click(screen.getAllByRole("button", { name: copy.save })[0]!);
    await waitFor(() =>
      expect(orgMocks.updateOrganization).toHaveBeenCalledWith("org-1", "Echo Corp"),
    );

    // Launch channel collaboration room.
    fireEvent.click(screen.getByText("研发总频道"));
    fireEvent.click(await screen.findByRole("button", { name: copy.launchCollabRoom }));
    await waitFor(() => expect(orgMocks.createTeam).toHaveBeenCalled());

    // Invites section renders & creates token.
    rerender(
      <OrganizationDetail
        organization={{ id: "org-1", name: "Acme AI", owner_id: "alice" }}
        actor="alice"
        copy={copy}
        section="invites"
        reloadOrganizations={async () => {}}
      />,
    );
    expect(await screen.findByText("org_inv_abc123")).toBeInTheDocument();

    // Audit section renders HMAC status and events.
    rerender(
      <OrganizationDetail
        organization={{ id: "org-1", name: "Acme AI", owner_id: "alice" }}
        actor="alice"
        copy={copy}
        section="audit"
        reloadOrganizations={async () => {}}
      />,
    );
    expect(await screen.findByText(copy.hmacVerified)).toBeInTheDocument();
    expect(screen.getAllByText("添加组织成员").length).toBeGreaterThanOrEqual(2);

    orgMocks.exportOrgAuditBundle.mockResolvedValue(new Blob(["{}"], { type: "application/json" }));
    fireEvent.click(screen.getByRole("button", { name: copy.auditExportJson }));
    await waitFor(() =>
      expect(orgMocks.exportOrgAuditBundle).toHaveBeenCalledWith("org-1", "json"),
    );
  });

  it("creates organization with a prebuilt blueprint and redeems org invite tokens", async () => {
    const onCreated = vi.fn();
    orgMocks.createOrganization.mockResolvedValue({
      id: "org-new",
      name: "NextCo",
      owner_id: "alice",
    });
    orgMocks.applyOrgBlueprint.mockResolvedValue({
      blueprint_id: "engineering_team",
      departments_created: 3,
      channels_created: 3,
      agents_added: 3,
    });
    orgMocks.redeemOrgInvite.mockResolvedValue({
      organization: { id: "org-joined", name: "JoinedCo", owner_id: "owner" },
      member: { member_id: "alice", kind: "human", role: "member", display_name: "Alice" },
    });

    renderWithProviders(
      <OrgCreateJoinPanel actor="alice" copy={copy} onOrgCreated={onCreated} />,
    );

    const bpSelect = await screen.findByLabelText(copy.blueprintLabel);
    fireEvent.change(bpSelect, { target: { value: "engineering_team" } });
    fireEvent.change(screen.getByLabelText(copy.name), { target: { value: "NextCo" } });
    fireEvent.click(screen.getByRole("button", { name: copy.create }));

    await waitFor(() =>
      expect(orgMocks.applyOrgBlueprint).toHaveBeenCalledWith("org-new", "engineering_team"),
    );
    expect(onCreated).toHaveBeenCalledWith({
      id: "org-new",
      name: "NextCo",
      owner_id: "alice",
    });

    fireEvent.change(screen.getByRole("textbox", { name: copy.joinByLinkTitle }), {
      target: { value: "org_inv_token99" },
    });
    fireEvent.click(screen.getByRole("button", { name: copy.joinNow }));
    await waitFor(() =>
      expect(orgMocks.redeemOrgInvite).toHaveBeenCalledWith("org_inv_token99"),
    );
  });
});
