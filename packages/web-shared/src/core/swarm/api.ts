/**
 * Client for `/api/swarm/*` Control Tower & Shared Board endpoints.
 */
import { objectLike } from "@/core/utils/guards";
import { untypedApi } from "@/core/api/request";
import { getBackendBaseURL } from "@/core/config";
import type { OrchestratorStatus } from "@/core/parallel-agents/api";
import { openSseStream } from "@/core/streaming/sse";

export type SwarmMessageKind =
  | "brief"
  | "message"
  | "steer"
  | "status"
  | "result"
  | "watchdog";

export type SwarmWorkspaceMode = "inherit" | "worktree";

export type SwarmWorkerStatus =
  | "queued"
  | "running"
  | "waiting"
  | "completed"
  | "failed"
  | "cancelled"
  | "stalled";

export interface SwarmBoardMessage {
  id: string;
  seq: number;
  sender: string;
  mentions: string[];
  content: string;
  kind: SwarmMessageKind;
  created_at: string;
}

export interface SwarmWorkerState {
  name: string;
  role: string;
  brief: string;
  model: string;
  workspace_mode: SwarmWorkspaceMode;
  forked_from?: string | null;
  patch_applied?: boolean;
  status: SwarmWorkerStatus;
  task_id?: string | null;
  batch_id?: string | null;
  worktree_path?: string | null;
  candidate_patch_hash?: string | null;
  started_at?: number | null;
  completed_at?: number | null;
  last_heartbeat_at?: number | null;
  duration_seconds?: number | null;
  result_preview: string;
  error?: string | null;
  steering_notes: string[];
  retry_count: number;
  fallback_model: string;
}

export interface SwarmSession {
  session_id: string;
  thread_id?: string | null;
  title: string;
  goal: string;
  owner_id?: string | null;
  status: "active" | "completed" | "cancelled";
  created_at: string;
  updated_at: string;
  watchdog_timeout_s: number;
  fallback_models: string[];
  workers: Record<string, SwarmWorkerState>;
  messages: SwarmBoardMessage[];
}

export interface SwarmSessionsResponse {
  sessions: SwarmSession[];
  orchestrator: OrchestratorStatus | null;
}

export interface SwarmWatchdogAlert {
  session_id: string;
  worker: string;
  elapsed_seconds: number;
  auto_retried: boolean;
  fallback_model?: string | null;
}

export interface SwarmWatchdogResponse {
  alerts: SwarmWatchdogAlert[];
  session: SwarmSession | null;
}

export interface SwarmPatchResult {
  ok: boolean;
  status: string;
  inspection_id?: string;
  operation_id?: string;
  candidate_sha256?: string;
  contract_valid?: boolean;
  requires_invalid_contract_ack?: boolean;
  files?: string[];
  diff?: string;
  error?: string;
}

export interface SwarmPatchPreflightWorker {
  worker: string;
  patch_hash: string;
  inspection_id?: string;
  ok: boolean;
  contract_valid: boolean;
  files: string[];
  error?: string;
}

export interface SwarmPatchPreflightConflict {
  file: string;
  workers: string[];
}

export interface SwarmPatchPreflightResult {
  ok: boolean;
  session_id: string;
  total_pending: number;
  safe_to_batch_apply: boolean;
  conflicts: SwarmPatchPreflightConflict[];
  workers: SwarmPatchPreflightWorker[];
  recommended_order: string[];
}

export interface CreateSwarmWorkerPayload {
  name: string;
  role?: string;
  brief: string;
  model?: string;
  workspace_mode?: SwarmWorkspaceMode;
  fallback_model?: string;
  auto_start?: boolean;
  fork_from?: string;
  tasks?: string[];
  count?: number;
}

export interface CreateSwarmSessionPayload {
  title?: string;
  goal: string;
  thread_id?: string;
  watchdog_timeout_s?: number;
  fallback_models?: string[];
  workers?: CreateSwarmWorkerPayload[];
}

export async function listSwarmSessions(
  threadId?: string,
): Promise<SwarmSessionsResponse> {
  const path = threadId
    ? `/api/swarm/sessions?thread_id=${encodeURIComponent(threadId)}`
    : "/api/swarm/sessions";
  return untypedApi.get<SwarmSessionsResponse>(path, {
    reason: "List interactive Swarm Control Tower sessions",
    credentials: "include",
  });
}

export async function createSwarmSession(
  payload: CreateSwarmSessionPayload,
): Promise<SwarmSession> {
  return untypedApi.post<SwarmSession>("/api/swarm/sessions", {
    reason: "Create a dynamic Shared Board Swarm session",
    credentials: "include",
    body: payload,
  });
}

export async function getSwarmSession(sessionId: string): Promise<SwarmSession> {
  return untypedApi.get<SwarmSession>(
    `/api/swarm/sessions/${encodeURIComponent(sessionId)}`,
    {
      reason: "Fetch a Swarm Control Tower session",
      credentials: "include",
    },
  );
}

