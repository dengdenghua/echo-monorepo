import { authHeader } from "@/appliance/auth";
import { currentActorId } from "@/core/auth/api";
import {
  actorScopedStorageKey,
  readActorScopedStorageValue,
} from "@/core/auth/scoped-storage";

export type ContextGraphNodeKind =
  | "window"
  | "file"
  | "url"
  | "selection"
  | "region_capture"
  | "voice_intent"
  | "superhub"
  | "handoff";

export interface ContextGraphRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth?: number;
  viewportHeight?: number;
}

export interface ContextGraphNode {
  id: string;
  kind: ContextGraphNodeKind;
  label: string;
  source: string;
  summary?: string | null;
  uri?: string | null;
  appHint?: string | null;
  region?: ContextGraphRegion | null;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface ContextGraphEdge {
  fromId: string;
  toId: string;
  relation: string;
  createdAt: string;
}

export interface BackendProactiveTrigger {
  id: string;
  kind: string;
  priority: number;
  eyebrow: string;
  title: string;
  detail: string;
  prepared_prompt: string;
  action_label: string;
  task_id?: string | null;
  context_node_id?: string | null;
  trigger_reason?: string | null;
}

export interface ContinuitySnapshot {
  schema: string;
  generated_at: string;
  actor: string;
  active_tasks: Array<{
    task_id: string;
    thread_id?: string | null;
    title: string;
    status: string;
    agent_name?: string;
    updated_at?: string | null;
  }>;
  pending_approvals: Array<{
    approval_id: string;
    run_id: string;
    task_id?: string | null;
    title: string;
    action?: string;
    reason?: string;
    source_device?: string;
    device_name?: string;
    route?: string;
    updated_at?: string | null;
  }>;
  failed_tasks?: Array<{
    task_id: string;
    title: string;
    status: string;
    reason?: string | null;
  }>;
  online_devices: number;
  paired_devices: number;
  devices?: Array<{
    id: string;
    platform: string;
    name: string;
    online: boolean;
  }>;
  context_graph: {
    nodes: ContextGraphNode[];
    edges: ContextGraphEdge[];
  };
  proactive_triggers: BackendProactiveTrigger[];
}

export interface RecordContextNodeInput {
  kind: ContextGraphNodeKind;
  label: string;
  source: string;
  summary?: string | null;
  uri?: string | null;
  appHint?: string | null;
  region?: ContextGraphRegion | null;
  metadata?: Record<string, unknown>;
}

export interface EventTriggerRuleConfig {
  superhubAutoPropose: boolean;
  approvalWatchdog: boolean;
  healthAutoDiagnose: boolean;
  regionAutoContext: boolean;
}

const DEFAULT_EVENT_TRIGGER_RULES: EventTriggerRuleConfig = {
  superhubAutoPropose: true,
  approvalWatchdog: true,
  healthAutoDiagnose: true,
  regionAutoContext: true,
};

const EVENT_TRIGGER_RULES_KEY = "echo:event-trigger-rules:v1";

export function readEventTriggerRules(
  actor = currentActorId(),
): EventTriggerRuleConfig {
  const raw = readActorScopedStorageValue(EVENT_TRIGGER_RULES_KEY, actor);
  if (!raw) return { ...DEFAULT_EVENT_TRIGGER_RULES };
  try {
    const parsed = JSON.parse(raw) as Partial<EventTriggerRuleConfig> | null;
    if (!parsed || typeof parsed !== "object") {
      return { ...DEFAULT_EVENT_TRIGGER_RULES };
    }
    return {
      superhubAutoPropose:
        typeof parsed.superhubAutoPropose === "boolean"
          ? parsed.superhubAutoPropose
          : DEFAULT_EVENT_TRIGGER_RULES.superhubAutoPropose,
      approvalWatchdog:
        typeof parsed.approvalWatchdog === "boolean"
          ? parsed.approvalWatchdog
          : DEFAULT_EVENT_TRIGGER_RULES.approvalWatchdog,
      healthAutoDiagnose:
        typeof parsed.healthAutoDiagnose === "boolean"
          ? parsed.healthAutoDiagnose
          : DEFAULT_EVENT_TRIGGER_RULES.healthAutoDiagnose,
      regionAutoContext:
        typeof parsed.regionAutoContext === "boolean"
          ? parsed.regionAutoContext
          : DEFAULT_EVENT_TRIGGER_RULES.regionAutoContext,
    };
  } catch {
    return { ...DEFAULT_EVENT_TRIGGER_RULES };
  }
}

export function writeEventTriggerRules(
  actor: string,
  patch: Partial<EventTriggerRuleConfig>,
): EventTriggerRuleConfig {
  const next: EventTriggerRuleConfig = {
    ...readEventTriggerRules(actor),
    ...patch,
  };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(
        actorScopedStorageKey(EVENT_TRIGGER_RULES_KEY, actor),
        JSON.stringify(next),
      );
    } catch {
      // Ignore restricted storage errors.
    }
  }
  return next;
}

