import { untypedApi } from "@/core/api/request";

export type VaultCredentialKind = "login" | "api_token" | "header" | "cookie";

export interface VaultCredentialEntry {
  id: string;
  handle: string;
  label: string;
  kind: VaultCredentialKind;
  domain: string;
  username: string;
  secret_preview: string;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
}

export interface SaveVaultCredentialInput {
  id?: string;
  label: string;
  kind: VaultCredentialKind;
  domain?: string;
  username?: string;
  secret: string;
}

const REASON = "Encrypted Credential Vault settings management";

export async function listVaultCredentials(): Promise<VaultCredentialEntry[]> {
  const data = await untypedApi.get<{ entries?: VaultCredentialEntry[] }>(
    "/api/credentials/vault",
    {
      reason: REASON,
      credentials: "include",
    },
  );
  return data.entries ?? [];
}

export async function saveVaultCredential(
  input: SaveVaultCredentialInput,
): Promise<{ entry: VaultCredentialEntry; entries: VaultCredentialEntry[] }> {
  return untypedApi.post<{
    entry: VaultCredentialEntry;
    entries: VaultCredentialEntry[];
  }>("/api/credentials/vault", {
    reason: REASON,
    credentials: "include",
    body: {
      ...(input.id ? { id: input.id } : {}),
      label: input.label,
      kind: input.kind,
      domain: input.domain ?? "",
      username: input.username ?? "",
      secret: input.secret,
    },
  });
}

export async function deleteVaultCredential(
  id: string,
): Promise<VaultCredentialEntry[]> {
  const data = await untypedApi.delete<{
    ok?: boolean;
    entries?: VaultCredentialEntry[];
  }>(`/api/credentials/vault/${encodeURIComponent(id)}`, {
    reason: REASON,
    credentials: "include",
  });
  return data.entries ?? [];
}
