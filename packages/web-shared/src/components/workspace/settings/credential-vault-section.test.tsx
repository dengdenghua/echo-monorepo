import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import { CredentialVaultSection } from "./credential-vault-section";

const vaultApi = vi.hoisted(() => ({
  list: vi.fn(),
  save: vi.fn(),
  del: vi.fn(),
}));

vi.mock("@/core/settings/credential-vault-api", () => ({
  listVaultCredentials: vaultApi.list,
  saveVaultCredential: vaultApi.save,
  deleteVaultCredential: vaultApi.del,
}));

describe("<CredentialVaultSection />", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vaultApi.list.mockResolvedValue([
      {
        id: "github-abc",
        handle: "vault://github-abc",
        label: "GitHub Token",
        kind: "api_token",
        domain: "api.github.com",
        username: "octocat",
        secret_preview: "••••••",
        created_at: "2026-12-07T00:00:00Z",
        updated_at: "2026-12-07T00:00:00Z",
        last_used_at: null,
      },
    ]);
  });

  it("renders masked vault handles without exposing secrets or literal [REDACTED]", async () => {
    vaultApi.list.mockResolvedValue([
      {
        id: "github-abc",
        handle: "vault://github-abc",
        label: "GitHub Token",
        kind: "api_token",
        domain: "api.github.com",
        username: "octocat",
        secret_preview: "[REDACTED]",
        created_at: "2026-12-07T00:00:00Z",
        updated_at: "2026-12-07T00:00:00Z",
        last_used_at: null,
      },
    ]);
    renderWithProviders(<CredentialVaultSection />, { locale: "zh-CN" });

    expect(await screen.findByText("GitHub Token")).toBeInTheDocument();
    expect(screen.getByText("vault://github-abc")).toBeInTheDocument();
    expect(screen.getByText("••••••")).toBeInTheDocument();
    expect(screen.queryByText("[REDACTED]")).toBeNull();
  });

  it("saves new protected credentials cleanly", async () => {
    const user = userEvent.setup();
    vaultApi.list.mockResolvedValue([]);
    vaultApi.save.mockResolvedValue({
      entry: {
        id: "jira-123",
        handle: "vault://jira-123",
        label: "Company Jira",
        kind: "login",
        domain: "jira.internal",
        username: "alice",
        secret_preview: "••••••",
        created_at: "2026-12-07T00:00:00Z",
        updated_at: "2026-12-07T00:00:00Z",
        last_used_at: null,
      },
      entries: [
        {
          id: "jira-123",
          handle: "vault://jira-123",
          label: "Company Jira",
          kind: "login",
          domain: "jira.internal",
          username: "alice",
          secret_preview: "••••••",
          created_at: "2026-12-07T00:00:00Z",
          updated_at: "2026-12-07T00:00:00Z",
          last_used_at: null,
        },
      ],
    });

    renderWithProviders(<CredentialVaultSection />, { locale: "zh-CN" });

    await user.type(screen.getByLabelText("凭据名称"), "Company Jira");
    await user.type(screen.getByLabelText("限定域名（强烈建议）"), "jira.internal");
    await user.type(
      screen.getByLabelText("密码或令牌明文（提交后即加密不可回显）"),
      "SuperSecret99",
    );
    await user.click(screen.getByRole("button", { name: "加密存入" }));

    await waitFor(() =>
      expect(vaultApi.save).toHaveBeenCalledWith({
        label: "Company Jira",
        kind: "login",
        domain: "jira.internal",
        username: "",
        secret: "SuperSecret99",
      }),
    );
    expect(await screen.findByText("vault://jira-123")).toBeInTheDocument();
  });
});
