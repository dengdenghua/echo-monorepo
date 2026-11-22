import { untypedApi } from "@/core/api/request";

export const CONTINUITY_SCHEMA = "echo.continuity.v1" as const;

export type ContinuityKind =
  | "task_progress"
  | "approval_request"
  | "approval_decision"
  | "stall_alert"
  | "handoff";

export interface ContinuityItem {
  schema?: string;
  item_id: string;
  kind: ContinuityKind;
  run_id: string;
  title: string;
  phase: string;
  summary: string;
  status: string;
  source_device: string;
  target_devices: string[];
  risk_level: string;
  approval_id: string;
  decided_by: string;
  decision_reason: string;
  route: string;
  stalled_seconds: number;
  created_at: number;
  updated_at: number;
  metadata?: Record<string, unknown>;
}

export interface ContinuitySnapshot {
  schema: string;
  pending_approvals: ContinuityItem[];
  active_tasks: ContinuityItem[];
  stall_alerts: ContinuityItem[];
  handoffs: ContinuityItem[];
  events: ContinuityItem[];
}

export interface ContinuityDecisionPayload {
  approved: boolean;
  reason?: string;
}

export interface ContinuityHandoffPayload {
  run_id: string;
  title: string;
  target_device: string;
  source_device?: string;
  summary?: string;
  route?: string;
}

export function fetchContinuitySnapshot(
  deviceId?: string,
  signal?: AbortSignal,
): Promise<ContinuitySnapshot> {
  return untypedApi.get<ContinuitySnapshot>("/api/continuity/snapshot", {
    reason: "Continuity bus snapshot endpoint added outside static OpenAPI snapshot",
    query: deviceId ? { device_id: deviceId } : undefined,
    signal,
  });
}

export function decideContinuityApproval(
  approvalId: string,
  payload: ContinuityDecisionPayload,
): Promise<{ schema: string; item: ContinuityItem }> {
  return untypedApi.post<{ schema: string; item: ContinuityItem }>(
    `/api/continuity/approvals/${encodeURIComponent(approvalId)}/decision`,
    {
      reason: "Continuity approval decision endpoint",
      body: payload,
    },
  );
}

export function requestContinuityHandoff(
  payload: ContinuityHandoffPayload,
): Promise<{ schema: string; item: ContinuityItem }> {
  return untypedApi.post<{ schema: string; item: ContinuityItem }>(
    "/api/continuity/handoff",
    {
      reason: "Continuity device handoff endpoint",
      body: payload,
    },
  );
}
