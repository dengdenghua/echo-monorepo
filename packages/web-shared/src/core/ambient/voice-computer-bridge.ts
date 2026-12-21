import {
  annotateComputerScreen,
  clearComputerAnnotations,
  fetchComputerCopilotStatus,
  getComputerUiaTree,
  previewComputerUseRoute,
  sendComputerCopilotSteer,
  triggerComputerCopilotTakeover,
  type ComputerCopilotStatus,
  type ComputerRoutePreviewResponse,
  type ComputerScreenAnnotationKind,
} from "@/core/computer/api";
import { acknowledgesRun } from "@/core/computer/copilot-target";
import { isRecord } from "@/core/utils/guards";

/**
 * Voice ⇄ Computer Co-Pilot bridge.
 *
 * Connects every voice channel (Realtime WebRTC, Whisper STT, browser
 * dictation) to the live desktop automation run managed by the backend
 * ``SteeringHub``. While a run is active, spoken utterances become mid-run
 * steering (or an immediate takeover for stop phrases) instead of starting a
 * brand-new chat turn. With no active run, callers fall through to the normal
 * chat path, which keeps task creation behind the existing approval gates.
 */

export type VoiceComputerRoute =
  | { handled: true; kind: "steer"; runId?: string; queued?: number }
  | { handled: true; kind: "stop"; runId?: string }
  | { handled: false; reason: string };

export interface VoiceComputerBridgeDeps {
  fetchStatus?: () => Promise<ComputerCopilotStatus>;
  steer?: typeof sendComputerCopilotSteer;
  takeover?: typeof triggerComputerCopilotTakeover;
  annotate?: typeof annotateComputerScreen;
  clearAnnotations?: typeof clearComputerAnnotations;
  previewRoute?: typeof previewComputerUseRoute;
  warmUiaTree?: typeof getComputerUiaTree;
}

const MAX_STEER_CHARS = 500;

// Mirrors ``_STOP_PHRASE_RE`` in runtime/execution/suckers/computer_steering.py
// so stop requests short-circuit locally even if the steer call is slow.
const STOP_PHRASE_RE =
  /^(?:停|停下|停止|别动|暂停|取消|退出|交给我|我自己来|stop|halt|abort|pause|cancel|takeover)[\s。.!！]*$/i;

export function isVoiceStopPhrase(text: string): boolean {
  return STOP_PHRASE_RE.test(text.trim());
}

type ActiveRunLike = Pick<
  NonNullable<ComputerCopilotStatus["active_run"]>,
  "run_id" | "takeover_requested"
> | null | undefined;

export type VoiceRouteDecision = "chat" | "steer" | "stop";

/** Pure, synchronous routing decision given the last known active run. */
export function decideVoiceRoute(text: string, activeRun: ActiveRunLike): VoiceRouteDecision {
  const clean = text.trim();
  if (!clean || !activeRun || activeRun.takeover_requested) return "chat";
  return isVoiceStopPhrase(clean) ? "stop" : "steer";
}

/**
 * Fire the steering / takeover request for an already-decided route.
 * Never throws; resolves to whether the backend accepted it.
 */
export async function dispatchVoiceToCopilot(
  text: string,
  decision: Exclude<VoiceRouteDecision, "chat">,
  runId: string,
  deps: VoiceComputerBridgeDeps = {},
): Promise<boolean> {
  if (!runId?.trim()) return false;
  try {
    if (decision === "stop") {
      const resp = await (deps.takeover ?? triggerComputerCopilotTakeover)("live_stop:voice", runId);
      return acknowledgesRun(resp, runId) && resp.active === true;
    }
    const clean = text.replace(/\s+/g, " ").trim().slice(0, MAX_STEER_CHARS);
    const resp = await (deps.steer ?? sendComputerCopilotSteer)(clean, {
      runId,
      source: "voice",
    });
    return acknowledgesRun(resp, runId) && resp.accepted === true;
  } catch {
    return false;
  }
}

/**
 * Route a final voice utterance to the active Co-Pilot run, if any.
 * Never throws: network or backend failures resolve to ``handled: false`` so
 * the caller can fall back to the normal chat send.
 */
