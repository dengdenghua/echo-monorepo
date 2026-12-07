/**
 * Client for `/api/subagents/*` definition CRUD, dispatch, durable session
 * inspection/continuation, and governance endpoints.
 */
import { untypedApi } from "@/core/api/request";

export interface SubagentDefinitionItem {
  name: string;
  description: string;
  tools: string[];
  model: string | null;
  backend?: string | null;
  source_path: string;
  scope: "project" | "user" | "builtin" | "market" | "dynamic" | string;
  capabilities?: string[];
  display_name?: string;
  avatar_url?: string;
  system_prompt?: string;
}

export interface SubagentUpsertPayload {
  name: string;
  description?: string;
  system_prompt: string;
  tools?: string[];
  model?: string | null;
  backend?: string | null;
  capabilities?: string[];
  display_name?: string;
  scope?: "project" | "user";
}

export interface SubagentSessionSummary {
  session_id: string;
  agent_id: string;
  thread_id: string;
  created_at: string;
  updated_at: string;
  turn_count: number;
  report_count: number;
  has_checkpoint: boolean;
  last_prompt_preview: string;
  last_output_preview: string;
}

export interface SubagentSessionTurn {
  prompt: string;
  output: string;
  success: boolean;
  rounds: number;
  error: string;
  timestamp: string;
}

export interface SubagentSessionDetail {
  session: {
    session_id: string;
    agent_id: string;
    thread_id: string;
    created_at: string;
    updated_at: string;
    turns: SubagentSessionTurn[];
    reports: Array<{ content: string; delivery: string; timestamp: string }>;
    checkpoint?: { summary: string; through_turn: number; created_at: string } | null;
  };
  compaction: Record<string, unknown>;
}

export interface SubagentGovernanceRoot {
  root_id: string;
  input_tokens: number;
  output_tokens: number;
  tokens_used: number;
  cost_usd: number;
  breaker: "open" | "tripped" | string;
  trip_reason: string | null;
  active_leases: number;
  token_limit: number;
  cost_limit_usd: number;
  updated_at: string;
}

export interface SubagentGovernanceResponse {
  slots: {
    active_slots: number;
    max_active_slots: number;
    max_per_root: number;
    max_depth: number;
    active_by_root: Record<string, number>;
  };
  roots: SubagentGovernanceRoot[];
  limits: {
    token_limit: number;
    cost_limit_usd: number;
  };
}

export interface SubagentDispatchPayload {
  subagent_type: string;
  prompt: string;
  thread_id?: string;
  timeout_s?: number;
  isolate?: boolean;
  continue_session_id?: string;
  output_schema?: Record<string, unknown>;
}

export interface SubagentDispatchResult {
  agent_id?: string;
  output?: string;
  success?: boolean;
  error?: string | null;
  session_id?: string;
  candidate_patch_hash?: string;
  [key: string]: unknown;
}

export async function listSubagents(): Promise<{
  subagents: SubagentDefinitionItem[];
}> {
  return untypedApi.get<{ subagents: SubagentDefinitionItem[] }>(
    "/api/subagents",
    {
      reason: "List registered and builtin subagents",
      credentials: "include",
    },
  );
}

export async function getSubagent(
  name: string,
): Promise<SubagentDefinitionItem> {
  return untypedApi.get<SubagentDefinitionItem>(
    `/api/subagents/${encodeURIComponent(name)}`,
    {
      reason: "Fetch a subagent definition with prompt",
      credentials: "include",
    },
  );
}

export async function createSubagent(
  payload: SubagentUpsertPayload,
): Promise<{ ok: boolean; subagent: SubagentDefinitionItem }> {
  return untypedApi.post<{ ok: boolean; subagent: SubagentDefinitionItem }>(
    "/api/subagents",
    {
      reason: "Create a persistent subagent definition",
      credentials: "include",
      body: payload,
    },
  );
}

