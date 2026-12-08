import type {
  ComputerActionPlan,
  ComputerCapability,
  ComputerExecuteResult,
  ComputerLease,
  ComputerLeaseOwner,
  ComputerMatchedControl,
  ComputerPreview,
  ComputerScreenshot,
  ComputerStatus,
} from "@/core/computer/api";
import type { ControlIndicatorMode } from "@/core/control-session";

import type {
  ActionKind,
  ActiveAction,
  DeviceState,
  LeaseState,
  RuntimeState,
  ScreenPoint,
  ScreenshotImageBox,
  TranslateComputer,
  VisualTarget,
} from "./computer-types";

export function isActionKind(value: string): value is ActionKind {
  return (
    value === "click" ||
    value === "move" ||
    value === "type" ||
    value === "key" ||
    value === "wait"
  );
}

export function getLeaseState(
  lease: ComputerLease | null | undefined,
  owner: ComputerLeaseOwner | null,
  tc: TranslateComputer,
): LeaseState {
  if (!lease?.held) {
    return {
      label: tc("Idle"),
      detail: tc(
        "No project currently controls the physical mouse or keyboard.",
      ),
      tone: "idle",
      canRelease: false,
    };
  }
  const ttl =
    typeof lease.ttl_seconds === "number" ? Math.max(0, lease.ttl_seconds) : 0;
  const ownerLabel = lease.owner_label || tc("Another project");
  if (owner && lease.owner_id === owner.owner_id) {
    return {
      label: `${tc("This project")} · ${ttl}s`,
      detail: `${tc("This project controls the physical input; ")}${ttl}s ${tc(
        "remaining before another project can take over.",
      )}`,
      tone: "own",
      canRelease: true,
    };
  }
  return {
    label: `${ownerLabel} · ${ttl}s`,
    detail: `${ownerLabel}${tc(" controls the physical input; ")}${ttl}s ${tc(
      "remaining before automatic release.",
    )}`,
    tone: "blocked",
    canRelease: false,
  };
}

export function getDeviceState(
  status: ComputerStatus | null,
  tc: TranslateComputer,
): DeviceState {
  const runtime = getRuntimeState(status, tc);
  if (runtime.tone !== "ok") {
    return {
      label: runtime.label,
      detail: runtime.detail,
      tone: runtime.tone,
    };
  }
  if (!status) {
    return {
      label: tc("Checking"),
      detail: tc(
        "Checking whether the Agent can observe and operate this computer.",
      ),
      tone: "loading",
    };
  }
  if (!status.ok) {
    return {
      label: tc("Unavailable"),
      detail:
        status.screen.error ||
        tc(
          "This environment cannot read the screen or perform computer actions.",
        ),
      tone: "error",
    };
  }
  if (!status.pyautogui_available) {
    return {
      label: tc("Capabilities required"),
      detail: tc(
        "The backend responded, but computer control capabilities are not ready.",
      ),
      tone: "warn",
    };
  }
  const screen = status.screen.width
    ? `${status.screen.width} × ${status.screen.height}`
    : tc("Screen connected");
  return {
    label: tc("Connected"),
    detail: `${tc("The screen can be observed and actions can run after confirmation. ")}${screen}`,
    tone: "ok",
  };
}

export function getRuntimeState(
  status: ComputerStatus | null,
  tc: TranslateComputer,
): RuntimeState {
  if (!status) {
    return {
      health: "loading",
      label: tc("Checking"),
      logTitle: tc("Checking computer assistant"),
      detail: tc(
        "Checking whether the Agent can observe and operate this computer.",
      ),
      tone: "loading",
      blocksActions: true,
      actions: [],
    };
  }
  const health = status.health ?? legacyHealth(status);
  const blockers = getCriticalBlockers(status);
  const degraded = getDegradedCapabilities(status);
  const actions = getRecommendedActions(status);
  const firstIssue = blockers[0] ?? degraded[0] ?? null;
  const fallbackError =
    status.screen.error ||
    (!status.pyautogui_available ? tc("pyautogui is unavailable") : "");
  if (
    health === "blocked" ||
    status.ready === false ||
    !status.ok ||
    !status.pyautogui_available
  ) {
    const detail =
      firstIssue?.reason ||
      firstIssue?.recommended_action ||
      fallbackError ||
      tc("Required computer automation capabilities failed runtime checks.");
    return {
      health,
      label: tc("Blocked"),
      logTitle: tc("Computer assistant blocked"),
      detail,
      tone: "error",
      blocksActions: true,
      actions,
    };
  }
  if (health === "degraded" || degraded.length > 0) {
    const names = degraded.map((item) => tc(item.title)).join("、");
    return {
      health,
      label: tc("Available with limits"),
      logTitle: tc("Computer assistant available with limits"),
      detail: names
        ? `${names}${tc(" unavailable; observation, preview, and confirmed execution still work.")}`
        : tc(
            "Some optional capabilities are unavailable. Observation, preview, and confirmed execution still work.",
          ),
      tone: "warn",
      blocksActions: false,
      actions,
    };
  }
  const screen = status.screen.width
    ? `${status.screen.width} × ${status.screen.height}`
    : tc("Screen connected");
  return {
    health,
    label: tc("Ready"),
    logTitle: tc("Computer assistant ready"),
    detail: `${tc("Required capabilities passed runtime checks. ")}${screen}`,
    tone: "ok",
    blocksActions: false,
    actions,
  };
}

