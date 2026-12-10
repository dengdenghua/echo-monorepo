import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyOmvGroup,
  applyOmvUser,
  applyOmvUserPassword,
  fetchOmvSharePrivileges,
  fetchOmvSharingOverview,
  fetchOmvStatus,
  planOmvGroup,
  planOmvUser,
  planOmvUserPassword,
} from "./omv";
import { requestHighRiskApproval } from "./approval";
import {
  applyEchoAccountLink,
  applyEchoAccountPassword,
  applyEchoAccountStatus,
  applyEchoAccountUnlink,
  fetchEchoAccounts,
  planEchoAccountLink,
  planEchoAccountPassword,
  planEchoAccountStatus,
  planEchoAccountUnlink,
} from "./accounts";
import { OmvSharingPanel } from "./omv-sharing-panel";
import {
  resetOmvSharingMocks,
  shareUuid,
} from "./omv-sharing-panel.test-helpers";
vi.mock("./omv", () => ({
  applyOmvDlna: vi.fn(),
  applyOmvFilesystemQuota: vi.fn(),
  applyOmvGroup: vi.fn(),
  applyOmvNfsShare: vi.fn(),
  applyOmvNfsShareRemove: vi.fn(),
  applyOmvSharedFolder: vi.fn(),
  applyOmvSharedFolderDelete: vi.fn(),
  applyOmvSharedFolderDetach: vi.fn(),
  applyOmvSharedFolderRename: vi.fn(),
  applyOmvSharePrivilege: vi.fn(),
  applyOmvSmbShare: vi.fn(),
  applyOmvTimeMachine: vi.fn(),
  applyOmvWebDav: vi.fn(),
  applyOmvUser: vi.fn(),
  applyOmvUserPassword: vi.fn(),
  fetchOmvFilesystems: vi.fn(),
  fetchOmvDlnaStatus: vi.fn(),
  fetchOmvSharePrivileges: vi.fn(),
  fetchOmvSharingOverview: vi.fn(),
  fetchOmvStatus: vi.fn(),
  fetchOmvTimeMachineStatus: vi.fn(),
  fetchOmvWebDavStatus: vi.fn(),
  planOmvFilesystemQuota: vi.fn(),
  planOmvDlna: vi.fn(),
  planOmvGroup: vi.fn(),
  planOmvNfsShare: vi.fn(),
  planOmvNfsShareRemove: vi.fn(),
  planOmvSharedFolder: vi.fn(),
  planOmvSharedFolderDelete: vi.fn(),
  planOmvSharedFolderDetach: vi.fn(),
  planOmvSharedFolderRename: vi.fn(),
  planOmvSharePrivilege: vi.fn(),
  planOmvSmbShare: vi.fn(),
  planOmvTimeMachine: vi.fn(),
  planOmvWebDav: vi.fn(),
  planOmvUser: vi.fn(),
  planOmvUserPassword: vi.fn(),
}));

vi.mock("./approval", () => ({
  requestHighRiskApproval: vi.fn(),
}));

vi.mock("./accounts", () => ({
  applyEchoAccountLink: vi.fn(),
  applyEchoAccountPassword: vi.fn(),
  applyEchoAccountStatus: vi.fn(),
  applyEchoAccountUnlink: vi.fn(),
  fetchEchoAccounts: vi.fn(),
  planEchoAccountLink: vi.fn(),
  planEchoAccountPassword: vi.fn(),
  planEchoAccountStatus: vi.fn(),
  planEchoAccountUnlink: vi.fn(),
}));


beforeEach(() => {
  resetOmvSharingMocks();
});

