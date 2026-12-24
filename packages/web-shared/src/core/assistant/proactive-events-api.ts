import { untypedApi } from "@/core/api/request";
import {
  isBoolean,
  isNumber,
  isRecord,
  isString,
  isUnknownArray,
} from "@/core/utils/guards";

const REASON = "P1 Proactive Event Engine routes not yet in OpenAPI snapshot";

export type ProactiveEventSource =
  | "time"
  | "file"
  | "mail"
  | "project"
  | "device"
  | "schedule"
  | "environment";

export type ProactiveAutonomyLevel = "A0" | "A1" | "A2" | "A3" | "A4";

export interface ProactiveRule {
  id: string;
  title: string;
  source: ProactiveEventSource;
  autonomy_level: ProactiveAutonomyLevel;
  instruction: string;
  topic_pattern: string;
  space_id: string;
  paused: boolean;
  cooldown_seconds: number;
  last_triggered_at: string;
}

export interface ProactiveActionOutcome {
  rule_id: string;
  autonomy_level: string;
  action: string;
  verified: boolean;
  escalated: boolean;
}

export interface ProactiveEventResult {
  matched_rules: number;
  actions: ProactiveActionOutcome[];
  suppressed: Array<{ rule_id?: string; reason: string }>;
}

const VALID_SOURCES: readonly ProactiveEventSource[] = [
  "time",
  "file",
  "mail",
  "project",
  "device",
  "schedule",
  "environment",
];

const VALID_LEVELS: readonly ProactiveAutonomyLevel[] = [
  "A0",
  "A1",
  "A2",
  "A3",
  "A4",
];

function isSource(value: string): value is ProactiveEventSource {
  return VALID_SOURCES.some((item) => item === value);
}

function isLevel(value: string): value is ProactiveAutonomyLevel {
  return VALID_LEVELS.some((item) => item === value);
}

function str(obj: Record<string, unknown>, key: string): string {
  const val = obj[key];
  return isString(val) ? val : "";
}

function parseRule(raw: unknown): ProactiveRule | null {
  if (!isRecord(raw)) return null;
  const id = str(raw, "id");
  const source = str(raw, "source");
  const level = str(raw, "autonomy_level").toUpperCase();
  if (!id || !isSource(source) || !isLevel(level)) return null;
  return {
    id,
    title: str(raw, "title") || id,
    source,
    autonomy_level: level,
    instruction: str(raw, "instruction"),
    topic_pattern: str(raw, "topic_pattern") || "*",
    space_id: str(raw, "space_id"),
    paused: isBoolean(raw.paused) ? raw.paused : false,
    cooldown_seconds: isNumber(raw.cooldown_seconds) ? raw.cooldown_seconds : 300,
    last_triggered_at: str(raw, "last_triggered_at"),
  };
}

export async function listProactiveRules(): Promise<ProactiveRule[]> {
  try {
    const raw = await untypedApi.get<unknown>("/api/proactive/rules", { reason: REASON });
    if (!isRecord(raw) || !isUnknownArray(raw.items)) return [];
    const items: ProactiveRule[] = [];
    for (const item of raw.items) {
      const parsed = parseRule(item);
      if (parsed) items.push(parsed);
    }
    return items;
  } catch {
    return [];
  }
}

export async function upsertProactiveRule(input: {
  title: string;
  source: ProactiveEventSource;
  autonomy_level: ProactiveAutonomyLevel;
  instruction?: string;
  topic_pattern?: string;
  cooldown_seconds?: number;
}): Promise<ProactiveRule | null> {
  try {
    const raw = await untypedApi.post<unknown>("/api/proactive/rules", {
      body: input,
      reason: REASON,
    });
    if (!isRecord(raw)) return null;
    return parseRule(raw.rule);
  } catch {
    return null;
  }
}

export async function patchProactiveRule(
  ruleId: string,
  patch: Partial<{
    title: string;
    instruction: string;
    topic_pattern: string;
    autonomy_level: ProactiveAutonomyLevel;
    paused: boolean;
    cooldown_seconds: number;
  }>,
): Promise<ProactiveRule | null> {
  try {
    const raw = await untypedApi.patch<unknown>(
      `/api/proactive/rules/${encodeURIComponent(ruleId)}`,
      { body: patch, reason: REASON },
    );
    if (!isRecord(raw)) return null;
    return parseRule(raw.rule);
  } catch {
    return null;
  }
}

export async function deleteProactiveRule(ruleId: string): Promise<boolean> {
  try {
    await untypedApi.delete<unknown>(
      `/api/proactive/rules/${encodeURIComponent(ruleId)}`,
      { reason: REASON },
    );
    return true;
  } catch {
    return false;
  }
}

export async function emitProactiveEvent(input: {
  source: ProactiveEventSource;
  title: string;
  topic?: string;
  fingerprint?: string;
}): Promise<ProactiveEventResult | null> {
  try {
    const raw = await untypedApi.post<unknown>("/api/proactive/events", {
      body: input,
      reason: REASON,
    });
    if (!isRecord(raw)) return null;
    const actions: ProactiveActionOutcome[] = [];
    if (isUnknownArray(raw.actions)) {
      for (const item of raw.actions) {
        if (isRecord(item)) {
          actions.push({
            rule_id: str(item, "rule_id"),
            autonomy_level: str(item, "autonomy_level"),
            action: str(item, "action"),
            verified: isBoolean(item.verified) ? item.verified : false,
            escalated: isBoolean(item.escalated) ? item.escalated : false,
          });
        }
      }
    }
    const suppressed: Array<{ rule_id?: string; reason: string }> = [];
    if (isUnknownArray(raw.suppressed)) {
      for (const item of raw.suppressed) {
        if (isRecord(item)) {
          const rid = str(item, "rule_id");
          suppressed.push(rid ? { rule_id: rid, reason: str(item, "reason") } : { reason: str(item, "reason") });
        }
      }
    }
    return {
      matched_rules: isNumber(raw.matched_rules) ? raw.matched_rules : 0,
      actions,
      suppressed,
    };
  } catch {
    return null;
  }
}
