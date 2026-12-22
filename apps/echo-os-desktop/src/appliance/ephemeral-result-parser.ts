import { currentActorId } from "@/core/auth/api";
import {
  actorScopedStorageKey,
  readActorScopedStorageValue,
} from "@/core/auth/scoped-storage";
import type { EchoTaskProjection } from "./task-space";

const EPHEMERAL_DISMISSED_KEY = "echo:ephemeral-dismissed:v1";
const MAX_DISMISSED_IDS = 80;
const EPHEMERAL_RECENCY_WINDOW_MS = 6 * 60 * 60 * 1000;

export type EphemeralArtifactItem = NonNullable<
  EchoTaskProjection["resultArtifacts"]
>[number];

export type EphemeralChecklistItem = {
  id: string;
  text: string;
  checked: boolean;
};

export type EphemeralMetricItem = {
  id: string;
  label: string;
  value: string;
  delta?: string;
  tone?: "up" | "down" | "neutral";
  numeric?: number;
  unit?: string;
};

export type EphemeralFormField = {
  name: string;
  label: string;
  type: "text" | "number" | "select" | "toggle";
  placeholder?: string;
  defaultValue?: string | number | boolean;
  options?: string[];
  required?: boolean;
};

export type EphemeralTimelineStep = {
  id: string;
  title: string;
  time?: string;
  detail?: string;
  status: "done" | "current" | "upcoming" | "blocked";
};

export type EphemeralQuickAction = {
  id: string;
  label: string;
  prompt: string;
  tone?: "primary" | "secondary" | "danger";
};

export type EphemeralDecisionOption = {
  id: string;
  title: string;
  badge?: string;
  summary: string;
  pros?: string[];
  cons?: string[];
  risk?: "low" | "medium" | "high";
  recommended?: boolean;
  actionLabel?: string;
  actionPrompt?: string;
};

export type EphemeralSurfaceModel =
  | {
      kind: "decision";
      kindLabel: string;
      task: EchoTaskProjection;
      title?: string;
      intro: string;
      options: EphemeralDecisionOption[];
      quickActions?: EphemeralQuickAction[];
      artifacts: EphemeralArtifactItem[];
    }
  | {
      kind: "metrics";
      kindLabel: string;
      task: EchoTaskProjection;
      title?: string;
      intro: string;
      items: EphemeralMetricItem[];
      quickActions?: EphemeralQuickAction[];
      artifacts: EphemeralArtifactItem[];
    }
  | {
      kind: "form";
      kindLabel: string;
      task: EchoTaskProjection;
      title?: string;
      intro: string;
      submitLabel: string;
      fields: EphemeralFormField[];
      quickActions?: EphemeralQuickAction[];
      artifacts: EphemeralArtifactItem[];
    }
  | {
      kind: "timeline";
      kindLabel: string;
      task: EchoTaskProjection;
      title?: string;
      intro: string;
      steps: EphemeralTimelineStep[];
      quickActions?: EphemeralQuickAction[];
      artifacts: EphemeralArtifactItem[];
    }
  | {
      kind: "comparison";
      kindLabel: string;
      task: EchoTaskProjection;
      intro: string;
      headers: string[];
      rows: string[][];
      quickActions?: EphemeralQuickAction[];
      artifacts: EphemeralArtifactItem[];
    }
  | {
      kind: "checklist";
      kindLabel: string;
      task: EchoTaskProjection;
      intro: string;
      items: EphemeralChecklistItem[];
      quickActions?: EphemeralQuickAction[];
      artifacts: EphemeralArtifactItem[];
    }
  | {
      kind: "artifacts";
      kindLabel: string;
      task: EchoTaskProjection;
      intro: string;
      quickActions?: EphemeralQuickAction[];
      artifacts: EphemeralArtifactItem[];
    }
  | {
      kind: "brief";
      kindLabel: string;
      task: EchoTaskProjection;
      bullets: string[];
      fullText: string;
      quickActions?: EphemeralQuickAction[];
      artifacts: EphemeralArtifactItem[];
    };

