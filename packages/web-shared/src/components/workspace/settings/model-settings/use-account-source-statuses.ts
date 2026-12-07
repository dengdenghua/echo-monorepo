import { useQuery } from "@tanstack/react-query";

import {
  getCapabilityStatus,
  listCapabilities,
  type CapabilityInfo,
} from "@/core/agents/agent-world-api";
import { parseCodeBuddyStatus } from "@/core/agents/codebuddy-status";
import { fetchAntigravityStatus } from "@/core/agents/antigravity-status";
import { fetchDshStatus } from "@/core/agents/dsh-status";
import { apiGet } from "@/core/api/request";
import { coderQueryKeys, getCoderAccount } from "@/core/coder/api";
import { useOptionalAuth } from "@/providers/AuthProvider";

export type CodeBuddySummaryStatus =
  | "loading"
  | "verified"
  | "ready"
  | "not_installed";

export type AntigravitySummaryStatus =
  | "loading"
  | "verified"
  | "ready"
  | "not_installed";

export type DshSummaryStatus =
  | "loading"
  | "verified"
  | "ready"
  | "not_installed";

export type OpenCodeSummaryStatus = "loading" | "connected" | "disconnected";
export type CodexSummaryStatus = "loading" | "signed_in" | "not_signed_in";

export interface AccountSourceStatuses {
  codebuddy: CodeBuddySummaryStatus;
  antigravity: AntigravitySummaryStatus;
  dsh: DshSummaryStatus;
  opencode: OpenCodeSummaryStatus;
  codex: CodexSummaryStatus;
}

const OPENCODE_CAPABILITY_IDS = new Set(["opencode-zen", "opencode-go"]);

/**
 * Queries account login statuses lazily when the Accounts & Local tab is active,
 * reusing the exact query keys consumed inside each expanded connection panel.
 */
export function useAccountSourceStatuses(
  enabled: boolean,
): AccountSourceStatuses {
  const auth = useOptionalAuth();
  const principal = auth?.user?.actor_id || auth?.user?.user_id || "local";

  const codebuddyQuery = useQuery({
    queryKey: ["codebuddy-settings-status", principal],
    queryFn: async ({ signal }) =>
      parseCodeBuddyStatus(
        await apiGet("/api/config/codebuddy/status", { signal }),
      ),
    enabled,
    retry: false,
    staleTime: 10_000,
  });

  const antigravityQuery = useQuery({
    queryKey: ["antigravity-settings-status", principal],
    queryFn: ({ signal }) => fetchAntigravityStatus(signal),
    enabled,
    retry: false,
    staleTime: 10_000,
  });

  const dshQuery = useQuery({
    queryKey: ["dsh-settings-status", principal],
    queryFn: ({ signal }) => fetchDshStatus(signal),
    enabled,
    retry: false,
    staleTime: 10_000,
  });

  const openCodeQuery = useQuery({
    queryKey: ["opencode-connections"],
    queryFn: async () => {
      const result = await listCapabilities({
        search: "OpenCode",
        includeManual: true,
      });
      const rawCapabilities = Array.isArray(result?.capabilities)
        ? result.capabilities
        : [];
      const capabilities: CapabilityInfo[] = await Promise.all(
        rawCapabilities
          .filter((cap) => OPENCODE_CAPABILITY_IDS.has(cap.id))
          .map(async (cap) => ({
            ...cap,
            ...(await getCapabilityStatus(cap.id)),
          })),
      );
      return { ...result, capabilities };
    },
    enabled,
    retry: false,
    staleTime: 30_000,
  });

  const codexQuery = useQuery({
    queryKey: coderQueryKeys(principal).account,
    queryFn: ({ signal }) => getCoderAccount(signal),
    enabled,
    retry: false,
    staleTime: 30_000,
  });

  let codebuddy: CodeBuddySummaryStatus = "not_installed";
  if (!enabled || codebuddyQuery.isPending) {
    codebuddy = "loading";
  } else if (codebuddyQuery.data?.available) {
    codebuddy =
      codebuddyQuery.data.capability_checks?.chat?.state === "verified"
        ? "verified"
        : "ready";
  }

  let antigravity: AntigravitySummaryStatus = "not_installed";
  if (!enabled || antigravityQuery.isPending) {
    antigravity = "loading";
  } else if (antigravityQuery.data?.available) {
    antigravity =
      antigravityQuery.data.capability_checks?.chat?.state === "verified"
        ? "verified"
        : "ready";
  }

  let dsh: DshSummaryStatus = "not_installed";
  if (!enabled || dshQuery.isPending) {
    dsh = "loading";
  } else if (dshQuery.data?.available) {
    dsh =
      dshQuery.data.capability_checks?.chat?.state === "verified"
        ? "verified"
        : "ready";
  }

  let opencode: OpenCodeSummaryStatus = "disconnected";
  if (!enabled || openCodeQuery.isPending) {
    opencode = "loading";
  } else if (openCodeQuery.data?.capabilities?.some((cap) => cap.connected)) {
    opencode = "connected";
  }

  let codex: CodexSummaryStatus = "not_signed_in";
  if (!enabled || codexQuery.isPending) {
    codex = "loading";
  } else if (codexQuery.data?.account) {
    codex = "signed_in";
  }

  return { codebuddy, antigravity, dsh, opencode, codex };
}
