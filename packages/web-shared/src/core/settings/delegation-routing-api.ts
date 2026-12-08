import { untypedApi } from "@/core/api/request";

export interface DelegationRoutingRule {
  id: string;
  topic: string;
  keywords: string[];
  agent_id: string;
  note: string;
  updated_at?: string;
}

export interface DelegationGuardrails {
  max_parallel_delegations: number;
  max_turn_usd: number;
  require_approval_for_org_mutations: boolean;
  require_approval_for_high_risk_delegation: boolean;
}

export interface DelegationRoutingConfig {
  rules: DelegationRoutingRule[];
  guardrails: DelegationGuardrails;
}

export interface SaveDelegationRoutingRuleInput {
  id?: string;
  topic: string;
  keywords: string[];
  agent_id: string;
  note?: string;
}

const REASON = "Echo delegation routing preferences and guardrails";

export async function fetchDelegationRoutingConfig(): Promise<DelegationRoutingConfig> {
  const data = await untypedApi.get<{
    rules?: DelegationRoutingRule[];
    guardrails?: DelegationGuardrails;
  }>("/api/delegation/routing", {
    reason: REASON,
    credentials: "include",
  });
  return {
    rules: data.rules ?? [],
    guardrails: data.guardrails ?? {
      max_parallel_delegations: 4,
      max_turn_usd: 2.0,
      require_approval_for_org_mutations: true,
      require_approval_for_high_risk_delegation: true,
    },
  };
}

export async function saveDelegationRoutingRule(
  input: SaveDelegationRoutingRuleInput,
): Promise<{ rule: DelegationRoutingRule; rules: DelegationRoutingRule[] }> {
  return untypedApi.post<{
    rule: DelegationRoutingRule;
    rules: DelegationRoutingRule[];
  }>("/api/delegation/routing/rules", {
    reason: REASON,
    credentials: "include",
    body: {
      ...(input.id ? { id: input.id } : {}),
      topic: input.topic,
      keywords: input.keywords,
      agent_id: input.agent_id,
      note: input.note ?? "",
    },
  });
}

export async function deleteDelegationRoutingRule(
  ruleId: string,
): Promise<{ deleted: boolean; rules: DelegationRoutingRule[] }> {
  return untypedApi.delete<{
    deleted: boolean;
    rules: DelegationRoutingRule[];
  }>(`/api/delegation/routing/rules/${encodeURIComponent(ruleId)}`, {
    reason: REASON,
    credentials: "include",
  });
}

export async function updateDelegationGuardrails(
  patch: Partial<DelegationGuardrails>,
): Promise<{ guardrails: DelegationGuardrails }> {
  return untypedApi.put<{ guardrails: DelegationGuardrails }>(
    "/api/delegation/routing/guardrails",
    {
      reason: REASON,
      credentials: "include",
      body: patch,
    },
  );
}
