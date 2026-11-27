import { apiDelete, apiGet, apiPost } from "@/core/api/request";

export type BotBridgeGrantScope = "from_join" | "summary" | "all";
export type BotBridgeStatus = "pending" | "active" | "revoked";

export interface GroupBotBridge {
  id: string;
  thread_id: string;
  member_id: string;
  tenant_id: string;
  name: string;
  description: string;
  grant_scope: BotBridgeGrantScope;
  has_webhook: boolean;
  webhook_host: string;
  status: BotBridgeStatus;
  created_by: string;
  created_at: string;
  expires_at: string;
  paired_at?: string | null;
  last_seen_at?: string | null;
}

export interface CreateGroupBotBridgeInput {
  name: string;
  description?: string;
  webhook_url?: string;
  grant_scope?: BotBridgeGrantScope;
  expires_in_seconds?: number;
}

export interface CreatedGroupBotBridge {
  ok: boolean;
  bridge: GroupBotBridge;
  pair_token: string;
  install_path: string;
  prompt_snippet: string;
}

export async function listGroupBotBridges(
  threadId: string,
): Promise<GroupBotBridge[]> {
  const res = (await apiGet("/api/cowork/{thread_id}/bot-bridges", {
    path: { thread_id: threadId },
  })) as {
    thread_id?: string;
    bridges?: GroupBotBridge[];
  };
  return Array.isArray(res?.bridges) ? res.bridges : [];
}

export async function createGroupBotBridge(
  threadId: string,
  input: CreateGroupBotBridgeInput,
): Promise<CreatedGroupBotBridge> {
  return (await apiPost("/api/cowork/{thread_id}/bot-bridges", {
    path: { thread_id: threadId },
    body: input,
  })) as CreatedGroupBotBridge;
}

export async function revokeGroupBotBridge(
  threadId: string,
  bridgeId: string,
): Promise<{ ok: boolean; bridge: GroupBotBridge }> {
  return (await apiDelete("/api/cowork/{thread_id}/bot-bridges/{bridge_id}", {
    path: { thread_id: threadId, bridge_id: bridgeId },
  })) as { ok: boolean; bridge: GroupBotBridge };
}