export async function updateSubagent(
  name: string,
  payload: SubagentUpsertPayload,
): Promise<{ ok: boolean; subagent: SubagentDefinitionItem }> {
  return untypedApi.put<{ ok: boolean; subagent: SubagentDefinitionItem }>(
    `/api/subagents/${encodeURIComponent(name)}`,
    {
      reason: "Update a persistent subagent definition",
      credentials: "include",
      body: payload,
    },
  );
}

export async function deleteSubagent(
  name: string,
  scope: "project" | "user" = "project",
): Promise<{ ok: boolean; name: string; scope: string }> {
  return untypedApi.delete<{ ok: boolean; name: string; scope: string }>(
    `/api/subagents/${encodeURIComponent(name)}?scope=${encodeURIComponent(scope)}`,
    {
      reason: "Delete a persistent subagent definition",
      credentials: "include",
    },
  );
}

export async function dispatchSubagent(
  payload: SubagentDispatchPayload,
): Promise<{ ok: boolean; result: SubagentDispatchResult }> {
  const raw = await untypedApi.post<
    SubagentDispatchResult & { ok?: boolean; result?: SubagentDispatchResult }
  >("/api/subagents/dispatch", {
    reason: "Dispatch a focused subagent run",
    credentials: "include",
    body: payload,
  });
  const unwrapped: SubagentDispatchResult =
    raw && typeof raw === "object" && raw.result && typeof raw.result === "object"
      ? raw.result
      : raw;
  const ok =
    typeof raw?.ok === "boolean"
      ? raw.ok
      : typeof unwrapped?.success === "boolean"
        ? unwrapped.success
        : true;
  return { ok, result: unwrapped };
}

export async function listSubagentSessions(
  query = "",
): Promise<{ sessions: SubagentSessionSummary[] }> {
  const suffix = query.trim()
    ? `?query=${encodeURIComponent(query.trim())}`
    : "";
  return untypedApi.get<{ sessions: SubagentSessionSummary[] }>(
    `/api/subagents/sessions/list${suffix}`,
    {
      reason: "List durable subagent sessions",
      credentials: "include",
    },
  );
}

export async function getSubagentSession(
  sessionId: string,
): Promise<SubagentSessionDetail> {
  return untypedApi.get<SubagentSessionDetail>(
    `/api/subagents/sessions/${encodeURIComponent(sessionId)}`,
    {
      reason: "Inspect durable subagent session transcript",
      credentials: "include",
    },
  );
}

export async function sendSubagentSessionMessage(
  sessionId: string,
  payload: {
    prompt: string;
    timeout_s?: number;
    isolate?: boolean;
    output_schema?: Record<string, unknown>;
  },
): Promise<{
  result: SubagentDispatchResult;
  session: SubagentSessionDetail["session"];
}> {
  return untypedApi.post<{
    result: SubagentDispatchResult;
    session: SubagentSessionDetail["session"];
  }>(`/api/subagents/sessions/${encodeURIComponent(sessionId)}/message`, {
    reason: "Continue conversation on a durable subagent session",
    credentials: "include",
    body: payload,
  });
}

export async function deleteSubagentSession(
  sessionId: string,
): Promise<{ ok: boolean; session_id: string }> {
  return untypedApi.delete<{ ok: boolean; session_id: string }>(
    `/api/subagents/sessions/${encodeURIComponent(sessionId)}`,
    {
      reason: "Delete a durable subagent session",
      credentials: "include",
    },
  );
}

export async function getSubagentGovernance(): Promise<SubagentGovernanceResponse> {
  return untypedApi.get<SubagentGovernanceResponse>(
    "/api/subagents/governance",
    {
      reason: "Inspect live subagent concurrency slots and governance ledger",
      credentials: "include",
    },
  );
}

export async function resetSubagentBreaker(
  rootId: string,
): Promise<{ ok: boolean; root: SubagentGovernanceRoot }> {
  return untypedApi.post<{ ok: boolean; root: SubagentGovernanceRoot }>(
    "/api/subagents/governance/reset",
    {
      reason: "Reset a tripped subagent governance circuit breaker",
      credentials: "include",
      body: { root_id: rootId },
    },
  );
}