const ECHO_UI_FENCE_RE = /```echo-ui\s*\r?\n([\s\S]*?)```/i;
const MAX_SCHEMA_ITEMS = 12;

function sanitizeText(value: unknown, maxLength = 240): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return Array.from(String(value))
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join("")
    .trim()
    .slice(0, maxLength);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function stripEchoUiFences(summary: string): string {
  return summary.replace(/```echo-ui[\s\S]*?```/gi, "").trim();
}

function extractQuickActions(rawList: unknown): EphemeralQuickAction[] | undefined {
  if (!Array.isArray(rawList)) return undefined;
  const actions: EphemeralQuickAction[] = [];
  for (const raw of rawList.slice(0, 6)) {
    if (!isPlainObject(raw)) continue;
    const label = sanitizeText(raw.label, 48);
    const prompt = sanitizeText(raw.prompt, 400);
    if (!label || !prompt) continue;
    const rawTone = raw.tone;
    const tone: EphemeralQuickAction["tone"] =
      rawTone === "primary" || rawTone === "danger" || rawTone === "secondary"
        ? rawTone
        : undefined;
    actions.push({
      id: sanitizeText(raw.id, 48) || `qa-${actions.length}`,
      label,
      prompt,
      tone,
    });
  }
  return actions.length > 0 ? actions : undefined;
}