export async function routeVoiceToComputerCopilot(
  text: string,
  deps: VoiceComputerBridgeDeps = {},
): Promise<VoiceComputerRoute> {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return { handled: false, reason: "empty" };
  const fetchStatus = deps.fetchStatus ?? fetchComputerCopilotStatus;
  const steer = deps.steer ?? sendComputerCopilotSteer;
  const takeover = deps.takeover ?? triggerComputerCopilotTakeover;

  let status: ComputerCopilotStatus;
  try {
    status = await fetchStatus();
  } catch {
    return { handled: false, reason: "status_unavailable" };
  }
  const run = status?.active_run;
  if (!status.ok || !run?.run_id?.trim() || run.takeover_requested) {
    return { handled: false, reason: "no_active_run" };
  }

  try {
    if (isVoiceStopPhrase(clean)) {
      const resp = await takeover("live_stop:voice", run.run_id);
      if (!acknowledgesRun(resp, run.run_id) || !resp.active) {
        return { handled: false, reason: resp.reason || "takeover_rejected" };
      }
      return { handled: true, kind: "stop", runId: run.run_id };
    }
    const resp = await steer(clean.slice(0, MAX_STEER_CHARS), {
      runId: run.run_id,
      source: "voice",
    });
    if (!acknowledgesRun(resp, run.run_id) || !resp.accepted) {
      return { handled: false, reason: resp.reason || "steer_rejected" };
    }
    if (resp.takeover_triggered) {
      return { handled: true, kind: "stop", runId: resp.run_id };
    }
    return { handled: true, kind: "steer", runId: resp.run_id, queued: resp.queued };
  } catch {
    return { handled: false, reason: "steer_failed" };
  }
}

// ---------------------------------------------------------------------------
// Realtime function tools
// ---------------------------------------------------------------------------

const ANNOTATION_KINDS: readonly ComputerScreenAnnotationKind[] = [
  "pointer",
  "box",
  "arrow",
  "note",
];

export interface RealtimeFunctionTool {
  type: "function";
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/**
 * Tools exposed to the Realtime voice model. Steering is intentionally NOT a
 * tool: final user transcripts are already routed deterministically by
 * ``routeVoiceToComputerCopilot`` and a duplicate tool path would double-queue.
 */
export const REALTIME_COMPUTER_TOOLS: readonly RealtimeFunctionTool[] = [
  {
    type: "function",
    name: "computer_status",
    description:
      "Get the live status of Echo's desktop automation (Computer Co-Pilot): whether a task is running, its goal, current step and last intent. Call this when the user asks what Echo is doing or how far along the task is.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    type: "function",
    name: "computer_stop",
    description:
      "Immediately stop the running desktop automation and hand control back to the user. Call this whenever the user wants Echo to stop, pause, or let them take over.",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string", description: "Short reason, e.g. user_requested." },
      },
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "computer_annotate",
    description:
      "Draw a non-intrusive visual annotation directly on the user's screen: a pointer circle, highlight box, pointing arrow, or sticky note. Use this to guide the user without clicking for them.",
    parameters: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: [...ANNOTATION_KINDS],
          description: "Annotation style.",
        },
        x: { type: "integer", description: "Target screen X coordinate in pixels." },
        y: { type: "integer", description: "Target screen Y coordinate in pixels." },
        text: { type: "string", description: "Short label or sticky note text." },
        width: { type: "integer", description: "Optional highlight box width." },
        height: { type: "integer", description: "Optional highlight box height." },
        from_x: { type: "integer", description: "Optional arrow tail X coordinate." },
        from_y: { type: "integer", description: "Optional arrow tail Y coordinate." },
        ttl_ms: { type: "integer", description: "Display duration in milliseconds (1000-60000)." },
      },
      required: ["kind", "x", "y"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "computer_clear_annotations",
    description:
      "Clear all (or one specific) on-screen pointers, arrows, boxes, or sticky notes when the user asks to remove or clear drawings.",
    parameters: {
      type: "object",
      properties: {
        annotation_id: {
          type: "string",
          description: "Optional specific annotation ID to clear; omit to clear all.",
        },
      },
      additionalProperties: false,
    },
  },
];

export const REALTIME_COMPUTER_INSTRUCTIONS =
  "You are the voice of Echo, a desktop assistant that can see, annotate, and operate the user's computer. " +
  "Keep spoken replies very short (one sentence). When the user enables live screen watch, " +
  "compressed screenshots of their screen are attached automatically as context—refer to them directly without asking for a screenshot. " +
  "When guiding the user, use computer_annotate to point, draw an arrow, highlight a box, or place a sticky note on screen, and computer_clear_annotations to clear them. " +
  "When a desktop task is running, the user's speech is delivered to it automatically as live steering; just briefly acknowledge corrections. " +
  "Use computer_status to answer progress questions and computer_stop as soon as the user asks to stop or take over.";

