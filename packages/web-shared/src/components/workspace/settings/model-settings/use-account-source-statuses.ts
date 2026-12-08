import { useQuery } from "@tanstack/react-query";

import {
  getCapabilityStatus,
  listCapabilities,
  type CapabilityInfo,
} from "@/core/agents/agent-world-api";
import { fetchCodeBuddyStatus } from "@/core/agents/codebuddy-status";
import { fetchAntigravityStatus } from "@/core/agents/antigravity-status";
import { fetchDshStatus } from "@/core/agents/dsh-status";
import {
  summarizeEngineAccount,
  type EngineAccountSummary,
} from "@/core/agents/engine-capability-checks";
import { coderQueryKeys, getCoderAccount } from "@/core/coder/api";
import { useOptionalAuth } from "@/providers/AuthProvider";

export type CodeBuddySummaryStatus = EngineAccountSummary;
export type AntigravitySummaryStatus = EngineAccountSummary;
export type DshSummaryStatus = EngineAccountSummary;
export type OpenCodeSummaryStatus = "loading" | "connected" | "disconnected";
export type CodexSummaryStatus = "loading" | "signed_in" | "not_signed_in";

/** Every state an account row badge can show. */
export type AccountBadgeState =
  | EngineAccountSummary
  | OpenCodeSummaryStatus
  | CodexSummaryStatus;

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
    queryFn: ({ signal }) => fetchCodeBuddyStatus({ signal }),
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

  const pending = (query: { isPending: boolean }) => !enabled || query.isPending;

  let opencode: OpenCodeSummaryStatus = "disconnected";
  if (pending(openCodeQuery)) {
    opencode = "loading";
  } else if (openCodeQuery.data?.capabilities?.some((cap) => cap.connected)) {
    opencode = "connected";
  }

  let codex: CodexSummaryStatus = "not_signed_in";
  if (pending(codexQuery)) {
    codex = "loading";
  } else if (codexQuery.data?.account) {
    codex = "signed_in";
  }

  return {
    codebuddy: summarizeEngineAccount(codebuddyQuery.data, pending(codebuddyQuery)),
    antigravity: summarizeEngineAccount(
      antigravityQuery.data,
      pending(antigravityQuery),
    ),
    dsh: summarizeEngineAccount(dshQuery.data, pending(dshQuery)),
    opencode,
    codex,
  };
}
