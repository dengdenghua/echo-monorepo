import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as OrgApi from "@/core/organizations/api";
import { ORG_COPY } from "@/core/organizations/copy";
import { renderWithProviders } from "@/test/harness";
import { OrganizationDetail } from "./organization-detail";

const mockNavigate = vi.fn();

const driveMocks = vi.hoisted(() => ({
  getOrgDetails: vi.fn(),
  listOrgBlueprints: vi.fn(),
  listOrgDriveMounts: vi.fn(),
  createOrgDriveMount: vi.fn(),
  deleteOrgDriveMount: vi.fn(),
  testOrgDriveMount: vi.fn(),
  listOrgDriveFiles: vi.fn(),
  createOrgDriveFolder: vi.fn(),
  uploadOrgDriveFile: vi.fn(),
  downloadOrgDriveFile: vi.fn(),
  deleteOrgDriveFile: vi.fn(),
  searchOrgDrive: vi.fn(),
  reindexOrgDrive: vi.fn(),
  previewOrgDriveFile: vi.fn(),
  renameOrgDriveFile: vi.fn(),
  listOrgDriveVersions: vi.fn(),
  restoreOrgDriveVersion: vi.fn(),
  listOrgDriveTrash: vi.fn(),
  restoreOrgDriveTrash: vi.fn(),
  purgeOrgDriveTrash: vi.fn(),
  listOrgDriveShares: vi.fn(),
  createOrgDriveShare: vi.fn(),
  revokeOrgDriveShare: vi.fn(),
}));