function legacyHealth(status: ComputerStatus) {
  return status.ok && status.pyautogui_available ? "ready" : "blocked";
}

export function getHealthLabel(
  health: ComputerStatus["health"] | undefined,
  ready: boolean | undefined,
  tc: TranslateComputer,
) {
  if (health === "blocked" || ready === false) return tc("Blocked");
  if (health === "degraded") return tc("Available with limits");
  if (health === "ready" || ready === true) return tc("Ready");
  return tc("Loading");
}

export function getCapabilities(status: ComputerStatus): ComputerCapability[] {
  return status.capabilities ?? status.readiness?.capabilities ?? [];
}

export function getCriticalBlockers(
  status: ComputerStatus,
): ComputerCapability[] {
  return status.critical_blockers ?? status.readiness?.critical_blockers ?? [];
}

export function getDegradedCapabilities(
  status: ComputerStatus,
): ComputerCapability[] {
  return (
    status.degraded_capabilities ??
    status.readiness?.degraded_capabilities ??
    []
  );
}

function getRecommendedActions(status: ComputerStatus) {
  return (
    status.recommended_actions ?? status.readiness?.recommended_actions ?? []
  );
}

export function getActiveAction(
  {
    busy,
    preview,
    previewSecondsLeft,
    plan,
    screenshot,
  }: {
    busy: string | null;
    preview: ComputerPreview | null;
    previewSecondsLeft: number | null;
    plan: ComputerActionPlan | null;
    screenshot: ComputerScreenshot | null;
  },
  tc: TranslateComputer,
): ActiveAction {
  if (preview) {
    return {
      label: tc("Waiting for confirmation"),
      detail: `${formatActionLabel(preview.action, tc)} · ${preview.risk.reason}${
        previewSecondsLeft !== null
          ? ` · ${previewSecondsLeft}s ${tc("until expiry")}`
          : ""
      }`,
      tone: preview.risk.level === "high" ? "warn" : "active",
    };
  }
  if (busy) {
    const labelMap: Record<string, string> = {
      status: tc("Check connection"),
      capture: tc("Capture screen"),
      ground: tc("Parse actions"),
      vision: tc("Request vision model"),
      plan: tc("Generate plan"),
      preview: tc("Generate confirmation"),
      execute: tc("Execute action"),
      release: tc("Release control"),
      stream: tc("Switch live screen"),
    };
    return {
      label: labelMap[busy] || tc("Working"),
      detail: tc(
        "New computer actions wait until the current action finishes.",
      ),
      tone: "active",
    };
  }
  if (plan?.suggestions.length) {
    return {
      label: tc("Candidate actions available"),
      detail: `${plan.suggestions.length} ${tc(
        "candidate actions. Select one to add it to the confirmation queue.",
      )}`,
      tone: "ok",
    };
  }
  if (screenshot?.data_url) {
    return {
      label: tc("Screen observed"),
      detail: tc(
        "Select a point on the screenshot or ask the vision model for the next step.",
      ),
      tone: "idle",
    };
  }
  return {
    label: tc("Waiting for a task"),
    detail: tc("Capture the screen or describe what you want the Agent to do."),
    tone: "idle",
  };
}

export function formatActionLabel(
  action: Record<string, unknown>,
  tc: TranslateComputer,
) {
  const kind = String(action.action || tc("Action"));
  if (
    (kind === "click" || kind === "move") &&
    action.x != null &&
    action.y != null
  ) {
    const target = getControlIdentity(getMatchedControl(action));
    const coordinate = `${action.x}, ${action.y}`;
    return target
      ? `${tc(kind === "click" ? "Click" : "Move")} ${target} · ${coordinate}`
      : `${tc(kind === "click" ? "Click" : "Move")} ${coordinate}`;
  }
  if (kind === "type") return tc("Type text");
  if (kind === "key")
    return `${tc("Keyboard shortcut")} ${Array.isArray(action.keys) ? action.keys.join("+") : action.keys || ""}`;
  if (kind === "wait") return `${tc("Wait")} ${action.ms || 0}ms`;
  return kind;
}

