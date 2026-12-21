import { untypedApi } from "@/core/api/request";

export type ComputerCopilotActiveRun = {
  run_id: string;
  goal: string;
  guide_only: boolean;
  iteration: number;
  uia_fast_steps: number;
  vision_steps: number;
  redacted_regions: number;
  last_intent: string;
  queued_steering: number;
  takeover_requested: boolean;
};

export type ComputerCopilotStatus = {
  ok: boolean;
  active_run: ComputerCopilotActiveRun | null;
  active_count: number;
  privacy_mask: {
    enabled: boolean;
    always_sensitive_count: number;
    context_sensitive_count: number;
  };
  features: {
    uia_fast_path: boolean;
    privacy_blackout: boolean;
    human_takeover: boolean;
    guide_mode: boolean;
    live_barge_in: boolean;
  };
};

export type ComputerCopilotSteerResponse = {
  ok: boolean;
  accepted: boolean;
  run_id?: string;
  queued?: number;
  takeover_triggered?: boolean;
  reason?: string;
};

export type ComputerCopilotTakeoverResponse = {
  ok: boolean;
  active?: boolean;
  run_id?: string;
  reason?: string;
};

export async function fetchComputerCopilotStatus(): Promise<ComputerCopilotStatus> {
  return untypedApi.get<ComputerCopilotStatus>(
    "/api/computer/v2/copilot/status",
    {
      reason: "Fetch Computer Co-Pilot status",
      credentials: "include",
    },
  );
}

export async function sendComputerCopilotSteer(
  instruction: string,
  options?: { runId?: string; source?: "text" | "voice" },
): Promise<ComputerCopilotSteerResponse> {
  return untypedApi.post<ComputerCopilotSteerResponse>(
    "/api/computer/v2/copilot/steer",
    {
      reason: "Send mid-run Computer Co-Pilot steering instruction",
      credentials: "include",
      body: {
        instruction,
        ...(options?.runId !== undefined ? { run_id: options.runId } : {}),
        ...(options?.source ? { source: options.source } : {}),
      },
    },
  );
}

export async function triggerComputerCopilotTakeover(
  reason = "user_requested",
  runId?: string,
): Promise<ComputerCopilotTakeoverResponse> {
  return untypedApi.post<ComputerCopilotTakeoverResponse>(
    "/api/computer/v2/copilot/takeover",
    {
      reason: "Trigger immediate Computer Co-Pilot takeover",
      credentials: "include",
      body: {
        reason,
        ...(runId !== undefined ? { run_id: runId } : {}),
      },
    },
  );
}

export type ComputerScreenAnnotationKind = "pointer" | "box" | "arrow" | "note";

export type ComputerScreenAnnotationRequest = {
  kind: ComputerScreenAnnotationKind;
  x: number;
  y: number;
  text?: string;
  width?: number;
  height?: number;
  from_x?: number;
  from_y?: number;
  ttl_ms?: number;
};

export type ComputerScreenAnnotationResponse = {
  ok: boolean;
  displayed: boolean;
  active_count: number;
  annotation?: {
    id: string;
    kind: ComputerScreenAnnotationKind;
    x: number;
    y: number;
    text: string;
    ttl_ms: number;
  };
};

export type ComputerClearAnnotationsResponse = {
  ok: boolean;
  cleared: number;
  overlay_hidden?: boolean;
  active_count: number;
};

export async function annotateComputerScreen(
  request: ComputerScreenAnnotationRequest,
): Promise<ComputerScreenAnnotationResponse> {
  return untypedApi.post<ComputerScreenAnnotationResponse>(
    "/api/computer/v2/copilot/annotate",
    {
      reason: "Draw on-screen pointer, box, arrow, or sticky note",
      credentials: "include",
      body: request,
    },
  );
}

export async function clearComputerAnnotations(
  annotationId?: string,
): Promise<ComputerClearAnnotationsResponse> {
  return untypedApi.post<ComputerClearAnnotationsResponse>(
    "/api/computer/v2/copilot/annotations/clear",
    {
      reason: "Clear on-screen annotations",
      credentials: "include",
      body: annotationId ? { annotation_id: annotationId } : {},
    },
  );
}
