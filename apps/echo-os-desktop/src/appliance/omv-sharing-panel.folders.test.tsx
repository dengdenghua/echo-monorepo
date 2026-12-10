import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyOmvFilesystemQuota,
  applyOmvNfsShare,
  applyOmvNfsShareRemove,
  applyOmvSharedFolder,
  applyOmvSharedFolderDelete,
  applyOmvSharedFolderDetach,
  applyOmvSharedFolderRename,
  fetchOmvSharingOverview,
  fetchOmvStatus,
  planOmvFilesystemQuota,
  planOmvNfsShare,
  planOmvNfsShareRemove,
  planOmvSharedFolder,
  planOmvSharedFolderDelete,
  planOmvSharedFolderDetach,
  planOmvSharedFolderRename,
} from "./omv";
import { requestHighRiskApproval } from "./approval";
import { OmvSharingPanel } from "./omv-sharing-panel";
import {
  filesystemUuid,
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
describe("OMV shared folders, NFS & quotas", () => {
  it("creates a simple shared folder only after preview and password approval", async () => {
    const user = userEvent.setup();
    const desired = {
      schema: "echo.omv.shared-folder-desired.v1" as const,
      mountPointRef: "99999999-8888-4777-8666-555555555555",
      name: "Family_Photos",
      comment: "Family photos",
    };
    const plan = {
      schema: "echo.omv.shared-folder-plan.v1" as const,
      planId: "1".repeat(64),
      baseRevision: "2".repeat(64),
      operation: "create" as const,
      requiresApproval: true,
      shareUuid: "22222222-3333-4444-8555-666666666666",
      target: {
        mountPointRef: desired.mountPointRef,
        filesystemUuid,
        label: "Family volume",
        type: "ext4",
        sizeBytes: 2 * 1024 ** 4,
        availableBytes: 1024 ** 4,
        readOnly: false as const,
      },
      desired,
      changes: [
        { field: "name" as const, before: null, after: desired.name },
        { field: "comment" as const, before: null, after: desired.comment },
      ],
      safety: {
        filesystem: "existingMountedWritableOnly" as const,
        relativePath: "derivedFromPortableName" as const,
        directoryMode: "2770UsersGroup" as const,
        acl: "notManaged" as const,
        update: "notManaged" as const,
        delete: "notManaged" as const,
      },
    };
    vi.mocked(fetchOmvStatus).mockResolvedValueOnce({
      configured: true,
      available: true,
      readOnly: false,
      adminUrl: "https://nas.example.test",
      capabilities: ["shared-folder.create.simple.v1"],
    });
    vi.mocked(planOmvSharedFolder).mockResolvedValue(plan);
    vi.mocked(applyOmvSharedFolder).mockResolvedValue({
      ...plan,
      applied: true,
      verified: true,
    });
    vi.mocked(requestHighRiskApproval).mockResolvedValueOnce({
      approvalToken: "folder-approval-token",
      expiresIn: 90,
      action: "omv.shared-folder.create",
      target: plan.planId,
    });
    render(<OmvSharingPanel />);

    await user.click(
      await screen.findByRole("button", { name: "新建共享文件夹" }),
    );
    const folderName = screen.getByLabelText("文件夹名称");
    await user.type(folderName, "a..b");
    await user.click(screen.getByRole("button", { name: "预览创建/更新" }));
    expect(screen.getByRole("alert")).toHaveTextContent("包含连续两点");
    expect(planOmvSharedFolder).not.toHaveBeenCalled();
    await user.clear(folderName);
    await user.type(folderName, desired.name);
    await user.type(screen.getByLabelText("备注"), desired.comment);
    await user.click(screen.getByRole("button", { name: "预览创建/更新" }));

    await waitFor(() =>
      expect(planOmvSharedFolder).toHaveBeenCalledWith(desired),
    );
    expect(screen.getByText(`将创建 ${desired.name}/`)).toBeInTheDocument();
    expect(screen.getByText(/目录权限 2770/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "管理员确认并创建" }));
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(screen.getByRole("button", { name: "确认创建" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "omv.shared-folder.create",
        plan.planId,
        "device-password",
      ),
    );
    expect(applyOmvSharedFolder).toHaveBeenCalledWith(
      desired,
      plan.planId,
      "folder-approval-token",
    );
  });

  it("renames a native shared folder while preserving data and identity", async () => {
    const user = userEvent.setup();
    const desired = {
      schema: "echo.omv.shared-folder-rename-desired.v1" as const,
      sharedFolderRef: shareUuid,
      name: "Family_Archive",
    };
    const plan = {
      schema: "echo.omv.shared-folder-rename-plan.v1" as const,
      planId: "8".repeat(64),
      baseRevision: "9".repeat(64),
      operation: "rename" as const,
      requiresApproval: true,
      shareUuid,
      sharedFolder: {
        uuid: shareUuid,
        name: "Family",
        comment: "Family files",
        relativePath: "Family/",
        device: "/dev/md0",
        status: "MOUNTED",
        inUse: true,
        supportsAcl: true,
      },
      desired,
      changes: [
        {
          field: "name" as const,
          before: "Family",
          after: desired.name,
        },
      ],
      safety: {
        filesystem: "sameMountedWritableVolume" as const,
        data: "preserved" as const,
        identity: "uuidPreserved" as const,
        acl: "preservedWithDirectory" as const,
        dependentShares: "mustBeAbsent" as const,
        rollback: "directoryAndRegistry" as const,
      },
    };
    vi.mocked(fetchOmvStatus).mockResolvedValueOnce({
      configured: true,
      available: true,
      readOnly: false,
      adminUrl: null,
      capabilities: ["shared-folder.rename.safe.v1"],
      source: "native",
    });
    vi.mocked(fetchOmvSharingOverview).mockResolvedValueOnce({
      ...(await fetchOmvSharingOverview()),
      smb: { enabled: false, shares: [] },
      nfs: { enabled: false, shares: [] },
    });
    vi.mocked(planOmvSharedFolderRename).mockResolvedValue(plan);
    vi.mocked(applyOmvSharedFolderRename).mockResolvedValue({
      ...plan,
      applied: true,
      verified: true,
      dataPreserved: true,
    });
    render(<OmvSharingPanel />);

    await user.click(await screen.findByRole("button", { name: "重命名" }));
    const input = screen.getByLabelText("新名称");
    await user.clear(input);
    await user.type(input, desired.name);
    await user.click(screen.getByRole("button", { name: "预览重命名" }));

    await waitFor(() =>
      expect(planOmvSharedFolderRename).toHaveBeenCalledWith(desired),
    );
    expect(screen.getByText(/数据、UUID 与 ACL 保留/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "管理员确认" }));
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(screen.getByRole("button", { name: "确认重命名" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "omv.shared-folder.update",
        plan.planId,
        "device-password",
      ),
    );
    expect(applyOmvSharedFolderRename).toHaveBeenCalledWith(
      desired,
      plan.planId,
      "approval-token",
    );
  });

  it("detaches a native shared folder without deleting its data", async () => {
    const user = userEvent.setup();
    const desired = {
      schema: "echo.omv.shared-folder-detach-desired.v1" as const,
      sharedFolderRef: shareUuid,
      preserveData: true as const,
    };
    const plan = {
      schema: "echo.omv.shared-folder-detach-plan.v1" as const,
      planId: "8".repeat(64),
      baseRevision: "9".repeat(64),
      operation: "remove" as const,
      requiresApproval: true as const,
      shareUuid,
      sharedFolder: {
        uuid: shareUuid,
        name: "Family",
        comment: "Family files",
        relativePath: "Family/",
        device: "/dev/md0",
        status: "MOUNTED",
        inUse: true,
        supportsAcl: true,
      },
      desired,
      changes: [
        {
          field: "registration" as const,
          before: "managed" as const,
          after: "detached" as const,
        },
      ],
      safety: {
        data: "preserved" as const,
        directory: "neverDeleted" as const,
        dependentShares: "mustBeAbsent" as const,
        acl: "untouched" as const,
        rollback: "registryOnly" as const,
      },
    };
    vi.mocked(fetchOmvStatus).mockResolvedValueOnce({
      configured: true,
      available: true,
      readOnly: false,
      adminUrl: null,
      capabilities: ["shared-folder.detach.safe.v1"],
      source: "native",
    });
    vi.mocked(fetchOmvSharingOverview).mockResolvedValueOnce({
      ...(await fetchOmvSharingOverview()),
      smb: { enabled: false, shares: [] },
      nfs: { enabled: false, shares: [] },
    });
    vi.mocked(planOmvSharedFolderDetach).mockResolvedValue(plan);
    vi.mocked(applyOmvSharedFolderDetach).mockResolvedValue({
      ...plan,
      applied: true,
      verified: true,
      dataPreserved: true,
    });
    render(<OmvSharingPanel />);

    await user.click(await screen.findByRole("button", { name: "解除登记" }));
    await waitFor(() =>
      expect(planOmvSharedFolderDetach).toHaveBeenCalledWith(desired),
    );
    expect(
      screen.getByText(/将解除 Echo 登记；目录、文件和现有 POSIX ACL 均保留/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "管理员确认" }));
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(screen.getByRole("button", { name: "确认解除登记" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "omv.shared-folder.detach",
        plan.planId,
        "device-password",
      ),
    );
    expect(applyOmvSharedFolderDetach).toHaveBeenCalledWith(
      desired,
      plan.planId,
      "approval-token",
    );
  });

  it("deletes only a previewed empty native shared folder", async () => {
    const user = userEvent.setup();
    const desired = {
      schema: "echo.omv.shared-folder-delete-desired.v1" as const,
      sharedFolderRef: shareUuid,
      emptyOnly: true as const,
    };
    const plan = {
      schema: "echo.omv.shared-folder-delete-plan.v1" as const,
      planId: "6".repeat(64),
      baseRevision: "7".repeat(64),
      operation: "remove" as const,
      requiresApproval: true as const,
      shareUuid,
      sharedFolder: {
        uuid: shareUuid,
        name: "Family",
        comment: "Family files",
        relativePath: "Family/",
        device: "/dev/md0",
        status: "MOUNTED",
        inUse: true,
        supportsAcl: true,
      },
      desired,
      changes: [
        {
          field: "directory" as const,
          before: "empty" as const,
          after: "deleted" as const,
        },
        {
          field: "registration" as const,
          before: "managed" as const,
          after: "removed" as const,
        },
      ],
      safety: {
        data: "emptyDirectoryOnly" as const,
        directory: "deleted" as const,
        dependentShares: "mustBeAbsent" as const,
        recursive: "never" as const,
        mount: "mountedWritableOnly" as const,
        rollback: "registryAndEmptyDirectory" as const,
      },
    };
    vi.mocked(fetchOmvStatus).mockResolvedValueOnce({
      configured: true,
      available: true,
      readOnly: false,
      adminUrl: null,
      capabilities: ["shared-folder.delete.empty.v1"],
      source: "native",
    });
    vi.mocked(fetchOmvSharingOverview).mockResolvedValueOnce({
      ...(await fetchOmvSharingOverview()),
      smb: { enabled: false, shares: [] },
      nfs: { enabled: false, shares: [] },
    });
    vi.mocked(planOmvSharedFolderDelete).mockResolvedValue(plan);
    vi.mocked(applyOmvSharedFolderDelete).mockResolvedValue({
      ...plan,
      applied: true,
      verified: true,
      directoryDeleted: true,
      dataDeleted: false,
    });
    render(<OmvSharingPanel />);

    await user.click(await screen.findByRole("button", { name: "删除空目录" }));
    await waitFor(() =>
      expect(planOmvSharedFolderDelete).toHaveBeenCalledWith(desired),
    );
    expect(
      screen.getByText(/已确认目录为空且没有 SMB\/NFS\/Time Machine 依赖/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "管理员确认删除" }));
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(screen.getByRole("button", { name: "确认删除空目录" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "omv.shared-folder.delete",
        plan.planId,
        "device-password",
      ),
    );
    expect(applyOmvSharedFolderDelete).toHaveBeenCalledWith(
      desired,
      plan.planId,
      "approval-token",
    );
  });

  it("previews a private NFS rule before password approval and apply", async () => {
    const user = userEvent.setup();
    const desired = {
      schema: "echo.omv.nfs-share-desired.v1" as const,
      sharedFolderRef: shareUuid,
      clientCidr: "192.168.1.0/24",
      readOnly: true,
      comment: "Family files",
    };
    const plan = {
      schema: "echo.omv.nfs-share-plan.v1" as const,
      planId: "e".repeat(64),
      baseRevision: "f".repeat(64),
      operation: "create" as const,
      requiresApproval: true,
      shareUuid: "99999999-8888-4777-8666-555555555555",
      sharedFolder: { uuid: shareUuid, name: "Family", status: "OK" },
      desired,
      changes: [
        { field: "readOnly" as const, before: null, after: true },
        { field: "comment" as const, before: null, after: "Family files" },
      ],
      safety: {
        clientScope: "privateCidrOnly" as const,
        rootSquash: "required" as const,
        syncWrites: "required" as const,
        advancedOptions: "notManaged" as const,
        delete: "notManaged" as const,
      },
    };
    vi.mocked(fetchOmvStatus).mockResolvedValueOnce({
      configured: true,
      available: true,
      readOnly: false,
      adminUrl: "https://nas.example.test",
      capabilities: ["nfs.share.private-network.v1"],
    });
    vi.mocked(fetchOmvSharingOverview).mockResolvedValueOnce({
      ...(await fetchOmvSharingOverview()),
      nfs: { enabled: true, shares: [] },
    });
    vi.mocked(planOmvNfsShare).mockResolvedValue(plan);
    vi.mocked(applyOmvNfsShare).mockResolvedValue({
      ...plan,
      applied: true,
      verified: true,
    });
    render(<OmvSharingPanel />);

    await user.click(await screen.findByRole("button", { name: "启用 NFS" }));
    expect(screen.getByText(/NFS 私网规则/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "预览 NFS 变更" }));
    await waitFor(() => expect(planOmvNfsShare).toHaveBeenCalledWith(desired));
    expect(screen.getByText("将创建 NFS 私网规则")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "管理员确认并应用" }));
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(screen.getByRole("button", { name: "确认应用 NFS" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "omv.nfs.apply",
        plan.planId,
        "device-password",
      ),
    );
    expect(applyOmvNfsShare).toHaveBeenCalledWith(
      desired,
      plan.planId,
      "approval-token",
    );
  });

  it("removes an existing native NFS rule without touching folder data", async () => {
    const user = userEvent.setup();
    const desired = {
      schema: "echo.omv.nfs-share-remove-desired.v1" as const,
      sharedFolderRef: shareUuid,
      clientCidr: "192.168.1.0/24",
    };
    const plan = {
      schema: "echo.omv.nfs-share-remove-plan.v1" as const,
      planId: "6".repeat(64),
      baseRevision: "7".repeat(64),
      operation: "remove" as const,
      requiresApproval: true as const,
      shareUuid: "99999999-8888-4777-8666-555555555555",
      sharedFolder: { uuid: shareUuid, name: "Family", status: "MOUNTED" },
      desired,
      changes: [
        {
          field: "registration" as const,
          before: "managed" as const,
          after: "removed" as const,
        },
      ],
      safety: {
        export: "managedRuleOnly" as const,
        data: "preserved" as const,
        directory: "neverModified" as const,
        clientScope: "privateCidrOnly" as const,
        rollback: "exportsAndLiveTable" as const,
      },
    };
    vi.mocked(fetchOmvStatus).mockResolvedValueOnce({
      configured: true,
      available: true,
      readOnly: false,
      adminUrl: null,
      capabilities: [
        "nfs.share.private-network.v1",
        "nfs.share.remove.safe.v1",
      ],
      source: "native",
    });
    vi.mocked(fetchOmvSharingOverview).mockResolvedValueOnce({
      ...(await fetchOmvSharingOverview()),
      nfs: {
        enabled: true,
        shares: [
          {
            uuid: plan.shareUuid,
            sharedFolderRef: shareUuid,
            sharedFolderName: "Family",
            client: desired.clientCidr,
            options: "rw",
            comment: "Family NFS",
          },
        ],
      },
    });
    vi.mocked(planOmvNfsShareRemove).mockResolvedValue(plan);
    vi.mocked(applyOmvNfsShareRemove).mockResolvedValue({
      ...plan,
      applied: true,
      verified: true,
      dataPreserved: true,
    });
    render(<OmvSharingPanel />);

    await user.click(await screen.findByRole("button", { name: "管理 NFS" }));
    await user.click(screen.getByRole("button", { name: "移除 NFS 规则" }));
    await waitFor(() =>
      expect(planOmvNfsShareRemove).toHaveBeenCalledWith(desired),
    );
    expect(screen.getByText("将移除 NFS 私网规则")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "管理员确认并移除" }));
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(screen.getByRole("button", { name: "确认移除 NFS" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "omv.nfs.remove",
        plan.planId,
        "device-password",
      ),
    );
    expect(applyOmvNfsShareRemove).toHaveBeenCalledWith(
      desired,
      plan.planId,
      "approval-token",
    );
  });

  it("previews an owner-based cross-protocol hard quota before approval", async () => {
    const user = userEvent.setup();
    const desired = {
      schema: "echo.omv.filesystem-quota-desired.v1" as const,
      filesystemUuid,
      subjectType: "user" as const,
      subjectName: "alice",
      hardLimitBytes: 10 * 1024 ** 3,
    };
    const plan = {
      schema: "echo.omv.filesystem-quota-plan.v1" as const,
      planId: "c".repeat(64),
      baseRevision: "d".repeat(64),
      operation: "update" as const,
      requiresApproval: true,
      filesystem: {
        uuid: filesystemUuid,
        label: "Family",
        type: "ext4",
        readOnly: false as const,
        supportsQuota: true as const,
      },
      subject: {
        type: "user" as const,
        name: "alice",
        hardLimitBytes: 0,
        used: "4 MiB",
      },
      desired,
      changes: [
        {
          field: "hardLimitBytes" as const,
          before: 0,
          after: 10 * 1024 ** 3,
        },
      ],
      safety: {
        scope: "filesystemUserOrGroup" as const,
        protocolCoverage: ["local", "SMB", "NFS"] as ["local", "SMB", "NFS"],
        sharedFolderQuota: "notSupportedByOmvQuotaRpc" as const,
        minimumUnitBytes: 1024 as const,
      },
    };
    vi.mocked(fetchOmvStatus).mockResolvedValueOnce({
      configured: true,
      available: true,
      readOnly: false,
      adminUrl: "https://nas.example.test",
      capabilities: ["filesystem.quota.user-group.v1"],
    });
    vi.mocked(planOmvFilesystemQuota).mockResolvedValue(plan);
    vi.mocked(applyOmvFilesystemQuota).mockResolvedValue({
      ...plan,
      applied: true,
      verified: true,
    });
    vi.mocked(requestHighRiskApproval).mockResolvedValueOnce({
      approvalToken: "quota-approval-token",
      expiresIn: 90,
      action: "omv.quota.apply",
      target: plan.planId,
    });
    render(<OmvSharingPanel />);

    expect(await screen.findByText("文件系统硬配额")).toBeInTheDocument();
    expect(
      screen.getByText(/这不是某个共享文件夹的独立空间上限/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("文件系统")).toHaveValue(filesystemUuid);
    expect(screen.getByLabelText("用户")).toHaveValue("alice");
    expect(screen.getByLabelText("硬限制（GiB）")).toHaveValue(10);
    await user.click(screen.getByRole("button", { name: "预览配额变更" }));

    await waitFor(() =>
      expect(planOmvFilesystemQuota).toHaveBeenCalledWith(desired),
    );
    expect(screen.getByText("将更新用户 alice 的硬配额")).toBeInTheDocument();
    expect(screen.getByText("不限制")).toBeInTheDocument();
    expect(screen.getByText("10 GiB")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "管理员确认并应用配额" }),
    );
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(screen.getByRole("button", { name: "确认应用配额" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "omv.quota.apply",
        plan.planId,
        "device-password",
      ),
    );
    expect(applyOmvFilesystemQuota).toHaveBeenCalledWith(
      desired,
      plan.planId,
      "quota-approval-token",
    );
  });
});
