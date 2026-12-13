import { apiGet, apiPost, untypedApi, type ApiFailure } from "@/core/api/request";
import { looseBody } from "@/core/api/response";
import {
  hasOk,
  isComputerActionPlan,
  isComputerAppshot,
  isComputerExecuteResult,
  isComputerLeaseReleaseResult,
  isComputerPreview,
  isComputerScreenshot,
  isComputerStatus,
  isComputerTargetsResponse,
} from "./guards";

/** ``"<label>: <statusText>"`` — this module's historical wording. */
function failed(label: string) {
  return (failure: ApiFailure): string => `${label}: ${failure.statusText}`;
}

/** ``"<label>: <status> <body>"`` (the body part is dropped when empty). */
function failedWithBody(label: string) {
  return (failure: ApiFailure): string =>
    `${label}: ${failure.status}${failure.text ? ` ${failure.text}` : ""}`;
}

export type ComputerLeaseOwner = {
  owner_id: string;
  owner_label: string;
};

export type ComputerLeaseWaiter = {
  owner_id: string;
  owner_label: string;
  requested_at?: number;
};

export type ComputerCompletedAction = {
  action?: string;
  summary?: string;
  owner_label?: string;
  completed_at?: number;
};

export type ComputerLease = {
  held: boolean;
  owner_id?: string;
  owner_label?: string;
  acquired_at?: number;
  updated_at?: number;
  expires_at?: number;
  ttl_seconds: number;
  lease_ttl_seconds: number;
  waiters?: ComputerLeaseWaiter[];
  last_completed_action?: ComputerCompletedAction | null;
};

export type ComputerRuntimeHealth = "ready" | "degraded" | "blocked" | string;

export type ComputerReplayEvidenceHint = {
  schema?: "echo.computer_replay_evidence_hint.v1" | string;
  replay_ready?: boolean;
  case_id?: string;
  fingerprint?: string;
  [key: string]: unknown;
};

export type ComputerCapability = {
  id: string;
  title: string;
  available: boolean;
  critical: boolean;
  mode: string;
  reason?: string;
  recommended_action?: string;
  metadata?: Record<string, unknown>;
};

export type ComputerRuntimeReadiness = {
  schema?: "echo.computer_runtime_readiness.v1" | string;
  ready: boolean;
  health: ComputerRuntimeHealth;
  capabilities: ComputerCapability[];
  degraded_capabilities: ComputerCapability[];
  critical_blockers: ComputerCapability[];
  recommended_actions: string[];
  replay_evidence?: ComputerReplayEvidenceHint;
};

export type ComputerPendingPreview = {
  token: string;
  action: ComputerActionPayload;
  risk?: { level?: string; reason?: string };
  created_at?: number;
  lease_owner?: ComputerLeaseOwner;
};

export type ComputerActivityItem = {
  kind?: string;
  ok?: boolean;
  action?: ComputerActionPayload;
  error?: string;
  timestamp?: number;
};

export type ComputerDesktopWindow = {
  id: string;
  title: string;
  app_name: string;
  frontmost?: boolean;
  minimized?: boolean;
  rect?: number[];
};

export type ComputerWindowsResponse = {
  ok: boolean;
  count?: number;
  windows: ComputerDesktopWindow[];
  error?: string;
};

export type ComputerStatus = {
  schema?: "echo.computer_runtime_status.v1" | string;
  ok: boolean;
  ready?: boolean;
  health?: ComputerRuntimeHealth;
  pyautogui_available: boolean;
  uia_available?: boolean;
  uia?: Record<string, unknown>;
  lease?: ComputerLease;
  screen: {
    width?: number;
    height?: number;
    cursor_x?: number;
    cursor_y?: number;
    dpi_scale?: number;
    error?: string;
  };
  readiness?: ComputerRuntimeReadiness;
  capabilities?: ComputerCapability[];
  degraded_capabilities?: ComputerCapability[];
  critical_blockers?: ComputerCapability[];
  recommended_actions?: string[];
  replay_evidence?: ComputerReplayEvidenceHint;
  activity_count?: number;
  pending_count?: number;
  pending_previews?: ComputerPendingPreview[];
  recent_activity?: ComputerActivityItem[];
  skills: string[];
  mode: string;
};

export type ComputerScreenshot = {
  ok: boolean;
  path?: string;
  size_bytes?: number;
  data_url?: string;
  created_at?: number;
  error?: string;
};

export type AutomationTarget = {
  kind: "browser_tab" | "desktop_window";
  source: "browser_relay" | "computer" | string;
  id: string;
  title: string;
  url?: string;
  app_id?: string;
  app_name?: string;
  icon_url?: string;
};