export async function addSwarmWorker(
  sessionId: string,
  payload: CreateSwarmWorkerPayload,
): Promise<SwarmWorkerState> {
  return untypedApi.post<SwarmWorkerState>(
    `/api/swarm/sessions/${encodeURIComponent(sessionId)}/workers`,
    {
      reason: "Add and launch a Swarm worker",
      credentials: "include",
      body: payload,
    },
  );
}

export async function steerSwarmWorker(
  sessionId: string,
  workerName: string,
  payload: { instruction: string; interrupt?: boolean },
): Promise<SwarmWorkerState> {
  return untypedApi.post<SwarmWorkerState>(
    `/api/swarm/sessions/${encodeURIComponent(sessionId)}/workers/${encodeURIComponent(workerName)}/steer`,
    {
      reason: "Steer a running or waiting Swarm worker mid-flight",
      credentials: "include",
      body: payload,
    },
  );
}

export async function switchSwarmWorkerModel(
  sessionId: string,
  workerName: string,
  payload: { model: string; reason?: string; retry?: boolean },
): Promise<SwarmWorkerState> {
  return untypedApi.post<SwarmWorkerState>(
    `/api/swarm/sessions/${encodeURIComponent(sessionId)}/workers/${encodeURIComponent(workerName)}/model`,
    {
      reason: "Hot-switch a Swarm worker model",
      credentials: "include",
      body: payload,
    },
  );
}

export async function retrySwarmWorker(
  sessionId: string,
  workerName: string,
  payload: { model_override?: string | null } = {},
): Promise<SwarmWorkerState> {
  return untypedApi.post<SwarmWorkerState>(
    `/api/swarm/sessions/${encodeURIComponent(sessionId)}/workers/${encodeURIComponent(workerName)}/retry`,
    {
      reason: "Retry a Swarm worker",
      credentials: "include",
      body: payload,
    },
  );
}

export async function killSwarmWorker(
  sessionId: string,
  workerName: string,
  options: { force?: boolean } = {},
): Promise<SwarmWorkerState> {
  return untypedApi.post<SwarmWorkerState>(
    `/api/swarm/sessions/${encodeURIComponent(sessionId)}/workers/${encodeURIComponent(workerName)}/kill`,
    {
      reason: "Cancel and terminate a Swarm worker",
      credentials: "include",
      body: options.force ? { force: true } : {},
    },
  );
}

export async function postSwarmMessage(
  sessionId: string,
  payload: {
    sender?: string;
    content: string;
    kind?: SwarmMessageKind;
    wake_mentioned?: boolean;
  },
): Promise<SwarmBoardMessage> {
  return untypedApi.post<SwarmBoardMessage>(
    `/api/swarm/sessions/${encodeURIComponent(sessionId)}/messages`,
    {
      reason: "Post a Shared Board message and wake @mentioned workers",
      credentials: "include",
      body: payload,
    },
  );
}

export async function triggerSwarmWatchdog(
  sessionId: string,
): Promise<SwarmWatchdogResponse> {
  return untypedApi.post<SwarmWatchdogResponse>(
    `/api/swarm/sessions/${encodeURIComponent(sessionId)}/watchdog`,
    {
      reason: "Trigger Swarm worker Watchdog check",
      credentials: "include",
      body: {},
    },
  );
}

export async function inspectSwarmPatch(
  patchHash: string,
): Promise<SwarmPatchResult> {
  return untypedApi.post<SwarmPatchResult>("/api/swarm/patches/inspect", {
    reason: "Inspect an isolated Worktree candidate patch",
    credentials: "include",
    body: { patch_hash: patchHash },
  });
}

export async function applySwarmPatch(payload: {
  patch_hash?: string;
  inspection_id?: string;
  allow_invalid_contract?: boolean;
}): Promise<SwarmPatchResult> {
  return untypedApi.post<SwarmPatchResult>("/api/swarm/patches/apply", {
    reason: "Apply an inspected Worktree candidate patch",
    credentials: "include",
    body: payload,
  });
}

export async function reconcileSwarmPatch(
  operationId: string,
): Promise<SwarmPatchResult> {
  return untypedApi.post<SwarmPatchResult>("/api/swarm/patches/reconcile", {
    reason: "Reconcile an interrupted candidate patch application",
    credentials: "include",
    body: { operation_id: operationId },
  });
}

export async function preflightSwarmPatches(
  sessionId: string,
): Promise<SwarmPatchPreflightResult> {
  return untypedApi.post<SwarmPatchPreflightResult>(
    `/api/swarm/sessions/${encodeURIComponent(sessionId)}/patches/preflight`,
    {
      reason: "Preflight pending Swarm worktree candidate patches for file conflicts",
      credentials: "include",
      body: {},
    },
  );
}

export function openSwarmSessionStream(
  sessionId: string,
  onEvent: (eventName: string, payload: unknown) => void,
): () => void {
  const base = getBackendBaseURL();
  return openSseStream({
    url: `${base}/api/swarm/sessions/${encodeURIComponent(sessionId)}/stream`,
    onEvent: (msg) => {
      try {
        const data: unknown = JSON.parse(msg.data);
        const name = objectLike(data)?.event;
        onEvent(typeof name === "string" ? name : msg.event ?? "message", data);
      } catch {
        // ignore malformed keepalive frame
      }
    },
  });
}
