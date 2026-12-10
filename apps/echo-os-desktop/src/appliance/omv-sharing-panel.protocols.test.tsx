import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyOmvDlna,
  applyOmvSharePrivilege,
  applyOmvSmbShare,
  applyOmvTimeMachine,
  applyOmvWebDav,
  fetchOmvSharePrivileges,
  fetchOmvSharingOverview,
  fetchOmvStatus,
  planOmvDlna,
  planOmvSharePrivilege,
  planOmvSmbShare,
  planOmvTimeMachine,
  planOmvWebDav,
} from "./omv";
import { requestHighRiskApproval } from "./approval";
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
describe("OMV sharing protocols", () => {
  it("still exposes configured share privileges without POSIX ACL support", async () => {
    const user = userEvent.setup();
    vi.mocked(fetchOmvSharingOverview).mockResolvedValueOnce({
      ...(await fetchOmvSharingOverview()),
      sharedFolders: [
        {
          uuid: shareUuid,
          name: "Family",
          comment: "Family files",
          relativePath: "Family/",
          device: "/dev/md0",
          status: "OK",
          inUse: true,
          supportsAcl: false,
        },
      ],
    });
    render(<OmvSharingPanel />);

    expect(await screen.findByText("基础权限")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "查看用户/组权限" }));

    await waitFor(() =>
      expect(fetchOmvSharePrivileges).toHaveBeenCalledWith(shareUuid),
    );
  });

  it("previews one existing principal permission before password approval and apply", async () => {
    const user = userEvent.setup();
    const desired = {
      schema: "echo.omv.share-privilege-desired.v1" as const,
      sharedFolderRef: shareUuid,
      principalType: "user" as const,
      principalName: "alice",
      permission: "readWrite" as const,
    };
    const plan = {
      schema: "echo.omv.share-privilege-plan.v1" as const,
      planId: "7".repeat(64),
      baseRevision: "6".repeat(64),
      operation: "update" as const,
      requiresApproval: true,
      sharedFolder: { uuid: shareUuid, name: "Family", status: "OK" },
      principal: {
        type: "user" as const,
        id: 1000,
        name: "alice",
        before: "read" as const,
        after: "readWrite" as const,
      },
      desired,
      changes: [
        {
          field: "permission" as const,
          before: "read" as const,
          after: "readWrite" as const,
        },
      ],
      safety: {
        scope: "sharedFolderConfigPrivilege" as const,
        principal: "existingOmvUserOrGroup" as const,
        filesystemAcl: "notModified" as const,
        recursive: "never" as const,
        serviceDeploy: "sambaAndRsyncdWhenDirty" as const,
        delete: "notManaged" as const,
      },
    };
    vi.mocked(fetchOmvStatus).mockResolvedValueOnce({
      configured: true,
      available: true,
      readOnly: false,
      adminUrl: "https://nas.example.test",
      capabilities: ["shared-folder.privilege.simple.v1"],
    });
    vi.mocked(fetchOmvSharePrivileges).mockResolvedValue([
      {
        type: "user",
        id: 1000,
        name: "alice",
        permission: "read",
      },
      {
        type: "group",
        id: 100,
        name: "users",
        permission: "inherit",
      },
    ]);
    vi.mocked(planOmvSharePrivilege).mockResolvedValue(plan);
    vi.mocked(applyOmvSharePrivilege).mockResolvedValue({
      ...plan,
      applied: true,
      verified: true,
      deployedServices: ["samba"],
    });
    vi.mocked(requestHighRiskApproval).mockResolvedValueOnce({
      approvalToken: "privilege-approval-token",
      expiresIn: 90,
      action: "omv.share-privilege.apply",
      target: plan.planId,
    });
    render(<OmvSharingPanel />);

    await user.click(
      await screen.findByRole("button", { name: "管理用户/组权限" }),
    );
    expect(
      await screen.findByRole("heading", { name: /用户\/组访问权限/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/不会创建账户、修改/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("共享访问"), "readWrite");
    await user.click(screen.getByRole("button", { name: "预览权限变更" }));

    await waitFor(() =>
      expect(planOmvSharePrivilege).toHaveBeenCalledWith(desired),
    );
    expect(screen.getAllByText("只读").length).toBeGreaterThan(0);
    expect(screen.getByText("将更新用户 alice 的访问权限")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "管理员确认并应用权限" }),
    );
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(screen.getByRole("button", { name: "确认应用权限" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "omv.share-privilege.apply",
        plan.planId,
        "device-password",
      ),
    );
    expect(applyOmvSharePrivilege).toHaveBeenCalledWith(
      desired,
      plan.planId,
      "privilege-approval-token",
    );
  });

  it("previews a bounded SMB change before password approval and apply", async () => {
    const user = userEvent.setup();
    const plan = {
      schema: "echo.omv.smb-share-plan.v1" as const,
      planId: "a".repeat(64),
      baseRevision: "b".repeat(64),
      operation: "update" as const,
      requiresApproval: true,
      shareUuid: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      sharedFolder: { uuid: shareUuid, name: "Family", status: "OK" },
      desired: {
        schema: "echo.omv.smb-share-desired.v1" as const,
        sharedFolderRef: shareUuid,
        enabled: true,
        readOnly: false,
        browseable: true,
        recycleBin: true,
        comment: "Home share",
      },
      changes: [
        {
          field: "recycleBin" as const,
          before: false,
          after: true,
        },
      ],
      safety: { guestAccess: "disabled" },
    };
    vi.mocked(fetchOmvStatus).mockResolvedValueOnce({
      configured: true,
      available: true,
      readOnly: false,
      adminUrl: "https://nas.example.test",
      capabilities: ["smb.share.desired.v1"],
    });
    vi.mocked(planOmvSmbShare).mockResolvedValue(plan);
    vi.mocked(applyOmvSmbShare).mockResolvedValue({
      ...plan,
      applied: true,
      verified: true,
    });
    render(<OmvSharingPanel />);

    await user.click(await screen.findByRole("button", { name: "管理 SMB" }));
    expect(screen.getByText(/SMB 期望状态/)).toBeInTheDocument();
    const recycleBin = screen.getByRole("checkbox", { name: "启用回收站" });
    expect(recycleBin).not.toBeChecked();
    await user.click(recycleBin);
    await user.click(screen.getByRole("button", { name: "预览变更" }));

    await waitFor(() =>
      expect(planOmvSmbShare).toHaveBeenCalledWith(plan.desired),
    );
    expect(screen.getByText("将更新 SMB 规则")).toBeInTheDocument();
    expect(screen.getByText("回收站")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "管理员确认并应用" }));
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(screen.getByRole("button", { name: "确认应用" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "omv.smb.apply",
        plan.planId,
        "device-password",
      ),
    );
    expect(applyOmvSmbShare).toHaveBeenCalledWith(
      plan.desired,
      plan.planId,
      "approval-token",
    );
  });

  it("creates a dedicated Time Machine destination through preview and approval", async () => {
    const user = userEvent.setup();
    const overview = await fetchOmvSharingOverview();
    vi.mocked(fetchOmvSharingOverview).mockResolvedValueOnce({
      ...overview,
      smb: { enabled: true, shares: [] },
      nfs: { enabled: true, shares: [] },
    });
    vi.mocked(fetchOmvStatus).mockResolvedValueOnce({
      configured: true,
      available: true,
      readOnly: false,
      adminUrl: null,
      source: "native",
      capabilities: ["smb.time-machine.desired.v1"],
    });
    const desired = {
      schema: "echo.storage.time-machine-desired.v1" as const,
      sharedFolderRef: shareUuid,
      enabled: true,
      owner: "alice",
      maximumBytes: 256 * 1024 ** 3,
    };
    const plan = {
      schema: "echo.storage.time-machine-plan.v1" as const,
      planId: "c".repeat(64),
      baseRevision: "d".repeat(64),
      operation: "create" as const,
      requiresApproval: true,
      sharedFolder: { uuid: shareUuid, name: "Family", status: "MOUNTED" },
      desired,
      changes: [
        { field: "enabled" as const, before: false, after: true },
        { field: "owner" as const, before: null, after: "alice" },
        {
          field: "maximumBytes" as const,
          before: null,
          after: 256 * 1024 ** 3,
        },
      ],
      safety: { protocol: "smb3-vfs-fruit" },
    };
    vi.mocked(planOmvTimeMachine).mockResolvedValue(plan);
    vi.mocked(applyOmvTimeMachine).mockResolvedValue({
      ...plan,
      applied: true,
      verified: true,
      dataPreserved: true,
    });
    vi.mocked(requestHighRiskApproval).mockResolvedValueOnce({
      approvalToken: "time-machine-token",
      expiresIn: 90,
      action: "storage.time-machine.apply",
      target: plan.planId,
    });

    render(<OmvSharingPanel />);
    await user.click(
      await screen.findByRole("button", { name: "启用 Time Machine" }),
    );
    expect(
      screen.getByRole("heading", { name: /Time Machine 备份目的地/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "备份所有者" })).toHaveValue(
      "alice",
    );
    await user.click(
      screen.getByRole("button", { name: "预览 Time Machine 变更" }),
    );
    await waitFor(() =>
      expect(planOmvTimeMachine).toHaveBeenCalledWith(desired),
    );
    expect(screen.getByText("将创建 Time Machine 目的地")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "管理员确认并应用" }));
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(
      screen.getByRole("button", { name: "确认应用 Time Machine" }),
    );

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "storage.time-machine.apply",
        plan.planId,
        "device-password",
      ),
    );
    expect(applyOmvTimeMachine).toHaveBeenCalledWith(
      desired,
      plan.planId,
      "time-machine-token",
    );
  });

  it("publishes a registered folder through read-only DLNA after approval", async () => {
    const user = userEvent.setup();
    vi.mocked(fetchOmvStatus).mockResolvedValueOnce({
      configured: true,
      available: true,
      readOnly: false,
      adminUrl: null,
      source: "native",
      capabilities: ["media.dlna-share.desired.v1"],
    });
    const desired = {
      schema: "echo.storage.dlna-desired.v1" as const,
      sharedFolderRef: shareUuid,
      enabled: true,
      mediaType: "pictures" as const,
    };
    const plan = {
      schema: "echo.storage.dlna-plan.v1" as const,
      planId: "e".repeat(64),
      baseRevision: "f".repeat(64),
      operation: "create" as const,
      requiresApproval: true,
      sharedFolder: { uuid: shareUuid, name: "Family", status: "MOUNTED" },
      desired,
      changes: [
        { field: "enabled" as const, before: false, after: true },
        {
          field: "mediaType" as const,
          before: null,
          after: "pictures" as const,
        },
      ],
      safety: { contentAccess: "selectedShareReadOnlyBind" },
    };
    vi.mocked(planOmvDlna).mockResolvedValue(plan);
    vi.mocked(applyOmvDlna).mockResolvedValue({
      ...plan,
      applied: true,
      verified: true,
      dataPreserved: true,
    });
    vi.mocked(requestHighRiskApproval).mockResolvedValueOnce({
      approvalToken: "dlna-token",
      expiresIn: 90,
      action: "storage.dlna.apply",
      target: plan.planId,
    });

    render(<OmvSharingPanel />);
    await user.click(await screen.findByRole("button", { name: "启用 DLNA" }));
    await user.selectOptions(
      screen.getByRole("combobox", { name: "DLNA 媒体类型" }),
      "pictures",
    );
    await user.click(screen.getByRole("button", { name: "预览 DLNA 变更" }));
    await waitFor(() => expect(planOmvDlna).toHaveBeenCalledWith(desired));
    expect(screen.getByText("将发布 DLNA 媒体目录")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "管理员确认并应用" }));
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(screen.getByRole("button", { name: "确认应用 DLNA" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "storage.dlna.apply",
        plan.planId,
        "device-password",
      ),
    );
    expect(applyOmvDlna).toHaveBeenCalledWith(
      desired,
      plan.planId,
      "dlna-token",
    );
  });

  it("keeps WebDAV disabled until the global publication plan is approved", async () => {
    const user = userEvent.setup();
    vi.mocked(fetchOmvStatus).mockResolvedValueOnce({
      configured: true,
      available: true,
      readOnly: false,
      adminUrl: null,
      source: "native",
      capabilities: ["sharing.webdav.gateway.desired.v1"],
    });
    const desired = {
      schema: "echo.storage.webdav-desired.v1" as const,
      enabled: true,
    };
    const plan = {
      schema: "echo.storage.webdav-plan.v1" as const,
      planId: "c".repeat(64),
      baseRevision: "d".repeat(64),
      operation: "enable" as const,
      requiresApproval: true,
      desired,
      changes: [{ field: "enabled" as const, before: false, after: true }],
      publishedShareCount: 1,
    };
    vi.mocked(planOmvWebDav).mockResolvedValue(plan);
    vi.mocked(applyOmvWebDav).mockResolvedValue({ ...plan, applied: true });
    vi.mocked(requestHighRiskApproval).mockResolvedValueOnce({
      approvalToken: "webdav-token",
      expiresIn: 90,
      action: "storage.webdav.apply",
      target: plan.planId,
    });

    render(<OmvSharingPanel />);
    await user.click(await screen.findByRole("button", { name: "配置" }));
    await user.click(
      screen.getByRole("checkbox", {
        name: "启用经认证的 WebDAV TLS 网关",
      }),
    );
    await user.click(screen.getByRole("button", { name: "预览 WebDAV 变更" }));
    await waitFor(() => expect(planOmvWebDav).toHaveBeenCalledWith(desired));
    expect(
      screen.getByText(/将通过 WebDAV 发布 1 个已挂载共享/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "管理员确认并应用" }));
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(screen.getByRole("button", { name: "确认应用 WebDAV" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "storage.webdav.apply",
        plan.planId,
        "device-password",
      ),
    );
    expect(applyOmvWebDav).toHaveBeenCalledWith(
      desired,
      plan.planId,
      "webdav-token",
    );
  });

});
