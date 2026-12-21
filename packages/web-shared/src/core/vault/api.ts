import { untypedApi } from "@/core/api/request";
import { swallow } from "@/core/utils/log";

export const ECHO_VAULT_SCHEMA = "echo.vault.v1";

export interface EchoVaultCounts {
  memory_facts?: number;
  memory_available?: number;
  memory_duplicates?: number;
  memory_over_capacity?: number;
  prompts?: number;
  prompt_conflicts?: number;
  mcp_servers?: number;
  mcp_updates?: number;
  automations?: number;
  automation_duplicates?: number;
  appearance_keys?: number;
  invalid_entries?: number;
  restricted?: number;
}

export interface EchoVaultAppearanceSection {
  palette?: string;
  density?: string;
  cornerScale?: string | number;
  theme?: string;
}

export interface EchoVaultSections {
  memory?: Record<string, unknown>;
  prompts?: Array<{ filename: string; content: string }>;
  mcp_servers?: Record<string, unknown>;
  automations?: Array<Record<string, unknown>>;
  appearance?: EchoVaultAppearanceSection & Record<string, unknown>;
}

export interface EchoVaultArchive {
  schema: string;
  exported_at?: string;
  host_name?: string;
  secrets_redacted?: boolean;
  counts?: EchoVaultCounts;
  sections: EchoVaultSections;
}

export interface EchoVaultImportResponse {
  ok: boolean;
  dry_run: boolean;
  preview?: EchoVaultCounts;
  imported?: EchoVaultCounts;
}

const VALID_WEB_PALETTES = new Set([
  "echo",
  "ocean",
  "forest",
  "amber",
  "violet",
  "rose",
]);

function readLocalAppearance(): EchoVaultAppearanceSection {
  if (typeof window === "undefined") return {};
  try {
    const out: EchoVaultAppearanceSection = {};
    const palette = window.localStorage.getItem("echo-palette");
    if (palette) out.palette = palette;
    const density = window.localStorage.getItem("echo-density");
    if (density) out.density = density;
    const cornerScale = window.localStorage.getItem("echo-corner-scale");
    if (cornerScale) out.cornerScale = cornerScale;
    const theme = window.localStorage.getItem("echo-theme");
    if (theme) out.theme = theme;
    return out;
  } catch (err) {
    swallow(err, "vault:readLocalAppearance");
    return {};
  }
}

export function applyImportedAppearance(
  appearance?: EchoVaultAppearanceSection & Record<string, unknown>,
): boolean {
  if (typeof window === "undefined" || !appearance) return false;
  let updated = false;
  try {
    const rawPalette = String(appearance.palette ?? "")
      .trim()
      .toLowerCase();
    const mappedPalette = rawPalette === "default" ? "echo" : rawPalette;
    if (VALID_WEB_PALETTES.has(mappedPalette)) {
      window.localStorage.setItem("echo-palette", mappedPalette);
      document.documentElement.setAttribute("data-palette", mappedPalette);
      updated = true;
    }
    if (typeof appearance.density === "string" && appearance.density.trim()) {
      window.localStorage.setItem("echo-density", appearance.density.trim());
      updated = true;
    }
    if (
      appearance.cornerScale !== undefined &&
      appearance.cornerScale !== null
    ) {
      window.localStorage.setItem(
        "echo-corner-scale",
        String(appearance.cornerScale),
      );
      updated = true;
    }
  } catch (err) {
    swallow(err, "vault:applyImportedAppearance");
  }
  return updated;
}

export async function exportSovereignVault(
  includeSecrets = false,
): Promise<EchoVaultArchive> {
  const archive = await untypedApi.get<EchoVaultArchive>("/api/vault/export", {
    query: { include_secrets: includeSecrets },
    reason: "export sovereign vault",
    errorMessage: ({ status }) =>
      `Failed to export sovereign vault (HTTP ${status})`,
  });
  const localAppearance = readLocalAppearance();
  return {
    ...archive,
    sections: {
      ...archive.sections,
      appearance: {
        ...(archive.sections?.appearance ?? {}),
        ...localAppearance,
      },
    },
  };
}

export async function importSovereignVault(
  vault: EchoVaultArchive,
  dryRun: boolean,
  sections?: string[],
): Promise<EchoVaultImportResponse> {
  const result = await untypedApi.post<EchoVaultImportResponse>(
    "/api/vault/import",
    {
      body: { vault, dry_run: dryRun, ...(sections ? { sections } : {}) },
      reason: "import sovereign vault",
      errorMessage: ({ status }) =>
        `Failed to import sovereign vault (HTTP ${status})`,
    },
  );
  if (!result.ok || result.dry_run !== dryRun) {
    throw new Error("Unexpected vault import response");
  }
  if (!dryRun && (!sections || sections.includes("appearance"))) {
    applyImportedAppearance(vault.sections?.appearance);
  }
  return result;
}