function extractEchoUiSpec(
  summary: string,
  task: EchoTaskProjection,
  artifacts: EphemeralArtifactItem[],
): EphemeralSurfaceModel | null {
  const match = ECHO_UI_FENCE_RE.exec(summary);
  if (!match || !match[1]) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(match[1].trim());
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  const kind = parsed.kind;
  const fallbackIntro = summary
    .replace(ECHO_UI_FENCE_RE, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(" ");
  const title = sanitizeText(parsed.title, 120) || undefined;
  const intro = sanitizeText(parsed.intro, 400) || fallbackIntro;
  const quickActions = extractQuickActions(parsed.quickActions);

  if (kind === "decision" && Array.isArray(parsed.options)) {
    const options: EphemeralDecisionOption[] = [];
    for (const raw of parsed.options.slice(0, 6)) {
      if (!isPlainObject(raw)) continue;
      const optTitle = sanitizeText(raw.title, 100);
      const optSummary = sanitizeText(raw.summary, 280);
      if (!optTitle || !optSummary) continue;
      const pros = Array.isArray(raw.pros)
        ? raw.pros
            .slice(0, 4)
            .map((item) => sanitizeText(item, 120))
            .filter(Boolean)
        : undefined;
      const cons = Array.isArray(raw.cons)
        ? raw.cons
            .slice(0, 4)
            .map((item) => sanitizeText(item, 120))
            .filter(Boolean)
        : undefined;
      const rawRisk = raw.risk;
      const risk: EphemeralDecisionOption["risk"] =
        rawRisk === "low" || rawRisk === "medium" || rawRisk === "high"
          ? rawRisk
          : undefined;
      options.push({
        id: sanitizeText(raw.id, 48) || `opt-${options.length}`,
        title: optTitle,
        badge: sanitizeText(raw.badge, 32) || undefined,
        summary: optSummary,
        pros: pros && pros.length > 0 ? pros : undefined,
        cons: cons && cons.length > 0 ? cons : undefined,
        risk,
        recommended: raw.recommended === true,
        actionLabel: sanitizeText(raw.actionLabel, 40) || undefined,
        actionPrompt: sanitizeText(raw.actionPrompt, 400) || undefined,
      });
    }
    if (options.length > 0) {
      return {
        kind: "decision",
        kindLabel: "交互式方案决策台",
        task,
        title,
        intro,
        options,
        quickActions,
        artifacts,
      };
    }
  }

  if (kind === "metrics" && Array.isArray(parsed.items)) {
    const items: EphemeralMetricItem[] = [];
    for (const raw of parsed.items.slice(0, MAX_SCHEMA_ITEMS)) {
      if (!isPlainObject(raw)) continue;
      const label = sanitizeText(raw.label, 80);
      const value = sanitizeText(raw.value, 60);
      if (!label || !value) continue;
      const rawTone = raw.tone;
      const tone =
        rawTone === "up" || rawTone === "down" || rawTone === "neutral"
          ? rawTone
          : undefined;
      items.push({
        id: sanitizeText(raw.id, 48) || `metric-${items.length}`,
        label,
        value,
        delta: sanitizeText(raw.delta, 40) || undefined,
        tone,
        numeric:
          typeof raw.numeric === "number" && Number.isFinite(raw.numeric)
            ? raw.numeric
            : undefined,
        unit: sanitizeText(raw.unit, 24) || undefined,
      });
    }
    if (items.length > 0) {
      return {
        kind: "metrics",
        kindLabel: "可视化指标看板",
        task,
        title,
        intro,
        items,
        quickActions,
        artifacts,
      };
    }
  }

  if (kind === "form" && Array.isArray(parsed.fields)) {
    const fields: EphemeralFormField[] = [];
    for (const raw of parsed.fields.slice(0, MAX_SCHEMA_ITEMS)) {
      if (!isPlainObject(raw)) continue;
      const name = sanitizeText(raw.name, 60);
      const label = sanitizeText(raw.label, 80);
      if (!name || !label) continue;
      const options = Array.isArray(raw.options)
        ? raw.options
            .slice(0, MAX_SCHEMA_ITEMS)
            .map((opt) => sanitizeText(opt, 80))
            .filter(Boolean)
        : undefined;
      let type: EphemeralFormField["type"] =
        raw.type === "number" ||
        raw.type === "select" ||
        raw.type === "toggle" ||
        raw.type === "text"
          ? raw.type
          : "text";
      if (type === "select" && (!options || options.length === 0)) {
        type = "text";
      }
      let defaultValue: EphemeralFormField["defaultValue"];
      if (type === "toggle" && typeof raw.defaultValue === "boolean") {
        defaultValue = raw.defaultValue;
      } else if (
        type === "number" &&
        typeof raw.defaultValue === "number" &&
        Number.isFinite(raw.defaultValue)
      ) {
        defaultValue = raw.defaultValue;
      } else if (
        typeof raw.defaultValue === "string" ||
        typeof raw.defaultValue === "number"
      ) {
        defaultValue = sanitizeText(raw.defaultValue, 160);
      }
      fields.push({
        name,
        label,
        type,
        placeholder: sanitizeText(raw.placeholder, 120) || undefined,
        defaultValue,
        options,
        required: raw.required === true,
      });
    }
    if (fields.length > 0) {
      return {
        kind: "form",
        kindLabel: "交互式参数微表单",
        task,
        title,
        intro,
        submitLabel: sanitizeText(parsed.submitLabel, 40) || "按填写参数执行",
        fields,
        quickActions,
        artifacts,
      };
    }
  }

  if (kind === "timeline" && Array.isArray(parsed.steps)) {
    const steps: EphemeralTimelineStep[] = [];
    for (const raw of parsed.steps.slice(0, MAX_SCHEMA_ITEMS)) {
      if (!isPlainObject(raw)) continue;
      const stepTitle = sanitizeText(raw.title, 100);
      if (!stepTitle) continue;
      const rawStatus = raw.status;
      const status: EphemeralTimelineStep["status"] =
        rawStatus === "done" ||
        rawStatus === "current" ||
        rawStatus === "upcoming" ||
        rawStatus === "blocked"
          ? rawStatus
          : "upcoming";
      steps.push({
        id: sanitizeText(raw.id, 48) || `step-${steps.length}`,
        title: stepTitle,
        time: sanitizeText(raw.time, 48) || undefined,
        detail: sanitizeText(raw.detail, 240) || undefined,
        status,
      });
    }
    if (steps.length > 0) {
      return {
        kind: "timeline",
        kindLabel: "交互式阶段时间线",
        task,
        title,
        intro,
        steps,
        quickActions,
        artifacts,
      };
    }
  }

  return null;
}

function sanitizeEphemeralText(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\((?:file|https?):\/\/[^)]+\)/gi, "$1")
    .replace(/file:\/\/\/[^\s)\]>]+/gi, (uri) => {
      const clean = uri.replace(/[),.;:]+$/, "");
      const idx = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
      const name = idx >= 0 ? clean.slice(idx + 1) : clean;
      try {
        return decodeURIComponent(name) || "";
      } catch {
        return name;
      }
    })
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|[\s(（])\*([^*\n]+)\*(?=[\s).,;!?。，；！？）]|$)/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function splitMarkdownTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => sanitizeEphemeralText(cell.trim()));
}

