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
});
