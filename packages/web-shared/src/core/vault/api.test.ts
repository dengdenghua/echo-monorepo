import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ECHO_VAULT_SCHEMA,
  exportSovereignVault,
  importSovereignVault,
} from "./api";

const archive = {
  schema: ECHO_VAULT_SCHEMA,
  sections: { appearance: { palette: "ocean" } },
};

describe("Vault transport", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.removeItem("echo-palette");
    document.documentElement.removeAttribute("data-palette");
  });

  it("preserves HTTP errors on export and import without changing appearance", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response("", { status: 403 }))
        .mockResolvedValueOnce(new Response("", { status: 413 })),
    );
    await expect(exportSovereignVault(true)).rejects.toMatchObject({
      status: 403,
      message: "Failed to export sovereign vault (HTTP 403)",
    });
    await expect(importSovereignVault(archive, false)).rejects.toMatchObject({
      status: 413,
      message: "Failed to import sovereign vault (HTTP 413)",
    });
    expect(localStorage.getItem("echo-palette")).toBeNull();
  });

  it("applies local appearance only after a confirmed successful import", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({ ok: true, dry_run: true, preview: {} }),
        )
        .mockResolvedValueOnce(Response.json({ ok: false, dry_run: false }))
        .mockResolvedValueOnce(
          Response.json({ ok: true, dry_run: false, imported: {} }),
        ),
    );
    await importSovereignVault(archive, true);
    await expect(importSovereignVault(archive, false)).rejects.toThrow();
    expect(localStorage.getItem("echo-palette")).toBeNull();
    await importSovereignVault(archive, false);
    expect(localStorage.getItem("echo-palette")).toBe("ocean");
  });
});