function parseArgs(raw: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** Execute a Realtime tool call and return a JSON-serialisable result. */
export async function executeRealtimeComputerTool(
  name: string,
  rawArgs: string,
  deps: VoiceComputerBridgeDeps = {},
): Promise<Record<string, unknown>> {
  const args = parseArgs(rawArgs);
  try {
    if (name === "computer_status") {
      const status = await (deps.fetchStatus ?? fetchComputerCopilotStatus)();
      const run = status?.active_run;
      if (!run) return { ok: true, running: false };
      return {
        ok: true,
        running: true,
        goal: run.goal,
        mode: run.guide_only ? "guide" : "act",
        step: run.iteration,
        last_intent: run.last_intent,
        queued_steering: run.queued_steering,
        stopping: run.takeover_requested,
      };
    }
    if (name === "computer_stop") {
      const reason =
        typeof args.reason === "string" && args.reason.trim()
          ? `voice:${args.reason.trim().slice(0, 60)}`
          : "voice:user_requested";
      const resp = await (deps.takeover ?? triggerComputerCopilotTakeover)(reason);
      return { ok: resp.ok, stopped: Boolean(resp.ok && resp.active), run_id: resp.run_id ?? null };
    }
    if (name === "computer_annotate") {
      const kind = ANNOTATION_KINDS.find((candidate) => candidate === args.kind);
      if (!kind) return { ok: false, error: "invalid_annotation_kind" };
      const x = typeof args.x === "number" ? Math.round(args.x) : -1;
      const y = typeof args.y === "number" ? Math.round(args.y) : -1;
      if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || x < 0 || y < 0) {
        return { ok: false, error: "invalid_coordinates" };
      }
      const resp = await (deps.annotate ?? annotateComputerScreen)({
        kind,
        x,
        y,
        ...(typeof args.text === "string" ? { text: args.text } : {}),
        ...(typeof args.width === "number" ? { width: Math.round(args.width) } : {}),
        ...(typeof args.height === "number" ? { height: Math.round(args.height) } : {}),
        ...(typeof args.from_x === "number" ? { from_x: Math.round(args.from_x) } : {}),
        ...(typeof args.from_y === "number" ? { from_y: Math.round(args.from_y) } : {}),
        ...(typeof args.ttl_ms === "number" ? { ttl_ms: Math.round(args.ttl_ms) } : {}),
      });
      return {
        ok: Boolean(resp.ok),
        displayed: Boolean(resp.displayed),
        annotation_id: resp.annotation?.id ?? null,
        active_count: resp.active_count,
      };
    }
    if (name === "computer_clear_annotations") {
      const annId =
        typeof args.annotation_id === "string" && args.annotation_id.trim()
          ? args.annotation_id.trim()
          : undefined;
      const resp = await (deps.clearAnnotations ?? clearComputerAnnotations)(annId);
      return { ok: Boolean(resp.ok), cleared: resp.cleared, active_count: resp.active_count };
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  return { ok: false, error: `unknown_tool:${name}` };
}

// ---------------------------------------------------------------------------
// Speculative pre-routing & UIA pre-warming while the user is still speaking
// ---------------------------------------------------------------------------

const MIN_SPECULATIVE_CHARS = 6;
const UIA_WARMUP_TIERS = new Set(["uia_structured", "vision_zoom_gui"]);

/**
 * Returns true when an interim transcript has enough substance to justify a
 * read-only speculative route preview while the user is still speaking.
 */
export function shouldSpeculativelyPrewarm(interimText: string): boolean {
  const compact = interimText.replace(/\s+/g, "").trim();
  return compact.length >= MIN_SPECULATIVE_CHARS && !isVoiceStopPhrase(interimText);
}

/**
 * Read-only speculative preparation while the user is mid-sentence:
 * 1. Predicts the execution tier via `/api/computer/v2/route-preview`.
 * 2. When desktop UI control is likely, pre-warms the foreground UIA tree in
 *    the background so the first action starts with minimal latency once the
 *    user finishes speaking.
 *
 * Never executes any mutating action and never throws.
 */
export async function speculativePrewarmSpeech(
  interimText: string,
  deps: VoiceComputerBridgeDeps = {},
): Promise<ComputerRoutePreviewResponse | null> {
  const clean = interimText.replace(/\s+/g, " ").trim();
  if (!shouldSpeculativelyPrewarm(clean)) return null;
  try {
    const preview = await (deps.previewRoute ?? previewComputerUseRoute)(clean);
    if (preview?.ok && UIA_WARMUP_TIERS.has(preview.tier)) {
      void (deps.warmUiaTree ?? getComputerUiaTree)(60).catch(() => {});
    }
    return preview?.ok ? preview : null;
  } catch {
    return null;
  }
}