// These flows type passwords and walk preview → approval → apply with
// userEvent; they take 1–4 s on an idle machine, so the 5 s vitest default
// times out on a loaded CI runner. Give every test in this file headroom.
vi.setConfig({ testTimeout: 20_000 });
describe("OMV sharing and users settings", () => {
  it("explains how to recover when physical disks cannot be enumerated", async () => {
    vi.mocked(fetchOmvStatus).mockResolvedValue({
      configured: true,
      available: false,
      readOnly: false,
      adminUrl: null,
      capabilities: [],
      source: "native",
      coverage: "none",
      probeEvidence: [
        {
          source: "block-devices",
          state: "unavailable",
          code: "tool_missing",
          required: true,
          checkedAt: "2026-09-08T00:00:00Z",
        },
      ],
    });

    render(<OmvSharingPanel />);

    expect(await screen.findByText("共享管理暂不可用")).toBeInTheDocument();
    expect(screen.getByText(/检查设备读取权限和磁盘映射/)).toBeInTheDocument();
    expect(fetchOmvSharingOverview).not.toHaveBeenCalled();
  });

  it("shows protocol state and loads a sanitized permission matrix", async () => {
    const user = userEvent.setup();
    render(<OmvSharingPanel />);

    expect((await screen.findAllByText("Family")).length).toBe(2);
    expect(screen.getByText("1 位成员 · 1 个组")).toBeInTheDocument();
    expect(screen.getByText(/已启用 · 读写 ·/)).toBeInTheDocument();
    expect(screen.getByText("没有 NFS 共享规则")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /在本机管理/ })).toHaveAttribute(
      "href",
      "https://nas.example.test",
    );
    await user.click(screen.getByRole("button", { name: "查看用户/组权限" }));

    await waitFor(() =>
      expect(fetchOmvSharePrivileges).toHaveBeenCalledWith(shareUuid),
    );
    expect(screen.getByText("用户 alice · 读写")).toBeInTheDocument();
  });

  it("limits native sharing controls to registered relative folders", async () => {
    vi.mocked(fetchOmvStatus).mockResolvedValueOnce({
      configured: true,
      available: true,
      readOnly: false,
      adminUrl: null,
      capabilities: [
        "shared-folder.privilege.simple.v1",
        "nfs.share.private-network.v1",
      ],
      source: "native",
    });
    vi.mocked(fetchOmvSharingOverview).mockResolvedValueOnce({
      ...(await fetchOmvSharingOverview()),
      sharedFolders: [
        {
          uuid: "22222222-3333-4444-8555-666666666666",
          name: "Data volume",
          comment: "Mounted volume root",
          relativePath: "/srv/data",
          device: "/dev/sda1",
          status: "MOUNTED",
          inUse: true,
          supportsAcl: true,
        },
        {
          uuid: shareUuid,
          name: "Family",
          comment: "Family files",
          relativePath: "Family/",
          device: "/dev/sda1",
          status: "OK",
          inUse: true,
          supportsAcl: true,
        },
      ],
      nfs: { enabled: true, shares: [] },
    });

    render(<OmvSharingPanel />);

    expect(
      await screen.findByText("原生卷根目录不提供目录权限管理"),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "启用 NFS" })).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "管理用户/组权限" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "查看用户/组权限" }),
    ).not.toBeInTheDocument();
  });

  it("links an existing OMV member to an independent Echo login", async () => {
    const user = userEvent.setup();
    const desired = {
      omvUsername: "alice",
      displayName: "Alice",
      password: "Alice-independent-Echo-42!",
    };
    const plan = {
      schema: "echo.account-link-plan.v1" as const,
      planId: "e".repeat(64),
      operation: "linkExistingOmvMember" as const,
      requiresApproval: true as const,
      account: {
        username: "alice",
        displayName: "Alice",
        role: "member" as const,
        omvUsername: "alice",
      },
      changes: ["echoLogin"],
      safety: {
        omvPasswordReused: false as const,
        privateDatabaseRead: false as const,
        passwordReturned: false as const,
      },
    };
    vi.mocked(planEchoAccountLink).mockResolvedValue(plan);
    vi.mocked(applyEchoAccountLink).mockResolvedValue({
      linked: true,
      account: plan.account,
    });
    vi.mocked(requestHighRiskApproval).mockResolvedValueOnce({
      approvalToken: "echo-account-approval",
      expiresIn: 90,
      action: "account.member.link",
      target: plan.planId,
    });
    render(<OmvSharingPanel />);

    await user.click(await screen.findByRole("button", { name: "开通 ECHO" }));
    expect(screen.getByText("开通 ECHO 登录 · alice")).toBeInTheDocument();
    await user.type(screen.getByLabelText("独立 ECHO 密码"), desired.password);
    await user.type(screen.getByLabelText("确认 ECHO 密码"), desired.password);
    await user.click(screen.getByRole("button", { name: "预览登录开通" }));

    await waitFor(() =>
      expect(planEchoAccountLink).toHaveBeenCalledWith(desired),
    );
    await user.click(screen.getByRole("button", { name: "管理员确认并开通" }));
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(
      screen.getByRole("button", { name: "确认开通 ECHO 登录" }),
    );

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "account.member.link",
        plan.planId,
        "device-password",
      ),
    );
    expect(applyEchoAccountLink).toHaveBeenCalledWith(
      desired,
      plan.planId,
      "echo-account-approval",
    );
    expect(
      screen.queryByDisplayValue(desired.password),
    ).not.toBeInTheDocument();
  });

  it("disables a member and resets only the independent Echo password", async () => {
    const user = userEvent.setup();
    vi.mocked(fetchEchoAccounts).mockResolvedValue({
      schema: "echo.account-directory.v1",
      accounts: [
        {
          username: "admin",
          displayName: "管理员",
          role: "admin",
          omvUsername: null,
          active: true,
        },
        {
          username: "alice",
          displayName: "Alice",
          role: "member",
          omvUsername: "alice",
          active: true,
        },
      ],
      canManage: true,
    });
    const statusPlan = {
      schema: "echo.account-directory.v1" as const,
      planId: "7".repeat(64),
      operation: "setMemberStatus" as const,
      requiresApproval: true as const,
      account: { username: "alice", active: false },
      changes: ["echoLogin", "memberSessions"],
    };
    const passwordPlan = {
      schema: "echo.account-directory.v1" as const,
      planId: "8".repeat(64),
      operation: "resetMemberPassword" as const,
      requiresApproval: true as const,
      account: { username: "alice", active: true },
      changes: ["echoPassword", "memberSessions"],
      safety: {
        omvPasswordChanged: false as const,
        passwordReturned: false as const,
      },
    };
    vi.mocked(planEchoAccountStatus).mockResolvedValue(statusPlan);
    vi.mocked(planEchoAccountPassword).mockResolvedValue(passwordPlan);
    vi.mocked(applyEchoAccountStatus).mockResolvedValue({
      updated: true,
      sessionsRevoked: true,
      sessionNotBefore: 123,
    });
    vi.mocked(applyEchoAccountPassword).mockResolvedValue({
      updated: true,
      sessionsRevoked: true,
      sessionNotBefore: 124,
    });
    render(<OmvSharingPanel />);

    await user.click(await screen.findByRole("button", { name: "停用 Echo" }));
    await waitFor(() =>
      expect(planEchoAccountStatus).toHaveBeenCalledWith({
        username: "alice",
        active: false,
      }),
    );
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(screen.getByRole("button", { name: "确认停用 Echo" }));
    await waitFor(() =>
      expect(applyEchoAccountStatus).toHaveBeenCalledWith(
        { username: "alice", active: false },
        statusPlan.planId,
        "approval-token",
      ),
    );

    await user.click(screen.getByRole("button", { name: "重置 ECHO 密码" }));
    const replacement = "Alice-replacement-Echo-84!";
    await user.type(screen.getByLabelText("新 ECHO 密码"), replacement);
    await user.type(screen.getByLabelText("确认新 ECHO 密码"), replacement);
    await user.click(
      screen.getByRole("button", { name: "预览 ECHO 密码重置" }),
    );
    await waitFor(() =>
      expect(planEchoAccountPassword).toHaveBeenCalledWith({
        username: "alice",
        newPassword: replacement,
      }),
    );
    await user.click(screen.getByRole("button", { name: "管理员确认并重置" }));
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(
      screen.getByRole("button", { name: "确认重置 ECHO 密码" }),
    );
    await waitFor(() =>
      expect(applyEchoAccountPassword).toHaveBeenCalledWith(
        { username: "alice", newPassword: replacement },
        passwordPlan.planId,
        "approval-token",
      ),
    );
    expect(screen.queryByDisplayValue(replacement)).not.toBeInTheDocument();
  });

  it("removes only an already disabled Echo login", async () => {
    const user = userEvent.setup();
    vi.mocked(fetchEchoAccounts).mockResolvedValue({
      schema: "echo.account-directory.v1",
      accounts: [
        {
          username: "admin",
          displayName: "管理员",
          role: "admin",
          omvUsername: null,
          active: true,
        },
        {
          username: "alice",
          displayName: "Alice",
          role: "member",
          omvUsername: "alice",
          active: false,
        },
      ],
      canManage: true,
    });
    const plan = {
      schema: "echo.account-directory.v1" as const,
      planId: "9".repeat(64),
      operation: "unlinkMember" as const,
      requiresApproval: true as const,
      account: { username: "alice", active: false },
      changes: ["echoLogin", "agentPrincipal", "memberSessions"],
      safety: { omvUserDeleted: false, nasDataDeleted: false },
    };
    vi.mocked(planEchoAccountUnlink).mockResolvedValue(plan);
    vi.mocked(applyEchoAccountUnlink).mockResolvedValue({
      unlinked: true,
      sessionsRevoked: true,
      sessionNotBefore: 125,
    });
    render(<OmvSharingPanel />);

    await user.click(
      await screen.findByRole("button", { name: "移除 ECHO 登录" }),
    );
    await waitFor(() =>
      expect(planEchoAccountUnlink).toHaveBeenCalledWith({ username: "alice" }),
    );
    expect(
      screen.getByText(/系统账号、SMB 密码、共享权限/),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(
      screen.getByRole("button", { name: "确认移除 ECHO 登录" }),
    );
    await waitFor(() =>
      expect(applyEchoAccountUnlink).toHaveBeenCalledWith(
        { username: "alice" },
        plan.planId,
        "approval-token",
      ),
    );
  });

  it("creates an empty normal user group only after preview and password approval", async () => {
    const user = userEvent.setup();
    const desired = {
      schema: "echo.omv.group-desired.v1" as const,
      name: "family",
      comment: "Family members",
    };
    const plan = {
      schema: "echo.omv.group-plan.v1" as const,
      planId: "5".repeat(64),
      baseRevision: "3".repeat(64),
      operation: "create" as const,
      requiresApproval: true as const,
      desired,
      changes: [
        { field: "name" as const, before: null, after: desired.name },
        { field: "comment" as const, before: null, after: desired.comment },
      ],
      safety: {
        scope: "newNormalOmvGroup" as const,
        initialMembers: "empty" as const,
        systemGroups: "never" as const,
        update: "notManaged" as const,
        delete: "rollbackOnlyBeforeUse" as const,
      },
    };
    vi.mocked(fetchOmvStatus).mockResolvedValueOnce({
      configured: true,
      available: true,
      readOnly: false,
      adminUrl: "https://nas.example.test",
      capabilities: ["account.group.create.v1"],
    });
    vi.mocked(planOmvGroup).mockResolvedValue(plan);
    vi.mocked(applyOmvGroup).mockResolvedValue({
      ...plan,
      applied: true,
      verified: true,
    });
    vi.mocked(requestHighRiskApproval).mockResolvedValueOnce({
      approvalToken: "group-approval-token",
      expiresIn: 90,
      action: "omv.group.create",
      target: plan.planId,
    });
    render(<OmvSharingPanel />);

    await user.click(await screen.findByRole("button", { name: "新建用户组" }));
    await user.type(screen.getByLabelText("用户组名称"), desired.name);
    await user.type(screen.getByLabelText("用户组备注"), desired.comment);
    await user.click(screen.getByRole("button", { name: "预览用户组创建" }));

    await waitFor(() => expect(planOmvGroup).toHaveBeenCalledWith(desired));
    expect(screen.getByText("将创建空用户组 family")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "管理员确认并创建组" }),
    );
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(screen.getByRole("button", { name: "确认创建用户组" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "omv.group.create",
        plan.planId,
        "device-password",
      ),
    );
    expect(applyOmvGroup).toHaveBeenCalledWith(
      desired,
      plan.planId,
      "group-approval-token",
    );
  });

  it("creates a no-shell family member and clears the member password after apply", async () => {
    const user = userEvent.setup();
    const overview = await fetchOmvSharingOverview();
    vi.mocked(fetchOmvSharingOverview).mockResolvedValueOnce({
      ...overview,
      groups: [...overview.groups, { name: "family", gid: 1000, members: [] }],
    });
    const desired = {
      schema: "echo.omv.user-desired.v1" as const,
      name: "mother",
      displayName: "Mother",
      password: "Echo-Family-2026!",
      groups: ["family"],
    };
    const plan = {
      schema: "echo.omv.user-plan.v1" as const,
      planId: "4".repeat(64),
      baseRevision: "2".repeat(64),
      operation: "create" as const,
      requiresApproval: true as const,
      desired: {
        schema: desired.schema,
        name: desired.name,
        displayName: desired.displayName,
        groups: desired.groups,
        passwordBound: true as const,
      },
      changes: [
        { field: "name" as const, before: null, after: desired.name },
        {
          field: "displayName" as const,
          before: null,
          after: desired.displayName,
        },
        { field: "groups" as const, before: [] as [], after: desired.groups },
      ],
      safety: {
        scope: "newNormalOmvUser" as const,
        password: "hmacBoundNeverReturnedOrAudited" as const,
        loginShell: "nologin" as const,
        sshKeys: "none" as const,
        homeDirectory: "automaticHomesMustBeDisabled" as const,
        systemGroups: "notEnumeratedNotSelectable" as const,
        update: "notManaged" as const,
        delete: "rollbackOnlyBeforeUse" as const,
      },
    };
    vi.mocked(fetchOmvStatus).mockResolvedValueOnce({
      configured: true,
      available: true,
      readOnly: false,
      adminUrl: "https://nas.example.test",
      capabilities: ["account.user.create.v1"],
    });
    vi.mocked(planOmvUser).mockResolvedValue(plan);
    vi.mocked(applyOmvUser).mockResolvedValue({
      ...plan,
      applied: true,
      verified: true,
    });
    vi.mocked(requestHighRiskApproval).mockResolvedValueOnce({
      approvalToken: "user-approval-token",
      expiresIn: 90,
      action: "omv.user.create",
      target: plan.planId,
    });
    render(<OmvSharingPanel />);

    await user.click(
      await screen.findByRole("button", { name: "添加家庭成员" }),
    );
    await user.type(screen.getByLabelText("成员账号"), desired.name);
    await user.type(screen.getByLabelText("显示名称"), desired.displayName);
    await user.type(screen.getByLabelText("成员密码"), desired.password);
    await user.type(screen.getByLabelText("确认成员密码"), desired.password);
    await user.click(screen.getByRole("checkbox", { name: "family" }));
    await user.click(screen.getByRole("button", { name: "预览成员创建" }));

    await waitFor(() => expect(planOmvUser).toHaveBeenCalledWith(desired));
    expect(screen.getByText(/密码已绑定计划且不会回传/)).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "管理员确认并创建成员" }),
    );
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(screen.getByRole("button", { name: "确认创建家庭成员" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "omv.user.create",
        plan.planId,
        "device-password",
      ),
    );
    expect(applyOmvUser).toHaveBeenCalledWith(
      desired,
      plan.planId,
      "user-approval-token",
    );
    await waitFor(() =>
      expect(screen.queryByLabelText("成员密码")).not.toBeInTheDocument(),
    );
  });

  it("resets an existing constrained member password after preview and approval", async () => {
    const user = userEvent.setup();
    const desired = {
      schema: "echo.omv.user-password-desired.v1" as const,
      name: "alice",
      password: "Replacement-Family-2026!",
    };
    const plan = {
      schema: "echo.omv.user-password-plan.v1" as const,
      planId: "6".repeat(64),
      baseRevision: "7".repeat(64),
      operation: "resetPassword" as const,
      requiresApproval: true as const,
      desired: {
        schema: desired.schema,
        name: desired.name,
        passwordBound: true as const,
      },
      changes: [
        {
          field: "password" as const,
          before: "currentCredential" as const,
          after: "replacementCredential" as const,
        },
      ],
      safety: {
        scope: "existingConstrainedNormalOmvUser" as const,
        password: "hmacBoundNeverReturnedOrAudited" as const,
        accountFields: "preservedAndVerified" as const,
        loginShell: "nologin" as const,
        sshKeys: "none" as const,
        rollback: "notAvailableAfterAcceptedSecretRpc" as const,
      },
    };
    vi.mocked(fetchOmvStatus).mockResolvedValueOnce({
      configured: true,
      available: true,
      readOnly: false,
      adminUrl: "https://nas.example.test",
      capabilities: ["account.user.password.reset.v1"],
    });
    vi.mocked(planOmvUserPassword).mockResolvedValue(plan);
    vi.mocked(applyOmvUserPassword).mockResolvedValue({
      ...plan,
      applied: true,
      verified: true,
    });
    vi.mocked(requestHighRiskApproval).mockResolvedValueOnce({
      approvalToken: "password-reset-token",
      expiresIn: 90,
      action: "omv.user.password.reset",
      target: plan.planId,
    });
    render(<OmvSharingPanel />);

    await user.click(await screen.findByRole("button", { name: "重置密码" }));
    await user.type(screen.getByLabelText("新密码"), desired.password);
    await user.type(screen.getByLabelText("确认新密码"), desired.password);
    await user.click(screen.getByRole("button", { name: "预览密码重置" }));

    await waitFor(() =>
      expect(planOmvUserPassword).toHaveBeenCalledWith(desired),
    );
    expect(screen.getByText(/新密码已绑定计划且不会回传/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "管理员确认并重置" }));
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(screen.getByRole("button", { name: "确认重置成员密码" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "omv.user.password.reset",
        plan.planId,
        "device-password",
      ),
    );
    expect(applyOmvUserPassword).toHaveBeenCalledWith(
      desired,
      plan.planId,
      "password-reset-token",
    );
    await waitFor(() =>
      expect(screen.queryByLabelText("新密码")).not.toBeInTheDocument(),
    );
  });

});