export function getCursorPoint(
  status: ComputerStatus | null,
): ScreenPoint | null {
  if (
    typeof status?.screen.cursor_x !== "number" ||
    typeof status.screen.cursor_y !== "number"
  ) {
    return null;
  }
  return { x: status.screen.cursor_x, y: status.screen.cursor_y };
}

export function getVisualTarget(
  {
    highlightedAction,
    plan,
    preview,
    selectedPoint,
  }: {
    highlightedAction: Record<string, unknown> | null;
    plan: ComputerActionPlan | null;
    preview: ComputerPreview | null;
    selectedPoint: ScreenPoint | null;
  },
  tc: TranslateComputer,
): VisualTarget | null {
  if (preview) {
    return getActionVisualTarget(
      preview.action,
      formatActionLabel(preview.action, tc),
      "preview",
    );
  }

  if (highlightedAction) {
    return getActionVisualTarget(
      highlightedAction,
      formatActionLabel(highlightedAction, tc),
      "candidate",
    );
  }

  const firstPointSuggestion = plan?.suggestions.find((item) =>
    getActionPoint(item.action),
  );
  if (firstPointSuggestion) {
    return getActionVisualTarget(
      firstPointSuggestion.action,
      firstPointSuggestion.title,
      "candidate",
    );
  }

  if (selectedPoint) {
    return {
      ...selectedPoint,
      label: tc("Selected point"),
      tone: "selected",
    };
  }

  return null;
}

function getActionVisualTarget(
  action: Record<string, unknown>,
  label: string,
  tone: VisualTarget["tone"],
): VisualTarget | null {
  const point = getActionPoint(action);
  if (!point) return null;
  return {
    ...point,
    label,
    tone,
  };
}

function getActionPoint(
  action: Record<string, unknown> | null | undefined,
): ScreenPoint | null {
  if (!action) return null;
  const kind = String(action.action || "");
  if (kind !== "click" && kind !== "move") return null;
  const x = toFiniteNumber(action.x);
  const y = toFiniteNumber(action.y);
  if (x === null || y === null) return null;
  return { x, y };
}

export function projectScreenPoint(
  point: ScreenPoint,
  imageBox: ScreenshotImageBox,
) {
  const x = clamp(point.x, 0, Math.max(0, imageBox.naturalWidth - 1));
  const y = clamp(point.y, 0, Math.max(0, imageBox.naturalHeight - 1));
  return {
    left: imageBox.left + (x / imageBox.naturalWidth) * imageBox.width,
    top: imageBox.top + (y / imageBox.naturalHeight) * imageBox.height,
  };
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function toFiniteNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function optionalStringOrNull(value: unknown): string | null | undefined {
  if (typeof value === "string" || value === null || value === undefined) {
    return value;
  }
  return undefined;
}

function optionalStringOrNumberOrNull(
  value: unknown,
): string | number | null | undefined {
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    value === null ||
    value === undefined
  ) {
    return value;
  }
  return undefined;
}

export function getMatchedControl(
  action: Record<string, unknown>,
): ComputerMatchedControl | null {
  const value = action.matched_control;
  if (!isRecord(value)) return null;
  const centerRaw = isRecord(value.center) ? value.center : null;
  return {
    id: optionalStringOrNumberOrNull(value.id),
    name: optionalStringOrNull(value.name),
    control_type: optionalStringOrNull(value.control_type),
    class_name: optionalStringOrNull(value.class_name),
    automation_id: optionalStringOrNull(value.automation_id),
    center: centerRaw
      ? {
          x: typeof centerRaw.x === "number" ? centerRaw.x : null,
          y: typeof centerRaw.y === "number" ? centerRaw.y : null,
        }
      : null,
    query: optionalStringOrNull(value.query),
    score: typeof value.score === "number" ? value.score : null,
  };
}

export function getControlIdentity(control: ComputerMatchedControl | null) {
  if (!control) return "";
  return firstText(control.name, control.automation_id, control.id);
}

function firstText(...values: Array<unknown>) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value))
      return String(value);
  }
  return "";
}

export function formatPoint(value: unknown) {
  if (!isRecord(value)) return "";
  const x = formatNumber(value.x);
  const y = formatNumber(value.y);
  return x && y ? `${x}, ${y}` : "";
}

function formatNumber(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";
  return String(Math.round(value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function formatControlMode(
  mode: ControlIndicatorMode,
  tc: TranslateComputer,
) {
  if (mode === "action") return tc("Running");
  if (mode === "paused") return tc("Paused");
  return tc("Idle");
}

export function summarizeResult(data: ComputerExecuteResult) {
  const result = data.result || {};
  if (typeof result.error === "string") return result.error;
  return JSON.stringify(result);
}