export type ComputerAutomationTarget = AutomationTarget & {
  frontmost?: boolean;
  position?: unknown;
  size?: unknown;
};

export type ComputerTargetsResponse = {
  schema: "echo.automation_targets.v1" | string;
  targets: ComputerAutomationTarget[];
  count: number;
  backend: string;
  error?: string;
};

export type ComputerAppshot = {
  schema: "echo.appshot.v1" | string;
  ok: boolean;
  snapshot_id: string;
  created_at: number;
  target: AutomationTarget;
  screenshot: ComputerScreenshot;
  accessibility: {
    available?: boolean;
    backend?: string;
    error?: string;
    focused?: string;
    elements?: Array<Record<string, unknown>>;
    [key: string]: unknown;
  };
};

export type ComputerMatchedControl = {
  id?: string | number | null;
  name?: string | null;
  control_type?: string | null;
  class_name?: string | null;
  automation_id?: string | null;
  center?: { x?: number | null; y?: number | null } | null;
  rect?: {
    x?: number | null;
    y?: number | null;
    width?: number | null;
    height?: number | null;
    left?: number | null;
    top?: number | null;
    right?: number | null;
    bottom?: number | null;
  } | null;
  query?: string | null;
  score?: number | null;
};

export type ComputerActionMetadata = {
  source?: string;
  matched_control?: ComputerMatchedControl | null;
  [key: string]: unknown;
};

export type ComputerActionPayload = Record<string, unknown> &
  ComputerActionMetadata;

export type ComputerAction =
  | (ComputerActionMetadata & {
      action: "click" | "move";
      x: number;
      y: number;
      button?: "left" | "right" | "middle";
      clicks?: number;
      duration?: number;
    })
  | (ComputerActionMetadata & {
      action: "scroll";
      clicks: number;
      x?: number;
      y?: number;
      direction?: "vertical" | "horizontal";
    })
  | (ComputerActionMetadata & {
      action: "drag";
      start_x: number;
      start_y: number;
      end_x: number;
      end_y: number;
      button?: "left" | "right" | "middle";
      duration?: number;
    })
  | (ComputerActionMetadata & {
      action: "focus_window";
      query: string;
    })
  | (ComputerActionMetadata & {
      action: "type";
      text: string;
      interval?: number;
    })
  | (ComputerActionMetadata & { action: "key"; keys: string[] | string })
  | (ComputerActionMetadata & { action: "wait"; ms: number });

export type ComputerPreview = {
  ok: boolean;
  token: string;
  action: ComputerActionPayload;
  risk: { level: "low" | "medium" | "high" | string; reason: string };
  expires_in_seconds: number;
  lease?: ComputerLease;
  lease_owner?: ComputerLeaseOwner;
};

export type ComputerExecuteResult = {
  ok: boolean;
  action: ComputerActionPayload;
  risk: { level: string; reason: string };
  result: Record<string, unknown>;
  lease?: ComputerLease;
  executed_at: number;
};

export type ComputerPlanSuggestion = {
  id: string;
  title: string;
  rationale: string;
  token: string;
  action: ComputerActionPayload;
  risk: { level: "low" | "medium" | "high" | string; reason: string };
  expires_in_seconds: number;
  lease_owner?: ComputerLeaseOwner;
};

export type ComputerActionPlan = {
  ok: boolean;
  goal: string;
  screenshot?: ComputerScreenshot | null;
  suggestions: ComputerPlanSuggestion[];
  mode: string;
  limitations: string[];
  lease?: ComputerLease;
  needs_user_takeover?: boolean;
  takeover_reason?: string;
};

export type ComputerUiaNode = {
  name?: string;
  control_type?: string;
  center?: { x: number; y: number } | null;
  interactive?: boolean;
  children?: ComputerUiaNode[];
};

export type ComputerUiaTreeResponse = {
  ok?: boolean;
  available?: boolean;
  tree?: ComputerUiaNode | null;
  error?: string;
};

export type ComputerLeaseReleaseResult = {
  ok: boolean;
  lease: ComputerLease;
};

function leaseOwnerBody(leaseOwner?: ComputerLeaseOwner | null) {
  return leaseOwner
    ? {
        lease_owner_id: leaseOwner.owner_id,
        lease_owner_label: leaseOwner.owner_label,
      }
    : {};
}

type ComputerControlSessionOptions = {
  controlSessionId?: string | null;
  controlActionId?: string | null;
};

function controlSessionBody(options?: ComputerControlSessionOptions) {
  return {
    ...(options?.controlSessionId
      ? { control_session_id: options.controlSessionId }
      : {}),
    ...(options?.controlActionId
      ? { control_action_id: options.controlActionId }
      : {}),
  };
}