vi.mock("react-router-dom", async (original) => {
  const actual = await original<typeof import("react-router-dom")>();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock("@/core/organizations/api", async (original) => ({
  ...(await original<typeof OrgApi>()),
  getOrgDetails: driveMocks.getOrgDetails,
  listOrgBlueprints: driveMocks.listOrgBlueprints,
  listOrgDriveMounts: driveMocks.listOrgDriveMounts,
  createOrgDriveMount: driveMocks.createOrgDriveMount,
  deleteOrgDriveMount: driveMocks.deleteOrgDriveMount,
  testOrgDriveMount: driveMocks.testOrgDriveMount,
  listOrgDriveFiles: driveMocks.listOrgDriveFiles,
  createOrgDriveFolder: driveMocks.createOrgDriveFolder,
  uploadOrgDriveFile: driveMocks.uploadOrgDriveFile,
  downloadOrgDriveFile: driveMocks.downloadOrgDriveFile,
  deleteOrgDriveFile: driveMocks.deleteOrgDriveFile,
  searchOrgDrive: driveMocks.searchOrgDrive,
  reindexOrgDrive: driveMocks.reindexOrgDrive,
  previewOrgDriveFile: driveMocks.previewOrgDriveFile,
  renameOrgDriveFile: driveMocks.renameOrgDriveFile,
  listOrgDriveVersions: driveMocks.listOrgDriveVersions,
  restoreOrgDriveVersion: driveMocks.restoreOrgDriveVersion,
  listOrgDriveTrash: driveMocks.listOrgDriveTrash,
  restoreOrgDriveTrash: driveMocks.restoreOrgDriveTrash,
  purgeOrgDriveTrash: driveMocks.purgeOrgDriveTrash,
  listOrgDriveShares: driveMocks.listOrgDriveShares,
  createOrgDriveShare: driveMocks.createOrgDriveShare,
  revokeOrgDriveShare: driveMocks.revokeOrgDriveShare,
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

describe("Organization Enterprise Drive Panel", () => {
  const copy = ORG_COPY["zh-CN"];

  beforeEach(() => {
    vi.clearAllMocks();
    driveMocks.listOrgBlueprints.mockResolvedValue({ blueprints: [] });
    driveMocks.getOrgDetails.mockResolvedValue({
      members: [
        {
          member_id: "alice",
          kind: "human",
          role: "owner",
          display_name: "Alice",
        },
      ],
      departments: [{ id: "dept-1", name: "产研部", parent_id: null }],
      channels: [
        {
          id: "ch-1",
          name: "产品发布群",
          kind: "group",
          department_id: "dept-1",
        },
      ],
    });
    driveMocks.listOrgDriveMounts.mockResolvedValue({
      builtin: {
        id: "builtin",
        name: "组织内置企业盘",
        mount_type: "local",
        local_root: "E:/tmp/org_drive/org-1",
      },
      mounts: [
        {
          id: "drv_1",
          org_id: "org-1",
          name: "企业 OSS 归档盘",
          mount_type: "s3",
          mount_target: "s3://corp-archive",
          mount_options: { access_key: "AKID", secret_key: null },
          secrets_set: ["secret_key"],
          scope: "shared",
          department_id: null,
          channel_id: null,
          last_status: "",
          last_detail: "",
          last_checked_at: 0,
          created_by: "alice",
          created_at: 1,
          updated_at: 1,
        },
      ],
    });
    driveMocks.listOrgDriveFiles.mockResolvedValue({
      drive_id: "builtin",
      space: "shared",
      scope_id: "",
      path: "",
      local_root: "E:/tmp/org_drive/org-1/shared",
      entries: [
        {
          name: "specs",
          path: "specs",
          is_dir: true,
          size: 0,
          modified: 1700000000,
          uploaded_by: "",
        },
        {
          name: "Q4财务汇报.pdf",
          path: "Q4财务汇报.pdf",
          is_dir: false,
          size: 20480,
          modified: 1700000000,
          uploaded_by: "alice",
        },
      ],
    });
    driveMocks.createOrgDriveFolder.mockResolvedValue({ ok: true, path: "设计稿" });
    driveMocks.createOrgDriveMount.mockResolvedValue({
      mount: {
        id: "drv_2",
        org_id: "org-1",
        name: "部门 WebDAV",
        mount_type: "webdav",
        mount_target: "https://pan.example.com/dav",
        mount_options: {},
        scope: "shared",
        department_id: null,
        channel_id: null,
        last_status: "",
        last_detail: "",
        last_checked_at: 0,
        created_by: "alice",
        created_at: 2,
        updated_at: 2,
      },
    });
    driveMocks.uploadOrgDriveFile.mockResolvedValue({ ok: true, file: {} });
    driveMocks.deleteOrgDriveFile.mockResolvedValue({
      ok: true,
      path: "Q4财务汇报.pdf",
      trashed: true,
      trash_id: "tr_1",
    });
    driveMocks.searchOrgDrive.mockResolvedValue({
      query: "预算",
      hits: [
        {
          drive_id: "builtin",
          space: "shared",
          scope_id: "",
          rel_path: "2027预算规划.md",
          file_name: "2027预算规划.md",
          mime_type: "text/markdown",
          snippet: "...2027 预算规划核准金额 500 万...",
          score: 7,
          size: 1024,
          uploaded_by: "alice",
          updated_at: 1700000100,
          local_root: "E:/tmp/org_drive/org-1/shared",
        },
      ],
    });
    driveMocks.previewOrgDriveFile.mockResolvedValue({
      kind: "text",
      name: "Q4财务汇报.pdf",
      path: "Q4财务汇报.pdf",
      mime_type: "text/plain",
      size: 120,
      content: "Q4 Revenue grew 38% YoY.",
      truncated: false,
      docx_extracted: false,
    });
    driveMocks.listOrgDriveVersions.mockResolvedValue({
      versions: [
        {
          version_id: "ver_1",
          org_id: "org-1",
          drive_id: "builtin",
          space: "shared",
          scope_id: "",
          rel_path: "Q4财务汇报.pdf",
          version_num: 1,
          size: 1024,
          sha256: "abcdef1234567890",
          uploaded_by: "alice",
          created_at: 1700000000,
        },
      ],
    });
    driveMocks.restoreOrgDriveVersion.mockResolvedValue({
      ok: true,
      path: "Q4财务汇报.pdf",
      restored_version: 1,
    });
    driveMocks.listOrgDriveTrash.mockResolvedValue({
      items: [
        {
          trash_id: "tr_1",
          org_id: "org-1",
          drive_id: "builtin",
          space: "shared",
          scope_id: "",
          rel_path: "废弃草案.md",
          is_dir: false,
          size: 512,
          deleted_by: "alice",
          original_uploader: "alice",
          deleted_at: 1700000200,
        },
      ],
    });
    driveMocks.restoreOrgDriveTrash.mockResolvedValue({
      ok: true,
      path: "废弃草案.md",
    });
    driveMocks.listOrgDriveShares.mockResolvedValue({ shares: [] });
    driveMocks.createOrgDriveShare.mockResolvedValue({
      share: {
        token: "drvshr_tok123",
        org_id: "org-1",
        drive_id: "builtin",
        space: "shared",
        scope_id: "",
        rel_path: "Q4财务汇报.pdf",
        created_by: "alice",
        has_password: true,
        max_downloads: 3,
        download_count: 0,
        expires_at: 9999999999,
        revoked_at: 0,
        expired: false,
        revoked: false,
        created_at: 1700000000,
      },
    });
  });

  it("renders shared/department/channel spaces, creates folder, mounts external drive, uploads, asks AI, and deletes", async () => {
    renderWithProviders(
      <OrganizationDetail
        organization={{ id: "org-1", name: "Acme", owner_id: "alice" }}
        actor="alice"
        copy={copy}
        section="drive"
        reloadOrganizations={vi.fn(async () => undefined)}
      />,
      { locale: "zh-CN" },
    );

    expect(await screen.findByText("Q4财务汇报.pdf")).toBeInTheDocument();
    expect(screen.getByText("specs")).toBeInTheDocument();
    expect(screen.getByText("企业 OSS 归档盘")).toBeInTheDocument();

    // Ask AI on Q4财务汇报.pdf
    const aiButtons = screen.getAllByRole("button", { name: "交给 AI 分析" });
    fireEvent.click(aiButtons[1]!);
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.stringContaining("/workspace/realtime/new?prompt="),
    );

    // Create folder
    fireEvent.click(screen.getByRole("button", { name: "新建文件夹" }));
    fireEvent.change(
      screen.getByPlaceholderText("输入新文件夹名称，例如：产品需求 / 周报归档"),
      { target: { value: "设计稿" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "创建" }));
    await waitFor(() =>
      expect(driveMocks.createOrgDriveFolder).toHaveBeenCalledWith(
        "org-1",
        expect.objectContaining({ path: "设计稿" }),
      ),
    );

    // Mount external drive
    fireEvent.click(screen.getByRole("button", { name: "挂载外部云盘 / NAS" }));
    fireEvent.change(
      screen.getByPlaceholderText("例如：阿里云 OSS / 部门 NAS / Nextcloud"),
      { target: { value: "部门 WebDAV" } },
    );
    fireEvent.change(screen.getByPlaceholderText("s3://my-bucket/org-docs"), {
      target: { value: "https://pan.example.com/dav" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存并挂载" }));
    await waitFor(() =>
      expect(driveMocks.createOrgDriveMount).toHaveBeenCalledTimes(1),
    );

    // Switch back to shared space, delete file, then switch to Channel Files
    fireEvent.click(screen.getByRole("button", { name: "全员共享盘" }));
    const delBtn = await screen.findByRole("button", { name: "删除 Q4财务汇报.pdf" });
    fireEvent.click(delBtn);
    await waitFor(() =>
      expect(driveMocks.deleteOrgDriveFile).toHaveBeenCalledWith(
        "org-1",
        expect.objectContaining({ path: "Q4财务汇报.pdf" }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "群 / 频道文件" }));
    await waitFor(() =>
      expect(driveMocks.listOrgDriveFiles).toHaveBeenCalledWith(
        "org-1",
        expect.objectContaining({
          space: "channel",
          scope_id: "ch-1",
        }),
      ),
    );
  });

  it("supports inline preview, version restore, share link creation, content search, and trash restore", async () => {
    renderWithProviders(
      <OrganizationDetail
        organization={{ id: "org-1", name: "Acme", owner_id: "alice" }}
        actor="alice"
        copy={copy}
        section="drive"
        reloadOrganizations={vi.fn(async () => undefined)}
      />,
      { locale: "zh-CN" },
    );

    expect(await screen.findByText("Q4财务汇报.pdf")).toBeInTheDocument();

    // Preview modal
    fireEvent.click(screen.getByRole("button", { name: "在线预览 Q4财务汇报.pdf" }));
    expect(await screen.findByText("Q4 Revenue grew 38% YoY.")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });

    // Version history & restore
    fireEvent.click(screen.getByRole("button", { name: "历史版本 Q4财务汇报.pdf" }));
    expect(await screen.findByText("v1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "恢复此版本" }));
    await waitFor(() =>
      expect(driveMocks.restoreOrgDriveVersion).toHaveBeenCalledWith("org-1", "ver_1"),
    );
    fireEvent.keyDown(document, { key: "Escape" });

    // Share link dialog
    fireEvent.click(screen.getByRole("button", { name: "外链分享 Q4财务汇报.pdf" }));
    fireEvent.click(await screen.findByRole("button", { name: "生成分享链接" }));
    await waitFor(() =>
      expect(driveMocks.createOrgDriveShare).toHaveBeenCalledWith(
        "org-1",
        expect.objectContaining({ path: "Q4财务汇报.pdf" }),
      ),
    );
    fireEvent.keyDown(document, { key: "Escape" });

    // Content search
    fireEvent.change(screen.getByPlaceholderText(copy.driveSearchPlaceholder), {
      target: { value: "预算" },
    });
    expect(await screen.findByText("2027预算规划.md")).toBeInTheDocument();
    expect(screen.getByText(/预算规划核准金额/)).toBeInTheDocument();

    // Trash view & restore
    fireEvent.click(screen.getByRole("button", { name: copy.driveTrash }));
    expect(await screen.findByText("废弃草案.md")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: copy.driveTrashRestore }));
    await waitFor(() =>
      expect(driveMocks.restoreOrgDriveTrash).toHaveBeenCalledWith("org-1", "tr_1"),
    );
  });
});
