import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchEchoIdentityMe = vi.fn();
const fetchMemoryDomains = vi.fn();
const updateFactPermissions = vi.fn();
const exportPortableIdentity = vi.fn();

vi.mock("@/core/memory/identity-consent-api", () => ({
  fetchEchoIdentityMe: () => fetchEchoIdentityMe(),
  fetchMemoryDomains: () => fetchMemoryDomains(),
  updateFactPermissions: (factId: string, perms: Record<string, unknown>) =>
    updateFactPermissions(factId, perms),
  exportPortableIdentity: () => exportPortableIdentity(),
}));

import { IdentityMemoryGovernanceCard } from "./identity-memory-governance-card";

describe("IdentityMemoryGovernanceCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchEchoIdentityMe.mockResolvedValue({
      person: {
        person_id: "person_denghua",
        display_name: "Denghua",
        handle: "denghua",
        role_type: "adult",
        status: "active",
      },
      spaces: [
        { space_id: "space_home", name: "Home", kind: "household", owner_person_id: "person_denghua" },
      ],
      bindings: [
        { binding_id: "b1", binding_type: "mobile_device", external_id: "iphone", issuer: "local", label: "iPhone" },
      ],
      active_space_ids: ["space_home"],
      roles: ["owner"],
    });
    fetchMemoryDomains.mockResolvedValue({
      domains: {
        identity: 1,
        preference: 2,
        relationship: 0,
        event: 1,
        project: 1,
        goal: 1,
      },
      total: 6,
      revoked_count: 0,
    });
    updateFactPermissions.mockResolvedValue(true);
  });

  it("renders Echo Identity, 6-domain counts, and updates 3D consent flags", async () => {
    const onChanged = vi.fn();
    render(
      <IdentityMemoryGovernanceCard
        facts={[
          {
            id: "fact_1",
            content: "未来三年把光屿做成国际顶级家庭影院品牌",
            category: "goal",
            confidence: 0.9,
            createdAt: "2026-12-23T00:00:00Z",
            source: "manual",
            status: "active",
            permissions: {
              allow_ai_use: true,
              allow_family_view: false,
              allow_big_screen: false,
              allowed_space_ids: ["space_home"],
              allowed_person_ids: [],
              revoked: false,
              revoked_at: "",
            },
          },
        ]}
        onChanged={onChanged}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Denghua · person_denghua/)).toBeInTheDocument();
      expect(screen.getByText("目标 (1)")).toBeInTheDocument();
      expect(screen.getByText("偏好 (2)")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "客厅大屏" }));
    await waitFor(() => {
      expect(updateFactPermissions).toHaveBeenCalledWith("fact_1", {
        allow_big_screen: true,
      });
      expect(onChanged).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    await waitFor(() => {
      expect(updateFactPermissions).toHaveBeenCalledWith("fact_1", {
        revoked: true,
      });
    });
  });
});