export async function getComputerStatus(): Promise<ComputerStatus> {
  return looseBody(
    await apiGet("/api/computer/status", {
      errorMessage: failed("Failed to load computer status"),
    }),
    isComputerStatus,
  );
}

export async function captureComputerScreen(
  options: ComputerControlSessionOptions = {},
): Promise<ComputerScreenshot> {
  return looseBody(
    await apiPost("/api/computer/screenshot", {
      body: controlSessionBody(options),
      errorMessage: failed("Failed to capture screen"),
    }),
    isComputerScreenshot,
  );
}

export async function captureComputerAppshot(
  options: ComputerControlSessionOptions & { maxNodes?: number } = {},
): Promise<ComputerAppshot> {
  const payload = looseBody(
    await apiPost("/api/computer/appshot", {
      body: {
        ...controlSessionBody(options),
        max_nodes: options.maxNodes ?? 120,
      },
      errorMessage: failed("Failed to capture appshot"),
    }),
    isComputerAppshot,
  );
  if (!payload.ok || !payload.screenshot?.data_url) {
    throw new Error(payload.screenshot?.error || "Appshot capture failed");
  }
  return payload;
}

export async function listComputerTargets(): Promise<ComputerTargetsResponse> {
  return looseBody(
    await apiGet("/api/computer/targets", {
      errorMessage: failed("Failed to list automation targets"),
    }),
    isComputerTargetsResponse,
  );
}

export async function captureComputerWindowPreview(target: AutomationTarget) {
  return looseBody(
    await apiPost("/api/computer/preview", {
      body: { target },
      errorMessage: (failure) => `Window preview failed (${failure.status})`,
    }),
    hasOk,
  );
}

export async function previewAppshotElement(
  snapshotId: string,
  elementIndex: number,
  options: {
    action?: "click" | "move";
    leaseOwner?: ComputerLeaseOwner | null;
  } & ComputerControlSessionOptions = {},
): Promise<ComputerPreview> {
  return looseBody(
    await apiPost(
      "/api/computer/appshots/{snapshot_id}/elements/{element_index}/preview",
      {
        path: { snapshot_id: snapshotId, element_index: elementIndex },
        body: {
          action: options.action || "click",
          ...leaseOwnerBody(options.leaseOwner),
          ...controlSessionBody(options),
        },
        errorMessage: failedWithBody("Failed to preview Appshot element"),
      },
    ),
    isComputerPreview,
  );
}

export async function previewComputerAction(
  action: ComputerAction,
  options: {
    leaseOwner?: ComputerLeaseOwner | null;
  } & ComputerControlSessionOptions = {},
): Promise<ComputerPreview> {
  return looseBody(
    await apiPost("/api/computer/actions/preview", {
      body: {
        ...action,
        ...leaseOwnerBody(options.leaseOwner),
        ...controlSessionBody(options),
      },
      errorMessage: failedWithBody("Failed to preview action"),
    }),
    isComputerPreview,
  );
}

export async function planComputerActions(
  goal: string,
  options: {
    capture?: boolean;
    leaseOwner?: ComputerLeaseOwner | null;
  } & ComputerControlSessionOptions = {},
): Promise<ComputerActionPlan> {
  return looseBody(
    await apiPost("/api/computer/actions/plan", {
      body: {
        goal,
        capture: options.capture ?? true,
        ...leaseOwnerBody(options.leaseOwner),
        ...controlSessionBody(options),
      },
      errorMessage: failedWithBody("Failed to plan actions"),
    }),
    isComputerActionPlan,
  );
}

export async function groundComputerActions(
  goal: string,
  output: string,
  options: {
    capture?: boolean;
    leaseOwner?: ComputerLeaseOwner | null;
  } & ComputerControlSessionOptions = {},
): Promise<ComputerActionPlan> {
  return looseBody(
    await apiPost("/api/computer/actions/ground", {
      body: {
        goal,
        output,
        capture: options.capture ?? true,
        ...leaseOwnerBody(options.leaseOwner),
        ...controlSessionBody(options),
      },
      errorMessage: failedWithBody("Failed to ground vision output"),
    }),
    isComputerActionPlan,
  );
}

export async function askVisionModelForComputerActions(
  goal: string,
  modelId: string,
  options: {
    leaseOwner?: ComputerLeaseOwner | null;
  } & ComputerControlSessionOptions = {},
): Promise<ComputerActionPlan> {
  return looseBody(
    await apiPost("/api/computer/actions/vision", {
      body: {
        goal,
        model_id: modelId,
        ...leaseOwnerBody(options.leaseOwner),
        ...controlSessionBody(options),
      },
      errorMessage: failedWithBody("Failed to ask vision model"),
    }),
    isComputerActionPlan,
  );
}

