import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { SovereignVaultCard } from "./sovereign-vault-card";

const exportVaultMock = vi.hoisted(() => vi.fn());
const importVaultMock = vi.hoisted(() => vi.fn());

vi.mock("@/core/vault/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/core/vault/api")>()),
  exportSovereignVault: exportVaultMock,
  importSovereignVault: importVaultMock,
}));

describe("SovereignVaultCard", () => {
  beforeEach(() => {
    exportVaultMock.mockReset();
    importVaultMock.mockReset();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-vault");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("exports redacted .echovault by default and supports full dry-run -> confirm merge import", async () => {
    exportVaultMock.mockResolvedValue({
      schema: "echo.vault.v1",
      sections: { memory: { facts: [] }, prompts: [] },
    });
    importVaultMock
      .mockResolvedValueOnce({
        ok: true,
        dry_run: true,
        preview: {
          memory_facts: 2,
          prompts: 1,
          mcp_servers: 1,
          automations: 1,
          memory_over_capacity: 3,
          prompt_conflicts: 2,
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        dry_run: false,
        imported: {
          memory_facts: 2,
          prompts: 1,
          mcp_servers: 1,
          automations: 1,
        },
      });

    const onImported = vi.fn();
    renderWithProviders(<SovereignVaultCard onImported={onImported} />, {
      locale: "zh-CN",
    });

    fireEvent.click(screen.getByTestId("vault-export-btn"));
    await waitFor(() => expect(exportVaultMock).toHaveBeenCalledWith(false));

    const input = screen.getByTestId("vault-import-input") as HTMLInputElement;
    const sampleVault = {
      schema: "echo.vault.v1",
      sections: {
        memory: { facts: [{ id: "f1", content: "likes espresso" }] },
        prompts: [{ filename: "review.md", content: "# Review" }],
        appearance: { palette: "ocean" },
      },
    };
    const file = new File([JSON.stringify(sampleVault)], "backup.echovault", {
      type: "application/json",
    });
    Object.defineProperty(file, "text", {
      value: () => Promise.resolve(JSON.stringify(sampleVault)),
    });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() =>
      expect(screen.getByTestId("vault-import-preview")).toBeInTheDocument(),
    );
    expect(importVaultMock).toHaveBeenCalledWith(sampleVault, true);
    expect(screen.getByTestId("vault-import-preview")).toHaveTextContent(
      "超出容量的记忆 3 条",
    );
    expect(screen.getByTestId("vault-import-preview")).toHaveTextContent(
      "同名模板 2 份",
    );

    fireEvent.click(screen.getByTestId("vault-confirm-import-btn"));
    await waitFor(() =>
      expect(importVaultMock).toHaveBeenCalledWith(sampleVault, false),
    );
    await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
  });
});