function isTableSeparatorLine(line: string): boolean {
  const cells = splitMarkdownTableRow(line);
  return (
    cells.length >= 2 &&
    cells.every((cell) => /^:?-{2,}:?$/.test(cell.replace(/\s+/g, "")))
  );
}

function extractMarkdownTable(summary: string): {
  intro: string;
  headers: string[];
  rows: string[][];
} | null {
  const lines = summary.split(/\r?\n/);
  for (let i = 0; i < lines.length - 2; i += 1) {
    const headerLine = lines[i] ?? "";
    const sepLine = lines[i + 1] ?? "";
    if (!headerLine.includes("|") || !isTableSeparatorLine(sepLine)) continue;
    const headers = splitMarkdownTableRow(headerLine);
    if (headers.length < 2 || headers.every((h) => !h)) continue;
    const rows: string[][] = [];
    let end = i + 2;
    while (end < lines.length) {
      const rowLine = lines[end] ?? "";
      if (!rowLine.includes("|")) break;
      const cells = splitMarkdownTableRow(rowLine);
      if (cells.length === 0 || cells.every((c) => !c)) break;
      const normalized = headers.map((_, idx) => cells[idx] ?? "");
      rows.push(normalized);
      end += 1;
    }
    if (rows.length > 0) {
      const intro = sanitizeEphemeralText(
        lines
          .slice(0, i)
          .map((l) => l.trim())
          .filter(Boolean)
          .join(" "),
      );
      return { intro, headers, rows };
    }
  }
  return null;
}

function extractChecklistItems(summary: string): {
  intro: string;
  items: EphemeralChecklistItem[];
} | null {
  const lines = summary.split(/\r?\n/);
  const items: EphemeralChecklistItem[] = [];
  const introLines: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const checkboxMatch = /^(?:[-*•]\s*)?\[([ xX✓])\]\s+(.+)$/.exec(line);
    if (checkboxMatch) {
      items.push({
        id: `chk-${items.length}`,
        text: sanitizeEphemeralText(checkboxMatch[2]!.trim()),
        checked: checkboxMatch[1] !== " ",
      });
      continue;
    }
    const bulletMatch = /^(?:[-*•]|(?:\d+[.)、]))\s+(.+)$/.exec(line);
    if (bulletMatch) {
      items.push({
        id: `chk-${items.length}`,
        text: sanitizeEphemeralText(bulletMatch[1]!.trim()),
        checked: false,
      });
      continue;
    }
    if (items.length === 0) {
      introLines.push(line);
    }
  }
  if (items.length < 2) return null;
  return {
    intro: sanitizeEphemeralText(introLines.join(" ")),
    items,
  };
}