export async function executeComputerAction(
  token: string,
  options: {
    leaseOwner?: ComputerLeaseOwner | null;
  } & ComputerControlSessionOptions = {},
): Promise<ComputerExecuteResult> {
  return looseBody(
    await apiPost("/api/computer/actions/execute", {
      body: {
        token,
        ...leaseOwnerBody(options.leaseOwner),
        ...controlSessionBody(options),
      },
      errorMessage: failedWithBody("Failed to execute action"),
    }),
    isComputerExecuteResult,
  );
}

export async function releaseComputerLease(
  leaseOwner: ComputerLeaseOwner,
  options: ComputerControlSessionOptions = {},
): Promise<ComputerLeaseReleaseResult> {
  return looseBody(
    await apiPost("/api/computer/lease/release", {
      body: {
        ...leaseOwnerBody(leaseOwner),
        ...controlSessionBody(options),
      },
      errorMessage: failedWithBody("Failed to release computer lease"),
    }),
    isComputerLeaseReleaseResult,
  );
}

export async function listComputerWindows(
  limit = 20,
): Promise<ComputerWindowsResponse> {
  return untypedApi.get<ComputerWindowsResponse>(
    `/api/computer/windows?limit=${encodeURIComponent(String(limit))}`,
    {
      reason: "List visible desktop windows",
      credentials: "include",
    },
  );
}

export async function emergencyStopComputer(): Promise<{
  ok: boolean;
  cleared_pending: number;
  lease?: ComputerLease;
  last_completed_action?: ComputerCompletedAction | null;
}> {
  return untypedApi.post<{
    ok: boolean;
    cleared_pending: number;
    lease?: ComputerLease;
    last_completed_action?: ComputerCompletedAction | null;
  }>("/api/computer/emergency-stop", {
    reason: "Emergency stop desktop automation",
    credentials: "include",
    body: {},
  });
}

export async function getComputerUiaTree(
  maxNodes = 60,
): Promise<ComputerUiaTreeResponse> {
  return untypedApi.get<ComputerUiaTreeResponse>(
    `/api/computer/uia/tree?root=foreground&max_depth=3&max_nodes=${encodeURIComponent(String(maxNodes))}`,
    {
      reason: "Inspect UIA foreground controls",
      credentials: "include",
    },
  );
}

export type ComputerExecutionTierDecision = {
  tier: "cli_api" | "browser_cdp" | "uia_structured" | "vision_zoom_gui" | string;
  tier_rank: number;
  label: string;
  rationale: string;
  preferred_tools: string[];
  fallback_order: string[];
  avoid_blind_pixels: boolean;
};

export type ComputerV2Capability = {
  id: string;
  label: string;
  detail: string;
};

export type ComputerRoutePreviewResponse = ComputerExecutionTierDecision & {
  ok: boolean;
  goal: string;
  capabilities: ComputerV2Capability[];
};

export type ComputerUseBenchmarkScenario = {
  id: string;
  title: string;
  codex_pillar: string;
  v1_baseline: string;
  v2_result: string;
  v1_score: number;
  v2_score: number;
  passed: boolean;
  detail: string;
};

export type ComputerUseBenchmarkReport = {
  schema: string;
  grade: string;
  passed: number;
  total: number;
  v1_score: number;
  v2_score: number;
  delta: number;
  duration_ms: number;
  ran_at: number;
  codex_parity_pillars: string[];
  scenarios: ComputerUseBenchmarkScenario[];
};

export async function fetchComputerUseV2Benchmark(): Promise<ComputerUseBenchmarkReport> {
  return untypedApi.get<ComputerUseBenchmarkReport>(
    "/api/computer/v2/benchmark",
    {
      reason: "Fetch Computer Use V2 benchmark",
      credentials: "include",
    },
  );
}

export async function runComputerUseV2Benchmark(): Promise<ComputerUseBenchmarkReport> {
  return untypedApi.post<ComputerUseBenchmarkReport>(
    "/api/computer/v2/benchmark/run",
    {
      reason: "Run Computer Use V2 benchmark",
      credentials: "include",
      body: {},
    },
  );
}

export async function previewComputerUseRoute(
  goal: string,
): Promise<ComputerRoutePreviewResponse> {
  return untypedApi.post<ComputerRoutePreviewResponse>(
    "/api/computer/v2/route-preview",
    {
      reason: "Preview 3-tier execution route",
      credentials: "include",
      body: { goal },
    },
  );
}