export function isTriggerEnabledByRules(
  triggerKind: string,
  rules: EventTriggerRuleConfig,
): boolean {
  if (triggerKind === "approval_pending") return rules.approvalWatchdog;
  if (triggerKind === "task_recovery" || triggerKind === "health_alert") {
    return rules.healthAutoDiagnose;
  }
  if (triggerKind === "region_context") return rules.regionAutoContext;
  if (triggerKind === "context_focus") return rules.superhubAutoPropose;
  return true;
}

export interface ContinuityFetchResult {
  snapshot: ContinuitySnapshot | null;
  authBlocked: boolean;
}

export async function fetchContinuitySnapshotWithStatus(): Promise<ContinuityFetchResult> {
  if (typeof fetch !== "function") {
    return { snapshot: null, authBlocked: false };
  }
  try {
    const res = await fetch("/api/continuity/snapshot", {
      headers: authHeader(),
      credentials: "include",
      cache: "no-store",
    });
    if (res.status === 401 || res.status === 403) {
      return { snapshot: null, authBlocked: true };
    }
    if (!res.ok) return { snapshot: null, authBlocked: false };
    const body = (await res.json()) as Partial<ContinuitySnapshot>;
    if (!body || typeof body !== "object" || !body.context_graph) {
      return { snapshot: null, authBlocked: false };
    }
    return {
      authBlocked: false,
      snapshot: {
        schema: String(body.schema ?? "echo.continuity.v1"),
        generated_at: String(body.generated_at ?? ""),
        actor: String(body.actor ?? "local:admin"),
        active_tasks: Array.isArray(body.active_tasks) ? body.active_tasks : [],
        pending_approvals: Array.isArray(body.pending_approvals)
          ? body.pending_approvals
          : [],
        failed_tasks: Array.isArray(body.failed_tasks) ? body.failed_tasks : [],
        online_devices: Number(body.online_devices ?? 0),
        paired_devices: Number(body.paired_devices ?? 0),
        devices: Array.isArray(body.devices) ? body.devices : [],
        context_graph: {
          nodes: Array.isArray(body.context_graph.nodes)
            ? body.context_graph.nodes
            : [],
          edges: Array.isArray(body.context_graph.edges)
            ? body.context_graph.edges
            : [],
        },
        proactive_triggers: Array.isArray(body.proactive_triggers)
          ? body.proactive_triggers
          : [],
      },
    };
  } catch {
    return { snapshot: null, authBlocked: false };
  }
}

export async function fetchContinuitySnapshot(): Promise<ContinuitySnapshot | null> {
  const { snapshot } = await fetchContinuitySnapshotWithStatus();
  return snapshot;
}

export async function recordContextNode(
  input: RecordContextNodeInput,
): Promise<ContextGraphNode | null> {
  if (typeof fetch !== "function") return null;
  try {
    const res = await fetch("/api/continuity/context", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...authHeader(),
      },
      credentials: "include",
      body: JSON.stringify(input),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { node?: ContextGraphNode };
    return body?.node ?? null;
  } catch {
    return null;
  }
}

export async function deleteContextNode(nodeId: string): Promise<boolean> {
  if (typeof fetch !== "function" || !nodeId.trim()) return false;
  try {
    const res = await fetch(
      `/api/continuity/context/${encodeURIComponent(nodeId)}`,
      {
        method: "DELETE",
        headers: authHeader(),
        credentials: "include",
      },
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function dismissContinuityTrigger(
  triggerId: string,
): Promise<boolean> {
  if (typeof fetch !== "function" || !triggerId.trim()) return false;
  try {
    const res = await fetch(
      `/api/continuity/triggers/${encodeURIComponent(triggerId)}/dismiss`,
      {
        method: "POST",
        headers: authHeader(),
        credentials: "include",
      },
    );
    return res.ok;
  } catch {
    return false;
  }
}