export function parseEphemeralResult(
  task: EchoTaskProjection,
): EphemeralSurfaceModel | null {
  if (task.displayStatus !== "completed") return null;
  const summary = (task.summary ?? "").trim();
  const artifacts = task.resultArtifacts ?? [];
  if (!summary && artifacts.length === 0) return null;

  if (summary) {
    const structured = extractEchoUiSpec(summary, task, artifacts);
    if (structured) return structured;

    const cleanSummary = stripEchoUiFences(summary);
    const table = extractMarkdownTable(cleanSummary);
    if (table) {
      return {
        kind: "comparison",
        kindLabel: "方案对比视图",
        task,
        intro: table.intro,
        headers: table.headers,
        rows: table.rows,
        artifacts,
      };
    }

    const checklist = extractChecklistItems(cleanSummary);
    if (checklist) {
      return {
        kind: "checklist",
        kindLabel: "交互核对清单",
        task,
        intro: checklist.intro,
        items: checklist.items,
        artifacts,
      };
    }
  }

  const normalizedSummary = sanitizeEphemeralText(
    stripEchoUiFences(summary) || summary,
  );

  if (artifacts.length > 0) {
    return {
      kind: "artifacts",
      kindLabel: "可操作产物卡片",
      task,
      intro: normalizedSummary,
      artifacts,
    };
  }

  const rawNormalized = stripEchoUiFences(summary) || summary;
  const bullets = rawNormalized
    .split(/\r?\n|(?<=[。！？；])\s+/)
    .map((part) => sanitizeEphemeralText(part.trim().replace(/^[-*•]\s+/, "")))
    .filter(Boolean)
    .slice(0, 6);

  return {
    kind: "brief",
    kindLabel: "即时摘要卡片",
    task,
    bullets: bullets.length > 0 ? bullets : [task.title],
    fullText: normalizedSummary || task.title,
    artifacts,
  };
}

function readDismissedEphemeralIds(actor = currentActorId()): string[] {
  const raw = readActorScopedStorageValue(EPHEMERAL_DISMISSED_KEY, actor);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

export function isEphemeralResultDismissed(
  actor: string,
  taskId: string,
): boolean {
  return readDismissedEphemeralIds(actor).includes(taskId);
}

export function dismissEphemeralResult(actor: string, taskId: string): void {
  if (typeof window === "undefined" || !taskId.trim()) return;
  const next = [
    ...readDismissedEphemeralIds(actor).filter((id) => id !== taskId),
    taskId,
  ].slice(-MAX_DISMISSED_IDS);
  try {
    window.localStorage.setItem(
      actorScopedStorageKey(EPHEMERAL_DISMISSED_KEY, actor),
      JSON.stringify(next),
    );
  } catch {
    // Ignore restricted storage errors cleanly.
  }
}

function parseTaskTimestamp(task: EchoTaskProjection): number | null {
  const raw = task.completedAt ?? task.updatedAt ?? task.startedAt;
  if (!raw) return null;
  const ts = Date.parse(raw);
  return Number.isFinite(ts) ? ts : null;
}

export function selectReadyEphemeralTask(
  tasks: readonly EchoTaskProjection[],
  actor = currentActorId(),
  now = Date.now(),
): EchoTaskProjection | null {
  const dismissed = new Set(readDismissedEphemeralIds(actor));
  const candidates = tasks
    .filter((task) => {
      if (task.displayStatus !== "completed") return false;
      if (dismissed.has(task.id)) return false;
      const hasBody =
        Boolean(task.summary?.trim()) ||
        (task.resultArtifacts?.length ?? 0) > 0;
      if (!hasBody) return false;
      const ts = parseTaskTimestamp(task);
      if (ts !== null && now - ts > EPHEMERAL_RECENCY_WINDOW_MS) return false;
      return true;
    })
    .sort((a, b) => {
      const ta = parseTaskTimestamp(a) ?? 0;
      const tb = parseTaskTimestamp(b) ?? 0;
      return tb - ta;
    });
  return candidates[0] ?? null;
}

export function createLocalEphemeralTask(options: {
  id?: string;
  title: string;
  summary: string;
  modelName?: string;
}): EchoTaskProjection {
  const nowIso = new Date().toISOString();
  return {
    id:
      options.id?.trim() ||
      `ephemeral-local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    source: "echo-agent",
    threadId: null,
    parentTaskId: null,
    kind: "ephemeral",
    title: options.title.trim() || "即时生成微界面",
    summary: options.summary,
    status: "completed",
    displayStatus: "completed",
    progressPercent: 100,
    mode: "ephemeral",
    agentId: "echo",
    modelName: options.modelName ?? "即时协同引擎",
    runtimeCapabilityGroups: [],
    capabilityDecisions: [],
    approval: null,
    activity: [],
    startedAt: nowIso,
    updatedAt: nowIso,
    completedAt: nowIso,
    terminalReason: null,
    latestCheckpointId: null,
  };
}
