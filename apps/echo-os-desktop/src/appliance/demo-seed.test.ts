import { beforeEach, describe, expect, it, vi } from "vitest";

import { DEMO_ORG_NAME, seedEnterpriseDemoPack } from "./demo-seed";

const api = vi.hoisted(() => ({
  listOrganizations: vi.fn(),
  createOrganization: vi.fn(),
  listOrgDriveFiles: vi.fn(),
  uploadOrgDriveFile: vi.fn(),
}));
vi.mock("@/core/organizations/api", () => api);

const real = { id: "business", name: "Research", owner_id: "owner" };
const demo = { id: "new", name: DEMO_ORG_NAME, owner_id: "owner" };
const documents = ["Q4产品路线与预算.md", "企业AI安全与合规白皮书.md"];

describe("enterprise demo workspace isolation", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.listOrganizations.mockResolvedValue([real]);
    api.createOrganization.mockResolvedValue(demo);
    api.uploadOrgDriveFile.mockResolvedValue({ ok: true });
  });

  it("only writes into a newly created workspace owned by the current actor", async () => {
    api.listOrganizations.mockResolvedValue([
      real,
      { ...demo, id: "other", owner_id: "someone-else" },
    ]);
    const result = await seedEnterpriseDemoPack(" owner ");
    expect(result).toEqual({ org: demo, uploadedCount: 2, fileNames: documents });
    expect(api.createOrganization).toHaveBeenCalledExactlyOnceWith(DEMO_ORG_NAME, "owner");
    expect(api.listOrgDriveFiles).not.toHaveBeenCalled();
    expect(api.uploadOrgDriveFile).toHaveBeenCalledTimes(2);
    for (const name of documents) {
      expect(api.uploadOrgDriveFile).toHaveBeenCalledWith("new", {
        space: "shared",
        file: expect.objectContaining({ name, type: "text/markdown" }),
      });
    }
  });

  it("reopens an existing pack without overwriting edited files", async () => {
    api.listOrganizations.mockResolvedValue([real, demo]);
    api.listOrgDriveFiles.mockResolvedValue({
      entries: documents.map((name) => ({ name, is_dir: false })),
    });
    await expect(seedEnterpriseDemoPack("owner")).resolves.toEqual({
      org: demo, uploadedCount: 0, fileNames: documents,
    });
    expect(api.createOrganization).not.toHaveBeenCalled();
    expect(api.uploadOrgDriveFile).not.toHaveBeenCalled();
  });

  it("keeps a partially matching workspace read-only, including same-name directories", async () => {
    api.listOrganizations.mockResolvedValue([{ ...demo, id: "earlier" }]);
    api.listOrgDriveFiles.mockResolvedValue({
      entries: documents.map((name, index) => ({ name, is_dir: index === 1 })),
    });
    await seedEnterpriseDemoPack("owner");
    expect(api.uploadOrgDriveFile).toHaveBeenCalledTimes(2);
    expect(api.uploadOrgDriveFile).not.toHaveBeenCalledWith("earlier", expect.anything());
  });

  it.each([
    { ...demo, id: real.id },
    { ...demo, owner_id: "other" },
    { ...demo, name: "Business" },
    { ...demo, id: "" },
  ])("refuses an unexpected create response %o", async (org) => {
    api.createOrganization.mockResolvedValue(org);
    await expect(seedEnterpriseDemoPack("owner")).rejects.toThrow("已停止上传");
    expect(api.uploadOrgDriveFile).not.toHaveBeenCalled();
  });

  it("never falls back to a privileged identity", async () => {
    await expect(seedEnterpriseDemoPack("  ")).rejects.toThrow("当前用户");
    expect(api.listOrganizations).not.toHaveBeenCalled();
    expect(api.createOrganization).not.toHaveBeenCalled();
    expect(api.uploadOrgDriveFile).not.toHaveBeenCalled();
  });

  it("joins overlapping requests by owner and permits a retry after failure", async () => {
    api.uploadOrgDriveFile.mockResolvedValueOnce({ ok: false });
    const results = await Promise.allSettled([
      seedEnterpriseDemoPack("owner"),
      seedEnterpriseDemoPack("owner"),
    ]);
    expect(results.map(({ status }) => status)).toEqual(["rejected", "rejected"]);
    expect(api.createOrganization).toHaveBeenCalledTimes(1);
    expect(api.uploadOrgDriveFile).toHaveBeenCalledTimes(1);
    api.createOrganization.mockResolvedValue({ ...demo, id: "retry" });
    await expect(seedEnterpriseDemoPack("owner")).resolves.toMatchObject({ uploadedCount: 2 });
    expect(api.createOrganization).toHaveBeenCalledTimes(2);
  });
});
