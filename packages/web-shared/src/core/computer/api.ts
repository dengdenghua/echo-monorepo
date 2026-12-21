import {
  apiGet,
  apiPost,
  untypedApi,
  type ApiFailure,
} from "@/core/api/request";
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
  tier:
    "cli_api" | "browser_cdp" | "uia_structured" | "vision_zoom_gui" | string;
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
  desktop_outputs?: number;
  desktop_table_dialogs?: boolean;
  desktop_encrypted_review?: boolean;
  desktop_inspection_windows?: string[];
  desktop_pause_after?: number[];
  desktop_import_after?: number;
  desktop_row_checks?: {
    target: string;
    sources: string[];
    columns: string[];
  }[];
  reading_list?: {
    topics: string[];
    sections: number;
    steps?: number;
    numbers?: boolean;
    discover?: number;
  };
  recommendation_question?: {
    text: string;
    area: "page" | "site" | "cards" | "model_tables";
    count: number;
    pages?: number;
    section?: string;
    criteria?: string;
  };
  shortlist?: {
    purpose: string;
    criteria?: string;
    entity: string;
    count: number;
    pages?: number;
    area: "page" | "site" | "pair" | "cards" | "model_tables";
    section?: string;
    hosts?: string[];
    sections?: string[];
    explore_sites?: boolean;
    peer_lookup?: boolean;
    rank_gap?: boolean;
  };
  metric_request?: {
    scope: "page" | "site" | "pair" | "search" | "catalog";
    terms?: string[];
    pages?: number;
    criteria?: string;
    hosts?: [string, string];
    rank_gap?: boolean;
    profiles?: boolean;
    detail_fields?: string[];
    reduction?: "sum" | "mean";
    section?: string;
    entity: string;
    measure: string;
    count: number;
    order: "highest" | "lowest";
  };
};

export type DesktopPlanPreviewResponse = {
  ok: true;
  executed: false;
  duration_ms: number;
  model_calls: number;
  reordered: boolean;
  dependency_mode?: "relations" | "order" | "draft";
  adjusted_counts?: boolean;
  adjusted_dependencies?: boolean;
  adjusted_titles?: boolean;
  retried_batches?: boolean;
  batch_changes?: {
    first: number;
    count: number;
    proposed_count?: number;
    changed_inputs?: true;
    explicit_export?: true;
  }[];
  format_changes?: {
    index: number;
    proposed: string;
    suggested: string;
  }[];
  item_order?: number[];
  sentence_groups?: number[][];
  adjusted_sentences?: number[];
  revised_inputs?: number[];
  inferred_inputs?: number[];
  suggested_formats?: string[];
  generic_names?: boolean;
  desktop_inspection_windows?: string[];
  desktop_pause_after?: number[];
  desktop_import_after?: number;
  desktop_encrypted_review?: boolean;
  steps: { file: string; requires: number[] }[];
};

export type ComputerModelPreviewResponse = {
  ok: true;
  executed: false;
  tool: string | null;
  initial_tool: string | null;
  model_calls: number;
  candidates: number;
  duration_ms: number;
};

export type ComputerUseBenchmarkScenario = {
  id: string;
  title: string;
  scope: "component" | "host" | "browser";
  status: "passed" | "failed" | "skipped";
  duration_ms: number;
  passed: boolean;
  detail: string;
};

export type ComputerDiagnosticMode = "component" | "desktop" | "browser";

export type ComputerBrowserTrialReport = {
  version: string;
  trials: number;
  passed: number;
  positive_trials: number;
  completed: number;
  false_successes: number;
  extra_submissions: number;
  takeovers: number;
  recovered_targets: number;
  median_ms: number;
  rows: Array<{
    case: string;
    status: string;
    code: string;
    duration_ms: number;
    passed: boolean;
    expected_status: string;
    submissions: number;
    expected_submissions: number;
  }>;
};

export type ComputerUseBenchmarkReport = {
  schema: string;
  grade: "complete" | "incomplete" | "failed";
  scope: "scripted_local";
  passed: number;
  total: number;
  skipped: number;
  failed: number;
  v2_score: number;
  duration_ms: number;
  ran_at: number;
  metrics: {
    negative_trials: number;
    false_successes: number;
    correct_rejections: number;
  };
  browser: ComputerBrowserTrialReport | null;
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

export async function runComputerUseV2Benchmark(
  mode: ComputerDiagnosticMode = "component",
): Promise<ComputerUseBenchmarkReport> {
  return untypedApi.post<ComputerUseBenchmarkReport>(
    "/api/computer/v2/benchmark/run",
    {
      reason: "Run Computer Use V2 benchmark",
      credentials: "include",
      body: { mode },
    },
  );
}

export async function previewComputerModelChoice(
  goal: string,
): Promise<ComputerModelPreviewResponse> {
  return untypedApi.post<ComputerModelPreviewResponse>(
    "/api/computer/v2/model-preview",
    {
      reason:
        "Explicitly preview one automation tool choice with the configured model",
      credentials: "include",
      body: { goal, allow_model: true },
    },
  );
}

export type ResearchBounds = [string, "=" | ">" | "<" | ">=" | "<=", string][];

type ResearchDraftDetails =
  | {
      scope: "table_rows";
      area: "site" | "page";
      heading: string;
      other_heading?: string;
      across_sections?: boolean;
      order: "first";
    }
  | { scope: "reading"; topics: string[] }
  | {
      scope: "study";
      objective: string;
      topics: string[];
      focus_section?: boolean;
    }
  | { scope: "parameters"; objective: string; topics: string[] }
  | {
      scope: "shortlist";
      pages?: number;
      inferred_purpose?: boolean;
      bounds?: ResearchBounds;
      section?: string;
      area: "page" | "site" | "pair" | "cards" | "model_tables";
      sections?: string[];
      rank_gap?: boolean;
      explore_sites?: boolean;
      can_peer_lookup?: boolean;
      peer_lookup?: boolean;
      objective: string;
      entity: string;
      measure: string;
      order: "highest" | "lowest";
    }
  | { scope: "numbers"; topics: string[] }
  | {
      scope: "site" | "page" | "pair" | "catalog";
      pages?: number;
      entity: string;
      measure: string;
      reduction: "" | "sum" | "mean";
      order: "highest" | "lowest";
      rank_gap: boolean;
      detail_fields?: string[];
      bounds?: ResearchBounds;
    };

export type ResearchDraftPreview = ResearchDraftDetails & {
  ok: true;
  executed: false;
  count: number;
  hosts: string[];
  can_report: boolean;
  task: string;
  duration_ms: number;
  model_calls: number;
};

export async function previewResearchDraft(goal: string, inferPurpose = false) {
  return untypedApi.post<
    ResearchDraftPreview | { ok: false; executed: false; reason: string }
  >("/api/computer/v2/research-draft-preview", {
    credentials: "include",
    reason:
      "Draft a public research task with the configured model, without visiting any pages",
    body: {
      goal,
      allow_model: true,
      ...(inferPurpose ? { infer_purpose: true } : {}),
    },
  });
}

export type DesktopSourceQuestion = Omit<
  DesktopPlanPreviewResponse,
  "ok" | "steps" | "inferred_inputs"
> & {
  ok: false;
  reason: "source_selection_required";
  target: number;
  sources: number[];
  items: { file: string; requires: number[] | null }[];
};
type DesktopDraftResult = DesktopPlanPreviewResponse | DesktopSourceQuestion;

export async function previewDesktopFileDraft(
  goal: string,
): Promise<DesktopDraftResult> {
  return untypedApi.post<DesktopDraftResult>(
    "/api/computer/v2/desktop-draft-preview",
    {
      reason:
        "Explicitly draft desktop file names and dependencies without execution",
      credentials: "include",
      body: { goal, allow_model: true },
    },
  );
}

export async function previewDesktopFilePlan(
  goal: string,
): Promise<DesktopPlanPreviewResponse> {
  return untypedApi.post<DesktopPlanPreviewResponse>(
    "/api/computer/v2/desktop-plan-preview",
    {
      reason: "Explicitly preview desktop file dependencies without execution",
      credentials: "include",
      body: { goal, allow_model: true },
    },
  );
}

export async function previewComputerUseRoute(
  goal: string,
): Promise<ComputerRoutePreviewResponse> {
  return untypedApi.post<ComputerRoutePreviewResponse>(
    "/api/computer/v2/route-preview",
    {
      reason: "Preview computer execution route",
      credentials: "include",
      body: { goal },
    },
  );
}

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
